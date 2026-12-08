const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('../config/db');
const upload = require('../middleware/upload');
const { pickProfile, photoUpdates } = require('../config/profileFields');
const { requireAuth } = require('../middleware/auth');
const twofa = require('./twofa');

const router = express.Router();

function makeToken(user) {
  return jwt.sign(
    { id: user.id, role: user.role, full_name: user.full_name },
    process.env.JWT_SECRET,
    { expiresIn: '7d' }
  );
}

async function usernameTaken(username) {
  const [rows] = await pool.query('SELECT id FROM users WHERE username = ?', [username]);
  return rows.length > 0;
}

// Public: a new Matchmaker registers. The Admin must approve before they can log in.
// (Admin accounts are NOT created here — use scripts/generate-admin.js)
router.post('/register', upload.single('photo'), async (req, res) => {
  try {
    const full_name = (req.body.full_name || '').trim();
    const username = (req.body.username || '').trim();
    const city = (req.body.city || '').trim();
    const district = (req.body.district || '').trim();
    const gender = ['male', 'female'].includes(req.body.gender) ? req.body.gender : '';
    const { phone, password } = req.body;
    if (!full_name || !username || !password) {
      return res.status(400).json({ error: 'full_name, username and password are required.' });
    }
    if (!gender || !city || !district || !req.file) {
      return res.status(400).json({ error: 'Male/female, photo, village/city and district are required.' });
    }
    if (String(password).length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    if (await usernameTaken(username)) return res.status(409).json({ error: 'This username is already taken.' });

    const hash = await bcrypt.hash(password, 10);
    const [result] = await pool.query(
      "INSERT INTO users (full_name, phone, username, password_hash, role, status, photo_url, city, district, gender) VALUES (?, ?, ?, ?, 'matchmaker', 'pending', ?, ?, ?, ?)",
      [full_name, phone || null, username, hash, req.file.url, city, district, gender]
    );
    res.status(201).json({ id: result.insertId, pending: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Registration failed.' });
  }
});

// Public: a person looking for a rishta registers with their full profile.
// They can log in straight away; their profile waits for Admin approval.
router.post('/register-member', upload.profilePhotos(), async (req, res) => {
  let conn;
  try {
    const username = (req.body.username || '').trim();
    const { password } = req.body;
    const profile = pickProfile(req.body);
    if (!username || !password || !profile.full_name) {
      return res.status(400).json({ error: 'Name, username and password are required.' });
    }
    if (String(password).length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    if (await usernameTaken(username)) return res.status(409).json({ error: 'This username is already taken.' });

    const hash = await bcrypt.hash(password, 10);
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [u] = await conn.query(
      "INSERT INTO users (full_name, phone, username, password_hash, role, status) VALUES (?, ?, ?, ?, 'member', 'approved')",
      [profile.full_name, profile.phone || null, username, hash]
    );
    const userId = u.insertId;
    const data = {
      ...profile,
      matchmaker_id: userId,
      member_id: userId,
      status: 'pending',
      ...(photoUpdates(req.body, req.photoUrls, null) || { photo_url: null }),
    };
    const cols = Object.keys(data);
    await conn.query(
      `INSERT INTO profiles (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
      Object.values(data)
    );
    await conn.commit();

    const user = { id: userId, role: 'member', full_name: profile.full_name };
    res.status(201).json({ token: makeToken(user), user });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    console.error(err);
    res.status(500).json({ error: 'Registration failed.' });
  } finally {
    if (conn) conn.release();
  }
});

// Public: login for Admin, Matchmaker and Member accounts.
router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    const [rows] = await pool.query('SELECT * FROM users WHERE username = ?', [username]);
    if (!rows.length) return res.status(401).json({ error: 'Invalid username or password.' });

    const user = rows[0];
    const match = await bcrypt.compare(password || '', user.password_hash);
    if (!match) return res.status(401).json({ error: 'Invalid username or password.' });

    if (user.status === 'pending') return res.status(403).json({ error: 'Your account is waiting for Admin approval.' });
    if (user.status === 'rejected') return res.status(403).json({ error: 'Your account has been rejected. Please contact us.' });

    // Admin with two-step login on: ask for the phone code, unless this is a remembered computer.
    const ask = twofa.codeNeeded(user, req.body.trusted);
    if (ask) return res.json(ask);

    res.json({ token: makeToken(user), user: { id: user.id, full_name: user.full_name, role: user.role } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Login failed.' });
  }
});

// Second step of the Admin login: the 6-digit code from the phone app.
router.post('/login/verify', twofa.verifyLogin(makeToken));

// Admin Panel: turn two-step login on or off.
router.use('/2fa', twofa.router);

// Logged in: change your own password. The old password must be given first.
router.post('/change-password', requireAuth, async (req, res) => {
  try {
    const { current_password, new_password } = req.body || {};
    const next = String(new_password || '');
    if (next.length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters.' });
    const [rows] = await pool.query('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
    if (!rows.length) return res.status(404).json({ error: 'Account not found.' });
    const ok = await bcrypt.compare(String(current_password || ''), rows[0].password_hash);
    if (!ok) return res.status(400).json({ error: 'Current password is wrong.' });
    const hash = await bcrypt.hash(next, 10);
    await pool.query('UPDATE users SET password_hash = ? WHERE id = ?', [hash, req.user.id]);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not change the password.' });
  }
});

module.exports = router;
