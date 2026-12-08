// Two-step login for the Admin.
// After the password, the Admin types the 6-digit code from a phone app
// (Google Authenticator or similar). A computer the Admin marks as their own
// is remembered, so the code is asked only on other computers.
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const QRCode = require('qrcode');
const pool = require('../config/db');
const totp = require('../config/totp');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

// Separate keys, so these small passes can never be used as a login token.
const ticketKey = () => `${process.env.JWT_SECRET}:2fa-ticket`;
const trustKey = () => `${process.env.JWT_SECRET}:trusted-device`;
const TRUST_DAYS = 365;

// After a correct password: a 5-minute pass to type the code.
function makeTicket(user) {
  return jwt.sign({ id: user.id, p: '2fa' }, ticketKey(), { expiresIn: '5m' });
}
function readTicket(ticket) {
  try {
    const d = jwt.verify(String(ticket || ''), ticketKey());
    return d.p === '2fa' ? d.id : null;
  } catch { return null; }
}

// "This is my own computer": kept in that browser. Forgetting all computers
// (or turning two-step login off and on again) makes old ones stop working.
function makeTrust(user, version) {
  return jwt.sign({ id: user.id, v: version, p: 'trust' }, trustKey(), { expiresIn: `${TRUST_DAYS}d` });
}
function isTrusted(token, user) {
  if (!token) return false;
  try {
    const d = jwt.verify(String(token), trustKey());
    return d.p === 'trust' && d.id === user.id && d.v === user.trusted_version;
  } catch { return false; }
}

