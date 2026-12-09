const router = require('express').Router();
const bcrypt = require('bcryptjs');
const pool = require('../config/db');
const asyncHandler = require('../utils/asyncHandler');
const { authenticate, authorize } = require('../middleware/auth');
const { formatRegistrationNumber } = require('../utils/registrationNumbers');

const adminRoles = ['School Admin', 'Principal', 'Administrator'];
const accountRoles = ['School Admin', 'Principal', 'Administrator', 'Teacher', 'Accountant', 'Librarian', 'Transport Manager', 'Driver'];
const elevatedRoles = ['School Admin', 'Principal', 'Administrator'];
router.use(authenticate, authorize(...adminRoles));

function schoolIdFor(req) {
  if (req.user.school_id) return Number(req.user.school_id);
  return Number(req.query.schoolId || req.body?.schoolId || 0) || null;
}

async function validateAssignments(conn, schoolId, assignments) {
  if (!Array.isArray(assignments) || !assignments.length) {
    throw Object.assign(new Error('Assign at least one class and section to the teacher.'), { status: 400 });
  }
  const unique = new Set();
  for (const assignment of assignments) {
    if (!assignment || typeof assignment !== 'object') {
      throw Object.assign(new Error('Choose valid class and section assignments.'), { status: 400 });
    }
    const classId = Number(assignment.classId);
    const sectionId = Number(assignment.sectionId);
    const key = `${classId}:${sectionId}`;
    if (!Number.isInteger(classId) || !Number.isInteger(sectionId) || unique.has(key)) {
      throw Object.assign(new Error('Choose valid, non-duplicate class and section assignments.'), { status: 400 });
    }
    const [rows] = await conn.execute(
      `SELECT c.id FROM classes c JOIN sections s ON s.class_id=c.id AND s.school_id=c.school_id
       WHERE c.id=? AND s.id=? AND c.school_id=?`,
      [classId, sectionId, schoolId]
    );
    if (!rows.length) {
      throw Object.assign(new Error('Every teacher assignment must use a section from this school and class.'), { status: 400 });
    }
    unique.add(key);
  }
  return assignments.map(({ classId, sectionId }) => [schoolId, Number(classId), Number(sectionId)]);
}

async function replaceAssignments(conn, teacherId, schoolId, assignmentRows) {
  await conn.execute('DELETE FROM erp_teacher_assignments WHERE teacher_id=? AND school_id=?', [teacherId, schoolId]);
  for (const [sid, classId, sectionId] of assignmentRows) {
    await conn.execute(
      'INSERT INTO erp_teacher_assignments (school_id,teacher_id,class_id,section_id) VALUES (?,?,?,?)',
      [sid, teacherId, classId, sectionId]
    );
  }
}

async function writeAudit(conn, schoolId, actorId, action, recordId, details) {
  await conn.execute(
    `INSERT INTO erp_audit_log (school_id,user_id,action,module,record_id,details)
     VALUES (?,?,?,'staff',?,?)`,
    [schoolId, actorId, action, recordId, JSON.stringify(details || {})]
  );
}

async function assertStaffCapacity(conn, schoolId) {
  const [paidPeriods] = await conn.execute(
    `SELECT i.staff_limit AS staffLimit FROM erp_subscription_invoices i
     JOIN erp_subscriptions s ON s.id=i.subscription_id AND s.status='active'
     WHERE i.school_id=? AND i.status='paid' AND i.period_start<=CURDATE() AND i.period_end>=CURDATE()
     ORDER BY i.period_start DESC,i.id DESC LIMIT 1`,
    [schoolId]
  );
  let subscription = paidPeriods[0];
  if (!subscription) {
    const [rows] = await conn.execute(
      `SELECT staff_limit AS staffLimit FROM erp_subscriptions
       WHERE school_id=? AND status='active' AND expires_on>=CURDATE()`,
      [schoolId]
    );
    subscription = rows[0];
  }
  if (!subscription) {
    throw Object.assign(new Error('An active subscription is required to manage staff accounts.'), { status: 402 });
  }
  if (subscription.staffLimit === null) return;
  const [[count]] = await conn.execute(
    `SELECT COUNT(*) AS total FROM users u JOIN roles r ON r.id=u.role_id
     WHERE u.school_id=? AND u.status='active' AND r.name NOT IN ('Student','Parent','Super Admin')`,
    [schoolId]
  );
  if (Number(count.total) >= Number(subscription.staffLimit)) {
    throw Object.assign(new Error(`The subscription limit of ${subscription.staffLimit} active staff accounts has been reached.`), { status: 403 });
  }
}

