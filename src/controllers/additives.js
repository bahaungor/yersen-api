// GET /api/v1/additives → { groups, names }: the one-tap groups and every code's Turkish name.
// Same list the scraper uses (utils/additives.js), so screen and data never disagree. Changes only on deploy
const { GROUPS, NAMES } = require('../utils/additives');

exports.list = (req, res) => res.set('Cache-Control', 'public, max-age=3600').json({ groups: GROUPS, names: NAMES });
