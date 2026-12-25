// Public product catalog (filled monthly by src/jobs/scrape.js). Reads only, no login.
const AppError = require('../utils/AppError');
const products = require('../models/products');
const { FILES_URL } = require('../utils/config');

const PAGE_SIZE = 50;
const MAX_PAGE = 1000; // a huge ?page= would overflow the database's OFFSET

// ?q=a&q=b arrives as an array: treat anything but text as "no filter"
const text = (v) => (typeof v === 'string' ? v.trim() : '');

// Database row → what the browser gets: price as { amount, currency }, full image link instead of the bucket key
const present = ({ price, currency, imageKey, ...rest }) => ({
  ...rest,
  price: price === null ? null : { amount: price, currency },
  imageUrl: imageKey ? `${FILES_URL}/${imageKey}` : null,
});

// GET /api/v1/products?q=cips&shop=migros&page=2 → { items, hasMore }
// One extra row fetched = "is there a next page?" without counting the whole table
exports.list = async (req, res) => {
  const page = Math.min(MAX_PAGE, Math.max(1, Number.parseInt(text(req.query.page), 10) || 1));
  const rows = await products.list({
    q: text(req.query.q).slice(0, 100),
    shop: text(req.query.shop),
    limit: PAGE_SIZE + 1,
    offset: (page - 1) * PAGE_SIZE,
  });
  res.json({ items: rows.slice(0, PAGE_SIZE).map(present), hasMore: rows.length > PAGE_SIZE });
};

// GET /api/v1/products/:id → product + history (newest first) | 404
exports.get = async (req, res) => {
  // ids are numbers: anything else can't exist (and would crash the SQL cast)
  const product = /^\d{1,18}$/.test(req.params.id) && (await products.findById(req.params.id));
  if (!product) throw new AppError('Product not found', 404, { code: 'PRODUCT_NOT_FOUND' }); // code = message is for users
  res.json({ ...present(product), history: product.history.map(present) });
};
