// Shared scraping for ALL shops. Shop files (one per shop, listed by index.js) only hold a display name,
// categories + their product-URL pattern; everything below is shop-independent.
//
// SURVIVING REDESIGNS — what we read, most stable first. NO CSS class names anywhere:
//  1. schema.org JSON-LD in the page (what Google reads: shops keep it correct for SEO)
//  2. product URL pattern (-p-123 / _p-123): changing URLs costs them their Google ranking
//  3. Turkish label words from the package (İçindekiler, Enerji, Menşei...): legally required text
//  4. plain HTML meaning: <h1> = product name, <table> with "Enerji" = nutrition, img alt = name
// And when something still breaks, it is LOUD: missing name/price fails the product, low listing
// coverage and missing-field counts go to logs + GlitchTip (see jobs/scrape.js).

const { createHash } = require('node:crypto');
const { cleanName } = require('../utils/names');
// Browser globals for the functions below that run INSIDE the page (page.evaluate). In Node they're
// undefined and never used; this line only tells the linter they exist
const { window, document, location, NodeFilter } = globalThis;

class BlockedError extends Error {}

const BLOCKED = /you have been blocked|attention required|access denied/i; // bot-protection "no" pages
const CHALLENGE = /just a moment|bir dakika|checking your browser/i; // bot-protection "wait" pages

// Open a page, wait out a bot check, stop the run if blocked
const open = async (page, url) => {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page
    .waitForFunction((src) => !new RegExp(src, 'i').test(document.title), CHALLENGE.source, {
      timeout: 60_000,
    })
    .catch(() => {});
  const h1 = await page
    .locator('h1')
    .first()
    .textContent({ timeout: 30_000 })
    .catch(() => '');
  if (BLOCKED.test(`${await page.title()} ${h1}`))
    throw new BlockedError(`Blocked by the site at ${url}`);
  // Cookie popup: reject non-essential (privacy) — harmless when there is none
  await page
    .getByRole('button', { name: /reddet/i })
    .first()
    .click({ timeout: 1000 })
    .catch(() => {});
};

// ---------- LISTING: category page → Map(productId → url) ----------

