CREATE TABLE IF NOT EXISTS products (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source      TEXT NOT NULL,                -- shop, e.g. 'carrefoursa'
  source_id   TEXT NOT NULL,                -- shop's own product number (from the URL)
  url         TEXT NOT NULL,
  name        TEXT NOT NULL,
  brand       TEXT,
  price       NUMERIC(12, 2),               -- lowest price shown (store-card price if on sale); arrives in JS as string
  currency    TEXT NOT NULL DEFAULT 'TRY',
  ingredients TEXT,
  info        JSONB NOT NULL DEFAULT '{}',  -- other label fields: origin, storage, producer...
  nutrition   JSONB,                        -- { "Enerji (kcal)": { "per100": "413", "ra": "21" }, ... }
  image_key   TEXT,                         -- R2 object key of the biggest product image
  scraped_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source, source_id)                -- re-scraping updates the row instead of duplicating it
);
