// Run: npm test   (needs Chrome, or BROWSER_CHANNEL=msedge on Windows - see config.js BROWSER)
// Serves tiny local copies of each shop's page STRUCTURE — never touches the real sites.
// A shop redesign shows up in production as low-coverage / missing-field alerts; copy the new
// markup pattern into a fixture here, make it pass, and every shop stays covered.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { chromium } = require('playwright');
const { BROWSER } = require('../utils/config');
const {
  open,
  collectByPages,
  collectByScroll,
  readPage,
  toProduct,
  parseNumber,
  normalizeNutrition,
  biggestImage,
  contentHash,
} = require('./common');
const carrefoursa = require('./carrefoursa');
const migros = require('./migros');
const a101 = require('./a101');

test('parseNumber reads Turkish and plain formats', () => {
  assert.equal(parseNumber('1.234,95 TL'), 1234.95);
  assert.equal(parseNumber('₺69,50'), 69.5);
  assert.equal(parseNumber('59.90'), 59.9); // JSON-LD
  assert.equal(parseNumber('2,6'), 2.6);
  assert.equal(parseNumber('2.9'), 2.9);
  assert.equal(parseNumber('-'), null);
});

test('nutrition gets the same keys whatever the shop calls them', () => {
  assert.deepEqual(
    normalizeNutrition([
      ['Besin Değerleri', '100 g/ml için', '100 g/ml için RA*'], // header: skipped
      ['Enerji (kcal)', '413', '21'],
      ['Doymuş Yağ(g)', '1.8', '9'],
      ['Yağ (g)', '13', '19'],
      ['Şekerler (g)', '3.2', '4'],
    ]),
    {
      energyKcal: { per100: 413, ra: 21 },
      saturatedFat: { per100: 1.8, ra: 9 },
      fat: { per100: 13, ra: 19 },
      sugars: { per100: 3.2, ra: 4 },
    },
  );
  assert.deepEqual(
    normalizeNutrition([
      ['Enerji(kj)', '2238,00'],
      ['Şeker(g)', '0,70'],
      ['Trans Yağ(g)', '0,19'],
    ]),
    {
      energyKj: { per100: 2238 },
      sugars: { per100: 0.7 },
      transFat: { per100: 0.19 },
    },
  );
  assert.equal(normalizeNutrition([]), null);
  // CarrefourSA: a per-portion column between per-100 g and %RA, plus a "reference" line that isn't a nutrient
  assert.deepEqual(
    normalizeNutrition([
      ['Besin Değerleri', '100 g', '1 Porsiyon (25 g)', '%RA*'],
      ['Enerji ve Besin Öğeleri Referansı', '100', '', ''],
      ['Enerji (kcal)', '497', '124', '6'],
      ['Yağ (g)', '26', '6,4', '9'],
    ]),
    { energyKcal: { per100: 497, ra: 6 }, fat: { per100: 26, ra: 9 } },
  );
  // per-portion column and no RA column: no ra at all (not the portion value)
  assert.deepEqual(
    normalizeNutrition([
      ['', '100 g', '1 porsiyon'],
      ['Enerji (kcal)', '497', '124'],
    ]),
    { energyKcal: { per100: 497 } },
  );
});

test('fingerprint: same data = same, any tracked change = different', () => {
  const p = {
    name: 'A',
    brand: 'B',
    price: 10,
    currency: 'TRY',
    ingredients: 'x',
    info: { a: '1', b: '2' },
    nutrition: { fat: { per100: 1 } },
    imageKey: 'k',
  };
  assert.equal(contentHash(p), contentHash({ ...p, info: { b: '2', a: '1' } })); // key order doesn't matter
  assert.equal(contentHash(p), contentHash({ ...p, url: 'other-category-url' })); // untracked fields don't matter
  assert.notEqual(contentHash(p), contentHash({ ...p, price: 10.5 }));
  assert.notEqual(contentHash(p), contentHash({ ...p, nutrition: { fat: { per100: 2 } } }));
  assert.notEqual(contentHash(p), contentHash({ ...p, imageKey: 'new-photo' }));
});

