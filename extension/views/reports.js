// Reports (an optional feature, 1.23): the reports finance asks for, saved as Excel or CSV from what PO Boost keeps (the
// POs Talentia's lists showed, lib/ledger.js; the budget lines), for the scope and period chosen; and the finance pack,
// every report in one workbook. A status filter narrows them to POs in one state (1.65). It only reads: "Refresh" reads
// Talentia's lists again, its full list too (ui/full-list.js: received in full and closed POs counted). 1.66: year over
// year by supplier, dormant commitments, lead times, the year-end forecast; `#reports?report=dormant` (the overview's way
// here) shows that one; any period (ui/period-picker.js); each report's POs open (ui/po-drill.js); the month-end closing
// pack (lib/closing.js), for a month of its own.
import { financeCompanyFilter, financeCompany, financePicks, picksLong, manyCompanies } from '../ui/companies.js';
import { h, icon, keepFocus } from '../ui/dom.js';
import { busyClick, toast } from '../ui/components.js';
import { t, tn, getLanguage, errorText } from '../lib/i18n.js';
import * as store from '../lib/store.js';
import { yearsInBook } from '../lib/budget-book.js';
import { everyCompanyNote } from '../ui/budget-line.js';
import { fullListAt, fullListOfAll } from '../lib/ledger.js';
import { insights, financeOf, fiscalYear, isPeriod, SCOPES, STATE_FILTERS } from '../lib/insights.js';
import { REPORTS, reportTable, summaryTable, poSheetOf } from '../lib/reports.js';
import { reportExportDialog } from '../ui/po-export.js';
import { missingReasons, confirmMissing } from '../ui/export-scope.js';
import { saveTables } from '../ui/exports.js';
import { displayDate, displayDateTime, todayIso, numberFormat, localeOf } from '../lib/format.js';
import { hrefOf } from '../lib/features.js';
import { followFullList, fullListNote, fullListStatus, stateSelect, stateLabel } from '../ui/full-list.js';
import { remember, recall, remembers, forgetPrefix } from '../lib/prefs-memory.js';
import { periodPicker, periodName, periodFileName } from '../ui/period-picker.js';
import { openPoDrill, drillMeasure } from '../ui/po-drill.js';
import { closingPack, closingMonthOf } from '../lib/closing.js';
import { validationDayOf, isMonth } from '../lib/receipt-months.js';
import { financeAlso, coveredChip, scopeLabel } from '../ui/covered.js';
import { snapshotFilesOn, companionExportCard } from '../ui/companion.js';

const ICONS = Object.freeze({
  pos: 'list', open: 'truck', notInvoiced: 'fileText', approval: 'clock', supplierMonths: 'barChart', yoy: 'trendUp', dormant: 'alert', leadTimes: 'activity',
  forecast: 'trendUp', budgets: 'target',
});
const NOUNS = Object.freeze({ supplierMonths: 'suppliers', yoy: 'suppliers', forecast: 'rows', budgets: 'lines' });

// The fiscal years a period touches ('All': those budget lines have amounts in, and this one), the latest first.
function budgetYearsOf(ctx, range) {
  const { fyStart } = financeOf(ctx.settings);
  if (!range?.from || !range?.to) return [...new Set([...yearsInBook(ctx.budgets.book).map(Number), ctx.budgets.year()])].sort((a, b) => b - a);
  const [first, last] = [range.from, range.to].map((d) => fiscalYear(d, fyStart).first);
  return Array.from({ length: last - first + 1 }, (_, i) => last - i);
}

