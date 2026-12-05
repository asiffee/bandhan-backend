const express = require('express');
const rateLimit = require('express-rate-limit');
const pool = require('../config/db');
const { forMember } = require('../config/profileFields');

let sharp = null;
try { sharp = require('sharp'); } catch { /* photos are then not shown */ }

// Public search: anyone visiting the website can see whether matching rishtas exist,
// before registering. Shown like a member sees a profile (no phone, address, mother's
// name or village name), and in addition only the first name, no father's name,
// and only a blurred photo.
const router = express.Router();
router.use(rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many tries. Please wait a minute and try again.' } }));

function forPublic(p) {
  const { photo_url, full_name, father_name, status, created_at, updated_at, ...safe } = forMember(p);
  safe.full_name = (full_name || '').trim().split(/\s+/)[0] || '';
  if (p.show_photo === 'yes' && p.photo_url) safe.photo_url = `/api/search/photo/${p.id}`;
  return safe;
}

router.get('/', async (req, res) => {
  try {
    const where = ["status = 'approved'"];
    const args = [];
    const q = req.query;
    if (q.gender === 'male' || q.gender === 'female') { where.push('gender = ?'); args.push(q.gender); }
    const minAge = parseInt(q.min_age, 10);
    const maxAge = parseInt(q.max_age, 10);
    if (!Number.isNaN(minAge)) { where.push('age >= ?'); args.push(minAge); }
    if (!Number.isNaN(maxAge)) { where.push('age <= ?'); args.push(maxAge); }
    if (q.country) { where.push('country = ?'); args.push(String(q.country)); }
    if (q.religion) { where.push('religion = ?'); args.push(String(q.religion)); }
    if (q.marital_status) { where.push('marital_status = ?'); args.push(String(q.marital_status)); }
    if (q.city) { where.push('city LIKE ?'); args.push(`%${String(q.city).trim()}%`); }
    // Text filters: a part of the word is enough, like a filter in Excel.
    for (const f of ['caste', 'tehsil', 'state', 'education', 'occupation']) {
      if (q[f]) { where.push(`${f} LIKE ?`); args.push(`%${String(q[f]).trim()}%`); }
    }
    // Choice filters: must match exactly.
    for (const f of ['employment_type', 'family_system', 'own_house', 'disability']) {
      if (q[f]) { where.push(`${f} = ?`); args.push(String(q[f])); }
    }
    const [rows] = await pool.query(
      `SELECT * FROM profiles WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT 60`,
      args
    );
    res.json(rows.map(forPublic));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not search profiles.' });
  }
});

// A small, heavily blurred copy of a profile's photo. The real photo's address is never given out here.
router.get('/photo/:id', async (req, res) => {
  try {
    if (!sharp) return res.status(404).end();
    const [rows] = await pool.query(
      "SELECT photo_url FROM profiles WHERE id = ? AND status = 'approved' AND show_photo = 'yes'",
      [Number(req.params.id) || 0]
    );
    const m = rows[0] && /^\/api\/images\/(\d+)$/.exec(rows[0].photo_url || '');
    if (!m) return res.status(404).end();
    const [imgs] = await pool.query('SELECT data FROM images WHERE id = ?', [Number(m[1])]);
    if (!imgs.length) return res.status(404).end();
    const data = await sharp(imgs[0].data)
      .rotate()
      .resize({ width: 240, height: 240, fit: 'cover' })
      .blur(18)
      .jpeg({ quality: 60 })
      .toBuffer();
    res.set('Content-Type', 'image/jpeg');
    res.set('Cache-Control', 'public, max-age=86400');
    res.send(data);
  } catch (err) {
    console.error(err);
    res.status(500).end();
  }
});

module.exports = router;
