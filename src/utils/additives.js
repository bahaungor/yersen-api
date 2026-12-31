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
const STARCH = 'modified-starch'; // labels may write just "modifiye nişasta" (allowed): one of E1404–E1452, which one unknown

// Lowercase + drop accents ONE character at a time, remembering where each came from, so a match can be
// highlighted in the original text. "Monosodyum Glutamat (E-621)" → "monosodyum glutamat (e 621)"
const fold = (text) => {
  let out = '';
  const at = [];
  for (let i = 0; i < text.length; i++) {
    let c = text[i]
      .toLocaleLowerCase('tr')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/ı/g, 'i');
    if (/[’'`´]/.test(c)) continue; // 5'-ribonükleotid = 5-ribonükleotid
    if (/[\s\-–—_/]/.test(c)) {
      // hyphens and line breaks = one space
      if (out.endsWith(' ')) continue;
      c = ' ';
    }
    for (const ch of c) {
      out += ch;
      at.push(i);
    }
  }
  return { out, at };
};

// spelling (without spaces) → code. Longest first: at the same spot "indigo karmin" (E132) wins over "karmin" (E120)
const squeeze = (s) => s.replace(/ /g, '');
const SPELLINGS = new Map(
  Object.entries(ADDITIVES).flatMap(([code, [, ...names]]) =>
    names.map((n) => [squeeze(fold(n).out), code]),
  ),
);
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Labels drop or add spaces ("sitrikasit", "keçi boynuzu"): a space may stand between any two letters.
// Short spellings (msg, bha) must be whole words; longer ones may carry a Turkish suffix (lesitin-i,
// digliserit-leri). The captured group is the spelling itself, so the suffix never breaks the lookup
const alts = (keep) =>
  [...SPELLINGS.keys()]
    .filter(keep)
    .sort((a, b) => b.length - a.length)
    .map((n) => [...n].map(escape).join(' ?'))
    .join('|');
const NAMES = new RegExp(
  `(?<![a-z0-9])(?:(${alts((n) => n.length >= 5)})[a-z]*|(${alts((n) => n.length < 5).replaceAll(' ?', '')}))(?![a-z0-9])`,
  'g',
);
// Every word starting with "palm" (not "palmitat", an additive). "Hurma yağı" is its other name, banned on labels
// since May 2025 but still on old ones; "yağ (hurma, kanola)" too. The fruit ("hurma püresi") never counts
const PALM_RE =
  /(?<![a-z0-9])(?:(?:palm(?!it)[a-z]*(?: (?:cekirde[a-z]*|kernel|olein|stearin))?|hurma cekirde[a-z]*)(?: yag[a-z]*)?|hurma yag[a-z]*|(?<=yag[a-z]* ?[([][^()[\]]*)hurma(?= ?(?:[,)\]%]| ve )))/g;
// "modifiye" and "nişasta" side by side, at most two words between: "modifiye edilmiş mısır nişastası", "nişasta
// (modifiye)". Not when its own number comes right after, "modifiye nişasta (E1442)": that number is found by
// itself, and one additive must count once
const STARCH_RE =
  /(?<![a-z0-9])(?:modifiye ?(?:[a-z]+ ){0,2}nisasta[a-z]*|nisasta[a-z]* ?\(? ?(?:[a-z]+ )?modifiye(?! ?[a-z]* ?nisasta))(?![a-z]| ?[(:]? ?e ?14\d\d)/g;
// "E 621", "E-160a", "E161 (b)", "e322"; a letter right after the number only if it isn't the start of a word ("E 330 asitlik")
const CODES = /(?<![a-z0-9])e ?(\d{3,4})(?: ?(?:\(([a-g])\)|([a-g]))(?![a-z]))?(?![0-9])/g;
// Said, but as NOT in it: "Palm yağı içermez", "MSG ilave edilmemiştir", "aspartamsız". The verb decides: -me/-ma =
// no, but "içermektedir", "kullanılmaktadır" = yes. "İçerebilir", "eser miktarda", "karışmış olabilir" count as yes.
// Such a word later in the same sentence counts only when no bracket stands between: after "emülgatör (…)" the list
// goes on, and "… domuz yağı içermez" at its end is about something else
const NOT =
  /\b(?:(?:icer|bulun|kullanil|eklen|katil|karis|ilave edil)(?:m[ea](?![ks])|m[iu]yor)|yok(?:tur)?\b|(?<!\baz )degil)/;
const FREE = /^[a-z ]*s[iu]z(?:d[iu]r)?$/; // one word (or "palm yağsız") ending in -sız/-siz/-suz/-süz
const notIngredient = (out, end) => {
  const rest = out.slice(end).split(/[.;]/)[0];
  const at = rest.search(NOT);
  return at >= 0 && !/[()[\]]/.test(rest.slice(0, at));
};

// → { found: ['E621', 'palm-oil'], spans: [{ code, start, end }] } (start/end = positions in the original text)
const detect = (text) => {
  const { out, at } = fold(text ?? '');
  const spans = [];
  const span = (code, m) => {
    const end = m.index + m[0].length;
    const word = m[0] + out.slice(end).match(/^[a-z]*/)[0];
    if (!FREE.test(word) && !notIngredient(out, end))
      spans.push({ code, start: at[m.index], end: at[end - 1] + 1 });
  };
  for (const m of out.matchAll(NAMES)) {
    const code = SPELLINGS.get(squeeze(m[1] ?? m[2]));
    // "mono ve digliseritlerin(in) … asit esterleri" = "OF mono and diglycerides": part of an E472 name, not E471
    if (code !== 'E471' || !m[0].endsWith('in')) span(code, m);
  }
  for (const m of out.matchAll(CODES)) {
    const n = Number(m[1]);
    const letter = m[2] ?? m[3] ?? '';
    if (n < 100 || n > 1599) continue; // E-numbers live in 100–1599
    // E160a stays E160a; an old letter we don't list (E450a) falls back to the number (E450)
    const code = [`E${n}${letter}`, `E${n}`].find((c) => ADDITIVES[c]) ?? `E${n}${letter}`;
    span(code, m);
  }
  for (const m of out.matchAll(PALM_RE)) span(PALM, m);
  for (const m of out.matchAll(STARCH_RE)) span(STARCH, m);
  // Only the class written ("renklendirici (paprika ekstraktı)", "tatlandırıcılar"): the label says it holds one,
  // so it never shows as "none of your list". The class counts when nothing of its group was found by name
  for (const g of GROUPS) {
    const says = CLASS_WORDS[g.id]?.[0];
    if (!says || spans.some((s) => g.codes.includes(s.code))) continue;
    for (const m of out.matchAll(says)) span(g.id, m);
  }
  spans.sort((a, b) => a.start - b.start);
  return { found: [...new Set(spans.map((s) => s.code))], spans };
};

const inRange = (lo, hi) =>
  Object.keys(ADDITIVES).filter(
    (c) => parseInt(c.slice(1), 10) >= lo && parseInt(c.slice(1), 10) <= hi,
  );

// The groups people can avoid (their texts: groups.json). Codes per group follow the regulation's own lists
// (EK-4 sweeteners, EK-5 colours), the E-number blocks and what labels call them (lecithin: "Emülgatör (soya lesitini)"),
// never our opinion of what is "bad"
const GROUPS = [
  { id: 'lezzet', codes: inRange(620, 650) },
  { id: 'tatlandirici', codes: ['E420', 'E421', ...inRange(950, 969)] },
  { id: 'renklendirici', codes: inRange(100, 180) },
  {
    id: 'koruyucu',
    codes: [
      ...inRange(200, 228),
      'E234',
      'E235',
      'E239',
      'E242',
      ...inRange(249, 252),
      ...inRange(280, 285),
      'E1105',
    ],
  },
  {
    id: 'emulgator',
    codes: [
      'E322',
      ...inRange(400, 499).filter((c) => c !== 'E420' && c !== 'E421'),
      ...inRange(1404, 1452),
      STARCH,
    ],
  },
  { id: 'palm', codes: [PALM] },
];
// The class word a label writes (folded) → the group's id is found as a code. The name also follows each additive's. Per product, so
// "koruyucu (sodyum diasetat)" counts as a preservative and "asitlik düzenleyici (sodyum asetatlar)" doesn't
const CLASS_WORDS = {
  lezzet: [/\b(?:aroma|lezzet|cesni) ar+tirici/g, 'Lezzet artırıcı'],
  tatlandirici: [/\btatlandirici/g, 'Tatlandırıcı'],
  renklendirici: [/\brenklendirici/g, 'Renklendirici'],
  koruyucu: [/\bkoruyucu(?! (?:atmosfer|gaz))/g, 'Koruyucu'], // "koruyucu atmosferde paketlenmiştir" = packaging
  emulgator: [
    /\b(?:emu?lgato?r|kivam ar+tirici|stabiliz|jelles?tirici)/g,
    'Emülgatör veya kıvam artırıcı',
  ],
};
for (const g of GROUPS) if (CLASS_WORDS[g.id]) g.codes.push(g.id);

// The browser only knows the groups: ids it sends → the codes in them (unknown ids are ignored)
const isGroup = (id) => GROUPS.some((g) => g.id === id);
const codesOf = (ids) => GROUPS.filter((g) => ids.includes(g.id)).flatMap((g) => g.codes);

// code → what people read: "Monosodyum glutamat (Lezzet artırıcı)", "Palm yağı", "Renklendirici" (only the class known)
const labelOf = (code) => {
  if (code === PALM) return 'Palm yağı';
  if (CLASS_WORDS[code]) return CLASS_WORDS[code][1];
  const name = code === STARCH ? 'Modifiye nişasta' : ADDITIVES[code][0];
  return `${name} (${CLASS_WORDS[GROUPS.find((g) => g.codes.includes(code)).id][1]})`;
};

// What gets stored per product: the found codes, or null when there is no ingredient list to read
const detectedIn = (ingredients) => (ingredients ? detect(ingredients).found : null);

module.exports = { detect, detectedIn, GROUPS, PALM, isGroup, codesOf, labelOf };
