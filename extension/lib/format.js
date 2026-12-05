// Number/date formats expected by Talentia (French UI) and helpers for the PO Boost UI.

const NBSP = '\u00a0';

// Talentia grid format: decimal comma, U+00A0 thousands separator ("19 440,00").
export function formatTalentiaNumber(value, decimals) {
  const n = Number(value) || 0;
  const neg = n < 0;
  const [int, frac] = Math.abs(n).toFixed(decimals).split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  return (neg ? '-' : '') + grouped + (decimals ? ',' + frac : '');
}

export const fmtQty = (v) => formatTalentiaNumber(v, 3);
export const fmtMoney = (v) => formatTalentiaNumber(v, 2);

// Parses what a user typed. Spaces/NBSP/apostrophes are grouping. With both "," and ".", the last one is
// the decimal mark. A lone "," or "." is the decimal mark, except grouping patterns of the UI language:
// "1,500" in English and "1.500.000" in French are thousands.
export function parseUserNumber(text, lang) {
  if (typeof text === 'number') return text;
  let s = String(text ?? '').trim().replace(/[\s\u00a0\u202f']/g, '');
  if (!s) return NaN;
  const commas = (s.match(/,/g) || []).length;
  const dots = (s.match(/\./g) || []).length;
  if (commas && dots) {
    s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (commas) {
    if (lang === 'en' && /^-?\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, '');
    else if (commas === 1) s = s.replace(',', '.');
    else return NaN;
  } else if (dots > 1) {
    if (lang !== 'en' && /^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    else return NaN;
  }
  if (!/^-?\d+(\.\d+)?$/.test(s)) return NaN;
  return Number(s);
}

// Decimal places of a number, including exponent forms (String(1e-7) is "1e-7": 7 places).
export function decimalsOf(n) {
  const [mantissa, exponent = '0'] = String(n).toLowerCase().split('e');
  const i = mantissa.indexOf('.');
  const places = i < 0 ? 0 : mantissa.length - i - 1;
  return Math.max(0, places - Number(exponent));
}

// Amount already at cent precision (server values, sums of cents) → number with 2 decimals.
export function toCents(amount) {
  return Math.round(Number(amount) * 100);
}

export function roundMoney(n) {
  return toCents(n) / 100;
}

// quantity (≤3 decimals) × unit price (≤2 decimals), rounded half-up on the exact decimal
// product like Talentia's BigDecimal (0.5 × 300.03 = 150.015 → 150.02).
export function lineTotalCents(quantity, unitPrice) {
  const q = Number(quantity);
  const p = Number(unitPrice);
  if (!Number.isFinite(q) || !Number.isFinite(p)) return 0;
  const product = BigInt(Math.round(q * 1000)) * BigInt(Math.round(p * 100));
  const negative = product < 0n;
  const cents = ((negative ? -product : product) + 500n) / 1000n;
  return Number(negative ? -cents : cents);
}

export function lineTotal(quantity, unitPrice) {
  return lineTotalCents(quantity, unitPrice) / 100;
}

// Dates are kept as ISO yyyy-mm-dd in PO Boost.
export function todayIso(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isoToFr(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

export function frToIso(fr) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(fr || '');
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
}

export function isoToDash(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
}

export function isValidIso(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return false;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
}

export function daysBetween(isoA, isoB) {
  const a = new Date(isoA + 'T00:00:00');
  const b = new Date(isoB + 'T00:00:00');
  return Math.round((b - a) / 86400000);
}

// Display helpers (UI language aware).
export function displayMoney(n, lang = 'en', currency = 'EUR') {
  return new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { style: 'currency', currency }).format(Number(n) || 0);
}

export function displayNumber(n, lang = 'en', maxDecimals = 3) {
  return new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: maxDecimals }).format(Number(n) || 0);
}

export function displayDate(iso, lang = 'en') {
  if (!isValidIso(iso)) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(y, m - 1, d));
}

export function displayDateTime(ts, lang = 'en') {
  return new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ts));
}
