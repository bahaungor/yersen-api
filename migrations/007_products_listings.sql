-- One product = one row, whatever shop sells it: ONE label (ingredients, nutrition, allergens) per product.
-- Shops are listings of it. Label history is per product and records only label changes (never prices).
-- Today's tables are kept as old_* until the data is moved (one-off script) and checked, then dropped.
ALTER TABLE products RENAME TO old_products;
ALTER TABLE product_versions RENAME TO old_product_versions;
ALTER INDEX product_versions_product_time RENAME TO old_product_versions_product_time;

CREATE TABLE products (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_key   TEXT UNIQUE,                  -- utils/match.js: same key = same product. NULL = can't be matched (no brand/size)
  name        TEXT NOT NULL,                -- shown name, brand and photo: from the listing whose shop has the lowest
  brand       TEXT,                         --   `priority` (scrapers/<shop>.js)
  image_key   TEXT,
  shown_priority SMALLINT,                  -- `priority` of the shop those came from: a lower one takes over
  ingredients TEXT,                         -- current label = the newest label_versions row (copied here for fast lists)
  nutrition   JSONB,
  info        JSONB NOT NULL DEFAULT '{}',  -- other label lines: allergens, origin, storage...
  detected    TEXT[]                        -- additives found in ingredients. NULL = no list (can't say "none")
);

CREATE TABLE listings (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id   BIGINT NOT NULL REFERENCES products(id) ON DELETE CASCADE, -- set once: a renamed listing stays linked
  shop         TEXT NOT NULL,               -- scrapers/<shop>.js
  shop_id      TEXT NOT NULL,               -- the shop's own product number (from the URL)
  url          TEXT NOT NULL,
  category_url TEXT,
  name         TEXT NOT NULL,               -- as this shop names it
  brand        TEXT,
  image_key    TEXT,                        -- this shop's photo (R2 key; file name = its own hash)
  price        NUMERIC(12, 2),              -- current price only, no history
  currency     TEXT NOT NULL DEFAULT 'TRY',
  content_hash TEXT,                        -- fingerprint of everything read: changed → page saved to R2 again
  label_hash   TEXT,                        -- fingerprint of THIS shop's own label last time: only a change of it can
                                            --   change the product's label (a shop showing an old text can't undo an update).
                                            --   NULL = no ingredient list read from this shop yet
  scraped_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (shop, shop_id)
);
CREATE INDEX listings_product ON listings (product_id);

CREATE TABLE label_versions (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id  BIGINT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  ingredients TEXT,
  nutrition   JSONB,
  info        JSONB NOT NULL DEFAULT '{}',
  detected    TEXT[],
  listing_id  BIGINT REFERENCES listings(id) ON DELETE SET NULL, -- where it came from (later also user photos). Never shown
  changed     BOOLEAN NOT NULL,             -- true = a shop changed its own text (premium alerts); false = first or a more
                                            --   complete reading of the same label (e.g. a list that was cut off before)
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now() -- valid until the next version
);
CREATE INDEX label_versions_product_time ON label_versions (product_id, created_at DESC);

-- Same owner as the old tables (the app's database user), whoever runs this file (e.g. the postgres admin)
DO $$
DECLARE owner TEXT := (SELECT tableowner FROM pg_tables WHERE tablename = 'old_products');
BEGIN
  EXECUTE 'ALTER TABLE products OWNER TO ' || quote_ident(owner);
  EXECUTE 'ALTER TABLE listings OWNER TO ' || quote_ident(owner);
  EXECUTE 'ALTER TABLE label_versions OWNER TO ' || quote_ident(owner);
END $$;
