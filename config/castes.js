// Castes (zaat), in two groups, as given by the site owner. To add a caste, add it here
// AND in the website's options.js (same English name), with its other spellings below.
const CASTES = {
  zamindar: ['Mair Minhas', 'Gondal', 'Awan', 'Rajput', 'Janjua', 'Jatt', 'Bhatti', 'Ghuman', 'Khokhar'],
  dastkar: ['Mistri', 'Teli', 'Kumhar', 'Mochi', 'Nai', 'Mirasi', 'Musalli', 'Pauli', 'Darzi', 'Maliyar'],
};

// Other ways people write the same caste (English and Urdu), so typed-in castes are recognised.
const SPELLINGS = {
  'Mair Minhas': ['mair minhas', 'mair manhas', 'minhas', 'manhas', 'مائر منہاس', 'میر منہاس', 'منہاس'],
  Gondal: ['gondal', 'گوندل', 'گوندل'],
  Awan: ['awan', 'awaan', 'اعوان', 'اعوان'],
  Rajput: ['rajput', 'raajput', 'راجپوت'],
  Janjua: ['janjua', 'janjoa', 'janjooa', 'جنجوعہ', 'جنجوعه'],
  Jatt: ['jatt', 'jat', 'jutt', 'jut', 'جٹ', 'جاٹ'],
  Bhatti: ['bhatti', 'bhati', 'بھٹی'],
  Ghuman: ['ghuman', 'ghumman', 'گھمن'],
  Khokhar: ['khokhar', 'khokar', 'کھوکھر'],
  // Mistri, Tarkhan and Lohar are one group, shown as "Mistri".
  Mistri: ['mistri', 'mistry', 'tarkhan', 'tarkhaan', 'lohar', 'luhar', 'mistri / tarkhan', 'مستری', 'ترکھان', 'لوہار'],
  Teli: ['teli', 'lakha', 'لکھا', 'تیلی'], // Teli and Lakha are two names for the same caste
  Kumhar: ['kumhar', 'kumhaar', 'کمہار', 'کمہار'],
  Mochi: ['mochi', 'موچی'],
  Nai: ['nai', 'naai', 'hajam', 'نائی', 'حجام'],
  Mirasi: ['mirasi', 'marasi', 'مراثی', 'میراثی'],
  Musalli: ['musalli', 'musali', 'مصلی', 'مسلی'],
  Pauli: ['pauli', 'pawli', 'paoli', 'pouli', 'پاولی', 'پولی'],
  Darzi: ['darzi', 'darji', 'darzee', 'tailor', 'درزی', 'درزي'],
  Maliyar: ['maliyar', 'malyar', 'maliar', 'malyaar', 'ملیار', 'مالیار'],
};

const LOOKUP = new Map();
for (const [name, list] of Object.entries(SPELLINGS)) list.forEach((s) => LOOKUP.set(s, name));

// "awan " -> "Awan"; unknown castes come back as null.
function knownCaste(text) {
  const key = String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return LOOKUP.get(key) || null;
}

function groupOf(caste) {
  if (CASTES.zamindar.includes(caste)) return 'zamindar';
  if (CASTES.dastkar.includes(caste)) return 'dastkar';
  return null;
}

module.exports = { CASTES, knownCaste, groupOf };
