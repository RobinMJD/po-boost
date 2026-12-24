// Suppliers and departments (1.66), without UI: a supplier's POs across years (views/supplier.js) and the department
// scorecards (views/departments.js), from the ledger's POs (lib/insights.js facts), the period each PO covers (lib/pace.js),
// where each PO Talentia lists stands for this month's receipt (as Home counts it) and the budget lines. Pure.
import { t } from './i18n.js';
import { ledgerOf } from './ledger.js';
import { inScope } from './companies.js';
import {
  factsOf, fiscalYear, periodRange, totalsOf, groupBy, leadTimes, dormantList, PARTS, FINANCE_DEFAULTS,
} from './insights.js';
import { poPeriod, receivedPace, periodKey, ON_PACE } from './pace.js';
import { daysBetween, todayIso } from './format.js';
import { knownName } from './people.js';

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const round = (n) => Math.round(n * 100) / 100;
const day = (v) => String(v || '').slice(0, 10);
const inRange = (date, r) => (!r.from || (!!date && date >= r.from)) && (!r.to || (!!date && date <= r.to));
const newestFirst = (a, b) => String(b.date).localeCompare(String(a.date)) || String(b.number).localeCompare(String(a.number));
const total = (f) => f.ordered + f.approval + f.entry;

// A PO's supplier and department, as their pages are addressed.
export const supplierKeyOf = (f) => f.supplierCode || f.supplier || '';
export const departmentKeyOf = (f) => String(f.department || '');

// Every PO PO Boost can count, whatever its date: of `company` ('' = all), the user's ('mine') or everyone's ('all').
export function entityFacts(stored, { company = '', scope = 'all' } = {}) {
  return Object.values(ledgerOf(stored)).filter((e) => isMap(e) && inScope(company, e.company)).map(factsOf)
    .filter((f) => f.state !== 'gone' && f.state !== 'other' && (scope === 'all' || f.mine));
}

