const router = require('express').Router();
const crypto = require('crypto');
const pool = require('../config/db');
const asyncHandler = require('../utils/asyncHandler');
const { authenticate, authorize } = require('../middleware/auth');
const { formatRegistrationNumber } = require('../utils/registrationNumbers');

const leadStatuses = new Set(['new', 'contacted', 'qualified', 'proposal', 'won', 'lost']);
const institutionTypes = new Set(['school', 'college', 'institute', 'other']);
const connectionStatuses = new Set(['connected', 'not_connected']);

router.use(authenticate, authorize('Super Admin'));

function isValidDateOnly(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parseLead(body) {
  const leadName = String(body.leadName || '').trim();
  const institutionType = String(body.institutionType || 'school').trim().toLowerCase();
  const connectionStatus = String(body.connectionStatus || 'not_connected').trim().toLowerCase();
  const contactName = String(body.contactName || '').trim();
  const phone = String(body.phone || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const source = String(body.source || 'Other').trim();
  const status = String(body.status || 'new').trim().toLowerCase();
  const estimatedValue = body.estimatedValue === '' || body.estimatedValue === null || body.estimatedValue === undefined
    ? null : Number(body.estimatedValue);
  const nextFollowUp = body.nextFollowUp ? String(body.nextFollowUp) : null;
  const notes = String(body.notes || '').trim();

  if (!leadName || leadName.length > 150 || !institutionTypes.has(institutionType)
      || !connectionStatuses.has(connectionStatus)
      || contactName.length > 150 || phone.length > 40 || email.length > 190
      || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      || !source || source.length > 60 || !leadStatuses.has(status)
      || (estimatedValue !== null && (!Number.isFinite(estimatedValue) || estimatedValue < 0 || estimatedValue > 9999999999.99))
      || (nextFollowUp !== null && !isValidDateOnly(nextFollowUp))
      || notes.length > 2000) {
    throw Object.assign(new Error('Enter a lead name and valid contact, pipeline, follow-up, and value details.'), { status: 400 });
  }

  return {
    leadName,
    institutionType,
    connectionStatus,
    contactName: contactName || null,
    phone: phone || null,
    email: email || null,
    source,
    status,
    estimatedValue: estimatedValue === null ? null : estimatedValue.toFixed(2),
    currency: 'INR',
    nextFollowUp,
    notes: notes || null
  };
}

router.get('/summary', asyncHandler(async (_req, res) => {
  const [[summary]] = await pool.query(
    `SELECT COUNT(*) AS total,
       COALESCE(SUM(status='new'),0) AS newLeads,
       COALESCE(SUM(connection_status='connected'),0) AS connectedLeads,
       COALESCE(SUM(connection_status='not_connected'),0) AS notConnectedLeads,
       COALESCE(SUM(status IN ('qualified','proposal')),0) AS qualifiedLeads,
       COALESCE(SUM(status='won'),0) AS wonLeads,
       COALESCE(SUM(status NOT IN ('won','lost') AND next_follow_up=CURDATE()),0) AS todayFollowUps,
       COALESCE(SUM(status NOT IN ('won','lost') AND next_follow_up<CURDATE()),0) AS overdueFollowUps,
       COALESCE(SUM(status NOT IN ('won','lost') AND next_follow_up<=CURDATE()),0) AS followUpsDue,
       COALESCE(SUM(CASE WHEN status NOT IN ('won','lost') THEN estimated_value ELSE 0 END),0) AS pipelineValue
     FROM erp_crm_leads WHERE is_archived=0`
  );
  res.json({ summary });
}));

router.get('/', asyncHandler(async (req, res) => {
  const archived = req.query.archived === 'true';
  const status = String(req.query.status || '').trim().toLowerCase();
  const connectionStatus = String(req.query.connectionStatus || '').trim().toLowerCase();
  const followUpFilter = String(req.query.followUp || (req.query.followUpDue === 'true' ? 'due' : '')).trim().toLowerCase();
  const search = String(req.query.search || '').trim().slice(0, 100);
  if (status && status !== 'all' && !leadStatuses.has(status)) {
    return res.status(400).json({ message: 'Select a valid lead status.' });
  }
  if (connectionStatus && connectionStatus !== 'all' && !connectionStatuses.has(connectionStatus)) {
    return res.status(400).json({ message: 'Select a valid connection status.' });
  }
  if (followUpFilter && !['today', 'overdue', 'due'].includes(followUpFilter)) {
    return res.status(400).json({ message: 'Select a valid follow-up filter.' });
  }
  const conditions = ['is_archived=?'];
  const values = [Number(archived)];
  if (status && status !== 'all') {
    conditions.push('status=?');
    values.push(status);
  }
  if (connectionStatus && connectionStatus !== 'all') {
    conditions.push('connection_status=?');
    values.push(connectionStatus);
  }
  if (followUpFilter === 'today') {
    conditions.push("next_follow_up=CURDATE() AND status NOT IN ('won','lost')");
  } else if (followUpFilter === 'overdue') {
    conditions.push("next_follow_up<CURDATE() AND status NOT IN ('won','lost')");
  } else if (followUpFilter === 'due') {
    conditions.push("next_follow_up IS NOT NULL AND next_follow_up<=CURDATE() AND status NOT IN ('won','lost')");
  }
  if (search) {
    conditions.push('(lead_no LIKE ? OR lead_name LIKE ? OR contact_name LIKE ? OR email LIKE ? OR phone LIKE ?)');
    const term = `%${search}%`;
    values.push(term, term, term, term, term);
  }
  const [leads] = await pool.execute(
    `SELECT id,lead_no AS leadNo,lead_name AS leadName,institution_type AS institutionType,
       connection_status AS connectionStatus,
       contact_name AS contactName,phone,email,source,status,estimated_value AS estimatedValue,
       currency,DATE_FORMAT(next_follow_up,'%Y-%m-%d') AS nextFollowUp,notes,
       DATE_FORMAT(created_at,'%Y-%m-%d') AS createdAt,is_archived AS isArchived
     FROM erp_crm_leads WHERE ${conditions.join(' AND ')}
     ORDER BY CASE WHEN status IN ('won','lost') THEN 1 ELSE 0 END,
       next_follow_up IS NULL,next_follow_up ASC,created_at DESC LIMIT 1000`,
    values
  );
  res.json({ leads });
}));

router.post('/', asyncHandler(async (req, res) => {
  const lead = parseLead(req.body);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const placeholder = `TMP-${crypto.randomBytes(12).toString('hex')}`;
    const [result] = await conn.execute(
      `INSERT INTO erp_crm_leads
        (lead_no,lead_name,institution_type,connection_status,contact_name,phone,email,source,status,estimated_value,
         currency,next_follow_up,notes,created_by,updated_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [placeholder, lead.leadName, lead.institutionType, lead.connectionStatus, lead.contactName, lead.phone,
        lead.email, lead.source, lead.status, lead.estimatedValue, lead.currency, lead.nextFollowUp,
        lead.notes, req.user.id, req.user.id]
    );
    const leadNo = formatRegistrationNumber('LEAD', result.insertId);
    await conn.execute('UPDATE erp_crm_leads SET lead_no=? WHERE id=?', [leadNo, result.insertId]);
    await conn.commit();
    res.status(201).json({ lead: { id: result.insertId, leadNo, ...lead }, message: 'Lead created.' });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.put('/:id', asyncHandler(async (req, res) => {
  const lead = parseLead(req.body);
  const [result] = await pool.execute(
    `UPDATE erp_crm_leads SET lead_name=?,institution_type=?,connection_status=?,contact_name=?,phone=?,email=?,source=?,
       status=?,estimated_value=?,currency=?,next_follow_up=?,notes=?,updated_by=?
     WHERE id=? AND is_archived=0`,
    [lead.leadName, lead.institutionType, lead.connectionStatus, lead.contactName, lead.phone, lead.email,
      lead.source, lead.status, lead.estimatedValue, lead.currency, lead.nextFollowUp, lead.notes, req.user.id, req.params.id]
  );
  if (!result.affectedRows) {
    return res.status(404).json({ message: 'Active lead not found.' });
  }
  res.json({ message: 'Lead updated.' });
}));

router.patch('/:id/archive', asyncHandler(async (req, res) => {
  if (typeof req.body.archived !== 'boolean') {
    return res.status(400).json({ message: 'Choose whether to archive or restore the lead.' });
  }
  const archived = Number(req.body.archived);
  const [result] = await pool.execute(
    `UPDATE erp_crm_leads SET is_archived=?,archived_at=IF(?,CURRENT_TIMESTAMP,NULL),updated_by=?
     WHERE id=? AND is_archived<>?`,
    [archived, archived, req.user.id, req.params.id, archived]
  );
  if (!result.affectedRows) {
    const [[lead]] = await pool.execute('SELECT id FROM erp_crm_leads WHERE id=?', [req.params.id]);
    if (!lead) return res.status(404).json({ message: 'Lead not found.' });
  }
  res.json({ message: archived ? 'Lead archived.' : 'Lead restored.' });
}));

module.exports = router;
