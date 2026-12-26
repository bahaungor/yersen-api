// Which additives (and palm oil) an ingredient list mentions. Used by the scraper (to store them)
// and the API (to highlight them). Data: additives.json → { "E621": [name, ...spellings searched] }.
// Names come from the official TGK Gıda Katkı Maddeleri Yönetmeliği (faolex.fao.org/docs/pdf/tur110272.pdf).
//
// Precision over recall: a wrong "contains" is a false statement about a product (TTK m.55), a miss isn't.
// So a name that also means a vitamin or a normal ingredient (riboflavin, askorbik asit, altın, hidrojen...)
// has no spellings in the file: it counts only when the label writes its E-code.
// After editing additives.json: npm run additives:refresh (re-checks every stored product).
const ADDITIVES = require('./additives.json');

const PALM = 'palm-oil'; // not an additive, but people avoid it the same way

// Lowercase + drop accents ONE character at a time, remembering where each came from, so a match can be
// highlighted in the original text. "Monosodyum Glutamat (E-621)" → "monosodyum glutamat (e 621)"
const fold = (text) => {
  let out = '';
  const at = [];
  for (let i = 0; i < text.length; i++) {
    let c = text[i].toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i');
    if (/[’'`´]/.test(c)) continue; // 5'-ribonükleotid = 5-ribonükleotid
    if (/[\s\-–—_/]/.test(c)) { // hyphens and line breaks = one space
      if (out.endsWith(' ')) continue;
      c = ' ';
    }
    for (const ch of c) { out += ch; at.push(i); }
  }
  return { out, at };
};

// spelling → code. Longest first: at the same spot "indigo karmin" (E132) wins over "karmin" (E120)
const SPELLINGS = new Map([
  ...Object.entries(ADDITIVES).flatMap(([code, [, ...names]]) => names.map((n) => [fold(n).out, code])),
  ...['palm', 'palm yagi', 'palmiye', 'palm stearin', 'palm olein', 'palm cekirdegi yagi', 'hurma yagi'].map((n) => [n, PALM]),
]);
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Short spellings (msg, bha, palm) must be whole words; longer ones may carry a Turkish suffix (lesitin-i,
// digliserit-leri). The captured group is the spelling itself, so the suffix never breaks the lookup
const alts = (keep) => [...SPELLINGS.keys()].filter(keep).sort((a, b) => b.length - a.length).map(escape).join('|');
const NAMES = new RegExp(`(?<![a-z0-9])(?:(${alts((n) => n.length >= 5)})[a-z]*|(${alts((n) => n.length < 5)}))(?![a-z0-9])`, 'g');
// "E 621", "E-160a", "e322"; a letter right after the number only if it isn't the start of a word ("E 330 asitlik")
const CODES = /(?<![a-z0-9])e ?(\d{3,4})(?: ?([a-g])(?![a-z]))?(?![0-9])/g;

// → { found: ['E621', 'palm-oil'], spans: [{ code, start, end }] } (start/end = positions in the original text)
const detect = (text) => {
  const { out, at } = fold(text ?? '');
  const spans = [];
  const span = (code, m) => spans.push({ code, start: at[m.index], end: at[m.index + m[0].length - 1] + 1 });
  for (const m of out.matchAll(NAMES)) span(SPELLINGS.get(m[1] ?? m[2]), m);
  for (const m of out.matchAll(CODES)) {
    const n = Number(m[1]);
    if (n < 100 || n > 1599) continue; // E-numbers live in 100–1599
    // E160a stays E160a; an old letter we don't list (E450a) falls back to the number (E450)
    const code = [`E${n}${m[2] ?? ''}`, `E${n}`].find((c) => ADDITIVES[c]) ?? `E${n}${m[2] ?? ''}`;
    span(code, m);
  }
  spans.sort((a, b) => a.start - b.start);
  return { found: [...new Set(spans.map((s) => s.code))], spans };
};

const inRange = (lo, hi) => Object.keys(ADDITIVES).filter((c) => parseInt(c.slice(1), 10) >= lo && parseInt(c.slice(1), 10) <= hi);

// One-tap groups on the "what do you avoid" screen. Codes per group follow the regulation's own lists
// (EK-4 sweeteners, EK-5 colours) or the E-number blocks, never our opinion of what is "bad"
const GROUPS = [
  { id: 'lezzet', label: 'Lezzet arttırıcılar', hint: 'E620–E650, örneğin monosodyum glutamat (E621)', codes: inRange(620, 650) },
  { id: 'tatlandirici', label: 'Tatlandırıcılar', hint: 'Örneğin aspartam (E951), sukraloz (E955)', codes: ['E420', 'E421', ...inRange(950, 969)] },
  { id: 'renklendirici', label: 'Renklendiriciler', hint: 'E100–E180', codes: inRange(100, 180) },
  { id: 'koruyucu', label: 'Koruyucular', hint: 'Örneğin sodyum benzoat (E211), nitritler (E250)',
    codes: [...inRange(200, 228), 'E234', 'E235', 'E239', 'E242', ...inRange(249, 252), ...inRange(280, 285), 'E1105'] },
  { id: 'emulgator', label: 'Emülgatörler ve kıvam arttırıcılar', hint: 'E400–E499', codes: inRange(400, 499).filter((c) => c !== 'E420' && c !== 'E421') },
  { id: 'palm', label: 'Palm yağı', hint: 'Bir içerik, katkı maddesi değil', codes: [PALM] },
];

// code → display name, for the API and the frontend
const NAMES_BY_CODE = { ...Object.fromEntries(Object.entries(ADDITIVES).map(([c, [name]]) => [c, name])), [PALM]: 'Palm yağı' };

// what users may put in their avoid list: known codes + palm oil
const isAvoidable = (code) => code in NAMES_BY_CODE;

// What gets stored per product: the found codes, or null when there is no ingredient list to read
const detectedIn = (ingredients) => (ingredients ? detect(ingredients).found : null);

module.exports = { detect, detectedIn, GROUPS, NAMES: NAMES_BY_CODE, PALM, isAvoidable };
