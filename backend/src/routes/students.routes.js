const router = require('express').Router();
const crypto = require('crypto');
const pool = require('../config/db');
const asyncHandler = require('../utils/asyncHandler');
const { authenticate, authorize } = require('../middleware/auth');
const { formatRegistrationNumber } = require('../utils/registrationNumbers');
const { generateStudentFeeRecords } = require('../services/feeGeneration');

const studentReadRoles = [
  'School Admin', 'Principal', 'Administrator', 'Teacher',
  'Accountant', 'Librarian', 'Transport Manager', 'Parent', 'Student'
];

router.use(authenticate);
router.get('/', authorize(...studentReadRoles), asyncHandler(async (req, res) => {
  const sid = req.user.school_id || Number(req.query.schoolId || 0) || null;
  if (!sid && req.user.role !== 'Super Admin') {
    return res.status(400).json({ message: 'Select a school context to view students.' });
  }

  const q = `%${String(req.query.search || '').trim()}%`;
  let scope = '';
  const params = [sid, sid, q, q, q];
  if (req.user.role === 'Teacher') {
    scope = ` AND EXISTS (SELECT 1 FROM erp_teacher_assignments ta
      WHERE ta.teacher_id=? AND ta.school_id=s.school_id AND ta.class_id=s.class_id AND ta.section_id=s.section_id)`;
    params.push(req.user.id);
  } else if (['Parent', 'Student'].includes(req.user.role)) {
    scope = ` AND EXISTS (SELECT 1 FROM erp_student_user_links l
      WHERE l.user_id=? AND l.school_id=s.school_id AND l.student_id=s.id)`;
    params.push(req.user.id);
  }
  const [rows] = await pool.execute(
    `SELECT s.id, s.admission_no AS admissionNo, s.first_name AS firstName, s.last_name AS lastName,
      s.gender, s.phone, s.guardian_name AS guardianName, s.guardian_phone AS guardianPhone, s.status,
      s.class_id AS classId, s.section_id AS sectionId, c.name AS className, sec.name AS sectionName,
      s.school_id AS schoolId, sc.name AS schoolName, sc.code AS schoolCode
     FROM students s LEFT JOIN classes c ON c.id=s.class_id
     LEFT JOIN sections sec ON sec.id=s.section_id
     LEFT JOIN schools sc ON sc.id=s.school_id
     WHERE (? IS NULL OR s.school_id = ?) AND (s.first_name LIKE ? OR s.last_name LIKE ? OR s.admission_no LIKE ?)${scope}
     ORDER BY s.created_at DESC LIMIT 250`,
    params
  );
  res.json({ students: rows });
}));

router.get('/:id/photo', authorize(...studentReadRoles), asyncHandler(async (req, res) => {
  const schoolId = req.user.school_id || Number(req.query.schoolId || 0) || null;
  if (!schoolId) return res.status(400).json({ message: 'School context required.' });

  let scope = '';
  const params = [req.params.id, schoolId, schoolId];
  if (req.user.role === 'Teacher') {
    scope = ` AND EXISTS (SELECT 1 FROM erp_teacher_assignments ta
      WHERE ta.teacher_id=? AND ta.school_id=s.school_id AND ta.class_id=s.class_id AND ta.section_id=s.section_id)`;
    params.push(req.user.id);
  } else if (['Parent', 'Student'].includes(req.user.role)) {
    scope = ` AND EXISTS (SELECT 1 FROM erp_student_user_links l
      WHERE l.user_id=? AND l.school_id=s.school_id AND l.student_id=s.id)`;
    params.push(req.user.id);
  }

  const [rows] = await pool.execute(
    `SELECT s.photo_data AS photoData, s.photo_mime AS photoMime
     FROM students s
     WHERE s.id=? AND (? IS NULL OR s.school_id=?)${scope}
     LIMIT 1`,
    params
  );
  if (!rows.length) return res.status(404).json({ message: 'Student not found.' });
  if (!rows[0].photoData) return res.status(404).json({ message: 'No student photo uploaded.' });

  res.set('Cache-Control', 'private, no-store');
  res.set('X-Content-Type-Options', 'nosniff');
  res.type(rows[0].photoMime || 'image/jpeg').send(rows[0].photoData);
}));

