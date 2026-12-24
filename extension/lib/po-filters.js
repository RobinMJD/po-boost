// Purchase orders' advanced filters (1.92): one filter per field of the list (lib/stages.js STAGE_COLUMNS), all of them
// applied together ("all of"), several values in one ("any of"). Pure functions: what a row says of a field is given by
// `read(field, row)` (ui/advanced-filters.js), as { v, words } below; views (lib/saved-views.js) keep them.
//   { field, op, ... }
//     text                  op has | hasNot  text
//     pick, person, state   op in | notIn  values: [codes]; op has  text
//     number                op between  min and/or max (both included)
//     date                  op between  from and/or to ("yyyy-MM-dd", both included)
//     any kind              op empty | notEmpty
// A field a row does not hold (a send not found in Talentia's lists, an old PO kept in short) counts as empty: only
// "empty", "none of" and "does not contain" show it.
import { STAGE_COLUMNS, offeredColumns } from './stages.js';

export const FIELD_KINDS = Object.freeze({
  number: 'text', description: 'text',
  supplier: 'pick', supplierCode: 'pick', company: 'pick', currency: 'pick', department: 'pick', costCenter: 'pick', project: 'pick', nature: 'pick', budgetLine: 'pick', manualReceipt: 'pick',
  owner: 'person', createdBy: 'person', requester: 'person', lastReceiptBy: 'person', approver: 'person',
  approval: 'state', month: 'state', closed: 'state', status: 'state',
  amount: 'number', received: 'number', remaining: 'number', invoiced: 'number', amountInCurrency: 'number', waiting: 'number',
  date: 'date', approvedOn: 'date', realizationDate: 'date', lastReceipt: 'date',
});
const OPS = Object.freeze({
  text: ['has', 'hasNot', 'empty', 'notEmpty'],
  pick: ['in', 'notIn', 'has', 'empty', 'notEmpty'],
  person: ['in', 'notIn', 'has', 'empty', 'notEmpty'],
  state: ['in', 'notIn'],
  number: ['between', 'empty', 'notEmpty'],
  date: ['between', 'empty', 'notEmpty'],
});
export const opsOf = (field) => (field === 'manualReceipt' ? ['in', 'empty', 'notEmpty'] : OPS[FIELD_KINDS[field]] || []);
// The fields stage `stage` can be filtered on: those it can show now (the budget line: while the user has some, 1.93).
export const filterFields = (stage) => (STAGE_COLUMNS[stage] ? offeredColumns(stage) : []).filter((id) => FIELD_KINDS[id]);
export const appliesTo = (filter, stage) => filterFields(stage).includes(filter?.field);
// The stages a field can be filtered on.
export const stagesOfField = (field) => Object.keys(STAGE_COLUMNS).filter((id) => STAGE_COLUMNS[id].includes(field));

// Kept in views (20 of them, in the settings, their backups and the browser's own sync, 90 kB in all): 2,000 characters.
export const FILTER_LIMITS = Object.freeze({ text: 300, value: 120, chars: 2000 });

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const day = (v) => (typeof v === 'string' && DAY.test(v) ? v : null);

// One filter as kept, checked; null when it says nothing (no value, no bound) or is not known.
export function cleanFilter(f) {
  if (!isMap(f) || typeof f.field !== 'string' || !Object.hasOwn(FIELD_KINDS, f.field) || !opsOf(f.field).includes(f.op)) return null;
  const { field, op } = f;
  if (op === 'empty' || op === 'notEmpty') return { field, op };
  if (op === 'has' || op === 'hasNot') {
    const text = typeof f.text === 'string' ? f.text.replace(/\s+/g, ' ').trim().slice(0, FILTER_LIMITS.text) : '';
    return text ? { field, op, text } : null;
  }
  if (op === 'in' || op === 'notIn') {
    const values = [...new Set((Array.isArray(f.values) ? f.values : []).filter((v) => typeof v === 'string' && v.trim() && v.length <= FILTER_LIMITS.value))].sort();
    return values.length ? { field, op, values } : null;
  }
  const read = FIELD_KINDS[field] === 'number' ? num : day;
  const [lo, hi] = FIELD_KINDS[field] === 'number' ? ['min', 'max'] : ['from', 'to'];
  let a = read(f[lo]);
  let b = read(f[hi]);
  if (a == null && b == null) return null;
  if (a != null && b != null && a > b) [a, b] = [b, a];
  return { field, op, ...(a != null ? { [lo]: a } : {}), ...(b != null ? { [hi]: b } : {}) };
}

