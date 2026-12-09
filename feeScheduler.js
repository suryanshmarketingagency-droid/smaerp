const pool = require('../config/db');
const { refreshOverdueFees } = require('../services/feeGeneration');

let timer;
let refreshRunning = false;

async function refreshOverdueForSchools() {
  if (refreshRunning) return;
  refreshRunning = true;
  try {
    const [schools] = await pool.execute(
      `SELECT id FROM schools WHERE status='active' ORDER BY id`
    );
    for (const school of schools) {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        await refreshOverdueFees(conn, school.id);
        await conn.commit();
      } catch (error) {
        await conn.rollback();
        throw error;
      } finally {
        conn.release();
      }
    }
  } finally {
    refreshRunning = false;
  }
}

function startFeeScheduler() {
  if (timer) return;
  const run = () => refreshOverdueForSchools().catch((error) => {
    console.error('Scheduled fee overdue refresh failed:', error);
  });
  void run();
  timer = setInterval(run, 60 * 60 * 1000);
  timer.unref();
}

module.exports = { startFeeScheduler };
