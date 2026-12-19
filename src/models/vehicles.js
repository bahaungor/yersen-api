const { pool } = require('../utils/db');

// one row per vehicle, counts computed from its inspections
const LIST = `
  SELECT v.id, v.body_no AS "bodyNo", v.assy_no AS "assyNo", v.model,
         v.cvqs_error_count AS "cvqsErrorCount",
         count(i.part)::int AS "inspectionCount",
         (count(*) FILTER (WHERE i.judgement = 'NG'))::int AS "ngCount"
  FROM vehicles v LEFT JOIN inspections i ON i.vehicle_id = v.id`;

// "contains", ignores case; '' = no filter
// ponytail: no paging, add LIMIT/OFFSET when the list gets big
exports.list = async ({ bodyNo, assyNo, model }) =>
  (await pool.query(
    `${LIST} WHERE v.body_no ILIKE '%' || $1 || '%' AND v.assy_no ILIKE '%' || $2 || '%'
       AND v.model ILIKE '%' || $3 || '%' GROUP BY v.id ORDER BY v.id DESC`,
    [bodyNo, assyNo, model],
  )).rows;

// → vehicle + inspections + prev/next body numbers | null
exports.findByBodyNo = async (bodyNo) => {
  const vehicle = (await pool.query(`${LIST} WHERE v.body_no = $1 GROUP BY v.id`, [bodyNo])).rows[0];
  if (!vehicle) return null;
  const [inspections, nav] = await Promise.all([
    pool.query('SELECT part, std, pred, judgement FROM inspections WHERE vehicle_id = $1 ORDER BY part', [vehicle.id]),
    pool.query(`SELECT
      (SELECT body_no FROM vehicles WHERE id < $1 ORDER BY id DESC LIMIT 1) AS "prevBodyNo",
      (SELECT body_no FROM vehicles WHERE id > $1 ORDER BY id LIMIT 1) AS "nextBodyNo"`, [vehicle.id]),
  ]);
  return { ...vehicle, inspections: inspections.rows, ...nav.rows[0] };
};

// → true if that vehicle has that part
exports.judge = async (bodyNo, part, judgement) =>
  (await pool.query(
    `UPDATE inspections i SET judgement = $3 FROM vehicles v
     WHERE v.id = i.vehicle_id AND v.body_no = $1 AND i.part = $2`,
    [bodyNo, part, judgement],
  )).rowCount > 0;