// What the reports of `scope`, `period` and `state` (the POs of one state, or 'all') hold (`ledger`: as stored).
// Shared with the Finance overview's Export. Budget lines (1.93, ctx.budgets) count every PO, whatever the state and the
// companies chosen (said in the files when some are: `everyCompany`), in the fiscal years
// the period touches; dormant commitments
// (1.66), whatever their date; the forecast, this fiscal year's POs of the scope. `packed`: the reports the finance pack
// holds (year over year: not for 'All').
export function reportsData(ctx, { ledger, scope, period, state = 'all' }) {
  const prefs = financeOf(ctx.settings);
  const today = todayIso();
  const company = ctx.financeCompany();
  const also = financeAlso(ctx, scope);
  const data = insights(ledger, { today, scope, period, fyStart: prefs.fyStart, company, state, compare: true, dormantMonths: prefs.dormantMonths, also });
  const lines = ctx.budgets.active ? ctx.budgets.book.lines : [];
  const budgets = lines.length ? budgetYearsOf(ctx, data.range).map((fy) => ctx.budgets.view(ledger, { fy })) : [];
  const yearFacts = insights(ledger, { today, scope, period: 'fy', fyStart: prefs.fyStart, company, also }).facts;
  const options = {
    facts: data.facts, budgets, lines, months: data.months.map((m) => m.month), fyStart: prefs.fyStart, alertPct: prefs.alertPct, today,
    compare: data.compare, dormant: data.dormant, yearFacts, everyCompany: financePicks(ctx).length > 0,
  };
  const ids = REPORTS.filter((id) => id !== 'budgets' || lines.length);
  return { data, tables: Object.fromEntries(ids.map((id) => [id, reportTable(id, options)])), ids, packed: ids.filter((id) => id !== 'yoy' || data.compare) };
}

// A report's sheets: its table, then its others (lead times: each PO).
const sheetsOf = (table) => [table, ...(table.more || [])];

// Every report in one workbook, its summary first.
export function financePack(ctx, { ledger, scope, period, state = 'all' }) {
  const lang = getLanguage();
  const { data, tables, packed } = reportsData(ctx, { ledger, scope, period, state });
  const r = data.range;
  const fyStart = financeOf(ctx.settings).fyStart;
  const named = periodName(period, { fyStart, lang });
  const periodText = r.from ? `${named}: ${t('ov.span', { from: displayDate(r.from, lang), to: displayDate(r.to, lang) })}` : named;
  const since = data.coverage.since ? displayDate(todayIso(new Date(data.coverage.since)), lang) : '';
  const c = data.coverage;
  const summary = summaryTable({
    totals: data.totals, periodText, madeAt: displayDateTime(Date.now(), lang),
    scopeText: state === 'all' ? scopeLabel(ctx, scope, t(`rp.scope.${scope}`)) : t('rp.scopeState', { scope: scopeLabel(ctx, scope, t(`rp.scope.${scope}`)), state: stateLabel(state) }),
    budgetsText: packed.includes('budgets') && financePicks(ctx).length ? t('bb.everyCompany') : '',
    coverageText: !since ? '' : c.full ? tn('rp.sum.coverageFull', c.pos, { since, at: displayDateTime(c.full, lang) }) : tn('rp.sum.coverageText', c.pos, { since }),
  });
  const name = t('rp.pack.file', { period: periodFileName(period, { fyStart, lang }) });
  return { name, title: name, tables: [summary, ...packed.flatMap((id) => sheetsOf(tables[id]))] };
}

// Why POs may be missing from what the Finance pages save (1.92): [] when nothing is known to be. `ledger`: as stored;
// `budgets`: budget lines are in it, which count every company (1.93).
export function financeMissing(ctx, ledger, { budgets = false } = {}) {
  if (budgets && ctx.budgets.active) return missingReasons(ctx, { full: fullListOfAll(ledger, ctx.scope?.() || '') });
  const company = financeCompany(ctx);
  return missingReasons(ctx, { full: fullListAt(ledger, company), company });
}

