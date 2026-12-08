// Two-step login codes (TOTP, RFC 6238) — the same 6-digit codes that
// Google Authenticator, Microsoft Authenticator and similar phone apps show.
// Written with Node's own crypto, so no extra package is needed for the codes.
const crypto = require('crypto');

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP = 30; // a new code every 30 seconds

function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean) {
    value = (value << 5) | ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

// A new random secret (160 bits), written in base32 for the phone app.
function newSecret() {
  return base32Encode(crypto.randomBytes(20));
}

function codeAt(secret, step) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac('sha1', base32Decode(secret)).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 15;
  const num = (hmac.readUInt32BE(offset) & 0x7fffffff) % 1000000;
  return String(num).padStart(6, '0');
}

function currentStep(now = Date.now()) {
  return Math.floor(now / 1000 / STEP);
}

// Checks a code, allowing one step (30 s) of clock difference either way.
// Returns the matching step number, or null. Steps at or before `lastStep`
// are refused, so a code that was already used cannot be used again.
function verify(secret, code, lastStep = null, now = Date.now()) {
  const c = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(c) || !secret) return null;
  const step = currentStep(now);
  for (const s of [step - 1, step, step + 1]) {
    if (lastStep != null && s <= lastStep) continue;
    const expected = codeAt(secret, s);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(c))) return s;
  }
  return null;
}

// The link the phone app reads from the QR code.
function otpauthUrl(secret, account, issuer = 'Bandhan') {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${STEP}`;
}

// Backup codes for when the phone is lost: 8 codes like "k3m9-x7p2", each usable once.
function newBackupCodes(count = 8) {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const codes = [];
  for (let i = 0; i < count; i++) {
    let s = '';
    for (let j = 0; j < 8; j++) s += chars[crypto.randomInt(chars.length)];
    codes.push(`${s.slice(0, 4)}-${s.slice(4)}`);
  }
  return codes;
}

function hashBackup(code) {
  const clean = String(code || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return crypto.createHash('sha256').update(clean).digest('hex');
}

module.exports = { newSecret, verify, codeAt, currentStep, otpauthUrl, newBackupCodes, hashBackup };
