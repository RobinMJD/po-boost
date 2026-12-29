// Purchase orders' advanced filters (1.92; by kind of value, 1.97): one filter per field of the list (lib/stages.js
// STAGE_COLUMNS), all of them applied together ("all of"), several values in one ("any of"). Pure functions: what a row
// says of a field is given by `read(field, row)` (ui/filter-words.js), as { v, words } below; views
// (lib/saved-views.js) keep them.
//   { field, op, ... }
//     text                  op has | hasNot | is | starts  text
//     pick, person          op in | notIn | all  values: [codes] ('@me': the user); op has | hasNot  text
//     text, pick, person    op re | notRe  text: a pattern (lib/text-pattern.js), matchCase: true when the case counts
//     state                 op in | notIn  values
//     number                op between  min and/or max (both included); op ne  value
//     date                  op between  from and/or to ("yyyy-MM-dd", both included); op rel  when (DATE_WHEN), days
//     period                op touch | cover | notTouch | within | starts | ends | before | after | in  values: periods, or
//                           relative ones ('@year', '@quarter+1', '@fy'); op running | over | coming | single | several
//     any kind              op empty | notEmpty
// What the dialog offers is not always one of these: "equals 5" is between 5 and 5 (choicesOf, choiceOf, filterAs), so
// that a view kept here filters the same in an earlier version wherever it can.
// A relative one ("this quarter", '@me') is kept as such, and read on the day it is applied (env: { today, fyStart, isMe }).
// One this version does not know (a field, a way to filter, a relative period), or whose pattern is refused, is kept as it
// is and not applied: problemOf says why, and the pages show it.
// A PO's attribute (1.97, 'attr:<key>') is filtered on as its kind asks, kept in the filter (`kind`): a view says the same
// where the attribute is not known. One not read from Talentia yet (or read in part) is neither empty nor any value: only
// "not read yet" (op unread) shows it.
// A field a row does not hold (a send not found in Talentia's lists, an old PO kept in short) counts as empty: only
// "empty" and the choices that leave out (NEGATIVE: "none of", "does not contain", "does not match"…) show it.
import { STAGE_COLUMNS, offeredColumns, attributeOfColumn, attributeKindOf, stageHas } from './stages.js';
import { ATTRIBUTE_KINDS, periodRangeOf, periodText, periodValue } from './attribute-defs.js';
import { fiscalYear } from './insights.js';
import { textPattern, PATTERN_LIMITS } from './text-pattern.js';
import { todayIso } from './format.js';

export { PATTERN_LIMITS };
export const FIELD_KINDS = Object.freeze({
  number: 'text', description: 'text',
  supplier: 'pick', supplierCode: 'pick', company: 'pick', currency: 'pick', department: 'pick', costCenter: 'pick', project: 'pick', nature: 'pick', budgetLine: 'pick', manualReceipt: 'pick',
  owner: 'person', createdBy: 'person', requester: 'person', lastReceiptBy: 'person', approver: 'person',
  approval: 'state', month: 'state', closed: 'state', status: 'state',
  amount: 'number', received: 'number', remaining: 'number', invoiced: 'number', amountInCurrency: 'number', waiting: 'number',
  date: 'date', approvedOn: 'date', realizationDate: 'date', lastReceipt: 'date',
});
// The invoices VDoc's list gives (1.98), filtered with the same dialog (views/invoices.js): each field a row property.
export const INVOICE_KINDS = Object.freeze({
  'inv:supplier': 'pick', 'inv:po': 'text', 'inv:number': 'text', 'inv:currency': 'pick', 'inv:entity': 'pick',
  'inv:amount': 'number', 'inv:due': 'date', 'inv:paid': 'date',
});
// The parts of the field list: the PO itself, its people, amounts, dates, then its attributes.
const GROUP_OF = { person: 'people', number: 'amounts', date: 'dates' };
export const FIELD_GROUPS = Object.freeze(['po', 'people', 'amounts', 'dates', 'attributes']);
export const groupOfField = (field) => (Object.hasOwn(INVOICE_KINDS, field) ? 'invoice'
  : attributeOfColumn(field) ? 'attributes' : field === 'waiting' ? 'dates' : GROUP_OF[FIELD_KINDS[field]] || 'po');
