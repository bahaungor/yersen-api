const AppError = require('../utils/AppError');
const vehicles = require('../models/vehicles');

// ?bodyNo=a&bodyNo=b arrives as an array: treat anything but text as "no filter"
const text = (v) => (typeof v === 'string' ? v : '');
exports.list = async (req, res) => {
  const { bodyNo, assyNo, model } = req.query;
  res.json(await vehicles.list({ bodyNo: text(bodyNo), assyNo: text(assyNo), model: text(model) }));
};

exports.get = async (req, res) => {
  const vehicle = await vehicles.findByBodyNo(req.params.bodyNo);
  if (!vehicle) throw new AppError('Vehicle not found', 404);
  res.json(vehicle);
};

exports.judge = async (req, res) => {
  const judgement = req.body?.judgement;
  if (judgement !== 'OK' && judgement !== 'NG')
    throw new AppError('Judgement must be OK or NG', 400, { code: 'JUDGEMENT_INVALID' });
  const { bodyNo, part } = req.params;
  if (!(await vehicles.judge(bodyNo, part, judgement))) throw new AppError('Inspection not found', 404);
  res.json(await vehicles.findByBodyNo(bodyNo));
};