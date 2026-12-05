// Reports (1.23), without UI: the tables views/reports.js and the export buttons save as Excel (lib/xlsx.js) or CSV
// (lib/csv.js). They come from what PO Boost already keeps: the POs Talentia's lists showed (lib/insights.js facts), the
// budget lines (lib/budgets.js), a PO list as shown, or a PO and its lines as Talentia gave them. Nothing is read here.
import { t, getLanguage } from './i18n.js';
import { pivot } from './insights.js';
import { budgetUse } from './budgets.js';

export const REPORTS = Object.freeze(['pos', 'open', 'notInvoiced', 'approval', 'supplierMonths', 'budgets']);

const col = (key, type = 'text') => ({ header: t(`rp.col.${key}`), type });
const round = (n) => Math.round(n * 100) / 100;
const sumOf = (rows, i) => round(rows.reduce((n, r) => n + (Number(r[i]) || 0), 0));
const day = (v) => String(v || '').slice(0, 10);
const days = (from, to) => (from && to ? Math.max(0, Math.round((Date.parse(`${to}T12:00:00`) - Date.parse(`${from}T12:00:00`)) / 864e5)) : '');
const newestFirst = (a, b) => String(b.date).localeCompare(String(a.date)) || String(b.number).localeCompare(String(a.number));
const stateText = (s) => t(`ana.state.${s}`);

// The total row: its label first, then the sum of each amount column (and of the columns listed in `also`).
function totalRow(columns, rows, also = []) {
  return columns.map((c, i) => (i === 0 ? t('rp.total') : c.type === 'money' || also.includes(i) ? sumOf(rows, i) : ''));
}

const monthLabel = (ym, lang) => new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { month: 'short', year: 'numeric' })
  .format(new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 1));

