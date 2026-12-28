// Purchase orders' advanced filters (1.92): one filter per field of the list (lib/stages.js STAGE_COLUMNS), all of them
// applied together ("all of"), several values in one ("any of"). Pure functions: what a row says of a field is given by
// `read(field, row)` (ui/advanced-filters.js), as { v, words } below; views (lib/saved-views.js) keep them.
//   { field, op, ... }
//     text                  op has | hasNot  text
//     pick, person, state   op in | notIn  values: [codes]; op has  text
//     number                op between  min and/or max (both included)
//     date                  op between  from and/or to ("yyyy-MM-dd", both included)
//     period                op between  from and/or to (days: the period has a month in between); in | notIn, as pick
//     any kind              op empty | notEmpty
// A PO's attribute (1.97, 'attr:<key>') is filtered on as its kind asks, kept in the filter (`kind`): a view says the same
// where the attribute is not known. One not read from Talentia yet (or read in part) is neither empty nor any value: only
// "not read yet" (op unread) shows it.
// A field a row does not hold (a send not found in Talentia's lists, an old PO kept in short) counts as empty: only
// "empty", "none of" and "does not contain" show it.
import { STAGE_COLUMNS, offeredColumns, attributeOfColumn, attributeKindOf, stageHas } from './stages.js';
import { ATTRIBUTE_KINDS, periodRangeOf, periodValue } from './attribute-defs.js';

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
  period: ['between', 'in', 'notIn', 'empty', 'notEmpty'],
});
const ATTRIBUTE_AS = Object.freeze({ list: 'pick', person: 'pick', yesno: 'pick', text: 'text', number: 'number', date: 'date', period: 'period' });
// What a field is filtered as. `kind`: an attribute's, as kept with its filter (else as defined now).
export function fieldKind(field, kind = null) {
  if (Object.hasOwn(FIELD_KINDS, field)) return FIELD_KINDS[field];
  return attributeOfColumn(field) ? ATTRIBUTE_AS[kind || attributeKindOf(field)] || null : null;
}
// A yes or no: only those two.
export const isYesNo = (field, kind = null) => field === 'manualReceipt' || (attributeOfColumn(field) != null && (kind || attributeKindOf(field)) === 'yesno');
export function opsOf(field, kind = null) {
  const ops = isYesNo(field, kind) ? ['in', 'empty', 'notEmpty'] : OPS[fieldKind(field, kind)] || [];
  return attributeOfColumn(field) && ops.length ? [...ops, 'unread', 'unverified'] : ops;
}
// The fields stage `stage` can be filtered on: those it can show now (the budget line: while the user has some, 1.93).
export const filterFields = (stage) => (STAGE_COLUMNS[stage] ? offeredColumns(stage) : []).filter((id) => fieldKind(id));
export const appliesTo = (filter, stage) => filterFields(stage).includes(filter?.field);
// The stages a field can be filtered on.
export const stagesOfField = (field) => Object.keys(STAGE_COLUMNS).filter((id) => stageHas(id, field));

// Kept in views (20 of them, in the settings, their backups and the browser's own sync, 90 kB in all): 2,000 characters.
export const FILTER_LIMITS = Object.freeze({ text: 300, value: 120, chars: 2000 });

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const day = (v) => (typeof v === 'string' && DAY.test(v) ? v : null);

// One filter as kept, checked; null when it says nothing (no value, no bound) or is not known.
export function cleanFilter(f) {
  if (!isMap(f) || typeof f.field !== 'string') return null;
  const own = attributeOfColumn(f.field) ? (ATTRIBUTE_KINDS.includes(f.kind) ? f.kind : attributeKindOf(f.field)) : null;
  if (!opsOf(f.field, own).includes(f.op)) return null;
  const { op } = f;
  const field = f.field;
  const at = own ? { field, kind: own } : { field };
  if (op === 'empty' || op === 'notEmpty' || op === 'unread' || op === 'unverified') return { ...at, op };
  if (op === 'has' || op === 'hasNot') {
    const text = typeof f.text === 'string' ? f.text.replace(/\s+/g, ' ').trim().slice(0, FILTER_LIMITS.text) : '';
    return text ? { ...at, op, text } : null;
  }
  if (op === 'in' || op === 'notIn') {
    const values = [...new Set((Array.isArray(f.values) ? f.values : []).filter((v) => typeof v === 'string' && v.trim() && v.length <= FILTER_LIMITS.value).map((v) => (own === 'period' ? periodValue(v) : v)))].sort();
    return values.length ? { ...at, op, values } : null;
  }
  const kind = fieldKind(field, own);
  const read = kind === 'number' ? num : day;
  const [lo, hi] = kind === 'number' ? ['min', 'max'] : ['from', 'to'];
  let a = read(f[lo]);
  let b = read(f[hi]);
  if (a == null && b == null) return null;
  if (a != null && b != null && a > b) [a, b] = [b, a];
  return { ...at, op, ...(a != null ? { [lo]: a } : {}), ...(b != null ? { [hi]: b } : {}) };
}

