const express = require('express');
const pool = require('../config/db');
const { validPhotoSignature } = require('../config/profileFields');

const router = express.Router();

// Shows a picture saved in the database, e.g. /api/images/12
// Pictures of rishta profiles open only with a signed address (see profileFields.js);
// other pictures (home page posts, matchmakers, contact) stay public.
router.get('/:id', async (req, res) => {
  try {
    const id = Number(req.params.id) || 0;
    const url = `/api/images/${id}`;
    const [owners] = await pool.query(
      'SELECT id FROM profiles WHERE photo_url = ? OR photo_urls LIKE ? LIMIT 1',
      [url, `%"${url}"%`]
    );
    const isProfilePhoto = owners.length > 0;
    if (isProfilePhoto && !validPhotoSignature(id, req.query.exp, req.query.sig)) {
      return res.status(403).json({ error: 'Not allowed.' });
    }
    const [rows] = await pool.query('SELECT mime, data FROM images WHERE id = ?', [id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found.' });
    res.set('Content-Type', rows[0].mime);
    res.set('Cache-Control', isProfilePhoto ? 'private, max-age=3600' : 'public, max-age=31536000, immutable');
    res.send(rows[0].data);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load the photo.' });
  }
});

module.exports = router;
