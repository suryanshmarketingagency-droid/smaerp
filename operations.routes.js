const router = require('express').Router();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const pool = require('../config/db');
const asyncHandler = require('../utils/asyncHandler');
const { authenticate, authorize } = require('../middleware/auth');
const { formatRegistrationNumber, formatFeeReceiptNumber } = require('../utils/registrationNumbers');
const { generateStudentFeeRecords, refreshOverdueFees } = require('../services/feeGeneration');

const definitions = {
  admissions: { title: 'applicantName', required: ['applicantName', 'phone', 'desiredProgram'] },
  'staff-attendance': { title: 'staffName', required: ['staffId', 'date', 'status'] },
  fees: { title: 'feeType', required: ['studentId', 'feeType', 'amount', 'dueDate'] },
  exams: { title: 'examName', required: ['studentId', 'examName', 'subject', 'marksObtained', 'maxMarks'] },
  timetable: { title: 'subject', required: ['day', 'startTime', 'endTime', 'subject'] },
  programs: { title: 'programName', required: ['programName', 'department'] },
  notices: { title: 'title', required: ['title', 'message'] },
  library: { title: 'title', required: ['title', 'author', 'copiesTotal'] },
  transport: { title: 'routeName', required: ['routeName', 'vehicleNumber'] },
  inventory: { title: 'itemName', required: ['itemName', 'category', 'quantity'] },
  certificates: { title: 'certificateType', required: ['studentId', 'certificateType', 'issueDate'] }
};

const portalRoles = new Set(['Parent', 'Student']);
const privilegedRoles = ['School Admin', 'Principal', 'Administrator'];
const teacherModules = new Set(['attendance', 'exams', 'timetable', 'notices']);
const statusValues = {
  admissions: ['applied', 'under_review', 'approved', 'rejected', 'enrolled'],
  'staff-attendance': ['present', 'absent', 'late', 'leave'],
  fees: ['pending', 'partial', 'paid', 'overdue', 'waived'],
  notices: ['draft', 'published', 'archived'],
  library: ['active', 'inactive'],
  transport: ['active', 'inactive'],
  inventory: ['active', 'inactive'],
  certificates: ['issued', 'revoked']
};

function schoolIdFor(req) {
  if (req.user.school_id) return Number(req.user.school_id);
  return Number(req.query.schoolId || req.body?.schoolId || 0) || null;
}

async function permissionFor(user, schoolId, module) {
  const planModules = await subscriptionModulesFor(user, schoolId);
  if (!planModules.has(module)) return { canView: 0, canManage: 0 };
  const [rows] = await pool.execute(
    `SELECT can_view AS canView, can_manage AS canManage
     FROM erp_role_permissions
     WHERE role_name=? AND module=? AND school_id IN (0, ?)
     ORDER BY school_id DESC LIMIT 1`,
    [user.role, module, schoolId || 0]
  );
  return rows[0] || { canView: 0, canManage: 0 };
}

async function subscriptionModulesFor(user, schoolId) {
  if (!user.subscriptionModulesCache) user.subscriptionModulesCache = new Map();
  const key = Number(schoolId);
  if (!user.subscriptionModulesCache.has(key)) {
    const [rows] = await pool.execute(
      `SELECT i.modules FROM erp_subscription_invoices i
       JOIN erp_subscriptions s ON s.id=i.subscription_id AND s.status='active'
       WHERE i.school_id=? AND i.status='paid' AND i.period_start<=CURDATE() AND i.period_end>=CURDATE()
       ORDER BY i.period_start DESC,i.id DESC LIMIT 1`,
      [schoolId]
    );
    let value = rows.length
      ? (typeof rows[0].modules === 'string' ? JSON.parse(rows[0].modules) : rows[0].modules)
      : [];
    if (!rows.length) {
      const [subscriptionRows] = await pool.execute(
        `SELECT modules FROM erp_subscriptions
         WHERE school_id=? AND status='active' AND expires_on>=CURDATE()`,
        [schoolId]
      );
      value = subscriptionRows.length
        ? (typeof subscriptionRows[0].modules === 'string' ? JSON.parse(subscriptionRows[0].modules) : subscriptionRows[0].modules)
        : [];
    }
    user.subscriptionModulesCache.set(key, new Set(Array.isArray(value) ? value : []));
  }
  return user.subscriptionModulesCache.get(key);
}

async function assertPlanModule(user, schoolId, module) {
  const modules = await subscriptionModulesFor(user, schoolId);
  if (!modules.has(module)) {
    throw Object.assign(new Error(`The current subscription does not include ${module}.`), { status: 403 });
  }
}

async function writeAudit(conn, schoolId, userId, action, module, recordId, details = null) {
  await conn.execute(
    `INSERT INTO erp_audit_log (school_id,user_id,action,module,record_id,details)
     VALUES (?,?,?,?,?,?)`,
    [schoolId, userId, action, module, recordId || null, details ? JSON.stringify(details) : null]
  );
}