// The filters as kept: each checked, one per field, in the order of the fields. Never cut in silence: past
// FILTER_LIMITS.chars the dialog refuses them (tooLong), and here none of them is kept.
export function cleanFilters(list) {
  const byField = new Map();
  for (const f of Array.isArray(list) ? list.slice(0, 60) : []) {
    const c = cleanFilter(f);
    if (c && !byField.has(c.field)) byField.set(c.field, c);
  }
  const out = Object.keys(FIELD_KINDS).filter((id) => byField.has(id)).map((id) => byField.get(id));
  return tooLong(out) ? [] : out;
}
export const tooLong = (filters) => JSON.stringify(filters).length > FILTER_LIMITS.chars;

const lower = (v) => String(v ?? '').toLowerCase();
// Whatever case Talentia writes a login or a code in, the same one.
export const valueKey = (v) => String(v ?? '').trim().toLowerCase();
// Several PO numbers at once ("5000012, 5000014"): any of them.
export const numbersOf = (text) => String(text).split(/[\s,;]+/).filter(Boolean);

// A test of what a row says of one field: `v` its value (text, number, day, or a list of them; '' or null: empty),
// `words` its name when another than the value (a person's name, a state's words).
function testOf(f) {
  const kind = FIELD_KINDS[f.field];
  const blank = (v) => v == null || v === '' || (Array.isArray(v) && !v.length);
  if (f.op === 'empty') return ({ v }) => blank(v);
  if (f.op === 'notEmpty') return ({ v }) => !blank(v);
  if (f.op === 'in' || f.op === 'notIn') {
    const wanted = new Set(f.values.map(valueKey));
    const any = ({ v }) => (Array.isArray(v) ? v.some((x) => wanted.has(valueKey(x))) : !blank(v) && wanted.has(valueKey(v)));
    return f.op === 'in' ? any : (x) => !any(x);
  }
  if (f.op === 'has' || f.op === 'hasNot') {
    const parts = (f.field === 'number' ? numbersOf(f.text) : [f.text]).map(lower);
    const any = ({ v, words }) => {
      const said = lower([...(Array.isArray(v) ? v : [v]), words].filter((x) => x != null && x !== '').join(' '));
      return !!said && parts.some((p) => said.includes(p));
    };
    return f.op === 'has' ? any : (x) => !any(x);
  }
  if (kind === 'number') {
    // As shown: to the cent.
    const cents = (n) => Math.round(n * 100);
    return ({ v }) => !blank(v) && Number.isFinite(Number(v)) && (f.min == null || cents(Number(v)) >= cents(f.min)) && (f.max == null || cents(Number(v)) <= cents(f.max));
  }
  return ({ v }) => !blank(v) && (f.from == null || v >= f.from) && (f.to == null || v <= f.to);
}

// Whether a row passes every filter that applies to stage `stage`; null when none does (every row passes). A filter on a
// field this stage does not have never hides a row there.
export function filterTest(filters, stage, read) {
  const tests = (filters || []).filter((f) => appliesTo(f, stage)).map((f) => [f.field, testOf(f)]);
  return tests.length ? (row) => tests.every(([field, test]) => test(read(field, row))) : null;
}

// The values `rows` hold for a field, each with how many rows hold it, and how many hold none: { values: [{ value, words,
// n }], none }. The first way a value is written is kept (its case differs between lists).
export function valuesOf(rows, field, read) {
  const seen = new Map();
  let none = 0;
  for (const r of rows) {
    const { v, words } = read(field, r);
    const list = (Array.isArray(v) ? v : [v]).filter((x) => x != null && x !== '');
    if (!list.length) none += 1;
    for (const x of list) {
      const key = valueKey(x);
      const e = seen.get(key);
      if (e) e.n += 1;
      else seen.set(key, { value: String(x).trim(), words: (list.length === 1 && words) || '', n: 1 });
    }
  }
  return { values: [...seen.values()], none };
}
