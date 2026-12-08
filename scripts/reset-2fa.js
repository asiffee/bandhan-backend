// Turns OFF two-step login for one account — for when the phone AND the
// backup codes are both lost. Run it on the server (e.g. Render Shell):
//   node scripts/reset-2fa.js <username>
// Then log in with the password and turn two-step login on again.
require('dotenv').config();
const pool = require('../config/db');

async function run() {
  const [username] = process.argv.slice(2);
  if (!username) {
    console.log('Usage: node scripts/reset-2fa.js <username>');
    process.exit(1);
  }
  const [r] = await pool.query(
    'UPDATE users SET totp_enabled = 0, totp_secret = NULL, totp_last_step = NULL, totp_backup = NULL, trusted_version = trusted_version + 1 WHERE username = ?',
    [username]
  );
  console.log(r.affectedRows ? `Two-step login turned off for "${username}".` : `No account "${username}".`);
  process.exit(0);
}

run().catch((err) => {
  console.error('Failed:', err.message);
  process.exit(1);
});
