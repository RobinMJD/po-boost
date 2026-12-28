// Received against time: how much of a purchase order is received, and how far along the period it covers is, so that
// receipts running ahead of time (the PO will run out early) or behind it (unspent, or receipts late) show at a glance.
// Pure. Days are ISO dates (YYYY-MM-DD) in local time; a period includes its first and last days.
//
// A PO's period, the first one found:
//   saved        set by the user for this PO (kept on this computer, and in backups)
//   description  named in its description: "Q4 2026", "T1 2027", "S2 2026", "H1-26", "Oct 2026", "octobre à décembre 2026",
//                "10/2026", "01/10/2026 - 31/12/2026", "Maintenance 2026"...
//   dates        from its PO date to its expected delivery date (Talentia's "date de réalisation"), when that is later
import { isValidIso, daysBetween, todayIso, numberFormat, localeOf } from './format.js';
import { orderKey } from './po-key.js';

// Received within 10 points of the time elapsed: on pace (a hair more, so that floating point never moves the line).
export const ON_PACE = 0.1;
const SLACK = 1e-9;
export const MAX_PERIOD_DAYS = 3660;
const MIN_YEAR = 2000;
const MAX_YEAR = 2099;
// Years a description may name around its PO's year: further away, the number is something else (a reference).
const YEAR_WINDOW = 3;
const CENT = 0.005;

const pad = (n) => String(n).padStart(2, '0');
const isoOf = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const daysIn = (y, m) => new Date(y, m, 0).getDate();
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

// "2026-11-27", "2026-11-27 17:23:00.63" → "2026-11-27"; '' when not a date.
export function isoDay(value) {
  const s = String(value ?? '').trim().slice(0, 10);
  return isValidIso(s) ? s : '';
}

export function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return todayIso(new Date(y, m - 1, d + n));
}

// Why a period cannot be used ('missing', 'range', 'order', 'long'), or null.
export function checkPeriod(p) {
  if (!p || typeof p.start !== 'string' || typeof p.end !== 'string' || !isValidIso(p.start) || !isValidIso(p.end)) return 'missing';
  const years = [p.start, p.end].map((d) => Number(d.slice(0, 4)));
  if (years.some((y) => y < MIN_YEAR || y > MAX_YEAR)) return 'range';
  if (p.end < p.start) return 'order';
  if (daysBetween(p.start, p.end) + 1 > MAX_PERIOD_DAYS) return 'long';
  return null;
}

export const periodKey = orderKey;

// A received share as a whole percentage: never 100 for what is not all received, nor 0 for something received.
export function wholePct(share) {
  const pct = Math.round(share * 100);
  if (share > 0 && share < 1) return Math.min(99, Math.max(1, pct));
  return pct;
}

// "30 %": never "100 %" for what is not all received, nor "0 %" for something received.
export function pctText(share, lang = 'en') {
  if (share == null || !Number.isFinite(share)) return '—';
  const f = numberFormat(localeOf(lang), { style: 'percent', maximumFractionDigits: 0 });
  if (share > 0 && share < 0.01) return `< ${f.format(0.01)}`;
  if (share > 0.99 && share < 1) return f.format(0.99);
  if (share > 1 && share < 1.01) return `> ${f.format(1)}`;
  return f.format(share);
}

// ---------------------------------------------------------------- the period a description names

const MONTHS = [
  ['janvier', 'january', 'janv', 'jan'], ['fevrier', 'february', 'fevr', 'feb', 'fev'], ['march', 'mars', 'mar'],
  ['avril', 'april', 'avr', 'apr'], ['may', 'mai'], ['juin', 'june', 'jun'], ['juillet', 'july', 'juil', 'jul'],
  ['august', 'aout', 'aug', 'aou'], ['septembre', 'september', 'sept', 'sep'], ['octobre', 'october', 'oct'],
  ['novembre', 'november', 'nov'], ['decembre', 'december', 'dec'],
];
const MONTH_OF = new Map(MONTHS.flatMap((words, i) => words.map((w) => [w, i + 1])));