// The suppliers and the departments of `facts`, for quick search: [{ code, name, companies, count, total, last }], most
// POs first. `companies`: those counted, the page to open covering them all.
function listOf(facts, keyOf, nameOf) {
  const out = new Map();
  for (const f of [...facts].sort(newestFirst)) {
    const code = keyOf(f);
    if (!code) continue;
    let e = out.get(code);
    if (!e) out.set(code, (e = { code, name: nameOf(f) || code, company: f.company, companies: [], count: 0, total: 0, last: f.date || '' }));
    if (f.company && !e.companies.includes(f.company)) e.companies.push(f.company);
    e.count += 1;
    e.total = round(e.total + total(f));
  }
  return [...out.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
export const suppliersOf = (facts) => listOf(facts, supplierKeyOf, (f) => f.supplier);
export const departmentsOf = (facts) => listOf(facts, departmentKeyOf, departmentKeyOf);

// ---------------------------------------------------------------- a supplier

// A supplier's POs (`code`: its code, else its name), whatever their date: its name (the latest PO's), all-time figures
// (lib/insights.js totalsOf), this fiscal year's, the first and last order days, a row per fiscal year from the first to
// this one (none skipped), the POs still open (to receive, in approval, being entered) and the ended ones, the typical
// delays (median lead times, lib/insights.js leadTimes) and the split by department.
export function supplierStats(facts, { code, today = todayIso(), fyStart = FINANCE_DEFAULTS.fyStart } = {}) {
  const pos = facts.filter((f) => supplierKeyOf(f) === code).sort(newestFirst);
  const named = pos.find((f) => f.supplier && f.supplier !== f.supplierCode);
  const dates = pos.map((f) => f.date).filter(Boolean).sort();
  const fy = fiscalYear(today, fyStart);
  const years = new Map();
  for (const f of pos) {
    if (!f.date) continue;
    const first = fiscalYear(f.date, fyStart).first;
    let y = years.get(first);
    if (!y) years.set(first, (y = []));
    y.push(f);
  }
  const firstYear = Math.min(...years.keys(), fy.first);
  const out = [];
  for (let y = firstYear; y <= Math.max(fy.first, ...years.keys()); y += 1) {
    const span = fiscalYear(`${y}-${String(fyStart).padStart(2, '0')}-01`, fyStart);
    const T = totalsOf(years.get(y) || []);
    out.push({ key: String(y), first: span.first, last: span.last, from: span.from, to: span.to, count: T.count.all, ordered: T.ordered,
      ...Object.fromEntries(PARTS.map((p) => [p, T[p]])), total: round(T.ordered + T.approval + T.entry), current: y === fy.first });
  }
  return {
    code, name: named?.supplier || pos[0]?.supplier || code, supplierCode: pos.find((f) => f.supplierCode)?.supplierCode || '',
    companies: [...new Set(pos.map((f) => f.company).filter(Boolean))],
    count: pos.length, facts: pos, totals: totalsOf(pos), fy: { ...fy, totals: totalsOf(pos.filter((f) => inRange(f.date, fy))) },
    first: dates[0] || '', last: dates[dates.length - 1] || '', years: pos.length ? out : [],
    open: pos.filter((f) => f.state !== 'completed'), ended: pos.filter((f) => f.state === 'completed'),
    lead: leadTimes(pos).all, departments: groupBy(pos, 'department'),
  };
}

// ---------------------------------------------------------------- department scorecards

// This month's receipt of a PO Talentia lists (lib/lifecycle.js monthState), as Home counts it: due (still to do, late or
// missing), done, not required; missing is due too.
export const RECEIPT_STATES = Object.freeze(['due', 'received', 'notRequired', 'missing']);
const receiptStatesOf = (month) => [
  ...(['due', 'late', 'missing'].includes(month) ? ['due'] : []), ...(month === 'received' ? ['received'] : []),
  ...(month === 'notRequired' ? ['notRequired'] : []), ...(month === 'missing' ? ['missing'] : []),
];

// Received against time of a department's open POs with a known period started (lib/pace.js receivedPace): what is
// received and what time alone would have received by now, of what they ordered; on track within ON_PACE (10 points).
export const PACE_STATES = Object.freeze(['onTrack', 'behind', 'ahead', 'none']);
const PACED = new Set(['onPace', 'ahead', 'behind', 'late']);
export function paceOf(f, periods, today) {
  const order = { company: f.company, number: f.number, date: f.date, realizationDate: f.realizationDate, description: f.description };
  const saved = isMap(periods) && isMap(periods[periodKey(order)]) ? periods[periodKey(order)] : null;
  return receivedPace({ amount: f.amount, received: f.received, invoiced: f.invoiced, closed: f.closed, approved: true, auto: f.auto === true }, poPeriod(order, saved), today);
}
function paceSum(items) {
  const ordered = round(items.reduce((s, i) => s + i.pace.ordered, 0));
  const received = round(items.reduce((s, i) => s + Math.min(i.pace.received, i.pace.ordered), 0));
  const expected = round(items.reduce((s, i) => s + i.pace.expected, 0));
  const receivedShare = ordered > 0 ? received / ordered : null;
  const timeShare = ordered > 0 ? expected / ordered : null;
  const gap = receivedShare == null ? null : receivedShare - timeShare;
  const status = gap == null ? 'none' : gap < -ON_PACE - 1e-9 ? 'behind' : gap > ON_PACE + 1e-9 ? 'ahead' : 'onTrack';
  return { count: items.length, ordered, received, expected, receivedShare, timeShare, status, items };
}

// One department's scorecard, from `all` (its POs, whatever their date):
//   period     its POs of the period, and their figures (`totals`, lib/insights.js totalsOf);
//   pace       received against time (paceSum), its open POs with a period started;
//   receipts   this month's receipts of its POs Talentia lists (`months`: poKey → lib/lifecycle.js month state; null when
//              not known, signed out): count and POs per RECEIPT_STATES;
//   approvals  its POs awaiting approval: count, amount, the oldest one's days since its date;
//   dormant    its dormant commitments (lib/insights.js dormantList);
//   budgets    the budget lines whose rule names it, or that hold a PO of it, with an amount this fiscal year (`budgets`:
//              lib/budget-book.js bookView's lines, everyone's POs), the most used first.
function scorecard(key, all, { range, today, periods, months, dormantMonths, budgets }) {
  const period = all.filter((f) => inRange(f.date, range)).sort(newestFirst);
  const paced = [];
  const receipts = Object.fromEntries(RECEIPT_STATES.map((s) => [s, []]));
  const waiting = [];
  for (const f of all) {
    if (f.state === 'open') {
      const pace = paceOf(f, periods, today);
      if (PACED.has(pace.status)) paced.push({ fact: f, pace });
    }
    if (f.state === 'approval' && !f.goneAt) {
      const since = f.date || (f.firstSeen ? todayIso(new Date(f.firstSeen)) : '');
      waiting.push({ fact: f, days: since && since <= today ? daysBetween(since, today) : null });
    }
    const month = months?.get(f.key);
    if (month) for (const s of receiptStatesOf(month)) receipts[s].push(f);
  }
  waiting.sort((a, b) => (b.days ?? -1) - (a.days ?? -1) || b.fact.amount - a.fact.amount);
  const dormant = dormantList(all, { today, months: dormantMonths });
  return {
    key, label: key, count: period.length, facts: all, period, totals: totalsOf(period),
    pace: paceSum(paced.sort((a, b) => (a.pace.gap ?? 0) - (b.pace.gap ?? 0))),
    receipts: { known: !!months, ...Object.fromEntries(RECEIPT_STATES.map((s) => [s, receipts[s].length])), pos: receipts },
    approvals: { count: waiting.length, amount: round(waiting.reduce((s, w) => s + w.fact.amount, 0)), oldest: waiting[0]?.days ?? null, items: waiting },
    dormant,
    budgets: !key ? [] : budgets.filter((u) => u.base > 0 && ((u.line.rule?.dim === 'department' && u.line.rule.values.includes(key)) || u.pos.some((p) => p.fact.department === key)))
      .sort((a, b) => b.share - a.share),
  };
}

// The department scorecards of `facts` (every PO counted, whatever its date): one per department with POs in the period
// (`period`: lib/insights.js PERIODS) or something under way (an open PO, an approval waiting), the largest ordered first.
export function departmentScorecards(facts, { period = 'fy', today = todayIso(), fyStart = FINANCE_DEFAULTS.fyStart, periods = {}, months = null,
  dormantMonths = FINANCE_DEFAULTS.dormantMonths, budgets = [] } = {}) {
  const range = periodRange(period, today, fyStart);
  const groups = new Map();
  for (const f of facts) {
    const key = departmentKeyOf(f);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(f);
  }
  const options = { range, today, periods, months, dormantMonths, budgets };
  const rows = [...groups.entries()].map(([key, all]) => scorecard(key, all, options))
    .filter((r) => r.count || r.facts.some((f) => f.state === 'open' || f.state === 'approval' || f.state === 'entry'))
    .sort((a, b) => b.totals.ordered - a.totals.ordered || b.count - a.count || a.key.localeCompare(b.key));
  return { range, rows };
}

// One department's scorecard (null when it has no PO), with its top suppliers and people over the period (`ownerOf(f)`:
// who owns PO `f`, lib/owner.js; its requester by default), largest first.
export function departmentDetail(facts, code, options = {}) {
  const all = facts.filter((f) => departmentKeyOf(f) === code);
  if (!all.length) return null;
  const { range, rows } = departmentScorecards(all, options);
  const card = rows[0] || scorecard(code, all, { ...options, range, today: options.today || todayIso(), fyStart: options.fyStart || 1 });
  const ownerOf = options.ownerOf || ((f) => f.requester);
  const people = new Map();
  for (const f of card.period) {
    const who = String(ownerOf(f) || '');
    let p = people.get(who);
    if (!p) people.set(who, (p = { key: who, label: who, count: 0, total: 0, facts: [] }));
    p.count += 1;
    p.total = round(p.total + total(f));
    p.facts.push(f);
  }
  return {
    ...card, range, suppliers: groupBy(card.period, 'supplier'),
    people: [...people.values()].sort((a, b) => b.total - a.total || b.count - a.count || a.label.localeCompare(b.label)),
  };
}

// ---------------------------------------------------------------- exports

const col = (key, type = 'text') => ({ header: t(`rp.col.${key}`), type });
const sumOf = (rows, i) => round(rows.reduce((n, r) => n + (Number(r[i]) || 0), 0));
const totalRow = (columns, rows) => columns.map((c, i) => (i === 0 ? t('rp.total') : c.type === 'money' ? sumOf(rows, i) : ''));

// POs as a sheet: each one's number, description, supplier, department, requester, date, state and amounts.
export function posTable(facts, { id = 'pos', name = t('ent.x.pos') } = {}) {
  // The requester's login, then their name when known (1.66, lib/people.js).
  const columns = [col('po'), col('description'), col('supplier'), col('supplierCode'), col('department'), col('requester'), col('requesterName'), col('date', 'date'), col('state'),
    col('amount', 'money'), col('received', 'money'), col('toReceive', 'money'), col('approvedOn', 'date'), col('lastReceipt', 'date')];
  const rows = [...facts].sort(newestFirst).map((f) => [f.number, f.description, f.supplier, f.supplierCode, f.department, f.requester, knownName(f.requester), day(f.date),
    t(`ana.state.${f.state}`), f.amount, f.received, f.toReceive, day(f.approvedOn), day(f.lastReceipt)]);
  return { id, name, columns, rows, total: totalRow(columns, rows) };
}

// A supplier's page as sheets: its totals per fiscal year (`yearName(row)`: the year's name), then its POs.
export function supplierTables(stats, { yearName = (y) => String(y.first) } = {}) {
  const columns = [col('fy'), col('pos', 'int'), col('ordered', 'money'), col('received', 'money'), col('toReceive', 'money'), col('released', 'money'),
    col('approval', 'money'), col('entry', 'money'), col('total', 'money')];
  const rows = stats.years.map((y) => [yearName(y), y.count, y.ordered, y.received, y.toReceive, y.released, y.approval, y.entry, y.total]);
  const total = totalRow(columns, rows);
  total[1] = stats.count;
  return [{ id: 'years', name: t('ent.x.years'), columns, rows, total }, posTable(stats.facts)];
}

// The department scorecards as a sheet (`paceText(row)`, `stateText(row)`: as the page says them).
export function scorecardTable(rows, { paceText = () => '' } = {}) {
  const columns = [col('department'), col('pos', 'int'), col('ordered', 'money'), col('received', 'money'), col('toReceive', 'money'),
    { header: t('ent.col.receivedPct'), type: 'percent' }, { header: t('ent.col.timePct'), type: 'percent' }, { header: t('ent.col.pace'), type: 'text' },
    { header: t('ent.x.due'), type: 'int' }, { header: t('ent.x.done'), type: 'int' }, { header: t('ent.x.notRequired'), type: 'int' }, { header: t('ent.x.missing'), type: 'int' },
    { header: t('ent.x.approvals'), type: 'int' }, { header: t('ent.x.oldest'), type: 'int' }, { header: t('ent.x.dormant'), type: 'int' }, { header: t('ent.x.dormantAmount'), type: 'money' }];
  const known = (r, v) => (r.receipts.known ? v : '');
  const out = rows.map((r) => [r.key || t('ov.unknown'), r.count, r.totals.ordered, r.totals.received, r.totals.toReceive,
    r.pace.receivedShare ?? '', r.pace.timeShare ?? '', paceText(r), known(r, r.receipts.due), known(r, r.receipts.received), known(r, r.receipts.notRequired),
    known(r, r.receipts.missing), r.approvals.count, r.approvals.oldest ?? '', r.dormant.count, r.dormant.amount]);
  const sum = totalRow(columns, out);
  for (const i of [1, 8, 9, 10, 11, 12, 14]) sum[i] = out.some((r) => r[i] !== '') ? out.reduce((n, r) => n + (Number(r[i]) || 0), 0) : '';
  return { id: 'departments', name: t('ent.x.departments'), columns, rows: out, total: sum };
}
