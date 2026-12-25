// CarrefourSA — add a category = add its URL. Overlaps are fine (atistirmalik contains the others):
// every product is scraped once per run.
const { countIn } = require('./common');

module.exports = {
  source: 'carrefoursa',
  categories: [
    'https://www.carrefoursa.com/cipsler/c/1552',
    'https://www.carrefoursa.com/atistirmalik/c/1493',
    'https://www.carrefoursa.com/biskuvi/c/1529',
    'https://www.carrefoursa.com/sekerleme/c/1494',
    'https://www.carrefoursa.com/bar-ve-gofret/c/1505',
    'https://www.carrefoursa.com/sakizlar/c/1501',
    'https://www.carrefoursa.com/kuruyemis/c/1519',
    'https://www.carrefoursa.com/kek-ve-kruvasan/c/1545',
    'https://www.carrefoursa.com/kuru-meyve/c/1528',
    'https://www.carrefoursa.com/cikolata/c/1507',
  ],
  productLink: /-p-(\d+)(?:[/?#]|$)/, // .../fellas-nohut-cipsi-50-g-p-30506057
  // ?page=N works here (tested; page 0 and 1 are both the first page) — steadier than scrolling
  pageUrl: (url, n) => `${url}?q=%3Arelevance&page=${n}`,
  expectedCount: (page) => countIn(page, 'body', /([\d.]+)\s*ürün bulundu/i), // "111 ürün bulundu"
};
