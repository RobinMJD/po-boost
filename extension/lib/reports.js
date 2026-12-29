// Reports (1.23), without UI: the tables views/reports.js and the export buttons save as Excel (lib/xlsx.js) or CSV
// (lib/csv.js). They come from what PO Boost already keeps: the POs Talentia's lists showed (lib/insights.js facts), the
// budget lines with what POs do to them (lib/budget-book.js bookView), or a PO and its lines as Talentia gave them. Nothing is read here.
import { t, getLanguage } from './i18n.js';
import { pivot, leadTimes, endOf, changeOf, LEAD_KINDS, LEAD_GROUPS } from './insights.js';
import { departmentForecast } from './budgets.js';
import { ruleAmounts } from './budget-book.js';
import { dateFormat, localeOf } from './format.js';
import { knownName } from './people.js';
import { manualReceiptOf } from './auto-receipt.js';

// 1.66: year over year by supplier, dormant commitments, lead times and the year-end forecast.
export const REPORTS = Object.freeze(['pos', 'open', 'notInvoiced', 'approval', 'supplierMonths', 'yoy', 'dormant', 'leadTimes', 'forecast', 'budgets']);

// The reports whose rows are POs (1.91): their export may hold each PO's lines too (ui/po-export.js). Lead times: its
// sheet of POs; the others add POs up (suppliers, months, budget lines) and hold no lines.
export const LINES_REPORTS = Object.freeze(['pos', 'open', 'notInvoiced', 'approval', 'dormant', 'leadTimes']);

export const col = (key, type = 'text') => ({ header: t(`rp.col.${key}`), type });
const round = (n) => Math.round(n * 100) / 100;
export const sumOf = (rows, i) => round(rows.reduce((n, r) => n + (Number(r[i]) || 0), 0));
export const day = (v) => String(v || '').slice(0, 10);
const days = (from, to) => (from && to ? Math.max(0, Math.round((Date.parse(`${to}T12:00:00`) - Date.parse(`${from}T12:00:00`)) / 864e5)) : '');
const newestFirst = (a, b) => String(b.date).localeCompare(String(a.date)) || String(b.number).localeCompare(String(a.number));
const stateText = (s) => t(`ana.state.${s}`);

// The total row: its label first, then the sum of each amount column, but those a sum means nothing of (`total: false`:
// unit prices, 1.64.1).
export function totalRow(columns, rows) {
  return columns.map((c, i) => (i === 0 ? t('rp.total') : c.type === 'money' && c.total !== false ? sumOf(rows, i) : ''));
}

const monthLabel = (ym, lang) => dateFormat(localeOf(lang), { month: 'short', year: 'numeric' })
  .format(new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 1));

const shortDay = (iso, lang) => (iso ? dateFormat(localeOf(lang), { day: 'numeric', month: 'short', year: 'numeric' })
  .format(new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)))) : '');
const spanText = (r, lang) => t('rp.spanOf', { from: shortDay(r.from, lang), to: shortDay(r.to, lang) });

// One report. `facts`: the POs of the period and scope chosen; `budgets`: the budget lines with their POs, one lib/budget-book.js
// bookView per fiscal year the period touches (everyone's POs); `lines`: all of them; `months`: the period's ('yyyy-mm'). 1.66: `compare`, the period against the same
// span a year before (lib/insights.js yearOverYear; null: none, for 'All'); `dormant`, the dormant commitments (dormantList);
// `yearFacts`: the POs of the scope chosen this fiscal year, whatever their state (the departments' forecast).
// Returns a table, with `count` and `amount` (what the report adds up to) for its card; `more`: its other sheets; `drill`:
// the POs behind it for ui/po-drill.js ({ facts, measure, columns? }).
export function reportTable(id, options = {}) {
  const table = reportOf(id, options);
  return { ...table, drill: drillOf(id, table, options) };
}

