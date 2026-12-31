-- Finds products of the same kind fast, for suggestions ("bunun yerine"): the text is models/products.js `kind`
CREATE INDEX IF NOT EXISTS products_kind ON products ((
  substring(' ' || regexp_replace(lower(translate(name, 'ıçğöşüâîûİÇĞÖŞÜÂÎÛ''’' || chr(775), 'icgosuaiuicgosuaiu')), '[^a-z0-9]+', ' ', 'g') || ' ' from '.* ([a-z][a-z0-9]{2,4})[a-z0-9]* ')
));
