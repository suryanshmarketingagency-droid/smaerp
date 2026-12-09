require('dotenv').config();
const pool = require('../src/config/db');

const modules = [
  'admissions', 'attendance', 'staff-attendance', 'fees', 'exams', 'timetable', 'programs',
  'notices', 'library', 'transport', 'inventory', 'certificates',
  'permissions', 'audit'
];

const roles = [
  'Super Admin', 'School Admin', 'Principal', 'Administrator', 'Accountant',
  'Teacher', 'Student', 'Parent', 'Librarian', 'Transport Manager', 'Driver'
];

async function ensureColumn(table, column, definition) {
  const [[result]] = await pool.execute(
    `SELECT COUNT(*) AS count FROM information_schema.columns
     WHERE table_schema=DATABASE() AND table_name=? AND column_name=?`,
    [table, column]
  );
  if (!Number(result.count)) {
    await pool.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
  }
}

async function ensureUniqueIndex(table, indexName, columns) {
  const [[result]] = await pool.execute(
    `SELECT COUNT(*) AS count FROM information_schema.statistics
     WHERE table_schema=DATABASE() AND table_name=? AND index_name=?`,
    [table, indexName]
  );
  if (!Number(result.count)) {
    await pool.query(`ALTER TABLE \`${table}\` ADD UNIQUE KEY \`${indexName}\` (${columns})`);
  }
}

