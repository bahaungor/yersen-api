// Every shop = one file in this folder (carrefoursa.js → shop id "carrefoursa"). Add a file = add a shop;
// the scraper job and GET /shops both read this list. Ids are stored with each product: never rename a file
const { readdirSync } = require('node:fs');

module.exports = Object.fromEntries(
  readdirSync(__dirname)
    .filter((f) => /^[a-z0-9]+\.js$/.test(f) && f !== 'common.js' && f !== 'index.js') // tests have a 2nd dot
    .map((f) => [f.slice(0, -3), { source: f.slice(0, -3), ...require(`./${f}`) }]),
);
