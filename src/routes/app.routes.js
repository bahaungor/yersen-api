const { createRouter } = require('../utils/router');
const router = createRouter();

// ALWAYS IMPORT requireLogin MIDDLEWARE TO ROUTES, NOT IN APP.JS
// requireLogin is listed on each one (Express route-level middleware)
// Otherwise Unknown URLs get 'logged in or not', not unknownEndpoint 404
// Usage → router.patch('/settings/:id', requireLogin, settings.update);
// const { requireLogin } = require('../middlewares/requireLogin');

// IMPORT UTILS/CONTROLLERS/MIDDLEWARES
const products = require('../controllers/products');
const additives = require('../controllers/additives');
const preferences = require('../controllers/preferences');
const shops = require('../controllers/shops');
const { limit } = require('../utils/rateLimit');
const { requireHuman } = require('../utils/turnstile');

// CREATE ROUTES TO CALL FUNCTIONS ON CERTAIN REQUESTS
// Public catalog: no login
const browse = limit({ name: 'products', minutes: 10, max: 300 }); // per IP, list and product pages together
router.get('/products', browse, products.list);
router.get('/products/:id', browse, products.get);
router.post(
  '/products/:id/report',
  limit({ name: 'product-report', minutes: 60, max: 5 }),
  requireHuman,
  products.report,
); // 5 per IP per hour
router.get('/additives', additives.list);
router.put('/preferences', preferences.save);
router.get('/shops', shops.list);

// EXPORT ROUTER
module.exports = router;
