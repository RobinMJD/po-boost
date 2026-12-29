// Finance figures from the ledger (lib/ledger.js): what was ordered, received, is still to receive, awaits approval or is
// being entered, for a period, a scope (the user's POs, or all those PO Boost saw) and a dimension; and the POs worth a
// look. Amounts are Talentia's, in the company's currency. A PO counts in the period of its date (Talentia's
// dateEngagement).
import { ledgerOf, fullListAt } from './ledger.js';
import { inScope } from './companies.js';
import { monthState } from './lifecycle.js';
import { poPeriod, periodKey } from './pace.js';
import { daysBetween, todayIso, isValidIso } from './format.js';
import { poKey } from './po-key.js';
import { knownName } from './people.js';
import { effectiveOf } from './org-defaults.js';

export const SCOPES = Object.freeze(['mine', 'all']);
export const PERIODS = Object.freeze(['fy', 'lastFy', '12m', 'all']);
export const DIMENSIONS = Object.freeze(['supplier', 'department', 'costCenter', 'project', 'nature', 'requester']);
// What each PO's amount is made of, in the order the charts stack it: received, still to receive, left unreceived when
// Talentia closed the PO, awaiting approval, being entered.
export const PARTS = Object.freeze(['received', 'toReceive', 'released', 'approval', 'entry']);
// The Finance preferences (settings.finance, Settings & help > Finance): the month the fiscal year starts in (1 =
// January), amounts in thousands, and whose POs the overview shows first.
export const FINANCE_DEFAULTS = Object.freeze({ fyStart: 1, thousands: false, scope: 'mine', alertPct: 90, dormantMonths: 3 });
// After how many months without receipt an approved PO with money left is dormant (1.66, dormantList).
export const DORMANT_MONTHS = Object.freeze({ min: 2, max: 12 });
export function financeOf(settings) {
  const f = settings?.finance != null && typeof settings.finance === 'object' ? settings.finance : {};
  return {
    // The user's own, else the organization's default (1.69, lib/org-defaults.js), else FINANCE_DEFAULTS.fyStart.
    fyStart: effectiveOf(settings, 'fyStart'),
    thousands: f.thousands === true,
    scope: SCOPES.includes(f.scope) ? f.scope : FINANCE_DEFAULTS.scope,
    // A budget line used this much (%) or more is said (Budgets, Home, the Finance overview, the review).
    alertPct: Number.isInteger(f.alertPct) && f.alertPct >= 50 && f.alertPct <= 100 ? f.alertPct : FINANCE_DEFAULTS.alertPct,
    dormantMonths: Number.isInteger(f.dormantMonths) && f.dormantMonths >= DORMANT_MONTHS.min && f.dormantMonths <= DORMANT_MONTHS.max
      ? f.dormantMonths : FINANCE_DEFAULTS.dormantMonths,
  };
}

// After how many days a PO is worth a look.
export const WATCH = Object.freeze({ approvalDays: 10, staleDays: 45, invoiceDays: 30 });
// The POs worth a look, most urgent first. A PO to receive is in one of the first four at most.
export const WATCH_KINDS = Object.freeze(['blocked', 'late', 'stale', 'due', 'approval', 'invoice']);

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const num = (v) => Number(v) || 0;
const round = (n) => Math.round(n * 100) / 100;
const pad = (n) => String(n).padStart(2, '0');
const lastDay = (y, m) => new Date(y, m, 0).getDate();
const monthOf = (iso) => (/^\d{4}-\d{2}/.test(iso || '') ? iso.slice(0, 7) : '');
const dayOf = (ts) => (ts ? todayIso(new Date(ts)) : '');
const isDay = (iso) => /^\d{4}-\d{2}-\d{2}$/.test(iso || '');

// Where a PO stands for the figures:
//   entry: being entered (Talentia status 0); approval: awaiting approval (8); open: approved, something left to receive;
//   completed: approved, nothing left to receive (received in full, status 3, or closed), which includes a PO that left
//   Talentia's receipts list; gone: left Talentia's lists before it was approved (deleted or refused: not counted);
//   other: a status PO Boost does not know (not counted).
export function stateOf(e) {
  const status = String(e?.status ?? '');
  if (e?.goneAt) return status === '2' || status === '3' ? 'completed' : 'gone';
  if (status === '0') return 'entry';
  if (status === '8') return 'approval';
  if (status === '3') return 'completed';
  if (status === '2') return e.closed || num(e.received) >= num(e.amount) - 0.005 ? 'completed' : 'open';
  return 'other';
}

