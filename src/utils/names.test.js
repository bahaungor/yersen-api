const { test } = require('node:test');
const assert = require('node:assert/strict');
const { cleanName, unknownShortForms } = require('./names');

test('units, short forms and size from the label', () => {
  assert.equal(cleanName('Tat Salça 830GR', 'Tat'), 'Tat Salça 830 g');
  assert.equal(cleanName('Algida Twister 65 Ml', 'Algida'), 'Algida Twister 65 ml');
  assert.equal(cleanName('Ülker Fındk. Gofret 36 Gr.', 'Ülker'), 'Ülker Fındık Gofret 36 g');
  assert.equal(cleanName('Master Puff Biftek Aromalı Cips', 'Master Puff', { 'Net Miktar': '40 G', Menşei: 'Türkiye' }), 'Master Puff Biftek Aromalı Cips 40 g');
  assert.equal(cleanName('Doritos Taco 185 g', 'Doritos', { 'Net Miktar': '200 g' }), 'Doritos Taco 185 g'); // name's own size wins
});

test('ALL-CAPS words: Turkish capitals, plain capitals, brand and English words', () => {
  assert.equal(cleanName('TAT KIRMIZI BİBER SALÇASI 830 G', 'TAT'), 'Tat Kırmızı Biber Salçası 830 g');
  assert.equal(cleanName('PRINGLES ORIGINAL 165 G', 'PRINGLES'), 'Pringles Original 165 g');
  assert.equal(cleanName('ÇEREZZA ÇITIR 117 G', 'ÇEREZZA'), 'Çerezza Çıtır 117 g');
  assert.equal(cleanName('DORITOS LIME VE TUZ 6\'LI 100 G', 'DORITOS'), 'Doritos Lime ve Tuz 6\'LI 100 g'); // KLASIK-style I: unsure → stays
  assert.equal(cleanName('ETİ CİN LIME 50 G', 'ETİ'), 'Eti Cin Lime 50 g'); // İ elsewhere = real Turkish capitals; lime is English
  assert.equal(cleanName('Sütaş UHT Süt 1 LT', 'Sütaş'), 'Sütaş UHT Süt 1 L');
});

test('English words typed with ı; Turkish words left alone', () => {
  assert.equal(cleanName("Doritos Storm Flamın' Hot Lıme 125 g", 'DORITOS'), "Doritos Storm Flamın' Hot Lime 125 g");
  assert.equal(cleanName('Ülker Çikolatalı Mısır Gevreği 400 g', 'Ülker'), 'Ülker Çikolatalı Mısır Gevreği 400 g');
});

test('short forms we do not know are reported, real abbreviations are not', () => {
  assert.deepEqual(unknownShortForms(cleanName('Dr. Oetker Bisk. Çik. 100 g', 'Dr. Oetker')), ['Bisk.', 'Çik.']);
});
