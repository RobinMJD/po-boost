// Finance figures from the ledger (lib/ledger.js): what was ordered, received, is still to receive, awaits approval or is
// being entered, for a period, a scope (the user's POs, or all those PO Boost saw) and a dimension; and the POs worth a
// look. Amounts are Talentia's, in the company's currency. A PO counts in the period of its date (Talentia's
// dateEngagement).
import { ledgerOf, fullListAt } from './ledger.js';
import { monthState } from './lifecycle.js';
import { poPeriod, periodKey } from './pace.js';
import { daysBetween, todayIso } from './format.js';
import { poKey } from './po-key.js';

export const SCOPES = Object.freeze(['mine', 'all']);
export const PERIODS = Object.freeze(['fy', 'lastFy', '12m', 'all']);
export const DIMENSIONS = Object.freeze(['supplier', 'department', 'costCenter', 'project', 'nature', 'requester']);
// What each PO's amount is made of, in the order the charts stack it: received, still to receive, left unreceived when
// Talentia closed the PO, awaiting approval, being entered.
export const PARTS = Object.freeze(['received', 'toReceive', 'released', 'approval', 'entry']);
// The Finance preferences (settings.finance, Settings & help > Finance): the month the fiscal year starts in (1 =
// January), amounts in thousands, and whose POs the overview shows first.
export const FINANCE_DEFAULTS = Object.freeze({ fyStart: 1, thousands: false, scope: 'mine', alertPct: 90 });
export function financeOf(settings) {
  const f = settings?.finance != null && typeof settings.finance === 'object' ? settings.finance : {};
  return {
    fyStart: Number.isInteger(f.fyStart) && f.fyStart >= 1 && f.fyStart <= 12 ? f.fyStart : FINANCE_DEFAULTS.fyStart,
    thousands: f.thousands === true,
    scope: SCOPES.includes(f.scope) ? f.scope : FINANCE_DEFAULTS.scope,
    // A budget line used this much (%) or more is said (Budgets, Home, the Finance overview, the review).
    alertPct: Number.isInteger(f.alertPct) && f.alertPct >= 50 && f.alertPct <= 100 ? f.alertPct : FINANCE_DEFAULTS.alertPct,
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
    notInvoiced: state === 'open' ? round(Math.max(0, seen - num(e.invoiced))) : 0,
    assumed, assumedAmount: assumed ? round(amount - seen) : 0,
    blocked: e.blocked === true, lastReceipt: e.lastReceipt || '', lastReceiptBy: e.lastReceiptBy || '',
    approvedOn: e.approvedOn || '', realizationDate: e.realizationDate || '',
    firstSeen: num(e.firstSeen), lastSeen: num(e.lastSeen), goneAt: num(e.goneAt) || null,
    listedAs: e.listedAs || '', closed: e.closed === true, closedOn: e.closedOn || '',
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

// The days a period covers ('' = no bound): this fiscal year, the previous one, the last 12 months (this one included),
// or all.
export function periodRange(period, today, fyStart = 1) {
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

// The POs by `dim` (a DIMENSIONS entry, or 'month'), largest first: count and parts of each group.
export function groupBy(facts, dim) {
  const groups = new Map();
  for (const f of facts) {
    const key = dim === 'supplier' ? f.supplierCode || f.supplier : dim === 'month' ? f.month : String(f[dim] || '');
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, label: dim === 'supplier' ? f.supplier || key : key, count: 0, ordered: 0, ...zeros(PARTS) }));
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
    if (f.state !== 'open') continue;
    const month = receiptMonth(f, periods, today);
    const approvedDays = since(f.approvedOn || f.date);
    if (f.blocked) lists.blocked.push({ fact: f, amount: f.toReceive, days: null });
    else if (month === 'late') lists.late.push({ fact: f, amount: f.toReceive, days: null });
    else if (month !== 'notStarted' && f.received === 0 && approvedDays != null && approvedDays >= WATCH.staleDays) {
      lists.stale.push({ fact: f, amount: f.toReceive, days: approvedDays });
    }
    else if (month === 'due') lists.due.push({ fact: f, amount: f.toReceive, days: null });
    const quiet = since(f.lastReceipt);
    if (f.notInvoiced > 0 && quiet != null && quiet >= WATCH.invoiceDays) lists.invoice.push({ fact: f, amount: f.notInvoiced, days: quiet });
  }
  return WATCH_KINDS.map((kind) => {
    const items = lists[kind].sort((a, b) => (b.days ?? 0) - (a.days ?? 0) || b.amount - a.amount);
    return { kind, items, count: items.length, amount: round(items.reduce((s, i) => s + i.amount, 0)) };
  });
}

// Everything the Finance overview shows for `company` ('' = all), on day `today`. `periods`: the periods the user set
// (store KEYS.periods). `state` (1.65): the POs counted, all or those in one state (STATE_FILTERS). `coverage`: how much of
// it PO Boost knows (POs seen since when, counted as received in full, with no date; when Talentia's lists of POs received
// in full and closed POs were last read in full, `full`).
export function insights(stored, { today, scope = 'mine', period = 'fy', fyStart = 1, company = '', periods = {}, state = 'all' } = {}) {
  const entries = Object.values(ledgerOf(stored)).filter((e) => isMap(e) && (!company || e.company === company));
  const range = periodRange(PERIODS.includes(period) ? period : 'fy', today, fyStart);
  const only = STATES.includes(state) ? state : null;
  const counted = entries.map(factsOf).filter((f) => f.state !== 'gone' && f.state !== 'other' && (scope === 'all' || f.mine) && (!only || f.state === only));
  const facts = counted.filter((f) => inRange(f.date, range));
  const months = monthsOf(range, facts);
  const seen = entries.map((e) => num(e.firstSeen)).filter(Boolean);
  const last = entries.map((e) => num(e.lastSeen)).filter(Boolean);
  return {
    range, facts, totals: totalsOf(facts), months: monthly(facts, months), watch: watchList(facts, { today, periods }),
    coverage: {
      pos: entries.length, since: seen.length ? Math.min(...seen) : null, at: last.length ? Math.max(...last) : null,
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
    if (!r) rows.set(key, (r = { key, label: by === 'supplier' ? f.supplier || key : key, count: 0, cells: zeros(columns), total: 0, facts: [] }));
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