const B = '(?<![a-z0-9])';
const MONTH = `(${[...MONTH_OF.keys()].sort((a, b) => b.length - a.length).join('|')})(?![a-z])\\.?`;
// Between a period and its year: "Q4 2026", "Q4-2026", "Q4'26", "oct. 2026".
const SEP = "[\\s\\-/'.,_]*";
// A year: four digits, or two after an apostrophe, a dash or a slash ("Q4'26", "Q4-26"); after a space, two digits
// only end the description ("… Q4 26"). Months take two digits only after an apostrophe, a dash or a slash ("Oct 26"
// is a day).
const YEAR = "(20\\d{2}|(?<=['\\-/])\\d{2}|(?<=\\s)\\d{2}(?=[\\s\\u0000]*$))";
const MONTH_YEAR = "(20\\d{2}|(?<=['\\-/])\\d{2})";
const END = '(?![0-9])';
// Between a year written first and its month ("2026 Nov", "2026-Nov"), but not "2026 - Nov": two things there.
const NEAR = '(?:\\s+|[\\-/._])';
// A range that has its year in front ("2026 Q1-Q3"), not one more at its end.
const NO_YEAR = "(?![\\s\\-/'.,_]*\\d)";
// Between the two ends of a range.
const TO = "\\s*(?:-|/|\\+|&|->|→|>|a|au|to|et|and|until|jusqu'?(?:a|au))\\s*";
const TO_DATE = "\\s*(?:-|->|→|>|a|au|to|until|jusqu'?(?:a|au))\\s*";
const DATE = '(\\d{1,2})[/.\\-](\\d{1,2})[/.\\-](20\\d{2}|\\d{2})';
// The same words as \s*(?:er|…)?\s*, without two \s* side by side: spaces after a digit were read again from each one
// (1.64.4).
const ORDINAL = '(?:\\s*(?:er|re|e|eme|nd|st|rd|th))?\\s*';
// A day of the month, as written before or after a month's name ("1er", "31", "15th").
const DAY = '(\\d{1,2})(?:er|st|nd|rd|th)?';
// What a rule read is replaced with: no later rule reads it again, nor reaches across it.
const READ = '\u0000';
// Items of a list sharing one year ("Oct, Nov and Dec 2026", "Q1+Q2+Q3 2026").
const LIST_SEP = '\\s*(?:,(?:\\s*(?:and(?![a-z])|et(?![a-z])|&))?|\\+|/|&|-|and(?![a-z])|et(?![a-z]))\\s*';
const MONTH_ITEM = MONTH.replace('(', '(?:');

const yearOf = (s) => {
  const n = Number(String(s).replace(/\D/g, ''));
  return n < 100 ? 2000 + n : n;
};
const monthOf = (s) => MONTH_OF.get(s) || null;
const quarter = (y, q) => [isoOf(y, q * 3 - 2, 1), isoOf(y, q * 3, daysIn(y, q * 3))];
const half = (y, n) => (n === 1 ? [isoOf(y, 1, 1), isoOf(y, 6, 30)] : [isoOf(y, 7, 1), isoOf(y, 12, 31)]);
const months = (y1, m1, y2, m2) => [isoOf(y1, m1, 1), isoOf(y2, m2, daysIn(y2, m2))];
// A range written with one year ("Nov-Feb 2027", "Q4-Q1 2027") starts the year before when it wraps.
const wrap = (a, b, y) => (b < a ? y - 1 : y);
const day = (d, m, y) => {
  const iso = isoOf(yearOf(y), Number(m), Number(d));
  return isValidIso(iso) ? iso : null;
};
// "1er octobre au 31 décembre 2026": the first day takes the last one's year, the year before when it comes later.
const days = (d1, m1, y1, d2, m2, y2) => {
  const end = yearOf(y2);
  const start = y1 ? yearOf(y1) : m1 * 100 + Number(d1) > m2 * 100 + Number(d2) ? end - 1 : end;
  return [day(d1, m1, start), day(d2, m2, end)];
};

