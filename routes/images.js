const express = require('express');
const pool = require('../config/db');
const { validPhotoSignature } = require('../config/profileFields');

const router = express.Router();

let sharp = null;
try { sharp = require('sharp'); } catch { /* without sharp no blurred copies can be made */ }

// Blurred copies are made once and kept for a while, so the server does not redo the work.
const blurCache = new Map();
const BLUR_CACHE_MAX = 300;

// A blurred copy of a profile photo, for members: /api/images/12/blur?exp=..&sig=..
// It is made on the server, so the clear picture never reaches a member's phone.
router.get('/:id/blur', async (req, res) => {
  try {
    const id = Number(req.params.id) || 0;
    if (!validPhotoSignature(id, req.query.exp, req.query.sig, 'blur')) {
      return res.status(403).json({ error: 'Not allowed.' });
    }
    let data = blurCache.get(id);
    if (!data) {
      if (!sharp) return res.status(404).json({ error: 'Not found.' });
      const [rows] = await pool.query('SELECT data FROM images WHERE id = ?', [id]);
      if (!rows.length) return res.status(404).json({ error: 'Not found.' });
      // Made small first, then blurred strongly: the face cannot be made out or sharpened back.
      data = await sharp(rows[0].data)
        .rotate()
        .resize({ width: 320, height: 320, fit: 'inside', withoutEnlargement: true })
        .blur(18)
        .jpeg({ quality: 60 })
        .toBuffer();
      if (blurCache.size >= BLUR_CACHE_MAX) blurCache.delete(blurCache.keys().next().value);
      blurCache.set(id, data);
    }
    res.set('Content-Type', 'image/jpeg');
    res.set('Cache-Control', 'private, max-age=3600');
    res.send(data);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load the photo.' });
  }
});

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
