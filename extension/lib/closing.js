// Month-end closing pack (1.66, Reports): one Excel workbook for the month finance closes: the receipts booked in it and
// those missing, the POs approved and closed in it, what was received and not invoiced at its end, the dormant
// commitments, and an accrual estimate by cost center (what each PO's period and pace expect by the month's end, less what
// was received: never below 0). Pure: from the ledger's POs (lib/insights.js facts), the receipt months PO Boost kept
// (lib/receipt-months.js) and the periods the user set (lib/pace.js). PO Boost sees only what Talentia's lists show, a
// PO's latest receipt and the months it watched: the sheets that cannot be complete say "as PO Boost saw".
import { t } from './i18n.js';
import { addMonths, monthEnd, ymOf, inValidationWindow } from './receipt-months.js';
import { poPeriod, periodKey, receivedPace, addDays } from './pace.js';
import { dormantList, FINANCE_DEFAULTS } from './insights.js';
import { col, totalRow, sumOf, day } from './reports.js';

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const round = (n) => Math.round(n * 100) / 100;
const approved = (f) => f.state === 'open' || f.state === 'completed';

// The month being closed on `today`: last month until finance's validation day (included), else this one.
export const closingMonthOf = (today, validationDay) => (inValidationWindow(today, validationDay) ? addMonths(ymOf(today), -1) : ymOf(today));

// A PO's period as the receipts pages use it: the one the user set (`periods`: store KEYS.periods), or the one its
// description or dates give.
export function periodOfFact(f, periods = {}) {
  const order = { company: f.company, number: f.number, date: f.date, realizationDate: f.realizationDate, description: f.description };
  const saved = isMap(periods) && isMap(periods[periodKey(order)]) ? periods[periodKey(order)] : null;
  return poPeriod(order, saved);
}

// What PO `f` had received at the end of month `ym`: all of it when its latest receipt is not later; else the total
// PO Boost saw after its last receipt of that month or before (receipt months, `entry`); nothing when its first receipt
// is later; else not known (null).
export function receivedAt(f, entry, ym) {
  const end = monthEnd(ym);
  if (!f.lastReceipt || f.lastReceipt <= end) return f.received;
  if (f.firstReceipt && f.firstReceipt > end) return 0;
  const months = Object.keys(isMap(entry?.got) ? entry.got : {}).filter((m) => m <= ym && Number.isFinite(entry.got[m].total)).sort();
  return months.length ? entry.got[months.at(-1)].total : null;
}

// What a PO's period and pace expect received by the end of `on` (lib/pace.js receivedPace, which counts the days
// before the date it is given): null without a period, or once nothing is left to expect; `accrual`: that less what was
// received then, never below 0.
export function accrualOf(f, period, on, received = f.received) {
  if (!period) return { expected: null, accrual: null, timeShare: null };
  const pace = receivedPace({ amount: f.amount, received }, period, addDays(on, 1));
  if (pace.expected == null) return { expected: null, accrual: null, timeShare: pace.time?.share ?? null };
  return { expected: pace.expected, accrual: round(Math.max(0, pace.expected - received)), timeShare: pace.time.share };
}

// The receipts of month `ym` PO Boost saw: a receipt day in that month in the receipt months it kept, or the ledger's
// latest or first receipt in it. `then`: what the PO had received after them; `inMonth`: what that month added, when known.
export function receiptsIn(facts, rm, ym) {
  const out = [];
  for (const f of facts) {
    if (!approved(f)) continue;
    const entry = rm?.pos?.[f.key] || null;
    const got = isMap(entry?.got) ? entry.got[ym] : null;
    const lastIn = ymOf(f.lastReceipt) === ym && f.received > 0;
    const firstIn = ymOf(f.firstReceipt) === ym;
    if (!got && !lastIn && !firstIn) continue;
    const then = Number.isFinite(got?.total) ? got.total : lastIn ? f.received : null;
    const before = Object.keys(isMap(entry?.got) ? entry.got : {}).filter((m) => m < ym && Number.isFinite(entry.got[m].total)).sort().at(-1);
    const inMonth = then == null ? null : firstIn ? then : before ? round(then - entry.got[before].total) : null;
    out.push({ fact: f, day: got?.day || (lastIn ? f.lastReceipt : f.firstReceipt), by: got?.by || (lastIn ? f.lastReceiptBy : ''), then, inMonth });
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || a.fact.number.localeCompare(b.fact.number));
}

