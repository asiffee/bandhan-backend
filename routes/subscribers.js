const express = require('express');
const pool = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

// People who only want news about the website (to tell others about it).
// They give a name and a mobile number. No profile, no login.

// Keep only digits and a leading +, so "0300-1234567" and "0300 1234567" match.
function cleanPhone(raw) {
  const s = String(raw || '').trim();
  const digits = s.replace(/[^\d]/g, '');
  return (s.startsWith('+') ? '+' : '') + digits;
}

// Public: subscribe.
router.post('/', async (req, res) => {
  try {
    const name = String((req.body || {}).name || '').trim().slice(0, 100);
    const phone = cleanPhone((req.body || {}).phone);
    const digits = phone.replace('+', '');
    if (!name) return res.status(400).json({ error: 'Please write your name.' });
    if (digits.length < 10 || digits.length > 15) {
      return res.status(400).json({ error: 'Please write a correct mobile number.' });
    }
    // Same number again: just say thank you, do not add it twice.
    await pool.query(
      'INSERT INTO subscribers (name, phone) VALUES (?, ?) ON DUPLICATE KEY UPDATE name = VALUES(name)',
      [name, phone]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not save. Please try again.' });
  }
});

// Admin only: see and remove subscribers.
router.get('/', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT id, name, phone, created_at FROM subscribers ORDER BY created_at DESC');
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load subscribers.' });
  }
});

router.delete('/:id', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    await pool.query('DELETE FROM subscribers WHERE id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not delete.' });
  }
});

module.exports = router;