const inOrder = (a, b) => a < b;

// A list ("Nov, Dec, Jan 2027") as [first year, first, last year, last]; null for two items without a comma (a range).
// Items out of order ("Q3, Q1") are all in the year written.
const listed = (list, items, y, inYear) => {
  if (items.length < 3 && !list.includes(',')) return null;
  const run = items.every((v, i) => !i || v === (items[i - 1] % inYear) + 1);
  const a = run ? items[0] : Math.min(...items);
  const b = run ? items.at(-1) : Math.max(...items);
  return [wrap(a, b, y), a, y, b];
};
const listRule = (item, year, numberOf, inYear, rangeOf) => [
  new RegExp(`${B}(${item}(?:${LIST_SEP}${item})+)${SEP}${year}${END}`, 'gd'),
  (m) => {
    const items = m[1].match(new RegExp(item, 'g')).map(numberOf);
    const found = listed(m[1], items, yearOf(m[2]), inYear);
    return found && rangeOf(...found);
  },
  [null, 'y1'],
];

// Most precise first: once a rule reads part of the text, the next ones neither read it again nor reach across it.
// A rule without a range reads a single day, so that no later rule takes its month or year for a period. Each rule's
// third entry names what its groups hold, in order: d day, m month as a number, M month by its name, q quarter, h half,
// y year; 0 the period's first day, 1 its last (lib/renew.js rewrites them for the next period).
const RULES = [
  [new RegExp(`(?<![0-9])${DATE}${TO_DATE}${DATE}${END}`, 'gd'), (m) => [day(m[1], m[2], m[3]), day(m[4], m[5], m[6])], ['d0', 'm0', 'y0', 'd1', 'm1', 'y1']],
  [new RegExp(`(?<![0-9])(20\\d{2})-(\\d{2})-(\\d{2})${TO_DATE}(20\\d{2})-(\\d{2})-(\\d{2})${END}`, 'gd'), (m) => [day(m[3], m[2], m[1]), day(m[6], m[5], m[4])], ['y0', 'm0', 'd0', 'y1', 'm1', 'd1']],
  [new RegExp(`${B}${DAY}\\s*${MONTH}(?:${SEP}(20\\d{2}))?${TO_DATE}${DAY}\\s*${MONTH}${SEP}(20\\d{2})${END}`, 'gd'),
    (m) => days(m[1], monthOf(m[2]), m[3], m[4], monthOf(m[5]), m[6]), ['d0', 'M0', 'y0', 'd1', 'M1', 'y1']],
  [new RegExp(`${B}${MONTH}\\s*${DAY}(?:,?\\s*(20\\d{2}))?${TO_DATE}${MONTH}\\s*${DAY},?\\s*(20\\d{2})${END}`, 'gd'),
    (m) => days(m[2], monthOf(m[1]), m[3], m[5], monthOf(m[4]), m[6]), ['M0', 'd0', 'y0', 'M1', 'd1', 'y1']],
  listRule(MONTH_ITEM, MONTH_YEAR, (s) => monthOf(s.replace('.', '')), 12, months),
  listRule('[qt][1-4](?![a-z0-9])', YEAR, (s) => Number(s[1]), 4, (y1, a, y2, b) => [quarter(y1, a)[0], quarter(y2, b)[1]]),
  listRule('[sh][12](?![a-z0-9])', YEAR, (s) => Number(s[1]), 2, (y1, a, y2, b) => [half(y1, a)[0], half(y2, b)[1]]),
  [new RegExp(`${B}${MONTH}${SEP}${MONTH_YEAR}${TO}${MONTH}${SEP}${MONTH_YEAR}${END}`, 'gd'),
    (m) => months(yearOf(m[2]), monthOf(m[1]), yearOf(m[4]), monthOf(m[3])), ['M0', 'y0', 'M1', 'y1']],
  // The year first (1.97: "2026 Sep - 2027 Mar"), before "Sep - 2027" is read as one month.
  [new RegExp(`(?<![0-9])(20\\d{2})${NEAR}${MONTH}${TO}(20\\d{2})${NEAR}${MONTH}`, 'gd'),
    (m) => months(Number(m[1]), monthOf(m[2]), Number(m[3]), monthOf(m[4])), ['y0', 'M0', 'y1', 'M1']],
  [new RegExp(`(?<![0-9])(20\\d{2})${NEAR}${MONTH}${TO}${MONTH}${NO_YEAR}`, 'gd'),
    (m) => inOrder(monthOf(m[2]), monthOf(m[3])) && months(Number(m[1]), monthOf(m[2]), Number(m[1]), monthOf(m[3])), ['y0', 'M0', 'M1']],
  [new RegExp(`${B}${MONTH}${TO}${MONTH}${SEP}${MONTH_YEAR}${END}`, 'gd'), (m) => {
    const [a, b, y] = [monthOf(m[1]), monthOf(m[2]), yearOf(m[3])];
    return months(wrap(a, b, y), a, y, b);
  }, ['M0', 'M1', 'y1']],
  [new RegExp(`(?<![0-9/.\\-])(0?[1-9]|1[0-2])[/.](20\\d{2})${TO_DATE}(0?[1-9]|1[0-2])[/.](20\\d{2})(?![0-9/.\\-])`, 'gd'),
    (m) => months(Number(m[2]), Number(m[1]), Number(m[4]), Number(m[3])), ['m0', 'y0', 'm1', 'y1']],
  [new RegExp(`(?<![0-9])\\d{1,2}[/.\\-]\\d{1,2}[/.\\-](?:20\\d{2}|\\d{2})${END}`, 'gd'), null],
  [new RegExp(`(?<![0-9])20\\d{2}-\\d{2}-\\d{2}${END}`, 'gd'), null],
  [new RegExp(`${B}\\d{1,2}(?:er|st|nd|rd|th)?\\s*${MONTH}(?:${SEP}20\\d{2})?${END}`, 'gd'), null],
  [new RegExp(`${B}${MONTH}\\s*\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s*20\\d{2})?(?![a-z0-9])`, 'gd'), null],
  [new RegExp(`(?<![0-9])(20\\d{2})${SEP}[qt]([1-4])${TO}(20\\d{2})${SEP}[qt]([1-4])(?![a-z0-9])`, 'gd'),
    (m) => [quarter(Number(m[1]), Number(m[2]))[0], quarter(Number(m[3]), Number(m[4]))[1]], ['y0', 'q0', 'y1', 'q1']],
  [new RegExp(`(?<![0-9])(20\\d{2})${NEAR}[qt]([1-4])${TO}[qt]([1-4])(?![a-z0-9])${NO_YEAR}`, 'gd'),
    (m) => inOrder(Number(m[2]), Number(m[3])) && [quarter(Number(m[1]), Number(m[2]))[0], quarter(Number(m[1]), Number(m[3]))[1]], ['y0', 'q0', 'q1']],
  [new RegExp(`${B}[qt]([1-4])${SEP}(20\\d{2}|(?<=['\\-/])\\d{2})${TO}[qt]([1-4])${SEP}${YEAR}${END}`, 'gd'),
    (m) => [quarter(yearOf(m[2]), Number(m[1]))[0], quarter(yearOf(m[4]), Number(m[3]))[1]], ['q0', 'y0', 'q1', 'y1']],
  [new RegExp(`${B}[qt]([1-4])${TO}[qt]([1-4])${SEP}${YEAR}${END}`, 'gd'), (m) => {
    const [a, b, y] = [Number(m[1]), Number(m[2]), yearOf(m[3])];
    return [quarter(wrap(a, b, y), a)[0], quarter(y, b)[1]];
  }, ['q0', 'q1', 'y1']],
  [new RegExp(`${B}[qt]([1-4])${SEP}${YEAR}${END}`, 'gd'), (m) => quarter(yearOf(m[2]), Number(m[1])), ['q0', 'y0']],
  [new RegExp(`(?<![0-9])(20\\d{2})${SEP}[qt]([1-4])(?![a-z0-9])`, 'gd'), (m) => quarter(Number(m[1]), Number(m[2])), ['y0', 'q0']],
  [new RegExp(`${B}([1-4])${ORDINAL}(?:trimestre|quarter)\\s*(?:de\\s+|of\\s+)?(20\\d{2})${END}`, 'gd'), (m) => quarter(Number(m[2]), Number(m[1])), ['q0', 'y0']],
  [new RegExp(`(?<![0-9])(20\\d{2})${SEP}[sh]([12])${TO}(20\\d{2})${SEP}[sh]([12])(?![a-z0-9])`, 'gd'),
    (m) => [half(Number(m[1]), Number(m[2]))[0], half(Number(m[3]), Number(m[4]))[1]], ['y0', 'h0', 'y1', 'h1']],
  [new RegExp(`${B}[sh]([12])${SEP}(20\\d{2}|(?<=['\\-/])\\d{2})${TO}[sh]([12])${SEP}${YEAR}${END}`, 'gd'),
    (m) => [half(yearOf(m[2]), Number(m[1]))[0], half(yearOf(m[4]), Number(m[3]))[1]], ['h0', 'y0', 'h1', 'y1']],
  [new RegExp(`${B}[sh]([12])${TO}[sh]([12])${SEP}${YEAR}${END}`, 'gd'), (m) => {
    const [a, b, y] = [Number(m[1]), Number(m[2]), yearOf(m[3])];
    return [half(wrap(a, b, y), a)[0], half(y, b)[1]];
  }, ['h0', 'h1', 'y1']],
  [new RegExp(`${B}[sh]([12])${SEP}${YEAR}${END}`, 'gd'), (m) => half(yearOf(m[2]), Number(m[1])), ['h0', 'y0']],
  [new RegExp(`(?<![0-9])(20\\d{2})${SEP}[sh]([12])(?![a-z0-9])`, 'gd'), (m) => half(Number(m[1]), Number(m[2])), ['y0', 'h0']],
  [new RegExp(`${B}([12])${ORDINAL}(?:semestre|semester|half)\\s*(?:de\\s+|of\\s+)?(20\\d{2})${END}`, 'gd'), (m) => half(Number(m[2]), Number(m[1])), ['h0', 'y0']],
  [new RegExp(`${B}${MONTH}${SEP}${MONTH_YEAR}${END}`, 'gd'), (m) => months(yearOf(m[2]), monthOf(m[1]), yearOf(m[2]), monthOf(m[1])), ['M0', 'y0']],
  [new RegExp(`(?<![0-9])(20\\d{2})${NEAR}${MONTH}(?![\\s\\-/.]\\d)`, 'gd'), (m) => months(Number(m[1]), monthOf(m[2]), Number(m[1]), monthOf(m[2])), ['y0', 'M0']],
  [new RegExp(`(?<![0-9/.\\-])(0?[1-9]|1[0-2])[/.\\-](20\\d{2})(?![0-9/.\\-])`, 'gd'), (m) => months(Number(m[2]), Number(m[1]), Number(m[2]), Number(m[1])), ['m0', 'y0']],
  [new RegExp(`(?<![0-9/.\\-])(20\\d{2})-(0[1-9]|1[0-2])(?![0-9/.\\-])`, 'gd'), (m) => months(Number(m[1]), Number(m[2]), Number(m[1]), Number(m[2])), ['y0', 'm0']],
];
// A year alone ("Maintenance 2026"), only when nothing more precise is named; never inside a reference ("PRJ-2026-01").
const YEAR_ALONE = /(?<![a-z0-9\-/.'_#°])(20\d{2})(?![a-z0-9\-/.'_])/gd;