export function renderReports(ctx, root) {
  const lang = getLanguage();
  const service = ctx.service;
  const whole = numberFormat(localeOf(lang), { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  // The choices stay across sessions (1.66, lib/prefs-memory.js); one an earlier version kept for the tab only is read
  // once (`from`: its value then), and remembered.
  const kept = (key, ok, fallback, from = (v) => v) => {
    const old = sessionStorage.getItem(key);
    if (old != null) {
      sessionStorage.removeItem(key);
      if (!remembers(key) && ok(from(old))) remember(key, from(old));
    }
    const v = recall(key);
    return ok(v) ? v : fallback;
  };
  const among = (list) => (v) => list.includes(v);
  // Opened for one report (1.66: the overview's Dormant commitments): its scope and status, that report shown.
  const params = ctx.routeParams || new URLSearchParams();
  let shown = REPORTS.includes(params.get('report')) ? params.get('report') : null;
  for (const [key, list] of [['scope', SCOPES], ['state', STATE_FILTERS]]) {
    if (shown && list.includes(params.get(key))) remember(`reports.${key}`, params.get(key));
  }
  let scope = kept('reports.scope', among(SCOPES), financeOf(ctx.settings).scope);
  let period = kept('reports.period', isPeriod, 'fy');
  let state = kept('reports.state', among(STATE_FILTERS), 'all');
  // The month-end closing pack's month (1.66): the month being closed unless chosen.
  let closingMonth = null;
  let ledger = null;
  let receiptMonths = null;
  let periods = {};
  let loaded = false;
  let seq = 0;
  let destroyed = false;
  const page = h('div', { class: 'reports', 'data-testid': 'reports' });
  root.append(page);

  const render = () => keepFocus(page, draw);
  // Talentia's full list read when the page shows and it is old (1.65): the ledger keeping it draws the page again.
  const fullList = followFullList(ctx, () => { if (!destroyed) render(); });

  function draw() {
    if (destroyed) return;
    fullList();
    const got = loaded ? reportsData(ctx, { ledger, scope, period, state }) : null;
    page.replaceChildren(head(got), toolbar(got),
      ...(!loaded ? [h('div', { class: 'card empty' }, h('span', { class: 'spinner' }))]
        : !got.data.coverage.pos ? [companionCard(), empty()].filter(Boolean)
          : [companionCard(), closingCard(), h('div', { class: 'rp-grid' }, ...got.ids.map((id) => card(id, got.tables[id], id === shown))), coverage(got.data)].filter(Boolean)));
    if (shown && got?.data.coverage.pos) {
      const el = page.querySelector(`[data-testid="rp-${shown}"]`);
      shown = null;
      el?.scrollIntoView({ block: 'center' });
      el?.focus({ preventScroll: true });
    }
  }

  function head(got) {
    const connected = service.state.status === 'connected';
    const refresh = h('button', {
      type: 'button', class: 'btn', 'data-testid': 'rp-refresh', disabled: !connected, title: connected ? t('ov.refreshTip') : t('ov.refreshSignedOut'),
      onclick: busyClick(async () => {
        try {
          await Promise.all([service.refreshOrders(), fullList({ force: true })]);
          toast(t('ov.refreshed'));
        } catch (err) {
          toast(errorText(err), 'bad', 6000);
        }
      }),
    }, icon('refresh', { size: 16 }), t('or.refresh'));
    const pack = h('button', {
      type: 'button', class: 'btn primary', 'data-testid': 'rp-pack', title: t('rp.pack.tip'), disabled: !got?.data.facts.length && !got?.data.dormant.count,
      onclick: busyClick(async () => {
        if (await confirmed({ budgets: true })) await saveTables({ ...financePack(ctx, { ledger, scope, period, state }), companies: ctx.financePicks?.() || [], format: 'xlsx', settings: ctx.settings });
      }),
    }, icon('download', { size: 16 }), t('rp.pack'));
    return h('div', { class: 'page-head' }, h('div', null, h('h1', null, t('rp.title')), h('p', null, t('rp.subtitle'))),
      h('div', { class: 'head-actions no-print' }, refresh, pack));
  }

  function toolbar(got) {
    const prefs = financeOf(ctx.settings);
    const scopeBtn = (id) => h('button', {
      type: 'button', class: 'seg-btn', 'aria-pressed': String(scope === id), 'data-testid': `rp-scope-${id}`,
      onclick: () => {
        scope = id;
        remember('reports.scope', id);
        render();
      },
    }, t(`ov.scope.${id}`));
    const picker = periodPicker({
      value: period, fyStart: prefs.fyStart, today: todayIso(), testId: 'rp-period',
      onChange: (next) => {
        period = next;
        remember('reports.period', period);
        render();
      },
    });
    const r = got?.data.range;
    return h('div', { class: 'ov-toolbar', 'data-testid': 'rp-toolbar' },
      h('div', { class: 'seg', role: 'group', 'aria-label': t('ov.scope') }, ...SCOPES.map(scopeBtn)),
      coveredChip(ctx, { scope, onChange: render, testId: 'rp-covered' }),
      financeCompanyFilter(ctx, { testId: 'rp-company', onChange: render }),
      h('label', { class: 'ov-period' }, h('span', { class: 'sr-only' }, t('ov.period')), icon('calendar', { size: 16 }), picker),
      stateSelect({
        testId: 'rp-state', value: state,
        onChange: (next) => {
          state = next;
          remember('reports.state', next);
          render();
        },
      }),
      // Every choice back to how the page opens, those remembered forgotten (1.66): shown while one is set.
      h('button', {
        type: 'button', class: 'btn ghost sm no-print', 'data-testid': 'rp-reset-filters', title: t('ov.resetFiltersTip'),
        hidden: !(scope !== financeOf(ctx.settings).scope || period !== 'fy' || state !== 'all' || remembers('reports.scope', 'reports.period', 'reports.state')),
        onclick: () => {
          forgetPrefix('reports.');
          [scope, period, state, closingMonth] = [financeOf(ctx.settings).scope, 'fy', 'all', null];
          render();
        },
      }, icon('x', { size: 14 }), h('span', null, t('or.resetFilters'))),
      r ? h('span', { class: 'ov-span' }, r.from ? t('ov.span', { from: displayDate(r.from, lang), to: displayDate(r.to, lang) }) : t('ov.spanAll')) : null);
  }

  // Before a file saved without a dialog: what may be missing said, saved only if the user still wants it (1.92).
  const confirmed = (options) => confirmMissing(financeMissing(ctx, ledger, options));

  // What limits report `id`, in words (1.92). Dormant commitments count every date.
  const filterWords = (id) => [
    { id: 'scope', label: t('ov.scope'), value: scopeLabel(ctx, scope, t(`ov.scope.${scope}`)) },
    { id: 'period', label: t('ov.period'), value: periodName(id === 'dormant' ? 'all' : period, { fyStart: financeOf(ctx.settings).fyStart, lang }) },
    { id: 'state', label: t('ov.state'), value: stateLabel(state) },
    manyCompanies(ctx) ? { id: 'company', label: t('co.filter'), value: picksLong(ctx, ctx.financePicks?.() || []) } : null,
  ].filter(Boolean);

  // `target`: the report the page was opened for (focused once drawn).
  function card(id, table, target = false) {
    // Lead times: its POs (its rows are groups), on a sheet of their own in Excel; the CSV file holds the groups.
    const count = id === 'leadTimes' ? table.count : table.rows.length;
    // A report whose rows are POs (1.91): its export asks first whether to add each PO's lines, as Purchase orders' does.
    const sheet = poSheetOf(id, table);
    const onLines = id === 'budgets' || id === 'forecast';
    // Budgets counts every company: its file isn't named after those picked.
    const picks = ctx.financePicks?.() || [];
    const every = id === 'budgets' && picks.length > 0;
    const save = (format) => busyClick(() => {
      const opts = { name: every ? `${t(`rp.${id}.file`)} - ${t('co.all')}` : t(`rp.${id}.file`), tables: format === 'csv' ? [table] : sheetsOf(table), companies: every ? [] : picks, format };
      if (!sheet?.poFacts?.length) return confirmed({ budgets: onLines }).then((ok) => (ok ? saveTables({ ...opts, settings: ctx.settings }) : null));
      reportExportDialog(ctx, {
        ...opts, title: t(`rp.${id}.title`), sheet, note: id === 'leadTimes' && format === 'csv' ? t('rp.xl.leadTimesCsv') : '',
        filters: filterWords(id), missing: financeMissing(ctx, ledger),
      });
      return null;
    });
    const pct = (share) => numberFormat(localeOf(lang), { style: 'percent', maximumFractionDigits: 0, signDisplay: 'exceptZero' }).format(share).replace('-', '\u2212');
    const meta = [tn(`rp.n.${NOUNS[id] || 'pos'}`, count), count && table.amount != null ? whole.format(table.amount) : null,
      id === 'yoy' && count && table.change != null ? pct(table.change) : null,
      onLines && table.alerts ? tn(id === 'forecast' ? 'rp.n.atRisk' : 'rp.n.alerts', table.alerts) : null].filter(Boolean).join(' · ');
    // Its POs (1.66), searched, sorted and exported there.
    const pos = table.drill?.facts || [];
    const view = h('button', {
      type: 'button', class: 'btn sm ghost', 'data-testid': `rp-${id}-view`, disabled: !pos.length, title: pos.length ? null : t('rp.emptyTip'),
      onclick: () => openPoDrill(ctx, {
        title: t(`rp.${id}.title`), facts: pos, measure: table.drill.measure, columns: table.drill.columns || [],
        note: [periodName(period, { fyStart: financeOf(ctx.settings).fyStart }), t(`rp.scope.${scope}`)].join(' · '), ledger, exportName: t(`rp.${id}.file`), confirm: () => confirmed({ budgets: onLines }),
      }),
    }, icon('eye', { size: 14 }), t('rp.view'));
    // Year over year: none for "All" (no year before), said instead.
    const why = id === 'yoy' && !table.compare ? t('rp.yoy.none') : count ? null : t('rp.emptyTip');
    return h('section', { class: 'card rp-card', 'data-testid': `rp-${id}`, 'data-count': String(count), tabindex: target ? '-1' : null },
      h('div', { class: 'rp-head' }, h('span', { class: 'cap-icon' }, icon(ICONS[id])), h('h3', null, t(`rp.${id}.title`))),
      h('p', { class: 'help' }, t(`rp.${id}.text`, { n: table.months ?? '' })), onLines ? everyCompanyNote(ctx) : null,
      h('div', { class: 'rp-meta', 'data-testid': 'rp-meta' }, id === 'yoy' && !table.compare ? t('rp.yoy.none') : meta),
      h('div', { class: 'rp-actions' },
        h('button', { type: 'button', class: 'btn sm', 'data-testid': `rp-${id}-xlsx`, disabled: !count, title: why, onclick: save('xlsx') },
          icon('fileText', { size: 14 }), t('ex.xlsx')),
        h('button', { type: 'button', class: 'btn sm ghost', 'data-testid': `rp-${id}-csv`, disabled: !count, title: why, onclick: save('csv') },
          icon('file', { size: 14 }), t('ex.csv')), view));
  }

  // The month-end closing pack (1.66, lib/closing.js): one workbook for a month, the one being closed unless chosen (last
  // month until finance's validation day). Of the scope chosen, all states and dates; its sheets' POs open too.
  function closingCard() {
    const today = todayIso();
    const month = closingMonth || closingMonthOf(today, validationDayOf(ctx.settings));
    const build = () => {
      const prefs = financeOf(ctx.settings);
      const facts = insights(ledger, { today, scope, period: 'all', fyStart: prefs.fyStart, company: ctx.financeCompany(), also: financeAlso(ctx, scope) }).facts;
      return closingPack({
        ym: month, facts, rm: receiptMonths, periods, today, dormantMonths: prefs.dormantMonths, madeAt: displayDateTime(Date.now(), lang),
        scopeText: scopeLabel(ctx, scope, t(`rp.scope.${scope}`)), monthText: periodName(`m:${month}`, { lang }),
      });
    };
    const input = h('input', {
      type: 'month', class: 'input', id: 'rp-closing-month', 'data-testid': 'rp-closing-month', value: month, max: today.slice(0, 7), min: '2000-01',
      onchange: (e) => {
        if (!isMonth(e.target.value)) return;
        closingMonth = e.target.value;
        render();
      },
    });
    const file = t('rp.closing.file', { month });
    return h('section', { class: 'card rp-card rp-closing', 'data-testid': 'rp-closing', 'data-month': month },
      h('div', { class: 'rp-head' }, h('span', { class: 'cap-icon' }, icon('calendar')), h('h3', null, t('rp.closing.title'))),
      h('p', { class: 'help' }, t('rp.closing.text')),
      h('div', { class: 'rp-actions rp-closing-row' },
        h('label', { class: 'ana-field', for: 'rp-closing-month' }, h('span', null, t('rp.closing.month'))), input,
        h('button', {
          type: 'button', class: 'btn sm primary', 'data-testid': 'rp-closing-xlsx',
          onclick: busyClick(async () => {
            if (await confirmed()) await saveTables({ name: file, title: file, tables: build().tables.map(({ facts, ...table }) => table), companies: ctx.financePicks?.() || [], format: 'xlsx', settings: ctx.settings });
          }),
        }, icon('download', { size: 14 }), t('rp.closing.save')),
        h('button', {
          type: 'button', class: 'btn sm ghost', 'data-testid': 'rp-closing-view',
          onclick: () => {
            const pack = build();
            const facts = [...new Set(pack.tables.flatMap((tb) => tb.facts || []))];
            openPoDrill(ctx, { title: t('rp.closing.title'), facts, note: periodName(`m:${month}`, { lang }), ledger, exportName: file, measure: drillMeasure('total'), confirm: () => confirmed() });
          },
        }, icon('eye', { size: 14 }), t('rp.view'))),
      h('p', { class: 'help rp-closing-note' }, t('rp.closing.note')));
  }

  // The snapshot for the organization's companion service (1.69, ui/companion.js): every PO of its scope, read from
  // Talentia when it exports (1.76.2).
  function companionCard() {
    if (!snapshotFilesOn(ctx)) return null;
    return companionExportCard(ctx);
  }

  function empty() {
    const connected = service.state.status === 'connected';
    return h('div', { class: 'card empty', 'data-testid': 'rp-empty' }, icon('download', { size: 36 }),
      h('div', null, t(connected ? 'ov.emptyConnected' : 'ov.empty')), fullListStatus(ctx),
      h('div', { class: 'empty-actions' }, h('a', { class: 'btn sm', href: hrefOf('orders') }, icon('list', { size: 14 }), t('nav.orders'))));
  }

  // What the reports count: the POs PO Boost saw, and Talentia's full list (1.65); the status chosen.
  function coverage(data) {
    const since = data.coverage.since ? displayDate(todayIso(new Date(data.coverage.since)), lang) : '';
    return h('p', { class: 'rp-note muted', 'data-testid': 'rp-coverage' }, icon('info', { size: 14 }),
      h('span', null, since ? tn('rp.note', data.coverage.pos, { since }) : t('rp.noteNone'), ' ', fullListNote(ctx, data.coverage.full),
        state === 'all' ? null : ` ${t('ov.cov.state', { state: stateLabel(state) })}`));
  }

  async function load() {
    const my = ++seq;
    const [l, rm, p] = await Promise.all([store.get(store.KEYS.ledger, null), store.get(store.KEYS.receiptMonths, null), store.get(store.KEYS.periods, {})]);
    if (my !== seq || destroyed) return;
    [ledger, receiptMonths, periods, loaded] = [l, rm, p || {}, true];
    render();
  }

  ctx.onLedgerChange = load;
  ctx.onLocalDataChange = load;
  ctx.onOrdersChange = render;
  ctx.onSessionChange = render;
  render();
  load();
  return {
    destroy() {
      destroyed = true;
      ctx.onLedgerChange = null;
      ctx.onLocalDataChange = null;
      ctx.onOrdersChange = null;
      ctx.onSessionChange = null;
    },
  };
}
