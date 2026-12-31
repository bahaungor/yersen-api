// A101 Kapıda — add a category = add its URL. One long page: subcategory sections load while
// scrolling and the ADDRESS CHANGES as you go (/atistirmalik → /atistirmalik/cikolata ...).
// Handled: we never reload, we keep scrolling the same page and collect links as they appear.
const { countIn } = require('./common');

module.exports = {
  name: 'A101',
  priority: 4, // name and photo: last (Migros 1, CarrefourSA 2, Şok 3)
  categories: [
    'https://www.a101.com.tr/kapida/sut-urunleri-kahvaltilik/',
    'https://www.a101.com.tr/kapida/firindan/',
    'https://www.a101.com.tr/kapida/atistirmalik/',
    'https://www.a101.com.tr/kapida/su-icecek',
    'https://www.a101.com.tr/kapida/donuk-hazir-yemek-meze/',
    'https://www.a101.com.tr/kapida/dondurma/',
  ],
  productLink: /_p-(\d+)(?:[/?#]|$)/, // .../ulker-sutlu-cikolata-60-g_p-27000755
  // Section headings "Çubuk (21 Ürün)", "Kutu (32 Ürün)"... added up. They stay on the page after scrolling;
  // the subcategory buttons at the top don't (gone by the time the listing ends)
  expectedCount: (page) => countIn(page, 'main', /\((\d+) Ürün\)/i, { sum: true }),
  // Its "İçindekiler" is A101's own short rewrite, not the label: additives left out (Kinder Süt Dilimi:
  // "bitkisel yağ, şeker…", no emulsifiers) → "✓ none of your list" would be false. Never used: the label
  // comes from the same product at another shop (one product, one label: models/products.js save)
  trustIngredients: false,
};