router.put('/:id/photo', authorize('School Admin', 'Principal', 'Administrator'), asyncHandler(async (req, res) => {
  const photoMatch = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(req.body?.photoDataUrl || ''));
  if (!photoMatch) {
    return res.status(400).json({ message: 'Choose a valid photo. Images are stored as JPEG.' });
  }

  const photo = Buffer.from(photoMatch[1], 'base64');
  if (photo.length > 700 * 1024 || photo.toString('base64') !== photoMatch[1]
      || photo[0] !== 0xff || photo[1] !== 0xd8 || photo[2] !== 0xff) {
    return res.status(400).json({ message: 'Photo must be a valid JPEG under 700 KB.' });
  }

  const [[student]] = await pool.execute(
    'SELECT id FROM students WHERE id=? AND school_id=?',
    [req.params.id, req.user.school_id]
  );
  if (!student) return res.status(404).json({ message: 'Student not found.' });

  await pool.execute(
    'UPDATE students SET photo_data=?, photo_mime=? WHERE id=? AND school_id=?',
    [photo, 'image/jpeg', req.params.id, req.user.school_id]
  );
  res.json({ message: 'Student photo saved.' });
}));

async function assertStudentCapacity(conn, schoolId) {
  const [paidPeriods] = await conn.execute(
    `SELECT i.student_limit AS studentLimit FROM erp_subscription_invoices i
     JOIN erp_subscriptions s ON s.id=i.subscription_id AND s.status='active'
     WHERE i.school_id=? AND i.status='paid' AND i.period_start<=CURDATE() AND i.period_end>=CURDATE()
     ORDER BY i.period_start DESC,i.id DESC LIMIT 1`,
    [schoolId]
  );
  let subscription = paidPeriods[0];
  if (!subscription) {
    const [rows] = await conn.execute(
      `SELECT student_limit AS studentLimit FROM erp_subscriptions
       WHERE school_id=? AND status='active' AND expires_on>=CURDATE()`,
      [schoolId]
    );
    subscription = rows[0];
  }
  if (!subscription) {
    throw Object.assign(new Error('An active subscription is required to manage student records.'), { status: 402 });
  }
  if (subscription.studentLimit === null) return;
  const [[count]] = await conn.execute(
    `SELECT COUNT(*) AS total FROM students WHERE school_id=? AND status='active'`,
    [schoolId]
  );
  if (Number(count.total) >= Number(subscription.studentLimit)) {
    throw Object.assign(new Error(`The subscription limit of ${subscription.studentLimit} active students has been reached.`), { status: 403 });
  }
}

