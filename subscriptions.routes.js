const router = require('express').Router();
const crypto = require('crypto');
const pool = require('../config/db');
const asyncHandler = require('../utils/asyncHandler');
const { authenticate, authorize } = require('../middleware/auth');
const { formatRegistrationNumber } = require('../utils/registrationNumbers');

const moduleKeys = new Set([
  'admissions', 'attendance', 'staff-attendance', 'fees', 'exams', 'timetable', 'programs',
  'notices', 'library', 'transport', 'inventory', 'certificates',
  'portal-users', 'permissions', 'audit', 'reports'
]);
const billingCycles = new Set(['monthly', 'quarterly', 'yearly', 'trial_7_days']);
const paymentMethods = new Set(['cash', 'upi', 'bank transfer', 'cheque', 'card']);
const institutionAdminRoles = new Set(['School Admin', 'Principal', 'Administrator']);

router.use(authenticate);
router.use((req, res, next) => {
  if (req.user.role === 'Super Admin' || req.path === '/portal') return next();
  const assignMatch = req.path.match(/^\/schools\/(\d+)\/assign$/);
  if (assignMatch && institutionAdminRoles.has(req.user.role)
      && Number(assignMatch[1]) === Number(req.user.school_id)) {
    return next();
  }
  return authorize('Super Admin')(req, res, next);
});

function parsePlan(body) {
  const name = String(body.planName || '').trim();
  const currency = String(body.currency || 'INR').trim().toUpperCase();
  const amount = Number(body.amount);
  const cycle = String(body.billingCycle || '');
  const modules = [...new Set(Array.isArray(body.modules) ? body.modules.map(String) : [])];
  const studentLimit = body.studentLimit === '' || body.studentLimit === null || body.studentLimit === undefined
    ? null : Number(body.studentLimit);
  const staffLimit = body.staffLimit === '' || body.staffLimit === null || body.staffLimit === undefined
    ? null : Number(body.staffLimit);
  let validCurrency = true;
  try {
    new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(0);
  } catch {
    validCurrency = false;
  }
  if (!name || name.length > 100 || !Number.isFinite(amount) || amount < 0
      || !/^[A-Z]{3}$/.test(currency) || !validCurrency || !billingCycles.has(cycle)) {
    throw Object.assign(new Error('Enter a plan name, valid price, 3-letter currency and billing cycle.'), { status: 400 });
  }
  if (cycle === 'trial_7_days' && amount !== 0) {
    throw Object.assign(new Error('7-day demo trial plans must be free.'), { status: 400 });
  }
  if (modules.some((module) => !moduleKeys.has(module))) {
    throw Object.assign(new Error('The plan contains an unsupported feature.'), { status: 400 });
  }
  for (const [label, limit] of [['Student', studentLimit], ['Staff', staffLimit]]) {
    if (limit !== null && (!Number.isInteger(limit) || limit < 1)) {
      throw Object.assign(new Error(`${label} limit must be a positive whole number or unlimited.`), { status: 400 });
    }
  }
  return {
    name,
    description: String(body.description || '').trim().slice(0, 500) || null,
    amount: amount.toFixed(2),
    currency,
    cycle,
    studentLimit,
    staffLimit,
    modules,
    isActive: body.isActive === undefined ? 1 : Number(Boolean(body.isActive))
  };
}

function dateOnly(value) {
  return String(value instanceof Date ? value.toISOString().slice(0, 10) : value).slice(0, 10);
}

function isValidDateOnly(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function addDays(date, days) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function addMonths(date, months) {
  const value = new Date(`${date}T00:00:00.000Z`);
  const day = value.getUTCDate();
  value.setUTCDate(1);
  value.setUTCMonth(value.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + 1, 0)).getUTCDate();
  value.setUTCDate(Math.min(day, lastDay));
  return value.toISOString().slice(0, 10);
}

function billingMonths(cycle) {
  return { monthly: 1, quarterly: 3, yearly: 12 }[cycle];
}

function billingPeriodEnd(start, cycle) {
  if (cycle === 'trial_7_days') return addDays(start, 6);
  return addDays(addMonths(start, billingMonths(cycle)), -1);
}

function toCents(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) : NaN;
}