// One report. `facts`: the POs of the period and scope chosen; `budgetFacts`: everyone's, whatever their date (a budget
// line keeps to its own fiscal year); `months`: the period's ('yyyy-mm'). Returns a table, with `count` and `amount`
// (what the report adds up to) for its card.
export function reportTable(id, { facts = [], budgetFacts = [], months = [], lines = [], fyStart = 1, alertPct = 90, today, lang = getLanguage() } = {}) {
  const base = { id, name: t(`rp.${id}.sheet`) };
  if (id === 'pos') {
    const columns = [col('po'), col('description'), col('supplierCode'), col('supplier'), col('department'), col('costCenter'), col('project'), col('nature'),
      col('requester'), col('date', 'date'), col('state'), col('amount', 'money'), col('received', 'money'), col('toReceive', 'money'), col('released', 'money'),
      col('approval', 'money'), col('invoiced', 'money'), col('notInvoiced', 'money'), col('lastReceipt', 'date'), col('lastReceiptBy')];
    const list = [...facts].sort(newestFirst);
    const rows = list.map((f) => [f.number, f.description, f.supplierCode, f.supplier, f.department, f.costCenter, f.project, f.nature, f.requester, day(f.date),
      stateText(f.state), f.amount, f.received, f.toReceive, f.released, f.approval, f.invoiced, f.notInvoiced, day(f.lastReceipt), f.lastReceiptBy]);
    return { ...base, columns, rows, total: totalRow(columns, rows), count: rows.length, amount: sumOf(rows, 11) };
  }
  if (id === 'open') {
    const columns = [col('po'), col('description'), col('supplier'), col('department'), col('costCenter'), col('project'), col('requester'), col('date', 'date'),
      col('approvedOn', 'date'), col('amount', 'money'), col('received', 'money'), col('toReceive', 'money'), col('receivedShare', 'percent'), col('lastReceipt', 'date'),
      col('lastReceiptBy'), col('blocked')];
    const list = facts.filter((f) => f.state === 'open').sort((a, b) => b.toReceive - a.toReceive || newestFirst(a, b));
    const rows = list.map((f) => [f.number, f.description, f.supplier, f.department, f.costCenter, f.project, f.requester, day(f.date), day(f.approvedOn), f.amount,
      f.received, f.toReceive, f.amount > 0 ? f.received / f.amount : '', day(f.lastReceipt), f.lastReceiptBy, f.blocked ? t('rp.yes') : '']);
    const total = totalRow(columns, rows);
    total[12] = total[9] > 0 ? total[10] / total[9] : '';
    return { ...base, columns, rows, total, count: rows.length, amount: sumOf(rows, 11) };
  }
  if (id === 'notInvoiced') {
    const columns = [col('po'), col('description'), col('supplierCode'), col('supplier'), col('department'), col('costCenter'), col('date', 'date'),
      col('amount', 'money'), col('received', 'money'), col('invoiced', 'money'), col('notInvoiced', 'money'), col('lastReceipt', 'date')];
    const list = facts.filter((f) => f.notInvoiced > 0).sort((a, b) => b.notInvoiced - a.notInvoiced || newestFirst(a, b));
    const rows = list.map((f) => [f.number, f.description, f.supplierCode, f.supplier, f.department, f.costCenter, day(f.date), f.amount, f.received, f.invoiced,
      f.notInvoiced, day(f.lastReceipt)]);
    return { ...base, columns, rows, total: totalRow(columns, rows), count: rows.length, amount: sumOf(rows, 10) };
  }
  if (id === 'approval') {
    const columns = [col('po'), col('description'), col('supplier'), col('department'), col('costCenter'), col('requester'), col('date', 'date'),
      col('waiting', 'int'), col('amount', 'money')];
    const list = facts.filter((f) => f.state === 'approval').sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const rows = list.map((f) => [f.number, f.description, f.supplier, f.department, f.costCenter, f.requester, day(f.date), days(day(f.date), today), f.amount]);
    return { ...base, columns, rows, total: totalRow(columns, rows), count: rows.length, amount: sumOf(rows, 8) };
  }
  if (id === 'supplierMonths') {
    const p = pivot(facts, { by: 'supplier', split: 'month', measure: 'ordered', months, fyStart });
    const columns = [col('supplier'), col('supplierCode'), col('pos', 'int'), ...p.columns.map((m) => ({ header: monthLabel(m, lang), type: 'money' })), col('total', 'money')];
    // The POs counted are those the amounts are: approved ones. A month without any: an empty cell, so the figures stand out.
    const approved = (list) => list.filter((f) => f.ordered > 0).length;
    const rows = p.rows.map((r) => [r.label, r.key, approved(r.facts), ...p.columns.map((m) => r.cells[m] || ''), r.total]);
    const total = [t('rp.total'), '', approved(facts), ...p.columns.map((m) => p.totals.cells[m]), p.totals.total];
    return { ...base, columns, rows, total, count: rows.length, amount: p.totals.total };
  }
  if (id === 'budgets') {
    const columns = [col('budgetLine'), col('fy'), col('covers'), col('budget', 'money'), col('committed', 'money'), col('approval', 'money'),
      col('remaining', 'money'), col('used', 'percent'), col('yearGone', 'percent'), col('level')];
    const uses = lines.map((l) => budgetUse(l, budgetFacts, { fyStart, today, alertPct })).sort((a, b) => b.line.fy - a.line.fy || b.share - a.share);
    const rows = uses.map((u) => [u.line.name, fyName(u.line.fy, fyStart), coversText(u.line, budgetFacts), u.line.amount, u.ordered, u.line.pending ? u.pending : '',
      u.remaining, u.share, u.year.timeShare, t(`rp.level.${u.level}`)]);
    return { ...base, columns, rows, total: totalRow(columns, rows), count: rows.length, amount: sumOf(rows, 3), alerts: uses.filter((u) => u.level !== 'ok').length };
  }
  throw new Error(`Unknown report ${id}`);
}

export const fyName = (first, fyStart) => (fyStart === 1 ? String(first) : `${first}/${String(first + 1).slice(2)}`);

function coversText(line, facts) {
  if (line.dim === 'all') return t('bd.scope.all');
  const name = (code) => (line.dim === 'supplier' ? facts.find((f) => f.supplierCode === code)?.supplier || code : code);
  return t('bd.scopeOf', { dim: t(`ana.g.${line.dim}`), list: line.values.map(name).join(', ') });
}

