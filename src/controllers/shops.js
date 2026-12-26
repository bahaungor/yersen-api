// GET /api/v1/shops → { a101: 'A101', carrefoursa: 'CarrefourSA', ... } (id → name shown on screen)
const shops = Object.fromEntries(Object.entries(require('../scrapers')).map(([id, s]) => [id, s.name]));

exports.list = (req, res) => {
  res.set('Cache-Control', 'public, max-age=3600').json(shops);
};