router.get('/portal', authorize(...institutionAdminRoles), asyncHandler(async (req, res) => {
  if (!req.user.school_id) {
    return res.status(403).json({ message: 'This account is not linked to an institution.' });
  }
  const [[school]] = await pool.execute(
    `SELECT sc.id AS schoolId,sc.name AS schoolName,s.id AS subscriptionId,s.status AS subscriptionStatus,
      COALESCE(activeInvoice.plan_name,p.plan_name) AS planName,
      DATE_FORMAT(COALESCE(activeInvoice.period_start,s.starts_on),'%Y-%m-%d') AS startsOn,
      DATE_FORMAT(COALESCE(activeInvoice.period_end,s.expires_on),'%Y-%m-%d') AS expiresOn,
      DATEDIFF(COALESCE(activeInvoice.period_end,s.expires_on),CURDATE()) AS daysUntilExpiry
     FROM schools sc
     LEFT JOIN erp_subscriptions s ON s.school_id=sc.id
     LEFT JOIN erp_subscription_plans p ON p.id=s.plan_id
     LEFT JOIN erp_subscription_invoices activeInvoice ON activeInvoice.id=(
       SELECT i.id FROM erp_subscription_invoices i
       WHERE i.subscription_id=s.id AND i.status='paid'
         AND i.period_start<=CURDATE() AND i.period_end>=CURDATE()
       ORDER BY i.period_start DESC,i.id DESC LIMIT 1
     )
     WHERE sc.id=?`,
    [req.user.school_id]
  );
  if (!school) return res.status(404).json({ message: 'Institution not found.' });

  const [plans] = await pool.query(
    `SELECT id,plan_name AS planName,description,amount,currency,billing_cycle AS billingCycle,
      student_limit AS studentLimit,staff_limit AS staffLimit,modules
     FROM erp_subscription_plans WHERE is_active=1 ORDER BY amount,plan_name`
  );
  const [[pendingInvoice]] = await pool.execute(
    `SELECT id,invoice_no AS invoiceNo,plan_name AS planName,currency,amount,amount_paid AS amountPaid,
      DATE_FORMAT(due_date,'%Y-%m-%d') AS dueDate,status
     FROM erp_subscription_invoices
     WHERE school_id=? AND status IN ('unpaid','partial')
     ORDER BY id DESC LIMIT 1`,
    [req.user.school_id]
  );
  const [[scheduledRenewal]] = await pool.execute(
    `SELECT plan_name AS planName,DATE_FORMAT(period_start,'%Y-%m-%d') AS startsOn,
      DATE_FORMAT(period_end,'%Y-%m-%d') AS expiresOn
     FROM erp_subscription_invoices
     WHERE school_id=? AND status='paid' AND period_start>CURDATE() AND period_end>=CURDATE()
     ORDER BY period_start DESC,id DESC LIMIT 1`,
    [req.user.school_id]
  );

  res.json({
    schoolId: school.schoolId,
    schoolName: school.schoolName,
    subscription: {
      status: school.subscriptionId
        ? (school.subscriptionStatus === 'active' && Number(school.daysUntilExpiry) < 0
          ? 'expired' : school.subscriptionStatus)
        : 'unsubscribed',
      planName: school.planName,
      startsOn: school.startsOn,
      expiresOn: school.expiresOn,
      daysUntilExpiry: school.daysUntilExpiry === null ? null : Number(school.daysUntilExpiry)
    },
    plans: plans.map((plan) => ({
      ...plan,
      modules: typeof plan.modules === 'string' ? JSON.parse(plan.modules) : plan.modules
    })),
    pendingInvoice: pendingInvoice || null,
    scheduledRenewal: scheduledRenewal || null
  });
}));

router.get('/summary', asyncHandler(async (_req, res) => {
  const [[summary]] = await pool.query(
    `SELECT
      (SELECT COUNT(*) FROM schools) AS institutions,
      (SELECT COUNT(*) FROM erp_subscriptions s JOIN schools sc ON sc.id=s.school_id
        WHERE s.status='active' AND sc.status='active'
          AND (s.expires_on>=CURDATE() OR EXISTS (
            SELECT 1 FROM erp_subscription_invoices i WHERE i.subscription_id=s.id AND i.status='paid'
              AND i.period_start<=CURDATE() AND i.period_end>=CURDATE()
          ))) AS activeSubscriptions,
      (SELECT COUNT(*) FROM erp_subscriptions s JOIN schools sc ON sc.id=s.school_id
        WHERE sc.status='active' AND
          (s.status<>'active' OR (s.expires_on<CURDATE() AND NOT EXISTS (
            SELECT 1 FROM erp_subscription_invoices i WHERE i.subscription_id=s.id AND i.status='paid'
              AND i.period_start<=CURDATE() AND i.period_end>=CURDATE()
          )))) AS inactiveSubscriptions,
      (SELECT COUNT(*) FROM erp_subscription_invoices WHERE status IN ('unpaid','partial')) AS outstandingInvoices`
  );
  res.json({ summary });
}));