router.get('/', asyncHandler(async (req, res) => {
  const sid = schoolIdFor(req);
  if (!sid && req.user.role !== 'Super Admin') return res.status(400).json({ message: 'School context required.' });
  const [rows] = await pool.execute(
    `SELECT u.id,u.staff_no AS staffNo,u.name,u.email,u.phone,u.status,r.name AS role,u.school_id AS schoolId,
      GROUP_CONCAT(DISTINCT CONCAT(c.name,' / ',sec.name) ORDER BY c.display_order,c.name,sec.name SEPARATOR ', ') AS classAssignments
     FROM users u JOIN roles r ON r.id=u.role_id
     LEFT JOIN erp_teacher_assignments ta ON ta.teacher_id=u.id AND ta.school_id=u.school_id
     LEFT JOIN classes c ON c.id=ta.class_id
     LEFT JOIN sections sec ON sec.id=ta.section_id
     WHERE (? IS NULL OR u.school_id=?) AND r.name NOT IN ('Super Admin','Student','Parent')
     GROUP BY u.id ORDER BY u.name`,
    [sid, sid]
  );
  res.json({ staff: rows });
}));

router.get('/assignment-options', asyncHandler(async (req, res) => {
  const sid = schoolIdFor(req);
  if (!sid) return res.status(400).json({ message: 'Select a school first.' });
  const [classes] = await pool.execute(
    `SELECT c.id,c.name,s.id AS sectionId,s.name AS sectionName
     FROM classes c JOIN sections s ON s.class_id=c.id AND s.school_id=c.school_id
     WHERE c.school_id=? ORDER BY c.display_order,c.name,s.name`,
    [sid]
  );
  res.json({ classes });
}));

