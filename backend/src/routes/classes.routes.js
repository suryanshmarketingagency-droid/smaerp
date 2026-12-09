const router = require('express').Router();
const pool = require('../config/db');
const asyncHandler = require('../utils/asyncHandler');
const { authenticate, authorize } = require('../middleware/auth');
router.use(authenticate);

const classReadRoles = ['School Admin', 'Principal', 'Administrator', 'Teacher'];
const classManageRoles = ['School Admin', 'Principal', 'Administrator'];

async function writeClassAudit(conn, schoolId, userId, action, recordId, details) {
  await conn.execute(
    `INSERT INTO erp_audit_log (school_id,user_id,action,module,record_id,details)
     VALUES (?,?,?,'classes',?,?)`,
    [schoolId, userId, action, recordId, JSON.stringify(details)]
  );
}

router.get('/', authorize(...classReadRoles), asyncHandler(async (req, res) => {
  const sid = req.user.school_id || Number(req.query.schoolId || 0) || null;
  if (!sid && req.user.role !== 'Super Admin') {
    return res.status(400).json({ message: 'School context required.' });
  }

  const [rows] = await pool.execute(
    `SELECT c.id, c.name, c.display_order AS displayOrder, COUNT(DISTINCT s.id) AS studentCount,
      GROUP_CONCAT(DISTINCT sec.name ORDER BY sec.name SEPARATOR ', ') AS sections, c.school_id AS schoolId
     FROM classes c LEFT JOIN students s ON s.class_id=c.id AND s.status='active'
       AND (? <> 'Teacher' OR EXISTS (
         SELECT 1 FROM erp_teacher_assignments ta
         WHERE ta.teacher_id=? AND ta.school_id=s.school_id AND ta.class_id=s.class_id AND ta.section_id=s.section_id
       ))
     LEFT JOIN sections sec ON sec.class_id=c.id
       AND (? <> 'Teacher' OR EXISTS (
         SELECT 1 FROM erp_teacher_assignments ta
         WHERE ta.teacher_id=? AND ta.school_id=sec.school_id AND ta.class_id=sec.class_id AND ta.section_id=sec.id
       ))
     WHERE (? IS NULL OR c.school_id=?)
       AND (? <> 'Teacher' OR EXISTS (
         SELECT 1 FROM erp_teacher_assignments ta
         WHERE ta.teacher_id=? AND ta.school_id=c.school_id AND ta.class_id=c.id
       ))
     GROUP BY c.id ORDER BY c.display_order, c.name`,
    [req.user.role, req.user.id, req.user.role, req.user.id, sid, sid, req.user.role, req.user.id]
  );
  res.json({ classes: rows });
}));

router.get('/sections', authorize(...classReadRoles), asyncHandler(async (req, res) => {
  const schoolId = req.user.school_id || Number(req.query.schoolId || 0) || null;
  if (!schoolId && req.user.role !== 'Super Admin') {
    return res.status(400).json({ message: 'School context required.' });
  }
  let sql = `SELECT id,class_id AS classId,name,capacity
    FROM sections WHERE (? IS NULL OR school_id=?)`;
  const params = [schoolId, schoolId];
  if (req.user.role === 'Teacher') {
    sql += ` AND EXISTS (SELECT 1 FROM erp_teacher_assignments ta
      WHERE ta.teacher_id=? AND ta.school_id=sections.school_id
        AND ta.class_id=sections.class_id AND ta.section_id=sections.id)`;
    params.push(req.user.id);
  }
  sql += ' ORDER BY class_id,name';
  const [rows] = await pool.execute(sql, params);
  res.json({ sections: rows });
}));

router.get('/:id/sections', authorize(...classReadRoles), asyncHandler(async (req, res) => {
  const sid = req.user.school_id || Number(req.query.schoolId || 0) || null;
  if (!sid && req.user.role !== 'Super Admin') return res.status(400).json({ message: 'School context required.' });
  let sql = 'SELECT id,class_id AS classId,name,capacity FROM sections WHERE class_id=? AND (? IS NULL OR school_id=?)';
  const params = [req.params.id, sid, sid];
  if (req.user.role === 'Teacher') {
    sql += ' AND EXISTS (SELECT 1 FROM erp_teacher_assignments ta WHERE ta.teacher_id=? AND ta.school_id=sections.school_id AND ta.class_id=sections.class_id AND ta.section_id=sections.id)';
    params.push(req.user.id);
  }
  sql += ' ORDER BY name';
  const [rows] = await pool.execute(sql, params);
  res.json({ sections: rows });
}));

router.post('/', authorize('School Admin','Principal','Administrator'), asyncHandler(async (req, res) => {
  const sid = req.user.school_id;
  if (!sid || !req.body.name) return res.status(400).json({ message: 'School and class name are required.' });
  const [result] = await pool.execute('INSERT INTO classes (school_id,name,display_order) VALUES (?,?,?)',
    [sid, req.body.name.trim(), Number(req.body.displayOrder || 0)]);
  res.status(201).json({ message: 'Class created.', id: result.insertId });
}));

