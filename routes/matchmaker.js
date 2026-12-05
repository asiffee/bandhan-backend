const express = require('express');
const pool = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const upload = require('../middleware/upload');

// A Matchmaker's own details. Matchmakers and the Admin see these;
// members never see any Matchmaker's name, photo or address.
const router = express.Router();
router.use(requireAuth, requireRole('matchmaker'));

async function readMe(id) {
  const [rows] = await pool.query(
    'SELECT full_name, phone, photo_url, city, district, gender FROM users WHERE id = ?',
    [id]
  );
  return rows[0];
}

router.get('/me', async (req, res) => {
  try {
    res.json(await readMe(req.user.id));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong.' });
  }
});

router.put('/me', upload.single('photo'), async (req, res) => {
  try {
    const current = await readMe(req.user.id);
    const phone = (req.body.phone ?? current.phone ?? '').trim();
    const city = (req.body.city || '').trim();
    const district = (req.body.district || '').trim();
    const gender = ['male', 'female'].includes(req.body.gender) ? req.body.gender : current.gender;
    const photo_url = req.file ? req.file.url : current.photo_url;
    if (!gender || !city || !district || !photo_url) {
      return res.status(400).json({ error: 'Male/female, photo, village/city and district are required.' });
    }
    await pool.query(
      'UPDATE users SET phone = ?, city = ?, district = ?, photo_url = ?, gender = ? WHERE id = ?',
      [phone || null, city, district, photo_url, gender, req.user.id]
    );
    res.json(await readMe(req.user.id));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not save your details.' });
  }
});

// Every approved Matchmaker's details, so Matchmakers can contact each other.
// The village/city is left out: only the Admin sees another Matchmaker's village.
router.get('/all', async (req, res) => {
  try {
    const [rows] = await pool.query(
      "SELECT id, full_name, phone, photo_url, gender, district FROM users WHERE role = 'matchmaker' AND status = 'approved' ORDER BY full_name"
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong.' });
  }
});

module.exports = router;
