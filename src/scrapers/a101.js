// A101 Kapıda — add a category = add its URL. One long page: subcategory sections load while
// scrolling and the ADDRESS CHANGES as you go (/atistirmalik → /atistirmalik/cikolata ...).
// Handled: we never reload, we keep scrolling the same page and collect links as they appear.
const { countIn } = require('./common');

module.exports = {
  source: 'a101',
  categories: ['https://www.a101.com.tr/kapida/atistirmalik/'],
  productLink: /_p-(\d+)(?:[/?#]|$)/, // .../ulker-sutlu-cikolata-60-g_p-27000755
  // Subcategory buttons "Çikolata (98)", "Cips (59)"... added up. aria-label = accessibility name, rarely changes
  expectedCount: (page) => countIn(page, 'nav[aria-label="Alt kategoriler"]', /\((\d+)\)/, { sum: true }),
};
