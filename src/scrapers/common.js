// Shared scraping for ALL shops. Shop files (carrefoursa.js, migros.js, a101.js) only list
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
    .getByRole('button', { name: /^reddet$/i })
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
  const PRICE = /₺\s*\d[\d.]*,\d{2}|\d[\d.]*,\d{2}\s*(?:TL|₺)/g;
  //    Score = levels up to where the price's branch meets the title's × 1000 + how many blocks apart they sit
  const chain = []; // title, its parent, grandparent...
  for (let el = h1; el; el = el.parentElement) chain.push(el);
  const index = (el) => Array.prototype.indexOf.call(el.parentElement?.children ?? [], el);
  let prices = [];
  let best = Infinity;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walker.nextNode());) {
    const found = n.nodeValue.match(PRICE);
    if (!found || n.parentElement.closest('script,style,noscript')) continue;
    let branch = n.parentElement; // walk up until the next step is a title ancestor
    while (branch.parentElement && !chain.includes(branch.parentElement))
      branch = branch.parentElement;
    const up = chain.indexOf(branch.parentElement); // -1 = no title on the page
    const score =
      up < 0
        ? Infinity
        : up * 1000 + (up === 0 ? 0 : Math.abs(index(branch) - index(chain[up - 1])));
    if (score < best) [best, prices] = [score, []];
    if (score === best) prices.push(...found);
  }

  // 3) Brand: JSON-LD → brand page link (/marka/, /markalar/) → "Marka: X"
  const brand =
    (typeof ld?.brand === 'string' ? ld.brand : ld?.brand?.name) ||
    text(
      [...document.querySelectorAll('a[href]')].find(
        (a) =>
          /\/markalar?\//i.test(a.getAttribute('href')) || /^Marka\b/i.test(text(a.parentElement)),
      ),
    ) ||
    null;

  // 4) Image candidates = sizes of the MAIN photo only: the first JSON-LD image, og:image (the share picture)
  //    and the FIRST <img> whose alt holds the name (+srcset, lazy/zoom data-*, wrapping link).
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
    ? [...document.querySelectorAll('img')].find((i) => i.alt?.includes(name))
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

  // 6) Nutrition: the table that mentions "Enerji" — raw cell texts, cleaned up in Node
  const table = [...document.querySelectorAll('table')].find((t) => /enerji/i.test(t.textContent));
  const nutritionRows = table ? [...table.rows].map((tr) => [...tr.cells].map(text)) : [];

  return {
    name,
    brand,
    ldPrice: offer?.price ?? offer?.lowPrice ?? null,
    currency: offer?.priceCurrency || null,
    prices,
    imageUrls: [...imageUrls],
    info,
    nutritionRows,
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

// Shops word nutrients differently ("Şekerler (g)", "Şeker(g)") → one key per nutrient, so shops compare.
// ORDER MATTERS: specific before general (saturated fat before fat). Unknown rows keep their own label.
const NUTRIENTS = [
  ['energyKcal', /enerji.*kcal/iu],
  ['energyKj', /enerji.*kj/iu],
  ['saturatedFat', /doymuş/iu],
  ['transFat', /trans/iu],
  ['fat', /yağ/iu],
  ['sugars', /şeker/iu],
  ['carbohydrate', /karbonhidrat/iu],
  ['fiber', /lif/iu],
  ['protein', /protein/iu],
  ['salt', /tuz/iu],
  ['sodium', /sodyum/iu],
];

// rows [["Enerji (kcal)", "413", "21"], ...] → { energyKcal: { per100: 413, ra: 21 }, ... } | null
// per100 = amount in 100 g/ml; ra = % of daily reference intake (only some shops print it)
const AMOUNT = /^[<>~≤]?\s*\d[\d.,]*\s*[a-zµ%]*$/i; // "534", "0,19", "<0,5", "15 g" — not "100 g/ml için"
const normalizeNutrition = (rows) => {
  // Which column is which, from the header row (not a nutrient, mentions RA/%/porsiyon/için). Some shops add a
  // per-portion column ("100 g | 1 porsiyon (25 g) | %RA"): only a column whose header says RA or % is "ra".
  // No header = column 1 is per 100 g, and no ra (better none than a per-portion number shown as a %)
  const isNutrient = (label) => NUTRIENTS.some(([, re]) => re.test(label ?? ''));
  const header =
    rows.find(
      (r) => !isNutrient(r[0]) && r.some((h, i) => i > 0 && /\bRA\b|%|porsiyon|için/i.test(h)),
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
    const key = NUTRIENTS.find(([, re]) => re.test(label))?.[0] ?? label;
    out[key] = {
      per100: parseNumber(per100),
      ...(AMOUNT.test(ra?.trim() ?? '') && { ra: parseNumber(ra) }),
    };
  }
  return Object.keys(out).length ? out : null;
};

const isIngredients = (key) => key.toLocaleLowerCase('tr').includes('içindekiler');

// Browser output → row for the database. No name or price = layout changed → throw (counted as failed)
const toProduct = (raw) => {
  const prices = [raw.ldPrice, ...raw.prices].map(parseNumber).filter((n) => n > 0);
  const name = raw.name?.trim();
  if (!name || !prices.length)
    throw new Error('No name or price found - did the page layout change?');
  const ingredientsKey = Object.keys(raw.info).find(isIngredients);
  const info = Object.fromEntries(
    Object.entries(raw.info).filter(([k]) => !isIngredients(k) && !/^besin/i.test(k)), // own columns
  );
  return {
    name,
    brand: raw.brand?.trim() || null,
    price: Math.min(...prices), // lowest shown (e.g. store-card price)
    currency: raw.currency || 'TRY',
    ingredients: ingredientsKey ? raw.info[ingredientsKey] : null,
    info,
    nutrition: normalizeNutrition(raw.nutritionRows),
  };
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

// Downloads every candidate (all sizes of the main photo, see readPage) and keeps the biggest file
// ponytail: biggest file = highest quality; compare pixel sizes if a site ever pads files
const biggestImage = async (ctx, urls) => {
  let best = null;
  for (const url of urls) {
    const res = await ctx.request.get(url, { failOnStatusCode: false }).catch(() => null);
    const type = (res?.headers()['content-type'] || '').split(';')[0];
    if (!res?.ok() || !type.startsWith('image/') || type.includes('svg')) continue; // svg = icons/placeholders
    const body = await res.body();
    if (!best || body.length > best.body.length) best = { body, type };
  }
  return best;
};

// "382 Ürün" / "111 ürün bulundu" somewhere in the element → 382. Sum = add up all matches (A101 subcategory counts)
const countIn = async (page, selector, re, { sum = false } = {}) => {
  const txt = await page
    .locator(selector)
    .first()
    .innerText({ timeout: 5000 })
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
  readPage,
  toProduct,
  parseNumber,
  normalizeNutrition,
  biggestImage,
  contentHash,
  countIn,
  sleep,
};
