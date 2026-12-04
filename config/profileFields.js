// Fields of the rishta form that can be saved on a profile.
const pool = require('./db');

const PROFILE_FIELDS = [
  'gender', 'full_name', 'father_name', 'phone', 'address', 'caste', 'education', 'age',
  'religion', 'marital_status', 'occupation', 'height', 'country', 'state', 'city', 'village',
  'sisters_count', 'brothers_count', 'father_alive', 'mother_alive', 'household_members',
  'about', 'partner_pref',
];
const NUMBER_FIELDS = ['age', 'sisters_count', 'brothers_count', 'household_members'];

// Turns form values into database values: empty text becomes NULL, numbers become numbers.
function cleanValue(field, value) {
  if (value === undefined) return undefined;
  const v = typeof value === 'string' ? value.trim() : value;
  if (v === '' || v === null) {
    if (field === 'sisters_count' || field === 'brothers_count') return 0;
    if (field === 'father_alive' || field === 'mother_alive') return 'yes';
    return null;
  }
  if (NUMBER_FIELDS.includes(field)) {
    const n = parseInt(v, 10);
    return Number.isNaN(n) ? null : n;
  }
  if (field === 'gender') return v === 'female' ? 'female' : 'male';
  if (field === 'father_alive' || field === 'mother_alive') return v === 'no' ? 'no' : 'yes';
  return v;
}

// Picks the known form fields out of a request body.
function pickProfile(body, { onlyGiven = false } = {}) {
  const out = {};
  PROFILE_FIELDS.forEach((f) => {
    if (onlyGiven && body[f] === undefined) return;
    out[f] = cleanValue(f, body[f]);
  });
  return out;
}

// What a member may see of another person's profile.
function forMember(p) {
  const { phone, address, village, photo_url, matchmaker_id, member_id, ...safe } = p;
  return safe;
}

// What the Admin / a Matchmaker may see: Matchmakers do not see phone numbers of
// members who registered themselves.
function forStaff(p, viewer) {
  if (viewer.role === 'admin' || !p.member_id) return p;
  return { ...p, phone: null };
}

// Removes a profile together with any rishta requests that point at it.
async function deleteProfileAndRequests(profileId) {
  await pool.query('DELETE FROM proposals WHERE from_profile = ? OR to_profile = ?', [profileId, profileId]);
  await pool.query('DELETE FROM profiles WHERE id = ?', [profileId]);
}

module.exports = { PROFILE_FIELDS, pickProfile, forMember, forStaff, deleteProfileAndRequests };
