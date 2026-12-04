// Photo uploads. Pictures are saved inside the database (images table), not in
// a folder on the server, because Render's free server empties its folders on
// every restart and the pictures would disappear.
const multer = require('multer');
const path = require('path');
const pool = require('../config/db');

let sharp = null;
try { sharp = require('sharp'); } catch { /* resizing is optional */ }

const fileFilter = (req, file, cb) => {
  const allowed = ['.jpg', '.jpeg', '.png', '.webp'];
  if (allowed.includes(path.extname(file.originalname).toLowerCase())) cb(null, true);
  else cb(new Error('Only image files (jpg, jpeg, png, webp) are allowed.'));
};

const memory = multer({
  storage: multer.memoryStorage(),
  fileFilter,
  limits: { fileSize: 5 * 1024 * 1024 },
});

const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

// Makes big phone photos smaller (largest side 1200px) so the database stays light.
async function shrink(file) {
  if (sharp) {
    try {
      const data = await sharp(file.buffer)
        .rotate()
        .resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 82 })
        .toBuffer();
      return { data, mime: 'image/jpeg' };
    } catch (err) {
      console.error('Could not resize photo, saving it as it is:', err.message);
    }
  }
  return { data: file.buffer, mime: MIME[path.extname(file.originalname).toLowerCase()] || 'image/jpeg' };
}

// Saves the uploaded picture and puts its web address in req.file.url
async function saveToDatabase(req, res, next) {
  if (!req.file) return next();
  try {
    const { data, mime } = await shrink(req.file);
    const [result] = await pool.query('INSERT INTO images (mime, data) VALUES (?, ?)', [mime, data]);
    req.file.url = `/api/images/${result.insertId}`;
    next();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not save the photo.' });
  }
}

module.exports = {
  // Use like before: upload.single('photo'). Afterwards req.file.url holds the picture address.
  single: (field) => [memory.single(field), saveToDatabase],
};