// ---- local copies of each shop's markup pattern ----
const PAGES = {
  // CarrefourSA (Dec 2026 redesign): ?sayfa=N listing, "N ürün", labels as <dt>/<dd> pairs, two prices
  '/c?sayfa=1': `<h1>Cips</h1><nav aria-label="Ürün filtreleri"><p>3 ürün</p></nav>
    <a href="/a-p-1?has-promotion">A</a><a href="/b-p-2">B</a><a href="/cipsler/c/1552">category, not product</a>`,
  '/c?sayfa=2': '<h1>Cips</h1><a href="/c-p-3">C</a><p>Toplam 3 / 3 ürün</p>',
  '/carrefour-product': `<div>Marka: <a href="/fellas/b/1">FELLAS</a></div><h1>Fellas Nohut Cipsi 50 g</h1>
    <div><span>CarrefourSA Kartsız</span><span>69,95 TL</span><span>CarrefourSA Kart ile</span><span>49,95 TL</span></div>
    <img alt="Fellas Nohut Cipsi 50 g" src="/img/small.jpg" data-zoom-image="/img/big.jpg"><img alt="logo" src="/img/unrelated.jpg">
    <img alt="Fellas Nohut Cipsi 50 g" src="/img/label-print.jpg"><!-- later gallery slide: flat print file of the pack, biggest file -->
    <div><div><dt>İçindekiler Bilgisi</dt><dd>Nohut unu (%49), tuz</dd></div><div><dt>Menşei Ülke</dt><dd>Türkiye</dd></div>
      <div><dt>Muhafaza Şartları</dt><dd>Serin yerde.</dd></div></div>
    <table><thead><tr><th>Besin Değerleri</th><th>100 g/ml için</th><th>RA* %</th></tr></thead>
      <tbody><tr><th>Enerji (kcal)</th><td>413</td><td>21</td></tr><tr><th>Tuz (g)</th><td>0.8</td><td>14</td></tr></tbody></table>
    <section><h3>Benzer ürünler</h3><span>9,95 TL</span></section>`,
  // Migros: JSON-LD Product, each label in its own <p>, 2-column nutrition table, comma decimals
  '/migros-product': `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Migros Toptan"}</script>
    <script type="application/ld+json">{"@context":"https://schema.org/","@type":"Product","name":"Cipso Klasik 125 G",
      "image":["/img/big.jpg","/img/label-print.jpg"],"brand":{"@type":"Brand","name":"CİPSO"},"offers":{"@type":"Offer","priceCurrency":"TRY","price":"59.90"}}</script>
    <h1>Cipso Klasik 125 G</h1><p>59,90 TL (474.46 TL/Kg KDV Hariç)</p>
    <div><h3>Cipso Klasik 125 G</h3><p></p>
      <p><strong>İçindekiler</strong> Patates, bitkisel yağ, tuz. </p>
      <p><strong>Alerjen</strong> ESER MİKTARDA SÜT İÇEREBİLİR. </p>
      <p><strong>Menşei</strong> TÜRKİYE </p></div>
    <table><thead><tr><th>Besin Öğeleri</th><th>100 g/ml </th></tr></thead>
      <tbody><tr><td>Enerji(kcal)</td><td>535,00</td></tr><tr><td>Yağ(g)</td><td>35,00</td></tr></tbody></table>`,
  // A101: brand link /markalar/, ₺ prices, labels as <h2> + <p>, <strong>Label:</strong> lines, table without header
  '/a101-product': `<div><div><a href="/kapida/markalar/ulker">ÜLKER</a><h1>Ülker Sütlü Çikolata 60 G</h1></div><div><span>₺39,50</span><span>10 TL Sepette</span><span>₺79,50</span></div></div>
    <img alt="Ülker Sütlü Çikolata 60 G ürün görseli" src="/img/thumb.jpg">
    <div><h1>Ülker Sütlü Çikolata 60 Gr</h1><p>Açıklama...</p>
      <h2>Saklama Koşulları</h2><p>Kuru ve serin bir ortamda muhafaza ediniz.</p>
      <h2>İçindekiler</h2><p>Şeker, tam yağlı süt tozu, kakao yağı.</p>
      <h2>Besin Değerleri</h2><p>100 gram içerisindeki besin değerleri şu şekildedir:</p>
      <table><tbody><tr><td><p>Enerji (kcal)</p></td><td><p>534</p></td></tr><tr><td><p>Lif (g)</p></td><td><p>2.6</p></td></tr></tbody></table>
      <h2>Alerjen Uyarısı</h2><p>Soya, süt içerir.</p><p></p>
      <p><strong>Ürün Kodu:</strong>27000755</p><p><strong>Üretim Yeri:</strong>Türkiye</p><p>Fiyatlarımız farklılık gösterebilir.</p></div>`,
  // A101-like infinite scroll: products appear while scrolling, off-screen ones are REMOVED,
  // and the address changes as sections pass (like a101.com.tr)
  '/scroll': `<main><nav aria-label="Alt kategoriler"><button>Çikolata (40)</button><button>Cips (20)</button></nav>
    <h1>Atıştırmalık</h1><div id="list"></div><div style="height:2000px"></div></main>
    <script>
      let next = 1;
      const more = () => {
        const list = document.getElementById('list');
        for (let i = 0; i < 10 && next <= 60; i++, next++) list.insertAdjacentHTML('beforeend', '<a style="display:block;height:300px" href="/kapida/x/urun-' + next + '_p-' + next + '">urun ' + next + '</a>');
        while (list.children.length > 20) list.firstElementChild.remove(); // virtual list
        history.replaceState(null, '', next > 40 ? '/scroll/cips' : '/scroll/cikolata');
      };
      more();
      addEventListener('scroll', () => { if (innerHeight + scrollY > document.body.scrollHeight - 2500) setTimeout(more, 300); });
    </script>`,
  // Product list drawn by JavaScript after the page loads
  '/late?sayfa=1': `<h1>Bar ve Gofret</h1><aside><div>3 ürün</div><div>Kategoriler</div></aside><div id="list"></div>
    <script>setTimeout(() => { document.getElementById('list').innerHTML = '<a href="/x-p-11">x</a><a href="/y-p-12">y</a><a href="/z-p-13">z</a>'; }, 1500);</script>`,
  '/late?sayfa=2': '<h1>Bar ve Gofret</h1><div>3 ürün</div>',
  '/blocked':
    '<title>Attention Required! | Cloudflare</title><h1>Sorry, you have been blocked</h1>',
};
const IMAGES = {
  '/img/small.jpg': 100,
  '/img/big.jpg': 5000,
  '/img/thumb.jpg': 50,
  '/img/unrelated.jpg': 99999,
  '/img/label-print.jpg': 50000,
};

