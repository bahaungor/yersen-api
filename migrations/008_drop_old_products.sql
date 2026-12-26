-- After 007 and the one-off data move were checked on prod: the old per-shop tables are no longer used
DROP TABLE IF EXISTS old_product_versions, old_products;
