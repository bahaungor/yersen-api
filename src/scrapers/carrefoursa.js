// CarrefourSA — add a category = add its URL. Overlaps are fine (atistirmalik contains the others):
// every product is scraped once per run.
const { countIn } = require('./common');

module.exports = {
  name: 'CarrefourSA',
  priority: 2, // name and photo: after Migros (1)
  categories: [
    'https://www.carrefoursa.com/sut-urunleri/c/1310',
    'https://www.carrefoursa.com/kahvaltilik-urunler/c/1363',
    'https://www.carrefoursa.com/atistirmalik/c/1493',
    'https://www.carrefoursa.com/hazir-yemek-donuk-urunler/c/1064',
    'https://www.carrefoursa.com/firin/c/1275',
    'https://www.carrefoursa.com/icecekler/c/1409',
    'https://www.carrefoursa.com/dondurma/c/1260',
  ],
  productLink: /-p-(\d+)(?:[/?#]|$)/, // .../fellas-nohut-cipsi-50-g-p-30506057
  // Page numbers are in the address: steadier than scrolling. Was ?q=%3Arelevance&page=N until the
  // Dec 2026 redesign; the old address now silently returns page 1 again
  pageUrl: (url, n) => `${url}?sayfa=${n}`,
  expectedCount: (page) => countIn(page, 'body', /([\d.]+)\s*ürün/i), // "113 ürün" (was "111 ürün bulundu")
};
