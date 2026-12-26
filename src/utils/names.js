// Product names, tidied before saving (the shop's page itself stays in storage: scraper/raw/...):
// 1) units "830 GR" → "830 g"   2) known short forms "Fındk." → "Fındık"   3) ALL-CAPS words → "Salça"
// 4) English words typed with Turkish ı ("Lıme") → "Lime"   5) no size in the name → the label's "Net Miktar"
// Never guesses: an unknown short form stays (the job alerts), a caps word we can't spell for sure stays caps.
const { readFileSync } = require('node:fs');
const path = require('node:path');

// Words with an "i" from npm wordlist-english (english + american, tiers 10–40, 3+ letters), minus the ones
// that are also Turkish words written with ı (npm dictionary-tr: sir, kin, basin...)
const ENGLISH = new Set(readFileSync(path.join(__dirname, 'english.txt'), 'utf8').split('\n'));
const SHORT = { fındk: 'Fındık' }; // shop's short form (lowercase, no dot) → full word. Add when the job alerts
const KEEP = new Set(['dr']); // real abbreviations ("Dr. Oetker"): no alert

const lower = (s) => s.toLocaleLowerCase('tr');
const UNIT = { kg: 'kg', gram: 'g', gr: 'g', g: 'g', litre: 'L', lt: 'L', l: 'L', cl: 'cl', ml: 'ml' };
const SIZE = /(\d+(?:[.,]\d+)?)\s*(kg|gram|gr|g|litre|lt|l|cl|ml)\.?(?![\p{L}\p{N}])/giu;
const SHORT_FORM = /(?<![\p{L}\p{N}])(\p{L}+)\.(?=\s|$)/gu;
const TR_ONLY = /[çğöşüÇĞÖŞÜ]/;
const ACRONYM = /^[^AEIİOÖUÜ]+$|[^AEIİOÖUÜ]{2}/u; // short caps word with no vowel or two consonants together: UHT, XL, BBQ
const isEnglish = (w) => !TR_ONLY.test(w) && ENGLISH.has(w.toLowerCase().replace(/ı/g, 'i'));
const units = (s) => s.replace(SIZE, (m, n, u) => `${n} ${UNIT[u.toLowerCase()]}`);

const cleanName = (name, brand, info = {}) => {
  let s = units(name).replace(SHORT_FORM, (m, w) => SHORT[lower(w)] ?? m);
  // In real Turkish capitals I is ı and İ is i. Shops that type plain capitals use I for both ("KLASIK"),
  // so a caps I is read as ı only when the name writes İ elsewhere, or the word has a Turkish-only letter
  const trCaps = /(?<!\p{L})\p{Lu}*İ\p{Lu}*(?!\p{L})/u.test(s);
  const brandWords = new Set((brand ?? '').toUpperCase().split(/[^\p{L}]+/u));
  s = s.replace(/(['’]?)(\p{L}+)/gu, (m, apos, w) => {
    if (/\p{Ll}/u.test(w)) return w.includes('ı') && isEnglish(w) ? apos + w.replace(/ı/g, 'i') : m; // "Lıme"
    if (!/\p{Lu}/u.test(w) || (!apos && w.length < 4 && ACRONYM.test(w))) return m;
    let out = !w.includes('I') || trCaps || TR_ONLY.test(w) ? lower(w) : null;
    if (out?.includes('ı') && isEnglish(out)) out = out.replace(/ı/g, 'i'); // "LIME" in a Turkish-caps name
    else if (!out && (brandWords.has(w) || isEnglish(w))) out = w.toLowerCase(); // "DORITOS", "ORIGINAL"
    if (!out) return m; // can't tell ı from i
    return apos + (apos || out === 've' || out === 'ile' ? out : out[0].toLocaleUpperCase('tr') + out.slice(1));
  });
  const label = !s.match(SIZE) && Object.entries(info).find(([k, v]) => /net|miktar|ağırlık|hacim/.test(lower(k)) && v.match(SIZE));
  return label ? `${s} ${units(label[1].match(SIZE)[0])}` : s;
};

// Short forms left in a cleaned name (not in SHORT): the scrape job reports them so they get added
const unknownShortForms = (name) => [...name.matchAll(SHORT_FORM)].map((m) => `${m[1]}.`).filter((w) => !KEEP.has(lower(w.slice(0, -1))));

module.exports = { cleanName, unknownShortForms };
