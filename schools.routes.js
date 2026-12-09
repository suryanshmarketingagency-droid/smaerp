const router = require('express').Router();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const pool = require('../config/db');
const asyncHandler = require('../utils/asyncHandler');
const { authenticate, authorize } = require('../middleware/auth');
const { formatRegistrationNumber, institutionPrefix } = require('../utils/registrationNumbers');

router.use(authenticate, authorize('Super Admin'));

router.get('/', asyncHandler(async (req, res) => {
  const [rows] = await pool.execute(
    `SELECT s.id,s.name,s.code,s.institution_type AS institutionType,s.email,s.phone,s.city,s.state,s.status,
      (SELECT COUNT(*) FROM students st WHERE st.school_id=s.id) AS studentCount,
      p.plan_name AS planName,
      CASE WHEN sub.id IS NULL THEN 'unsubscribed'
        WHEN sub.status<>'active' THEN sub.status
        WHEN sub.expires_on<CURDATE() THEN 'expired'
        ELSE 'active' END AS subscriptionStatus,
      DATE_FORMAT(sub.expires_on,'%Y-%m-%d') AS subscriptionExpiresOn
     FROM schools s
     LEFT JOIN erp_subscriptions sub ON sub.school_id=s.id
     LEFT JOIN erp_subscription_plans p ON p.id=sub.plan_id
     ORDER BY s.created_at DESC`
  );
  res.json({ schools: rows });
}));

router.post('/', asyncHandler(async (req, res) => {
  const { name, institutionType, email, phone, city, state, adminName, adminEmail, adminPassword } = req.body;
  const type = institutionType || 'school';
  if (!name || !adminName || !adminEmail || !adminPassword || String(adminPassword).length < 8
      || !['school', 'college', 'institute'].includes(type)) {
    return res.status(400).json({ message: 'Institution name, valid type, admin name, admin email and a password of at least 8 characters are required.' });
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [school] = await conn.execute(
      `INSERT INTO schools (name,code,institution_type,email,phone,city,state)
       VALUES (?,?,?,?,?,?,?)`,
      [name.trim(),`TMP-${crypto.randomBytes(16).toString('hex')}`,type,email || null,phone || null,city || null,state || null]
    );
    const schoolCode = formatRegistrationNumber(institutionPrefix(type), school.insertId);
    await conn.execute('UPDATE schools SET code=? WHERE id=?', [schoolCode, school.insertId]);
    const [[role]] = await conn.execute('SELECT id FROM roles WHERE name=?', ['School Admin']);
    const hash = await bcrypt.hash(adminPassword, 12);
    const [admin] = await conn.execute(
      `INSERT INTO users (school_id,role_id,name,email,phone,password_hash)
       VALUES (?,?,?,?,?,?)`,
      [school.insertId,role.id,adminName.trim(),adminEmail.trim().toLowerCase(),phone || null,hash]
    );
    const adminStaffNo = formatRegistrationNumber('STF', admin.insertId);
    await conn.execute('UPDATE users SET staff_no=? WHERE id=?', [adminStaffNo, admin.insertId]);
    await conn.commit();
    res.status(201).json({
      message: 'Institution and administrator created.',
      schoolId: school.insertId,
      schoolCode,
      adminStaffNo
    });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.put('/:id', asyncHandler(async (req, res) => {
  const { name, institutionType, email, phone, city, state, status } = req.body;
  if (!name || (institutionType && !['school', 'college', 'institute'].includes(institutionType))) {
    return res.status(400).json({ message: 'Institution name and a valid institution type are required.' });
  }

  const [result] = await pool.execute(
    `UPDATE schools
     SET name=?, institution_type=?, email=?, phone=?, city=?, state=?, status=?
     WHERE id=?`,
    [String(name).trim(), institutionType || 'school', email || null, phone || null, city || null, state || null, status || 'active', req.params.id]
  );

  if (!result.affectedRows) {
    return res.status(404).json({ message: 'School not found.' });
  }

  res.json({ message: 'School updated successfully.' });
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  const [result] = await pool.execute('UPDATE schools SET status = ? WHERE id = ?', ['inactive', req.params.id]);
  if (!result.affectedRows) {
    const [[school]] = await pool.execute('SELECT id FROM schools WHERE id=?', [req.params.id]);
    if (!school) return res.status(404).json({ message: 'School not found.' });
  }
  res.json({ message: 'School archived.' });
}));

module.exports = router;
