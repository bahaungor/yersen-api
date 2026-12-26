-- The shop lists no ingredients, but another shop sells the same product (utils/match.js): its list is copied
-- into ingredients/detected and this holds that product's id. NULL = the shop's own list (or none).
-- Filled after every scrape run (models/products.js fillIngredients). No foreign key on purpose: when the
-- source row is deleted the id stays, so the next fill still knows the list was copied and clears it
ALTER TABLE products ADD COLUMN IF NOT EXISTS ingredients_from BIGINT;