// The POs behind a report, and the amount its drill-down shows of each.
function drillOf(id, table, { facts = [], budgets = [], fyStart = 1, today, alertPct = 90, compare = null, dormant = null, yearFacts = [] }) {
  if (id === 'pos') return { facts, measure: 'total' };
  if (id === 'open') return { facts: facts.filter((f) => f.state === 'open'), measure: 'toReceive' };
  if (id === 'notInvoiced') return { facts: facts.filter((f) => f.notInvoiced > 0), measure: 'notInvoiced' };
  if (id === 'approval') return { facts: facts.filter((f) => f.state === 'approval'), measure: 'approval' };
  if (id === 'supplierMonths') return { facts: facts.filter((f) => f.ordered > 0), measure: 'ordered' };
  if (id === 'yoy') {
    const before = new Set(compare?.beforeFacts || []);
    return {
      facts: [...(compare?.nowFacts || []), ...before].filter((f) => f.ordered > 0), measure: 'ordered',
      columns: [{ id: 'side', label: t('rp.col.side'), value: (f) => t(before.has(f) ? 'rp.side.before' : 'rp.side.now') }],
    };
  }
  if (id === 'dormant') {
    const idle = new Map((dormant?.items || []).map((i) => [i.fact, i.months]));
    return { facts: [...idle.keys()], measure: 'toReceive', columns: [{ id: 'idle', label: t('rp.col.monthsIdle'), value: (f) => idle.get(f), type: 'int' }] };
  }
  if (id === 'leadTimes') return { facts: leadTimes(facts).pos.map((p) => p.fact), measure: 'total' };
  if (id === 'forecast') {
    return { facts: [...new Set([...departmentForecast(yearFacts, { fyStart, today, alertPct }).flatMap((d) => d.facts), ...budgetFactsOf(budgets)])], measure: 'committed' };
  }
  if (id === 'budgets') return { facts: budgetFactsOf(budgets), measure: 'committed' };
  return { facts: table.facts || [], measure: 'total' };
}