const TEXTS = ['has', 'hasNot', 're', 'notRe'];
const OPS = Object.freeze({
  text: ['has', 'hasNot', 'is', 'starts', 're', 'notRe', 'empty', 'notEmpty'],
  pick: ['in', 'notIn', ...TEXTS, 'empty', 'notEmpty'],
  person: ['in', 'notIn', ...TEXTS, 'empty', 'notEmpty'],
  state: ['in', 'notIn'],
  number: ['between', 'ne', 'empty', 'notEmpty'],
  date: ['between', 'rel', 'empty', 'notEmpty'],
  period: ['touch', 'cover', 'notTouch', 'within', 'starts', 'ends', 'in', 'before', 'after', 'running', 'over', 'coming', 'single', 'several', 'empty', 'notEmpty'],
});
const ATTRIBUTE_AS = Object.freeze({ list: 'pick', person: 'person', yesno: 'pick', text: 'text', number: 'number', date: 'date', period: 'period' });
// The choices that also show a PO with nothing in the field.
export const NEGATIVE = Object.freeze(['notIn', 'hasNot', 'notRe', 'ne', 'notTouch']);
// What a field is filtered as. `kind`: an attribute's, as kept with its filter (else as defined now).
export function fieldKind(field, kind = null) {
  if (Object.hasOwn(FIELD_KINDS, field)) return FIELD_KINDS[field];
  if (Object.hasOwn(INVOICE_KINDS, field)) return INVOICE_KINDS[field];
  return attributeOfColumn(field) ? ATTRIBUTE_AS[kind || attributeKindOf(field)] || null : null;
}
// A yes or no: only those two.
export const isYesNo = (field, kind = null) => field === 'manualReceipt' || (attributeOfColumn(field) != null && (kind || attributeKindOf(field)) === 'yesno');
// A field that can hold several values at once.
export const holdsSeveral = (field, kind = null) => field === 'approver' || field === 'budgetLine' || (attributeOfColumn(field) != null && (kind || attributeKindOf(field)) === 'list');
export function opsOf(field, kind = null) {
  const ops = isYesNo(field, kind) ? ['in', 'empty', 'notEmpty'] : [...(OPS[fieldKind(field, kind)] || [])];
  if (holdsSeveral(field, kind)) ops.splice(1, 0, 'all');
  return attributeOfColumn(field) && ops.length ? [...ops, 'unread', 'unverified'] : ops;
}
// The fields stage `stage` can be filtered on: those it can show now (the budget line: while the user has some, 1.93).
export const filterFields = (stage) => (stage === 'invoices' ? Object.keys(INVOICE_KINDS)
  : (STAGE_COLUMNS[stage] ? offeredColumns(stage) : []).filter((id) => fieldKind(id)));
export const appliesTo = (filter, stage) => filterFields(stage).includes(filter?.field);
// The stages a field can be filtered on.
export const stagesOfField = (field) => Object.keys(STAGE_COLUMNS).filter((id) => stageHas(id, field));

// Kept in views (20 of them, in the settings, their backups and the browser's own sync, 90 kB in all): 2,000 characters.
export const FILTER_LIMITS = Object.freeze({ text: 300, value: 120, chars: 2000 });

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const day = (v) => (typeof v === 'string' && DAY.test(v) ? v : null);

// ---------------------------------------------------------------- relative ones

// A date relative to today; `days` for the last and next ones.
export const DATE_WHEN = Object.freeze(['today', 'week', 'month', 'quarter', 'year', 'fy', 'last', 'next', 'past', 'future']);
export const MAX_DAYS = 3660;
export const ME = '@me';
const RELATIVE = /^@(year|quarter|month|fy)([+-]\d{1,2})?$/;
export const isRelative = (v) => RELATIVE.test(String(v));

