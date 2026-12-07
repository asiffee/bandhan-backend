const express = require('express');
const pool = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { deleteProfileAndRequests } = require('../config/profileFields');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

const STATUSES = ['pending', 'approved', 'rejected'];

// Numbers shown at the top of the Admin panel.
router.get('/stats', async (req, res) => {
  try {
    const [[u]] = await pool.query(`
      SELECT
        SUM(role = 'matchmaker') AS matchmakers,
        SUM(role = 'member') AS members,
        SUM(role <> 'admin' AND status = 'pending') AS pendingUsers
      FROM users`);
    const [[p]] = await pool.query(`
      SELECT
        COUNT(*) AS profiles,
        SUM(status = 'pending') AS pendingProfiles,
        SUM(gender = 'male') AS grooms,
        SUM(gender = 'female') AS brides
      FROM profiles`);
    const [[r]] = await pool.query('SELECT COUNT(*) AS proposals FROM proposals');
    const n = (v) => Number(v) || 0;
    res.json({
      matchmakers: n(u.matchmakers),
      members: n(u.members),
      pendingUsers: n(u.pendingUsers),
      profiles: n(p.profiles),
      pendingProfiles: n(p.pendingProfiles),
      grooms: n(p.grooms),
      brides: n(p.brides),
      proposals: n(r.proposals),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load numbers.' });
  }
});

// All Matchmaker and Member accounts.
router.get('/users', async (req, res) => {
  try {
    const [rows] = await pool.query(
      "SELECT id, full_name, phone, username, role, status, photo_url, city, district, gender, created_at FROM users WHERE role <> 'admin' ORDER BY created_at DESC"
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load accounts.' });
  }
});

// Matchmaker search (Admin only): every matchmaker with how many rishtas
// (profiles) they have entered in total, and how many of them are girls and boys.
router.get('/matchmakers', async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT u.id, u.full_name, u.username, u.phone, u.photo_url, u.city, u.district, u.gender, u.status,
             COUNT(p.id) AS total,
             COALESCE(SUM(p.gender = 'female'), 0) AS girls,
             COALESCE(SUM(p.gender = 'male'), 0) AS boys
      FROM users u
      LEFT JOIN profiles p ON p.matchmaker_id = u.id
      WHERE u.role = 'matchmaker'
      GROUP BY u.id
      ORDER BY total DESC, u.full_name`);
    res.json(rows.map((r) => ({ ...r, total: Number(r.total) || 0, girls: Number(r.girls) || 0, boys: Number(r.boys) || 0 })));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load matchmakers.' });
  }
});

// Approve / reject an account.
router.post('/users/:id/status', async (req, res) => {
  try {
    const { status } = req.body;
    if (!STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status.' });
    const [result] = await pool.query("UPDATE users SET status = ? WHERE id = ? AND role <> 'admin'", [status, req.params.id]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Account not found.' });
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not update account.' });
  }
});

// Delete an account together with the profiles it owns and their requests.
router.delete('/users/:id', async (req, res) => {
  try {
    const [users] = await pool.query("SELECT id FROM users WHERE id = ? AND role <> 'admin'", [req.params.id]);
    if (!users.length) return res.status(404).json({ error: 'Account not found.' });
    const [profiles] = await pool.query(
      'SELECT id FROM profiles WHERE member_id = ? OR matchmaker_id = ?', [req.params.id, req.params.id]
    );
    for (const p of profiles) await deleteProfileAndRequests(p.id);
    await pool.query('DELETE FROM users WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not delete account.' });
  }
});

// Approve / reject a profile.
router.post('/profiles/:id/status', async (req, res) => {
  try {
    const { status } = req.body;
    if (!STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status.' });
    const [result] = await pool.query('UPDATE profiles SET status = ? WHERE id = ?', [status, req.params.id]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Profile not found.' });
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not update profile.' });
  }
});

module.exports = router;
