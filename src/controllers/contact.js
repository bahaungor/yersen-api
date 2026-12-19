// POST /api/contact { name, email, company?, message } → 204.
const AppError = require('../utils/AppError');
const { CONTACT_TO } = require('../utils/config');
const { sendMail } = require('../utils/mailer');
const { readEmail } = require('./auth');
const { hasMailServer } = require('../utils/hasMailServer');
const { isHuman } = require('../utils/turnstile');

// Trimmed text, max length. oneLine: it goes in the subject, so no line breaks
const read = (body, key, label, max, { required = true, oneLine = false } = {}) => {
  let value = typeof body?.[key] === 'string' ? body[key].trim() : '';
  if (oneLine) value = value.replace(/\s+/g, ' ');
  if (required && !value) throw new AppError(`${label} is required`, 400, { code: 'FIELD_REQUIRED' });
  if (value.length > max) throw new AppError(`${label} is too long (max ${max} characters)`, 400, { code: 'FIELD_TOO_LONG' });
  return value;
};

exports.send = async (req, res) => {
  // First: bots stop here, before any lookup or email
  if (!(await isHuman(req.body?.['cf-turnstile-response'])))
    throw new AppError('The security check failed. Please try again.', 403, { code: 'BOT_CHECK_FAILED' });
  const name = read(req.body, 'name', 'Name', 100, { oneLine: true });
  const email = readEmail(req.body);
  if (!(await hasMailServer(email))) throw new AppError("This email address can't receive mail. Check it for typos.", 400, { code: 'EMAIL_UNREACHABLE' });
  const company = read(req.body, 'company', 'Company', 100, { required: false, oneLine: true });
  const message = read(req.body, 'message', 'Message', 5000);
  await sendMail({
    to: CONTACT_TO,
    replyTo: { name, address: email }, // "Reply" in your inbox goes straight to them
    subject: `Demo request: ${company ? `${name}, ${company}` : name}`,
    text: [
      `Name: ${name}`,
      `Email: ${email}`,
      `Company: ${company || '-'}`,
      '',
      'Message:',
      message,
    ].join('\n'),
  });
  res.status(204).end();
};