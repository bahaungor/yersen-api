// Run: npm test. Real label wordings → what we may say a product "contains"
const test = require('node:test');
const assert = require('node:assert');
const { detect, GROUPS, codesOf, labelOf } = require('./additives');
const found = (t) => detect(t).found;

test('E-codes in every way labels write them', () => {
  assert.deepEqual(found('lezzet arttırıcı (E621), E 631, E-627, e322'), [
    'E621',
    'E631',
    'E627',
    'E322',
  ]);
  assert.deepEqual(found('renklendirici (E 160a), E150 d'), ['E160a', 'E150d']);
  assert.deepEqual(found('asitlik düzenleyici E 330 asitlik'), ['E330']); // "a" of "asitlik" is not E330a
  assert.deepEqual(found('E450a'), ['E450']); // old letter → current number
  assert.deepEqual(found('Renklendiriciler (E163, E161 (b))'), ['E163', 'E161b']);
  assert.deepEqual(found('E 2000, E 99, 1E621x'), []); // not E-numbers
});

test('Turkish names, any case or accent, with suffixes', () => {
  assert.deepEqual(
    found('Patates, ayçiçek yağı, lezzet arttırıcılar (monosodyum glutamat, disodyum inosinat)'),
    ['E621', 'E631'],
  );
  assert.deepEqual(found('MONOSODYUM GLUTAMAT'), ['E621']);
  assert.deepEqual(found('emülgatör (soya lesitini), ayçiçek lesitinleri'), ['E322']);
  assert.deepEqual(found('yağ asitlerinin mono- ve digliseritleri'), ['E471']);
  assert.deepEqual(found('Kükürt dioksit, sodyum metabisulfit'), ['E220', 'E223']); // ü written as u
  assert.deepEqual(found('kıvam arttırıcı (ksantan gam, guar sakızı)'), ['E415', 'E412']);
  // the regulation's sub-names, and how labels really write them
  assert.deepEqual(found('trisodyum sitrat, trikalsiyum fosfat, sodyum asit pirofosfat'), [
    'E331',
    'E341',
    'E450',
  ]);
  assert.deepEqual(
    found('emülgatörler (amonyum fosfatitler, poligliserol polirisinolat, soyalesitini)'),
    ['E442', 'E476', 'E322'],
  );
  assert.deepEqual(found('modifiye mısır nişastası'), ['modified-starch']); // the label may name no E-code
  assert.deepEqual(found('Modifiye bezelye nişastası, modifiye edilmiş nişasta, modifiyenişasta'), [
    'modified-starch',
  ]);
  assert.deepEqual(found('modifiye edilmiş mısır nişastası'), ['modified-starch']);
  assert.deepEqual(found('mısır nişastası (modifiye)'), ['modified-starch']);
  assert.deepEqual(found('enzim modifiye peynir, mısır nişastası'), []);
  // spaces dropped or added
  assert.deepEqual(found('keçi boynuzu gamı, Sitrikasit, sodyumhidrojen karbonat'), [
    'E410',
    'E330',
    'E500',
  ]);
  assert.deepEqual(found('modifiye mısır nişastası (E1442), tuz'), ['E1442']); // one additive, not two
  assert.deepEqual(found('modifiye nişasta, renklendirici (E141)'), ['modified-starch', 'E141']); // a colour, not a starch
});

test('longest name wins: no double counting inside a longer name', () => {
  assert.deepEqual(found('renklendirici (indigo karmin)'), ['E132']); // not also E120 "karmin"
  assert.deepEqual(found('yağ asitlerinin mono ve digliseritlerinin sitrik asit esterleri'), [
    'E472c',
  ]); // not also E471
  assert.deepEqual(found('sodyum potasyum tartarat'), ['E337']);
  assert.deepEqual(found('sodyum alüminyum silikat'), ['E554']); // not also E559
  assert.deepEqual(found('kıvam arttırıcılar (guar gam, selüloz gam)'), ['E412', 'E466']); // not E460 "selüloz"
  // E472 written many ways: never E471 + tartaric/lactic acid instead
  assert.deepEqual(found('mono- ve digliseritlerin diasetil tartarik asit esterleri'), ['E472e']);
  assert.deepEqual(found('yağ asitlerinin mono ve digliseritleri ve laktik asit esterleri'), [
    'E471',
    'E472b',
  ]);
});

test('palm oil, and the words that only look like it', () => {
  assert.deepEqual(found('bitkisel yağlar (palm, ayçiçek)'), ['palm-oil']);
  assert.deepEqual(found('Palm yağı, palm çekirdeği yağı, hurma yağı'), ['palm-oil']);
  assert.deepEqual(found('Bitkisel Yağ(Hurma, Kanola, Ayçiçek)'), ['palm-oil']);
  assert.deepEqual(found('bitkisel katı yağ (palmyağı)'), ['palm-oil']);
  assert.deepEqual(found('hurma püresi, hurma, ayçiçek yağı, hurma özü'), []); // the fruit
  assert.deepEqual(found('antioksidan (askorbil palmitat)'), ['E304']); // palmitat is not palm oil
});

