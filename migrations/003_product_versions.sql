-- History of every product. The usual warehouse pattern ("slowly changing dimension, type 2"):
--   products         = ONE row per product, always the CURRENT state (simple queries, app reads this)
--   product_versions = one row per DISTINCT state the product has had. Same data scraped again
--                      only moves last_seen_at — no duplicate rows. A price/recipe/photo change
--                      adds a new row. Price back to the old value = a new row too (order matters).
ALTER TABLE products ADD COLUMN IF NOT EXISTS content_hash TEXT; -- fingerprint of the current state

CREATE TABLE IF NOT EXISTS product_versions (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id    BIGINT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  content_hash  TEXT NOT NULL,
  name          TEXT NOT NULL,
  brand         TEXT,
  price         NUMERIC(12, 2),
  currency      TEXT NOT NULL,
  ingredients   TEXT,
  info          JSONB NOT NULL DEFAULT '{}',
  nutrition     JSONB,
  image_key     TEXT,                              -- R2 key; image file name = its own hash, so old photos stay
  raw_key       TEXT,                              -- R2 key of the page HTML this version was read from (re-parse later)
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(), -- this state appeared
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now()  -- still seen on the latest scrape that found it
);
CREATE INDEX IF NOT EXISTS product_versions_product_time ON product_versions (product_id, first_seen_at DESC);

-- products.scraped_at = last time the product was seen at all. Not seen for a few runs = gone from the shop.