// The filters as kept: each checked, one per field, in the order of the fields (the attributes after them, as set). Never cut in silence: past
// FILTER_LIMITS.chars the dialog refuses them (tooLong), and here none of them is kept.
export function cleanFilters(list) {
  const byField = new Map();
  for (const f of Array.isArray(list) ? list.slice(0, 60) : []) {
    const c = cleanFilter(f);
    if (c && !byField.has(c.field)) byField.set(c.field, c);
  }
  const out = [...Object.keys(FIELD_KINDS), ...[...byField.keys()].filter((id) => attributeOfColumn(id))].filter((id) => byField.has(id)).map((id) => byField.get(id));
  return tooLong(out) ? [] : out;
}
export const tooLong = (filters) => JSON.stringify(filters).length > FILTER_LIMITS.chars;

const lower = (v) => String(v ?? '').toLowerCase();
// Whatever case Talentia writes a login or a code in, the same one.
export const valueKey = (v) => String(v ?? '').trim().toLowerCase();
// A value of a field filtered as `kind`: the same period written two ways is one.
const keyAs = (kind) => (kind === 'period' ? (v) => valueKey(periodValue(v)) : valueKey);
// Several PO numbers at once ("5000012, 5000014"): any of them.
export const numbersOf = (text) => String(text).split(/[\s,;]+/).filter(Boolean);

// A test of what a row says of one field: `v` its value (text, number, day, or a list of them; '' or null: empty),
// `words` its name when another than the value (a person's name, a state's words), `unread` when it is not known.
function testOf(f) {
  if (f.op === 'unread') return ({ unread }) => !!unread && unread !== 'unverified';
  if (f.op === 'unverified') return ({ unread }) => unread === 'unverified';
  const test = knownTest(f);
  return (x) => !x.unread && test(x);
}
function knownTest(f) {
  const kind = fieldKind(f.field, f.kind);
  const blank = (v) => v == null || v === '' || (Array.isArray(v) && !v.length);
  if (f.op === 'empty') return ({ v }) => blank(v);
  if (f.op === 'notEmpty') return ({ v }) => !blank(v);
  if (f.op === 'in' || f.op === 'notIn') {
    const key = keyAs(kind);
    const wanted = new Set(f.values.map(key));
    const any = ({ v }) => (Array.isArray(v) ? v.some((x) => wanted.has(key(x))) : !blank(v) && wanted.has(key(v)));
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
  if (kind === 'period') {
    return ({ v }) => {
      const p = blank(v) ? null : periodRangeOf(v);
      return !!p && (f.from == null || p.to >= f.from.slice(0, 7)) && (f.to == null || p.from <= f.to.slice(0, 7));
    };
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
// n }], none, unread (those not known) }. The first way a value is written is kept (its case differs between lists).
export function valuesOf(rows, field, read) {
  const seen = new Map();
  const keyOf = keyAs(fieldKind(field));
  let none = 0;
  let unread = 0;
  let unverified = 0;
  for (const r of rows) {
    const { v, words, unread: unknown } = read(field, r);
    if (unknown) {
      if (unknown === 'unverified') unverified += 1;
      else unread += 1;
      continue;
    }
    const list = (Array.isArray(v) ? v : [v]).filter((x) => x != null && x !== '');
    if (!list.length) none += 1;
    for (const x of list) {
      const key = keyOf(x);
      const e = seen.get(key);
      if (e) e.n += 1;
      else seen.set(key, { value: String(x).trim(), words: (list.length === 1 && words) || '', n: 1 });
    }
  }
  return { values: [...seen.values()], none, unread, unverified };
}