const addLinks = async (page, pattern, found) => {
  for (const href of await page.$$eval('a[href]', (as) => as.map((a) => a.href))) {
    const id = href.match(pattern)?.[1];
    if (id && !found.has(id)) found.set(id, href.split(/[?#]/)[0]);
  }
};

// Sites with ?page=N addresses: open page 1, 2, 3... until a page adds nothing new
const collectByPages = async (page, url, { productLink, pageUrl }) => {
  const found = new Map();
  for (let n = 1; n <= 200; n++) {
    await open(page, pageUrl(url, n));
    // The product list can appear late, and some pages reload or redirect themselves right after opening:
    // keep checking for a product link for up to 15s (past the last page there are none, that's the normal end)
    const hasProduct = (src) =>
      [...document.querySelectorAll('a[href]')].some((a) => new RegExp(src).test(a.href));
    for (
      const until = Date.now() + 15_000;
      Date.now() < until;
      await page.waitForTimeout(500).catch(() => {})
    )
      if (await page.evaluate(hasProduct, productLink.source).catch(() => false)) break; // error = page was mid-reload
    const before = found.size;
    await addLinks(page, productLink, found);
    if (found.size === before) break;
    await sleep(2000, 4000);
  }
  return found;
};

// Infinite-scroll sites: scroll a screen at a time, collecting links as they appear.
// Collects as it goes, so sites that REMOVE off-screen products (or change the address while
// scrolling, like A101) are fine. Ends after ~10s at the bottom with nothing new.
const collectByScroll = async (page, url, { productLink }) => {
  await open(page, url);
  const found = new Map();
  for (let idle = 0, i = 0; idle < 4 && i < 3000; i++) {
    const before = found.size;
    await addLinks(page, productLink, found);
    const atBottom = await page.evaluate(() => {
      window.scrollBy(0, window.innerHeight * 0.9);
      return window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 10;
    });
    await page.waitForTimeout(atBottom ? 2500 : 400);
    idle = atBottom && found.size === before ? idle + 1 : 0;
  }
  return found;
};

// ---------- PRODUCT PAGE: read everything (runs INSIDE the browser: must be self-contained) ----------

function readPage() {
  const text = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim();

  // 1) schema.org Product (may be nested in arrays / @graph)
  let ld = null;
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const stack = [JSON.parse(s.textContent)];
      while (stack.length && !ld) {
        const o = stack.pop();
        if (Array.isArray(o)) stack.push(...o);
        else if (o && typeof o === 'object') {
          if ([].concat(o['@type']).includes('Product')) ld = o;
          else if (o['@graph']) stack.push(o['@graph']);
        }
      }
    } catch {} // broken JSON-LD on their side: fall back to the page itself
    if (ld) break;
  }
  const offer = [].concat(ld?.offers || [])[0];
  const h1 = document.querySelector('h1');
  const name = ld?.name || text(h1);

  // 2) Prices ("12,50 TL" / "₺12,50") CLOSEST to the title in the page tree — so a "similar products"
  //    box further away never wins, however the blocks around the title are nested
  const PRICE = /(?:₺\s*\d[\d.]*,\d{2}|\d[\d.]*,\d{2}\s*(?:TL|₺))(?!\s*\/)/g; // not "1025,00 TL/Kg" unit prices
  //    Score = levels up to where the price's branch meets the title's × 1000 + how many blocks apart they sit
  const chain = []; // title, its parent, grandparent...
  for (let el = h1; el; el = el.parentElement) chain.push(el);
  const index = (el) => Array.prototype.indexOf.call(el.parentElement?.children ?? [], el);
  let prices = [];
  let best = Infinity;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walker.nextNode());) {
    if (!/\d,\d{2}|₺/.test(n.nodeValue) || n.parentElement.closest('script,style,noscript'))
      continue;
    // "46,50" and "TL" (Şok: "46", ",", "50" and "₺") can sit in separate tags: use the smallest block around the number that holds a whole price
    let el = n.parentElement;
    let found;
    while (!(found = text(el).match(PRICE)) && el.parentElement && text(el).length < 40)
      el = el.parentElement;
    if (!found) continue;
    let branch = el; // walk up until the next step is a title ancestor
    while (branch.parentElement && !chain.includes(branch.parentElement))
      branch = branch.parentElement;
    if (branch.querySelector('h1,h2,h3,h4,h5,h6')) continue; // another product's card ("similar products" boxes)
    const up = chain.indexOf(branch.parentElement); // -1 = no title on the page
    const score =
      up < 0
        ? Infinity
        : up * 1000 + (up === 0 ? 0 : Math.abs(index(branch) - index(chain[up - 1])));
    if (score < best) [best, prices] = [score, []];
    if (score === best) prices.push(...found);
  }

  // 3) Brand: JSON-LD → brand page link (/marka/, /markalar/, Migros' /biscolata-b-227) → "Marka: X"
  const brand =
    (typeof ld?.brand === 'string' ? ld.brand : ld?.brand?.name) ||
    text(
      [...document.querySelectorAll('a[href]')].find(
        (a) =>
          /\/markalar?\/|-b-[\da-f]+$/i.test(a.getAttribute('href')) ||
          /^Marka\b/i.test(text(a.parentElement)),
      ),
    ) ||
    null;

  // 4) Image candidates = sizes of the MAIN photo only: the first JSON-LD image, og:image (the share picture)
  //    and the FIRST <img> whose alt holds the name (Şok: "product") (+srcset, lazy/zoom data-*, wrapping link).
  //    Later gallery pictures are skipped on purpose: back of pack, and the flat print file of the label,
  //    which is often the biggest file of all (full of small text) but is not a photo of the product
  const imageUrls = new Set();
  const add = (u) => {
    try {
      if (u && !String(u).startsWith('data:')) imageUrls.add(new URL(u, location.href).href);
    } catch {}
  };
  const ldImage = [].concat(ld?.image || [])[0];
  add(typeof ldImage === 'string' ? ldImage : ldImage?.url);
  add(document.querySelector('meta[property="og:image"]')?.content);
  const img = name
    ? [...document.querySelectorAll('img')].find(
        (i) => i.alt?.includes(name) || i.alt === 'product',
      )
    : null;
  if (img) {
    add(img.getAttribute('src'));
    add(img.currentSrc);
    img.srcset?.split(',').forEach((s) => add(s.trim().split(/\s+/)[0]));
    for (const a of img.attributes)
      if (a.name.startsWith('data-') && /\.(jpe?g|png|webp)/i.test(a.value)) add(a.value);
    const link = img.closest('a')?.getAttribute('href');
    if (/\.(jpe?g|png|webp)/i.test(link || '')) add(link);
  }

  // 5) Label → value pairs around "İçindekiler". Works for all known layouts:
  //    <strong>A</strong> x <strong>B</strong> y   |   <p><strong>A</strong> x</p>   |   <h2>A</h2><p>x</p>
  const LABELS = 'h2,h3,h4,h5,h6,strong,b,dt';
  const isLabel = (el) => el.matches(LABELS) && !el.closest('table') && text(el).length < 60;
  const anchor = [...document.querySelectorAll(LABELS)].find((el) =>
    text(el).toLocaleLowerCase('tr').includes('içindekiler'),
  );
  let region = anchor?.parentElement;
  for (let up = 0; region && up < 4 && region.querySelectorAll(LABELS).length < 2; up++)
    region = region.parentElement;
  const info = {};
  for (const el of region?.querySelectorAll(LABELS) ?? []) {
    if (!isLabel(el)) continue;
    let value = '';
    for (let n = el.nextSibling; n; n = n.nextSibling) {
      if (
        n.nodeType === 1 &&
        (isLabel(n) || n.querySelector(LABELS) || n.matches('table') || n.querySelector('table'))
      )
        break;
      value += ` ${n.textContent}`;
    }
    const key = text(el).replace(/:$/, '').trim();
    value = value.replace(/\s+/g, ' ').trim();
    if (key && value && !(key in info)) info[key] = value;
  }

  //    or <div><p>A</p><p>x</p></div> rows (Şok), known by their "Marka" row
  const row =
    !anchor &&
    [...document.querySelectorAll('div > p:first-child')].find((p) => text(p) === 'Marka')
      ?.parentElement;
  for (const { children } of row ? row.parentElement.children : [])
    if (children.length === 2 && text(children[1])) info[text(children[0])] = text(children[1]);

  // 6) Nutrition: the table that mentions "Enerji" — raw cell texts, cleaned up in Node
  const table = [...document.querySelectorAll('table')].find((t) => /enerji/i.test(t.textContent));
  const nutritionRows = table ? [...table.rows].map((tr) => [...tr.cells].map(text)) : [];

  // 7) Breadcrumb addresses (schema.org BreadcrumbList, wherever it sits: Migros nests it in its WebPage)
  const findCrumbs = (o) =>
    !o || typeof o !== 'object'
      ? null
      : [].concat(o['@type']).includes('BreadcrumbList')
        ? o
        : Object.values(o).reduce((hit, v) => hit ?? findCrumbs(v), null);
  let crumbs = [];
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const list = findCrumbs(JSON.parse(s.textContent));
      if (list)
        crumbs = []
          .concat(list.itemListElement ?? [])
          .map((i) => i.item?.['@id'] ?? i.item)
          .filter((u) => typeof u === 'string');
    } catch {} // broken JSON-LD on their side: no category, so no swap suggestion
  }
  // Şok has no JSON-LD: the breadcrumb's own links (/dondurma-c-31102)
  if (!crumbs.length)
    crumbs = [...document.querySelectorAll('main a[href]')]
      .map((a) => a.href)
      .filter((u) => /-c-\d+$/.test(u));

  return {
    name,
    brand,
    ldPrice: offer?.price ?? offer?.lowPrice ?? null,
    currency: offer?.priceCurrency || null,
    prices,
    imageUrls: [...imageUrls],
    info,
    nutritionRows,
    crumbs,
  };
}

