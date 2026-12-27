// "Same product at another shop" without barcodes (no shop shows one): same brand, same size, same words in the
// name, after cleanup (case, Turkish letters, apostrophes, word order, repeated words, "ve"/"&", brand repeated in the name). Exact on purpose: a near
// match can be another flavour, and another product's ingredients would be a false statement about this one.
// ("ALGİDA", "Algida Magnum Badem 100 Ml") → "algida|100ml|badem magnum". null = no brand or no size: can't be sure
const fold = (s) =>
  s
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .replace(/['’`´]/g, '')
    .normalize('NFD')
    .replace(/\p{M}/gu, ''); // Lay’s = LAYS
const words = (s) => s.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const UNITS = {
  kg: [1000, 'g'],
  gr: [1, 'g'],
  gram: [1, 'g'],
  g: [1, 'g'],
  l: [1000, 'ml'],
  lt: [1000, 'ml'],
  litre: [1000, 'ml'],
  cl: [10, 'ml'],
  ml: [1, 'ml'],
};
const SIZE =
  /(?:(\d+)\s*x\s*)?(\d+(?:[.,]\d+)?)\s*(kg|gram|gr|g|litre|lt|l|cl|ml)(?![\p{L}\p{N}])/gu; // "185 g", "1,5 L", "6x60 ml"

const matchKey = (brand, name) => {
  const b = words(fold(brand ?? ''));
  const n = fold(name ?? '');
  const sizes = [...n.matchAll(SIZE)].map(([, count, amount, unit]) => {
    const [factor, base] = UNITS[unit];
    return `${count ? `${count}x` : ''}${+(Number(amount.replace(',', '.')) * factor).toFixed(2)}${base}`;
  });
  const rest = [...new Set(words(n.replace(SIZE, ' ')))]
    .filter((w) => w !== 've' && !b.includes(w))
    .sort(); // "Sütlü … Sütlü", "Fındıklı Ve Üzümlü"
  return b.length && sizes.length && rest.length
    ? `${b.join('')}|${sizes.join('+')}|${rest.join(' ')}`
    : null;
};

module.exports = { matchKey };
