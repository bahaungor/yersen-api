-- Which category listing the product was found in (first one, when several categories overlap)
ALTER TABLE products ADD COLUMN IF NOT EXISTS category_url TEXT;

-- nutrition is now the same shape for every shop:
-- { "energyKcal": { "per100": 413, "ra": 21 }, "fat": { "per100": 13 }, ... }   (ra only where the shop prints it)
-- Old CarrefourSA rows ({ "Enerji (kcal)": { "per100": "413" } }) are rewritten on the next run.
COMMENT ON COLUMN products.nutrition IS 'Per 100 g/ml. Keys: energyKcal, energyKj, fat, saturatedFat, transFat, carbohydrate, sugars, fiber, protein, salt, sodium (+ unknown labels as-is)';