// Lower case, without accents, with plain dashes and apostrophes; `map[i]`: where character i comes from in `text`.
function normalize(text) {
  let out = '';
  const map = [];
  let at = 0;
  for (const c of String(text ?? '')) {
    const n = c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u2018\u2019\u02bc\u00b4`]/g, '\'').replace(/\s/g, ' ');
    out += n;
    for (let i = 0; i < n.length; i += 1) map.push(at);
    at += c.length;
  }
  map.push(at);
  return { text: out, map };
}

// The period a PO's description names, as { start, end, label } (`label`: the words naming it, as written), or null.
// `year`: the PO's own year, to tell a year from another number.
export function periodFromText(text, options) {
  const found = periodParts(text, options);
  return found && { start: found.start, end: found.end, label: found.label };
}

// As periodFromText(), with `parts`: each period named, { start, end, span, groups: [{ role, at, end }] } (`span`:
// [from, to] where in `text` it is written; `groups`: where each of its days, months, quarters, halves and years is,
// roles as in RULES). Frozen: the same text and year give the same answer, kept (1.64.1: every paint asks it of every PO,
// two or three times): as many texts as the ledger holds POs (lib/ledger.js), or every paint would read them all again.
const READ_LIMIT = 200000;
const known = new Map();
export function periodParts(text, { year = new Date().getFullYear() } = {}) {
  const source = String(text ?? '');
  const key = `${year}|${source}`;
  if (known.has(key)) return known.get(key);
  const found = readParts(source, year);
  if (known.size >= READ_LIMIT) known.clear();
  known.set(key, found);
  return found;
}

function readParts(source, year) {
  const { text: norm, map } = normalize(source);
  let rest = norm;
  const found = [];
  const plausible = (range) => range && range[0] && range[1] && !checkPeriod({ start: range[0], end: range[1] })
    && range.every((d) => Math.abs(Number(d.slice(0, 4)) - year) <= YEAR_WINDOW);
  const read = (re, toRange, roles = []) => {
    const spans = [];
    for (const m of rest.matchAll(re)) {
      const span = { at: m.index, end: m.index + m[0].length };
      if (!toRange) {
        spans.push(span);
        continue;
      }
      const range = toRange(m);
      if (!plausible(range)) continue;
      spans.push(span);
      // Where each group is in `source`.
      const groups = roles.map((role, i) => (role && m.indices[i + 1] ? { role, at: map[m.indices[i + 1][0]], end: map[m.indices[i + 1][1]] } : null)).filter(Boolean);
      found.push({ ...span, range, groups });
    }
    for (const f of spans) rest = rest.slice(0, f.at) + READ.repeat(f.end - f.at) + rest.slice(f.end);
  };
  for (const [re, toRange, roles] of RULES) read(re, toRange, roles);
  if (!found.length) read(YEAR_ALONE, (m) => [isoOf(Number(m[1]), 1, 1), isoOf(Number(m[1]), 12, 31)], ['y0']);
  if (!found.length) return null;
  found.sort((a, b) => a.at - b.at);
  const start = found.map((f) => f.range[0]).sort()[0];
  const end = found.map((f) => f.range[1]).sort().at(-1);
  if (checkPeriod({ start, end })) return null;
  const label = found.map((f) => source.slice(map[f.at], Math.max(map[f.end], map[f.at] + 1)).trim()).join(' + ');
  const parts = found.map((f) => Object.freeze({
    start: f.range[0], end: f.range[1], span: Object.freeze([map[f.at], map[f.end]]), groups: Object.freeze(f.groups.map((g) => Object.freeze(g))),
  }));
  return Object.freeze({ start, end, label, parts: Object.freeze(parts) });
}

// The period of a Talentia PO (`saved`: the user's own, { start, end, at }), as { start, end, source, label }, or null.
export function poPeriod(order, saved = null) {
  if (saved && !checkPeriod(saved)) return { start: saved.start, end: saved.end, source: 'saved', label: '', at: Number(saved.at) || null };
  const poDate = isoDay(order?.date);
  const named = periodFromText(order?.description, { year: Number((poDate || todayIso()).slice(0, 4)) });
  if (named) return { ...named, source: 'description' };
  const due = isoDay(order?.realizationDate);
  if (poDate && due && due > poDate && !checkPeriod({ start: poDate, end: due })) return { start: poDate, end: due, source: 'dates', label: '' };
  return null;
}

// ---------------------------------------------------------------- received against time

const TONES = Object.freeze({
  onPace: 'ok', done: 'ok', ahead: 'bad', over: 'bad', behind: 'warn', late: 'warn', notStarted: 'muted', closed: 'muted',
  pending: 'muted', none: 'muted', noPeriod: 'info',
});

// Where a PO stands: what is received (and invoiced) of what was ordered, how far its period is, and what that means.
//   status   onPace | ahead (received faster than time) | behind (slower) | late (period over, not all received) |
//            notStarted | done | over (more received than ordered) | closed (closed in Talentia) |
//            pending (not approved, nothing received) | noPeriod | none (nothing ordered)
//   time     { total, elapsed, left, share, startsIn, endedAgo } in days, when the period is known
//   expected what time alone would have received by today (pro rata); gap: received − expected
//   atEnd    behind: what this pace receives by the end; runsOutOn: ahead, the day this pace uses the PO up
// `auto` (1.78): received automatically by Talentia when invoiced: no pace against time, said so.
export function receivedPace({ amount = 0, received = 0, invoiced = 0, closed = false, approved = true, auto = false } = {}, period = null, today = todayIso()) {
  const ordered = Math.max(0, Number(amount) || 0);
  const got = Math.max(0, Number(received) || 0);
  const billed = Math.max(0, Number(invoiced) || 0);
  const share = (n) => (ordered > 0 ? n / ordered : null);
  const valid = period && !checkPeriod(period) ? period : null;
  const pace = {
    today, ordered, received: got, invoiced: billed, toReceive: Math.max(0, round2(ordered - got)),
    receivedShare: share(got), invoicedShare: share(billed), period: valid, time: null,
    status: 'none', tone: 'muted', expected: null, gap: null, atEnd: null, runsOutOn: null,
  };
  if (valid) {
    const total = daysBetween(valid.start, valid.end) + 1;
    const elapsed = Math.min(total, Math.max(0, daysBetween(valid.start, today)));
    pace.time = {
      total, elapsed, left: total - elapsed, share: elapsed / total,
      startsIn: Math.max(0, daysBetween(today, valid.start)), endedAgo: Math.max(0, daysBetween(valid.end, today)),
    };
  }
  let status = 'none';
  if (ordered <= 0) status = 'none';
  else if (got > ordered + CENT) status = 'over';
  else if (got >= ordered - CENT) status = 'done';
  else if (closed) status = 'closed';
  else if (auto) status = 'auto';
  else if (!approved && got <= 0) status = 'pending';
  else if (!pace.time) status = 'noPeriod';
  else {
    const t = pace.time.share;
    const r = pace.receivedShare;
    pace.expected = round2(ordered * t);
    pace.gap = round2(got - pace.expected);
    if (today > valid.end) status = 'late';
    else if (r - t > ON_PACE + SLACK) status = 'ahead';
    else if (today < valid.start) status = 'notStarted';
    else if (t - r > ON_PACE + SLACK) status = 'behind';
    else status = 'onPace';
    if (status === 'ahead' && t > 0) {
      const runsOut = addDays(valid.start, Math.floor((pace.time.total * t) / r));
      if (runsOut <= valid.end) pace.runsOutOn = runsOut;
    }
    if (status === 'behind' && t >= 0.1 && got > 0) pace.atEnd = Math.min(ordered, round2(got / t));
  }
  pace.status = status;
  pace.tone = TONES[status];
  return pace;
}
