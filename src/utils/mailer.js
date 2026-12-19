// Sends email. Usage: await sendMail({ to, subject, text })
const nodemailer = require('nodemailer');
const { ENVIRONMENT, MAIL_FROM, SMTP_URL } = require('./config');
const { logger } = require('./logger');

const transport = SMTP_URL ? nodemailer.createTransport(SMTP_URL) : null;

exports.sendMail = async (mail) => {
  if (transport) 
    return transport.sendMail({ from: MAIL_FROM, ...mail });

  // dev without SMTP: write it to the log so you can use the link/code.
  if (ENVIRONMENT === 'development') 
    return logger.info({ 'event.name': 'mail.dev', 'mail.to': mail.to }, mail.text);

  throw new Error('SMTP_URL is not set');
};