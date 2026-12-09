const router = require('express').Router();
const pool = require('../config/db');
const asyncHandler = require('../utils/asyncHandler');
const { authenticate } = require('../middleware/auth');

router.get('/summary', authenticate, asyncHandler(async (req, res) => {
  if (!req.user.school_id) {
    if (req.user.role !== 'Super Admin') {
      return res.status(403).json({ message: 'A school account is required for this dashboard.' });
    }
    const [[schools]] = await pool.query('SELECT COUNT(*) AS total FROM schools');
    return res.json({ scope: 'platform', schools: schools.total });
  }
  const sid = req.user.school_id;
  if (req.user.role === 'Teacher') {
    const [[teaching]] = await pool.execute(
      `SELECT COUNT(DISTINCT s.id) AS students,COUNT(DISTINCT c.id) AS classes
       FROM erp_teacher_assignments ta
       JOIN classes c ON c.id=ta.class_id AND c.school_id=ta.school_id
       LEFT JOIN students s ON s.class_id=ta.class_id AND s.section_id=ta.section_id
         AND s.school_id=ta.school_id AND s.status='active'
       WHERE ta.teacher_id=? AND ta.school_id=?`,
      [req.user.id, sid]
    );
    const [[todayAttendance]] = await pool.execute(
      `SELECT COUNT(*) AS total FROM attendance a
       JOIN students s ON s.id=a.student_id AND s.school_id=a.school_id
       WHERE a.school_id=? AND a.attendance_date=CURDATE()
         AND EXISTS (SELECT 1 FROM erp_teacher_assignments ta
           WHERE ta.teacher_id=? AND ta.school_id=s.school_id
             AND ta.class_id=s.class_id AND ta.section_id=s.section_id)`,
      [sid, req.user.id]
    );
    return res.json({
      scope: 'teacher',
      students: teaching.students,
      classes: teaching.classes,
      attendanceMarkedToday: todayAttendance.total
    });
  }
  if (['Parent', 'Student'].includes(req.user.role)) {
    const [linkedRows] = await pool.execute(
      'SELECT student_id AS studentId FROM erp_student_user_links WHERE user_id=? AND school_id=?',
      [req.user.id, sid]
    );
    const studentIds = linkedRows.map((row) => Number(row.studentId));
    if (!studentIds.length) {
      return res.json({ scope: 'portal', students: 0, classes: 0, attendanceMarkedToday: 0 });
    }
    const placeholders = studentIds.map(() => '?').join(',');
    const [[linked]] = await pool.execute(
      `SELECT COUNT(DISTINCT s.id) AS students,COUNT(DISTINCT s.class_id) AS classes
       FROM students s WHERE s.school_id=? AND s.status='active' AND s.id IN (${placeholders})`,
      [sid, ...studentIds]
    );
    const [[todayAttendance]] = await pool.execute(
      `SELECT COUNT(*) AS total FROM attendance
       WHERE school_id=? AND attendance_date=CURDATE() AND student_id IN (${placeholders})`,
      [sid, ...studentIds]
    );
    return res.json({
      scope: 'portal',
      students: linked.students,
      classes: linked.classes,
      attendanceMarkedToday: todayAttendance.total
    });
  }
  const serviceModules = {
    Accountant: 'fees',
    Librarian: 'library',
    'Transport Manager': 'transport'
  };
  if (serviceModules[req.user.role]) {
    const module = serviceModules[req.user.role];
    const [[records]] = await pool.execute(
      'SELECT COUNT(*) AS total FROM erp_records WHERE school_id=? AND module=?',
      [sid, module]
    );
    return res.json({ scope: 'service', module, records: records.total });
  }
  if (req.user.role === 'Driver') {
    return res.json({ scope: 'empty' });
  }
  const [[students]] = await pool.execute('SELECT COUNT(*) AS total FROM students WHERE school_id = ? AND status = "active"', [sid]);
  const [[classes]] = await pool.execute('SELECT COUNT(*) AS total FROM classes WHERE school_id = ?', [sid]);
  const [[staff]] = await pool.execute(
    `SELECT COUNT(*) AS total FROM users u JOIN roles r ON r.id=u.role_id
     WHERE u.school_id=? AND r.name IN ('Teacher','Accountant','Principal','School Admin') AND u.status='active'`, [sid]
  );
  const [[todayAttendance]] = await pool.execute(
    'SELECT COUNT(*) AS total FROM attendance WHERE school_id = ? AND attendance_date = CURDATE()', [sid]
  );
  res.json({ scope: 'school', students: students.total, classes: classes.total, staff: staff.total, attendanceMarkedToday: todayAttendance.total });
}));
module.exports = router;
