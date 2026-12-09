const router = require('express').Router();
const pool = require('../config/db');
const asyncHandler = require('../utils/asyncHandler');
const { authenticate } = require('../middleware/auth');
const { refreshOverdueFees } = require('../services/feeGeneration');

router.use(authenticate, (req, res, next) => {
  if (req.user.role === 'Super Admin') {
    return res.status(403).json({ message: 'Fee management is available within a school account.' });
  }
  next();
});

function schoolIdFor(req) {
  return Number(req.user.school_id || req.query.schoolId || req.body?.schoolId || 0) || null;
}

async function feePermission(user, schoolId) {
  const [invoiceRows] = await pool.execute(
    `SELECT i.modules
     FROM erp_subscription_invoices i
     JOIN erp_subscriptions s ON s.id=i.subscription_id AND s.status='active'
     WHERE i.school_id=? AND i.status='paid'
       AND i.period_start<=CURDATE() AND i.period_end>=CURDATE()
     ORDER BY i.period_start DESC,i.id DESC LIMIT 1`,
    [schoolId]
  );
  let modules = invoiceRows.length
    ? (typeof invoiceRows[0].modules === 'string' ? JSON.parse(invoiceRows[0].modules) : invoiceRows[0].modules)
    : null;
  if (!modules) {
    const [subscriptionRows] = await pool.execute(
      `SELECT modules FROM erp_subscriptions
       WHERE school_id=? AND status='active' AND expires_on>=CURDATE()
       ORDER BY expires_on DESC LIMIT 1`,
      [schoolId]
    );
    modules = subscriptionRows.length
      ? (typeof subscriptionRows[0].modules === 'string' ? JSON.parse(subscriptionRows[0].modules) : subscriptionRows[0].modules)
      : [];
  }
  if (!Array.isArray(modules) || !modules.includes('fees')) {
    return { canView: false, canManage: false };
  }

  const [rows] = await pool.execute(
    `SELECT can_view AS canView,can_manage AS canManage
     FROM erp_role_permissions
     WHERE role_name=? AND module='fees' AND school_id IN (0,?)
     ORDER BY school_id DESC LIMIT 1`,
    [user.role, schoolId]
  );
  return {
    canView: Boolean(Number(rows[0]?.canView)),
    canManage: Boolean(Number(rows[0]?.canManage))
  };
}

async function requireFeeAccess(req, res, manage = false) {
  const schoolId = schoolIdFor(req);
  if (!schoolId) {
    res.status(400).json({ message: 'School context required.' });
    return null;
  }
  const permission = await feePermission(req.user, schoolId);
  if (!permission.canView || (manage && !permission.canManage)) {
    res.status(403).json({ message: manage
      ? 'You do not have permission to manage fee plans.'
      : 'You do not have permission to view fees.' });
    return null;
  }
  return schoolId;
}

function validatePlan(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'Fee plan data is required.';
  if (!String(input.planName || '').trim()) return 'Plan name is required.';
  if (!/^[\w][\w -]{1,28}[\w]$/.test(String(input.academicYear || '').trim())) {
    return 'Enter an academic year such as 2026-27.';
  }
  if (input.classId !== null && input.classId !== ''
    && (!Number.isInteger(Number(input.classId)) || Number(input.classId) <= 0)) {
    return 'Choose a valid class or select all classes.';
  }
  if (!Array.isArray(input.installments) || input.installments.length < 1 || input.installments.length > 40) {
    return 'Add between 1 and 40 scheduled fee items.';
  }
  for (const [index, item] of input.installments.entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return `Fee item ${index + 1}: enter valid fee details.`;
    }
    if (!String(item.feeType || '').trim()) return `Fee item ${index + 1}: enter a fee name.`;
    const amount = Number(item.amount);
    if (!Number.isFinite(amount) || amount <= 0 || Math.round(amount * 100) !== amount * 100) {
      return `Fee item ${index + 1}: enter an amount greater than zero with up to 2 decimal places.`;
    }
    const dueDate = String(item.dueDate || '');
    const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? new Date(`${dueDate}T00:00:00Z`) : null;
    if (!parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== dueDate) {
      return `Fee item ${index + 1}: choose a valid due date.`;
    }
  }
  return null;
}