test('reads listings and product pages of every shop layout', async (t) => {
  const server = http.createServer((req, res) => {
    if (IMAGES[req.url])
      return res
        .writeHead(200, { 'content-type': 'image/jpeg' })
        .end(Buffer.alloc(IMAGES[req.url]));
    const path = req.url.startsWith('/scroll') ? '/scroll' : req.url;
    res
      .writeHead(PAGES[path] ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' })
      .end(PAGES[path] ?? '<h1>404</h1>');
  });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch(BROWSER);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  t.after(() => Promise.all([browser.close(), server.close()]));
  const read = async (path) => {
    await open(page, base + path);
    const raw = await page.evaluate(readPage);
    return { raw, product: toProduct(raw) };
  };

  await t.test(
    'CarrefourSA: ?sayfa=N pages, ids from URL, lowest price, <dt>/<dd> labels',
    async () => {
      const found = await collectByPages(page, `${base}/c`, carrefoursa);
      assert.deepEqual([...found.keys()], ['1', '2', '3']);
      assert.equal(found.get('1'), `${base}/a-p-1`); // query dropped
      await open(page, `${base}/c?sayfa=1`);
      assert.equal(await carrefoursa.expectedCount(page), 3);

      const { raw, product } = await read('/carrefour-product');
      assert.deepEqual(product, {
        name: 'Fellas Nohut Cipsi 50 g',
        brand: 'FELLAS',
        price: 49.95, // card price, not the 9,95 of a "similar products" box further away
        currency: 'TRY',
        ingredients: 'Nohut unu (%49), tuz',
        info: { 'Menşei Ülke': 'Türkiye', 'Muhafaza Şartları': 'Serin yerde.' },
        nutrition: { energyKcal: { per100: 413, ra: 21 }, salt: { per100: 0.8, ra: 14 } },
      });
      const image = await biggestImage(ctx, raw.imageUrls);
      assert.equal(image.body.length, 5000); // zoom size of the MAIN photo; never the big logo or the print file
    },
  );

  await t.test('CarrefourSA: waits for products drawn after page load', async () => {
    const found = await collectByPages(page, `${base}/late`, carrefoursa);
    assert.deepEqual([...found.keys()], ['11', '12', '13']);
    await open(page, `${base}/late?sayfa=1`);
    assert.equal(await carrefoursa.expectedCount(page), 3);
  });

  await t.test('Migros: JSON-LD first, <p><strong> labels, 2-column table', async () => {
    const { raw, product } = await read('/migros-product');
    assert.deepEqual(product, {
      name: 'Cipso Klasik 125 G',
      brand: 'CİPSO',
      price: 59.9,
      currency: 'TRY',
      ingredients: 'Patates, bitkisel yağ, tuz.',
      info: { Alerjen: 'ESER MİKTARDA SÜT İÇEREBİLİR.', Menşei: 'TÜRKİYE' },
      nutrition: { energyKcal: { per100: 535 }, fat: { per100: 35 } },
    });
    assert.ok(raw.imageUrls.includes(`${base}/img/big.jpg`));
    assert.ok(!raw.imageUrls.includes(`${base}/img/label-print.jpg`)); // only the first JSON-LD image is the main photo
    assert.equal(migros.expectedCount, undefined); // its count includes unlisted products
  });

  await t.test('A101: brand link, ₺ prices, <h2> labels and "Label:" lines', async () => {
    const { product } = await read('/a101-product');
    assert.deepEqual(product, {
      name: 'Ülker Sütlü Çikolata 60 G',
      brand: 'ÜLKER',
      price: 39.5,
      currency: 'TRY',
      ingredients: 'Şeker, tam yağlı süt tozu, kakao yağı.',
      info: {
        'Saklama Koşulları': 'Kuru ve serin bir ortamda muhafaza ediniz.',
        'Alerjen Uyarısı': 'Soya, süt içerir.',
        'Ürün Kodu': '27000755',
        'Üretim Yeri': 'Türkiye',
      },
      nutrition: { energyKcal: { per100: 534 }, fiber: { per100: 2.6 } },
    });
  });

  await t.test(
    'infinite scroll that removes old items and changes the address (A101)',
    async () => {
      const found = await collectByScroll(page, `${base}/scroll`, a101);
      assert.equal(found.size, 60);
      assert.ok(page.url().endsWith('/scroll/cips')); // address changed under us — didn't matter
      assert.equal(await a101.expectedCount(page), 60); // 40 + 20 from the subcategory buttons
    },
  );

  await t.test('blocked page stops the run', async () => {
    await assert.rejects(open(page, `${base}/blocked`), {
      name: 'Error',
      message: /Blocked by the site/,
    });
  });

  await t.test(
    'no price on the page = layout changed = error, not a silent empty row',
    async () => {
      assert.throws(
        () => toProduct({ name: 'X', prices: [], ldPrice: null, info: {}, nutritionRows: [] }),
        /layout change/,
      );
    },
  );
});
