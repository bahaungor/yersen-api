-- What the ingredient list mentions, found by src/utils/additives.js: E-codes + 'palm-oil'.
-- NULL = no ingredient list (we can't say "contains none"). '{}' = list read, nothing found.
-- Derived from `ingredients`, so not versioned: after a dictionary change, npm run additives:refresh
ALTER TABLE products ADD COLUMN IF NOT EXISTS detected TEXT[];