// ---------- CLEAN-UP (Node side, unit-tested) ----------

// "1.234,95" / "₺69,50" / "59.90" / "2,6" → number. Comma present = Turkish format (dot = thousands)
const parseNumber = (s) => {
  const t = String(s ?? '').replace(/[^\d.,]/g, '');
  if (!/\d/.test(t)) return null;
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
  return Number.isFinite(n) ? n : null;
};

// Shops word nutrients differently ("Şekerler (g)", "Şeker(g)") → one key per nutrient, so shops compare. Only the
// plain word counts (± "toplam", unit): any other word makes it something else ("Doymamış Yağ", "Çözünür Lif").
// Unknown rows keep their own label
const only = (word) =>
  new RegExp(`^\\P{L}*(?:toplam\\s+)?(?:${word})\\P{L}*(?:g|gr|gram)?\\P{L}*$`, 'iu');
const NUTRIENTS = [
  ['energyKcal', /enerji.*kcal|^\P{L}*kalori/iu],
  ['energyKj', /enerji.*kj/iu],
  ['saturatedFat', /doymuş/iu],
  ['transFat', /trans/iu],
  ['fat', only('yağ(?:lar)?')],
  ['sugars', only('şeker(?:ler)?')],
  ['carbohydrate', only('karbonhidrat(?:lar)?|karb')],
  ['fiber', only('(?:(?:diyet|besinsel)\\s+)?lif(?:i|ler)?|lif\\P{L}+fibre|fiber')],
  ['protein', only('protein(?:ler)?|prot')],
  ['salt', only('tuz')],
  ['sodium', /sodyum/iu],
];
const nutrientOf = (label) =>
  NUTRIENTS.find(([, re]) => re.test((label ?? '').replace(/İ/g, 'i')))?.[0]; // "PROTEİN"