function reportOf(id, { facts = [], budgets = [], lines = [], months = [], fyStart = 1, alertPct = 90, today, lang = getLanguage(),
  compare = null, dormant = null, yearFacts = [], everyCompany = false } = {}) {
  const base = { id, name: t(`rp.${id}.sheet`) };
  if (id === 'forecast') {
    // Each budget line with an amount, then each department this fiscal year: the year-end projection at the current pace (lib/budgets.js
    // projection), against the budget when there is one.
    const columns = [col('kind'), col('name'), col('fy'), col('budget', 'money'), col('committed', 'money'), col('received', 'money'), col('pace', 'money'),
      col('beyond', 'money'), col('projection', 'money'), col('projectedShare', 'percent'), col('risk')];
    const riskText = (r) => (r ? t(`rp.risk.${r}`) : '');
    const byLine = budgets.flatMap((v) => v.lines).filter((u) => u.base > 0).map((u) => ({ ...u, projectedShare: u.projection / u.base }))
      .sort((a, b) => b.fy - a.fy || b.projectedShare - a.projectedShare);
    const byDept = departmentForecast(yearFacts, { fyStart, today, lines: ruleAmounts(lines), alertPct });
    const rows = [
      ...byLine.map((u) => [t(everyCompany ? 'rp.kind.lineAll' : 'rp.kind.line'), lineName(u.line), fyName(u.fy, fyStart), u.base, u.engaged, u.received, u.pace, u.beyond, u.projection, u.projectedShare, riskText(u.risk)]),
      ...byDept.map((d) => [t('rp.kind.department'), d.key || t('ov.unknown'), fyName(d.year.first, fyStart), d.budget ?? '', d.committed, d.received, d.pace, d.beyond,
        d.projection, d.budget ? d.projection / d.budget : '', riskText(d.risk)]),
    ];
    const atRisk = [...byLine, ...byDept].filter((x) => x.risk && x.risk !== 'ok').length;
    return { ...base, columns, rows, count: rows.length, amount: null, alerts: atRisk };
  }
  if (id === 'yoy') {
    // What approved POs commit with each supplier, as Spend by supplier and month counts it.
    const columns = [col('supplier'), col('supplierCode'), compare ? { header: t('rp.col.orderedIn', { span: spanText(compare.current, lang) }), type: 'money' } : col('ordered', 'money'),
      compare ? { header: t('rp.col.orderedIn', { span: spanText(compare.previous, lang) }), type: 'money' } : col('ordered', 'money'), col('change', 'money'), col('changePct', 'percent')];
    const list = (compare?.suppliers || []).filter((s) => s.now.ordered || s.before.ordered)
      .sort((a, b) => b.now.ordered - a.now.ordered || b.before.ordered - a.before.ordered || a.label.localeCompare(b.label));
    const rows = list.map((s) => [s.label, s.key, s.now.ordered, s.before.ordered, round(s.now.ordered - s.before.ordered), changeOf(s.now.ordered, s.before.ordered) ?? '']);
    const total = totalRow(columns, rows);
    total[5] = changeOf(total[2], total[3]) ?? '';
    return { ...base, columns, rows, total, count: rows.length, amount: total[2], change: changeOf(total[2], total[3]), compare: !!compare };
  }
  if (id === 'dormant') {
    const columns = [col('po'), col('description'), col('supplier'), col('requester'), col('department'), col('approvedOn', 'date'), col('lastReceipt', 'date'),
      col('monthsIdle', 'int'), col('ordered', 'money'), col('received', 'money'), col('toReceive', 'money'), col('blocked')];
    const rows = (dormant?.items || []).map(({ fact: f, months: idle }) => [f.number, f.description, f.supplier, f.requester, f.department, day(f.approvedOn),
      day(f.lastReceipt), idle, f.amount, f.received, f.toReceive, f.blocked ? t('rp.yes') : '']);
    return { ...base, columns, rows, total: totalRow(columns, rows), count: rows.length, amount: sumOf(rows, 10), months: dormant?.months ?? null,
      poFacts: (dormant?.items || []).map((i) => i.fact) };
  }
  if (id === 'leadTimes') {
    // One row for all POs, then one per department, supplier and requester (most POs first); each PO on a sheet of its own.
    const kinds = LEAD_KINDS.map((k) => t(`rp.col.lt.${k}`));
    const columns = [col('groupBy'), col('group'), col('pos', 'int'), ...kinds.flatMap((what) => [{ header: t('rp.col.ltMedian', { what }), type: 'number' },
      { header: t('rp.col.ltAverage', { what }), type: 'number' }, { header: t('rp.col.ltCount', { what }), type: 'int' }])];
    const cells = (g) => LEAD_KINDS.flatMap((k) => [g[k].median ?? '', g[k].average ?? '', g[k].count]);
    const all = leadTimes(facts);
    const rows = [[t('rp.col.allPos'), '', all.count, ...cells(all.all)],
      ...LEAD_GROUPS.flatMap((by) => leadTimes(facts, { by }).groups.map((g) => [t(`ana.g.${by}`), g.label, g.count, ...cells(g)]))];
    const detailColumns = [col('po'), col('description'), col('supplier'), col('department'), col('requester'), col('date', 'date'), col('approvedOn', 'date'),
      col('firstReceipt', 'date'), col('ended'), col('endedOn', 'date'), ...kinds.map((what) => ({ header: t('rp.col.ltDays', { what }), type: 'int' }))];
    const sorted = [...all.pos].sort((a, b) => newestFirst(a.fact, b.fact));
    const detail = sorted.map(({ fact: f, ...spans }) => {
      const end = endOf(f);
      return [f.number, f.description, f.supplier, f.department, f.requester, day(f.date), day(f.approvedOn), day(f.firstReceipt),
        end.how ? t(`rp.ended.${end.how}`) : '', day(end.on), ...LEAD_KINDS.map((k) => spans[k] ?? '')];
    });
    return {
      ...base, columns, rows, count: all.count, amount: null,
      more: [{ id: 'leadTimesPos', name: t('rp.leadTimes.posSheet'), columns: detailColumns, rows: detail, poFacts: sorted.map((p) => p.fact) }],
    };
  }
  if (id === 'pos') {
    const columns = [col('po'), col('description'), col('supplierCode'), col('supplier'), col('department'), col('costCenter'), col('project'), col('nature'),
      col('requester'), col('date', 'date'), col('state'), col('amount', 'money'), col('received', 'money'), col('toReceive', 'money'), col('released', 'money'),
      col('approval', 'money'), col('invoiced', 'money'), col('notInvoiced', 'money'), col('lastReceipt', 'date'), col('lastReceiptBy')];
    const list = [...facts].sort(newestFirst);
    const rows = list.map((f) => [f.number, f.description, f.supplierCode, f.supplier, f.department, f.costCenter, f.project, f.nature, f.requester, day(f.date),
      stateText(f.state), f.amount, f.received, f.toReceive, f.released, f.approval, f.invoiced, f.notInvoiced, day(f.lastReceipt), f.lastReceiptBy]);
    return { ...base, columns, rows, total: totalRow(columns, rows), count: rows.length, amount: sumOf(rows, 11), poFacts: list };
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
    return { ...base, columns, rows, total, count: rows.length, amount: sumOf(rows, 11), poFacts: list };
  }
  if (id === 'notInvoiced') {
    const columns = [col('po'), col('description'), col('supplierCode'), col('supplier'), col('department'), col('costCenter'), col('date', 'date'),
      col('amount', 'money'), col('received', 'money'), col('invoiced', 'money'), col('notInvoiced', 'money'), col('lastReceipt', 'date')];
    const list = facts.filter((f) => f.notInvoiced > 0).sort((a, b) => b.notInvoiced - a.notInvoiced || newestFirst(a, b));
    const rows = list.map((f) => [f.number, f.description, f.supplierCode, f.supplier, f.department, f.costCenter, day(f.date), f.amount, f.received, f.invoiced,
      f.notInvoiced, day(f.lastReceipt)]);
    return { ...base, columns, rows, total: totalRow(columns, rows), count: rows.length, amount: sumOf(rows, 10), poFacts: list };
  }
  if (id === 'approval') {
    const columns = [col('po'), col('description'), col('supplier'), col('department'), col('costCenter'), col('requester'), col('date', 'date'),
      col('waiting', 'int'), col('amount', 'money')];
    const list = facts.filter((f) => f.state === 'approval').sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const rows = list.map((f) => [f.number, f.description, f.supplier, f.department, f.costCenter, f.requester, day(f.date), days(day(f.date), today), f.amount]);
    return { ...base, columns, rows, total: totalRow(columns, rows), count: rows.length, amount: sumOf(rows, 8), poFacts: list };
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
  if (id === 'budgets') return { ...base, ...budgetReport(budgets, { fyStart, everyCompany }) };
  throw new Error(`Unknown report ${id}`);
}

// A report's sheet of POs (1.91), its rows those of `poFacts` in the same order: the report's own table, lead times' second
// sheet; null for a report that adds POs up.
export const poSheetOf = (id, table) => (!LINES_REPORTS.includes(id) ? null : id === 'leadTimes' ? table?.more?.[0] || null : table);

// The PO's columns the sheet of lines repeats for a report's POs (1.91): its number, company, description, supplier, state
// and date.
export function linesHeadOf(facts) {
  return {
    columns: [col('po'), col('company'), col('description'), col('supplier'), col('state'), col('date', 'date')],
    rows: facts.map((f) => [f.number, f.company, f.description, f.supplier, stateText(f.state), day(f.date)]),
  };
}

export const fyName = (first, fyStart) => (fyStart === 1 ? String(first) : `${first}/${String(first + 1).slice(2)}`);

const lineName = (line) => [line.id, line.name].filter(Boolean).join(' - ');
const budgetFactsOf = (views) => [...new Set(views.flatMap((v) => v.lines.flatMap((u) => u.pos.map((p) => p.fact))))];

// The budget lines of one or several fiscal years (1.93; `views`: lib/budget-book.js bookView of each): what each has, what
// is ordered and received on it and what is left. Its other sheets: each PO on each line (a PO on several: one row each,
// its share said), then the POs on none. `everyCompany`: said in its sheet's name, for a page that picks companies.
export function budgetReport(views, { fyStart = 1, everyCompany = false } = {}) {
  const columns = [col('budgetId'), col('name'), col('costCenter'), col('fy'), col('budget', 'money'), col('forecast', 'money'), col('ordered', 'money'), col('approval', 'money'),
    col('received', 'money'), col('left', 'money'), col('receivedShare', 'percent'), col('orderedOver', 'money'), col('yearGone', 'percent'), col('level')];
  const uses = [...views].sort((a, b) => b.fy - a.fy).flatMap((v) => v.lines.map((u) => ({ ...u, year: v.year })));
  const rows = uses.map((u) => [u.line.id, u.line.name, u.line.costCenter, fyName(u.fy, fyStart), u.budget ?? '', u.forecast ?? '', u.ordered, u.awaiting, u.received,
    u.left ?? '', u.share ?? '', u.orderedOver || '', u.year.timeShare, u.level === 'none' ? '' : t(`rp.level.${u.level}`)]);
  const poColumns = [col('budgetId'), col('name'), col('fy'), col('po'), col('company'), col('description'), col('supplier'), col('costCenter'), col('date', 'date'), col('state'),
    col('budgetHow'), col('budgetShare', 'percent'), col('ordered', 'money'), col('approval', 'money'), col('received', 'money'), col('assumed', 'money')];
  const poRow = (line, f, e, how) => [line?.id || '', line?.name || '', fyName(e.fy, fyStart), f.number, f.company, f.description, f.supplier, f.costCenter, day(f.date), stateText(f.state),
    how, e.share, e.ordered, e.approval, e.received, e.assumed || ''];
  const linked = uses.flatMap((u) => [...u.pos].sort((a, b) => newestFirst(a.fact, b.fact)).map((p) => poRow(u.line, p.fact, p.entry, t(`bb.how.${p.entry.how}`))));
  const toLink = views.flatMap((v) => [...v.toLink].sort((a, b) => newestFirst(a.fact, b.fact)).map((x) => poRow(null, x.fact, x.entry, '')));
  const without = [col('budgetId'), col('name'), col('budgetHow')].map((c) => poColumns.findIndex((x) => x.header === c.header));
  const cut = (row) => row.filter((_, i) => !without.includes(i));
  // Each row says what its line takes; a PO two lines' rules take counts once in the totals, as on the Budgets page.
  const counted = (cols, lineRows, sums) => totalRow(cols, lineRows).map((v, i) => {
    const key = Object.keys(sums).find((k) => col(k).header === cols[i].header);
    return key ? Math.round(sums[key] * 100) / 100 : v;
  });
  const add = (list, key) => list.reduce((n, x) => n + (x[key] || 0), 0);
  const perView = views.map((v) => v.totals);
  const perPo = uses.flatMap((u) => u.pos.map((p) => p.entry.counted));
  return {
    id: 'budgets', name: t(everyCompany ? 'rp.budgets.sheetAll' : 'rp.budgets.sheet'), columns, rows,
    total: counted(columns, rows, { ordered: add(perView, 'ordered'), approval: add(perView, 'awaiting'), received: add(perView, 'received') }), count: rows.length,
    amount: Math.round(uses.reduce((n, u) => n + (u.base || 0), 0) * 100) / 100, alerts: uses.filter((u) => u.level === 'over' || u.level === 'alert' || u.orderedOver).length,
    more: [
      { id: 'budgetPos', name: t('rp.budgets.posSheet'), columns: poColumns, rows: linked,
        total: counted(poColumns, linked, { ordered: add(perPo, 'ordered'), approval: add(perPo, 'approval'), received: add(perPo, 'received'), assumed: add(perPo, 'assumed') }) },
      { id: 'budgetToLink', name: t('rp.budgets.toLinkSheet'), columns: cut(poColumns), rows: toLink.map(cut), total: totalRow(cut(poColumns), toLink.map(cut)) },
    ],
  };
}

// The first sheet of a finance pack: what it covers, then the period's figures.
export function summaryTable({ totals, periodText, scopeText, madeAt, coverageText = '', budgetsText = '' }) {
  const columns = [col('figure'), col('amount', 'money'), col('pos', 'int')];
  const c = totals.count;
  const rows = [
    [t('rp.sum.period'), periodText, ''], [t('rp.sum.scope'), scopeText, ''], [t('rp.sum.made'), madeAt, ''],
    ...(coverageText ? [[t('rp.sum.coverage'), coverageText, '']] : []), ...(budgetsText ? [[t('nav.budgets'), budgetsText, '']] : []), ['', '', ''],
    [t('rp.col.ordered'), totals.ordered, c.open + c.completed], [t('rp.col.received'), totals.received, ''], [t('rp.col.toReceive'), totals.toReceive, c.open],
    [t('rp.col.released'), totals.released, ''], [t('rp.col.approval'), totals.approval, c.approval], [t('rp.col.entry'), totals.entry, c.entry],
    [t('rp.col.invoiced'), totals.invoiced, ''], [t('rp.col.notInvoiced'), totals.notInvoiced, ''],
  ];
  return { id: 'summary', name: t('rp.summary.sheet'), columns, rows, filter: false };
}

const manualText = (order) => { const m = manualReceiptOf(order); return m == null ? '' : t(m ? 'rp.yes' : 'rp.no'); };

// One PO: its header, field by field, and its lines when Talentia gave them (`lines`: lib/talentia/service.js lineOfRow).
export function poTables(order, lines, { status = '' } = {}) {
  const header = {
    id: 'po', name: t('rp.po.sheet', { po: order.number }), columns: [col('field'), col('value')], filter: false,
    rows: [
      [t('rp.col.po'), order.number], [t('rp.col.description'), order.description], [t('rp.col.supplierCode'), order.supplierCode], [t('rp.col.supplier'), order.supplierName],
      [t('rp.col.department'), order.department], [t('rp.col.nature'), order.nature],
      // Whether Talentia has it received by hand (1.78); left out when no list said.
      [t('or.col.manualReceipt'), manualText(order)], [t('rp.col.requester'), order.requester || order.createdBy], [t('rp.col.requesterName'), knownName(order.requester || order.createdBy)],
      [t('rp.col.date'), day(order.date)], [t('rp.col.amount'), Number(order.amount) || 0], [t('rp.col.received'), Number(order.received) || 0],
      [t('rp.col.invoiced'), Number(order.invoiced) || 0], [t('rp.col.status'), status || order.statusLabel || ''], [t('rp.col.company'), order.company],
    ].filter(([, v]) => v !== '' && v != null),
  };
  if (!lines?.length) return [header];
  const columns = [col('line', 'int'), col('description'), col('category'), col('subcategory'), col('item'), col('reference'), col('quantity', 'number'), col('unit'),
    { ...col('unitPrice', 'money'), total: false }, col('amount', 'money'), col('receivedQuantity', 'number'), col('receivedAmount', 'money'), col('account'), col('budgetHeading'),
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

// The POs of a drill-down as shown (ui/po-drill.js, 1.66): who and what each is, its state, the drill's own columns and
// amount (`measure`: { label, value(f), type }), then its amounts.
export function drillTable({ name, facts, measure, columns = [] }) {
  const typeOf = (type) => (['int', 'number', 'money'].includes(type) ? type : 'text');
  // The requester's login, then their name when known (1.66, lib/people.js).
  const cols = [col('po'), col('description'), col('supplierCode'), col('supplier'), col('department'), col('costCenter'), col('project'), col('requester'), col('requesterName'),
    col('date', 'date'), col('state'), ...columns.map((c) => ({ header: c.label, type: typeOf(c.type) })), { header: measure.label, type: typeOf(measure.type || 'money') },
    col('amount', 'money'), col('received', 'money'), col('toReceive', 'money'), col('invoiced', 'money')];
  const rows = facts.map((f) => [f.number, f.description, f.supplierCode, f.supplier, f.department, f.costCenter, f.project, f.requester, knownName(f.requester), day(f.date), stateText(f.state),
    ...columns.map((c) => c.value(f) ?? ''), measure.value(f) ?? '', f.amount, f.received, f.toReceive, f.invoiced]);
  return { id: 'drill', name, columns: cols, rows, total: totalRow(cols, rows) };
}
