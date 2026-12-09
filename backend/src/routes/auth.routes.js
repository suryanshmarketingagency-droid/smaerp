const router = require('express').Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const pool = require('../config/db');
const asyncHandler = require('../utils/asyncHandler');
const { authenticate } = require('../middleware/auth');
const { isPasswordResetEmailConfigured, sendPasswordResetEmail } = require('../services/passwordResetEmail');

const institutionAdminRoles = new Set(['School Admin', 'Principal', 'Administrator']);

router.post('/password/forgot', asyncHandler(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (email.length > 190 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ message: 'Enter a valid email address.' });
  }
  if (!isPasswordResetEmailConfigured()) {
    return res.status(503).json({ message: 'Password recovery email is not configured. Contact your system administrator.' });
  }

  const resetBaseUrl = process.env.PASSWORD_RESET_URL || process.env.FRONTEND_URL || 'http://localhost:5180';
  let frontendUrl;
  try {
    frontendUrl = new URL(resetBaseUrl);
    if (!['http:', 'https:'].includes(frontendUrl.protocol)) throw new Error('Unsupported frontend URL protocol.');
  } catch {
    return res.status(503).json({ message: 'Password recovery email is not configured. Contact your system administrator.' });
  }

  const genericMessage = 'If an active account uses that email, password reset instructions will be sent.';
  const [[user]] = await pool.execute(
    'SELECT id, email, name FROM users WHERE email=? AND status=? LIMIT 1',
    [email, 'active']
  );
  if (!user) return res.json({ message: genericMessage });

  const [[recentRequests]] = await pool.execute(
    `SELECT COUNT(*) AS total FROM erp_password_resets
     WHERE user_id=? AND created_at>=DATE_SUB(NOW(), INTERVAL 1 HOUR)`,
    [user.id]
  );
  if (Number(recentRequests.total) >= 3) return res.json({ message: genericMessage });

  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  await pool.execute(
    'UPDATE erp_password_resets SET used_at=NOW() WHERE user_id=? AND used_at IS NULL',
    [user.id]
  );
  await pool.execute(
    'INSERT INTO erp_password_resets (user_id, token_hash, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 30 MINUTE))',
    [user.id, tokenHash]
  );

  frontendUrl.pathname = '/login';
  frontendUrl.search = '';
  frontendUrl.hash = '';
  frontendUrl.searchParams.set('resetToken', token);
  try {
    await sendPasswordResetEmail({ email: user.email, name: user.name, resetUrl: frontendUrl.toString() });
  } catch (error) {
    await pool.execute(
      'UPDATE erp_password_resets SET used_at=NOW() WHERE token_hash=?',
      [tokenHash]
    );
    console.error('Password reset email delivery failed:', error.message);
  }

  res.json({ message: genericMessage });
}));

router.post('/password/reset', asyncHandler(async (req, res) => {
  const token = String(req.body?.token || '');
  const password = req.body?.password;
  if (!/^[A-Za-z0-9_-]{40,50}$/.test(token)) {
    return res.status(400).json({ message: 'This password reset link is invalid or expired. Request a new one.' });
  }
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    return res.status(400).json({ message: 'Choose a password between 8 and 128 characters.' });
  }

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [resetRows] = await conn.execute(
      `SELECT pr.id, pr.user_id AS userId
       FROM erp_password_resets pr
       JOIN users u ON u.id=pr.user_id
       WHERE pr.token_hash=? AND pr.used_at IS NULL AND pr.expires_at>NOW() AND u.status='active'
       LIMIT 1 FOR UPDATE`,
      [tokenHash]
    );
    if (!resetRows.length) {
      await conn.rollback();
      return res.status(400).json({ message: 'This password reset link is invalid or expired. Request a new one.' });
    }

    const reset = resetRows[0];
    const passwordHash = await bcrypt.hash(password, 12);
    await conn.execute(
      'UPDATE users SET password_hash=?, auth_version=auth_version+1 WHERE id=? AND status=?',
      [passwordHash, reset.userId, 'active']
    );
    await conn.execute(
      'UPDATE erp_password_resets SET used_at=NOW() WHERE user_id=? AND used_at IS NULL',
      [reset.userId]
    );
    await conn.commit();
    res.json({ message: 'Password updated. Sign in with your new password.' });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

router.post('/login', asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ message: 'Email and password are required.' });

  const [rows] = await pool.execute(
    `SELECT u.id,u.school_id,u.name,u.email,u.password_hash,u.auth_version AS authVersion,u.status,r.name AS role,
      sc.status AS schoolStatus,sub.status AS subscriptionStatus,
      DATE_FORMAT(sub.expires_on,'%Y-%m-%d') AS subscriptionExpiresOn
     FROM users u JOIN roles r ON r.id=u.role_id
     LEFT JOIN schools sc ON sc.id=u.school_id
     LEFT JOIN erp_subscriptions sub ON sub.school_id=u.school_id
     WHERE u.email=? LIMIT 1`,
    [String(email).trim().toLowerCase()]
  );
  if (!rows.length || rows[0].status !== 'active' ||
      !(await bcrypt.compare(password, rows[0].password_hash))) {
    return res.status(401).json({ message: 'Invalid email or password.' });
  }

  const user = rows[0];
  if (user.role !== 'Super Admin') {
    const [currentInvoices] = await pool.execute(
      `SELECT i.id FROM erp_subscription_invoices i
       JOIN erp_subscriptions s ON s.id=i.subscription_id AND s.status='active'
       WHERE i.school_id=? AND i.status='paid' AND i.period_start<=CURDATE() AND i.period_end>=CURDATE()
       ORDER BY i.period_start DESC,i.id DESC LIMIT 1`,
      [user.school_id]
    );
    const hasCurrentSubscription = currentInvoices.length > 0
      || (user.subscriptionStatus === 'active'
        && user.subscriptionExpiresOn >= new Date().toISOString().slice(0, 10));
    if (user.schoolStatus !== 'active' || (!hasCurrentSubscription && !institutionAdminRoles.has(user.role))) {
      return res.status(402).json({
        code: 'SUBSCRIPTION_REQUIRED',
        message: 'This institution’s subscription is inactive or expired. Sign in as an institution administrator to renew or upgrade the plan.'
      });
    }
  }
  await pool.execute('UPDATE users SET last_login_at = NOW() WHERE id = ?', [user.id]);
  const token = jwt.sign({ userId: user.id, authVersion: user.authVersion }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '8h'
  });
  res.json({
    token,
    user: { id: user.id, schoolId: user.school_id, name: user.name, email: user.email, role: user.role }
  });
}));

router.get('/me', authenticate, (req, res) => res.json({ user: req.user }));
module.exports = router;
