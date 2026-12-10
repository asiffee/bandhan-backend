const express = require('express');
const pool = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const upload = require('../middleware/upload');
const { pickProfile, forMember, photoUpdates, withSignedPhotos } = require('../config/profileFields');

const router = express.Router();
router.use(requireAuth, requireRole('member'));

async function myProfile(userId) {
  const [rows] = await pool.query('SELECT * FROM profiles WHERE member_id = ? ORDER BY id LIMIT 1', [userId]);
  return rows[0] || null;
}

// The member's own profile (shown in full to them).
router.get('/me', async (req, res) => {
  try {
    const me = await myProfile(req.user.id);
    if (!me) return res.status(404).json({ error: 'Profile not found.' });
    res.json(withSignedPhotos(me));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load profile.' });
  }
});

// Edit own profile. After an edit it goes back to the Admin for approval.
router.put('/me', upload.profilePhotos(), async (req, res) => {
  try {
    const me = await myProfile(req.user.id);
    if (!me) return res.status(404).json({ error: 'Profile not found.' });
    const updates = pickProfile(req.body, { onlyGiven: true });
    if (!updates.full_name) delete updates.full_name;
    Object.assign(updates, photoUpdates(req.body, req.photoUrls, me) || {});
    updates.status = 'pending';
    const setClause = Object.keys(updates).map((k) => `${k} = ?`).join(', ');
    await pool.query(`UPDATE profiles SET ${setClause} WHERE id = ?`, [...Object.values(updates), me.id]);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not update profile.' });
  }
});

// Search approved profiles of the other gender.
router.get('/browse', async (req, res) => {
  try {
    const me = await myProfile(req.user.id);
    if (!me || me.status !== 'approved') {
      return res.status(403).json({ error: 'Your profile must be approved by the Admin first.' });
    }
    const where = ["p.status = 'approved'", 'p.gender <> ?', 'p.id <> ?'];
    const args = [me.gender, me.id];
    const minAge = parseInt(req.query.min_age, 10);
    const maxAge = parseInt(req.query.max_age, 10);
    if (!Number.isNaN(minAge)) { where.push('p.age >= ?'); args.push(minAge); }
    if (!Number.isNaN(maxAge)) { where.push('p.age <= ?'); args.push(maxAge); }
    if (req.query.country) { where.push('p.country = ?'); args.push(req.query.country); }
    if (req.query.city) { where.push('p.city LIKE ?'); args.push(`%${req.query.city.trim()}%`); }

    const [rows] = await pool.query(
      `SELECT p.*,
         (SELECT r.status FROM proposals r
           WHERE (r.from_profile = ? AND r.to_profile = p.id) OR (r.from_profile = p.id AND r.to_profile = ?)
           ORDER BY r.id DESC LIMIT 1) AS my_request
       FROM profiles p WHERE ${where.join(' AND ')}
       ORDER BY p.created_at DESC LIMIT 200`,
      [me.id, me.id, ...args]
    );
    res.json(rows.map(forMember));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not search profiles.' });
  }
});

// Send a rishta request to another profile.
router.post('/interest/:profileId', async (req, res) => {
  try {
    const me = await myProfile(req.user.id);
    if (!me || me.status !== 'approved') {
      return res.status(403).json({ error: 'Your profile must be approved by the Admin first.' });
    }
    const [rows] = await pool.query("SELECT id, gender FROM profiles WHERE id = ? AND status = 'approved'", [req.params.profileId]);
    if (!rows.length) return res.status(404).json({ error: 'Profile not found.' });
    if (rows[0].gender === me.gender) return res.status(400).json({ error: 'Choose one groom and one bride.' });

    const [existing] = await pool.query(
      'SELECT id FROM proposals WHERE (from_profile = ? AND to_profile = ?) OR (from_profile = ? AND to_profile = ?)',
      [me.id, rows[0].id, rows[0].id, me.id]
    );
    if (existing.length) return res.status(409).json({ error: 'A request already exists between these profiles.' });

    const [result] = await pool.query(
      "INSERT INTO proposals (from_profile, to_profile, kind, created_by) VALUES (?, ?, 'interest', ?)",
      [me.id, rows[0].id, req.user.id]
    );
    res.status(201).json({ id: result.insertId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not send request.' });
  }
});

// Requests the member received (including matchmaker suggestions) and sent.
router.get('/proposals', async (req, res) => {
  try {
    const me = await myProfile(req.user.id);
    if (!me) return res.json({ received: [], sent: [] });
    const [rows] = await pool.query(
      `SELECT r.id, r.kind, r.status, r.note, r.created_at, r.from_profile, r.to_profile,
              o.full_name AS other_name, o.age AS other_age, o.city AS other_city, o.education AS other_education
       FROM proposals r
       JOIN profiles o ON o.id = IF(r.from_profile = ?, r.to_profile, r.from_profile)
       WHERE r.from_profile = ? OR r.to_profile = ?
       ORDER BY r.created_at DESC`,
      [me.id, me.id, me.id]
    );
    const received = [];
    const sent = [];
    rows.forEach((r) => {
      const iSentIt = r.kind === 'interest' && r.from_profile === me.id;
      (iSentIt ? sent : received).push(r);
    });
    res.json({ received, sent });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load requests.' });
  }
});

// Accept or decline a request the member received.
router.post('/proposals/:id/respond', async (req, res) => {
  try {
    const action = req.body.action;
    if (!['accept', 'reject'].includes(action)) return res.status(400).json({ error: 'Invalid action.' });
    const me = await myProfile(req.user.id);
    if (!me) return res.status(404).json({ error: 'Request not found.' });
    const [rows] = await pool.query(
      `SELECT id FROM proposals
       WHERE id = ? AND status = 'pending'
         AND (to_profile = ? OR (kind = 'suggestion' AND from_profile = ?))`,
      [req.params.id, me.id, me.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Request not found.' });
    await pool.query('UPDATE proposals SET status = ? WHERE id = ?', [action === 'accept' ? 'accepted' : 'rejected', rows[0].id]);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not update request.' });
  }
});

module.exports = router;
