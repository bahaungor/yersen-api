const { createRouter } = require('../utils/router');
const router = createRouter();

// ALWAYS IMPORT requireLogin MIDDLEWARE TO ROUTES, NOT IN APP.JS
// requireLogin is listed on each one (Express route-level middleware)
// Otherwise Unknown URLs get 'logged in or not', not unknownEndpoint 404
const { requireLogin } = require('../middlewares/requireLogin');

// IMPORT UTILS/CONTROLLERS/MIDDLEWARES
const { getUser } = require('../controllers/example');
const settings = require('../controllers/settings');
const vehicles = require('../controllers/vehicles');
const products = require('../controllers/products');

// CREATE ROUTES TO CALL FUNCTIONS ON CERTAIN REQUESTS
router.get('/example/:id', getUser);

router.get('/settings', requireLogin, settings.list);
router.post('/settings', requireLogin, settings.create);
router.patch('/settings/:id', requireLogin, settings.update);
router.delete('/settings/:id', requireLogin, settings.remove);
router.get('/vehicles', requireLogin, vehicles.list);

router.get('/vehicles/:bodyNo', requireLogin, vehicles.get);
router.patch('/vehicles/:bodyNo/inspections/:part', requireLogin, vehicles.judge);

// Public catalog: no login (reads only)
router.get('/products', products.list);
router.get('/products/:id', products.get);

// EXPORT ROUTER
module.exports = router;