// rows [["Enerji (kcal)", "413", "21"], ...] → { energyKcal: { per100: 413, ra: 21 }, ... } | null
// per100 = amount in 100 g/ml; ra = % of daily reference intake (only some shops print it)
const AMOUNT = /^[<>~≤]?\s*\d[\d.,]*\s*[a-zµ%]*$/i; // "534", "0,19", "<0,5", "15 g" — not "100 g/ml için"
const normalizeNutrition = (rows) => {
  // Which column is which, from the header row (not a nutrient, mentions RA/%/porsiyon/için). Some shops add a
  // per-portion column ("100 g | 1 porsiyon (25 g) | %RA"): only a column whose header says RA or % is "ra".
  // No header = column 1 is per 100 g, and no ra (better none than a per-portion number shown as a %)
  const header =
    rows.find(
      (r) => !nutrientOf(r[0]) && r.some((h, i) => i > 0 && /\bRA\b|%|porsiyon|için/i.test(h)),
    ) ?? [];
  const raCol = header.findIndex((h, i) => i > 0 && /\bRA\b|%|referans alım/i.test(h));
  const perCol = Math.max(
    1,
    header.findIndex((h, i) => i > 0 && /100/.test(h) && i !== raCol),
  );
  const out = {};
  for (const row of rows) {
    const [label] = row;
    const per100 = row[perCol];
    const ra = raCol > 0 ? row[raCol] : undefined;
    if (row === header || !label || !AMOUNT.test(per100?.trim() ?? '')) continue; // header rows ("Besin Değerleri | 100 g/ml için")
    if (/referans|besin (öğeleri|değerleri)/i.test(label)) continue; // "Enerji ve Besin Öğeleri Referansı | 100": a header, not a nutrient
    const known = nutrientOf(label);
    const key = known in out ? label : (known ?? label); // the main row comes first; a second one ("İlave Şeker") keeps its own name
    out[key] = {
      per100: parseNumber(per100),
      ...(AMOUNT.test(ra?.trim() ?? '') && { ra: parseNumber(ra) }),
    };
  }
  return Object.keys(out).length ? out : null;
};

