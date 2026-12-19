// All SQL for the users table. Controllers call these and never touch the database directly:
// Switching database library later (e.g. Prisma) = rewrite this file + db.js, nothing else.
// Returned fields use JS names (passwordHash, not password_hash) so controllers never see column names
const { pool } = require('../utils/db');

// first row, or null when there is none
const one = async (sql, values) => (await pool.query(sql, values)).rows[0] ?? null;

// → { id, name } | null
exports.findById = (id) => one('SELECT id, name FROM users WHERE id = $1', [id]);

// OPTION #2: Email Code
// First login creates the user (name = given). Later logins return same row → { id, name }
exports.findOrCreate = (email, name) =>
  one(`INSERT INTO users (email, name) VALUES ($1, $2) ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email RETURNING id, name`, [email, name]);