const { createRouter } = require('../utils/router');
const { limit } = require('../utils/rateLimit');
const { requireHuman } = require('../utils/turnstile');
const contact = require('../controllers/contact');

const router = createRouter();

// 5 per IP per hour
router.post(
  '/contact',
  limit({ name: 'contact', minutes: 60, max: 5 }),
  requireHuman,
  contact.send,
);

module.exports = router;
