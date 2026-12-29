// Day rates the user entered (1.50), for POs whose lines have no number of days in Talentia (a line entered as an amount,
// or lines in different units or at different prices: lib/receipt-plan.js unitsOfLines gives none): the PO's page then
// counts it in estimated days (its amounts ÷ the rate). Kept in this browser (store.KEYS.poRates) and in its backups:
// { "company|PO number": { r: rate, at } }. A PO Talentia's lists no longer show is forgotten, and MAX_RATES POs at most
// are kept. Pure functions.
import { unitsOfLines } from './receipt-plan.js';
import { displayNumber } from './format.js';
import { orderKey, isPoKey, stillListed } from './po-key.js';

export const MAX_RATES = 1000;
export const MAX_RATE = 10_000_000;
// Talentia's code for days (its lines show it, "23 J"): estimated days read the same as counted ones.
export const DAY_UNIT = 'J';
const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

// A day rate as kept: above zero, at most MAX_RATE, in cents; null otherwise.
export function validRate(rate) {
  const n = Number(rate);
  if (!Number.isFinite(n) || n <= 0 || n > MAX_RATE) return null;
  const cents = Math.round(n * 100) / 100;
  return cents > 0 ? cents : null;
}

// What this browser keeps, read strictly.
export function ratesMapOf(value) {
  const out = {};
  if (!isMap(value)) return out;
  for (const [key, e] of Object.entries(value)) {
    const r = isMap(e) ? validRate(e.r) : null;
    if (isPoKey(key) && r != null && r === e.r) out[key] = { r, at: Number(e.at) || 0 };
  }
  return out;
}

// `order`'s day rate, or null.
export const rateOf = (map, order) => (order ? map?.[orderKey(order)]?.r ?? null : null);

// The kept rates with `order`'s set to `rate` (null: removed); the value as it was when nothing changes.
export function withPoRate(value, order, rate, now = Date.now()) {
  const key = orderKey(order);
  if (!isPoKey(key)) return value;
  const map = ratesMapOf(value);
  const r = rate == null ? null : validRate(rate);
  if (rate != null && r == null) return value;
  if ((map[key]?.r ?? null) === r) return value;
  if (r == null) delete map[key];
  else map[key] = { r, at: now };
  return compactPoRates(map);
}

// Without the POs Talentia's lists no longer show (`orders`: both lists of `company`, read in full; `company`: their
// rows' when not given). Another company's POs stay (1.64.1: reading one company's lists forgot the others').
export function prunePoRates(value, orders, company = '') {
  const map = ratesMapOf(value);
  const keep = stillListed(orders, company);
  const kept = Object.fromEntries(Object.entries(map).filter(([key]) => keep(key)));
  return Object.keys(kept).length === Object.keys(map).length ? value : kept;
}

// At most MAX_RATES POs, the latest set first.
export function compactPoRates(value) {
  const map = ratesMapOf(value);
  const entries = Object.entries(map);
  if (entries.length <= MAX_RATES && isMap(value) && entries.length === Object.keys(value).length) return value;
  return Object.fromEntries(entries.sort((a, b) => b[1].at - a[1].at).slice(0, MAX_RATES));
}

// A PO of `ordered` € in estimated days at `rate` € a day, as lib/receipt-plan.js unitsOfLines gives units; null without
// a rate. Unrounded: rounded once, as shown.
export function estimatedUnits(ordered, rate) {
  const price = validRate(rate);
  if (price == null) return null;
  return { unit: DAY_UNIT, price, estimated: true, ordered: (Number(ordered) || 0) / price, of: (amount) => (Number(amount) || 0) / price };
}

// A PO in units (1.53): its lines' own (lib/receipt-plan.js unitsOfLines: one unit at one price), else estimated days at
// the rate the user entered (`rate`: rateOf); null otherwise.
export const unitsOfPo = (lines, order, rate) => unitsOfLines(lines) || (order ? estimatedUnits(order.amount, rate) : null);

// Talentia's unit code as read in a sentence: J (jours) is days in English, the other codes as they are.
export const unitName = (code, n, lang) => (lang !== 'fr' && code === DAY_UNIT ? (workedOutNumber(n, lang) === '1' ? 'day' : 'days') : code || '');

// A number of units worked out from an amount (÷ the day rate, or the lines' unit price): two decimals at most, no
// padding (days are often counted in quarters).
export const workedOutNumber = (n, lang) => displayNumber(n, lang, 2);
// Such units as said next to an amount: "12 days", or "≈ 57.89 days" for an estimate.
export const unitsText = (u, n, lang) => `${u.estimated ? '≈ ' : ''}${workedOutNumber(n, lang)} ${unitName(u.unit, n, lang)}`;
// Units Talentia or the user gave as a quantity: every decimal (three). An estimate is always worked out.
export const ownUnitsText = (u, n, lang) => (u.estimated ? unitsText(u, n, lang) : `${displayNumber(n, lang)} ${unitName(u.unit, n, lang)}`);