const isIngredients = (key) => key.toLocaleLowerCase('tr').includes('içindekiler');
// Some shops' text has invisible control characters inside words ("si\x1Dtrik asi\x1Dt" on Migros): they
// break additive matching (E330 missed), so drop them. Tabs/newlines stay (they separate words)
const clean = (s) => s?.replace(/(?!\s)\p{Cc}/gu, '').trim();
// ALL-CAPS label text → normal text, so every label is stored the same way: "ŞEKER, PALM YAĞI, E322" →
// "Şeker, palm yağı, E322" (Turkish lowercase: İ→i, I→ı; E-numbers stay). Mixed-case text is left as written
const unshout = (s) => {
  if (!s || (s.match(/\p{Lu}/gu)?.length ?? 0) <= 4 * (s.match(/\p{Ll}/gu)?.length ?? 0)) return s;
  const t = s.toLocaleLowerCase('tr').replace(/\be(\d{3,4})/g, 'E$1');
  return t.charAt(0).toLocaleUpperCase('tr') + t.slice(1);
};

// Browser output → row for the database. No name or price = layout changed → throw (counted as failed)
// Price = what the page SHOWS; the hidden JSON-LD one only when it shows none (A101's says ₺4,25 for a ₺18,50 item)
const toProduct = (raw) => {
  const prices = (raw.prices.length ? raw.prices : [raw.ldPrice])
    .map(parseNumber)
    .filter((n) => n > 0);
  const name = clean(raw.name);
  if (!name || !prices.length)
    throw new Error('No name or price found - did the page layout change?');
  const ingredientsKey = Object.keys(raw.info).find(isIngredients);
  const info = Object.fromEntries(
    Object.entries(raw.info)
      .filter(([k]) => !isIngredients(k) && !/^(besin|marka$)/i.test(k)) // own columns
      .map(([k, v]) => [k, unshout(clean(v))]),
  );
  const brand = clean(raw.brand || raw.info.Marka) || null;
  return {
    name: cleanName(name, brand, info),
    brand,
    price: Math.min(...prices), // lowest shown (e.g. store-card price)
    currency: raw.currency || 'TRY',
    // Some shops wrap it in quotes and repeat the label: '"İçindekiler : Şeker, ..."' → 'Şeker, ...'
    ingredients: ingredientsKey
      ? unshout(
          clean(raw.info[ingredientsKey]).replace(
            /^["“\s]*(?:[İi]çindekiler\s*:\s*)?|["”\s]+$/gu,
            '',
          ),
        ) || null
      : null,
    info,
    nutrition: normalizeNutrition(raw.nutritionRows),
  };
};

// Open page → product. Some shops draw the price a moment after the page opens: read again until it
// is shown (max 15s). Shops with `tabs` keep label text in tabs (Şok: buttons, with a table of the
// same title) that only exist while open: open each, read again, merge. `trustIngredients: false`: the shop's "İçindekiler" isn't the label's, never used
const readProduct = async (page, { tabs = [], trustIngredients = true, productLink } = {}) => {
  let raw;
  for (const until = Date.now() + 15_000; ; await page.waitForTimeout(500)) {
    raw = await page.evaluate(readPage);
    if ((raw.name && raw.prices.some((p) => parseNumber(p) > 0)) || Date.now() > until) break; // not a ₺0,00 cart total
  }
  for (const name of tabs) {
    const opened = await page
      .getByRole('tab', { name })
      .or(page.getByRole('button', { name }))
      .first()
      .click({ timeout: 5000 })
      .then(() =>
        page
          .getByRole('tabpanel', { name })
          .or(page.getByRole('columnheader', { name }))
          .first()
          .waitFor({ timeout: 5000 }),
      )
      .then(
        () => true,
        () => false,
      );
    if (!opened) continue; // product without that tab: shows up in the missing-fields counts
    const more = await page.evaluate(readPage);
    Object.assign(raw.info, more.info);
    if (!raw.nutritionRows.length) raw.nutritionRows = more.nutritionRows;
  }
  const product = toProduct(raw);
  if (!trustIngredients) product.ingredients = null;
  // Its own shelf, the deepest category ("Dondurma > Buz" → Buz): swaps stay on it. Some shops list the product last
  product.categoryUrl = raw.crumbs.filter((u) => !productLink?.test(u)).at(-1) ?? null;
  return { raw, product };
};