router.post('/:id/sections', authorize('School Admin','Principal','Administrator'), asyncHandler(async (req, res) => {
  const sid = req.user.school_id;
  if (!sid || !req.body.name) return res.status(400).json({ message: 'School and section name are required.' });
  const [result] = await pool.execute(
    'INSERT INTO sections (school_id,class_id,name,capacity) SELECT ?,id,?,? FROM classes WHERE id=? AND school_id=?',
    [sid, req.body.name, req.body.capacity || null, req.params.id, sid]
  );
  if (!result.affectedRows) return res.status(404).json({ message: 'Class not found in this school.' });
  res.status(201).json({ message: 'Section created.', id: result.insertId });
}));

router.delete('/:id/sections/:sectionId', authorize(...classManageRoles), asyncHandler(async (req, res) => {
  const schoolId = req.user.school_id;
  if (!schoolId) return res.status(400).json({ message: 'School context required.' });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute('SELECT id FROM schools WHERE id=? FOR UPDATE', [schoolId]);
    const [[section]] = await conn.execute(
      'SELECT id,name FROM sections WHERE id=? AND class_id=? AND school_id=? FOR UPDATE',
      [req.params.sectionId, req.params.id, schoolId]
    );
    if (!section) {
      await conn.rollback();
      return res.status(404).json({ message: 'Section not found in this class.' });
    }
    const [[references]] = await conn.execute(
      `SELECT
        (SELECT COUNT(*) FROM students WHERE school_id=? AND class_id=? AND section_id=?) AS students,
        (SELECT COUNT(*) FROM erp_teacher_assignments WHERE school_id=? AND class_id=? AND section_id=?) AS teachers,
        (SELECT COUNT(*) FROM erp_records WHERE school_id=? AND module IN ('notices','timetable')
          AND JSON_UNQUOTE(JSON_EXTRACT(data,'$.classId'))=?
          AND JSON_UNQUOTE(JSON_EXTRACT(data,'$.sectionId'))=?) AS records`,
      [schoolId, req.params.id, section.id, schoolId, req.params.id, section.id,
        schoolId, String(req.params.id), String(section.id)]
    );
    if (Number(references.students) || Number(references.teachers) || Number(references.records)) {
      await conn.rollback();
      return res.status(409).json({ message: 'This section is still used by students, teachers, notices or timetable records. Remove those links first.' });
    }
    await conn.execute('DELETE FROM sections WHERE id=? AND school_id=?', [section.id, schoolId]);
    await writeClassAudit(conn, schoolId, req.user.id, 'delete_section', section.id, {
      classId: Number(req.params.id),
      sectionName: section.name
    });
    await conn.commit();
    res.json({ message: 'Section deleted.' });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.delete('/:id', authorize(...classManageRoles), asyncHandler(async (req, res) => {
  const schoolId = req.user.school_id;
  if (!schoolId) return res.status(400).json({ message: 'School context required.' });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute('SELECT id FROM schools WHERE id=? FOR UPDATE', [schoolId]);
    const [[classRecord]] = await conn.execute(
      'SELECT id,name FROM classes WHERE id=? AND school_id=? FOR UPDATE',
      [req.params.id, schoolId]
    );
    if (!classRecord) {
      await conn.rollback();
      return res.status(404).json({ message: 'Class not found.' });
    }
    const [[references]] = await conn.execute(
      `SELECT
        (SELECT COUNT(*) FROM students WHERE school_id=? AND class_id=?) AS students,
        (SELECT COUNT(*) FROM erp_teacher_assignments WHERE school_id=? AND class_id=?) AS teachers,
        (SELECT COUNT(*) FROM sections WHERE school_id=? AND class_id=?) AS sections,
        (SELECT COUNT(*) FROM erp_fee_plans WHERE school_id=? AND class_id=?) AS feePlans,
        (SELECT COUNT(*) FROM erp_records WHERE school_id=? AND module IN ('notices','timetable')
          AND JSON_UNQUOTE(JSON_EXTRACT(data,'$.classId'))=?) AS records`,
      [schoolId, classRecord.id, schoolId, classRecord.id, schoolId, classRecord.id,
        schoolId, classRecord.id, schoolId, String(classRecord.id)]
    );
    if (Number(references.students) || Number(references.teachers)
      || Number(references.sections) || Number(references.feePlans) || Number(references.records)) {
      await conn.rollback();
      return res.status(409).json({ message: 'This class is still used by students, teachers, sections, fee plans, notices or timetable records. Remove those links first.' });
    }
    await conn.execute('DELETE FROM classes WHERE id=? AND school_id=?', [classRecord.id, schoolId]);
    await writeClassAudit(conn, schoolId, req.user.id, 'delete_class', classRecord.id, { className: classRecord.name });
    await conn.commit();
    res.json({ message: 'Class deleted.' });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

module.exports = router;