router.get('/plans', asyncHandler(async (_req, res) => {
  const [rows] = await pool.query(
    `SELECT id,plan_name AS planName,description,amount,currency,billing_cycle AS billingCycle,
      student_limit AS studentLimit,staff_limit AS staffLimit,modules,is_active AS isActive
     FROM erp_subscription_plans ORDER BY is_active DESC,amount,plan_name`
  );
  res.json({ plans: rows.map((row) => ({
    ...row,
    modules: typeof row.modules === 'string' ? JSON.parse(row.modules) : row.modules,
    isActive: Boolean(row.isActive)
  })) });
}));

router.post('/plans', asyncHandler(async (req, res) => {
  const plan = parsePlan(req.body);
  const [result] = await pool.execute(
    `INSERT INTO erp_subscription_plans
      (plan_name,description,amount,currency,billing_cycle,student_limit,staff_limit,modules,is_active,created_by)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [plan.name, plan.description, plan.amount, plan.currency, plan.cycle, plan.studentLimit,
      plan.staffLimit, JSON.stringify(plan.modules), plan.isActive, req.user.id]
  );
  res.status(201).json({ id: result.insertId, message: 'Subscription plan created.' });
}));

router.put('/plans/:id', asyncHandler(async (req, res) => {
  const plan = parsePlan(req.body);
  const [result] = await pool.execute(
    `UPDATE erp_subscription_plans SET plan_name=?,description=?,amount=?,currency=?,billing_cycle=?,
      student_limit=?,staff_limit=?,modules=?,is_active=? WHERE id=?`,
    [plan.name, plan.description, plan.amount, plan.currency, plan.cycle, plan.studentLimit,
      plan.staffLimit, JSON.stringify(plan.modules), plan.isActive, req.params.id]
  );
  if (!result.affectedRows) return res.status(404).json({ message: 'Subscription plan not found.' });
  res.json({ message: 'Subscription plan updated.' });
}));

router.get('/schools', asyncHandler(async (_req, res) => {
  const [rows] = await pool.query(
    `SELECT sc.id AS schoolId,sc.name AS schoolName,sc.code,sc.institution_type AS institutionType,
      sc.email,sc.status AS schoolStatus,s.id AS subscriptionId,s.subscription_no AS subscriptionNo,s.status AS subscriptionStatus,
      DATE_FORMAT(COALESCE(activeInvoice.period_start,s.starts_on),'%Y-%m-%d') AS startsOn,
      DATE_FORMAT(COALESCE(activeInvoice.period_end,s.expires_on),'%Y-%m-%d') AS expiresOn,
      COALESCE(activeInvoice.plan_name,p.plan_name) AS planName,
      CASE WHEN activeInvoice.id IS NOT NULL THEN activeInvoice.student_limit ELSE s.student_limit END AS studentLimit,
      CASE WHEN activeInvoice.id IS NOT NULL THEN activeInvoice.staff_limit ELSE s.staff_limit END AS staffLimit,
      (SELECT i.invoice_no FROM erp_subscription_invoices i
        WHERE i.school_id=sc.id AND i.status IN ('unpaid','partial') ORDER BY i.id DESC LIMIT 1) AS pendingInvoice
     FROM schools sc
     LEFT JOIN erp_subscriptions s ON s.school_id=sc.id
     LEFT JOIN erp_subscription_plans p ON p.id=s.plan_id
     LEFT JOIN erp_subscription_invoices activeInvoice ON activeInvoice.id=(
       SELECT i.id FROM erp_subscription_invoices i
       WHERE i.subscription_id=s.id AND i.status='paid'
         AND i.period_start<=CURDATE() AND i.period_end>=CURDATE()
       ORDER BY i.period_start DESC,i.id DESC LIMIT 1
     )
     ORDER BY sc.created_at DESC`
  );
  res.json({ subscriptions: rows.map((row) => ({
    ...row,
    subscriptionStatus: row.subscriptionId
      ? (row.subscriptionStatus === 'active' && row.expiresOn < new Date().toISOString().slice(0, 10)
        ? 'expired' : row.subscriptionStatus)
      : 'unsubscribed'
  })) });
}));

router.get('/invoices', asyncHandler(async (_req, res) => {
  const [rows] = await pool.query(
    `SELECT i.id,i.invoice_no AS invoiceNo,i.school_id AS schoolId,sc.name AS schoolName,
      i.plan_name AS planName,i.currency,i.amount,i.amount_paid AS amountPaid,
      DATE_FORMAT(i.period_start,'%Y-%m-%d') AS periodStart,
      DATE_FORMAT(i.period_end,'%Y-%m-%d') AS periodEnd,
      DATE_FORMAT(i.issue_date,'%Y-%m-%d') AS issueDate,
      DATE_FORMAT(i.due_date,'%Y-%m-%d') AS dueDate,
      i.status,i.created_at AS createdAt
     FROM erp_subscription_invoices i JOIN schools sc ON sc.id=i.school_id
     ORDER BY i.id DESC LIMIT 1000`
  );
  res.json({ invoices: rows });
}));

router.get('/invoices/:id', asyncHandler(async (req, res) => {
  const [[invoice]] = await pool.execute(
    `SELECT i.id,i.invoice_no AS invoiceNo,i.school_id AS schoolId,sc.name AS schoolName,
      COALESCE(i.bill_to_name,sc.name) AS billToName,COALESCE(i.bill_to_code,sc.code) AS billToCode,
      COALESCE(i.bill_to_email,sc.email) AS billToEmail,COALESCE(i.bill_to_phone,sc.phone) AS billToPhone,
      i.bill_to_city AS billToCity,i.bill_to_state AS billToState,i.bill_to_contact AS billToContact,
      i.plan_name AS planName,i.billing_cycle AS billingCycle,
      i.currency,i.amount,i.amount_paid AS amountPaid,i.modules,i.student_limit AS studentLimit,
      i.staff_limit AS staffLimit,
      DATE_FORMAT(i.period_start,'%Y-%m-%d') AS periodStart,
      DATE_FORMAT(i.period_end,'%Y-%m-%d') AS periodEnd,
      DATE_FORMAT(i.issue_date,'%Y-%m-%d') AS issueDate,
      DATE_FORMAT(i.due_date,'%Y-%m-%d') AS dueDate,i.status,i.created_at AS createdAt
     FROM erp_subscription_invoices i JOIN schools sc ON sc.id=i.school_id WHERE i.id=?`,
    [req.params.id]
  );
  if (!invoice) return res.status(404).json({ message: 'Invoice not found.' });
  invoice.modules = typeof invoice.modules === 'string' ? JSON.parse(invoice.modules) : invoice.modules;
  const [payments] = await pool.execute(
    `SELECT id,billing_no AS billingNo,amount,method,reference,notes,paid_at AS paidAt
     FROM erp_subscription_payments WHERE invoice_id=? ORDER BY paid_at,id`,
    [req.params.id]
  );
  res.json({ invoice, payments });
}));

router.post('/schools/:schoolId/assign', asyncHandler(async (req, res) => {
  const planId = Number(req.body.planId);
  if (!Number.isInteger(planId) || planId <= 0) return res.status(400).json({ message: 'Select a valid subscription plan.' });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[school]] = await conn.execute(
      `SELECT sc.id,sc.code,sc.name,sc.email,sc.phone,sc.city,sc.state,
        (SELECT u.name FROM users u JOIN roles r ON r.id=u.role_id
         WHERE u.school_id=sc.id AND r.name='School Admin' ORDER BY u.id LIMIT 1) AS contactName
       FROM schools sc WHERE sc.id=? FOR UPDATE`,
      [req.params.schoolId]
    );
    if (!school) {
      await conn.rollback();
      return res.status(404).json({ message: 'Institution not found.' });
    }
    const [[plan]] = await conn.execute(
      `SELECT id,plan_name AS planName,amount,currency,billing_cycle AS billingCycle,
        student_limit AS studentLimit,staff_limit AS staffLimit,modules
       FROM erp_subscription_plans WHERE id=? AND is_active=1`,
      [planId]
    );
    if (!plan) {
      await conn.rollback();
      return res.status(400).json({ message: 'Select an active subscription plan.' });
    }
    const dueDate = String(req.body.dueDate || '');
    if (plan.billingCycle !== 'trial_7_days' && !isValidDateOnly(dueDate)) {
      await conn.rollback();
      return res.status(400).json({ message: 'Choose a valid invoice due date.' });
    }
    const [[openInvoice]] = await conn.execute(
      `SELECT id FROM erp_subscription_invoices
       WHERE school_id=? AND status IN ('unpaid','partial') LIMIT 1 FOR UPDATE`,
      [school.id]
    );
    if (openInvoice) {
      await conn.rollback();
      return res.status(409).json({ message: 'This institution already has an unpaid invoice. Record its payment before assigning another subscription.' });
    }
    const [[scheduledInvoice]] = await conn.execute(
      `SELECT id FROM erp_subscription_invoices
       WHERE school_id=? AND status='paid' AND period_start>CURDATE() AND period_end>=CURDATE()
       LIMIT 1 FOR UPDATE`,
      [school.id]
    );
    if (scheduledInvoice) {
      await conn.rollback();
      return res.status(409).json({ message: 'A paid renewal is already scheduled for this institution.' });
    }
    const [todayRows] = await conn.query(`SELECT DATE_FORMAT(CURDATE(),'%Y-%m-%d') AS today`);
    const today = dateOnly(todayRows[0].today);
    if (plan.billingCycle !== 'trial_7_days' && dueDate < today) {
      await conn.rollback();
      return res.status(400).json({ message: 'Invoice due date cannot be before its issue date.' });
    }
    const [[current]] = await conn.execute(
      `SELECT s.id,s.subscription_no AS subscriptionNo,s.status,DATE_FORMAT(COALESCE((
         SELECT i.period_end FROM erp_subscription_invoices i
         WHERE i.subscription_id=s.id AND i.status='paid'
           AND i.period_start<=CURDATE() AND i.period_end>=CURDATE()
         ORDER BY i.period_start DESC,i.id DESC LIMIT 1
       ),s.expires_on),'%Y-%m-%d') AS expiresOn
       FROM erp_subscriptions s WHERE s.school_id=? FOR UPDATE`,
      [school.id]
    );
    const periodStart = current?.status === 'active' && current.expiresOn >= today
      ? addDays(current.expiresOn, 1)
      : today;
    const modules = typeof plan.modules === 'string' ? JSON.parse(plan.modules) : plan.modules;
    if (plan.billingCycle === 'trial_7_days') {
      if (current?.status === 'active' && current.expiresOn >= today) {
        await conn.rollback();
        return res.status(409).json({ message: 'A demo trial can only start after the current active subscription ends.' });
      }
      const periodEnd = billingPeriodEnd(today, plan.billingCycle);
      let subscriptionId = current?.id;
      let subscriptionNo = current?.subscriptionNo;
      if (!subscriptionId) {
        const [created] = await conn.execute(
          `INSERT INTO erp_subscriptions
            (school_id,plan_id,status,starts_on,expires_on,student_limit,staff_limit,modules,updated_by)
           VALUES (?,?, 'active',?,?,?,?,?,?)`,
          [school.id, plan.id, today, periodEnd, plan.studentLimit, plan.staffLimit, JSON.stringify(modules), req.user.id]
        );
        subscriptionId = created.insertId;
        subscriptionNo = formatRegistrationNumber('SUB', subscriptionId);
        await conn.execute('UPDATE erp_subscriptions SET subscription_no=? WHERE id=?', [subscriptionNo, subscriptionId]);
      } else {
        await conn.execute(
          `UPDATE erp_subscriptions SET plan_id=?,status='active',starts_on=?,expires_on=?,student_limit=?,
            staff_limit=?,modules=?,updated_by=? WHERE id=?`,
          [plan.id, today, periodEnd, plan.studentLimit, plan.staffLimit, JSON.stringify(modules), req.user.id, subscriptionId]
        );
        if (!subscriptionNo) {
          subscriptionNo = formatRegistrationNumber('SUB', subscriptionId);
          await conn.execute('UPDATE erp_subscriptions SET subscription_no=? WHERE id=?', [subscriptionNo, subscriptionId]);
        }
      }
      await conn.commit();
      return res.status(201).json({
        subscriptionNo,
        status: 'trial',
        startsOn: today,
        expiresOn: periodEnd,
        message: '7-day free demo trial activated. No invoice or payment is required.'
      });
    }
    const periodEnd = billingPeriodEnd(periodStart, plan.billingCycle);
    const invoicePlaceholder = `TMP-${crypto.randomBytes(12).toString('hex')}`;
    let subscriptionId = current?.id;
    let subscriptionNo = current?.subscriptionNo;
    if (!subscriptionId) {
      const [created] = await conn.execute(
        `INSERT INTO erp_subscriptions
          (school_id,plan_id,status,starts_on,expires_on,student_limit,staff_limit,modules,updated_by)
         VALUES (?,?, 'pending',?,?,?,?,?,?)`,
        [school.id, plan.id, periodStart, periodEnd, plan.studentLimit, plan.staffLimit, JSON.stringify(modules), req.user.id]
      );
      subscriptionId = created.insertId;
      subscriptionNo = formatRegistrationNumber('SUB', subscriptionId);
      await conn.execute('UPDATE erp_subscriptions SET subscription_no=? WHERE id=?', [subscriptionNo, subscriptionId]);
    } else if (!subscriptionNo) {
      subscriptionNo = formatRegistrationNumber('SUB', subscriptionId);
      await conn.execute('UPDATE erp_subscriptions SET subscription_no=? WHERE id=?', [subscriptionNo, subscriptionId]);
    }
    const [invoiceResult] = await conn.execute(
      `INSERT INTO erp_subscription_invoices
        (invoice_no,school_id,subscription_id,plan_id,plan_name,billing_cycle,modules,student_limit,staff_limit,
         currency,amount,period_start,period_end,issue_date,due_date,bill_to_name,bill_to_code,bill_to_email,
         bill_to_phone,bill_to_city,bill_to_state,bill_to_contact,status,created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'unpaid',?)`,
      [invoicePlaceholder, school.id, subscriptionId, plan.id, plan.planName, plan.billingCycle, JSON.stringify(modules),
        plan.studentLimit, plan.staffLimit, plan.currency, plan.amount, periodStart, periodEnd, today, dueDate,
        school.name, school.code, school.email, school.phone, school.city, school.state, school.contactName, req.user.id]
    );
    const invoiceNo = formatRegistrationNumber('INV', invoiceResult.insertId);
    await conn.execute('UPDATE erp_subscription_invoices SET invoice_no=? WHERE id=?', [invoiceNo, invoiceResult.insertId]);

    const freePlan = toCents(plan.amount) === 0;
    if (freePlan) {
      await conn.execute(
        `UPDATE erp_subscription_invoices SET status='paid' WHERE id=?`,
        [invoiceResult.insertId]
      );
      if (periodStart <= today) {
        await conn.execute(
          `UPDATE erp_subscriptions SET plan_id=?,status='active',starts_on=?,expires_on=?,student_limit=?,
            staff_limit=?,modules=?,updated_by=? WHERE id=?`,
          [plan.id, periodStart, periodEnd, plan.studentLimit, plan.staffLimit, JSON.stringify(modules), req.user.id, subscriptionId]
        );
      }
    }
    await conn.commit();
    res.status(201).json({
      invoiceId: invoiceResult.insertId,
      invoiceNo,
      subscriptionNo,
      status: freePlan ? 'paid' : 'unpaid',
      message: freePlan
        ? (periodStart <= today ? 'Free subscription activated.' : 'Free subscription renewal scheduled for the current term end.')
        : 'Invoice generated. Record payment to activate the subscription.'
    });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.post('/invoices/:id/payments', asyncHandler(async (req, res) => {
  const amountCents = toCents(req.body.amount);
  const method = String(req.body.method || '').trim().toLowerCase();
  if (!Number.isInteger(amountCents) || amountCents <= 0 || !paymentMethods.has(method)) {
    return res.status(400).json({ message: 'Enter a positive payment amount and valid payment method.' });
  }
  const paidAt = req.body.paidAt ? new Date(`${req.body.paidAt}T12:00:00.000Z`) : new Date();
  if (Number.isNaN(paidAt.getTime())) return res.status(400).json({ message: 'Enter a valid payment date.' });
  const paidAtSql = paidAt.toISOString().slice(0, 19).replace('T', ' ');
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[invoice]] = await conn.execute(
      `SELECT id,school_id AS schoolId,subscription_id AS subscriptionId,plan_id AS planId,
        amount,amount_paid AS amountPaid,period_start AS periodStart,period_end AS periodEnd,
        modules,student_limit AS studentLimit,staff_limit AS staffLimit,status
       FROM erp_subscription_invoices WHERE id=? FOR UPDATE`,
      [req.params.id]
    );
    if (!invoice) {
      await conn.rollback();
      return res.status(404).json({ message: 'Invoice not found.' });
    }
    if (invoice.status === 'paid' || invoice.status === 'void') {
      await conn.rollback();
      return res.status(400).json({ message: 'This invoice cannot accept another payment.' });
    }
    const dueCents = toCents(invoice.amount) - toCents(invoice.amountPaid);
    if (amountCents > dueCents) {
      await conn.rollback();
      return res.status(400).json({ message: 'Payment exceeds the invoice balance.' });
    }
    const [paymentResult] = await conn.execute(
      `INSERT INTO erp_subscription_payments (invoice_id,amount,method,reference,notes,paid_at,created_by)
       VALUES (?,?,?,?,?,?,?)`,
      [invoice.id, (amountCents / 100).toFixed(2), method, String(req.body.reference || '').trim() || null,
        String(req.body.notes || '').trim() || null, paidAtSql, req.user.id]
    );
    const billingNo = formatRegistrationNumber('BILL', paymentResult.insertId);
    await conn.execute('UPDATE erp_subscription_payments SET billing_no=? WHERE id=?', [billingNo, paymentResult.insertId]);
    const paidTotal = toCents(invoice.amountPaid) + amountCents;
    const invoicePaid = paidTotal === toCents(invoice.amount);
    await conn.execute(
      `UPDATE erp_subscription_invoices SET amount_paid=?,status=? WHERE id=?`,
      [(paidTotal / 100).toFixed(2), invoicePaid ? 'paid' : 'partial', invoice.id]
    );
    const [[todayRow]] = await conn.query(`SELECT DATE_FORMAT(CURDATE(),'%Y-%m-%d') AS today`);
    const startsNow = dateOnly(invoice.periodStart) <= dateOnly(todayRow.today);
    if (invoicePaid && startsNow) {
      const modules = typeof invoice.modules === 'string' ? JSON.parse(invoice.modules) : invoice.modules;
      await conn.execute(
        `UPDATE erp_subscriptions SET plan_id=?,status='active',starts_on=?,expires_on=?,student_limit=?,
          staff_limit=?,modules=?,updated_by=? WHERE id=?`,
        [invoice.planId, dateOnly(invoice.periodStart), dateOnly(invoice.periodEnd), invoice.studentLimit,
          invoice.staffLimit, JSON.stringify(modules), req.user.id, invoice.subscriptionId]
      );
    }
    await conn.commit();
    res.status(201).json({
      message: invoicePaid
        ? (startsNow ? 'Payment recorded and subscription activated.' : `Payment recorded. Renewal is scheduled for ${dateOnly(invoice.periodStart)}.`)
        : 'Partial payment recorded.',
      billingNo,
      status: invoicePaid ? 'paid' : 'partial',
      balance: ((toCents(invoice.amount) - paidTotal) / 100).toFixed(2)
    });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.post('/invoices/:id/void', asyncHandler(async (req, res) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[invoice]] = await conn.execute(
      'SELECT id,status FROM erp_subscription_invoices WHERE id=? FOR UPDATE',
      [req.params.id]
    );
    if (!invoice) {
      await conn.rollback();
      return res.status(404).json({ message: 'Invoice not found.' });
    }
    if (invoice.status === 'void') {
      await conn.commit();
      return res.json({ message: 'Invoice was already voided.' });
    }
    if (invoice.status !== 'unpaid') {
      await conn.rollback();
      return res.status(400).json({ message: 'Only unpaid invoices without recorded payments can be voided.' });
    }
    await conn.execute('UPDATE erp_subscription_invoices SET status=? WHERE id=?', ['void', invoice.id]);
    await conn.commit();
    res.json({ message: 'Invoice voided.' });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.post('/:id/cancel', asyncHandler(async (req, res) => {
  const [result] = await pool.execute(
    `UPDATE erp_subscriptions SET status='cancelled',updated_by=?
     WHERE id=? AND status='active'`,
    [req.user.id, req.params.id]
  );
  if (!result.affectedRows) return res.status(404).json({ message: 'Active subscription not found.' });
  res.json({ message: 'Subscription cancelled. Institution access is now restricted.' });
}));

module.exports = router;
