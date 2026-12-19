const { pool } = require('../utils/db');

const COLS = 'id, part_name AS "partName", camera, cvqs_code AS "cvqsCode"';

exports.list = async () =>
  (await pool.query(`SELECT ${COLS} FROM settings ORDER BY part_name`)).rows;

exports.create = async ({ partName, camera, cvqsCode }) =>
  (await pool.query(
    `INSERT INTO settings (part_name, camera, cvqs_code) VALUES ($1, $2, $3) RETURNING ${COLS}`,
    [partName, camera, cvqsCode],
  )).rows[0];

// missing fields (undefined → NULL) keep their old value. → setting | null
exports.update = async (id, { partName, camera, cvqsCode }) =>
  (await pool.query(
    `UPDATE settings SET part_name = coalesce($2, part_name), camera = coalesce($3, camera),
       cvqs_code = coalesce($4, cvqs_code) WHERE id = $1 RETURNING ${COLS}`,
    [id, partName, camera, cvqsCode],
  )).rows[0] ?? null;

// → true if it existed
exports.remove = async (id) =>
  (await pool.query('DELETE FROM settings WHERE id = $1', [id])).rowCount > 0;