router.post('/', asyncHandler(async (req, res) => {
  const sid = schoolIdFor(req);
  const { name, email, phone, password } = req.body;
  const role = String(req.body.role || '').trim();
  const assignments = req.body.assignments || [];
  if (!sid) return res.status(400).json({ message: 'Select a school first.' });
  if (!String(name || '').trim() || !email || typeof password !== 'string' || password.length < 8 || !accountRoles.includes(role)) {
    return res.status(400).json({ message: 'Name, valid email, role and password (at least 8 characters) are required.' });
  }
  if (['Principal', 'Administrator'].includes(req.user.role) && elevatedRoles.includes(role)) {
    return res.status(403).json({ message: 'Only a School Admin can provision school administrator logins.' });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email))) {
    return res.status(400).json({ message: 'Email address is invalid.' });
  }
  if (role === 'Teacher' && (!Array.isArray(assignments) || !assignments.length)) {
    return res.status(400).json({ message: 'Assign at least one class and section to the teacher.' });
  }
  if (role !== 'Teacher' && Array.isArray(assignments) && assignments.length) {
    return res.status(400).json({ message: 'Class and section assignments are only valid for teachers.' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute('SELECT id FROM schools WHERE id=? FOR UPDATE', [sid]);
    await assertStaffCapacity(conn, sid);
    const assignmentRows = role === 'Teacher' ? await validateAssignments(conn, sid, assignments) : [];
    const [[roleRow]] = await conn.execute('SELECT id FROM roles WHERE name=?', [role]);
    if (!roleRow) throw Object.assign(new Error('Selected role is not configured.'), { status: 400 });
    const passwordHash = await bcrypt.hash(password, 12);
    const [created] = await conn.execute(
      `INSERT INTO users (school_id,role_id,name,email,phone,password_hash)
       VALUES (?,?,?,?,?,?)`,
      [sid, roleRow.id, String(name).trim(), String(email).trim().toLowerCase(), phone || null, passwordHash]
    );
    const staffNo = formatRegistrationNumber('STF', created.insertId);
    await conn.execute('UPDATE users SET staff_no=? WHERE id=?', [staffNo, created.insertId]);
    if (role === 'Teacher') await replaceAssignments(conn, created.insertId, sid, assignmentRows);
    await writeAudit(conn, sid, req.user.id, 'create_login', created.insertId, { name, email, role, assignments });
    await conn.commit();
    res.status(201).json({ id: created.insertId, staffNo, message: 'Staff login created successfully.' });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.get('/:id/assignments', asyncHandler(async (req, res) => {
  const sid = schoolIdFor(req);
  if (!sid) return res.status(400).json({ message: 'Select a school first.' });
  const [rows] = await pool.execute(
    `SELECT ta.class_id AS classId,ta.section_id AS sectionId
     FROM erp_teacher_assignments ta JOIN users u ON u.id=ta.teacher_id
     JOIN roles r ON r.id=u.role_id
     WHERE ta.teacher_id=? AND ta.school_id=? AND r.name='Teacher'`,
    [req.params.id, sid]
  );
  res.json({ assignments: rows });
}));

router.put('/:id/assignments', asyncHandler(async (req, res) => {
  const sid = schoolIdFor(req);
  if (!sid) return res.status(400).json({ message: 'Select a school first.' });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[teacher]] = await conn.execute(
      `SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id
       WHERE u.id=? AND u.school_id=? AND r.name='Teacher'`,
      [req.params.id, sid]
    );
    if (!teacher) {
      await conn.rollback();
      return res.status(404).json({ message: 'Teacher account not found.' });
    }
    const assignments = await validateAssignments(conn, sid, req.body.assignments);
    await replaceAssignments(conn, teacher.id, sid, assignments);
    await writeAudit(conn, sid, req.user.id, 'update_assignments', teacher.id, { assignments: req.body.assignments });
    await conn.commit();
    res.json({ message: 'Teacher class and section assignments updated.' });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.put('/:id', asyncHandler(async (req, res) => {
  const sid = schoolIdFor(req);
  const roleName = String(req.body.role || '').trim();
  const { status } = req.body;
  if (!sid) return res.status(400).json({ message: 'Select a school first.' });
  if (!status && !roleName) return res.status(400).json({ message: 'Nothing to update.' });
  if (status && !['active', 'inactive', 'locked'].includes(status)) {
    return res.status(400).json({ message: 'Unsupported account status.' });
  }
  if (roleName && !accountRoles.includes(roleName)) {
    return res.status(400).json({ message: 'Unsupported role.' });
  }
  if (Number(req.params.id) === Number(req.user.id)
    && ((status && status !== 'active') || (roleName && roleName !== req.user.role))) {
  return res.status(400).json({ message: 'You cannot disable or change your own administrator account.' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[member]] = await conn.execute(
      `SELECT u.id,u.status,r.name AS role FROM users u JOIN roles r ON r.id=u.role_id
       WHERE u.id=? AND u.school_id=?`,
      [req.params.id, sid]
    );
    if (!member) {
      await conn.rollback();
      return res.status(404).json({ message: 'Staff member not found.' });
    }
    if (status === 'active' && member.status !== 'active') {
      await conn.execute('SELECT id FROM schools WHERE id=? FOR UPDATE', [sid]);
      await assertStaffCapacity(conn, sid);
    }
    if (roleName === 'Teacher' && member.role !== 'Teacher') {
      await conn.rollback();
      return res.status(400).json({ message: 'Create a teacher login with class assignments instead.' });
    }
    if (roleName && elevatedRoles.includes(roleName) && roleName !== member.role
      && ['Principal', 'Administrator'].includes(req.user.role)) {
      await conn.rollback();
      return res.status(403).json({ message: 'Only a School Admin can assign school administrator roles.' });
    }
    const [result] = await conn.execute(
      `UPDATE users SET status=COALESCE(?,status),
       role_id=COALESCE((SELECT id FROM roles WHERE name=?),role_id) WHERE id=? AND school_id=?`,
      [status || null, roleName || null, req.params.id, sid]
    );
    if (roleName && roleName !== 'Teacher' && member.role === 'Teacher') {
      await conn.execute('DELETE FROM erp_teacher_assignments WHERE teacher_id=? AND school_id=?', [req.params.id, sid]);
    }
    await writeAudit(conn, sid, req.user.id, 'update_staff', req.params.id, { role: roleName || member.role, status: status || null });
    await conn.commit();
    if (!result.affectedRows) return res.status(404).json({ message: 'Staff member not found.' });
    res.json({ message: 'Staff updated successfully.' });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  const sid = schoolIdFor(req);
  if (!sid) return res.status(400).json({ message: 'Select a school first.' });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[member]] = await conn.execute(
      'SELECT id,status FROM users WHERE id=? AND school_id=? FOR UPDATE',
      [req.params.id, sid]
    );
    if (!member) {
      await conn.rollback();
      return res.status(404).json({ message: 'Staff member not found.' });
    }
    if (Number(member.id) === Number(req.user.id)) {
      await conn.rollback();
      return res.status(403).json({ message: 'You cannot disable your own login.' });
    }
    if (member.status === 'inactive') {
      await conn.commit();
      return res.json({ message: 'Staff login was already disabled.' });
    }
    await conn.execute(
      `UPDATE users SET status='inactive' WHERE id=? AND school_id=?`,
      [member.id, sid]
    );
    await writeAudit(conn, sid, req.user.id, 'disable_login', req.params.id, {});
    await conn.commit();
    res.json({ message: 'Staff login disabled.' });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

module.exports = router;
