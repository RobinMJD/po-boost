// Each PO's units, remembered (1.49): what a PO's page needs to count it in units, nothing else of its lines (each line's
// quantity, unit code, unit price and amount), so that its page shows them at once from the second visit, while
// Talentia's lines are read again (and replace them when they changed). Kept in this browser only (store.KEYS.poUnits),
// never in backups: { "company|PO number": { at, l: [[quantity, unit, unitPrice, amount], …] } }. A PO Talentia's lists
// no longer show is forgotten, and MAX_UNITS POs at most are kept. Pure functions.
import { orderKey, isPoKey, stillListed } from './po-key.js';
import { lineTotal } from './format.js';

export const MAX_UNITS = 1000;
const MAX_LINES = 200;
const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export const unitsKey = orderKey;

// Lines (Talentia's, lib/talentia/service.js lineOfRow) as kept: only what units need.
const keptLines = (lines) => (Array.isArray(lines) ? lines : []).slice(0, MAX_LINES)
  .map((l) => [num(l?.quantity), String(l?.unit || '').slice(0, 20), num(l?.unitPrice), num(l?.amount)]);

// The lines kept for a PO, as lib/receipt-plan.js unitsOfLines reads them; null when none.
export function linesOfUnits(entry) {
  if (!isMap(entry) || !Array.isArray(entry.l) || !entry.l.length) return null;
  return entry.l.map(([quantity, unit, unitPrice, amount]) => ({ quantity, unit, unitPrice, amount }));
}

// A draft's lines (one PO Boost sent), as Talentia would list them.
export const draftUnitsLines = (draft) => (Array.isArray(draft?.lines) && draft.lines.length
  ? draft.lines.map((l) => ({ quantity: num(l.quantity), unit: String(l.unit?.code || ''), unitPrice: num(l.unitPrice), amount: lineTotal(num(l.quantity), num(l.unitPrice)) }))
  : null);

// What this browser keeps, read strictly.
export function unitsMapOf(value) {
  const out = {};
  if (!isMap(value)) return out;
  for (const [key, e] of Object.entries(value)) {
    if (!isPoKey(key) || !isMap(e) || !Array.isArray(e.l) || !e.l.length || e.l.length > MAX_LINES) continue;
    const l = e.l.filter((x) => Array.isArray(x) && x.length === 4 && typeof x[1] === 'string' && [x[0], x[2], x[3]].every((n) => Number.isFinite(n)));
    if (l.length === e.l.length) out[key] = { at: Number(e.at) || 0, l };
  }
  return out;
}

// The kept units with `order`'s lines read now; the value as it was when they did not change (nothing to write).
export function withPoUnits(value, order, lines, now = Date.now()) {
  const key = unitsKey(order);
  const l = keptLines(lines);
  if (!isPoKey(key) || !l.length) return value;
  const map = unitsMapOf(value);
  if (map[key] && JSON.stringify(map[key].l) === JSON.stringify(l)) return value;
  map[key] = { at: now, l };
  return compactPoUnits(map);
}

// Without the POs Talentia's lists no longer show (`orders`: both lists of `company`, read in full; `company`: their
// rows' when not given). Another company's POs stay (1.64.1: reading one company's lists forgot the others').
export function prunePoUnits(value, orders, company = '') {
  const map = unitsMapOf(value);
  const keep = stillListed(orders, company);
  const kept = Object.fromEntries(Object.entries(map).filter(([key]) => keep(key)));
  return Object.keys(kept).length === Object.keys(map).length ? value : kept;
}

// At most MAX_UNITS POs, the latest read first.
export function compactPoUnits(value) {
  const map = unitsMapOf(value);
  const entries = Object.entries(map);
  if (entries.length <= MAX_UNITS && isMap(value) && entries.length === Object.keys(value).length) return value;
  return Object.fromEntries(entries.sort((a, b) => b[1].at - a[1].at).slice(0, MAX_UNITS));
}
