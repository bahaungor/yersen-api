// CREATE ROUTER VIA FACTORY (see utils/router.js)
const { createRouter } = require('../utils/router');
const router = createRouter();

// IMPORT UTILS/CONTROLLERS/MIDDLEWARES
const { limit } = require('../utils/rateLimit');
const { requireLogin } = require('../middlewares/requireLogin');
const { logout, me } = require('../controllers/auth');
const emailCode = require('../controllers/emailCodeAuth');

router.get('/auth/me', requireLogin, me);
router.post('/auth/logout', logout);

// LOGIN OPTION #2: Email Code
router.post(
  '/auth/email-code',
  limit({ name: 'code-send-ip', minutes: 15, max: 100 }),            // one IP, many inboxes (loose: an office shares one IP)
  limit({ name: 'code-send', minutes: 15, max: 5, by: 'email' }),    // don't flood one inbox
  emailCode.sendCode,
);
// /verify and /check both reveal if a code is right → ONE shared count of wrong guesses
const codeGuessLimits = [
  limit({ name: 'code-guess-ip', minutes: 15, max: 100 }), // one IP, many accounts
  // per EMAIL, not IP: guessing from many IPs still gets only 5 wrong codes a day
  limit({ name: 'code-guess-day', minutes: 1440, max: 5, by: 'email', onlyFailures: true }), // Max 5 wrong guess/day per email
];
router.post('/auth/email-code/verify', ...codeGuessLimits, emailCode.verifyCode);
router.post('/auth/email-code/check', ...codeGuessLimits, emailCode.checkCode);

module.exports = router;