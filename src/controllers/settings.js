const AppError = require('../utils/AppError');
const settings = require('../models/settings');

const LABELS = { partName: 'Part name', camera: 'Camera', cvqsCode: 'CVQS code' };

// only known fields, each non-empty text. partial = update (missing fields allowed)
const read = (body, partial = false) => {
  const out = {};
  for (const [field, label] of Object.entries(LABELS)) {
    const value = body?.[field];
    if (value === undefined && partial) continue;
    if (typeof value !== 'string' || !value.trim())
      throw new AppError(`${label} is required`, 400, { code: 'FIELD_REQUIRED' });
    out[field] = value.trim();
  }
  return out;
};

// ids are numbers: anything else can't exist (and would crash the SQL cast)
const idOf = (req) => {
  if (!/^\d{1,18}$/.test(req.params.id)) throw new AppError('Setting not found', 404);
  return req.params.id;
};

// database's "already exists" → a message the user can act on
const taken = (err) => {
  if (err.code === '23505') throw new AppError('Part name already exists', 409, { code: 'PART_NAME_TAKEN' });
  throw err;
};

exports.list = async (req, res) => res.json(await settings.list());

exports.create = async (req, res) =>
  res.status(201).json(await settings.create(read(req.body)).catch(taken));

exports.update = async (req, res) => {
  const setting = await settings.update(idOf(req), read(req.body, true)).catch(taken);
  if (!setting) throw new AppError('Setting not found', 404);
  res.json(setting);
};

exports.remove = async (req, res) => {
  if (!(await settings.remove(idOf(req)))) throw new AppError('Setting not found', 404);
  res.status(204).end();
};