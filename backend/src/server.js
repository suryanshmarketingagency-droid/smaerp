require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const pool = require('./config/db');
const authRoutes = require('./routes/auth.routes');
const dashboardRoutes = require('./routes/dashboard.routes');
const studentRoutes = require('./routes/students.routes');
const classRoutes = require('./routes/classes.routes');
const staffRoutes = require('./routes/staff.routes');
const schoolRoutes = require('./routes/schools.routes');
const subscriptionRoutes = require('./routes/subscriptions.routes');
const leadsRoutes = require('./routes/leads.routes');
const operationsRoutes = require('./routes/operations.routes');
const feesRoutes = require('./routes/fees.routes');
const asyncHandler = require('./utils/asyncHandler');
const { startFeeScheduler, refreshOverdueForSchools } = require('./jobs/feeScheduler');
const { notFound, errorHandler } = require('./middleware/errorHandler');

const app = express();
const allowedOrigins = [
  process.env.FRONTEND_URL,
  'http://localhost:5173',
  'http://localhost:5180',
  'http://localhost:5181',
  'http://localhost:5182',
  'http://localhost:5183',
  'http://localhost:5184',
  'http://localhost:5185',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5180',
  'http://127.0.0.1:5181',
  'http://127.0.0.1:5182',
  'http://127.0.0.1:5183',
  'http://127.0.0.1:5184',
  'http://127.0.0.1:5185'
].filter(Boolean);

const isAllowedOrigin = (origin) => {
  if (!origin) return true;
  if (allowedOrigins.includes(origin)) return true;
  return /^http:\/\/(localhost|127\.0\.0\.1):(5173|518[0-9]|4173)$/.test(origin);
};

app.use(helmet());
app.use(cors({
  origin: (origin, callback) => {
    if (isAllowedOrigin(origin)) {
      callback(null, true);
      return;
    }
    callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.options('*', cors({
  origin: (origin, callback) => {
    if (isAllowedOrigin(origin)) {
      callback(null, true);
      return;
    }
    callback(new Error('Not allowed by CORS'));
  },
  credentials: true
}));
app.use(express.json({ limit: '1mb' }));
app.use(morgan('dev'));
app.use('/api/auth/login', rateLimit({ windowMs: 15 * 60 * 1000, limit: 20 }));
app.use('/api/auth/password/forgot', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many recovery attempts. Please wait and try again.' }
}));
app.use('/api/auth/password/reset', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many reset attempts. Please wait and try again.' }
}));
app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'connected', port: Number(req.socket.localPort) || null });
  } catch {
    res.status(503).json({ status: 'error', database: 'unavailable', port: Number(req.socket.localPort) || null });
  }
});
app.get('/api/cron/refresh-overdue-fees', asyncHandler(async (req, res) => {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return res.status(503).json({ message: 'Scheduled fee refresh is not configured.' });
  }
  if (req.headers.authorization !== `Bearer ${cronSecret}`) {
    return res.status(401).json({ message: 'Unauthorized' });
  }

  await refreshOverdueForSchools();
  res.json({ status: 'ok' });
}));
app.use('/api/auth', authRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/students', studentRoutes);
app.use('/api/classes', classRoutes);
app.use('/api/staff', staffRoutes);
app.use('/api/schools', schoolRoutes);
app.use('/api/subscriptions', subscriptionRoutes);
app.use('/api/leads', leadsRoutes);
app.use('/api/operations', operationsRoutes);
app.use('/api/fees', feesRoutes);
app.use(notFound);
app.use(errorHandler);

const startServer = (port) => {
  const server = app.listen(port, () => {
    console.log(`School ERP API listening on http://localhost:${port}`);
    startFeeScheduler();
  });

  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      const nextPort = port + 1;
      console.warn(`Port ${port} is busy. Retrying on ${nextPort}...`);
      startServer(nextPort);
      return;
    }

    console.error('Failed to start server:', error);
    process.exit(1);
  });
};

if (require.main === module) {
  const basePort = Number(process.env.PORT || 5001);
  startServer(basePort);
}

module.exports = app;
