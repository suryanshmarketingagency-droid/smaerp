require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('../src/config/db');

async function seed() {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const roleNames = ['Super Admin','School Admin','Principal','Administrator','Accountant','Teacher','Student','Parent','Librarian','Transport Manager','Driver'];
    for (const name of roleNames) {
      await conn.execute('INSERT IGNORE INTO roles (name) VALUES (?)', [name]);
    }

    const [schoolRows] = await conn.execute('SELECT id FROM schools WHERE code=?', ['DEMO001']);
    let schoolId;
    if (schoolRows.length) schoolId = schoolRows[0].id;
    else {
      const [school] = await conn.execute(
        `INSERT INTO schools (name,code,institution_type,email,phone,city,state)
         VALUES ('Demo Public School','DEMO001','school','info@demo-school.edu','9000000000','Lucknow','Uttar Pradesh')`
      );
      schoolId = school.insertId;
    }

    const passwordHash = await bcrypt.hash('Admin@123', 12);
    const [superRole] = await conn.execute('SELECT id FROM roles WHERE name=?', ['Super Admin']);
    const superHash = await bcrypt.hash('Platform@123', 12);
    await conn.execute(
      `INSERT INTO users (school_id,role_id,name,email,phone,password_hash)
       VALUES (NULL,?,?,?,?,?) ON DUPLICATE KEY UPDATE email=VALUES(email)`,
      [superRole[0].id, 'Platform Super Admin', 'superadmin@schoolerp.local', null, superHash]
    );

    const [role] = await conn.execute('SELECT id FROM roles WHERE name=?', ['School Admin']);
    await conn.execute(
      `INSERT INTO users (school_id,role_id,name,email,phone,password_hash)
       VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE email=VALUES(email)`,
      [schoolId, role[0].id, 'Demo School Admin', 'admin@demo-school.edu', '9000000000', passwordHash]
    );

    const [[admin]] = await conn.execute('SELECT id FROM users WHERE email=?', ['admin@demo-school.edu']);
    const [classRows] = await conn.execute('SELECT id FROM classes WHERE school_id=? LIMIT 1', [schoolId]);
    let classId;
    if (classRows.length) classId = classRows[0].id;
    else {
      const [c] = await conn.execute('INSERT INTO classes (school_id,name,display_order) VALUES (?,?,?)', [schoolId,'Class 1',1]);
      classId = c.insertId;
    }
    const [sectionRows] = await conn.execute('SELECT id FROM sections WHERE class_id=? LIMIT 1', [classId]);
    let sectionId;
    if (sectionRows.length) sectionId = sectionRows[0].id;
    else {
      const [s] = await conn.execute('INSERT INTO sections (school_id,class_id,name,capacity) VALUES (?,?,?,?)', [schoolId,classId,'A',40]);
      sectionId = s.insertId;
    }
    const [students] = await conn.execute('SELECT id FROM students WHERE school_id=? LIMIT 1', [schoolId]);
    if (!students.length) {
      await conn.execute(
        `INSERT INTO students (school_id,admission_no,first_name,last_name,gender,guardian_name,guardian_phone,class_id,section_id,admission_date)
         VALUES (?,?,?,?,?,?,?,?,?,CURDATE()),(?,?,?,?,?,?,?,?,?,CURDATE())`,
        [schoolId,'ADM001','Aarav','Sharma','male','Rahul Sharma','9111111111',classId,sectionId,
         schoolId,'ADM002','Ananya','Verma','female','Priya Verma','9222222222',classId,sectionId]
      );
    }
    await conn.commit();
    console.log('Seed complete.');
    console.log('Platform Super Admin: superadmin@schoolerp.local / Platform@123');
    console.log('Demo School Admin: admin@demo-school.edu / Admin@123');
  } catch (e) {
    await conn.rollback();
    console.error(e);
    process.exitCode = 1;
  } finally {
    conn.release();
    await pool.end();
  }
}
seed();
