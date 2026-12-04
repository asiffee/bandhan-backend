const express = require('express');
const pool = require('../config/db');

const router = express.Router();

// Public: shows a picture saved in the database, e.g. /api/images/12
router.get('/:id', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT mime, data FROM images WHERE id = ?', [Number(req.params.id) || 0]);
    if (!rows.length) return res.status(404).json({ error: 'Not found.' });
    res.set('Content-Type', rows[0].mime);
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(rows[0].data);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load the photo.' });
  }
});

module.exports = router;
