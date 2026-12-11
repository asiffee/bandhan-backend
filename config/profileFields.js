// Fields of the rishta form that can be saved on a profile.
const crypto = require('crypto');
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

// Profile photos open only with a signed address that the server hands out to
// the Admin, matchmakers and the profile's own member. The signature stops anyone
// from opening photos by guessing picture numbers. Addresses stay valid for 12 hours.
const PHOTO_TTL_SECONDS = 12 * 60 * 60;
// kind 'photo' opens the clear picture; kind 'blur' opens only a blurred copy
// (for members), so a blurred address can never be turned into a clear one.
function photoSignature(id, exp, kind = 'photo') {
  return crypto.createHmac('sha256', process.env.JWT_SECRET || '').update(`${kind}:${id}:${exp}`).digest('hex').slice(0, 32);
}
function signPhotoUrl(u) {
  const m = /^\/api\/images\/(\d+)$/.exec(String(u || ''));
  if (!m) return u;
  // Rounded to the hour so the browser can reuse a cached copy.
  const exp = (Math.floor(Date.now() / 3600000) * 3600) + PHOTO_TTL_SECONDS;
  return `${u}?exp=${exp}&sig=${photoSignature(m[1], exp)}`;
}
// A blurred copy of a profile photo, for members: /api/images/12/blur?exp=..&sig=..
function signBlurUrl(u) {
  const m = /^\/api\/images\/(\d+)$/.exec(String(u || ''));
  if (!m) return null;
  const exp = (Math.floor(Date.now() / 3600000) * 3600) + PHOTO_TTL_SECONDS;
  return `${u}/blur?exp=${exp}&sig=${photoSignature(m[1], exp, 'blur')}`;
}
function validPhotoSignature(id, exp, sig, kind = 'photo') {
  const e = Number(exp);
  if (!e || e < Date.now() / 1000 || typeof sig !== 'string') return false;
  const want = photoSignature(id, e, kind);
  return sig.length === want.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want));
}
// Puts signed addresses on a profile's photos (for viewers who may see them).
function withSignedPhotos(p) {
  if (!p) return p;
  const out = { ...p };
  if (out.photo_url) out.photo_url = signPhotoUrl(out.photo_url);
  if (out.photo_urls) out.photo_urls = JSON.stringify(photoList(p).map(signPhotoUrl));
  return out;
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
    const idOf = (u) => (String(u).match(/\/api\/images\/\d+(?=$|\?)/) || [])[0];
    const savedById = new Map(saved.map((u) => [idOf(u) || u, u]));
    keep = (Array.isArray(asked) ? asked : []).map((u) => savedById.get(idOf(u) || u)).filter(Boolean);
  }
  const all = [...new Set([...keep, ...newUrls])].slice(0, 3);
  return { photo_url: all[0] || null, photo_urls: JSON.stringify(all) };
}

// What a member may see of another person's profile: the person's own name and
// details, but never the phone, address, village name, father's or mother's name.
// Photos reach members only as blurred copies (clear photos are only for the Admin and matchmakers).
function forMember(p) {
  const { phone, address, village, father_name, mother_name, photo_url, photo_urls, matchmaker_id, member_id, ...safe } = p;
  // Members only learn that the person lives in a village, not its name.
  if (village) safe.from_village = true;
  const blurred = photoList(p).map(signBlurUrl).filter(Boolean);
  if (blurred.length) {
    safe.photo_url = blurred[0];
    safe.photo_urls = JSON.stringify(blurred);
    safe.photos_blurred = true;
  }
  return safe;
}

// What the Admin / a Matchmaker may see: a Matchmaker sees the phone number, the
// village's name and the parents' names only on profiles they entered themselves
// (on others they only learn that the person lives in a village). Photos are shown to all matchmakers.
function forStaff(p, viewer) {
  if (viewer.role === 'admin') return withSignedPhotos(p);
  const out = withSignedPhotos(p);
  if (p.matchmaker_id !== viewer.id || p.member_id) {
    out.phone = null;
    out.address = null;
    if (out.village) out.from_village = true;
    out.village = null;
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

module.exports = { PROFILE_FIELDS, pickProfile, forMember, forStaff, deleteProfileAndRequests, photoList, photoUpdates, withSignedPhotos, validPhotoSignature };
