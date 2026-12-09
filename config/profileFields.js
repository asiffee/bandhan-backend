// Fields of the rishta form that can be saved on a profile.
const pool = require('./db');
const { knownCaste, groupOf } = require('./castes');

const PROFILE_FIELDS = [
  'gender', 'full_name', 'father_name', 'mother_name', 'phone', 'address', 'caste', 'education', 'education_subject', 'age',
  'religion', 'marital_status', 'occupation', 'height', 'country', 'state', 'city', 'town', 'tehsil', 'village', 'caste_group',
  'sisters_count', 'brothers_count', 'sisters_married', 'sisters_single',
  'brothers_married', 'brothers_single', 'sons_count', 'daughters_count', 'father_alive', 'mother_alive', 'household_members',
  'about', 'partner_pref', 'show_photo', 'disability', 'family_system', 'own_house',
  'employment_type', 'govt_scale', 'monthly_income', 'nationality', 'second_nationality',
  // "Kaisa rishta chahiye": what the family is looking for, as clear choices.
  'pref_age_min', 'pref_age_max', 'pref_education', 'pref_height_min', 'pref_height_max', 'pref_complexion', 'pref_employment', 'pref_caste', 'pref_city', 'pref_country',
];
const NUMBER_FIELDS = [
  'age', 'sisters_count', 'brothers_count', 'household_members', 'sisters_married', 'sisters_single',
  'brothers_married', 'brothers_single', 'sons_count', 'daughters_count', 'pref_age_min', 'pref_age_max',
];

// Turns form values into database values: empty text becomes NULL, numbers become numbers.
function cleanValue(field, value) {
  if (value === undefined) return undefined;
  const v = typeof value === 'string' ? value.trim() : value;
  if (v === '' || v === null) {
    if (field === 'sisters_count' || field === 'brothers_count') return 0;
    if (field === 'father_alive' || field === 'mother_alive') return 'yes';
    if (field === 'show_photo' || field === 'disability') return 'no';
    return null;
  }
  if (NUMBER_FIELDS.includes(field)) {
    const n = parseInt(v, 10);
    return Number.isNaN(n) ? null : n;
  }
  if (field === 'gender') return v === 'female' ? 'female' : 'male';
  if (field === 'father_alive' || field === 'mother_alive') return v === 'no' ? 'no' : 'yes';
  if (field === 'show_photo' || field === 'disability') return v === 'yes' ? 'yes' : 'no';
  if (field === 'own_house') return v === 'yes' || v === 'no' ? v : null;
  if (field === 'employment_type') return ['government', 'private', 'business'].includes(v) ? v : null;
  if (field === 'caste_group') return v === 'zamindar' || v === 'dastkar' ? v : null;
  if (field === 'family_system') return v === 'joint' || v === 'separate' ? v : null;
  return v;
}

// Picks the known form fields out of a request body.
function pickProfile(body, { onlyGiven = false } = {}) {
  const out = {};
  PROFILE_FIELDS.forEach((f) => {
    if (onlyGiven && body[f] === undefined) return;
    out[f] = cleanValue(f, body[f]);
  });
  // A caste from the list always gets its own group (zamindar / dastkar), written the list's way.
  if (out.caste !== undefined) {
    const known = knownCaste(out.caste);
    if (known) {
      out.caste = known;
      out.caste_group = groupOf(known);
    }
  }
  return out;
}

// A profile's pictures as a list (newer profiles keep up to 3 in photo_urls,
// older ones have just photo_url).
function photoList(p) {
  try {
    const list = JSON.parse(p.photo_urls || 'null');
    if (Array.isArray(list)) return list.filter((u) => typeof u === 'string' && u);
  } catch { /* fall back to the single photo */ }
  return p.photo_url ? [p.photo_url] : [];
}

// Works out the pictures after an edit: the saved ones the form kept (keep_photos,
// in the order given) followed by the new uploads, at most 3. Only addresses that
// already belong to this profile can be kept. Returns null when nothing changed.
function photoUpdates(body, newUrls, existing) {
  const hasKeep = body && body.keep_photos !== undefined;
  if (!hasKeep && !newUrls.length) return null;
  const saved = existing ? photoList(existing) : [];
  let keep = saved;
  if (hasKeep) {
    let asked = [];
    try { asked = JSON.parse(body.keep_photos); } catch { asked = []; }
    const idOf = (u) => (String(u).match(/\/api\/images\/\d+$/) || [])[0];
    const savedById = new Map(saved.map((u) => [idOf(u) || u, u]));
    keep = (Array.isArray(asked) ? asked : []).map((u) => savedById.get(idOf(u) || u)).filter(Boolean);
  }
  const all = [...new Set([...keep, ...newUrls])].slice(0, 3);
  return { photo_url: all[0] || null, photo_urls: JSON.stringify(all) };
}

// What a member may see of another person's profile. Phone, address, village and
// mother's name are never shown; the photo only when the profile's owner said yes to showing it.
function forMember(p) {
  const { phone, address, village, mother_name, photo_url, photo_urls, matchmaker_id, member_id, ...safe } = p;
  if (p.show_photo === 'yes' && photo_url) safe.photo_url = photo_url;
  if (p.show_photo === 'yes' && photo_urls) safe.photo_urls = photo_urls;
  // Members only learn that the person lives in a village, not its name.
  if (village) safe.from_village = true;
  return safe;
}

// What the Admin / a Matchmaker may see: Matchmakers do not see phone numbers of
// members who registered themselves, and see a village's name and the parents'
// names only on profiles they entered themselves (others only learn that the person lives in a village).
function forStaff(p, viewer) {
  if (viewer.role === 'admin') return p;
  const out = { ...p };
  if (p.member_id) out.phone = null;
  if (p.matchmaker_id !== viewer.id || p.member_id) {
    if (out.village) out.from_village = true;
    out.village = null;
    // Father's and mother's names stay with the Admin and the matchmaker who entered the profile.
    out.father_name = null;
    out.mother_name = null;
  }
  return out;
}

// Removes a profile together with any rishta requests that point at it.
async function deleteProfileAndRequests(profileId) {
  await pool.query('DELETE FROM proposals WHERE from_profile = ? OR to_profile = ?', [profileId, profileId]);
  await pool.query('DELETE FROM profiles WHERE id = ?', [profileId]);
}

module.exports = { PROFILE_FIELDS, pickProfile, forMember, forStaff, deleteProfileAndRequests, photoList, photoUpdates };