async function migrate() {
  const statements = [
    `CREATE TABLE IF NOT EXISTS erp_records (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      school_id BIGINT UNSIGNED NOT NULL,
      module VARCHAR(40) NOT NULL,
      title VARCHAR(190) NOT NULL,
      status VARCHAR(40) NOT NULL DEFAULT 'active',
      data JSON NOT NULL,
      created_by BIGINT UNSIGNED NOT NULL,
      source_key VARCHAR(120) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_erp_records_school_module (school_id, module),
      KEY idx_erp_records_school_status (school_id, status),
      UNIQUE KEY uq_erp_records_source_key (school_id,module,source_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS erp_fee_plans (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      school_id BIGINT UNSIGNED NOT NULL,
      class_id BIGINT UNSIGNED NULL,
      plan_name VARCHAR(120) NOT NULL,
      academic_year VARCHAR(30) NOT NULL,
      status ENUM('active','archived') NOT NULL DEFAULT 'active',
      created_by BIGINT UNSIGNED NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_erp_fee_plans_school_status (school_id,status),
      KEY idx_erp_fee_plans_class (school_id,class_id),
      CONSTRAINT fk_erp_fee_plans_school FOREIGN KEY (school_id) REFERENCES schools(id),
      CONSTRAINT fk_erp_fee_plans_class FOREIGN KEY (class_id) REFERENCES classes(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS erp_fee_plan_installments (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      plan_id BIGINT UNSIGNED NOT NULL,
      fee_type VARCHAR(120) NOT NULL,
      amount DECIMAL(12,2) NOT NULL,
      due_date DATE NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_erp_fee_plan_installments_plan (plan_id),
      CONSTRAINT fk_erp_fee_plan_installments_plan FOREIGN KEY (plan_id) REFERENCES erp_fee_plans(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS erp_audit_log (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      school_id BIGINT UNSIGNED NOT NULL,
      user_id BIGINT UNSIGNED NOT NULL,
      action VARCHAR(40) NOT NULL,
      module VARCHAR(40) NOT NULL,
      record_id BIGINT UNSIGNED NULL,
      details JSON NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_erp_audit_school_created (school_id, created_at),
      KEY idx_erp_audit_module_record (module, record_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS erp_student_user_links (
      school_id BIGINT UNSIGNED NOT NULL,
      user_id BIGINT UNSIGNED NOT NULL,
      student_id BIGINT UNSIGNED NOT NULL,
      relationship_type VARCHAR(30) NOT NULL DEFAULT 'student',
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (user_id, student_id),
      KEY idx_erp_links_school_student (school_id, student_id),
      CONSTRAINT fk_erp_links_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      CONSTRAINT fk_erp_links_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS erp_teacher_assignments (
      teacher_id BIGINT UNSIGNED NOT NULL,
      school_id BIGINT UNSIGNED NOT NULL,
      class_id BIGINT UNSIGNED NOT NULL,
      section_id BIGINT UNSIGNED NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (teacher_id, class_id, section_id),
      KEY idx_erp_teacher_assignments_scope (school_id, class_id, section_id),
      CONSTRAINT fk_erp_teacher_assignment_user FOREIGN KEY (teacher_id) REFERENCES users(id) ON DELETE CASCADE,
      CONSTRAINT fk_erp_teacher_assignment_class FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
      CONSTRAINT fk_erp_teacher_assignment_section FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS erp_role_permissions (
      school_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
      role_name VARCHAR(60) NOT NULL,
      module VARCHAR(40) NOT NULL,
      can_view TINYINT(1) NOT NULL DEFAULT 0,
      can_manage TINYINT(1) NOT NULL DEFAULT 0,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (school_id, role_name, module)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS erp_subscription_plans (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      plan_name VARCHAR(100) NOT NULL,
      description VARCHAR(500) NULL,
      amount DECIMAL(12,2) NOT NULL DEFAULT 0,
      currency CHAR(3) NOT NULL DEFAULT 'INR',
      billing_cycle ENUM('monthly','quarterly','yearly','trial_7_days') NOT NULL,
      student_limit INT UNSIGNED NULL,
      staff_limit INT UNSIGNED NULL,
      modules JSON NOT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_by BIGINT UNSIGNED NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_erp_subscription_plan_name (plan_name),
      KEY idx_erp_subscription_plans_active (is_active)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS erp_subscriptions (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      subscription_no VARCHAR(40) NULL,
      school_id BIGINT UNSIGNED NOT NULL,
      plan_id BIGINT UNSIGNED NOT NULL,
      status ENUM('pending','active','cancelled') NOT NULL DEFAULT 'pending',
      starts_on DATE NOT NULL,
      expires_on DATE NOT NULL,
      student_limit INT UNSIGNED NULL,
      staff_limit INT UNSIGNED NULL,
      modules JSON NOT NULL,
      updated_by BIGINT UNSIGNED NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_erp_subscriptions_school (school_id),
      UNIQUE KEY uq_erp_subscriptions_no (subscription_no),
      KEY idx_erp_subscriptions_status_expiry (status, expires_on),
      CONSTRAINT fk_erp_subscriptions_school FOREIGN KEY (school_id) REFERENCES schools(id),
      CONSTRAINT fk_erp_subscriptions_plan FOREIGN KEY (plan_id) REFERENCES erp_subscription_plans(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS erp_subscription_invoices (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      invoice_no VARCHAR(40) NOT NULL,
      school_id BIGINT UNSIGNED NOT NULL,
      subscription_id BIGINT UNSIGNED NOT NULL,
      plan_id BIGINT UNSIGNED NOT NULL,
      plan_name VARCHAR(100) NOT NULL,
      billing_cycle VARCHAR(20) NOT NULL,
      modules JSON NOT NULL,
      student_limit INT UNSIGNED NULL,
      staff_limit INT UNSIGNED NULL,
      currency CHAR(3) NOT NULL,
      amount DECIMAL(12,2) NOT NULL,
      amount_paid DECIMAL(12,2) NOT NULL DEFAULT 0,
      period_start DATE NOT NULL,
      period_end DATE NOT NULL,
      issue_date DATE NOT NULL,
      status ENUM('unpaid','partial','paid','void') NOT NULL DEFAULT 'unpaid',
      created_by BIGINT UNSIGNED NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_erp_subscription_invoice_no (invoice_no),
      KEY idx_erp_subscription_invoices_school (school_id, created_at),
      KEY idx_erp_subscription_invoices_status (status),
      CONSTRAINT fk_erp_subscription_invoices_school FOREIGN KEY (school_id) REFERENCES schools(id),
      CONSTRAINT fk_erp_subscription_invoices_subscription FOREIGN KEY (subscription_id) REFERENCES erp_subscriptions(id),
      CONSTRAINT fk_erp_subscription_invoices_plan FOREIGN KEY (plan_id) REFERENCES erp_subscription_plans(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS erp_crm_leads (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      lead_no VARCHAR(40) NOT NULL,
      lead_name VARCHAR(150) NOT NULL,
      institution_type ENUM('school','college','institute','other') NOT NULL DEFAULT 'school',
      connection_status ENUM('not_connected','connected') NOT NULL DEFAULT 'not_connected',
      contact_name VARCHAR(150) NULL,
      phone VARCHAR(40) NULL,
      email VARCHAR(190) NULL,
      source VARCHAR(60) NOT NULL DEFAULT 'Other',
      status ENUM('new','contacted','qualified','proposal','won','lost') NOT NULL DEFAULT 'new',
      estimated_value DECIMAL(12,2) NULL,
      currency CHAR(3) NOT NULL DEFAULT 'INR',
      next_follow_up DATE NULL,
      notes TEXT NULL,
      is_archived TINYINT(1) NOT NULL DEFAULT 0,
      archived_at DATETIME NULL,
      created_by BIGINT UNSIGNED NOT NULL,
      updated_by BIGINT UNSIGNED NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_erp_crm_leads_no (lead_no),
      KEY idx_erp_crm_leads_pipeline (is_archived,status,next_follow_up),
      KEY idx_erp_crm_leads_created (created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS erp_subscription_payments (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      billing_no VARCHAR(40) NULL,
      invoice_id BIGINT UNSIGNED NOT NULL,
      amount DECIMAL(12,2) NOT NULL,
      method VARCHAR(30) NOT NULL,
      reference VARCHAR(120) NULL,
      notes VARCHAR(500) NULL,
      paid_at DATETIME NOT NULL,
      created_by BIGINT UNSIGNED NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_erp_subscription_payments_billing_no (billing_no),
      KEY idx_erp_subscription_payments_invoice (invoice_id, paid_at),
      CONSTRAINT fk_erp_subscription_payments_invoice FOREIGN KEY (invoice_id) REFERENCES erp_subscription_invoices(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS erp_password_resets (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      user_id BIGINT UNSIGNED NOT NULL,
      token_hash CHAR(64) NOT NULL,
      expires_at DATETIME NOT NULL,
      used_at DATETIME NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_erp_password_resets_token_hash (token_hash),
      KEY idx_erp_password_resets_user_created (user_id, created_at),
      KEY idx_erp_password_resets_expiry (expires_at),
      CONSTRAINT fk_erp_password_resets_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
  ];

  for (const statement of statements) await pool.query(statement);

  const [[billingCycleColumn]] = await pool.execute(
    `SELECT column_type AS columnType FROM information_schema.columns
     WHERE table_schema=DATABASE() AND table_name='erp_subscription_plans' AND column_name='billing_cycle'`
  );
  if (!billingCycleColumn.columnType.includes("'trial_7_days'")) {
    await pool.query(
      `ALTER TABLE erp_subscription_plans
       MODIFY COLUMN billing_cycle ENUM('monthly','quarterly','yearly','trial_7_days') NOT NULL`
    );
  }

  await ensureColumn('erp_crm_leads', 'connection_status', "ENUM('not_connected','connected') NOT NULL DEFAULT 'not_connected'");
  await ensureColumn('erp_records', 'source_key', 'VARCHAR(120) NULL');
  await ensureUniqueIndex('erp_records', 'uq_erp_records_source_key', 'school_id,module,source_key');
  await ensureColumn('users', 'staff_no', 'VARCHAR(60) NULL');
  await ensureUniqueIndex('users', 'uq_users_school_staff_no', 'school_id,staff_no');
  await ensureColumn('students', 'photo_data', 'MEDIUMBLOB NULL');
  await ensureColumn('students', 'photo_mime', 'VARCHAR(30) NULL');
  await ensureColumn('users', 'auth_version', 'INT UNSIGNED NOT NULL DEFAULT 0');
  await ensureColumn('erp_subscriptions', 'subscription_no', 'VARCHAR(40) NULL');
  await ensureUniqueIndex('erp_subscriptions', 'uq_erp_subscriptions_no', 'subscription_no');
  await ensureColumn('erp_subscription_payments', 'billing_no', 'VARCHAR(40) NULL');
  await ensureUniqueIndex('erp_subscription_payments', 'uq_erp_subscription_payments_billing_no', 'billing_no');
  await ensureColumn('erp_subscription_invoices', 'due_date', 'DATE NULL');
  await ensureColumn('erp_subscription_invoices', 'bill_to_name', 'VARCHAR(190) NULL');
  await ensureColumn('erp_subscription_invoices', 'bill_to_code', 'VARCHAR(60) NULL');
  await ensureColumn('erp_subscription_invoices', 'bill_to_email', 'VARCHAR(190) NULL');
  await ensureColumn('erp_subscription_invoices', 'bill_to_phone', 'VARCHAR(50) NULL');
  await ensureColumn('erp_subscription_invoices', 'bill_to_city', 'VARCHAR(100) NULL');
  await ensureColumn('erp_subscription_invoices', 'bill_to_state', 'VARCHAR(100) NULL');
  await ensureColumn('erp_subscription_invoices', 'bill_to_contact', 'VARCHAR(190) NULL');

  await pool.query(
    `UPDATE erp_subscription_invoices i
     JOIN schools sc ON sc.id=i.school_id
     SET i.bill_to_name=COALESCE(i.bill_to_name,sc.name),
         i.bill_to_code=COALESCE(i.bill_to_code,sc.code),
         i.bill_to_email=COALESCE(i.bill_to_email,sc.email),
         i.bill_to_phone=COALESCE(i.bill_to_phone,sc.phone),
         i.bill_to_city=COALESCE(i.bill_to_city,sc.city),
         i.bill_to_state=COALESCE(i.bill_to_state,sc.state),
         i.bill_to_contact=COALESCE(i.bill_to_contact,(
           SELECT u.name FROM users u JOIN roles r ON r.id=u.role_id
           WHERE u.school_id=i.school_id AND r.name='School Admin' ORDER BY u.id LIMIT 1
         ))
     WHERE i.bill_to_name IS NULL`
  );

  await pool.query(
    `UPDATE users u JOIN roles r ON r.id=u.role_id
     SET u.staff_no=CONCAT('STF-',DATE_FORMAT(u.created_at,'%Y'),'-',LPAD(u.id,6,'0'))
     WHERE u.school_id IS NOT NULL AND u.staff_no IS NULL
       AND r.name NOT IN ('Student','Parent','Super Admin')`
  );
  await pool.query(
    `UPDATE erp_subscriptions
     SET subscription_no=CONCAT('SUB-',DATE_FORMAT(created_at,'%Y'),'-',LPAD(id,6,'0'))
     WHERE subscription_no IS NULL`
  );
  await pool.query(
    `UPDATE erp_subscription_payments
     SET billing_no=CONCAT('BILL-',DATE_FORMAT(paid_at,'%Y'),'-',LPAD(id,6,'0'))
     WHERE billing_no IS NULL`
  );

  for (const role of roles) {
    await pool.execute('INSERT IGNORE INTO roles (name) VALUES (?)', [role]);
  }

  const managedModules = modules.filter((module) => !['permissions', 'audit'].includes(module));
  for (const role of roles) {
    for (const module of managedModules) {
      const administrator = ['Super Admin', 'School Admin', 'Principal', 'Administrator'].includes(role);
      const specialist = (role === 'Accountant' && module === 'fees')
        || (role === 'Teacher' && ['attendance', 'exams', 'timetable', 'notices'].includes(module))
        || (role === 'Librarian' && module === 'library')
        || (role === 'Transport Manager' && module === 'transport');
      const portal = ['Student', 'Parent'].includes(role)
        && ['attendance', 'fees', 'exams', 'timetable', 'notices', 'library', 'certificates'].includes(module);
      const canView = administrator || specialist || portal;
      const canManage = administrator || specialist;
      await pool.execute(
        `INSERT IGNORE INTO erp_role_permissions
         (school_id, role_name, module, can_view, can_manage)
         VALUES (0, ?, ?, ?, ?)`,
        [role, module, Number(canView), Number(canManage)]
      );
    }
  }

  await pool.execute(
    `UPDATE erp_role_permissions SET can_view=1, can_manage=0
     WHERE school_id=0 AND role_name IN ('Parent','Student') AND module='library'`
  );
  await pool.execute(
    `UPDATE erp_role_permissions SET can_view=1, can_manage=1
     WHERE school_id=0 AND role_name='Teacher' AND module='notices'`
  );
  await pool.execute(
    `UPDATE erp_role_permissions SET can_view=0, can_manage=0
     WHERE school_id=0 AND role_name='Teacher' AND module='programs'`
  );

  console.log('ERP feature tables and default role permissions are ready.');
}

migrate()
  .catch((error) => {
    console.error('ERP database migration failed:', error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