// The first sheet of a finance pack: what it covers, then the period's figures.
export function summaryTable({ totals, periodText, scopeText, madeAt, coverageText = '' }) {
  const columns = [col('figure'), col('amount', 'money'), col('pos', 'int')];
  const c = totals.count;
  const rows = [
    [t('rp.sum.period'), periodText, ''], [t('rp.sum.scope'), scopeText, ''], [t('rp.sum.made'), madeAt, ''],
    ...(coverageText ? [[t('rp.sum.coverage'), coverageText, '']] : []), ['', '', ''],
    [t('rp.col.ordered'), totals.ordered, c.open + c.completed], [t('rp.col.received'), totals.received, ''], [t('rp.col.toReceive'), totals.toReceive, c.open],
    [t('rp.col.released'), totals.released, ''], [t('rp.col.approval'), totals.approval, c.approval], [t('rp.col.entry'), totals.entry, c.entry],
    [t('rp.col.invoiced'), totals.invoiced, ''], [t('rp.col.notInvoiced'), totals.notInvoiced, ''],
  ];
  return { id: 'summary', name: t('rp.summary.sheet'), columns, rows, filter: false };
}

// A PO list as shown (My purchase orders): `status(o)`, its progress as the list says it.
export function ordersTable(orders, { status = () => '', name = t('rp.orders.sheet') } = {}) {
  const columns = [col('po'), col('description'), col('supplierCode'), col('supplier'), col('department'), col('nature'), col('requester'), col('date', 'date'),
    col('amount', 'money'), col('received', 'money'), col('invoiced', 'money'), col('status')];
  const rows = orders.map((o) => [o.number, o.description, o.supplierCode, o.supplierName, o.department, o.nature, o.requester || o.createdBy, day(o.date),
    Number(o.amount) || 0, Number(o.received) || 0, Number(o.invoiced) || 0, status(o) || o.statusLabel || '']);
  return { id: 'orders', name, columns, rows, total: totalRow(columns, rows) };
}

// One PO: its header, field by field, and its lines when Talentia gave them (`lines`: lib/talentia/service.js lineOfRow).
export function poTables(order, lines, { status = '' } = {}) {
  const header = {
    id: 'po', name: t('rp.po.sheet', { po: order.number }), columns: [col('field'), col('value')], filter: false,
    rows: [
      [t('rp.col.po'), order.number], [t('rp.col.description'), order.description], [t('rp.col.supplierCode'), order.supplierCode], [t('rp.col.supplier'), order.supplierName],
      [t('rp.col.department'), order.department], [t('rp.col.nature'), order.nature], [t('rp.col.requester'), order.requester || order.createdBy],
      [t('rp.col.date'), day(order.date)], [t('rp.col.amount'), Number(order.amount) || 0], [t('rp.col.received'), Number(order.received) || 0],
      [t('rp.col.invoiced'), Number(order.invoiced) || 0], [t('rp.col.status'), status || order.statusLabel || ''], [t('rp.col.company'), order.company],
    ].filter(([, v]) => v !== '' && v != null),
  };
  if (!lines?.length) return [header];
  const columns = [col('line', 'int'), col('description'), col('category'), col('subcategory'), col('item'), col('reference'), col('quantity', 'number'), col('unit'),
    col('unitPrice', 'money'), col('amount', 'money'), col('receivedQuantity', 'number'), col('receivedAmount', 'money'), col('account'), col('budgetHeading'),
    col('realizationDate', 'date')];
  const rows = lines.map((l, i) => [i + 1, l.description, l.category, l.subcategory, l.item, l.reference, l.quantity, l.unit, l.unitPrice, l.amount,
    l.receivedQuantity, l.receivedAmount, l.account, l.budgetHeading, day(l.realizationDate)]);
  return [header, { id: 'lines', name: t('rp.lines.sheet'), columns, rows, total: totalRow(columns, rows) }];
}

// The spend analysis as shown: `groupHeader` (what rows are), `columns` ([{ key, header }]: the split, or none), each row
// { label, count, cells, total }, and the totals.
export function analysisTable({ name, groupHeader, columns, rows, totals }) {
  const cols = [{ header: groupHeader, type: 'text' }, col('pos', 'int'), ...columns.map((c) => ({ header: c.header, type: 'money' })), col('total', 'money')];
  return {
    id: 'analysis', name, columns: cols,
    rows: rows.map((r) => [r.label, r.count, ...columns.map((c) => r.cells[c.key] || ''), r.total]),
    total: [t('rp.total'), totals.count, ...columns.map((c) => totals.cells[c.key] ?? 0), totals.total],
  };
}
