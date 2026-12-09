const jwt = require('jsonwebtoken');
const pool = require('../config/db');
const institutionAdminRoles = new Set(['School Admin', 'Principal', 'Administrator']);

async function authenticate(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return res.status(401).json({ message: 'Authentication required.' });

    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const [rows] = await pool.execute(
      `SELECT u.id,u.school_id,u.name,u.email,u.auth_version AS authVersion,u.status,r.name AS role,
        sc.status AS schoolStatus,sub.status AS subscriptionStatus,
        DATE_FORMAT(sub.expires_on,'%Y-%m-%d') AS subscriptionExpiresOn
       FROM users u JOIN roles r ON r.id=u.role_id
       LEFT JOIN schools sc ON sc.id=u.school_id
       LEFT JOIN erp_subscriptions sub ON sub.school_id=u.school_id
       WHERE u.id=? LIMIT 1`,
      [payload.userId]
    );
    if (!rows.length || rows[0].status !== 'active') {
      return res.status(401).json({ message: 'Account unavailable.' });
    }
    if (Number(payload.authVersion || 0) !== Number(rows[0].authVersion)) {
      return res.status(401).json({ message: 'Session expired. Sign in again.' });
    }
    req.user = rows[0];
    if (req.user.role !== 'Super Admin') {
      const [currentInvoices] = await pool.execute(
        `SELECT i.id FROM erp_subscription_invoices i
         JOIN erp_subscriptions s ON s.id=i.subscription_id AND s.status='active'
         WHERE i.school_id=? AND i.status='paid' AND i.period_start<=CURDATE() AND i.period_end>=CURDATE()
         ORDER BY i.period_start DESC,i.id DESC LIMIT 1`,
        [req.user.school_id]
      );
      const hasCurrentSubscription = currentInvoices.length > 0
        || (req.user.subscriptionStatus === 'active'
          && req.user.subscriptionExpiresOn >= new Date().toISOString().slice(0, 10));
      const assignMatch = req.path.match(/^\/schools\/(\d+)\/assign$/);
      const canRenewAfterExpiry = institutionAdminRoles.has(req.user.role) && (
        (req.baseUrl === '/api/auth' && req.method === 'GET' && req.path === '/me')
        || (req.baseUrl === '/api/subscriptions' && (
          (req.method === 'GET' && req.path === '/portal')
          || (req.method === 'POST' && assignMatch
            && Number(assignMatch[1]) === Number(req.user.school_id))
        ))
      );
      if (req.user.schoolStatus !== 'active' || (!hasCurrentSubscription && !canRenewAfterExpiry)) {
        return res.status(402).json({
          code: 'SUBSCRIPTION_REQUIRED',
          message: 'This institution’s subscription is inactive or expired. Sign in as an institution administrator to renew or upgrade the plan.'
        });
      }
    }
    next();
  } catch (error) {
    return res.status(401).json({ message: 'Invalid or expired session.' });
  }
}

function authorize(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ message: 'You do not have permission for this action.' });
    }
    next();
  };
}

module.exports = { authenticate, authorize };