async function writeAudit(conn, schoolId, userId, action, recordId, details) {
  await conn.execute(
    `INSERT INTO erp_audit_log (school_id,user_id,action,module,record_id,details)
     VALUES (?,?,?,'fees',?,?)`,
    [schoolId, userId, action, recordId || null, JSON.stringify(details || {})]
  );
}

router.get('/plans', asyncHandler(async (req, res) => {
  const schoolId = await requireFeeAccess(req, res);
  if (!schoolId) return;
  const [plans] = await pool.execute(
    `SELECT p.id,p.plan_name AS planName,p.academic_year AS academicYear,
        p.class_id AS classId,p.status,p.created_at AS createdAt,c.name AS className
     FROM erp_fee_plans p
     LEFT JOIN classes c ON c.id=p.class_id
     WHERE p.school_id=?
     ORDER BY p.academic_year DESC,p.plan_name,p.id`,
    [schoolId]
  );
  if (!plans.length) return res.json({ plans: [] });
  const [installments] = await pool.execute(
    `SELECT i.id,i.plan_id AS planId,i.fee_type AS feeType,i.amount,
        DATE_FORMAT(i.due_date,'%Y-%m-%d') AS dueDate
     FROM erp_fee_plan_installments i
     JOIN erp_fee_plans p ON p.id=i.plan_id
     WHERE p.school_id=?
     ORDER BY i.due_date,i.id`,
    [schoolId]
  );
  const byPlan = new Map(plans.map((plan) => [Number(plan.id), { ...plan, installments: [] }]));
  for (const item of installments) byPlan.get(Number(item.planId))?.installments.push(item);
  res.json({ plans: [...byPlan.values()] });
}));

router.get('/classes', asyncHandler(async (req, res) => {
  const schoolId = await requireFeeAccess(req, res);
  if (!schoolId) return;
  const [classes] = await pool.execute(
    `SELECT id,name FROM classes WHERE school_id=? ORDER BY display_order,name`,
    [schoolId]
  );
  res.json({ classes });
}));

