async function generateStudentFeeRecords(conn, schoolId, studentId, createdBy) {
  const [[student]] = await conn.execute(
    `SELECT id,class_id AS classId,DATE_FORMAT(admission_date,'%Y-%m-%d') AS admissionDate
     FROM students
     WHERE id=? AND school_id=? AND status='active'
     FOR UPDATE`,
    [studentId, schoolId]
  );
  if (!student) return 0;

  const [installments] = await conn.execute(
    `SELECT p.id AS planId,p.plan_name AS planName,p.academic_year AS academicYear,
        i.id AS installmentId,i.fee_type AS feeType,i.amount,
        DATE_FORMAT(i.due_date,'%Y-%m-%d') AS dueDate
     FROM erp_fee_plans p
     JOIN erp_fee_plan_installments i ON i.plan_id=p.id
     WHERE p.school_id=? AND p.status='active'
       AND (p.class_id IS NULL OR p.class_id=?)
     ORDER BY i.due_date,i.id`,
    [schoolId, student.classId]
  );

  let created = 0;
  for (const installment of installments.filter((item) => (
    !student.admissionDate || item.dueDate >= student.admissionDate
  ))) {
    const sourceKey = `fee-plan:${installment.planId}:item:${installment.installmentId}:student:${student.id}`;
    const data = {
      studentId: Number(student.id),
      feeType: installment.feeType,
      amount: Number(installment.amount),
      paidAmount: 0,
      dueDate: installment.dueDate,
      status: 'pending',
      academicYear: installment.academicYear,
      feePlanName: installment.planName,
      payments: []
    };
    try {
      await conn.execute(
        `INSERT INTO erp_records
         (school_id,module,title,status,data,created_by,source_key)
       VALUES (?,'fees',?,'pending',?,?,?)`,
        [schoolId, installment.feeType, JSON.stringify(data), createdBy, sourceKey]
      );
      created += 1;
    } catch (error) {
      if (error.code !== 'ER_DUP_ENTRY') throw error;
    }
  }

  return created;
}

async function refreshOverdueFees(conn, schoolId, studentId = null) {
  await conn.execute(
    `UPDATE erp_records
     SET status='overdue',
         data=JSON_SET(data,'$.status','overdue')
     WHERE school_id=? AND module='fees' AND status IN ('pending','partial')
       AND CAST(JSON_UNQUOTE(JSON_EXTRACT(data,'$.dueDate')) AS DATE)<CURDATE()
       AND CAST(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(data,'$.paidAmount')),'0') AS DECIMAL(12,2))
         < CAST(JSON_UNQUOTE(JSON_EXTRACT(data,'$.amount')) AS DECIMAL(12,2))
       AND (? IS NULL OR JSON_UNQUOTE(JSON_EXTRACT(data,'$.studentId'))=?)`,
    [schoolId, studentId, studentId]
  );
}

module.exports = { generateStudentFeeRecords, refreshOverdueFees };
