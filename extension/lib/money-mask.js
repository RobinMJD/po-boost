// Amounts hidden for demos (1.45): which parts of a text are sums of money, as PO Boost writes them (Intl, en-GB and
// fr-FR: "€19,440.00", "-€267,487", "€7.2k", "19 440,00 €", "7,2 k €") and as Talentia or VDoc may ("21 850.00 EUR").
// Percentages, quantities, dates, PO numbers and names are not: only a number written with € (or EUR) is an amount.
// Pure: ui/money-mask.js blurs what this finds.

// A number: digits, then digits with group and decimal separators (no plain space: two numbers side by side stay two).
const NUMBER = String.raw`\d(?:[\d\u00a0\u202f,.]*\d)?`;
// Compact notation: k, m, bn (en-GB), k, M, Md (fr-FR).
const COMPACT = String.raw`(?:[\u00a0\u202f ]?(?:k|K|m|M|bn|Bn|Md))?`;
const GAP = String.raw`[\u00a0\u202f ]?`;
// Thousands grouped with plain spaces, as Talentia and VDoc write them ("21 850.00 EUR"): only before € or EUR.
const SPACED = String.raw`\d{1,3}(?: \d{3})+(?:[.,]\d+)?`;
const MONEY = new RegExp(
  String.raw`(?<![\p{L}\p{N}])[-\u2212]?(?:€${GAP}${NUMBER}${COMPACT}(?![\p{L}\p{N}])|(?:${SPACED}|${NUMBER}${COMPACT})${GAP}(?:€|EUR(?![\p{L}])))`,
  'gu',
);

// [[start, end]] of each amount in `text`, in order.
export function moneyRanges(text) {
  const out = [];
  for (const m of String(text ?? '').matchAll(MONEY)) out.push([m.index, m.index + m[0].length]);
  return out;
}

export const hasMoney = (text) => moneyRanges(text).length > 0;

// `text` with each amount replaced by `mask` (for a native tooltip, which cannot be blurred).
export function maskMoney(text, mask = '•••') {
  const s = String(text ?? '');
  let out = '';
  let at = 0;
  for (const [start, end] of moneyRanges(s)) {
    out += s.slice(at, start) + mask;
    at = end;
  }
  return out + s.slice(at);
}