function backupList(user) {
  try {
    const list = JSON.parse(user.totp_backup || '[]');
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

// Checks a phone-app code or a backup code, and marks it used.
// Returns 'app', 'backup' or null.
async function useCode(user, code) {
  const raw = String(code || '').trim();
  if (/^\d{3}\s?\d{3}$/.test(raw)) {
    const step = totp.verify(user.totp_secret, raw, user.totp_last_step);
    if (step == null) return null;
    // Only one login per code, even if two arrive at the same moment.
    const [r] = await pool.query(
      'UPDATE users SET totp_last_step = ? WHERE id = ? AND (totp_last_step IS NULL OR totp_last_step < ?)',
      [step, user.id, step]
    );
    return r.affectedRows ? 'app' : null;
  }
  const list = backupList(user);
  const hash = totp.hashBackup(raw);
  if (!raw || !list.includes(hash)) return null;
  const rest = list.filter((h) => h !== hash);
  const [r] = await pool.query(
    'UPDATE users SET totp_backup = ? WHERE id = ? AND totp_backup = ?',
    [JSON.stringify(rest), user.id, user.totp_backup]
  );
  if (!r.affectedRows) return null;
  user.backupLeft = rest.length;
  return 'backup';
}

async function loadUser(id) {
  const [rows] = await pool.query('SELECT * FROM users WHERE id = ?', [id]);
  return rows[0] || null;
}

// ---- Used by the login route -------------------------------------------

// Called after a correct password. Returns null when no code is needed,
// or the answer to send when the code must be typed first.
function codeNeeded(user, trustedToken) {
  if (user.role !== 'admin' || !user.totp_enabled) return null;
  if (isTrusted(trustedToken, user)) return null;
  return { need_code: true, ticket: makeTicket(user) };
}

// POST /api/auth/login/verify  { ticket, code, remember }
function verifyLogin(makeToken) {
  return async (req, res) => {
    try {
      const id = readTicket(req.body?.ticket);
      if (!id) return res.status(401).json({ error: 'Login took too long. Please log in again.', code: 'ticket' });
      const user = await loadUser(id);
      if (!user || user.status !== 'approved' || user.role !== 'admin' || !user.totp_enabled) {
        return res.status(401).json({ error: 'Login took too long. Please log in again.', code: 'ticket' });
      }
      const used = await useCode(user, req.body?.code);
      if (!used) return res.status(400).json({ error: 'The code is wrong. Type the code your phone app shows now.' });

      const out = { token: makeToken(user), user: { id: user.id, full_name: user.full_name, role: user.role } };
      if (req.body?.remember) out.trusted = makeTrust(user, user.trusted_version);
      if (used === 'backup') out.backup_left = user.backupLeft;
      res.json(out);
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Login failed.' });
    }
  };
}

// ---- Admin Panel: turning it on and off ----------------------------------

router.use(requireAuth, requireRole('admin'));

router.get('/status', async (req, res) => {
  try {
    const user = await loadUser(req.user.id);
    res.json({ enabled: !!user.totp_enabled, backup_left: backupList(user).length });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong.' });
  }
});

// Step 1: password again, then a new secret and its QR code.
router.post('/setup', async (req, res) => {
  try {
    const user = await loadUser(req.user.id);
    if (user.totp_enabled) return res.status(409).json({ error: 'Two-step login is already on.' });
    const ok = await bcrypt.compare(String(req.body?.password || ''), user.password_hash);
    if (!ok) return res.status(400).json({ error: 'Current password is wrong.' });

    const secret = totp.newSecret();
    await pool.query('UPDATE users SET totp_secret = ?, totp_last_step = NULL WHERE id = ?', [secret, user.id]);
    const url = totp.otpauthUrl(secret, user.username);
    const qr = await QRCode.toDataURL(url, { margin: 1, width: 240 });
    res.json({ secret: secret.match(/.{1,4}/g).join(' '), qr });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong.' });
  }
});

// Step 2: the first code from the phone proves it is set up. Then it is on.
router.post('/enable', async (req, res) => {
  try {
    const user = await loadUser(req.user.id);
    if (user.totp_enabled) return res.status(409).json({ error: 'Two-step login is already on.' });
    if (!user.totp_secret) return res.status(400).json({ error: 'Please start again.' });
    const step = totp.verify(user.totp_secret, req.body?.code);
    if (step == null) return res.status(400).json({ error: 'The code is wrong. Type the code your phone app shows now.' });

    const codes = totp.newBackupCodes();
    const version = (user.trusted_version || 0) + 1;
    await pool.query(
      'UPDATE users SET totp_enabled = 1, totp_last_step = ?, totp_backup = ?, trusted_version = ? WHERE id = ?',
      [step, JSON.stringify(codes.map(totp.hashBackup)), version, user.id]
    );
    const out = { backup_codes: codes };
    if (req.body?.remember) out.trusted = makeTrust(user, version);
    res.json(out);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong.' });
  }
});

// New backup codes (the old ones stop working). Needs a code from the phone.
router.post('/backup-codes', async (req, res) => {
  try {
    const user = await loadUser(req.user.id);
    if (!user.totp_enabled) return res.status(400).json({ error: 'Two-step login is off.' });
    const used = await useCode(user, req.body?.code);
    if (used !== 'app') return res.status(400).json({ error: 'The code is wrong. Type the code your phone app shows now.' });
    const codes = totp.newBackupCodes();
    await pool.query('UPDATE users SET totp_backup = ? WHERE id = ?', [JSON.stringify(codes.map(totp.hashBackup)), user.id]);
    res.json({ backup_codes: codes });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong.' });
  }
});

// Forget every remembered computer. Optionally keep this one.
router.post('/forget-devices', async (req, res) => {
  try {
    const user = await loadUser(req.user.id);
    const version = (user.trusted_version || 0) + 1;
    await pool.query('UPDATE users SET trusted_version = ? WHERE id = ?', [version, user.id]);
    const out = { ok: true };
    if (req.body?.keep_this && user.totp_enabled) out.trusted = makeTrust(user, version);
    res.json(out);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong.' });
  }
});

// Turn it off: needs the password and a code.
router.post('/disable', async (req, res) => {
  try {
    const user = await loadUser(req.user.id);
    if (!user.totp_enabled) return res.json({ ok: true });
    const ok = await bcrypt.compare(String(req.body?.password || ''), user.password_hash);
    if (!ok) return res.status(400).json({ error: 'Current password is wrong.' });
    if (!(await useCode(user, req.body?.code))) {
      return res.status(400).json({ error: 'The code is wrong. Type the code your phone app shows now.' });
    }
    await pool.query(
      'UPDATE users SET totp_enabled = 0, totp_secret = NULL, totp_last_step = NULL, totp_backup = NULL, trusted_version = trusted_version + 1 WHERE id = ?',
      [user.id]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong.' });
  }
});

module.exports = { router, codeNeeded, verifyLogin };