test('never a false "contains" from everyday words', () => {
  // vitamins and normal ingredients that share a name with an additive: E-code only
  assert.deepEqual(
    found('Vitaminler (C vitamini (askorbik asit), riboflavin), kalsiyum karbonat'),
    [],
  );
  assert.deepEqual(
    found('altın sarısı kızartılmış, hidrojenize bitkisel yağ, oksijen geçirmez ambalaj'),
    [],
  );
  assert.deepEqual(
    found('biberiye, karamel, şeker, nişasta, keçiboynuzu tozu, doymuş yağ asitleri'),
    [],
  );
  assert.deepEqual(found('Üretim yeri: İstanbul. Talkın Sakızı'), []); // "talk" must be the whole word
  assert.deepEqual(found(''), []);
  assert.deepEqual(found(null), []);
});

test('said, but not as an ingredient', () => {
  for (const no of [
    'yoktur',
    'içermez',
    'içermiyor',
    'içermemektedir',
    'kullanılmamıştır',
    'kullanılmamaktadır',
    'bulunmaz',
    'karışmamıştır',
  ])
    assert.deepEqual(found(`Şeker. Palm yağı ${no}.`), [], no);
  for (const yes of [
    '',
    'vardır',
    'içerir',
    'içermektedir',
    'kullanılmıştır',
    'kullanılmaktadır',
    'kullanılmış olabilir',
    'içerebilir',
    'içeriyor olabilir',
    'karışmıştır',
    'karışmış olabilir',
  ])
    assert.deepEqual(found(`Şeker. Palm yağı ${yes}.`), ['palm-oil'], yes);
  assert.deepEqual(found('Palm yağ. Eser miktarda palm yağı'), ['palm-oil']);
  assert.deepEqual(found('Palm yağsız, aspartamsız, koruyucusuzdur, MSG’siz'), []);
  assert.deepEqual(found('palm, yağsız süt tozu'), ['palm-oil']);
  assert.deepEqual(found('Koruyucu, renklendirici ve MSG içermez.'), []);
  assert.deepEqual(found('Renklendirici (E150d). İz miktarda fındık, soya lesitini içerebilir.'), [
    'E150d',
    'E322',
  ]); // may contain = counts
  // a word like that later in the same sentence, after a bracket, is about something else
  assert.deepEqual(found('emülgatör (ayçiçek lesitini) Ürünlerimizde domuz yağı yoktur'), ['E322']);
  assert.deepEqual(found('Koruyucu atmosferde paketlenmiştir.'), []);
});

test('only the class on the label: we show the class', () => {
  assert.deepEqual(found('renklendirici (paprika ekstraktı), tatlandırıcılar, aroma artırıcı'), [
    'renklendirici',
    'tatlandirici',
    'lezzet',
  ]);
  assert.deepEqual(found('emülgatör (soya lesitini), renklendirici (kurkumin)'), ['E322', 'E100']); // named: no class too
});

test('spans point at the original text, accents and all', () => {
  const text = 'Tuz, Monosodyum Glutamat (E-621).';
  const { spans } = detect(text);
  assert.deepEqual(
    spans.map((s) => text.slice(s.start, s.end)),
    ['Monosodyum Glutamat', 'E-621'],
  );
});

test('groups only hold known codes, and the dictionary has no clashing spellings', () => {
  for (const g of GROUPS) for (const c of g.codes) assert.ok(labelOf(c), `${g.id}: ${c}`);
  assert.deepEqual(
    require('./groups.json')
      .map((g) => g.id)
      .sort(),
    GROUPS.map((g) => g.id).sort(),
  ); // every group has its texts
  assert.ok(GROUPS.find((g) => g.id === 'lezzet').codes.includes('E621'));
  assert.ok(GROUPS.find((g) => g.id === 'tatlandirici').codes.includes('E951'));
  assert.equal(labelOf('E621'), 'Monosodyum glutamat (Lezzet artırıcı)');
  assert.equal(labelOf('modified-starch'), 'Modifiye nişasta (Emülgatör veya kıvam artırıcı)');
  assert.equal(labelOf('renklendirici'), 'Renklendirici');
  assert.equal(labelOf('palm-oil'), 'Palm yağı');
  assert.deepEqual(codesOf(['palm', 'E621', 'toString']), ['palm-oil']); // group ids only
  const seen = new Map();
  for (const [code, [, ...names]] of Object.entries(require('./additives.json')))
    for (const n of names) {
      const k = n.toLocaleLowerCase('tr');
      assert.ok(
        !seen.has(k) || seen.get(k) === code,
        `"${n}" is listed for ${seen.get(k)} and ${code}`,
      );
      seen.set(k, code);
    }
});
