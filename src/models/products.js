// All SQL for products, their shop listings and label history (filled by src/jobs/scrape.js). See migrations/007.
const { pool } = require('../utils/db');

// → Set of the shop's product numbers saved in the last `hours`. A retried job skips them (resumes).
// By number, not URL: one product can show up under several category addresses (A101)
exports.scrapedSince = async (shop, hours) =>
  new Set(
    (
      await pool.query(
        'SELECT shop_id FROM listings WHERE shop = $1 AND scraped_at > now() - make_interval(hours => $2)',
        [shop, hours],
      )
    ).rows.map((r) => r.shop_id),
  );

// → { contentHash, imageKey } of the shop's stored listing | null (new)
exports.current = async (shop, shopId) =>
  (
    await pool.query(
      'SELECT content_hash AS "contentHash", image_key AS "imageKey" FROM listings WHERE shop = $1 AND shop_id = $2',
      [shop, shopId],
    )
  ).rows[0] ?? null;

// Product label := l, plus a history row saying where it came from and whether a shop changed it
const setLabel = (client, productId, listingId, l, changed) =>
  client.query(
    `WITH v AS (INSERT INTO label_versions (product_id, ingredients, nutrition, info, detected, listing_id, changed)
       VALUES ($1, $2, $3, $4, $5, $6, $7))
     UPDATE products SET ingredients = $2, nutrition = $3, info = $4, detected = $5 WHERE id = $1`,
    [productId, l.ingredients, l.nutrition, l.info, l.detected, listingId, changed],
  );

// Save one shop's item: its listing, and through it the product's ONE label (all shops share it). One transaction.
// p = scraped fields + shop, shopId, matchKey, labelHash (null = no ingredient list), priority (shop file).
// → true if the listing is new or anything read on it changed
exports.save = async (p) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const old = (
      await client.query(
        'SELECT product_id, content_hash, label_hash FROM listings WHERE shop = $1 AND shop_id = $2 FOR UPDATE',
        [p.shop, p.shopId],
      )
    ).rows[0];
    // First time seen: the product with the same key (another shop's), else a new one. Linked once, for good:
    // a renamed listing stays with its product. ON CONFLICT … RETURNING = the existing row, race-free
    // (no key = can't be matched = a product of its own; NULL keys never conflict)
    const productId =
      old?.product_id ??
      (
        await client.query(
          `INSERT INTO products (match_key, name) VALUES ($1, $2)
         ON CONFLICT (match_key) DO UPDATE SET match_key = EXCLUDED.match_key RETURNING id`,
          [p.matchKey, p.name],
        )
      ).rows[0].id;
    const product = (
      await client.query(
        'SELECT shown_priority, ingredients, nutrition, info, detected FROM products WHERE id = $1 FOR UPDATE',
        [productId],
      )
    ).rows[0];
    const { id: listingId } = (
      await client.query(
        `INSERT INTO listings (product_id, shop, shop_id, url, category_url, name, brand, image_key, price, currency, content_hash, label_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (shop, shop_id) DO UPDATE SET
         url = EXCLUDED.url, category_url = EXCLUDED.category_url, name = EXCLUDED.name, brand = EXCLUDED.brand,
         image_key = coalesce(EXCLUDED.image_key, listings.image_key), price = EXCLUDED.price, currency = EXCLUDED.currency,
         content_hash = EXCLUDED.content_hash, label_hash = coalesce(EXCLUDED.label_hash, listings.label_hash), scraped_at = now()
       RETURNING id`,
        [
          productId,
          p.shop,
          p.shopId,
          p.url,
          p.categoryUrl,
          p.name,
          p.brand,
          p.imageKey,
          p.price,
          p.currency,
          p.contentHash,
          p.labelHash,
        ],
      )
    ).rows[0];

    // Shown name, brand, photo: from the shop with the lowest priority (cleanest names) selling it
    if (product.shown_priority === null || p.priority <= product.shown_priority)
      await client.query(
        'UPDATE products SET name = $2, brand = $3, image_key = coalesce($4, image_key), shown_priority = $5 WHERE id = $1',
        [productId, p.name, p.brand, p.imageKey, p.priority],
      );

    // The label. Only a shop's OWN change counts, so a shop still showing an old text can't undo an update:
    //  - this shop's list changed since last time         → new label (changed = true: premium alerts)
    //  - first list from this shop, and the most complete  → new label (changed = false: a better reading)
    //  - no list here (or trustIngredients: false)         → never replaces one; only fills missing nutrition
    // A new label without nutrition keeps the one we have
    const label = {
      ingredients: p.ingredients,
      nutrition: p.nutrition ?? product.nutrition,
      info: p.info,
      detected: p.detected,
    };
    if (p.labelHash && old?.label_hash && p.labelHash !== old.label_hash)
      await setLabel(client, productId, listingId, label, true);
    else if (
      p.labelHash &&
      !old?.label_hash &&
      p.ingredients.length > (product.ingredients?.length ?? 0)
    )
      await setLabel(client, productId, listingId, label, false);
    else if (!product.nutrition && p.nutrition)
      await setLabel(client, productId, listingId, { ...product, nutrition: p.nutrition }, false);

    await client.query('COMMIT');
    return old?.content_hash !== p.contentHash;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