function validateData(module, input) {
  const definition = definitions[module];
  if (!definition || !input || typeof input !== 'object' || Array.isArray(input)) {
    return 'Invalid record data.';
  }
  for (const key of definition.required) {
    const value = input[key];
    if (value === undefined || value === null || String(value).trim() === '') {
      return `${key} is required.`;
    }
  }
  if (statusValues[module] && input.status && !statusValues[module].includes(input.status)) {
    return 'Invalid status.';
  }
  for (const key of ['amount', 'paidAmount', 'marksObtained', 'maxMarks', 'credits', 'copiesTotal', 'copiesAvailable', 'quantity', 'seats', 'workloadHours']) {
    if (input[key] !== undefined && input[key] !== '' && (!Number.isFinite(Number(input[key])) || Number(input[key]) < 0)) {
      return `${key} must be a non-negative number.`;
    }
  }
  if (input.maxMarks !== undefined && Number(input.maxMarks) <= 0) return 'maxMarks must be greater than zero.';
  if (input.marksObtained !== undefined && input.maxMarks !== undefined
      && Number(input.marksObtained) > Number(input.maxMarks)) return 'Marks obtained cannot exceed maximum marks.';
  if (input.paidAmount !== undefined && input.amount !== undefined
      && Number(input.paidAmount) > Number(input.amount)) return 'Amount received cannot exceed the total amount.';
  if (module === 'fees' && Number(input.amount) <= 0) return 'Fee amount must be greater than zero.';
  if (input.copiesAvailable !== undefined && input.copiesTotal !== undefined
      && Number(input.copiesAvailable) > Number(input.copiesTotal)) return 'Available copies cannot exceed total copies.';
  if (input.startTime && input.endTime && input.startTime >= input.endTime) return 'End time must be after start time.';
  const dateFields = ['applicationDate', 'dueDate', 'examDate', 'publishAt', 'issueDate', 'date'];
  for (const key of dateFields) {
    if (input[key]) {
      const parsed = new Date(`${input[key]}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input[key]) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== input[key]) {
        return `${key} must be a valid date.`;
      }
    }
  }
  if (input.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(input.email))) {
    return 'Email address is invalid.';
  }
  return null;
}

async function linkedStudents(userId, schoolId) {
  const [rows] = await pool.execute(
    'SELECT student_id AS studentId FROM erp_student_user_links WHERE user_id=? AND school_id=?',
    [userId, schoolId]
  );
  return rows.map((row) => Number(row.studentId));
}

async function validateStudent(schoolId, studentId) {
  const [rows] = await pool.execute(
    'SELECT id FROM students WHERE id=? AND school_id=? AND status <> "inactive"',
    [studentId, schoolId]
  );
  return rows.length > 0;
}

async function validateClassSection(schoolId, data) {
  const classId = data.classId ? Number(data.classId) : null;
  const sectionId = data.sectionId ? Number(data.sectionId) : null;
  if (data.classId && (!Number.isInteger(classId) || classId <= 0)) {
    return 'Choose a valid class.';
  }
  if (data.sectionId && (!Number.isInteger(sectionId) || sectionId <= 0 || !classId)) {
    return 'Choose a valid section and its class.';
  }
  if (classId) {
    const [classes] = await pool.execute('SELECT id FROM classes WHERE id=? AND school_id=?', [classId, schoolId]);
    if (!classes.length) return 'Class does not belong to this school.';
  }
  if (sectionId) {
    const [sections] = await pool.execute(
      'SELECT id FROM sections WHERE id=? AND class_id=? AND school_id=?',
      [sectionId, classId, schoolId]
    );
    if (!sections.length) return 'Section does not belong to the selected class.';
  }
  return null;
}

async function teacherAssignments(userId, schoolId) {
  const [rows] = await pool.execute(
    `SELECT ta.class_id AS classId,ta.section_id AS sectionId,sec.name AS sectionName
     FROM erp_teacher_assignments ta JOIN sections sec ON sec.id=ta.section_id
     WHERE ta.teacher_id=? AND ta.school_id=?`,
    [userId, schoolId]
  );
  return rows;
}

async function teacherCanAccessStudent(userId, schoolId, studentId) {
  const [rows] = await pool.execute(
    `SELECT 1 FROM students s JOIN erp_teacher_assignments ta
       ON ta.school_id=s.school_id AND ta.class_id=s.class_id AND ta.section_id=s.section_id
     WHERE s.id=? AND s.school_id=? AND ta.teacher_id=? LIMIT 1`,
    [studentId, schoolId, userId]
  );
  return rows.length > 0;
}

async function assertTeacherRecordScope(userId, schoolId, module, data) {
  const assignments = await teacherAssignments(userId, schoolId);
  if (module === 'exams') {
    if (!data.studentId || !(await teacherCanAccessStudent(userId, schoolId, data.studentId))) {
      throw Object.assign(new Error('You can only manage exam results for students in your assigned class sections.'), { status: 403 });
    }
    return;
  }
  const classId = Number(data.classId);
  const sectionId = Number(data.sectionId);
  const isAssigned = assignments.some((item) => Number(item.classId) === classId
    && (Number.isInteger(sectionId)
      ? Number(item.sectionId) === sectionId
      : module === 'timetable' && String(item.sectionName).toLowerCase() === String(data.section || '').toLowerCase()));
  if (!Number.isInteger(classId) || !isAssigned) {
    throw Object.assign(new Error(`Choose a class section assigned to your teacher account.`), { status: 403 });
  }
}

router.use(authenticate, (req, res, next) => {
  if (req.user.role === 'Super Admin') {
    return res.status(403).json({ message: 'Super Admin access is limited to institutions and subscriptions.' });
  }
  next();
});

router.get('/my-students', asyncHandler(async (req, res) => {
  if (!portalRoles.has(req.user.role)) return res.status(403).json({ message: 'This endpoint is for linked portal accounts.' });
  const sid = schoolIdFor(req);
  if (!sid) return res.json({ students: [] });
  const [rows] = await pool.execute(
    `SELECT s.id,s.admission_no AS admissionNo,s.first_name AS firstName,s.last_name AS lastName,
      s.class_id AS classId,s.section_id AS sectionId
     FROM erp_student_user_links l JOIN students s ON s.id=l.student_id
     WHERE l.user_id=? AND l.school_id=? ORDER BY s.first_name`,
    [req.user.id, sid]
  );
  res.json({ students: rows });
}));

router.get('/staff', authorize(...privilegedRoles, 'Accountant', 'Librarian', 'Transport Manager'), asyncHandler(async (req, res) => {
  const sid = schoolIdFor(req);
  if (!sid) return res.status(400).json({ message: 'Select a school first.' });
  const [rows] = await pool.execute(
    `SELECT u.id,u.name,u.email,r.name AS role
     FROM users u JOIN roles r ON r.id=u.role_id
     WHERE u.school_id=? AND u.status='active' AND r.name NOT IN ('Student','Parent','Super Admin')
     ORDER BY u.name LIMIT 1000`,
    [sid]
  );
  res.json({ staff: rows });
}));

router.get('/students', authorize(...privilegedRoles, 'Accountant', 'Teacher', 'Librarian', 'Transport Manager'), asyncHandler(async (req, res) => {
  const sid = schoolIdFor(req);
  if (!sid) return res.status(400).json({ message: 'Select a school first.' });
  let scope = '';
  const params = [sid];
  if (req.user.role === 'Teacher') {
    scope = ` AND EXISTS (SELECT 1 FROM erp_teacher_assignments ta
      WHERE ta.teacher_id=? AND ta.school_id=students.school_id AND ta.class_id=students.class_id AND ta.section_id=students.section_id)`;
    params.push(req.user.id);
  }
  const [rows] = await pool.execute(
    `SELECT students.id,students.admission_no AS admissionNo,students.first_name AS firstName,students.last_name AS lastName,
      students.class_id AS classId,students.section_id AS sectionId,students.guardian_name AS guardianName,
      c.name AS className,sec.name AS sectionName
     FROM students LEFT JOIN classes c ON c.id=students.class_id LEFT JOIN sections sec ON sec.id=students.section_id
     WHERE students.school_id=? AND students.status='active'${scope}
     ORDER BY students.first_name,students.last_name LIMIT 1000`,
    params
  );
  res.json({ students: rows });
}));

router.get('/access', asyncHandler(async (req, res) => {
  const sid = schoolIdFor(req);
  if (!sid) return res.status(400).json({ message: 'Select a school first.' });
  const modules = Object.keys(definitions).concat('attendance');
  const access = {};
  for (const module of modules) {
    access[module] = await permissionFor(req.user, sid, module);
  }
  if (req.user.role === 'Teacher') {
    for (const module of modules) {
      if (!teacherModules.has(module)) access[module] = { canView: 0, canManage: 0 };
    }
  }
  const planModules = await subscriptionModulesFor(req.user, sid);
  if (privilegedRoles.includes(req.user.role)) {
    access.portalUsers = { canView: Number(planModules.has('portal-users')), canManage: Number(planModules.has('portal-users')) };
    access.permissions = { canView: Number(planModules.has('permissions')), canManage: Number(planModules.has('permissions')) };
    access.audit = { canView: Number(planModules.has('audit')), canManage: 0 };
    access.reports = { canView: Number(planModules.has('reports')), canManage: 0 };
  } else {
    access.reports = {
      canView: Number(planModules.has('reports') && Object.values(access).some((item) => item.canView)),
      canManage: 0
    };
  }
  res.json({ access });
}));

router.get('/permissions', authorize(...privilegedRoles), asyncHandler(async (req, res) => {
  const sid = schoolIdFor(req);
  if (!sid) return res.status(400).json({ message: 'Select a school first.' });
  await assertPlanModule(req.user, sid, 'permissions');
  const [rows] = await pool.execute(
    `SELECT school_id AS schoolId, role_name AS role, module, can_view AS canView, can_manage AS canManage
     FROM erp_role_permissions WHERE school_id IN (0,?)
     ORDER BY role_name, module, school_id ASC`,
    [sid]
  );
  res.json({ permissions: rows });
}));

router.put('/permissions', authorize(...privilegedRoles), asyncHandler(async (req, res) => {
  const sid = schoolIdFor(req);
  const { role, module, canView, canManage } = req.body;
  const editableRoles = ['School Admin', 'Principal', 'Administrator', 'Accountant', 'Teacher', 'Student', 'Parent', 'Librarian', 'Transport Manager', 'Driver'];
  const editableModules = Object.keys(definitions).concat('attendance');
  if (!sid) return res.status(400).json({ message: 'Select a school first.' });
  await assertPlanModule(req.user, sid, 'permissions');
  if (!editableRoles.includes(role) || !editableModules.includes(module)) {
    return res.status(400).json({ message: 'Unsupported role or module.' });
  }
  if (role === 'Teacher' && !teacherModules.has(module) && (canView || canManage)) {
    return res.status(400).json({ message: 'Teacher access is limited to attendance, exams, timetables and notices.' });
  }
  if (typeof canView !== 'boolean' || typeof canManage !== 'boolean' || (canManage && !canView)) {
    return res.status(400).json({ message: 'Management access requires view access.' });
  }
  await pool.execute(
    `INSERT INTO erp_role_permissions (school_id,role_name,module,can_view,can_manage)
     VALUES (?,?,?,?,?)
     ON DUPLICATE KEY UPDATE can_view=VALUES(can_view), can_manage=VALUES(can_manage)`,
    [sid, role, module, Number(canView), Number(canManage)]
  );
  res.json({ message: 'Role permissions saved.' });
}));

router.get('/audit', authorize(...privilegedRoles), asyncHandler(async (req, res) => {
  const sid = schoolIdFor(req);
  if (!sid) return res.status(400).json({ message: 'Select a school first.' });
  await assertPlanModule(req.user, sid, 'audit');
  const [rows] = await pool.execute(
    `SELECT a.id,a.action,a.module,a.record_id AS recordId,a.details,a.created_at AS createdAt,u.name AS userName
     FROM erp_audit_log a LEFT JOIN users u ON u.id=a.user_id
     WHERE a.school_id=? ORDER BY a.created_at DESC LIMIT 500`,
    [sid]
  );
  res.json({ audit: rows });
}));

router.get('/portal-users', authorize(...privilegedRoles), asyncHandler(async (req, res) => {
  const sid = schoolIdFor(req);
  if (!sid) return res.status(400).json({ message: 'Select a school first.' });
  await assertPlanModule(req.user, sid, 'portal-users');
  const [rows] = await pool.execute(
    `SELECT u.id,u.name,u.email,u.phone,u.status,r.name AS role,
      GROUP_CONCAT(DISTINCT s.first_name, ' ', COALESCE(s.last_name,'') ORDER BY s.first_name SEPARATOR ', ') AS linkedStudents
     FROM users u
     JOIN roles r ON r.id=u.role_id
     JOIN erp_student_user_links l ON l.user_id=u.id AND l.school_id=?
     JOIN students s ON s.id=l.student_id
     WHERE u.school_id=? AND r.name IN ('Parent','Student')
     GROUP BY u.id ORDER BY u.name`,
    [sid, sid]
  );
  res.json({ users: rows });
}));

router.post('/portal-users', authorize(...privilegedRoles), asyncHandler(async (req, res) => {
  const sid = schoolIdFor(req);
  const { name, email, password, phone, role, studentIds } = req.body;
  const ids = [...new Set((Array.isArray(studentIds) ? studentIds : []).map(Number).filter(Number.isInteger))];
  if (!sid) return res.status(400).json({ message: 'Select a school first.' });
  await assertPlanModule(req.user, sid, 'portal-users');
  if (!['Parent', 'Student'].includes(role) || !name || !email || typeof password !== 'string' || password.length < 8 || !ids.length) {
    return res.status(400).json({ message: 'Name, email, password (8+ characters), portal role and linked student are required.' });
  }
  if (role === 'Student' && ids.length !== 1) {
    return res.status(400).json({ message: 'A student portal account must be linked to exactly one student.' });
  }
  for (const studentId of ids) {
    if (!(await validateStudent(sid, studentId))) {
      return res.status(400).json({ message: 'Every linked student must belong to this school.' });
    }
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[roleRow]] = await conn.execute('SELECT id FROM roles WHERE name=?', [role]);
    if (!roleRow) throw Object.assign(new Error(`The ${role} role is missing; run the seed script first.`), { status: 400 });
    const passwordHash = await bcrypt.hash(password, 12);
    const [user] = await conn.execute(
      `INSERT INTO users (school_id,role_id,name,email,phone,password_hash)
       VALUES (?,?,?,?,?,?)`,
      [sid, roleRow.id, String(name).trim(), String(email).trim().toLowerCase(), phone || null, passwordHash]
    );
    for (const studentId of ids) {
      await conn.execute(
        'INSERT INTO erp_student_user_links (school_id,user_id,student_id,relationship_type) VALUES (?,?,?,?)',
        [sid, user.insertId, studentId, role === 'Student' ? 'student' : 'parent']
      );
    }
    await writeAudit(conn, sid, req.user.id, 'create_portal_account', 'permissions', user.insertId, { role, studentIds: ids });
    await conn.commit();
    res.status(201).json({ message: 'Portal account created and linked to student records.' });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.delete('/portal-users/:id', authorize(...privilegedRoles), asyncHandler(async (req, res) => {
  const schoolId = schoolIdFor(req);
  if (!schoolId) return res.status(400).json({ message: 'Select a school first.' });
  await assertPlanModule(req.user, schoolId, 'portal-users');
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[account]] = await conn.execute(
      `SELECT u.id,u.status,r.name AS role FROM users u JOIN roles r ON r.id=u.role_id
       WHERE u.id=? AND u.school_id=? AND r.name IN ('Parent','Student') FOR UPDATE`,
      [req.params.id, schoolId]
    );
    if (!account) {
      await conn.rollback();
      return res.status(404).json({ message: 'Portal account not found.' });
    }
    if (account.status !== 'inactive') {
      await conn.execute('UPDATE users SET status="inactive" WHERE id=? AND school_id=?', [account.id, schoolId]);
      await writeAudit(conn, schoolId, req.user.id, 'disable_portal_account', 'portal-users', account.id, { role: account.role });
    }
    await conn.commit();
    res.json({ message: 'Portal account disabled. Student links and audit history were retained.' });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.get('/:module', asyncHandler(async (req, res) => {
  const { module } = req.params;
  if (!definitions[module] && module !== 'attendance') {
    return res.status(404).json({ message: 'Unknown management module.' });
  }
  const sid = schoolIdFor(req);
  if (!sid) return res.status(400).json({ message: 'Select a school first.' });
  if (req.user.role === 'Teacher' && !teacherModules.has(module)) {
    return res.status(403).json({ message: 'Teachers can only access assigned-class attendance, exams, timetables and notices.' });
  }
  const permission = await permissionFor(req.user, sid, module);
  if (!permission.canView) return res.status(403).json({ message: 'You do not have permission to view this module.' });

  if (module === 'fees') {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await refreshOverdueFees(conn, sid);
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
  }

  if (module === 'attendance') {
    let linked = [];
    if (portalRoles.has(req.user.role)) linked = await linkedStudents(req.user.id, sid);
    const ids = req.user.role === 'Student' ? [Number((await linkedStudents(req.user.id, sid))[0] || 0)] : linked;
    let sql = `SELECT a.id,a.student_id AS studentId,a.attendance_date AS date,a.status,a.remarks,
      s.admission_no AS admissionNo,s.first_name AS firstName,s.last_name AS lastName
      FROM attendance a JOIN students s ON s.id=a.student_id
      WHERE a.school_id=?`;
    const params = [sid];
    if (portalRoles.has(req.user.role)) {
      if (!ids.length) return res.json({ records: [] });
      sql += ` AND a.student_id IN (${ids.map(() => '?').join(',')})`;
      params.push(...ids);
    }
    if (req.user.role === 'Teacher') {
      sql += ` AND EXISTS (SELECT 1 FROM erp_teacher_assignments ta
        WHERE ta.teacher_id=? AND ta.school_id=s.school_id AND ta.class_id=s.class_id AND ta.section_id=s.section_id)`;
      params.push(req.user.id);
    }
    if (req.query.date) {
      sql += ' AND a.attendance_date=?';
      params.push(req.query.date);
    }
    sql += ' ORDER BY a.attendance_date DESC, s.first_name LIMIT 1000';
    const [rows] = await pool.execute(sql, params);
    return res.json({ records: rows });
  }

  const params = [sid, module];
  let where = 'school_id=? AND module=?';
  if (portalRoles.has(req.user.role)) {
    if (module === 'notices') {
      where += ` AND status='published'`;
    } else if (module === 'library') {
      where += ` AND status='active'`;
    } else {
      const ids = await linkedStudents(req.user.id, sid);
      if (!ids.length) return res.json({ records: [] });
      const linkedStudent = req.user.role === 'Student' ? ids.slice(0, 1) : ids;
      if (module === 'timetable') {
        const [students] = await pool.execute(
          `SELECT DISTINCT class_id AS classId FROM students WHERE school_id=?
           AND id IN (${linkedStudent.map(() => '?').join(',')}) AND class_id IS NOT NULL`,
          [sid, ...linkedStudent]
        );
        const classIds = students.map((row) => row.classId);
        if (!classIds.length) return res.json({ records: [] });
        where += ` AND JSON_UNQUOTE(JSON_EXTRACT(data,'$.classId')) IN (${classIds.map(() => '?').join(',')})`;
        params.push(...classIds);
      } else {
        where += ` AND JSON_UNQUOTE(JSON_EXTRACT(data,'$.studentId')) IN (${linkedStudent.map(() => '?').join(',')})`;
        params.push(...linkedStudent);
      }
    }
  }
  const [rows] = await pool.execute(
    `SELECT id,title,status,data,created_at AS createdAt,updated_at AS updatedAt
     FROM erp_records WHERE ${where} ORDER BY created_at DESC LIMIT 1000`,
    params
  );
  let records = rows.map((row) => ({ ...row, data: typeof row.data === 'string' ? JSON.parse(row.data) : row.data }));
  if (req.user.role === 'Teacher') {
    const assignments = await teacherAssignments(req.user.id, sid);
    if (module === 'exams') {
      const [studentRows] = await pool.execute(
        `SELECT id FROM students WHERE school_id=? AND status='active'
         AND EXISTS (SELECT 1 FROM erp_teacher_assignments ta
           WHERE ta.teacher_id=? AND ta.school_id=students.school_id
             AND ta.class_id=students.class_id AND ta.section_id=students.section_id)`,
        [sid, req.user.id]
      );
      const ids = new Set(studentRows.map((row) => Number(row.id)));
      records = records.filter(({ data }) => ids.has(Number(data.studentId)));
    } else {
      records = records.filter(({ data }) => assignments.some((assignment) => (
        Number(data.classId) === Number(assignment.classId)
        && (module === 'notices'
          ? (!data.sectionId || Number(data.sectionId) === Number(assignment.sectionId))
          : (data.sectionId
            ? Number(data.sectionId) === Number(assignment.sectionId)
            : String(data.section || '').toLowerCase() === String(assignment.sectionName || '').toLowerCase()))
      )));
    }
  }
  if (module === 'notices' && portalRoles.has(req.user.role)) {
    const linked = await linkedStudents(req.user.id, sid);
    let linkedClasses = [];
    if (linked.length) {
      const [students] = await pool.execute(
        `SELECT class_id AS classId,section_id AS sectionId FROM students
         WHERE school_id=? AND id IN (${linked.map(() => '?').join(',')})`,
        [sid, ...linked]
      );
      linkedClasses = students;
    }
    records = records.filter(({ data }) => {
      if (data.audience && data.audience !== 'all' && data.audience !== req.user.role) return false;
      if (data.publishAt && String(data.publishAt).slice(0, 10) > new Date().toISOString().slice(0, 10)) return false;
      if (data.classId && !linkedClasses.some((student) => Number(student.classId) === Number(data.classId))) return false;
      if (data.sectionId && !linkedClasses.some((student) => (
        Number(student.classId) === Number(data.classId) && Number(student.sectionId) === Number(data.sectionId)
      ))) return false;
      return true;
    });
  }
  if (module === 'timetable' && portalRoles.has(req.user.role)) {
    const linked = await linkedStudents(req.user.id, sid);
    if (linked.length) {
      const [students] = await pool.execute(
        `SELECT class_id AS classId,section_id AS sectionId FROM students
         WHERE school_id=? AND id IN (${linked.map(() => '?').join(',')})`,
        [sid, ...linked]
      );
      records = records.filter(({ data }) => !data.sectionId || students.some((student) => (
        Number(student.classId) === Number(data.classId) && Number(student.sectionId) === Number(data.sectionId)
      )));
    } else {
      records = [];
    }
  }
  res.json({ records });
}));

router.post('/attendance', asyncHandler(async (req, res) => {
  const sid = schoolIdFor(req);
  if (!sid) return res.status(400).json({ message: 'Select a school first.' });
  const permission = await permissionFor(req.user, sid, 'attendance');
  if (!permission.canManage) return res.status(403).json({ message: 'You do not have permission to mark attendance.' });
  const { studentId, date, status, remarks } = req.body;
  if (!studentId || !date || !['present', 'absent', 'late', 'leave'].includes(status)) {
    return res.status(400).json({ message: 'Student, date and a valid attendance status are required.' });
  }
  if (!(await validateStudent(sid, studentId))) return res.status(400).json({ message: 'Student does not belong to this school.' });
  if (req.user.role === 'Teacher' && !(await teacherCanAccessStudent(req.user.id, sid, studentId))) {
    return res.status(403).json({ message: 'You can only mark attendance for students in your assigned class sections.' });
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [result] = await conn.execute(
      `INSERT INTO attendance (school_id,student_id,attendance_date,status,remarks,marked_by)
       VALUES (?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE status=VALUES(status), remarks=VALUES(remarks), marked_by=VALUES(marked_by)`,
      [sid, studentId, date, status, remarks || null, req.user.id]
    );
    const [rows] = await conn.execute(
      'SELECT id FROM attendance WHERE school_id=? AND student_id=? AND attendance_date=?',
      [sid, studentId, date]
    );
    await writeAudit(conn, sid, req.user.id, 'upsert', 'attendance', rows[0]?.id, { studentId, date, status });
    await conn.commit();
    res.status(201).json({ message: 'Attendance saved.', id: rows[0]?.id, changed: result.affectedRows > 0 });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.put('/attendance/:id', asyncHandler(async (req, res) => {
  const schoolId = schoolIdFor(req);
  if (!schoolId) return res.status(400).json({ message: 'Select a school first.' });
  const permission = await permissionFor(req.user, schoolId, 'attendance');
  if (!permission.canManage) return res.status(403).json({ message: 'You do not have permission to edit attendance.' });
  const { studentId, date, status, remarks } = req.body;
  if (!studentId || !date || !['present', 'absent', 'late', 'leave'].includes(status)) {
    return res.status(400).json({ message: 'Student, date and a valid attendance status are required.' });
  }
  if (!(await validateStudent(schoolId, studentId))) {
    return res.status(400).json({ message: 'Student does not belong to this school.' });
  }
  if (req.user.role === 'Teacher' && !(await teacherCanAccessStudent(req.user.id, schoolId, studentId))) {
    return res.status(403).json({ message: 'You can only manage attendance for students in your assigned class sections.' });
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[attendance]] = await conn.execute(
      'SELECT id,student_id AS studentId FROM attendance WHERE id=? AND school_id=? FOR UPDATE',
      [req.params.id, schoolId]
    );
    if (!attendance) {
      await conn.rollback();
      return res.status(404).json({ message: 'Attendance record not found.' });
    }
    if (req.user.role === 'Teacher' && !(await teacherCanAccessStudent(req.user.id, schoolId, attendance.studentId))) {
      await conn.rollback();
      return res.status(403).json({ message: 'You can only manage attendance for students in your assigned class sections.' });
    }
    const [[duplicate]] = await conn.execute(
      `SELECT id FROM attendance
       WHERE student_id=? AND attendance_date=? AND id<>? LIMIT 1`,
      [studentId, date, attendance.id]
    );
    if (duplicate) {
      await conn.rollback();
      return res.status(409).json({ message: 'An attendance record already exists for this student and date.' });
    }
    await conn.execute(
      `UPDATE attendance SET student_id=?,attendance_date=?,status=?,remarks=?,marked_by=?
       WHERE id=? AND school_id=?`,
      [studentId, date, status, remarks || null, req.user.id, attendance.id, schoolId]
    );
    await writeAudit(conn, schoolId, req.user.id, 'update', 'attendance', attendance.id, { studentId, date, status });
    await conn.commit();
    res.json({ message: 'Attendance updated.' });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.delete('/attendance/:id', asyncHandler(async (req, res) => {
  const schoolId = schoolIdFor(req);
  if (!schoolId) return res.status(400).json({ message: 'Select a school first.' });
  const permission = await permissionFor(req.user, schoolId, 'attendance');
  if (!permission.canManage) return res.status(403).json({ message: 'You do not have permission to delete attendance.' });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[attendance]] = await conn.execute(
      `SELECT id,student_id AS studentId,attendance_date AS date
       FROM attendance WHERE id=? AND school_id=? FOR UPDATE`,
      [req.params.id, schoolId]
    );
    if (!attendance) {
      await conn.rollback();
      return res.status(404).json({ message: 'Attendance record not found.' });
    }
    if (req.user.role === 'Teacher' && !(await teacherCanAccessStudent(req.user.id, schoolId, attendance.studentId))) {
      await conn.rollback();
      return res.status(403).json({ message: 'You can only delete attendance for students in your assigned class sections.' });
    }
    await conn.execute('DELETE FROM attendance WHERE id=? AND school_id=?', [attendance.id, schoolId]);
    await writeAudit(conn, schoolId, req.user.id, 'delete', 'attendance', attendance.id, {
      studentId: attendance.studentId,
      date: attendance.date
    });
    await conn.commit();
    res.json({ message: 'Attendance record deleted.' });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.post('/library/:id/checkout', asyncHandler(async (req, res) => {
  if (!portalRoles.has(req.user.role)) {
    return res.status(403).json({ message: 'Only linked parent or student portal accounts can request a book.' });
  }
  const sid = schoolIdFor(req);
  if (!sid) return res.status(400).json({ message: 'School context required.' });
  const linked = await linkedStudents(req.user.id, sid);
  const studentId = req.user.role === 'Student' ? linked[0] : Number(req.body.studentId || linked[0]);
  if (!studentId || !linked.includes(Number(studentId))) {
    return res.status(400).json({ message: 'Choose a student linked to this portal account.' });
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute(
      `SELECT data FROM erp_records
       WHERE id=? AND school_id=? AND module='library' AND status='active' FOR UPDATE`,
      [req.params.id, sid]
    );
    if (!rows.length) {
      await conn.rollback();
      return res.status(404).json({ message: 'Active library book not found.' });
    }
    const data = typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data;
    const available = Number(data.copiesAvailable ?? data.copiesTotal ?? 0);
    if (available < 1) {
      await conn.rollback();
      return res.status(409).json({ message: 'No copies are currently available.' });
    }
    const loan = {
      id: `LOAN-${Date.now()}-${req.user.id}`,
      studentId: Number(studentId),
      requestedBy: Number(req.user.id),
      checkoutDate: new Date().toISOString().slice(0, 10),
      dueDate: req.body.dueDate || null,
      status: 'issued'
    };
    const loans = Array.isArray(data.loans) ? data.loans : [];
    data.loans = [...loans, loan];
    data.copiesAvailable = available - 1;
    await conn.execute(
      'UPDATE erp_records SET data=? WHERE id=? AND school_id=? AND module="library"',
      [JSON.stringify(data), req.params.id, sid]
    );
    await writeAudit(conn, sid, req.user.id, 'checkout', 'library', req.params.id, { loanId: loan.id, studentId });
    await conn.commit();
    res.status(201).json({ message: 'Book issued successfully.', loan });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.post('/library/:id/return/:loanId', asyncHandler(async (req, res) => {
  const sid = schoolIdFor(req);
  if (!sid) return res.status(400).json({ message: 'Select a school first.' });
  const permission = await permissionFor(req.user, sid, 'library');
  if (!permission.canManage) return res.status(403).json({ message: 'You do not have permission to manage library loans.' });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute(
      `SELECT data FROM erp_records WHERE id=? AND school_id=? AND module='library' FOR UPDATE`,
      [req.params.id, sid]
    );
    if (!rows.length) {
      await conn.rollback();
      return res.status(404).json({ message: 'Library book not found.' });
    }
    const data = typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data;
    const loans = Array.isArray(data.loans) ? data.loans : [];
    const loan = loans.find((entry) => entry.id === req.params.loanId && entry.status === 'issued');
    if (!loan) {
      await conn.rollback();
      return res.status(404).json({ message: 'Active book loan not found.' });
    }
    loan.status = 'returned';
    loan.returnDate = new Date().toISOString().slice(0, 10);
    data.copiesAvailable = Math.min(Number(data.copiesTotal || 0), Number(data.copiesAvailable || 0) + 1);
    await conn.execute(
      'UPDATE erp_records SET data=? WHERE id=? AND school_id=? AND module="library"',
      [JSON.stringify(data), req.params.id, sid]
    );
    await writeAudit(conn, sid, req.user.id, 'return', 'library', req.params.id, { loanId: loan.id });
    await conn.commit();
    res.json({ message: 'Book return recorded.' });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.post('/fees/:id/payments', asyncHandler(async (req, res) => {
  const sid = schoolIdFor(req);
  if (!sid) return res.status(400).json({ message: 'Select a school first.' });
  const permission = await permissionFor(req.user, sid, 'fees');
  if (!permission.canManage) return res.status(403).json({ message: 'You do not have permission to record fee payments.' });
  const amount = Number(req.body.amount);
  if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ message: 'Payment amount must be greater than zero.' });
  const paymentMethod = String(req.body.paymentMethod || 'cash').trim().toLowerCase();
  if (!['cash', 'upi', 'bank transfer', 'cheque', 'card'].includes(paymentMethod)) {
    return res.status(400).json({ message: 'Choose a supported manual payment method.' });
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute(
      'SELECT data FROM erp_records WHERE id=? AND school_id=? AND module="fees" FOR UPDATE',
      [req.params.id, sid]
    );
    if (!rows.length) {
      await conn.rollback();
      return res.status(404).json({ message: 'Fee record not found.' });
    }
    const data = typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data;
    const total = Number(data.amount);
    const paid = Number(data.paidAmount || 0);
    if (paid + amount > total) {
      await conn.rollback();
      return res.status(400).json({ message: 'Payment exceeds the outstanding fee balance.' });
    }
    const paymentDate = new Date().toISOString();
    const receiptNo = formatFeeReceiptNumber(req.params.id, (data.payments || []).length + 1);
    const payment = {
      receiptNo,
      amount,
      method: paymentMethod,
      paidAt: paymentDate,
      receivedBy: Number(req.user.id)
    };
    data.payments = [...(Array.isArray(data.payments) ? data.payments : []), payment];
    data.paidAmount = paid + amount;
    data.status = data.paidAmount >= total ? 'paid' : 'partial';
    data.paymentMethod = payment.method;
    data.paidAt = paymentDate;
    data.receiptNo = receiptNo;
    await conn.execute(
      'UPDATE erp_records SET status=?,data=? WHERE id=? AND school_id=? AND module="fees"',
      [data.status, JSON.stringify(data), req.params.id, sid]
    );
    await writeAudit(conn, sid, req.user.id, 'record_payment', 'fees', req.params.id, payment);
    await conn.commit();
    res.status(201).json({ message: 'Payment recorded and receipt generated.', payment, paidAmount: data.paidAmount, status: data.status });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.post('/:module', asyncHandler(async (req, res) => {
  const { module } = req.params;
  if (!definitions[module]) return res.status(404).json({ message: 'Unknown management module.' });
  const sid = schoolIdFor(req);
  if (!sid) return res.status(400).json({ message: 'Select a school first.' });
  if (req.user.role === 'Teacher' && !teacherModules.has(module)) {
    return res.status(403).json({ message: 'Teachers can only manage assigned-class attendance, exams, timetables and notices.' });
  }
  const permission = await permissionFor(req.user, sid, module);
  if (!permission.canManage) return res.status(403).json({ message: 'You do not have permission to manage this module.' });
  let data = { ...(req.body.data || req.body) };
  if (req.user.role === 'Teacher' && module === 'notices') {
    data.audience = 'Parent';
    data.status = 'published';
  }
  const validationError = validateData(module, data);
  if (validationError) return res.status(400).json({ message: validationError });
  if (['timetable', 'notices'].includes(module)) {
    const scopeError = await validateClassSection(sid, data);
    if (scopeError) return res.status(400).json({ message: scopeError });
  }
  if (module === 'admissions' && data.status === 'enrolled') {
    return res.status(400).json({ message: 'Use the Enroll action to create the student record.' });
  }
  if (data.studentId && !(await validateStudent(sid, data.studentId))) {
    return res.status(400).json({ message: 'Student does not belong to this school.' });
  }
  if (req.user.role === 'Teacher' && ['exams', 'timetable', 'notices'].includes(module)) {
    await assertTeacherRecordScope(req.user.id, sid, module, data);
  }
  if (module === 'staff-attendance') {
    const [rows] = await pool.execute(
      `SELECT u.name FROM users u JOIN roles r ON r.id=u.role_id
       WHERE u.id=? AND u.school_id=? AND u.status='active' AND r.name NOT IN ('Student','Parent','Super Admin')`,
      [data.staffId, sid]
    );
    if (!rows.length) return res.status(400).json({ message: 'Staff member does not belong to this school.' });
    data = { ...data, staffName: rows[0].name };
  }
  const defaults = { admissions: 'applied', fees: 'pending', notices: 'draft', certificates: 'issued' };
  const status = data.status || defaults[module] || 'active';
  const title = String(data[definitions[module].title]).trim().slice(0, 190);
  let savedData = { ...data, status };
  if (module === 'fees') {
    savedData.paidAmount = 0;
    savedData.payments = [];
    savedData.status = 'pending';
    delete savedData.paymentMethod;
    delete savedData.paidAt;
    delete savedData.receiptNo;
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [result] = await conn.execute(
      'INSERT INTO erp_records (school_id,module,title,status,data,created_by) VALUES (?,?,?,?,?,?)',
      [sid, module, title, savedData.status, JSON.stringify(savedData), req.user.id]
    );
    await writeAudit(conn, sid, req.user.id, 'create', module, result.insertId, { title });
    await conn.commit();
    res.status(201).json({ message: 'Record created.', id: result.insertId });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.put('/:module/:id', asyncHandler(async (req, res) => {
  const { module } = req.params;
  if (!definitions[module]) return res.status(404).json({ message: 'Unknown management module.' });
  const sid = schoolIdFor(req);
  if (!sid) return res.status(400).json({ message: 'Select a school first.' });
  if (req.user.role === 'Teacher' && !teacherModules.has(module)) {
    return res.status(403).json({ message: 'Teachers can only manage assigned-class attendance, exams, timetables and notices.' });
  }
  const permission = await permissionFor(req.user, sid, module);
  if (!permission.canManage) return res.status(403).json({ message: 'You do not have permission to manage this module.' });
  let data = { ...(req.body.data || req.body) };
  if (req.user.role === 'Teacher' && module === 'notices') {
    data.audience = 'Parent';
    data.status = 'published';
  }
  const validationError = validateData(module, data);
  if (validationError) return res.status(400).json({ message: validationError });
  if (['timetable', 'notices'].includes(module)) {
    const scopeError = await validateClassSection(sid, data);
    if (scopeError) return res.status(400).json({ message: scopeError });
  }
  if (req.user.role === 'Teacher') {
    const [existingRows] = await pool.execute(
      'SELECT data FROM erp_records WHERE id=? AND school_id=? AND module=?',
      [req.params.id, sid, module]
    );
    if (!existingRows.length) return res.status(404).json({ message: 'Record not found.' });
    const existingData = typeof existingRows[0].data === 'string' ? JSON.parse(existingRows[0].data) : existingRows[0].data;
    await assertTeacherRecordScope(req.user.id, sid, module, existingData);
    if (['exams', 'timetable', 'notices'].includes(module)) {
      await assertTeacherRecordScope(req.user.id, sid, module, data);
    }
  }
  if (module === 'admissions' && data.status === 'enrolled') {
    const [existing] = await pool.execute(
      'SELECT id FROM erp_records WHERE id=? AND school_id=? AND module="admissions" AND status="enrolled"',
      [req.params.id, sid]
    );
    if (!existing.length) return res.status(400).json({ message: 'Use the Enroll action to create the student record.' });
  }
  if (data.studentId && !(await validateStudent(sid, data.studentId))) {
    return res.status(400).json({ message: 'Student does not belong to this school.' });
  }
  if (module === 'staff-attendance') {
    const [rows] = await pool.execute(
      `SELECT u.name FROM users u JOIN roles r ON r.id=u.role_id
       WHERE u.id=? AND u.school_id=? AND u.status='active' AND r.name NOT IN ('Student','Parent','Super Admin')`,
      [data.staffId, sid]
    );
    if (!rows.length) return res.status(400).json({ message: 'Staff member does not belong to this school.' });
    data = { ...data, staffName: rows[0].name };
  }
  const title = String(data[definitions[module].title]).trim().slice(0, 190);
  const status = data.status || 'active';
  const savedData = { ...data, status };
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    if (module === 'fees') {
      const [[existingFee]] = await conn.execute(
        'SELECT data FROM erp_records WHERE id=? AND school_id=? AND module="fees" FOR UPDATE',
        [req.params.id, sid]
      );
      if (!existingFee) {
        await conn.rollback();
        return res.status(404).json({ message: 'Fee record not found.' });
      }
      const previous = typeof existingFee.data === 'string' ? JSON.parse(existingFee.data) : existingFee.data;
      const previousPaid = Number(previous.paidAmount || 0);
      const previousPayments = Array.isArray(previous.payments) ? previous.payments : [];
      if (previousPaid > 0 || previousPayments.length > 0) {
        const changesFinancialDetails = Number(data.studentId) !== Number(previous.studentId)
          || String(data.feeType) !== String(previous.feeType)
          || Number(data.amount) !== Number(previous.amount)
          || String(data.dueDate).slice(0, 10) !== String(previous.dueDate).slice(0, 10);
        if (changesFinancialDetails) {
          await conn.rollback();
          return res.status(409).json({ message: 'Fee amount, student, fee type and due date are locked after a payment. Keep the receipt history unchanged.' });
        }
        savedData = {
          ...savedData,
          paidAmount: previousPaid,
          payments: previousPayments,
          receiptNo: previous.receiptNo,
          paidAt: previous.paidAt,
          paymentMethod: previous.paymentMethod,
          status: previousPaid >= Number(data.amount) ? 'paid' : 'partial'
        };
      } else {
        savedData = {
          ...savedData,
          paidAmount: 0,
          payments: [],
          status: data.status === 'waived' ? 'waived' : 'pending'
        };
        delete savedData.receiptNo;
        delete savedData.paidAt;
        delete savedData.paymentMethod;
      }
    }
    const [result] = await conn.execute(
      `UPDATE erp_records SET title=?,status=?,data=?
       WHERE id=? AND school_id=? AND module=?`,
      [title, savedData.status, JSON.stringify(savedData), req.params.id, sid, module]
    );
    if (!result.affectedRows) {
      await conn.rollback();
      return res.status(404).json({ message: 'Record not found.' });
    }
    await writeAudit(conn, sid, req.user.id, 'update', module, req.params.id, { title });
    await conn.commit();
    res.json({ message: 'Record updated.' });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.post('/admissions/:id/enroll', authorize(...privilegedRoles), asyncHandler(async (req, res) => {
  const sid = schoolIdFor(req);
  if (!sid) return res.status(400).json({ message: 'Select a school first.' });
  const [rows] = await pool.execute(
    'SELECT data FROM erp_records WHERE id=? AND school_id=? AND module="admissions"',
    [req.params.id, sid]
  );
  if (!rows.length) return res.status(404).json({ message: 'Admission application not found.' });
  const data = typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data;
  const [parts] = String(data.applicantName).trim().split(/\s+/, 2);
  const lastName = String(data.applicantName).trim().split(/\s+/).slice(1).join(' ');
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute('SELECT id FROM schools WHERE id=? FOR UPDATE', [sid]);
    if (data.classId) {
      const [validClass] = await conn.execute('SELECT id FROM classes WHERE id=? AND school_id=?', [data.classId, sid]);
      if (!validClass.length) throw Object.assign(new Error('Selected class does not belong to this school.'), { status: 400 });
    }
    const [student] = await conn.execute(
      `INSERT INTO students
       (school_id,admission_no,first_name,last_name,phone,guardian_name,guardian_phone,admission_date,class_id,status)
       VALUES (?,?,?,?,?,?,?,?,?, 'active')`,
      [sid, `TMP-${crypto.randomBytes(16).toString('hex')}`, parts, lastName || null, data.phone || null, data.guardianName || null,
        data.guardianPhone || null, data.applicationDate || new Date().toISOString().slice(0, 10), data.classId || null]
    );
    const admissionNo = formatRegistrationNumber('STU', student.insertId);
    await conn.execute('UPDATE students SET admission_no=? WHERE id=? AND school_id=?', [admissionNo, student.insertId, sid]);
    const enrolledData = { ...data, status: 'enrolled', studentId: student.insertId, admissionNo };
    await conn.execute(
      'UPDATE erp_records SET status="enrolled",data=? WHERE id=? AND school_id=? AND module="admissions"',
      [JSON.stringify(enrolledData), req.params.id, sid]
    );
    const generatedDues = await generateStudentFeeRecords(conn, sid, student.insertId, req.user.id);
    await writeAudit(conn, sid, req.user.id, 'enroll', 'admissions', req.params.id, { studentId: student.insertId, admissionNo });
    await conn.commit();
    res.status(201).json({
      message: 'Student enrolled successfully.',
      studentId: student.insertId,
      admissionNo,
      generatedDues
    });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.delete('/:module/:id', asyncHandler(async (req, res) => {
  const { module } = req.params;
  if (!definitions[module]) return res.status(404).json({ message: 'Unknown management module.' });
  const sid = schoolIdFor(req);
  if (!sid) return res.status(400).json({ message: 'Select a school first.' });
  if (req.user.role === 'Teacher' && !teacherModules.has(module)) {
    return res.status(403).json({ message: 'Teachers can only manage assigned-class attendance, exams, timetables and notices.' });
  }
  const permission = await permissionFor(req.user, sid, module);
  if (!permission.canManage) return res.status(403).json({ message: 'You do not have permission to manage this module.' });
  if (req.user.role === 'Teacher') {
    const [rows] = await pool.execute(
      'SELECT data FROM erp_records WHERE id=? AND school_id=? AND module=?',
      [req.params.id, sid, module]
    );
    if (!rows.length) return res.status(404).json({ message: 'Record not found.' });
    const data = typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data;
    await assertTeacherRecordScope(req.user.id, sid, module, data);
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[record]] = await conn.execute(
      'SELECT data FROM erp_records WHERE id=? AND school_id=? AND module=? FOR UPDATE',
      [req.params.id, sid, module]
    );
    if (!record) {
      await conn.rollback();
      return res.status(404).json({ message: 'Record not found.' });
    }
    const data = typeof record.data === 'string' ? JSON.parse(record.data) : record.data;
    if (module === 'fees' && (
      Number(data.paidAmount || 0) > 0
      || (data.payments || []).length > 0
      || ['paid', 'partial'].includes(data.status)
    )) {
      await conn.rollback();
      return res.status(409).json({ message: 'Fees with recorded payments cannot be deleted. Keep the financial history on record.' });
    }
    if (module === 'library' && (data.loans || []).some((loan) => loan.status === 'issued')) {
      await conn.rollback();
      return res.status(409).json({ message: 'A book with active loans cannot be deleted. Return all issued copies first.' });
    }
    const [result] = await conn.execute(
      'DELETE FROM erp_records WHERE id=? AND school_id=? AND module=?',
      [req.params.id, sid, module]
    );
    if (!result.affectedRows) {
      await conn.rollback();
      return res.status(404).json({ message: 'Record not found.' });
    }
    await writeAudit(conn, sid, req.user.id, 'delete', module, req.params.id);
    await conn.commit();
    res.json({ message: 'Record deleted.' });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

module.exports = router;
