// Public product catalog (filled monthly by src/jobs/scrape.js). No login. Messages are Turkish: users see them.
const AppError = require('../utils/AppError');
const products = require('../models/products');
const { CONTACT_TO, FILES_URL } = require('../utils/config');
const { codesOf, detect, labelOf, PALM } = require('../utils/additives');
const { sendMail } = require('../utils/mailer');
const { isHuman } = require('../utils/turnstile');

const PAGE_SIZE = 50;
const MAX_PAGE = 10; // = 500 products, the website stops there too: nobody copies the whole catalog page by page

// ?q=a&q=b arrives as an array: treat anything but text as "no filter"
const text = (v) => (typeof v === 'string' ? v.trim() : '');

// ?avoid=palm,lezzet → every code in those groups
const avoidOf = (req) => codesOf(text(req.query.avoid).split(','));

// The codes a product holds from the list → "2 katkı maddesi", "Palm yağı + 2 katkı" (short: must fit a card on a
// phone), '' = none, null = no ingredient list. The browser never gets the codes
const holds = (codes) => {
  if (!codes?.length) return codes && '';
  const n = codes.filter((c) => c !== PALM).length;
  if (n === codes.length) return `${n} katkı maddesi`;
  return n ? `Palm yağı + ${n} katkı` : 'Palm yağı';
};

// ids are numbers: anything else can't exist (and would crash the SQL cast)
const isId = (id) => /^\d{1,18}$/.test(id);
const notFound = () => new AppError('Ürün bulunamadı', 404, { code: 'PRODUCT_NOT_FOUND' }); // code = message is for users

// Database row → what the browser gets: price as { amount, currency }, full image link instead of the bucket key
const money = (price, currency) => (price === null ? null : { amount: price, currency });
const present = ({ price, currency, imageKey, avoided, ...rest }) => ({
  ...rest,
  avoided: holds(avoided),
  price: money(price, currency),
  imageUrl: imageKey ? `${FILES_URL}/${imageKey}` : null,
});

// GET /api/v1/products?q=cips&shop=migros&page=2&avoid=lezzet,palm&hide=1 → { items, hasMore }
// items[].avoided = what it holds from your list (see holds). price/shop = cheapest shop.
// One extra row fetched = "is there a next page?" without counting the whole table
exports.list = async (req, res) => {
  const page = Math.min(MAX_PAGE, Math.max(1, Number.parseInt(text(req.query.page), 10) || 1));
  const rows = await products.list({
    q: text(req.query.q).slice(0, 100),
    shop: text(req.query.shop),
    avoid: avoidOf(req),
    hide: req.query.hide === '1',
    limit: PAGE_SIZE + 1,
    offset: (page - 1) * PAGE_SIZE,
  });
  res.json({ items: rows.slice(0, PAGE_SIZE).map(present), hasMore: rows.length > PAGE_SIZE });
};

// GET /api/v1/products/:id?avoid=palm → product + listings (every shop selling it, cheapest first)
// + found (names of what it holds from your list) + spans (where they sit in `ingredients`, to underline)
// + swap (most similar product with none of your list; only when this one has some)
// + history (label versions, newest first; changed = a shop changed its label) | 404
exports.get = async (req, res) => {
  const avoid = avoidOf(req);
  const { detected: _, ...product } =
    (isId(req.params.id) && (await products.findById(req.params.id, avoid))) || {};
  if (!product.id) throw notFound();
  const swap = product.avoided?.length ? await products.findSwap(product.id, avoid) : null;
  res.json({
    ...present(product),
    found: product.avoided?.map(labelOf) ?? [],
    spans: detect(product.ingredients)
      .spans.filter((s) => avoid.includes(s.code))
      .map(({ start, end }) => ({ start, end })),
    // no shop page links on our site: the address is only for the error report email. A shop listing the same
    // product twice (A101 does) shows once, with its cheapest price (listings come cheapest first)
    listings: product.listings
      .filter((l, i, all) => all.findIndex((x) => x.shop === l.shop) === i)
      .map(({ shop, price, currency }) => ({ shop, price: money(price, currency) })),
    swap: swap && present(swap),
  });
};

// POST /api/v1/products/:id/report { message, cf-turnstile-response } → 204. "Report a mistake" on the product page → our inbox.
// Acting on these fast matters: a wrong "contains" is the biggest legal risk we have
exports.report = async (req, res) => {
  // First: bots stop here, before any lookup or email
  if (!(await isHuman(req.body?.['cf-turnstile-response'])))
    throw new AppError('Güvenlik kontrolü tamamlanamadı. Birkaç saniye sonra tekrar dene.', 403, {
      code: 'BOT_CHECK_FAILED',
    });
  const product = isId(req.params.id) && (await products.findById(req.params.id));
  if (!product) throw notFound();
  const message = text(req.body?.message);
  if (!message) throw new AppError('Hatayı kısaca yaz', 400, { code: 'FIELD_REQUIRED' });
  if (message.length > 1000)
    throw new AppError('Mesaj çok uzun (en fazla 1000 karakter)', 400, { code: 'FIELD_TOO_LONG' });
  await sendMail({
    to: CONTACT_TO,
    subject: `Hata bildirimi: ${product.name}`,
    text: [
      `Ürün: ${product.name} (#${product.id})`,
      ...product.listings.map((l) => `${l.shop}: ${l.url}`),
      `Bulunanlar: ${product.detected?.join(', ') || '-'}`,
      `İstek no: ${req.id}`,
      '',
      'İçindekiler:',
      product.ingredients ?? '-',
      '',
      'Bildirim:',
      message,
    ].join('\n'),
  });
  res.status(204).end();
};
