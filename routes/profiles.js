const express = require('express');
const pool = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const upload = require('../middleware/upload');
const { pickProfile, forStaff, deleteProfileAndRequests, photoUpdates } = require('../config/profileFields');

const router = express.Router();

// Every route here requires login as Admin or Matchmaker.
router.use(requireAuth, requireRole('admin', 'matchmaker'));

// A Matchmaker may change only the profiles they entered themselves; the Admin may change any.
function canManage(profile, user) {
  return user.role === 'admin' || (profile.matchmaker_id === user.id && !profile.member_id);
}

// List all profiles.
router.get('/', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM profiles ORDER BY created_at DESC');
    res.json(rows.map((p) => forStaff(p, req.user)));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load profiles.' });
  }
});

// Single profile.
router.get('/:id', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM profiles WHERE id = ?', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Profile not found.' });
    res.json(forStaff(rows[0], req.user));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load profile.' });
  }
});

// Create a profile. A Matchmaker's new profile waits for the Admin; the Admin's is approved at once.
router.post('/', upload.profilePhotos(), async (req, res) => {
  try {
    const profile = pickProfile(req.body);
    if (!profile.gender || !profile.full_name) {
      return res.status(400).json({ error: 'gender and full_name are required.' });
    }
    const data = {
      ...profile,
      matchmaker_id: req.user.id,
      status: req.user.role === 'admin' ? 'approved' : 'pending',
      ...(photoUpdates(req.body, req.photoUrls, null) || { photo_url: null }),
    };
    const cols = Object.keys(data);
    const [result] = await pool.query(
      `INSERT INTO profiles (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
      Object.values(data)
    );
    res.status(201).json({ id: result.insertId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not save profile.' });
  }
});

// Edit a profile — only its own matchmaker, or the Admin.
router.put('/:id', upload.profilePhotos(), async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM profiles WHERE id = ?', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Profile not found.' });
    if (!canManage(rows[0], req.user)) {
      return res.status(403).json({ error: 'You can only edit your own entries.' });
    }

    const updates = pickProfile(req.body, { onlyGiven: true });
    // A profile always keeps its name.
    if (!updates.full_name && 'full_name' in updates) delete updates.full_name;
    Object.assign(updates, photoUpdates(req.body, req.photoUrls, rows[0]) || {});
    if (Object.keys(updates).length === 0) return res.json({ success: true, unchanged: true });

    const setClause = Object.keys(updates).map((k) => `${k} = ?`).join(', ');
    await pool.query(`UPDATE profiles SET ${setClause} WHERE id = ?`, [...Object.values(updates), req.params.id]);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not update profile.' });
  }
});

// Delete a profile — only its own matchmaker, or the Admin.
router.delete('/:id', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM profiles WHERE id = ?', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Profile not found.' });
    if (!canManage(rows[0], req.user)) {
      return res.status(403).json({ error: 'You can only delete your own entries.' });
    }
    await deleteProfileAndRequests(rows[0].id);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not delete profile.' });
  }
});

module.exports = router;