// One PO's figures. `ordered`: what an approved PO commits (received + toReceive + released). A PO that left the receipts
// list after PO Boost last saw it partly received (status 2) was received in full or closed, which the usual lists do not
// say: unless the lists of POs received in full or closed say which (`listedAs`, 1.65), it is counted as received in full
// (`assumed`).
export function factsOf(e) {
  const state = stateOf(e);
  const amount = round(num(e.amount));
  const seen = round(Math.min(num(e.received), amount));
  const approved = state === 'open' || state === 'completed';
  const assumed = state === 'completed' && !!e.goneAt && !e.listedAs && String(e.status ?? '') === '2' && !e.closed && seen < amount - 0.005;
  const received = !approved ? 0 : assumed ? amount : seen;
  return {
    key: poKey(e.company, e.number), company: String(e.company || ''), number: String(e.number || ''), description: String(e.description || ''),
    supplier: e.supplierName || e.supplierCode || '', supplierCode: e.supplierCode || '', department: e.department || '', costCenter: e.costCenter || '',
    project: e.project || '', nature: e.nature || '', requester: e.requester || e.createdBy || '', mine: e.mine === true,
    date: e.date || '', month: monthOf(e.date), state, amount,
    ordered: approved ? amount : 0,
    received,
    toReceive: state === 'open' ? round(amount - seen) : 0,
    released: state === 'completed' && !assumed ? round(amount - seen) : 0,
    approval: state === 'approval' ? amount : 0,
    entry: state === 'entry' ? amount : 0,
    invoiced: approved ? round(num(e.invoiced)) : 0,
    // Received in full too. Not a closed PO (nothing more can be invoiced on it), nor one Talentia no longer lists (its
    // invoiced amount is old).
    notInvoiced: approved && !e.goneAt && !e.closed && e.listedAs !== 'closed' ? round(Math.max(0, seen - num(e.invoiced))) : 0,
    assumed, assumedAmount: assumed ? round(amount - seen) : 0,
    blocked: e.blocked === true, lastReceipt: e.lastReceipt || '', lastReceiptBy: e.lastReceiptBy || '',
    // The first receipt PO Boost knows of (1.66, lib/ledger.js); kept before it was: the last one.
    firstReceipt: e.firstReceipt || e.lastReceipt || '',
    approvedOn: e.approvedOn || '', realizationDate: e.realizationDate || '',
    firstSeen: num(e.firstSeen), lastSeen: num(e.lastSeen), goneAt: num(e.goneAt) || null,
    listedAs: e.listedAs || '', closed: e.closed === true, closedOn: e.closedOn || '',
    // Received automatically by Talentia when invoiced (1.78): never late nor dormant for want of a receipt.
    auto: e.autoReceipt === true,
  };
}

// The fiscal year holding day `iso`, for years starting in month `start` (1 = January): its first and last days, and the
// calendar years it starts and ends in (its name: "2026", or "2026/27").
export function fiscalYear(iso, start = 1) {
  const s = Math.min(12, Math.max(1, Math.trunc(num(start)) || 1));
  const y = Number(String(iso).slice(0, 4));
  const m = Number(String(iso).slice(5, 7));
  const first = m >= s ? y : y - 1;
  const last = s === 1 ? first : first + 1;
  const endMonth = s === 1 ? 12 : s - 1;
  return { from: `${first}-${pad(s)}-01`, to: `${last}-${pad(endMonth)}-${pad(lastDay(last, endMonth))}`, first, last };
}

// Whether day `iso` is in another fiscal year than `today`.
export const otherFiscalYear = (iso, today, start = 1) => isValidIso(iso) && fiscalYear(iso, start).first !== fiscalYear(today, start).first;

