const express = require('express');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const pool = require('../config/db');
const { forMember, forStaff } = require('../config/profileFields');

let sharp = null;
try { sharp = require('sharp'); } catch { /* blurred photos are then not shown */ }

// Basic rishta search. Everyone can use it: visitors, members, matchmakers and the Admin.
// Each one sees the results under their own privacy rules:
//  - Admin: everything.
//  - Matchmaker: as in the panel (no village name or member phone unless it is their own entry).
//  - Member: no phone, address, mother's name or village name; photo only if allowed.
//  - Visitor (not logged in): like a member, plus only the first name, no father's name,
//    and only a blurred photo.
const router = express.Router();
router.use(rateLimit({ windowMs: 60 * 1000, limit: 40, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many tries. Please wait a minute and try again.' } }));

// Reads the login, if there is one. A missing or old login simply means "visitor".
async function optionalUser(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  try {
    const decoded = jwt.verify(header.slice(7), process.env.JWT_SECRET);
    const [rows] = await pool.query('SELECT id, role, status FROM users WHERE id = ?', [decoded.id]);
    if (!rows.length || rows[0].status !== 'approved') return null;
    return { id: rows[0].id, role: rows[0].role };
  } catch {
    return null;
  }
}

function forPublic(p) {
  // Visitors who are not logged in see only the main picture, never the extra ones.
  const { photo_url, photo_urls, full_name, father_name, status, created_at, ...safe } = forMember(p);
  safe.full_name = (full_name || '').trim().split(/\s+/)[0] || '';
  if (p.show_photo === 'yes' && p.photo_url) safe.photo_url = `/api/search/photo/${p.id}`;
  return safe;
}

function viewFor(user) {
  if (!user) return forPublic;
  if (user.role === 'admin' || user.role === 'matchmaker') return (p) => forStaff(p, user);
  return forMember;
}

// Search levels. A joined level finds both older profiles saved with the joined
// value and newer ones saved with a single degree (BA, BSc or BS).
const EDUCATION_LEVELS = {
  'Under Matric': ['Under Matric'], Matric: ['Matric'], 'FA/FSc': ['FA/FSc', 'FA', 'FSc'], 'BA/BSc/BS': ['BA/BSc/BS', 'BA', 'BSc', 'BS'],
  'MA/MSc': ['MA/MSc', 'MA', 'MSc'], 'MPhil/PhD': ['MPhil/PhD', 'MPhil', 'PhD', 'Post Doctorate'], MBBS: ['MBBS'], Engineer: ['Engineer'],
  LLB: ['LLB'], 'Hafiz/Alim': ['Hafiz/Alim'], Other: ['Other'],
};
const MARITAL = ['Never Married', 'Divorced', 'Widowed', 'Second Marriage'];

router.get('/', async (req, res) => {
  try {
    const user = await optionalUser(req);
    const q = req.query;
    const where = ["status = 'approved'"];
    const args = [];
    const like = (col, v) => { where.push(`${col} LIKE ?`); args.push(`%${String(v).trim()}%`); };

    if (q.gender === 'male' || q.gender === 'female') { where.push('gender = ?'); args.push(q.gender); }
    // Age band such as "18-22", or "53+" for 53 and above.
    const band = /^(\d{2})(?:-(\d{2})|\+)$/.exec(String(q.age || ''));
    if (band) {
      where.push('age >= ?'); args.push(Number(band[1]));
      if (band[2]) { where.push('age <= ?'); args.push(Number(band[2])); }
    }
    if (q.district) like('city', q.district); // the form's District box is stored as "city"
    if (q.tehsil) like('tehsil', q.tehsil);
    if (q.town) like('town', q.town);
    if (q.religion) { where.push('religion = ?'); args.push(String(q.religion)); }
    if (q.caste_group === 'zamindar' || q.caste_group === 'dastkar') { where.push('caste_group = ?'); args.push(q.caste_group); }
    if (q.caste) { where.push('caste = ?'); args.push(String(q.caste)); }
    const edu = Object.prototype.hasOwnProperty.call(EDUCATION_LEVELS, q.education) ? EDUCATION_LEVELS[q.education] : null;
    if (edu) { where.push(`education IN (${edu.map(() => '?').join(',')})`); args.push(...edu); }
    // Marital status: one or more, e.g. ?marital=Never Married,Divorced
    const marital = String(q.marital || '').split(',').filter((m) => MARITAL.includes(m));
    if (marital.length) { where.push(`marital_status IN (${marital.map(() => '?').join(',')})`); args.push(...marital); }
    // Members do not see themselves in the results.
    if (user && user.role === 'member') { where.push('(member_id IS NULL OR member_id <> ?)'); args.push(user.id); }

    const [rows] = await pool.query(
      `SELECT * FROM profiles WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT 100`,
      args
    );
    res.json(rows.map(viewFor(user)));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not search profiles.' });
  }
});

// A small, heavily blurred copy of a profile's photo, for visitors. The real photo's address is never given out here.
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
