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
  readProduct,
  toProduct,
  parseNumber,
  normalizeNutrition,
  biggestImage,
  contentHash,
  labelHash,
  unshout,
} = require('./common');
const carrefoursa = require('./carrefoursa');
const migros = require('./migros');
const a101 = require('./a101');
const sokmarket = require('./sokmarket');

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
  // rows that are only a part of the fat or sugar never replace it (Milka at Migros)
  assert.deepEqual(
    normalizeNutrition([
      ['Yağ (g)', '26.0'],
      ['Tekli doymamış yağ (g)', '0.0'],
      ['ÇOKLU DOYMAMIŞ YAĞ (g)', '1'],
      ['Şeker (g)', '49.0'],
      ['Şeker Alkolü (g)', '0.0'],
      ['İlave Şeker (g)', '5'],
    ]),
    {
      fat: { per100: 26 },
      'Tekli doymamış yağ (g)': { per100: 0 },
      'ÇOKLU DOYMAMIŞ YAĞ (g)': { per100: 1 },
      sugars: { per100: 49 },
      'Şeker Alkolü (g)': { per100: 0 },
      'İlave Şeker (g)': { per100: 5 },
    },
  );
  // the same nutrient under its other names, capitals too; a part of it keeps its own name
  assert.deepEqual(
    normalizeNutrition([
      ['Kalori', '635'],
      ['Karb:', '6'],
      ['PROTEİN (gr)', '14'],
      ['Çözünür Lif (g)', '2'],
      ['Diyet Lifi', '5'],
      ['Tuz', '1'],
    ]),
    {
      energyKcal: { per100: 635 },
      carbohydrate: { per100: 6 },
      protein: { per100: 14 },
      'Çözünür Lif (g)': { per100: 2 },
      fiber: { per100: 5 },
      salt: { per100: 1 },
    },
  );
  for (const l of ['Lif / Fibre', 'Fiber', 'Besinsel lif (g)'])
    assert.deepEqual(normalizeNutrition([[l, '3']]), { fiber: { per100: 3 } });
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
  '/carrefour-product': `<script type="application/ld+json">{"@type":"BreadcrumbList","itemListElement":[{"position":1,"item":"https://www.carrefoursa.com/"},
      {"position":2,"item":"https://www.carrefoursa.com/cipsler/c/1552"},{"position":3,"item":"https://www.carrefoursa.com/fellas-nohut-cipsi-50-g-p-30506057"}]}</script>
    <div>Marka: <a href="/fellas/b/1">FELLAS</a></div><h1>Fellas Nohut Cipsi 50 g</h1>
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
  // Hidden JSON-LD price is wrong (as on A101: ₺4,25 for a ₺18,50 item); the shown price is drawn a moment later
  '/a101-product': `<script type="application/ld+json">{"@type":"Product","name":"Ülker Sütlü Çikolata 60 G","offers":{"price":"4.25","priceCurrency":"TRY"}}</script>
    <div><div><a href="/kapida/markalar/ulker">ÜLKER</a><h1>Ülker Sütlü Çikolata 60 G</h1></div><div id="price"></div></div>
    <script>setTimeout(() => { document.getElementById('price').innerHTML = '<span>₺39,50</span><span>10 TL Sepette</span><span>₺79,50</span>'; }, 1000)</script>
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
    <h1>Atıştırmalık</h1><h2>Çikolata (40 Ürün)</h2><h2>Cips (20 Ürün)</h2><div id="list"></div><div style="height:2000px"></div></main>
    <script>
      let next = 1;
      const more = () => {
        const list = document.getElementById('list');
        for (let i = 0; i < 10 && next <= 60; i++, next++) list.insertAdjacentHTML('beforeend', '<a style="display:block;height:300px" href="/kapida/x/urun-' + next + '_p-' + next + '">urun ' + next + '</a>');
        while (list.children.length > 20) list.firstElementChild.remove(); // virtual list
        history.replaceState(null, '', next > 40 ? '/scroll/cips' : '/scroll/cikolata');
      };
      more();
      addEventListener('scroll', () => {
        document.querySelector('nav')?.remove(); // subcategory buttons disappear once you scroll, as on A101
        if (innerHeight + scrollY > document.body.scrollHeight - 2500) setTimeout(more, 300);
      });
    </script>`,
  // Product list drawn by JavaScript after the page loads
  '/late?sayfa=1': `<h1>Bar ve Gofret</h1><aside><div>3 ürün</div><div>Kategoriler</div></aside><div id="list"></div>
    <script>setTimeout(() => { document.getElementById('list').innerHTML = '<a href="/x-p-11">x</a><a href="/y-p-12">y</a><a href="/z-p-13">z</a>'; }, 1500);</script>`,
  // Page that reloads itself to another address right after opening (seen on CarrefourSA sakizlar)
  '/hop?sayfa=1': `<h1>Sakızlar</h1><script>setTimeout(() => location.replace('/hop?sayfa=1&x=1'), 300);</script>`,
  '/hop?sayfa=1&x=1': `<h1>Sakızlar</h1><div id="list"></div><script>setTimeout(() => { document.getElementById('list').innerHTML = '<a href="/s-p-21">s</a>'; }, 1500);</script>`,
  '/late?sayfa=2': '<h1>Bar ve Gofret</h1><div>3 ürün</div>',
  // Migros (migros.com.tr): hex ids, ?sayfa=N ending on a "sonuç bulamadık" page without count, price drawn
  // after load with "TL" in its own tag, default tab varies, tab content exists only while that tab is open
  '/m?sayfa=1':
    '<main><h1>Atıştırmalık</h1><div>2 ürün</div><a href="/biscolata-stix-p-6afb63">a</a><a href="/biscolata-stix-pirinc-p-6afb64">b</a></main>',
  '/m?sayfa=2': '<main><h1>Atıştırmalık</h1><p>Üzgünüz sonuç bulamadık :(</p></main>',
  '/m-product': `<script type="application/ld+json">{"@type":"WebPage","breadcrumb":{"@type":"BreadcrumbList","itemListElement":[
      {"position":1,"item":{"@id":"https://www.migros.com.tr/atistirmalik-c-113fb"}},{"position":2,"item":{"@id":"https://www.migros.com.tr/bar-c-11408"}}]}}</script>
    <header>Sepetim <span>0,00 TL</span></header>
    <main><h1>Biscolata Stix Hindistan Cevizli 36 G</h1><h2><a href="/biscolata-b-227">Biscolata</a></h2><div id="price"></div>
    <div role="tablist"><button role="tab" id="t0" aria-selected="true">Ürün Videosu</button>
      <button role="tab" id="t1">Besin Değerleri</button><button role="tab" id="t2">Ürün Bilgileri</button></div>
    <div role="tabpanel" aria-labelledby="t0" id="panel"><iframe></iframe></div>
    <section><h2>Bu Ürünler İlgini Çekebilir</h2><div id="similar"></div></section></main>
    <script>
      setTimeout(() => { document.getElementById('similar').innerHTML = '<div><h3>Migros Burgu Makarna 500 G</h3><span>18,00 TL</span></div>'; }, 300);
      setTimeout(() => { document.getElementById('price').innerHTML = '<span>36,90 <span>TL</span></span><span>(1025,00 TL/Kg)</span>'; }, 1500);
      const PANELS = {
        'Besin Değerleri': '<table><thead><tr><th>Besin Değeri</th><th>100 g / ml</th></tr></thead>'
          + '<tbody><tr><td>Enerji (kcal)</td><td>540.0</td></tr><tr><td>Yağ (g)</td><td>31.4</td></tr></tbody></table>',
        'Ürün Bilgileri': '<div><p><strong>İçindekiler</strong>"İçindekiler : Sütlü çikolata (%55) (Şeker, kakao yağı), bitkisel yağ (palm). "</p>'
          + '<p><strong>Alerjen Uyarısı</strong>Süt ürünleri içerir.</p></div>',
      };
      for (const tab of document.querySelectorAll('[role=tab]')) tab.onclick = () => setTimeout(() => {
        const panel = document.getElementById('panel');
        panel.setAttribute('aria-labelledby', tab.id);
        panel.innerHTML = PANELS[tab.textContent] ?? '';
      }, 300);
    </script>`,
  // Şok: ?page=N ending on "0 adet", no JSON-LD, price in 4 pieces, <p><p> label rows, nutrition behind a button
  '/s?page=1':
    '<main><h1>Dondurma</h1><p>2 adet ürün listelendi</p><a href="/x-p-31">x</a><a href="/y-p-32">y</a><a href="/yeni-sgrp-9">z</a></main>',
  '/s': '<main><h1>Dondurma</h1><p>2 adet ürün listelendi</p></main>',
  '/s?page=2': '<main><p>0 adet ürün listelendi</p></main>',
  '/sok-product': `<main><div><a href="/">Market</a><a href="/dondurma-c-1">Dondurma</a><a href="/tek-dondurma-c-2">Tek Dondurma</a></div>
    <img alt="product" src="/img/big.jpg"><img alt="/img/label-print.jpg" src="/img/label-print.jpg">
    <div><div><h1>Magnum Badem 100 ml</h1><p>00172713</p></div><div><span>110<span>,<!-- -->00</span><span>₺</span></span></div></div>
    <button>Ürün Bilgisi</button><button id="n">Enerji ve Besin Öğeleri</button>
    <div id="tab"><div><p>Ürün Kodu</p><p>00172713</p></div><div><p>Marka</p><p>MAGNUM</p></div>
      <div><p>İçindekiler</p><p>Su, şeker.</p></div><div><p>Menşei</p><p>TÜRKİYE</p></div></div>
    <a href="/z-p-33"><img alt="product-thumb" src="/img/unrelated.jpg"><h2>Mis Vanilya</h2><span>60<span>,<!-- -->00</span><span>₺</span></span></a></main>
    <div id="cookies" style="position:fixed;inset:0"><button onclick="cookies.remove()">Tümünü Reddet</button></div>
    <script>n.onclick = () => { tab.innerHTML = '<table><tr><th>Enerji ve Besin Öğeleri</th><th>100 g/ml</th></tr><tr><td>Enerji (kj)</td><td>1336.16</td></tr><tr><td>Yağ (g)</td><td>17.92</td></tr></table>'; }</script>`,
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
        .writeHead(200, { 'content-type': 'binary/octet-stream' }) // mislabelled, as Migros does
        .end(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(IMAGES[req.url] - 3)])); // JPEG start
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
  const read = async (path, options) => {
    await open(page, base + path);
    return readProduct(page, options);
  };

  await t.test(
    'CarrefourSA: ?sayfa=N pages, ids from URL, lowest price, <dt>/<dd> labels',
    async () => {
      const found = await collectByPages(page, `${base}/c`, carrefoursa);
      assert.deepEqual([...found.keys()], ['1', '2', '3']);
      assert.equal(found.get('1'), `${base}/a-p-1`); // query dropped
      await open(page, `${base}/c?sayfa=1`);
      assert.equal(await carrefoursa.expectedCount(page), 3);

      const { raw, product } = await read('/carrefour-product', carrefoursa);
      assert.deepEqual(product, {
        name: 'Fellas Nohut Cipsi 50 g',
        brand: 'FELLAS',
        price: 49.95, // card price, not the 9,95 of a "similar products" box further away
        currency: 'TRY',
        ingredients: 'Nohut unu (%49), tuz',
        info: { 'Menşei Ülke': 'Türkiye', 'Muhafaza Şartları': 'Serin yerde.' },
        nutrition: { energyKcal: { per100: 413, ra: 21 }, salt: { per100: 0.8, ra: 14 } },
        categoryUrl: 'https://www.carrefoursa.com/cipsler/c/1552', // its shelf; the last crumb is the product itself
      });
      const image = await biggestImage(ctx, raw.imageUrls);
      assert.equal(image.body.length, 5000); // zoom size of the MAIN photo; never the big logo or the print file
    },
  );

  await t.test('CarrefourSA: waits for products drawn after page load', async () => {
    const found = await collectByPages(page, `${base}/late`, carrefoursa);
    assert.deepEqual([...found.keys()], ['11', '12', '13']);
    assert.deepEqual([...(await collectByPages(page, `${base}/hop`, carrefoursa)).keys()], ['21']);
    await open(page, `${base}/late?sayfa=1`);
    assert.equal(await carrefoursa.expectedCount(page), 3);
  });

  await t.test(
    'JSON-LD first, <p><strong> labels, 2-column table (old Migros Toptan)',
    async () => {
      const { raw, product } = await read('/migros-product');
      assert.deepEqual(product, {
        name: 'Cipso Klasik 125 g',
        brand: 'CİPSO',
        price: 59.9,
        currency: 'TRY',
        ingredients: 'Patates, bitkisel yağ, tuz.',
        info: { Alerjen: 'Eser miktarda süt içerebilir.', Menşei: 'Türkiye' }, // written in capitals on the page
        nutrition: { energyKcal: { per100: 535 }, fat: { per100: 35 } },
        categoryUrl: null, // no breadcrumb on the page
      });
      assert.ok(raw.imageUrls.includes(`${base}/img/big.jpg`));
      assert.ok(!raw.imageUrls.includes(`${base}/img/label-print.jpg`)); // only the first JSON-LD image is the main photo
    },
  );

  await t.test(
    'Migros: hex ids, count from page 1, late split price, brand link, tabs',
    async () => {
      const found = await collectByPages(page, `${base}/m`, migros);
      assert.deepEqual([...found.keys()], ['6afb63', '6afb64']);
      assert.equal(await migros.expectedCount(page), 2); // read right after listing, as the job does

      const { product } = await read('/m-product', migros);
      assert.deepEqual(product, {
        name: 'Biscolata Stix Hindistan Cevizli 36 g',
        brand: 'Biscolata',
        price: 36.9, // drawn late; never the cart total, the unit price or the earlier "similar products" price
        currency: 'TRY',
        ingredients: 'Sütlü çikolata (%55) (Şeker, kakao yağı), bitkisel yağ (palm).', // quotes + repeated label gone
        info: { 'Alerjen Uyarısı': 'Süt ürünleri içerir.' },
        nutrition: { energyKcal: { per100: 540 }, fat: { per100: 31.4 } },
        categoryUrl: 'https://www.migros.com.tr/bar-c-11408', // deepest crumb, nested in the WebPage
      });
    },
  );

  await t.test(
    'A101: shown price over hidden one, own "İçindekiler" ignored, brand link, <h2> labels',
    async () => {
      const { product } = await read('/a101-product', a101);
      assert.deepEqual(product, {
        name: 'Ülker Sütlü Çikolata 60 g',
        brand: 'ÜLKER',
        price: 39.5, // shown price, not the hidden ₺4,25
        currency: 'TRY',
        ingredients: null, // A101's rewrite, not the label
        info: {
          'Saklama Koşulları': 'Kuru ve serin bir ortamda muhafaza ediniz.',
          'Alerjen Uyarısı': 'Soya, süt içerir.',
          'Ürün Kodu': '27000755',
          'Üretim Yeri': 'Türkiye',
        },
        nutrition: { energyKcal: { per100: 534 }, fiber: { per100: 2.6 } },
        categoryUrl: null,
      });
    },
  );

  await t.test(
    'Şok: count from page 1, price in pieces, label rows, button instead of a tab, cookie box',
    async () => {
      const found = await collectByPages(page, `${base}/s`, sokmarket);
      assert.deepEqual([...found.keys()], ['31', '32']);
      assert.equal(await sokmarket.expectedCount(page), 2);
      const { raw, product } = await read('/sok-product', sokmarket);
      assert.deepEqual(product, {
        name: 'Magnum Badem 100 ml',
        brand: 'MAGNUM',
        price: 110,
        currency: 'TRY',
        ingredients: 'Su, şeker.',
        info: { 'Ürün Kodu': '00172713', Menşei: 'Türkiye' },
        nutrition: { energyKj: { per100: 1336.16 }, fat: { per100: 17.92 } },
        categoryUrl: `${base}/tek-dondurma-c-2`,
      });
      assert.deepEqual(raw.imageUrls, [`${base}/img/big.jpg`]);
    },
  );

  await t.test(
    'infinite scroll that removes old items and changes the address (A101)',
    async () => {
      const found = await collectByScroll(page, `${base}/scroll`, a101);
      assert.equal(found.size, 60);
      assert.ok(page.url().endsWith('/scroll/cips')); // address changed under us — didn't matter
      assert.equal(await a101.expectedCount(page), 60); // 40 + 20 from the section headings, read after scrolling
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

  await t.test('ALL-CAPS label text becomes normal text; mixed-case text stays as written', () => {
    const p = toProduct({
      name: 'Eti Kraker 40 g',
      brand: 'Eti',
      prices: ['10,00 TL'],
      ldPrice: null,
      nutritionRows: [],
      info: {
        İçindekiler: 'BUĞDAY UNU, PALM YAĞI, EMÜLGATÖR (E322, E471), KIRMIZI BİBER, E150D.',
        Menşei: 'TÜRKİYE',
        Alerjen: 'Gluten içerir.',
      },
    });
    assert.equal(
      p.ingredients,
      'Buğday unu, palm yağı, emülgatör (E322, E471), kırmızı biber, E150d.',
    );
    assert.deepEqual(p.info, { Menşei: 'Türkiye', Alerjen: 'Gluten içerir.' });
    assert.equal(unshout('Buğday Unu (Gluten içerir), Şeker'), 'Buğday Unu (Gluten içerir), Şeker');
  });

  await t.test('label fingerprint ignores formatting, sees real changes', () => {
    const label = {
      ingredients: 'Şeker, kakao yağı (%5).',
      nutrition: { fat: { per100: 31 }, energyKcal: { per100: 540 } },
      info: { 'Alerjen Uyarısı': 'Süt içerir.' },
    };
    const same = {
      ingredients: 'İçindekiler: ŞEKER,kakao  yağı (%5)',
      nutrition: { energyKcal: { per100: 540 }, fat: { per100: 31 } },
      info: { 'Alerjen uyarısı': 'Süt içerir' },
    };
    assert.equal(labelHash(same), labelHash(label));
    assert.notEqual(
      labelHash({ ...label, ingredients: 'Şeker, kakao yağı (%5), E322.' }),
      labelHash(label),
    );
    assert.notEqual(
      labelHash({ ...label, nutrition: { fat: { per100: 30 }, energyKcal: { per100: 540 } } }),
      labelHash(label),
    );
  });

  await t.test(
    'invisible control characters inside words are dropped (Migros "si\\x1Dtrik")',
    () => {
      const p = toProduct({
        name: 'Tat Sal\x1Dça',
        brand: 'Tat\x1D',
        prices: ['10,00 TL'],
        ldPrice: null,
        nutritionRows: [],
        info: { İçindekiler: 'Domates, si\x1Dtr\x1Dik asi\x1Dt', Menşei: 'Tür\x1Dkiye' },
      });
      assert.deepEqual(
        [p.name, p.brand, p.ingredients, p.info],
        ['Tat Salça', 'Tat', 'Domates, sitrik asit', { Menşei: 'Türkiye' }],
      );
    },
  );
});