// Any period (1.66): besides the presets (PERIODS, which lists keep to), one month ('m:2026-11'), one fiscal quarter
// ('q:2026-Q4': the fourth quarter of the fiscal year starting in 2026, as fiscalQuarter names it) or a range of days,
// both included ('r:2026-10-01..2026-11-30', ten years at most). periodOf() reads one: { kind: 'preset', id } |
// { kind: 'month', ym } | { kind: 'quarter', fy, q } | { kind: 'range', from, to }, or null.
export const PERIOD_KINDS = Object.freeze(['month', 'quarter', 'range']);
const yearOk = (y) => y >= 2000 && y <= 2099;
export function periodOf(value) {
  const v = String(value ?? '');
  if (PERIODS.includes(v)) return { kind: 'preset', id: v };
  let m = /^m:(\d{4})-(0[1-9]|1[0-2])$/.exec(v);
  if (m) return yearOk(Number(m[1])) ? { kind: 'month', ym: `${m[1]}-${m[2]}` } : null;
  m = /^q:(\d{4})-Q([1-4])$/.exec(v);
  if (m) return yearOk(Number(m[1])) ? { kind: 'quarter', fy: Number(m[1]), q: Number(m[2]) } : null;
  m = /^r:(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(v);
  if (!m || !isValidIso(m[1]) || !isValidIso(m[2]) || m[2] < m[1] || ![m[1], m[2]].every((d) => yearOk(Number(d.slice(0, 4))))) return null;
  return daysBetween(m[1], m[2]) < 3660 ? { kind: 'range', from: m[1], to: m[2] } : null;
}
export const isPeriod = (value) => !!periodOf(value);
export const monthPeriod = (ym) => `m:${ym}`;
export const quarterPeriod = (fy, q) => `q:${fy}-Q${q}`;
export const rangePeriod = (from, to) => `r:${from}..${to}`;

// The days of fiscal quarter `q` (1 to 4) of the fiscal year starting in year `fy`, in month `fyStart`.
export function quarterRange(fy, q, fyStart = 1) {
  const s = Math.min(12, Math.max(1, Math.trunc(num(fyStart)) || 1));
  const first = s + (q - 1) * 3 - 1;
  const [y1, m1] = [fy + Math.floor(first / 12), (first % 12) + 1];
  const [y2, m2] = [fy + Math.floor((first + 2) / 12), ((first + 2) % 12) + 1];
  return { from: `${y1}-${pad(m1)}-01`, to: `${y2}-${pad(m2)}-${pad(lastDay(y2, m2))}` };
}

// The days a period covers ('' = no bound): this fiscal year, the previous one, the last 12 months (this one included),
// all; or (1.66, with its `kind`) a month, a fiscal quarter or a range of days.
export function periodRange(period, today, fyStart = 1) {
  const p = periodOf(period);
  if (p?.kind === 'month') return { period, kind: 'month', from: `${p.ym}-01`, to: `${p.ym}-${pad(lastDay(Number(p.ym.slice(0, 4)), Number(p.ym.slice(5, 7))))}` };
  if (p?.kind === 'quarter') return { period, kind: 'quarter', ...quarterRange(p.fy, p.q, fyStart), fy: p.fy, q: p.q };
  if (p?.kind === 'range') return { period, kind: 'range', from: p.from, to: p.to };
  if (period === 'all') return { period, from: '', to: '' };
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  if (period === '12m') {
    const d = new Date(y, m - 12, 1);
    return { period, from: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`, to: `${y}-${pad(m)}-${pad(lastDay(y, m))}` };
  }
  const fy = fiscalYear(today, fyStart);
  if (period === 'lastFy') return { period, ...fiscalYear(`${fy.first - 1}${fy.from.slice(4)}`, fyStart) };
  return { period: 'fy', ...fy };
}

const inRange = (date, r) => (!r.from || (!!date && date >= r.from)) && (!r.to || (!!date && date <= r.to));

// The months a period shows, oldest first; without bounds, those of the POs counted.
export function monthsOf(range, facts = []) {
  const dated = facts.map((f) => f.month).filter(Boolean).sort();
  const from = monthOf(range.from) || dated[0];
  const to = monthOf(range.to) || dated[dated.length - 1];
  if (!from || !to) return [];
  const out = [];
  let [y, m] = from.split('-').map(Number);
  while (`${y}-${pad(m)}` <= to && out.length < 240) {
    out.push(`${y}-${pad(m)}`);
    m += 1;
    if (m > 12) [y, m] = [y + 1, 1];
  }
  return out;
}

const SUMS = Object.freeze(['amount', 'ordered', ...PARTS, 'invoiced', 'notInvoiced', 'assumedAmount']);
const zeros = (keys) => Object.fromEntries(keys.map((k) => [k, 0]));
const rounded = (o, keys) => {
  for (const k of keys) o[k] = round(o[k]);
  return o;
};

export function totalsOf(facts) {
  const t = zeros(SUMS);
  const count = { all: 0, entry: 0, approval: 0, open: 0, completed: 0, assumed: 0 };
  for (const f of facts) {
    for (const k of SUMS) t[k] += f[k];
    count.all += 1;
    count[f.state] += 1;
    if (f.assumed) count.assumed += 1;
  }
  rounded(t, SUMS);
  return { ...t, count, receivedShare: t.ordered > 0 ? t.received / t.ordered : null };
}

const total = (g) => g.ordered + g.approval + g.entry;

// A group's label: a supplier's name, a requester's name when known (1.66, lib/people.js), else its key.
const labelOf = (dim, f, key) => (dim === 'supplier' ? f.supplier || key : dim === 'requester' ? knownName(key) || key : key);

// The POs by `dim` (a DIMENSIONS entry, or 'month'), largest first: count and parts of each group.
export function groupBy(facts, dim) {
  const groups = new Map();
  for (const f of facts) {
    const key = dim === 'supplier' ? f.supplierCode || f.supplier : dim === 'month' ? f.month : String(f[dim] || '');
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, label: labelOf(dim, f, key), count: 0, ordered: 0, ...zeros(PARTS) }));
    g.count += 1;
    g.ordered += f.ordered;
    for (const p of PARTS) g[p] += f[p];
  }
  return [...groups.values()].map((g) => {
    rounded(g, ['ordered', ...PARTS]);
    return { ...g, total: round(total(g)) };
  }).sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
}

// The first `n` groups; past `n`, the last one stands for all the others (`others`: how many).
export function topOf(groups, n = 8) {
  if (groups.length <= n) return groups;
  const rest = groups.slice(n - 1);
  const others = { key: '', label: '', others: rest.length, count: 0, ordered: 0, ...zeros(PARTS) };
  for (const g of rest) for (const k of ['count', 'ordered', ...PARTS]) others[k] += g[k];
  rounded(others, ['ordered', ...PARTS]);
  return [...groups.slice(0, n - 1), { ...others, total: round(total(others)) }];
}

// Each month of `months`, with what the POs dated in it are made of.
export function monthly(facts, months) {
  const buckets = new Map(months.map((m) => [m, { month: m, count: 0, ordered: 0, ...zeros(PARTS) }]));
  for (const f of facts) {
    const b = buckets.get(f.month);
    if (!b) continue;
    b.count += 1;
    b.ordered += f.ordered;
    for (const p of PARTS) b[p] += f[p];
  }
  return [...buckets.values()].map((b) => ({ ...rounded(b, ['ordered', ...PARTS]), total: round(total(b)) }));
}

// Where an open PO stands for this month's receipt, as the lists say it (lib/lifecycle.js monthState), with the period
// the user set for it or the one its description or dates give.
function receiptMonth(f, periods, today) {
  const order = {
    company: f.company, number: f.number, date: f.date, realizationDate: f.realizationDate, description: f.description,
    received: f.received, amount: f.amount, raw: { isBloque: f.blocked, dateReception: f.lastReceipt },
  };
  const saved = isMap(periods) && isMap(periods[periodKey(order)]) ? periods[periodKey(order)] : null;
  return monthState({ phase: f.received > 0 ? 'partial' : 'receipt', order, period: poPeriod(order, saved), today });
}

// POs Talentia still lists that are worth a look, by kind (WATCH_KINDS), each with the amount it concerns: still to
// receive, awaiting approval, or received without invoice. `days`: how long it has been so.
export function watchList(facts, { today, periods = {} } = {}) {
  const lists = Object.fromEntries(WATCH_KINDS.map((k) => [k, []]));
  const since = (day) => (day ? daysBetween(day, today) : null);
  for (const f of facts) {
    if (f.goneAt) continue;
    if (f.state === 'approval') {
      const days = since(f.date || dayOf(f.firstSeen));
      if (days != null && days >= WATCH.approvalDays) lists.approval.push({ fact: f, amount: f.amount, days });
      continue;
    }
    const quiet = since(f.lastReceipt);
    if (f.notInvoiced > 0 && quiet != null && quiet >= WATCH.invoiceDays) lists.invoice.push({ fact: f, amount: f.notInvoiced, days: quiet });
    if (f.state !== 'open') continue;
    const month = f.auto ? 'auto' : receiptMonth(f, periods, today);
    const approvedDays = since(f.approvedOn || f.date);
    if (f.blocked) lists.blocked.push({ fact: f, amount: f.toReceive, days: null });
    else if (month === 'late') lists.late.push({ fact: f, amount: f.toReceive, days: null });
    else if (month !== 'notStarted' && month !== 'auto' && f.received === 0 && approvedDays != null && approvedDays >= WATCH.staleDays) {
      lists.stale.push({ fact: f, amount: f.toReceive, days: approvedDays });
    }
    else if (month === 'due') lists.due.push({ fact: f, amount: f.toReceive, days: null });
  }
  return WATCH_KINDS.map((kind) => {
    const items = lists[kind].sort((a, b) => (b.days ?? 0) - (a.days ?? 0) || b.amount - a.amount);
    return { kind, items, count: items.length, amount: round(items.reduce((s, i) => s + i.amount, 0)) };
  });
}

// ---------------------------------------------------------------- year over year, lead times, dormant commitments (1.66)

const isoOf = (y, m, d) => `${y}-${pad(m)}-${pad(Math.min(d, lastDay(y, m)))}`;
// Day `iso` a year before (29 February: the 28th).
export const yearBefore = (iso) => isoOf(Number(iso.slice(0, 4)) - 1, Number(iso.slice(5, 7)), Number(iso.slice(8, 10)));

// What a period is compared with ("Compare with last year"): the same days a year before (this fiscal year: the last
// one; the last fiscal year: the one before; the last 12 months: the 12 before; 1.66: a month, a quarter or a range, the
// same a year before); nothing for 'all'. A period running past today is compared to date (`toDate`): up to today,
// against up to the same day a year before, so that a year under way is not set against a whole one. `current`,
// `previous`: the days compared; `whole`: the previous period in full (`period`: its value, for a month, a quarter or a
// range; `first`, `last`: its calendar years, for a fiscal year).
export function compareRange(period, today, fyStart = 1) {
  if (period === 'all' || !isPeriod(period)) return null;
  const r = periodRange(period, today, fyStart);
  const [y, m] = [Number(r.to.slice(0, 4)), Number(r.to.slice(5, 7))];
  // A month's last day stands for the same month's a year before (29 February: the 28th, and the other way round).
  const whole = { from: yearBefore(r.from), to: Number(r.to.slice(8, 10)) === lastDay(y, m) ? isoOf(y - 1, m, 31) : yearBefore(r.to) };
  if (r.first) Object.assign(whole, { first: r.first - 1, last: r.last - 1 });
  if (r.kind === 'month') whole.period = monthPeriod(whole.from.slice(0, 7));
  if (r.kind === 'quarter') whole.period = quarterPeriod(r.fy - 1, r.q);
  if (r.kind === 'range') whole.period = rangePeriod(whole.from, whole.to);
  const toDate = r.from <= today && r.to > today;
  return {
    period: r.period, kind: r.kind || 'preset', toDate, whole,
    current: { from: r.from, to: toDate ? today : r.to }, previous: { from: whole.from, to: toDate ? yearBefore(today) : whole.to },
  };
}

// The change from `before` to `now` (0.12: 12 % more), or null when there was nothing before.
export const changeOf = (now, before) => (before > 0 ? Math.round(((now - before) / before) * 10000) / 10000 : null);

// The POs counted (`counted`, any date) of the period set against those of the same span a year before (compareRange):
// the totals of each (`now`, `before`), the previous period's months (whole, as many as the period's, in its order) and
// each supplier's amounts on both sides (`ordered`: approved; `total`: also awaiting approval or being entered), the
// largest first; `nowFacts`, `beforeFacts`: the POs of each side.
export function yearOverYear(counted, { period, today, fyStart = 1 } = {}) {
  const span = compareRange(period, today, fyStart);
  if (!span) return null;
  const now = counted.filter((f) => inRange(f.date, span.current));
  const before = counted.filter((f) => inRange(f.date, span.previous));
  const suppliers = new Map();
  const add = (list, side) => {
    for (const f of list) {
      const key = f.supplierCode || f.supplier;
      let s = suppliers.get(key);
      if (!s) suppliers.set(key, (s = { key, label: f.supplier || key, now: { count: 0, ordered: 0, total: 0 }, before: { count: 0, ordered: 0, total: 0 } }));
      s[side].count += 1;
      s[side].ordered += f.ordered;
      s[side].total += f.ordered + f.approval + f.entry;
    }
  };
  add(now, 'now');
  add(before, 'before');
  const list = [...suppliers.values()].map((s) => ({ ...s, now: rounded(s.now, ['ordered', 'total']), before: rounded(s.before, ['ordered', 'total']) }))
    .sort((a, b) => b.now.total - a.now.total || b.before.total - a.before.total || a.label.localeCompare(b.label));
  return {
    ...span, now: totalsOf(now), before: totalsOf(before), nowFacts: now, beforeFacts: before,
    months: monthly(counted.filter((f) => inRange(f.date, span.whole)), monthsOf(span.whole)), suppliers: list,
  };
}

// Lead times, in days: from a PO's date to its approval ('approval'), from its approval to the first receipt PO Boost
// knows of ('receipt': Talentia's full list gives only the last one, so for a PO first seen there, its last), and from its
// approval to its end ('end': the day Talentia closed it, or its last receipt when received in full). A span without
// both days, negative, or longer than LEAD_MAX (a date typed wrong) is left out.
export const LEAD_KINDS = Object.freeze(['approval', 'receipt', 'end']);
export const LEAD_GROUPS = Object.freeze(['department', 'supplier', 'requester']);
export const LEAD_MAX = Object.freeze({ approval: 366, receipt: 1096, end: 1827 });

// How a PO ended for its lead time: 'closed', 'received' (in full), or '' (not ended, or not known how: `assumed`).
export function endOf(f) {
  if (f.state !== 'completed' || f.assumed) return { how: '', on: '' };
  if (f.closed) return { how: 'closed', on: f.closedOn };
  return f.received >= f.amount - 0.005 ? { how: 'received', on: f.lastReceipt } : { how: '', on: '' };
}

// Worked out once per fact (facts are made anew by each insights() call): a report groups them several times over.
const spansSeen = new WeakMap();
export function leadTimesOf(f) {
  let spans = spansSeen.get(f);
  if (!spans) spansSeen.set(f, (spans = spansOf(f)));
  return spans;
}
function spansOf(f) {
  const span = (from, to, kind) => {
    if (!isDay(from) || !isDay(to)) return null;
    const d = daysBetween(from, to);
    return d >= 0 && d <= LEAD_MAX[kind] ? d : null;
  };
  if (f.state !== 'open' && f.state !== 'completed') return { approval: null, receipt: null, end: null };
  return { approval: span(f.date, f.approvedOn, 'approval'), receipt: span(f.approvedOn, f.firstReceipt, 'receipt'), end: span(f.approvedOn, endOf(f).on, 'end') };
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return !s.length ? null : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const statsOf = (xs) => ({ count: xs.length, median: median(xs), average: xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null });

// The lead times of `facts`: median, average and how many POs each is based on, for all (`all`) and by `by` (a
// LEAD_GROUPS entry), the groups with the most POs first (their POs: `facts`); `pos`: each PO with at least one, and its
// spans.
export function leadTimes(facts, { by = 'department' } = {}) {
  const dim = LEAD_GROUPS.includes(by) ? by : 'department';
  const days = () => Object.fromEntries(LEAD_KINDS.map((k) => [k, []]));
  const all = days();
  const groups = new Map();
  const pos = [];
  for (const f of facts) {
    const spans = leadTimesOf(f);
    if (LEAD_KINDS.every((k) => spans[k] == null)) continue;
    pos.push({ fact: f, ...spans });
    const key = dim === 'supplier' ? f.supplierCode || f.supplier : String(f[dim] || '');
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, label: labelOf(dim, f, key), count: 0, days: days(), facts: [] }));
    g.count += 1;
    g.facts.push(f);
    for (const k of LEAD_KINDS) {
      if (spans[k] == null) continue;
      all[k].push(spans[k]);
      g.days[k].push(spans[k]);
    }
  }
  const stats = (d) => Object.fromEntries(LEAD_KINDS.map((k) => [k, statsOf(d[k])]));
  return {
    by: dim, count: pos.length, pos, all: stats(all),
    groups: [...groups.values()].map((g) => ({ key: g.key, label: g.label, count: g.count, facts: g.facts, ...stats(g.days) }))
      .sort((a, b) => b.count - a.count || String(a.label).localeCompare(String(b.label))),
  };
}

// Whole months from day `from` to day `to` (31 August to 30 November: 3, a month's last day standing for any later one).
export function monthsBetween(from, to) {
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  const months = (y2 - y1) * 12 + (m2 - m1);
  return d2 >= d1 || d2 === lastDay(y2, m2) ? months : months - 1;
}

// Dormant commitments: approved POs still open with money left to receive, and nothing received for `months` months or
// more, counted from their last receipt, else their approval, else their date (`from` says which). Finance can close them
// in Talentia to free the budget they hold. The longest without receipt first; `amount`: what is left on them.
export function dormantList(facts, { today, months = FINANCE_DEFAULTS.dormantMonths } = {}) {
  const items = [];
  for (const f of facts) {
    if (f.state !== 'open' || f.closed || f.auto || !(f.toReceive > 0)) continue;
    const from = isDay(f.lastReceipt) ? 'receipt' : isDay(f.approvedOn) ? 'approval' : isDay(f.date) ? 'date' : '';
    if (!from) continue;
    const since = from === 'receipt' ? f.lastReceipt : from === 'approval' ? f.approvedOn : f.date;
    if (since > today) continue;
    const idle = monthsBetween(since, today);
    if (idle >= months) items.push({ fact: f, from, since, months: idle, days: daysBetween(since, today), amount: f.toReceive, blocked: f.blocked });
  }
  items.sort((a, b) => a.since.localeCompare(b.since) || b.amount - a.amount);
  return { months, items, count: items.length, amount: round(items.reduce((s, i) => s + i.amount, 0)) };
}

// Everything the Finance overview shows for `company` ('' = all), on day `today`. `periods`: the periods the user set
// (store KEYS.periods). `state` (1.65): the POs counted, all or those in one state (STATE_FILTERS). `coverage`: how much of
// it PO Boost knows (POs seen since when, counted as received in full, with no date; when Talentia's lists of POs received
// in full and closed POs were last read in full, `full`). 1.66: `compare`, the same span a year before (yearOverYear, null
// for 'all' or when not asked); `dormant`, the dormant commitments after `dormantMonths`, whatever their date.
// `also` (1.67): for scope 'mine', other POs counted as the user's (entry => true: a covered colleague's, lib/cover.js
// coveredEntry).
export function insights(stored, { today, scope = 'mine', period = 'fy', fyStart = 1, company = '', periods = {}, state = 'all', compare = false,
  dormantMonths = FINANCE_DEFAULTS.dormantMonths, also = null } = {}) {
  const entries = Object.values(ledgerOf(stored)).filter((e) => isMap(e) && inScope(company, e.company));
  const range = periodRange(isPeriod(period) ? period : 'fy', today, fyStart);
  const only = STATES.includes(state) ? state : null;
  const extra = scope === 'mine' && typeof also === 'function' ? also : null;
  const counted = entries.filter((e) => scope === 'all' || e.mine === true || (extra && extra(e))).map(factsOf)
    .filter((f) => f.state !== 'gone' && f.state !== 'other' && (!only || f.state === only));
  const facts = counted.filter((f) => inRange(f.date, range));
  const months = monthsOf(range, facts);
  // Not Math.min(...all): too many arguments past about 120,000 POs.
  let since = null;
  let at = null;
  for (const e of entries) {
    const [first, last] = [num(e.firstSeen), num(e.lastSeen)];
    if (first && (since == null || first < since)) since = first;
    if (last && (at == null || last > at)) at = last;
  }
  return {
    range, facts, totals: totalsOf(facts), months: monthly(facts, months), watch: watchList(facts, { today, periods }),
    compare: compare ? yearOverYear(counted, { period: range.period, today, fyStart }) : null,
    dormant: dormantList(counted, { today, months: dormantMonths }),
    coverage: {
      pos: entries.length, since, at,
      undated: range.from ? counted.filter((f) => !f.date).length : 0,
      full: fullListAt(stored, company),
    },
  };
}

// ---------------------------------------------------------------- spend analysis (views/analysis.js)

// Rows (what POs are grouped by), columns (what each group is split into) and the amount counted.
export const GROUPINGS = Object.freeze([...DIMENSIONS, 'month', 'quarter', 'state']);
export const SPLITS = Object.freeze(['parts', 'quarter', 'month', 'none']);
export const MEASURES = Object.freeze(['total', 'ordered', 'received', 'toReceive', 'approval', 'invoiced', 'notInvoiced']);
export const STATES = Object.freeze(['entry', 'approval', 'open', 'completed']);
// The POs the Finance pages can count (insights `state`, 1.65): all, or those in one state.
export const STATE_FILTERS = Object.freeze(['all', ...STATES]);

// The fiscal quarter of day `iso`, as 'yyyy-Qn' (yyyy: the year its fiscal year starts in).
export function fiscalQuarter(iso, start = 1) {
  if (!/^\d{4}-\d{2}/.test(iso || '')) return '';
  const s = Math.min(12, Math.max(1, Math.trunc(num(start)) || 1));
  return `${fiscalYear(iso, s).first}-Q${Math.floor(((Number(iso.slice(5, 7)) - s + 12) % 12) / 3) + 1}`;
}

// A PO's amount for `measure`: 'total' is everything it holds (ordered, awaiting approval or being entered).
export const measureOf = (f, measure) => (measure === 'total' ? f.ordered + f.approval + f.entry : num(f[measure]));

// The group a PO is in, for `by` (a GROUPINGS entry).
export function groupKey(f, by, fyStart = 1) {
  if (by === 'supplier') return f.supplierCode || f.supplier;
  if (by === 'month') return f.month;
  if (by === 'quarter') return fiscalQuarter(f.date, fyStart);
  if (by === 'state') return f.state;
  return String(f[by] || '');
}

// One row per group of `by`, largest first (a group whose amount is nil is left out), each with its POs (`facts`); columns
// by `split`: 'parts' (what the whole amount is made of), 'month' or 'quarter' (the period's, `months`: 'yyyy-mm'), or
// 'none'; totals per row and column.
export function pivot(facts, { by = 'supplier', split = 'parts', measure = 'total', fyStart = 1, months = [] } = {}) {
  const parts = split === 'parts';
  const columns = parts ? [...PARTS] : split === 'month' ? [...months] : split === 'quarter' ? [...new Set(months.map((m) => fiscalQuarter(`${m}-01`, fyStart)))] : [];
  const columnOf = (f) => (split === 'month' ? f.month : split === 'quarter' ? fiscalQuarter(f.date, fyStart) : null);
  const rows = new Map();
  const totals = { cells: zeros(columns), total: 0, count: 0 };
  for (const f of facts) {
    const key = groupKey(f, by, fyStart);
    let r = rows.get(key);
    if (!r) rows.set(key, (r = { key, label: labelOf(by, f, key), count: 0, cells: zeros(columns), total: 0, facts: [] }));
    const v = measureOf(f, parts ? 'total' : measure);
    r.count += 1;
    r.facts.push(f);
    r.total += v;
    totals.count += 1;
    totals.total += v;
    if (parts) {
      for (const p of PARTS) {
        r.cells[p] += f[p];
        totals.cells[p] += f[p];
      }
    } else if (columns.length && Object.hasOwn(r.cells, columnOf(f))) {
      r.cells[columnOf(f)] += v;
      totals.cells[columnOf(f)] += v;
    }
  }
  const out = [...rows.values()].map((r) => ({ ...r, total: round(r.total), cells: rounded(r.cells, columns) }))
    .filter((r) => r.total !== 0)
    .sort((a, b) => b.total - a.total || String(a.label).localeCompare(String(b.label)));
  return { columns, rows: out, totals: { count: totals.count, total: round(totals.total), cells: rounded(totals.cells, columns) } };
}
