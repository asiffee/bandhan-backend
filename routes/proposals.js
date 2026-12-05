const express = require('express');
const pool = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { forStaff } = require('../config/profileFields');

const router = express.Router();
router.use(requireAuth, requireRole('admin', 'matchmaker'));

const PROPOSAL_STATUSES = ['pending', 'accepted', 'rejected', 'married'];

// Rishta requests with both people's names. Admin sees all; a Matchmaker sees the ones
// they suggested or that involve a profile they entered.
const LIST_SQL = `
  SELECT r.id, r.kind, r.status, r.note, r.created_at, r.created_by,
         r.from_profile, r.to_profile,
         a.full_name AS a_name, a.age AS a_age, a.gender AS a_gender,
         b.full_name AS b_name, b.age AS b_age, b.gender AS b_gender,
         mm.full_name AS mm_name
  FROM proposals r
  JOIN profiles a ON a.id = r.from_profile
  JOIN profiles b ON b.id = r.to_profile
  LEFT JOIN users mm ON mm.id = r.created_by AND r.kind = 'suggestion'`;

const MINE_SQL = `(r.created_by = ?
  OR (a.matchmaker_id = ? AND a.member_id IS NULL)
  OR (b.matchmaker_id = ? AND b.member_id IS NULL))`;

router.get('/', async (req, res) => {
  try {
    const isAdmin = req.user.role === 'admin';
    const id = req.user.id;
    const [rows] = await pool.query(
      `${LIST_SQL} ${isAdmin ? '' : `WHERE ${MINE_SQL}`} ORDER BY r.created_at DESC`,
      isAdmin ? [] : [id, id, id]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load requests.' });
  }
});

// Scores how well two profiles fit (0–100).
function score(base, other) {
  let points = 0;
  let total = 0;
  const add = (weight, ok) => { total += weight; if (ok) points += weight; };
  const same = (x, y) => x && y && String(x).trim().toLowerCase() === String(y).trim().toLowerCase();

  if (base.age && other.age) {
    // Groom usually 0–7 years older than the bride.
    const groomAge = base.gender === 'male' ? base.age : other.age;
    const brideAge = base.gender === 'male' ? other.age : base.age;
    const gap = groomAge - brideAge;
    add(30, gap >= 0 && gap <= 7);
    if (gap >= -2 && gap < 0) points += 15; // close enough, half marks
  }
  add(25, same(base.religion, other.religion));
  add(15, same(base.caste, other.caste));
  add(10, same(base.country, other.country));
  add(10, same(base.city, other.city));
  add(10, !base.marital_status || !other.marital_status || same(base.marital_status, other.marital_status));
  return total ? Math.round((points / total) * 100) : 0;
}

// Best matches for a profile: approved profiles of the other gender not already linked to it.
router.get('/matches/:profileId', async (req, res) => {
  try {
    const [baseRows] = await pool.query('SELECT * FROM profiles WHERE id = ?', [req.params.profileId]);
    if (!baseRows.length) return res.status(404).json({ error: 'Profile not found.' });
    const base = baseRows[0];
    const [rows] = await pool.query(
      `SELECT * FROM profiles p
       WHERE p.status = 'approved' AND p.gender <> ? AND p.id <> ?
         AND NOT EXISTS (
           SELECT 1 FROM proposals r
           WHERE (r.from_profile = ? AND r.to_profile = p.id) OR (r.from_profile = p.id AND r.to_profile = ?)
         )`,
      [base.gender, base.id, base.id, base.id]
    );
    const matches = rows
      .map((p) => {
        const { phone, address, ...safe } = forStaff(p, req.user);
        return { ...safe, score: score(base, p) };
      })
      .sort((x, y) => y.score - x.score)
      .slice(0, 30);
    res.json(matches);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load matches.' });
  }
});

// A Matchmaker / the Admin suggests a match between two profiles.
router.post('/suggest', async (req, res) => {
  try {
    const { from_profile, to_profile, note } = req.body;
    const [rows] = await pool.query('SELECT id, gender FROM profiles WHERE id IN (?, ?)', [from_profile, to_profile]);
    if (rows.length !== 2 || rows[0].gender === rows[1].gender) {
      return res.status(400).json({ error: 'Choose one groom and one bride.' });
    }
    const [existing] = await pool.query(
      'SELECT id FROM proposals WHERE (from_profile = ? AND to_profile = ?) OR (from_profile = ? AND to_profile = ?)',
      [from_profile, to_profile, to_profile, from_profile]
    );
    if (existing.length) return res.status(409).json({ error: 'A request already exists between these profiles.' });

    const [result] = await pool.query(
      "INSERT INTO proposals (from_profile, to_profile, kind, note, created_by) VALUES (?, ?, 'suggestion', ?, ?)",
      [from_profile, to_profile, (note || '').trim().slice(0, 500) || null, req.user.id]
    );
    res.status(201).json({ id: result.insertId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not save suggestion.' });
  }
});

async function findVisible(id, user) {
  const isAdmin = user.role === 'admin';
  const [rows] = await pool.query(
    `${LIST_SQL} WHERE r.id = ? ${isAdmin ? '' : `AND ${MINE_SQL}`}`,
    isAdmin ? [id] : [id, user.id, user.id, user.id]
  );
  return rows[0];
}

// Change a request's status (pending / accepted / rejected / married).
router.post('/:id/status', async (req, res) => {
  try {
    const { status } = req.body;
    if (!PROPOSAL_STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status.' });
    if (!(await findVisible(req.params.id, req.user))) return res.status(404).json({ error: 'Request not found.' });
    await pool.query('UPDATE proposals SET status = ? WHERE id = ?', [status, req.params.id]);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not update request.' });
  }
});

// Delete a request — the Admin, or the Matchmaker who made the suggestion.
router.delete('/:id', async (req, res) => {
  try {
    const row = await findVisible(req.params.id, req.user);
    if (!row) return res.status(404).json({ error: 'Request not found.' });
    if (req.user.role !== 'admin' && row.created_by !== req.user.id) {
      return res.status(403).json({ error: 'You can only delete your own suggestions.' });
    }
    await pool.query('DELETE FROM proposals WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not delete request.' });
  }
});

module.exports = router;