// The receipts due in month `ym` and missing, the rule of the receipts pages (lib/lifecycle.js monthState, the receipt
// calendar): approved POs still to receive, not blocked, approved by the month's end, their period (when known) covering
// it, not marked not required for it, with no receipt in it, PO Boost sure of that (its receipt months say so, or the
// latest receipt is older, or there is none).
export function missingIn(facts, rm, ym, periods = {}) {
  const out = [];
  for (const f of facts) {
    // Never one received automatically by Talentia when invoiced (1.78).
    if (f.state !== 'open' || f.blocked || f.auto) continue;
    const since = f.approvedOn || f.date;
    if (!since || since > monthEnd(ym)) continue;
    const entry = rm?.pos?.[f.key] || null;
    if (entry?.nr?.[ym] || entry?.got?.[ym]) continue;
    const lastYm = f.received > 0 ? ymOf(f.lastReceipt) : '';
    if (lastYm === ym) continue;
    const period = periodOfFact(f, periods);
    if (period && (ymOf(period.start) > ym || ymOf(period.end) < ym)) continue;
    const sure = (Array.isArray(entry?.none) && entry.none.includes(ym)) || (lastYm ? lastYm < ym : !(f.received > 0));
    if (sure) out.push({ fact: f, period });
  }
  return out.sort((a, b) => b.fact.toReceive - a.fact.toReceive || a.fact.number.localeCompare(b.fact.number));
}

// The accrual estimate of month `ym`: each approved PO still to receive at its end and approved by then, what its period
// and pace expect received by the month's last day and what it had received then (`known`: false when receipts after the
// month could not be told apart: counted, the estimate is then low); by cost center (`centers`), the largest first.
// `unknown`: the POs received in full since, whose received amount at the month's end is not known (1.98): they may have
// been an accrual then, so they are listed and counted apart (`unknown` of their center), in no sum.
export function accrualsIn(facts, rm, ym, periods = {}) {
  const end = monthEnd(ym);
  const pos = [];
  const unknown = [];
  for (const f of facts) {
    // Closed after the month's end: still open at its end, so still accrued.
    if (!approved(f) || (f.closed && (!f.closedOn || f.closedOn <= end))) continue;
    // Locked by its last receipt by the month's end: nothing more can be received on it.
    if (f.state === 'completed' && f.blocked && !f.closed && f.released > 0 && f.lastReceipt && f.lastReceipt <= end) continue;
    if (!(f.approvedOn || f.date) || (f.approvedOn || f.date) > end) continue;
    const at = receivedAt(f, rm?.pos?.[f.key], ym);
    const received = at ?? f.received;
    if (received >= f.amount - 0.005) {
      if (at == null && f.amount > 0) unknown.push({ fact: f, period: periodOfFact(f, periods), received: null, known: false, expected: null, accrual: null, timeShare: null });
      continue;
    }
    const period = periodOfFact(f, periods);
    pos.push({ fact: f, period, received, known: at != null, ...accrualOf(f, period, end, received) });
  }
  const centres = new Map();
  const centreOf = (f) => {
    const key = f.costCenter || '';
    if (!centres.has(key)) centres.set(key, { key, count: 0, ordered: 0, expected: 0, received: 0, accrual: 0, noPeriod: 0, noPeriodLeft: 0, unknown: 0, facts: [] });
    return centres.get(key);
  };
  for (const p of unknown) centreOf(p.fact).unknown += 1;
  for (const p of pos) {
    const c = centreOf(p.fact);
    c.count += 1;
    c.facts.push(p.fact);
    c.ordered += p.fact.amount;
    c.received += p.received;
    if (p.expected == null) {
      c.noPeriod += 1;
      c.noPeriodLeft += p.fact.amount - p.received;
    } else {
      c.expected += p.expected;
      c.accrual += p.accrual;
    }
  }
  const list = [...centres.values()].map((c) => ({ ...c, ordered: round(c.ordered), expected: round(c.expected), received: round(c.received), accrual: round(c.accrual),
    noPeriodLeft: round(c.noPeriodLeft) })).sort((a, b) => b.accrual - a.accrual || a.key.localeCompare(b.key));
  unknown.sort((a, b) => a.fact.number.localeCompare(b.fact.number));
  return { unknown, pos: pos.sort((a, b) => (b.accrual ?? -1) - (a.accrual ?? -1) || a.fact.number.localeCompare(b.fact.number)), centres: list, total: round(list.reduce((n, c) => n + c.accrual, 0)) };
}

