// Can this domain receive email? Same lookup real mail servers do (RFC 5321 §5.1):
// mail server records first; none at all → the domain's own address (old/cheap hosting setups)
// Catches typos like gmial.con and made-up domains. Can't prove the mailbox itself exists
// Usage: if (!(await hasMailServer(email))) throw new AppError(...)
const { resolve4, resolveMx } = require('node:dns/promises');

const MISSING = ['ENOTFOUND', 'ENODATA'];

const hasMailServer = async (email) => {
  const domain = email.split('@')[1];
  try {
    const records = await resolveMx(domain);
    return records.some((r) => r.exchange && r.exchange !== '.'); // only "." = domain says it takes no mail
  } catch (err) {
    if (!MISSING.includes(err.code)) return true; // DNS itself failing: let it through, don't lose a real user
  }
  try {
    return (await resolve4(domain)).length > 0;   // No mail records: mail goes to the domain's address
  } catch (err) {
    return !MISSING.includes(err.code);
  }
};

module.exports = { hasMailServer };