// Brings the database up to date every time the server starts.
// Safe to run again and again: it only adds what is missing and never deletes data.
const pool = require('./db');
const { knownCaste, groupOf } = require('./castes');

// Columns the newer website needs on the profiles table.
const PROFILE_COLUMNS = {
  member_id: 'INT NULL',
  status: "ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending'",
  religion: 'VARCHAR(50) NULL',
  marital_status: 'VARCHAR(50) NULL',
  occupation: 'VARCHAR(150) NULL',
  height: 'VARCHAR(30) NULL',
  country: 'VARCHAR(100) NULL',
  state: 'VARCHAR(100) NULL',
  city: 'VARCHAR(100) NULL',
  village: 'VARCHAR(150) NULL',
  about: 'TEXT NULL',
  partner_pref: 'TEXT NULL',
  show_photo: "ENUM('yes','no') NOT NULL DEFAULT 'no'",
  mother_name: 'VARCHAR(150) NULL',
  tehsil: 'VARCHAR(100) NULL',
  family_system: "ENUM('joint','separate') NULL",
  own_house: "ENUM('yes','no') NULL",
  employment_type: "ENUM('government','private','business') NULL",
  govt_scale: 'VARCHAR(20) NULL',
  monthly_income: 'VARCHAR(50) NULL',
  sisters_married: 'INT NULL',
  sisters_single: 'INT NULL',
  brothers_married: 'INT NULL',
  brothers_single: 'INT NULL',
  sons_count: 'INT NULL',
  daughters_count: 'INT NULL',
  disability: "ENUM('yes','no') NOT NULL DEFAULT 'no'",
  town: 'VARCHAR(100) NULL',
  caste_group: "ENUM('zamindar','dastkar') NULL",
  nationality: 'VARCHAR(100) NULL',
  second_nationality: 'VARCHAR(100) NULL',
  photo_urls: 'TEXT NULL',
  pref_age_min: 'INT NULL',
  pref_age_max: 'INT NULL',
  pref_education: 'VARCHAR(50) NULL',
  pref_height_min: 'VARCHAR(10) NULL',
  pref_height_max: 'VARCHAR(10) NULL',
  pref_complexion: 'VARCHAR(60) NULL',
  pref_employment: 'VARCHAR(60) NULL',
  pref_caste: 'VARCHAR(100) NULL',
  pref_city: 'VARCHAR(100) NULL',
  pref_country: 'VARCHAR(100) NULL',
};

async function columnsOf(table) {
  const [rows] = await pool.query(
    'SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
    [table]
  );
  return Object.fromEntries(rows.map((r) => [r.name, String(r.type).toLowerCase()]));
}

async function migrate() {
  // users: allow the "member" role, and give every account an approval status.
  const userCols = await columnsOf('users');
  if (userCols.role && !userCols.role.includes("'member'")) {
    await pool.query("ALTER TABLE users MODIFY role ENUM('admin','matchmaker','member') NOT NULL DEFAULT 'matchmaker'");
    console.log('[migrate] users.role now allows member');
  }
  if (!userCols.status) {
    // Accounts that already exist stay usable, so they start as approved.
    await pool.query("ALTER TABLE users ADD COLUMN status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'approved'");
    console.log('[migrate] users.status added');
  }
  // Matchmaker details only the Admin sees: photo, village/city and district.
  const MATCHMAKER_COLUMNS = {
    photo_url: 'VARCHAR(255) NULL',
    city: 'VARCHAR(150) NULL',
    district: 'VARCHAR(100) NULL',
    gender: "ENUM('male','female') NULL",
    // Two-step login for the Admin (phone app codes).
    totp_secret: 'VARCHAR(64) NULL',
    totp_enabled: 'TINYINT(1) NOT NULL DEFAULT 0',
    totp_last_step: 'BIGINT NULL',
    totp_backup: 'TEXT NULL',
    trusted_version: 'INT NOT NULL DEFAULT 0',
  };
  for (const [name, def] of Object.entries(MATCHMAKER_COLUMNS)) {
    if (userCols[name]) continue;
    await pool.query(`ALTER TABLE users ADD COLUMN ${name} ${def}`);
    console.log(`[migrate] users.${name} added`);
  }

  // profiles: new rishta fields plus an approval status.
  const profileCols = await columnsOf('profiles');
  for (const [name, def] of Object.entries(PROFILE_COLUMNS)) {
    if (profileCols[name]) continue;
    await pool.query(`ALTER TABLE profiles ADD COLUMN ${name} ${def}`);
    if (name === 'status') {
      // Profiles that were already on the site stay visible.
      await pool.query("UPDATE profiles SET status = 'approved'");
    }
    console.log(`[migrate] profiles.${name} added`);
  }

  // Rishta requests (member interest) and matchmaker suggestions.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS proposals (
      id INT AUTO_INCREMENT PRIMARY KEY,
      from_profile INT NOT NULL,
      to_profile INT NOT NULL,
      kind ENUM('interest','suggestion') NOT NULL,
      status ENUM('pending','accepted','rejected','married') NOT NULL DEFAULT 'pending',
      note VARCHAR(500),
      created_by INT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_from (from_profile),
      INDEX idx_to (to_profile)
    )`);

  // Website settings the Admin can change, such as the Contact page details.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS site_settings (
      setting_key VARCHAR(50) PRIMARY KEY,
      setting_value MEDIUMTEXT,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )`);

  // Uploaded pictures (profile photos, post images), kept safe in the database.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS images (
      id INT AUTO_INCREMENT PRIMARY KEY,
      mime VARCHAR(50) NOT NULL,
      data MEDIUMBLOB NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);

  // People who subscribe for website news with a name and mobile number.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS subscribers (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      phone VARCHAR(20) NOT NULL UNIQUE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);

  // Older profiles: recognise castes typed in by hand (e.g. "awan", "اعوان") and fill in their group.
  const [toFix] = await pool.query(
    "SELECT id, caste FROM profiles WHERE caste IS NOT NULL AND caste <> '' AND caste_group IS NULL"
  );
  for (const row of toFix) {
    const known = knownCaste(row.caste);
    if (known) {
      await pool.query('UPDATE profiles SET caste = ?, caste_group = ? WHERE id = ?', [known, groupOf(known), row.id]);
      console.log(`[migrate] profile ${row.id}: caste "${row.caste}" -> ${known} (${groupOf(known)})`);
    }
  }
}

module.exports = migrate;
