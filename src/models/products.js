// All SQL for products + product_versions (filled by src/jobs/scrape.js). See migrations/004 for the model.
const { pool } = require('../utils/db');

// → Set of the shop's product numbers saved in the last `hours`. A retried job skips them (resumes).
// By number, not URL: one product can show up under several category addresses (A101)
exports.scrapedSince = async (source, hours) =>
  new Set(
    (await pool.query(
      'SELECT source_id FROM products WHERE source = $1 AND scraped_at > now() - make_interval(hours => $2)',
      [source, hours],
    )).rows.map((r) => r.source_id),
  );

// → { contentHash, imageKey } of the stored current state | null (new product)
exports.current = async (source, sourceId) =>
  (await pool.query(
    'SELECT content_hash AS "contentHash", image_key AS "imageKey" FROM products WHERE source = $1 AND source_id = $2',
    [source, sourceId],
  )).rows[0] ?? null;

// Save the current state + history in ONE transaction (both or neither).
// Same contentHash as stored → only "seen again" timestamps move. Different → new version row.
// → true if a new version was added
exports.save = async (p) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // old hash read inside the transaction, row locked: the comparison can't race another writer
    const old = (await client.query(
      'SELECT content_hash FROM products WHERE source = $1 AND source_id = $2 FOR UPDATE',
      [p.source, p.sourceId],
    )).rows[0];
    const { id } = (await client.query(
      `INSERT INTO products (source, source_id, url, category_url, name, brand, price, currency, ingredients, info, nutrition, image_key, content_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       ON CONFLICT (source, source_id) DO UPDATE SET
         url = EXCLUDED.url, category_url = EXCLUDED.category_url, name = EXCLUDED.name, brand = EXCLUDED.brand,
         price = EXCLUDED.price, currency = EXCLUDED.currency, ingredients = EXCLUDED.ingredients, info = EXCLUDED.info,
         nutrition = EXCLUDED.nutrition, image_key = coalesce(EXCLUDED.image_key, products.image_key),
         content_hash = EXCLUDED.content_hash, scraped_at = now()
       RETURNING id`,
      [p.source, p.sourceId, p.url, p.categoryUrl, p.name, p.brand, p.price, p.currency, p.ingredients, p.info, p.nutrition, p.imageKey, p.contentHash],
    )).rows[0];

    const changed = old?.content_hash !== p.contentHash;
    if (changed)
      await client.query(
        `INSERT INTO product_versions (product_id, content_hash, name, brand, price, currency, ingredients, info, nutrition, image_key, raw_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [id, p.contentHash, p.name, p.brand, p.price, p.currency, p.ingredients, p.info, p.nutrition, p.imageKey, p.rawKey],
      );
    else
      await client.query(
        `UPDATE product_versions SET last_seen_at = now()
         WHERE id = (SELECT id FROM product_versions WHERE product_id = $1 ORDER BY first_seen_at DESC, id DESC LIMIT 1)`,
        [id],
      );
    await client.query('COMMIT');
    return changed;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

// ---------- Reads for the API (controllers/products.js) ----------

// Turkish-friendly "contains": ignores case AND accents → "cikolata" finds "Çikolata", "isik" finds "IŞIK".
// chr(775) = the dot some databases leave after lowercasing "İ"; no partner in the 2nd list = removed
// ponytail: scans every row (fine for thousands); add a pg_trgm index on this expression if search gets slow
const fold = (sql) => `translate(lower(${sql}), 'ıçğöşü' || chr(775), 'icgosu')`;

// price::float8: NUMERIC arrives as a string ("59.90"); id::text: BIGINT does too, keep it text on purpose
const LIST_COLS = `id::text, source AS shop, name, brand, price::float8 AS price, currency, image_key AS "imageKey"`;

// q '' = no search, shop '' = every shop
exports.list = async ({ q, shop, limit, offset }) =>
  (await pool.query(
    `SELECT ${LIST_COLS} FROM products
     WHERE ${fold("name || ' ' || coalesce(brand, '')")} LIKE '%' || ${fold('$1')} || '%'
       AND ($2 = '' OR source = $2)
     ORDER BY name, id LIMIT $3 OFFSET $4`,
    [q, shop, limit, offset],
  )).rows;

// → current state + every version (newest first) | null
exports.findById = async (id) => {
  const product = (await pool.query(
    `SELECT ${LIST_COLS}, url, ingredients, info, nutrition, scraped_at AS "lastSeenAt" FROM products WHERE id = $1`,
    [id],
  )).rows[0];
  if (!product) return null;
  const history = (await pool.query(
    `SELECT name, brand, price::float8 AS price, currency, ingredients, info, nutrition, image_key AS "imageKey",
       first_seen_at AS "firstSeenAt", last_seen_at AS "lastSeenAt"
     FROM product_versions WHERE product_id = $1 ORDER BY first_seen_at DESC, id DESC`,
    [id],
  )).rows;
  return { ...product, history };
};
