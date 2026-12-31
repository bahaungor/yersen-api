// GET /api/v1/additives → the groups people can avoid: their texts (utils/groups.json) + more = how many additives
// the group has besides the ones named in `hint`. Which ones, and how we find them, stays on the server
// (utils/additives.js). Changes only on deploy
const { GROUPS } = require('../utils/additives');
const groups = require('../utils/groups.json').map((g) => {
  const size = GROUPS.find(({ id }) => id === g.id).codes.filter((c) => c !== g.id).length;
  return { ...g, more: Math.max(0, size - g.hint.split(',').length) };
});

exports.list = (req, res) => res.set('Cache-Control', 'public, max-age=3600').json(groups);
