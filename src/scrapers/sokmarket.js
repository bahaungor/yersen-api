// Şok (Cepte Şok) — add a category = add its URL. Overlaps are fine: every product is scraped once per run.
const { open, countIn } = require('./common');

module.exports = {
  name: 'Şok',
  priority: 3, // name and photo: after Migros (1) and CarrefourSA (2)
  categories: [
    'https://www.sokmarket.com.tr/sut-ve-sut-urunleri-c-460',
    'https://www.sokmarket.com.tr/kahvaltilik-c-890',
    'https://www.sokmarket.com.tr/atistirmaliklar-c-20376',
    'https://www.sokmarket.com.tr/icecek-c-20505',
    'https://www.sokmarket.com.tr/ekmek-ve-pastane-c-1250',
    'https://www.sokmarket.com.tr/dondurulmus-urunler-c-1550',
    'https://www.sokmarket.com.tr/dondurma-c-31102',
  ],
  productLink: /-p-(\d+)(?:[/?#]|$)/, // .../magnum-klasik-100-ml-p-9068
  pageUrl: (url, n) => `${url}?page=${n}`,
  // "74 adet ürün listelendi"; the page past the last one says 0, so read it on page 1
  expectedCount: async (page) => {
    await open(page, page.url().split('?')[0]);
    return countIn(page, 'main', /([\d.]+)\s*adet ürün/i);
  },
  tabs: ['Enerji ve Besin Öğeleri'],
};