// Fingerprint of everything we track. Same fingerprint = nothing changed = no new history row.
// Keys sorted at every level: the same data in a different order must give the same fingerprint
const sorted = (v) =>
  Array.isArray(v)
    ? v.map(sorted)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, sorted(v[k])]),
        )
      : v;
const contentHash = ({ name, brand, price, currency, ingredients, info, nutrition, imageKey }) =>
  createHash('sha256')
    .update(
      JSON.stringify(
        sorted({ name, brand, price, currency, ingredients, info, nutrition, imageKey }),
      ),
    )
    .digest('hex')
    .slice(0, 16);

// Fingerprint of a label (ingredients, nutrition, other label lines) blind to formatting: case, spaces,
// punctuation and a leading "İçindekiler:" don't count. Same fingerprint = the shop's label text didn't change
const plain = (s) =>
  s &&
  s
    .toLocaleLowerCase('tr')
    .replace(/^\s*içindekiler\s*:?/u, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
const labelHash = ({ ingredients, nutrition, info }) =>
  createHash('sha256')
    .update(
      JSON.stringify(
        sorted({
          ingredients: plain(ingredients),
          nutrition,
          info: Object.fromEntries(Object.entries(info).map(([k, v]) => [plain(k), plain(v)])),
        }),
      ),
    )
    .digest('hex')
    .slice(0, 16);

// Downloads every candidate (all sizes of the main photo, see readPage) and keeps the biggest file
// ponytail: biggest file = highest quality; compare pixel sizes if a site ever pads files
// File type from its first bytes, not the server's label (Migros labels some photos as plain files).
// Anything else (svg icons, placeholders, error pages) → null
const photoType = (b) =>
  b[0] === 0xff && b[1] === 0xd8
    ? 'image/jpeg'
    : b.subarray(0, 4).toString('hex') === '89504e47'
      ? 'image/png'
      : b.subarray(8, 12).toString() === 'WEBP'
        ? 'image/webp'
        : null;
const biggestImage = async (ctx, urls) => {
  let best = null;
  for (const url of urls) {
    const res = await ctx.request.get(url, { failOnStatusCode: false }).catch(() => null);
    const body = res?.ok() ? await res.body() : null;
    await res?.dispose();
    const type = body && photoType(body);
    if (type && (!best || body.length > best.body.length)) best = { body, type };
  }
  return best;
};

// "382 Ürün" / "111 ürün bulundu" somewhere in the element → 382 (waits for it: some shops draw it late).
// Sum = add up all matches (A101 subcategory counts)
const countIn = async (page, selector, re, { sum = false } = {}) => {
  const txt = await page
    .locator(selector)
    .filter({ hasText: re })
    .first()
    .innerText({ timeout: 15_000 })
    .catch(() => '');
  const nums = [...txt.matchAll(new RegExp(re.source, `${re.flags.replace('g', '')}g`))].map((m) =>
    parseNumber(m[1]),
  );
  return nums.length ? (sum ? nums.reduce((a, b) => a + b, 0) : nums[0]) : null;
};

const sleep = (min, max) => new Promise((r) => setTimeout(r, min + Math.random() * (max - min)));

module.exports = {
  BlockedError,
  open,
  collectByPages,
  collectByScroll,
  toProduct,
  unshout,
  readProduct,
  parseNumber,
  normalizeNutrition,
  biggestImage,
  contentHash,
  labelHash,
  countIn,
  sleep,
};