const pad = (n) => String(n).padStart(2, '0');
const dayAfter = (iso, n) => {
  const d = new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)) + n));
  return d.toISOString().slice(0, 10);
};
const monthAfter = (ym, n) => {
  const at = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n;
  return `${Math.floor(at / 12)}-${pad((at % 12) + 1)}`;
};
const lastDayOf = (ym) => dayAfter(`${monthAfter(ym, 1)}-01`, -1);
const envOf = (env) => ({ today: env?.today || todayIso(), fyStart: env?.fyStart || 1, isMe: env?.isMe || (() => false) });

// The months of a relative period: { from, to } ("yyyy-MM").
function relativeMonths(value, { today, fyStart }) {
  const [, unit, by] = RELATIVE.exec(value);
  const n = Number(by || 0);
  const now = today.slice(0, 7);
  if (unit === 'month') return { from: monthAfter(now, n), to: monthAfter(now, n) };
  const size = unit === 'quarter' ? 3 : 12;
  const start = unit === 'fy' ? fiscalYear(today, fyStart).from.slice(0, 7) : unit === 'year' ? `${now.slice(0, 4)}-01` : `${now.slice(0, 4)}-${pad(Math.floor((Number(now.slice(5)) - 1) / 3) * 3 + 1)}`;
  const from = monthAfter(start, n * size);
  return { from, to: monthAfter(from, size - 1) };
}
// A period of a filter as it stands on the day (`env`): the one written, or a relative one's.
export function periodOn(value, env) {
  if (!isRelative(value)) return value;
  const { from, to } = relativeMonths(value, envOf(env));
  return periodText(from, to) || '';
}
// The days a relative date stands for, both included; one side null: no end.
export function daysOn({ when, days }, env) {
  const { today, fyStart } = envOf(env);
  if (when === 'today') return { from: today, to: today };
  if (when === 'past') return { from: null, to: dayAfter(today, -1) };
  if (when === 'future') return { from: dayAfter(today, 1), to: null };
  if (when === 'last') return { from: dayAfter(today, 1 - days), to: today };
  if (when === 'next') return { from: today, to: dayAfter(today, days - 1) };
  if (when === 'week') {
    // Monday to Sunday.
    const from = dayAfter(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
    return { from, to: dayAfter(from, 6) };
  }
  const { from, to } = relativeMonths(`@${when}`, { today, fyStart });
  return { from: `${from}-01`, to: lastDayOf(to) };
}

// ---------------------------------------------------------------- as kept

// One filter as kept, checked; null when it says nothing (no value, no bound). One this version does not know is kept as
// it is: it is shown, and not applied (problemOf).
export function cleanFilter(f) {
  if (!isMap(f) || typeof f.field !== 'string' || !f.field) return null;
  return readFilter(f) ?? (known(f) ? null : asIs(f));
}
const attributeKind = (f) => (attributeOfColumn(f.field) ? (f.kind === undefined ? attributeKindOf(f.field) : ATTRIBUTE_KINDS.includes(f.kind) ? f.kind : null) : null);
const knownPeriod = (v) => typeof v !== 'string' || isRelative(v) || !!periodRangeOf(v);
function known(f) {
  if (typeof f.op !== 'string' || !opsOf(f.field, attributeKind(f)).includes(f.op) || (attributeOfColumn(f.field) && !attributeKind(f))) return false;
  if (f.op === 'rel') return DATE_WHEN.includes(f.when);
  return fieldKind(f.field, attributeKind(f)) !== 'period' || !Array.isArray(f.values) || f.values.every(knownPeriod);
}
function asIs(f) {
  if (typeof f.op !== 'string' || !f.op || f.field.length > FILTER_LIMITS.value) return null;
  const kept = JSON.stringify(f);
  return kept.length > FILTER_LIMITS.chars ? null : JSON.parse(kept);
}
function readFilter(f) {
  if (!known(f)) return null;
  const own = attributeKind(f);
  const { field, op } = f;
  const at = own ? { field, kind: own } : { field };
  const kind = fieldKind(field, own);
  if (['empty', 'notEmpty', 'unread', 'unverified', 'running', 'over', 'coming', 'single', 'several'].includes(op)) return { ...at, op };
  // A pattern is kept as typed: a space counts.
  if (op === 're' || op === 'notRe') return typeof f.text === 'string' && f.text.trim() ? { ...at, op, text: f.text, ...(f.matchCase === true ? { matchCase: true } : {}) } : null;
  if (['has', 'hasNot', 'is'].includes(op) || (op === 'starts' && kind === 'text')) {
    const text = typeof f.text === 'string' ? f.text.replace(/\s+/g, ' ').trim().slice(0, FILTER_LIMITS.text) : '';
    return text ? { ...at, op, text } : null;
  }
  if (kind === 'period' || op === 'in' || op === 'notIn' || op === 'all') {
    const values = [...new Set((Array.isArray(f.values) ? f.values : []).filter((v) => typeof v === 'string' && v.trim() && v.length <= FILTER_LIMITS.value).map((v) => (kind === 'period' && !isRelative(v) ? periodValue(v) : v)))].sort();
    return values.length ? { ...at, op, values: op === 'before' || op === 'after' ? values.slice(0, 1) : values } : null;
  }
  if (op === 'ne') return num(f.value) == null ? null : { ...at, op, value: f.value };
  if (op === 'rel') {
    if (f.when !== 'last' && f.when !== 'next') return { ...at, op, when: f.when };
    return Number.isInteger(f.days) && f.days >= 1 && f.days <= MAX_DAYS ? { ...at, op, when: f.when, days: f.days } : null;
  }
  const read = kind === 'number' ? num : day;
  const [lo, hi] = kind === 'number' ? ['min', 'max'] : ['from', 'to'];
  let a = read(f[lo]);
  let b = read(f[hi]);
  if (a == null && b == null) return null;
  if (a != null && b != null && a > b) [a, b] = [b, a];
  return { ...at, op, ...(a != null ? { [lo]: a } : {}), ...(b != null ? { [hi]: b } : {}) };
}

// A filter's pattern, compiled once: { test } or { why }.
const patterns = new Map();
function patternOf(f) {
  const key = `${f.matchCase ? '1' : '0'}${f.text}`;
  if (!patterns.has(key)) {
    if (patterns.size > 12) patterns.clear();
    patterns.set(key, textPattern(f.text, { matchCase: f.matchCase }));
  }
  return patterns.get(key);
}
export const isPattern = (f) => f?.op === 're' || f?.op === 'notRe';
// Why a filter kept is not applied: 'unknown' (made by a newer PO Boost), or what is wrong with its pattern
// (lib/text-pattern.js `why`); null when it applies.
export const problemOf = (f) => (!known(f) ? 'unknown' : isPattern(f) ? patternOf(f).why || null : null);

// The filters as kept: each checked, one per field, in the order of the fields (the attributes after them, as set, and what
// is not known here). Never cut in silence: past FILTER_LIMITS.chars the dialog refuses them (tooLong), and here none of
// them is kept.
export function cleanFilters(list) {
  const byField = new Map();
  for (const f of Array.isArray(list) ? list.slice(0, 60) : []) {
    const c = cleanFilter(f);
    if (c && !byField.has(c.field)) byField.set(c.field, c);
  }
  const own = Object.keys(FIELD_KINDS);
  const out = [...own.filter((id) => byField.has(id)), ...[...byField.keys()].filter((id) => !own.includes(id))].map((id) => byField.get(id));
  return tooLong(out) ? [] : out;
}
export const tooLong = (filters) => JSON.stringify(filters).length > FILTER_LIMITS.chars;

// Whether PO Boost before 1.97 keeps filter `f`: it dropped, without a word, any it did not know from the views saved there.
const EARLIER_OPS = Object.freeze({
  text: ['has', 'hasNot', 'empty', 'notEmpty'], pick: ['in', 'notIn', 'has', 'empty', 'notEmpty'], person: ['in', 'notIn', 'has', 'empty', 'notEmpty'],
  state: ['in', 'notIn'], number: ['between', 'empty', 'notEmpty'], date: ['between', 'empty', 'notEmpty'],
});
export const keptBefore197 = (f) => (f?.field === 'manualReceipt' ? ['in', 'empty', 'notEmpty'] : (Object.hasOwn(FIELD_KINDS, f?.field) && EARLIER_OPS[FIELD_KINDS[f.field]]) || []).includes(f?.op);

// ---------------------------------------------------------------- as offered

// The ways to filter a field, as the dialog offers them: [{ id, group }] (`group`: 'relative', 'length', 'pattern', 'set';
// none for the first ones).
const CHOICES = Object.freeze({
  text: ['has', 'hasNot', 'is', 'starts', 'pattern:re', 'pattern:notRe', 'set:empty', 'set:notEmpty'],
  pick: ['in', 'notIn', 'has', 'hasNot', 'pattern:re', 'pattern:notRe', 'set:empty', 'set:notEmpty'],
  state: ['in', 'notIn'],
  yesno: ['yes', 'no', 'set:empty', 'set:notEmpty'],
  number: ['between', 'eq', 'ne', 'min', 'max', 'set:empty', 'set:notEmpty'],
  date: ['between', 'on', 'since', 'until', ...DATE_WHEN.map((w) => `relative:rel-${w}`), 'set:empty', 'set:notEmpty'],
  period: ['touch', 'cover', 'notTouch', 'within', 'starts', 'ends', 'in', 'before', 'after', 'relative:running', 'relative:over', 'relative:coming', 'length:single', 'length:several', 'set:empty', 'set:notEmpty'],
});
// `several`: whether the field holds several values (an attribute says it: its definition); `fyStart`: the fiscal year is
// offered when it is not the calendar one; `now`: the choice made, always offered.
export function choicesOf(field, kind = null, { several = holdsSeveral(field, kind), fyStart = 1, now = null } = {}) {
  const as = fieldKind(field, kind);
  if (!as) return [];
  const ids = [...CHOICES[isYesNo(field, kind) ? 'yesno' : as === 'person' ? 'pick' : as]];
  if (holdsSeveral(field, kind) && (several || now === 'all')) ids.splice(1, 0, 'all');
  if (attributeOfColumn(field)) ids.push('set:unread', 'set:unverified');
  return ids.map((x) => (x.includes(':') ? { group: x.split(':')[0], id: x.split(':')[1] } : { group: null, id: x }))
    .filter(({ id }) => id !== 'rel-fy' || fyStart !== 1 || now === id);
}
// The choice a kept filter shows as.
export function choiceOf(f) {
  const kind = fieldKind(f.field, f.kind);
  if (isYesNo(f.field, f.kind) && f.op === 'in') return f.values.length > 1 ? 'notEmpty' : f.values[0] === 'yes' ? 'yes' : 'no';
  if (f.op === 'rel') return `rel-${f.when}`;
  if (f.op !== 'between') return f.op;
  const [a, b, [one, from, to]] = kind === 'number' ? [f.min, f.max, ['eq', 'min', 'max']] : [f.from, f.to, ['on', 'since', 'until']];
  return a == null ? to : b == null ? from : a === b ? one : 'between';
}
// The filter a choice makes, checked; null while it says nothing. `d`: { field, kind, one (a number or a day), min, max,
// from, to, days, text, matchCase, values }.
export function filterAs(choice, d) {
  const at = { field: d.field, ...(d.kind ? { kind: d.kind } : {}) };
  const between = (x) => cleanFilter({ ...at, op: 'between', ...x });
  switch (choice) {
    case 'yes': case 'no': return cleanFilter({ ...at, op: 'in', values: [choice] });
    case 'eq': return between({ min: d.one, max: d.one });
    case 'min': return between({ min: d.one });
    case 'max': return between({ max: d.one });
    case 'on': return between({ from: d.one, to: d.one });
    case 'since': return between({ from: d.one });
    case 'until': return between({ to: d.one });
    case 'between': return between({ min: d.min, max: d.max, from: d.from, to: d.to });
    case 'ne': return cleanFilter({ ...at, op: 'ne', value: d.one });
    default: return choice.startsWith('rel-') ? cleanFilter({ ...at, op: 'rel', when: choice.slice(4), days: d.days })
      : cleanFilter({ ...at, op: choice, text: d.text, matchCase: d.matchCase, values: d.values });
  }
}

// ---------------------------------------------------------------- applied

const lower = (v) => String(v ?? '').toLowerCase();
// Whatever case Talentia writes a login or a code in, the same one.
export const valueKey = (v) => String(v ?? '').trim().toLowerCase();
// Several PO numbers at once ("5000012, 5000014"): any of them.
export const numbersOf = (text) => String(text).split(/[\s,;]+/).filter(Boolean);

const listOf = (x) => (Array.isArray(x) ? x : [x]).filter((y) => y != null && y !== '');
const isBlank = (v) => !listOf(v).length;
// The months of a value, read once per spelling.
const ranges = new Map();
function monthsOf(v) {
  if (!ranges.has(v)) {
    if (ranges.size > 5000) ranges.clear();
    ranges.set(v, periodRangeOf(v));
  }
  return ranges.get(v);
}
// Periods that follow or overlap each other, as one: a half-year is within its two quarters.
function joined(periods) {
  const out = [];
  for (const p of [...periods].sort((a, b) => a.from.localeCompare(b.from))) {
    const last = out.at(-1);
    if (last && p.from <= monthAfter(last.to, 1)) last.to = p.to > last.to ? p.to : last.to;
    else out.push({ ...p });
  }
  return out;
}
const PERIOD_IS = Object.freeze({
  touch: (p, w) => p.to >= w.from && p.from <= w.to,
  cover: (p, w) => p.from <= w.from && p.to >= w.to,
  within: (p, w) => p.from >= w.from && p.to <= w.to,
  starts: (p, w) => p.from >= w.from && p.from <= w.to,
  ends: (p, w) => p.to >= w.from && p.to <= w.to,
  before: (p, w) => p.to < w.from,
  after: (p, w) => p.from > w.to,
  in: (p, w) => p.from === w.from && p.to === w.to,
});
function periodTest(f, env) {
  const now = env.today.slice(0, 7);
  const alone = {
    running: (p) => p.from <= now && p.to >= now, over: (p) => p.to < now, coming: (p) => p.from > now,
    single: (p) => p.from.slice(0, 4) === p.to.slice(0, 4), several: (p) => p.from.slice(0, 4) !== p.to.slice(0, 4),
  }[f.op];
  const wanted = alone ? [] : f.values.map((v) => (isRelative(v) ? relativeMonths(v, env) : periodRangeOf(v))).filter(Boolean);
  const is = alone || ((p) => (f.op === 'within' ? joined(wanted) : wanted).some((w) => PERIOD_IS[f.op === 'notTouch' ? 'touch' : f.op](p, w)));
  const any = ({ v }) => {
    const p = isBlank(v) ? null : monthsOf(v);
    return !!p && is(p);
  };
  return f.op === 'notTouch' ? (x) => !any(x) : any;
}

// A test of what a row says of one field: `v` its value (text, number, day, or a list of them; '' or null: empty),
// `words` its name when another than the value (a person's name, a state's words; a list, for several values), `unread` when
// it is not known.
export function testOf(f, env) {
  if (f.op === 'unread') return ({ unread }) => !!unread && unread !== 'unverified';
  if (f.op === 'unverified') return ({ unread }) => unread === 'unverified';
  const test = knownTest(f, envOf(env));
  return (x) => !x.unread && test(x);
}
function knownTest(f, env) {
  const kind = fieldKind(f.field, f.kind);
  if (f.op === 'empty') return ({ v }) => isBlank(v);
  if (f.op === 'notEmpty') return ({ v }) => !isBlank(v);
  if (kind === 'period') return periodTest(f, env);
  if (f.op === 'in' || f.op === 'notIn' || f.op === 'all') {
    const wanted = new Set(f.values.map(valueKey));
    // The user, whichever way the field writes people (a login, a name, "Name (login)").
    const me = kind === 'person' && wanted.delete(ME);
    const one = (x) => wanted.has(valueKey(x)) || (me && env.isMe(x));
    if (f.op === 'all') {
      return ({ v }) => {
        const held = new Set(listOf(v).map(valueKey));
        return [...wanted].every((x) => held.has(x)) && (!me || listOf(v).some((x) => env.isMe(x)));
      };
    }
    const any = ({ v }) => listOf(v).some(one);
    return f.op === 'in' ? any : (x) => !any(x);
  }
  if (isPattern(f)) {
    const { test } = patternOf(f);
    const any = ({ v, words }) => [...listOf(v), ...listOf(words)].some((x) => test(String(x)));
    return f.op === 're' ? any : (x) => !any(x);
  }
  if (['has', 'hasNot', 'is', 'starts'].includes(f.op)) {
    const parts = (f.field === 'number' ? numbersOf(f.text) : [f.text]).map(lower);
    if (f.op === 'is' || f.op === 'starts') {
      const like = f.op === 'is' ? (s, p) => s === p : (s, p) => s.startsWith(p);
      return ({ v, words }) => [...listOf(v), ...listOf(words)].some((x) => parts.some((p) => like(lower(x).replace(/\s+/g, ' ').trim(), p)));
    }
    const any = ({ v, words }) => {
      const said = lower([...listOf(v), ...listOf(words)].join(' '));
      return !!said && parts.some((p) => said.includes(p));
    };
    return f.op === 'has' ? any : (x) => !any(x);
  }
  if (kind === 'number') {
    // As shown: to the cent.
    const cents = (n) => Math.round(n * 100);
    const is = (v) => !isBlank(v) && Number.isFinite(Number(v));
    if (f.op === 'ne') return ({ v }) => !(is(v) && cents(Number(v)) === cents(f.value));
    return ({ v }) => is(v) && (f.min == null || cents(Number(v)) >= cents(f.min)) && (f.max == null || cents(Number(v)) <= cents(f.max));
  }
  const { from, to } = f.op === 'rel' ? daysOn(f, env) : f;
  return ({ v }) => !isBlank(v) && (from == null || v >= from) && (to == null || v <= to);
}

// Whether a row passes every filter that applies to stage `stage`; null when none does (every row passes). A filter on a
// field this stage does not have, or one not applied (problemOf), never hides a row there.
export function filterTest(filters, stage, read, env) {
  const tests = (filters || []).filter((f) => appliesTo(f, stage) && !problemOf(f)).map((f) => [f.field, testOf(f, env)]);
  return tests.length ? (row) => tests.every(([field, test]) => test(read(field, row))) : null;
}

// The values `rows` hold for a field, each with how many rows hold it, and how many hold none: { values: [{ value, words,
// n }], none, unread (those not known) }. The first way a value is written is kept (its case differs between lists).
export function valuesOf(rows, field, read) {
  const seen = new Map();
  // The same period written two ways is one.
  const keyOf = fieldKind(field) === 'period' ? (v) => valueKey(periodValue(v)) : valueKey;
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
    const list = listOf(v);
    const names = Array.isArray(words) && words.length === list.length ? words : list.length === 1 ? listOf(words) : [];
    if (!list.length) none += 1;
    for (const [i, x] of list.entries()) {
      const key = keyOf(x);
      const e = seen.get(key);
      if (e) e.n += 1;
      else seen.set(key, { value: String(x).trim(), words: names[i] || '', n: 1 });
    }
  }
  return { values: [...seen.values()], none, unread, unverified };
}
