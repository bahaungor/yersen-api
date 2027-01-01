// POST /api/v1/contact { name, email, message } → 204. The contact page → our inbox. Messages are Turkish: users see them
const AppError = require('../utils/AppError');
const { CONTACT_TO } = require('../utils/config');
const { sendMail } = require('../utils/mailer');
const { readEmail } = require('./auth');
const { hasMailServer } = require('../utils/hasMailServer');

// Trimmed text, max length
const read = (body, key, label, max) => {
  const value = typeof body?.[key] === 'string' ? body[key].trim() : '';
  if (!value) throw new AppError(`${label} boş olamaz`, 400, { code: 'FIELD_REQUIRED' });
  if (value.length > max)
    throw new AppError(`${label} çok uzun (en fazla ${max} karakter)`, 400, {
      code: 'FIELD_TOO_LONG',
    });
  return value;
};

exports.send = async (req, res) => {
  const name = read(req.body, 'name', 'Ad', 100).replace(/\s+/g, ' '); // goes in the subject: no line breaks
  const email = readEmail(req.body);
  const message = read(req.body, 'message', 'Mesaj', 5000);
  if (!(await hasMailServer(email)))
    throw new AppError('Bu e-posta adresine ulaşılamıyor. Yazımını kontrol et.', 400, {
      code: 'EMAIL_UNREACHABLE',
    });
  await sendMail({
    to: CONTACT_TO,
    replyTo: { name, address: email }, // "Reply" in your inbox goes straight to them
    subject: `İletişim: ${name}`,
    text: `Ad: ${name}\nE-posta: ${email}\n\n${message}`,
  });
  res.status(204).end();
};
