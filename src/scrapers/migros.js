// Migros Toptan — add a category = add its URL. Products load while scrolling (no page numbers).
// Product pages carry schema.org JSON-LD (name, brand, price, image): the steadiest source there is.
module.exports = {
  source: 'migros',
  categories: [
    'https://toptan.migros.com.tr/firin-pastane-urunleri-cs-4-82',
    'https://toptan.migros.com.tr/hazir-yemek-cs-4-13',
    'https://toptan.migros.com.tr/kek-biskuvi-cikolata-cs-4-8',
    'https://toptan.migros.com.tr/ketcap-sirke-soslar-cs-4-17',
    'https://toptan.migros.com.tr/kuruyemis-cips-cs-4-9',
  ],
  productLink: /-p-(\d+)(?:[/?#]|$)/, // .../cipso-klasik-duz-patates-cipsi-125-g-p-05080183
  // No expectedCount: Migros' "75 Ürün" also counts products it doesn't list (checked: Hazır Yemek
  // says 75, shows 39, re-sorting shows the same 39). Comparing would raise false alarms every run.
};
