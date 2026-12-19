// OPTION #2: Email Code — enter your email, get a 6-digit code, type it in
const { createHmac, randomInt, timingSafeEqual } = require('node:crypto');
const AppError = require('../utils/AppError');
const { SESSION_SECRET } = require('../utils/config');
const users = require('../models/users');
const { sendMail } = require('../utils/mailer');
const { startSession } = require('../utils/sessions');
const { KEY_PREFIX, valkey } = require('../utils/valkey');
const { publicUser, readEmail } = require('./auth');
const { hasMailServer } = require('../utils/hasMailServer');

const CODE_TTL_SECONDS = 600; // a code works for 10 minutes
const LOGIN_URL = 'https://aspire.greenide.com/login';
const codeKey = (email) => `${KEY_PREFIX}code:${email}`;

// Stored as a keyed hash: someone who can read Valkey can't recover or try codes without SESSION_SECRET
const hashCode = (email, code) => createHmac('sha256', SESSION_SECRET).update(`${email}:${code}`).digest();

const loginEmailHtml = (code, link) => `<!doctype html>
<html><body style="margin:0;background:#fff;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#141413">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:48px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:440px;text-align:center">
<tr><td style="font-size:22px;font-weight:700;letter-spacing:1px;padding-bottom:40px">Yersen</td></tr>
<tr><td style="font-size:28px;font-weight:700;padding-bottom:12px">Sign in to Yersen</td></tr>
<tr><td style="font-size:16px;line-height:1.5;padding-bottom:24px">Enter this code to finish signing in. It expires in 10 minutes.</td></tr>
<tr><td style="font-size:36px;font-weight:700;letter-spacing:8px;font-family:Menlo,Consolas,monospace;padding-bottom:24px">${code}</td></tr>
<tr><td style="padding-bottom:40px"><a href="${link}" style="display:inline-block;background:#141413;color:#fff;text-decoration:none;font-size:16px;font-weight:600;padding:14px 32px;border-radius:8px">Sign in</a></td></tr>
<tr><td style="font-size:13px;color:#6b6b6b;line-height:1.6">If you didn't request this email, you can safely ignore it.</td></tr>
</table></td></tr></table></body></html>`;

// POST /api/auth/email-code { email } → 204. Same answer for new and existing emails
exports.sendCode = async (req, res) => {
  const email = readEmail(req.body);
  if (!(await hasMailServer(email))) throw new AppError("This email address can't receive mail. Check it for typos.", 400, { code: 'EMAIL_UNREACHABLE' });

  // Crypto-random 6 digits. NEVER Math.random()
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');

  // a new code replaces the old one
  await valkey.set(codeKey(email), hashCode(email, code).toString('hex'), { EX: CODE_TTL_SECONDS });
  const link = `${LOGIN_URL}?email=${encodeURIComponent(email)}&code=${code}`;
  await sendMail({
    to: email,
    subject: `Your login code: ${code}`,
    text: `Your login code is ${code}. It works for 10 minutes.\n\nOr sign in here: ${link}\n\nDidn't ask for this? Ignore this email.`,
    html: loginEmailHtml(code, link),
  });
  res.status(204).end();
};

// true = right code for this email and not used yet
const codeMatches = async (email, code) => {
  const stored = await valkey.get(codeKey(email));
  const given = hashCode(email, typeof code === 'string' ? code.trim() : '');
  // timingSafeEqual: comparing takes the same time however many characters match
  return Boolean(stored) && timingSafeEqual(Buffer.from(stored, 'hex'), given);
};

// POST /api/auth/email-code/check { email, code } → 204 | 401 CODE_INVALID. Does NOT log in.
// It tells if a code is right, just like verify → must sit behind the SAME 5-wrong-codes limit
exports.checkCode = async (req, res) => {
  const email = readEmail(req.body);
  if (!(await codeMatches(email, req.body.code)))
    throw new AppError('This link has expired', 401, { code: 'CODE_INVALID' });
  res.status(204).end();
};

// POST /api/auth/email-code/verify { email, code } → 200 user (logged in) | 400 | 401 CODE_INVALID
// Guessing is stopped by the route's limit: 5 wrong codes per email per 10 minutes
exports.verifyCode = async (req, res) => {
  const email = readEmail(req.body);

  // del returns 0 if another request already used this code → only one login per code
  if (!(await codeMatches(email, req.body.code)) || !(await valkey.del(codeKey(email))))
    throw new AppError('Wrong or expired code', 401, { code: 'CODE_INVALID' });

  // first login = new account (name = the part before @); later logins = the same user
  const user = await users.findOrCreate(email, email.split('@')[0]);

  await startSession(req, user.id);
  res.json(publicUser(user));
};