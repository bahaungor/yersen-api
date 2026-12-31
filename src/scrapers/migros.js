// Migros (migros.com.tr, the shop people buy from: shelf prices and full product names). Was Migros
// Toptan until Dec 2026: wholesale prices and short till-receipt names ("Fındk.", "Hındıstan").
const { open, countIn } = require('./common');

module.exports = {
  name: 'Migros',
  priority: 1, // whose name and photo a product shows when several shops sell it: lowest first (cleanest names)
  categories: [
    'https://www.migros.com.tr/sut-kahvaltilik-c-4',
    'https://www.migros.com.tr/icecek-c-6',
    'https://www.migros.com.tr/atistirmalik-c-113fb',
    'https://www.migros.com.tr/dondurma-c-41b',
    'https://www.migros.com.tr/firin-pastane-c-7e',
    'https://www.migros.com.tr/hazir-yemek-meze-c-7d',
    'https://www.migros.com.tr/dondurulmus-gida-c-7c',
  ],
  productLink: /-p-([\da-f]+)(?:[/?#]|$)/, // .../biscolata-stix-hindistan-cevizli-36-g-p-6afb63 (hex id)
  pageUrl: (url, n) => `${url}?sayfa=${n}`,
  // "1992 ürün" is only on real pages; listing ends on the "sonuç bulamadık" page past the last one
  expectedCount: async (page) => {
    await open(page, page.url().replace(/sayfa=\d+/, 'sayfa=1'));
    return countIn(page, 'main', /([\d.]+)\s*ürün/i);
  },
  // Product pages keep these in tabs that only exist in the page while open (default tab varies)
  tabs: ['Besin Değerleri', 'Ürün Bilgileri'],
};
