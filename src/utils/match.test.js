const { test } = require('node:test');
const assert = require('node:assert/strict');
const { matchKey } = require('./match');

test('same product at different shops gets the same key', () => {
  assert.equal(
    matchKey('DORITOS', 'Doritos Taco 185 g'),
    matchKey('Doritos', 'Doritos Taco 185 G'),
  );
  assert.equal(
    matchKey('ÜLKER', 'Ülker Çikolatalı Gofret 36 g'),
    matchKey('Ülker', 'Ulker Gofret Cikolatali 36 Gr'),
  );
  assert.equal(matchKey('AY-POP', 'Ay-Pop Kola 1,5 L'), matchKey('Ay Pop', 'Kola 1500 ml'));
  assert.equal(matchKey('ALGİDA', 'Algida Magnum Badem 100 Ml'), 'algida|100ml|badem magnum');
  // seen in real data: a word written twice, "Ve" and "&" between words
  assert.equal(
    matchKey('Time Up', 'Time Up Sütlü Çikolatalı Kremalı Bisküvi 30 g'),
    matchKey('Time Up', 'Time Up Sütlü Çikolatalı Sütlü Kremalı Bisküvi 30 g'),
  );
  assert.equal(
    matchKey('Ülker', 'Ülker Fındıklı Ve Üzümlü Bol Sütlü Çikolata 60 g'),
    matchKey('Ülker', 'Ülker Fındıklı & Üzümlü Bol Sütlü Çikolata 60 g'),
  );
  assert.equal(
    matchKey('LAYS', 'Lay’s Klasik Parti Boy 160 g'),
    matchKey("Lay's", "Lay's Klasik Parti Boy 160 g"),
  );
});

test('another flavour, size, brand or pack is another product; no brand or size = no key', () => {
  assert.notEqual(
    matchKey('Doritos', 'Doritos Taco 185 g'),
    matchKey('Doritos', 'Doritos Nacho 185 g'),
  );
  assert.notEqual(
    matchKey('Doritos', 'Doritos Taco 185 g'),
    matchKey('Doritos', 'Doritos Taco 135 g'),
  );
  assert.notEqual(
    matchKey('Freedo', 'Freedo Dolce Badem 6x60 ml'),
    matchKey('Freedo', 'Freedo Dolce Badem 60 ml'),
  );
  assert.notEqual(
    matchKey('Algida', 'Magnum Badem 100 ml'),
    matchKey('Magnum', 'Magnum Badem 100 ml'),
  );
  assert.equal(matchKey('Cheetos', "Cheetos Shots Süt Mısır Aromalı 3'lü"), null);
  assert.equal(matchKey(null, 'Doritos Taco 185 g'), null);
});
