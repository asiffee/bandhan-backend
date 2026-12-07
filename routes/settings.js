const express = require('express');
const pool = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

// Contact details shown on the website's Contact page. The Admin changes them
// from the Admin Panel. The photo is kept inside the database (not in the
// uploads folder), so it is not lost when the server restarts.
const CONTACT_KEYS = ['contact_name', 'contact_phone', 'contact_address', 'contact_photo', 'contact_name_ur', 'contact_address_ur'];
const MAX_PHOTO_LENGTH = 3 * 1024 * 1024; // about 2 MB picture
const PHOTO_PATTERN = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

async function readContact() {
  const [rows] = await pool.query(
    'SELECT setting_key, setting_value FROM site_settings WHERE setting_key IN (?)',
    [CONTACT_KEYS]
  );
  const v = Object.fromEntries(rows.map((r) => [r.setting_key, r.setting_value]));
  return {
    name: v.contact_name || '',
    phone: v.contact_phone || '',
    address: v.contact_address || '',
    // Urdu name and address, shown when the website is in Urdu.
    name_ur: v.contact_name_ur || '',
    address_ur: v.contact_address_ur || '',
    photo: v.contact_photo || '',
  };
}

// Public: the Contact page reads these.
router.get('/contact', async (req, res) => {
  try {
    res.json(await readContact());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load contact details.' });
  }
});

// Admin only: save the contact details.
// Send photo as a data:image/... text to change it, '' to remove it, or leave it out to keep it.
router.put('/contact', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    const { name, phone, address, photo, name_ur, address_ur } = req.body || {};
    const values = {
      contact_name: String(name || '').trim().slice(0, 150),
      contact_phone: String(phone || '').trim().slice(0, 50),
      contact_address: String(address || '').trim().slice(0, 500),
    };
    // Older admin pages do not send the Urdu fields: then keep what is saved.
    if (name_ur !== undefined) values.contact_name_ur = String(name_ur || '').trim().slice(0, 150);
    if (address_ur !== undefined) values.contact_address_ur = String(address_ur || '').trim().slice(0, 500);
    if (photo !== undefined) {
      const p = String(photo || '');
      if (p && (p.length > MAX_PHOTO_LENGTH || !PHOTO_PATTERN.test(p))) {
        return res.status(400).json({ error: 'Photo is too big or not a picture.' });
      }
      values.contact_photo = p;
    }
    for (const [key, value] of Object.entries(values)) {
      await pool.query(
        'INSERT INTO site_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)',
        [key, value]
      );
    }
    res.json(await readContact());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not save contact details.' });
  }
});

module.exports = router;