router.post('/', authorize('School Admin','Principal','Administrator'), asyncHandler(async (req, res) => {
  const sid = req.user.school_id;
  if (!sid) return res.status(400).json({ message: 'School is required.' });
  const { firstName, lastName, gender, phone, guardianName, guardianPhone, classId, sectionId, admissionDate } = req.body;
  if (!firstName) return res.status(400).json({ message: 'First name is required.' });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute('SELECT id FROM schools WHERE id=? FOR UPDATE', [sid]);
    await assertStudentCapacity(conn, sid);

    if (classId) {
      const [validClass] = await conn.execute('SELECT id FROM classes WHERE id=? AND school_id=?', [classId, sid]);
      if (!validClass.length) {
        await conn.rollback();
        return res.status(400).json({ message: 'Invalid class for this school.' });
      }
    }
    if (sectionId) {
      const [validSection] = await conn.execute('SELECT id FROM sections WHERE id=? AND school_id=? AND class_id=?', [sectionId, sid, classId]);
      if (!validSection.length) {
        await conn.rollback();
        return res.status(400).json({ message: 'Invalid section for the selected class.' });
      }
    }

    const [result] = await conn.execute(
      `INSERT INTO students (school_id, admission_no, first_name, last_name, gender, phone, guardian_name, guardian_phone, class_id, section_id, admission_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [sid, `TMP-${crypto.randomBytes(16).toString('hex')}`, firstName.trim(), lastName || null, gender || null, phone || null,
       guardianName || null, guardianPhone || null, classId || null, sectionId || null, admissionDate || null]
    );
    const admissionNo = formatRegistrationNumber('STU', result.insertId);
    await conn.execute('UPDATE students SET admission_no=? WHERE id=? AND school_id=?', [admissionNo, result.insertId, sid]);
    const generatedDues = await generateStudentFeeRecords(conn, sid, result.insertId, req.user.id);
    await conn.commit();
    res.status(201).json({
      message: 'Student created successfully.',
      id: result.insertId,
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

router.put('/:id', authorize('School Admin','Principal','Administrator','Teacher'), asyncHandler(async (req, res) => {
  const sid = req.user.school_id;
  if (!sid) return res.status(400).json({ message: 'School context required.' });
  const [existingRows] = await pool.execute(
    'SELECT class_id AS classId,section_id AS sectionId,status FROM students WHERE id=? AND school_id=?',
    [req.params.id, sid]
  );
  if (!existingRows.length) return res.status(404).json({ message: 'Student not found.' });
  const existing = existingRows[0];
  const classId = Object.hasOwn(req.body, 'classId') ? (req.body.classId || null) : existing.classId;
  const sectionId = Object.hasOwn(req.body, 'sectionId') ? (req.body.sectionId || null) : existing.sectionId;
  const status = Object.hasOwn(req.body, 'status') ? req.body.status : existing.status;

  if (req.user.role === 'Teacher') {
    const [assignments] = await pool.execute(
      `SELECT 1 FROM erp_teacher_assignments
       WHERE teacher_id=? AND school_id=? AND class_id=? AND section_id=? LIMIT 1`,
      [req.user.id, sid, existing.classId, existing.sectionId]
    );
    if (!assignments.length) return res.status(403).json({ message: 'You can only manage students in your assigned class sections.' });
    if (Number(classId) !== Number(existing.classId) || Number(sectionId) !== Number(existing.sectionId) || status !== existing.status) {
      return res.status(403).json({ message: 'Teachers cannot change a student’s class, section or enrollment status.' });
    }
  } else {
    if (classId) {
      const [validClass] = await pool.execute('SELECT id FROM classes WHERE id=? AND school_id=?', [classId, sid]);
      if (!validClass.length) return res.status(400).json({ message: 'Invalid class for this school.' });
    }
    if (sectionId) {
      const [validSection] = await pool.execute('SELECT id FROM sections WHERE id=? AND school_id=? AND class_id=?', [sectionId, sid, classId]);
      if (!validSection.length) return res.status(400).json({ message: 'Invalid section for the selected class.' });
    }
  }

  const { firstName, lastName, gender, phone, guardianName, guardianPhone } = req.body;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute('SELECT id FROM schools WHERE id=? FOR UPDATE', [sid]);
    const [result] = await conn.execute(
      `UPDATE students SET first_name=?, last_name=?, gender=?, phone=?, guardian_name=?, guardian_phone=?, class_id=?, section_id=?, status=?
       WHERE id=? AND school_id=?`,
      [firstName, lastName || null, gender || null, phone || null, guardianName || null, guardianPhone || null,
       classId || null, sectionId || null, status || 'active', req.params.id, sid]
    );
    if (!result.affectedRows) {
      const [[student]] = await conn.execute(
        'SELECT id FROM students WHERE id=? AND school_id=?',
        [req.params.id, sid]
      );
      if (!student) {
        await conn.rollback();
        return res.status(404).json({ message: 'Student not found.' });
      }
    }
    await generateStudentFeeRecords(conn, sid, req.params.id, req.user.id);
    await conn.commit();
    res.json({ message: 'Student updated successfully.' });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.delete('/:id', authorize('School Admin'), asyncHandler(async (req, res) => {
  const sid = req.user.school_id;
  const [result] = await pool.execute('UPDATE students SET status="inactive" WHERE id=? AND school_id=?', [req.params.id, sid]);
  if (!result.affectedRows) {
    const [[student]] = await pool.execute(
      'SELECT id,status FROM students WHERE id=? AND school_id=?',
      [req.params.id, sid]
    );
    if (!student) return res.status(404).json({ message: 'Student not found.' });
    return res.json({ message: 'Student was already deactivated.' });
  }
  res.json({ message: 'Student deactivated.' });
}));
module.exports = router;