const inMonth = (iso, ym) => ymOf(iso) === ym;

// The workbook of month `ym` ('yyyy-mm'): its summary first, then a sheet for each part. `facts`: the POs of the scope
// chosen, whatever their date and state; `rm`: the receipt months kept; `periods`: the periods the user set; `today`;
// `dormantMonths`: Settings & help's; `madeAt`, `scopeText`, `monthText`: as the summary says them. Each part also holds
// its POs (`facts`, for the drill-down).
export function closingPack({ ym, facts, rm = null, periods = {}, today, dormantMonths = FINANCE_DEFAULTS.dormantMonths, madeAt = '', scopeText = '', monthText = ym }) {
  const end = monthEnd(ym);
  const asOf = end < today ? end : today;
  const lines = [];
  const sheet = (id, columns, rows, { total = true, count = rows.length, amount = null, pos = [] } = {}) => {
    const table = { id, name: t(`rp.cl.${id}.sheet`), columns, rows, ...(total ? { total: totalRow(columns, rows) } : {}), facts: pos };
    lines.push({ id, count, amount });
    return table;
  };
  const booked = receiptsIn(facts, rm, ym);
  const receipts = sheet('booked', [col('po'), col('description'), col('supplier'), col('department'), col('costCenter'), col('receiptDay', 'date'), col('lastReceiptBy'),
    col('amount', 'money'), col('receivedThen', 'money'), col('receivedInMonth', 'money')],
  booked.map((r) => [r.fact.number, r.fact.description, r.fact.supplier, r.fact.department, r.fact.costCenter, day(r.day), r.by, r.fact.amount, r.then ?? '', r.inMonth ?? '']),
  { pos: booked.map((r) => r.fact) });
  receipts.total[8] = '';
  lines.at(-1).amount = sumOf(receipts.rows, 9);
  const missed = missingIn(facts, rm, ym, periods);
  const missing = sheet('missing', [col('po'), col('description'), col('supplier'), col('requester'), col('department'), col('costCenter'), col('approvedOn', 'date'),
    col('periodStart', 'date'), col('periodEnd', 'date'), col('lastReceipt', 'date'), col('amount', 'money'), col('received', 'money'), col('toReceive', 'money')],
  missed.map(({ fact: f, period: p }) => [f.number, f.description, f.supplier, f.requester, f.department, f.costCenter, day(f.approvedOn), p?.start || '', p?.end || '',
    day(f.lastReceipt), f.amount, f.received, f.toReceive]), { pos: missed.map((m) => m.fact) });
  lines.at(-1).amount = sumOf(missing.rows, 12);
  const approvedList = facts.filter((f) => approved(f) && inMonth(f.approvedOn, ym)).sort((a, b) => a.approvedOn.localeCompare(b.approvedOn) || a.number.localeCompare(b.number));
  const approvedSheet = sheet('approved', [col('po'), col('description'), col('supplier'), col('department'), col('costCenter'), col('requester'), col('date', 'date'),
    col('approvedOn', 'date'), col('amount', 'money')],
  approvedList.map((f) => [f.number, f.description, f.supplier, f.department, f.costCenter, f.requester, day(f.date), day(f.approvedOn), f.amount]), { pos: approvedList });
  lines.at(-1).amount = sumOf(approvedSheet.rows, 8);
  const closedList = facts.filter((f) => f.closed && inMonth(f.closedOn, ym)).sort((a, b) => a.closedOn.localeCompare(b.closedOn) || a.number.localeCompare(b.number));
  const closedSheet = sheet('closed', [col('po'), col('description'), col('supplier'), col('department'), col('costCenter'), col('closedOn', 'date'), col('amount', 'money'),
    col('received', 'money'), col('released', 'money')],
  closedList.map((f) => [f.number, f.description, f.supplier, f.department, f.costCenter, day(f.closedOn), f.amount, f.received, f.released]), { pos: closedList });
  lines.at(-1).amount = sumOf(closedSheet.rows, 8);
  // Received and not invoiced at the month's end: the POs last received by then (a later receipt changes what is owed).
  const owed = facts.filter((f) => f.notInvoiced > 0 && f.lastReceipt && f.lastReceipt <= end).sort((a, b) => b.notInvoiced - a.notInvoiced || a.number.localeCompare(b.number));
  const owedSheet = sheet('notInvoiced', [col('po'), col('description'), col('supplierCode'), col('supplier'), col('department'), col('costCenter'), col('amount', 'money'),
    col('received', 'money'), col('invoiced', 'money'), col('notInvoiced', 'money'), col('lastReceipt', 'date')],
  owed.map((f) => [f.number, f.description, f.supplierCode, f.supplier, f.department, f.costCenter, f.amount, f.received, f.invoiced, f.notInvoiced, day(f.lastReceipt)]), { pos: owed });
  lines.at(-1).amount = sumOf(owedSheet.rows, 9);
  const dormant = dormantList(facts, { today: asOf, months: dormantMonths });
  const dormantSheet = sheet('dormant', [col('po'), col('description'), col('supplier'), col('requester'), col('department'), col('approvedOn', 'date'), col('lastReceipt', 'date'),
    col('monthsIdle', 'int'), col('ordered', 'money'), col('received', 'money'), col('toReceive', 'money'), col('blocked')],
  dormant.items.map(({ fact: f, months }) => [f.number, f.description, f.supplier, f.requester, f.department, day(f.approvedOn), day(f.lastReceipt), months, f.amount,
    f.received, f.toReceive, f.blocked ? t('rp.yes') : '']), { pos: dormant.items.map((i) => i.fact) });
  lines.at(-1).amount = dormant.amount;
  const acc = accrualsIn(facts, rm, ym, periods);
  const centres = sheet('accruals', [col('costCenter'), col('pos', 'int'), col('amount', 'money'), col('expected', 'money'), col('receivedThen', 'money'),
    col('accrual', 'money'), col('noPeriod', 'int'), col('noPeriodLeft', 'money'), col('notKnown', 'int')],
  acc.centres.map((c) => [c.key || t('ov.unknown'), c.count, c.ordered, c.expected, c.received, c.accrual, c.noPeriod, c.noPeriodLeft, c.unknown]),
  { amount: acc.total, pos: [...acc.pos, ...acc.unknown].map((p) => p.fact) });
  centres.total[1] = acc.pos.length;
  centres.total[6] = acc.centres.reduce((n, c) => n + c.noPeriod, 0);
  centres.total[8] = acc.unknown.length;
  lines.at(-1).count = acc.pos.length;
  if (acc.unknown.length) lines.push({ id: 'notKnown', count: acc.unknown.length, amount: null });
  const accrued = [...acc.pos, ...acc.unknown];
  const accrualPos = {
    id: 'accrualPos', name: t('rp.cl.accrualPos.sheet'), facts: accrued.map((p) => p.fact),
    columns: [col('po'), col('description'), col('supplier'), col('costCenter'), col('periodStart', 'date'), col('periodEnd', 'date'), col('timeGone', 'percent'),
      col('amount', 'money'), col('expected', 'money'), col('receivedThen', 'money'), col('accrual', 'money'), col('note')],
    rows: accrued.map((p) => [p.fact.number, p.fact.description, p.fact.supplier, p.fact.costCenter, p.period?.start || '', p.period?.end || '', p.timeShare ?? '', p.fact.amount,
      p.expected ?? '', p.received ?? '', p.accrual ?? '', p.received == null ? t('rp.cl.notKnownNote')
        : [p.expected == null ? t('rp.cl.noPeriodNote') : '', p.known ? '' : t('rp.cl.laterNote')].filter(Boolean).join(' ')]),
  };
  accrualPos.total = totalRow(accrualPos.columns, accrualPos.rows);
  const parts = [receipts, missing, approvedSheet, closedSheet, owedSheet, dormantSheet, centres, accrualPos];
  const summary = {
    id: 'summary', name: t('rp.summary.sheet'), filter: false, columns: [col('figure'), col('pos', 'int'), col('amount', 'money')],
    rows: [
      [t('rp.cl.month'), monthText, ''], [t('rp.sum.scope'), scopeText, ''], [t('rp.sum.made'), madeAt, ''], ['', '', ''],
      ...lines.map((l) => [t(`rp.cl.${l.id}.line`), l.count, l.amount ?? '']), ['', '', ''],
      [t('rp.cl.note.seen'), '', ''], [t('rp.cl.note.accrual'), '', ''],
    ],
  };
  return { ym, tables: [summary, ...parts], lines };
}
