// Run: npm test. Real label wordings → what we may say a product "contains"
const test = require('node:test');
const assert = require('node:assert');
const { detect, GROUPS, NAMES, isAvoidable } = require('./additives');
const found = (t) => detect(t).found;

test('E-codes in every way labels write them', () => {
  assert.deepEqual(found('lezzet arttırıcı (E621), E 631, E-627, e322'), ['E621', 'E631', 'E627', 'E322']);
  assert.deepEqual(found('renklendirici (E 160a), E150 d'), ['E160a', 'E150d']);
  assert.deepEqual(found('asitlik düzenleyici E 330 asitlik'), ['E330']); // "a" of "asitlik" is not E330a
  assert.deepEqual(found('E450a'), ['E450']); // old letter → current number
  assert.deepEqual(found('E 2000, E 99, 1E621x'), []); // not E-numbers
});

test('Turkish names, any case or accent, with suffixes', () => {
  assert.deepEqual(found('Patates, ayçiçek yağı, lezzet arttırıcılar (monosodyum glutamat, disodyum inosinat)'), ['E621', 'E631']);
  assert.deepEqual(found('MONOSODYUM GLUTAMAT'), ['E621']);
  assert.deepEqual(found('emülgatör (soya lesitini), ayçiçek lesitinleri'), ['E322']);
  assert.deepEqual(found('yağ asitlerinin mono- ve digliseritleri'), ['E471']);
  assert.deepEqual(found('Kükürt dioksit, sodyum metabisulfit'), ['E220', 'E223']); // ü written as u
  assert.deepEqual(found('kıvam arttırıcı (ksantan gam, guar sakızı)'), ['E415', 'E412']);
});

test('longest name wins: no double counting inside a longer name', () => {
  assert.deepEqual(found('renklendirici (indigo karmin)'), ['E132']); // not also E120 "karmin"
  assert.deepEqual(found('yağ asitlerinin mono ve digliseritlerinin sitrik asit esterleri'), ['E472c']); // not also E471
  assert.deepEqual(found('sodyum potasyum tartarat'), ['E337']);
  assert.deepEqual(found('sodyum alüminyum silikat'), ['E554']); // not also E559
});

test('palm oil, and the words that only look like it', () => {
  assert.deepEqual(found('bitkisel yağlar (palm, ayçiçek)'), ['palm-oil']);
  assert.deepEqual(found('Palm yağı, palm çekirdeği yağı, hurma yağı'), ['palm-oil']);
  assert.deepEqual(found('antioksidan (askorbil palmitat)'), ['E304']); // palmitat is not palm oil
});

test('never a false "contains" from everyday words', () => {
  // vitamins and normal ingredients that share a name with an additive: E-code only
  assert.deepEqual(found('Vitaminler (C vitamini (askorbik asit), riboflavin), kalsiyum karbonat'), []);
  assert.deepEqual(found('altın sarısı kızartılmış, hidrojenize bitkisel yağ, oksijen geçirmez ambalaj'), []);
  assert.deepEqual(found('biberiye, karamel, şeker, nişasta, keçiboynuzu tozu, doymuş yağ asitleri'), []);
  assert.deepEqual(found('Üretim yeri: İstanbul. Talkın Sakızı'), []); // "talk" must be the whole word
  assert.deepEqual(found(''), []);
  assert.deepEqual(found(null), []);
});

test('spans point at the original text, accents and all', () => {
  const text = 'Tuz, Monosodyum Glutamat (E-621).';
  const { spans } = detect(text);
  assert.deepEqual(spans.map((s) => text.slice(s.start, s.end)), ['Monosodyum Glutamat', 'E-621']);
});

test('groups only hold known codes, and the dictionary has no clashing spellings', () => {
  for (const g of GROUPS) for (const c of g.codes) assert.ok(isAvoidable(c), `${g.id}: ${c}`);
  assert.ok(GROUPS.find((g) => g.id === 'lezzet').codes.includes('E621'));
  assert.ok(GROUPS.find((g) => g.id === 'tatlandirici').codes.includes('E951'));
  assert.equal(NAMES.E621, 'Monosodyum glutamat');
  const seen = new Map();
  for (const [code, [, ...names]] of Object.entries(require('./additives.json')))
    for (const n of names) {
      const k = n.toLocaleLowerCase('tr');
      assert.ok(!seen.has(k) || seen.get(k) === code, `"${n}" is listed for ${seen.get(k)} and ${code}`);
      seen.set(k, code);
    }
});