// Re-check every product after a dictionary change (jobs/refresh-additives.js). detect: text → codes | null.
// One UPDATE for all rows. → number of rows changed
exports.refreshDetected = async (detect) => {
  const rows = (await pool.query('SELECT id, ingredients, detected FROM products')).rows;
  const changes = rows
    .map((r) => ({ id: r.id, d: detect(r.ingredients) }))
    .filter((c, i) => JSON.stringify(c.d) !== JSON.stringify(rows[i].detected));
  if (changes.length)
    await pool.query(
      `UPDATE products p SET detected = CASE WHEN x.d IS NULL OR x.d = 'null' THEN NULL ELSE ARRAY(SELECT jsonb_array_elements_text(x.d)) END
       FROM jsonb_to_recordset($1::jsonb) AS x(id bigint, d jsonb) WHERE p.id = x.id`,
      [JSON.stringify(changes)],
    );
  return changes.length;
};

// ---------- Reads for the API (controllers/products.js) ----------

// Search matches the START of words, ignoring case and Turkish letters: "cikolata" finds "Çikolatalı", "isik" finds
// "IŞIK", "kola" finds "Kola" but not "çikolata". Text → " words like this " (anything else = one space, a space at
// both ends). chr(775) = the dot some databases leave after lowercasing "İ"; it and apostrophes have no partner in
// the 2nd list = removed ("Lay’s" = "lays")
// ponytail: scans every row (fine for thousands); add a pg_trgm index on this expression if search gets slow
const words = (sql) =>
  `' ' || regexp_replace(translate(lower(${sql}), 'ıçğöşüâîû''’' || chr(775), 'icgosuaiu'), '[^a-z0-9]+', ' ', 'g') || ' '`;
const name = words("p.name || ' ' || coalesce(p.brand, '')");
const query = `trim(${words('$1')})`;

// The product's found items that are on the user's list (avoid = text[] parameter).
// NULL = no ingredient list: we can't say it contains none
const avoided = (avoid, t = 'p.') =>
  `CASE WHEN ${t}detected IS NULL THEN NULL ELSE ARRAY(SELECT x FROM unnest(${t}detected) x WHERE x = ANY(${avoid}::text[])) END AS avoided`;

// One card: the product + its cheapest listing (l). price::float8: NUMERIC arrives as a string;
// id::text: BIGINT does too, keep it text on purpose
const card = (p = 'p.', l = 'l.') =>
  `${p}id::text AS id, ${l}shop AS shop, ${p}name AS name, ${p}brand AS brand, ${l}price::float8 AS price, ${l}currency AS currency, ${p}image_key AS "imageKey"`;

// q '' = no search, shop '' = every shop, avoid [] = no list, hide = leave out what holds (or may hold) avoided items.
// Price = the cheapest shop selling it (or the chosen shop's). Order: none avoided, then some avoided,
// then no ingredient list; then whole-word matches first ("kola": "Kola" before "Kolay"); then by name
exports.list = async ({ q, shop, avoid, hide, limit, offset }) =>
  (
    await pool.query(
      `SELECT ${card()}, ${avoided('$5')} FROM products p
     JOIN LATERAL (SELECT shop, price, currency FROM listings WHERE product_id = p.id AND ($2 = '' OR shop = $2)
                   ORDER BY price NULLS LAST LIMIT 1) l ON true
     WHERE ${name} LIKE '% ' || ${query} || '%'
       AND (NOT $6 OR (p.detected IS NOT NULL AND NOT p.detected && $5::text[]))
     ORDER BY CASE WHEN p.detected IS NULL THEN 2 WHEN p.detected && $5::text[] THEN 1 ELSE 0 END,
       ${name} NOT LIKE '% ' || ${query} || ' %', p.name, p.id
     LIMIT $3 OFFSET $4`,
      [q, shop, limit, offset, avoid, hide],
    )
  ).rows;

// → product (its cheapest listing's shop and price) + every shop selling it (cheapest first; url only for us)
//   + label history (newest first) | null. lastSeenAt = when a shop page was last read
exports.findById = async (id, avoid = []) => {
  const product = (
    await pool.query(
      `SELECT ${card()}, p.ingredients, p.info, p.nutrition, p.detected, ${avoided('$2')},
       (SELECT max(scraped_at) FROM listings WHERE product_id = p.id) AS "lastSeenAt"
     FROM products p
     JOIN LATERAL (SELECT shop, price, currency FROM listings WHERE product_id = p.id ORDER BY price NULLS LAST LIMIT 1) l ON true
     WHERE p.id = $1`,
      [id, avoid],
    )
  ).rows[0];
  if (!product) return null;
  const [listings, history] = await Promise.all([
    pool.query(
      `SELECT shop, url, price::float8 AS price, currency FROM listings WHERE product_id = $1
       ORDER BY price NULLS LAST, shop`,
      [id],
    ),
    // where each version came from is ours to know, never shown
    pool.query(
      `SELECT ingredients, nutrition, info, changed, created_at AS "firstSeenAt" FROM label_versions
       WHERE product_id = $1 ORDER BY created_at DESC, id DESC`,
      [id],
    ),
  ]);
  return { ...product, listings: listings.rows, history: history.rows };
};

// Same shop + same shelf (the shop's deepest category) as one of its listings, none of the avoided items (and a
// known ingredient list), closest in price → product (with that shop's price) | null. No shelf known = no swap
exports.findSwap = async (id, avoid) =>
  (
    await pool.query(
      `SELECT ${card('s.', 'l2.')} FROM listings l
     JOIN listings l2 ON l2.shop = l.shop AND l2.category_url = l.category_url AND l2.product_id <> l.product_id
     JOIN products s ON s.id = l2.product_id
     WHERE l.product_id = $1 AND s.detected IS NOT NULL AND NOT s.detected && $2::text[]
     ORDER BY abs(l2.price - l.price) NULLS LAST, s.id LIMIT 1`,
      [id, avoid],
    )
  ).rows[0] ?? null;