router.post('/plans', asyncHandler(async (req, res) => {
  const schoolId = await requireFeeAccess(req, res, true);
  if (!schoolId) return;
  const validationError = validatePlan(req.body);
  if (validationError) return res.status(400).json({ message: validationError });

  const classId = req.body.classId === '' || req.body.classId == null ? null : Number(req.body.classId);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute('SELECT id FROM schools WHERE id=? FOR UPDATE', [schoolId]);
    if (classId) {
      const [classes] = await conn.execute(
        'SELECT id FROM classes WHERE id=? AND school_id=? FOR UPDATE',
        [classId, schoolId]
      );
      if (!classes.length) {
        await conn.rollback();
        return res.status(400).json({ message: 'Selected class does not belong to this school.' });
      }
    }

    const [result] = await conn.execute(
      `INSERT INTO erp_fee_plans (school_id,class_id,plan_name,academic_year,created_by)
       VALUES (?,?,?,?,?)`,
      [schoolId, classId, String(req.body.planName).trim(), String(req.body.academicYear).trim(), req.user.id]
    );
    for (const item of req.body.installments) {
      await conn.execute(
        `INSERT INTO erp_fee_plan_installments (plan_id,fee_type,amount,due_date)
         VALUES (?,?,?,?)`,
        [result.insertId, String(item.feeType).trim(), Number(item.amount), item.dueDate]
      );
    }

    const [students] = await conn.execute(
      `SELECT id FROM students
       WHERE school_id=? AND status='active' AND (? IS NULL OR class_id=?)`,
      [schoolId, classId, classId]
    );
    let generatedDues = 0;
    for (const student of students) {
      generatedDues += await generateStudentFeeRecords(conn, schoolId, student.id, req.user.id);
    }
    await writeAudit(conn, schoolId, req.user.id, 'create_fee_plan', result.insertId, {
      planName: String(req.body.planName).trim(),
      academicYear: String(req.body.academicYear).trim(),
      classId,
      installmentCount: req.body.installments.length,
      studentCount: students.length,
      generatedDues
    });
    await conn.commit();
    res.status(201).json({
      message: `Fee plan created. ${generatedDues} dues generated for ${students.length} active students.`,
      id: result.insertId,
      studentCount: students.length,
      generatedDues
    });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.put('/plans/:id/status', asyncHandler(async (req, res) => {
  const schoolId = await requireFeeAccess(req, res, true);
  if (!schoolId) return;
  const status = req.body.status;
  if (!['active', 'archived'].includes(status)) {
    return res.status(400).json({ message: 'Plan status must be active or archived.' });
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[plan]] = await conn.execute(
      'SELECT id,status FROM erp_fee_plans WHERE id=? AND school_id=? FOR UPDATE',
      [req.params.id, schoolId]
    );
    if (!plan) {
      await conn.rollback();
      return res.status(404).json({ message: 'Fee plan not found.' });
    }
    await conn.execute('UPDATE erp_fee_plans SET status=? WHERE id=? AND school_id=?', [status, plan.id, schoolId]);
    await writeAudit(conn, schoolId, req.user.id, status === 'active' ? 'activate_fee_plan' : 'archive_fee_plan', plan.id);
    await conn.commit();
    res.json({ message: status === 'active' ? 'Fee plan activated.' : 'Fee plan archived.' });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.get('/students/:studentId', asyncHandler(async (req, res) => {
  const schoolId = await requireFeeAccess(req, res);
  if (!schoolId) return;
  const [[student]] = await pool.execute(
    `SELECT id,admission_no AS admissionNo,first_name AS firstName,last_name AS lastName,
        class_id AS classId,section_id AS sectionId,status
     FROM students WHERE id=? AND school_id=?`,
    [req.params.studentId, schoolId]
  );
  if (!student) return res.status(404).json({ message: 'Student not found.' });

  if (['Parent', 'Student'].includes(req.user.role)) {
    const [links] = await pool.execute(
      `SELECT 1 FROM erp_student_user_links
       WHERE school_id=? AND student_id=? AND user_id=? LIMIT 1`,
      [schoolId, student.id, req.user.id]
    );
    if (!links.length) return res.status(403).json({ message: 'This student is not linked to your portal account.' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await refreshOverdueFees(conn, schoolId, student.id);
    const [rows] = await conn.execute(
      `SELECT id,title,status,data,created_at AS createdAt
       FROM erp_records
       WHERE school_id=? AND module='fees'
         AND JSON_UNQUOTE(JSON_EXTRACT(data,'$.studentId'))=?
       ORDER BY JSON_UNQUOTE(JSON_EXTRACT(data,'$.dueDate')) DESC,id DESC`,
      [schoolId, String(student.id)]
    );
    await conn.commit();
    const fees = rows.map((row) => ({
      id: row.id,
      title: row.title,
      status: row.status,
      createdAt: row.createdAt,
      data: typeof row.data === 'string' ? JSON.parse(row.data) : row.data
    }));
    const total = fees.reduce((sum, fee) => sum + Number(fee.data.amount || 0), 0);
    const paid = fees.reduce((sum, fee) => sum + Number(fee.data.paidAmount || 0), 0);
    const outstanding = fees.reduce((sum, fee) => (
      sum + (fee.status === 'waived'
        ? 0
        : Math.max(0, Number(fee.data.amount || 0) - Number(fee.data.paidAmount || 0)))
    ), 0);
    res.json({
      student,
      fees,
      summary: { total, paid, outstanding }
    });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

module.exports = router;
