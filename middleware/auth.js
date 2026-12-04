const jwt = require('jsonwebtoken');
const pool = require('../config/db');

// Verifies the JWT, checks the account still exists and is approved,
// and attaches { id, role, full_name } to req.user.
async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Login required.' });

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired session. Please log in again.' });
  }

  try {
    const [rows] = await pool.query('SELECT id, role, full_name, status FROM users WHERE id = ?', [decoded.id]);
    if (!rows.length || rows[0].status !== 'approved') {
      return res.status(401).json({ error: 'Your account is not active. Please log in again.' });
    }
    req.user = { id: rows[0].id, role: rows[0].role, full_name: rows[0].full_name };
    next();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong.' });
  }
}

// Restricts a route to specific roles, e.g. requireRole('admin')
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'You do not have permission to do this.' });
    }
    next();
  };
}

module.exports = { requireAuth, requireRole };
