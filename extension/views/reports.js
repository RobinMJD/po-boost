// Reports (an optional feature, 1.23): the reports finance asks for, saved as Excel or CSV from what PO Boost keeps (the
// POs Talentia's lists showed, lib/ledger.js; the budget lines), for the scope and period chosen; and the finance pack,
// every report in one workbook. A status filter narrows them to POs in one state (1.65). It only reads: "Refresh" reads
// Talentia's lists again, its full list too (ui/full-list.js: received in full and closed POs counted).
import { h, icon, keepFocus } from '../ui/dom.js';
import { busyClick, toast } from '../ui/components.js';
import { t, tn, getLanguage, errorText } from '../lib/i18n.js';
import * as store from '../lib/store.js';
import { insights, financeOf, periodRange, PERIODS, SCOPES } from '../lib/insights.js';
import { budgetLinesOf } from '../lib/budgets.js';
import { REPORTS, reportTable, summaryTable } from '../lib/reports.js';
import { saveTables } from '../ui/exports.js';
import { displayDate, displayDateTime, todayIso, numberFormat, localeOf } from '../lib/format.js';
import { hrefOf, isOn } from '../lib/features.js';
import { followFullList, fullListNote, fullListStatus, stateSelect, keptState, stateLabel } from '../ui/full-list.js';

const ICONS = Object.freeze({ pos: 'list', open: 'truck', notInvoiced: 'fileText', approval: 'clock', supplierMonths: 'barChart', budgets: 'target' });
const NOUNS = Object.freeze({ supplierMonths: 'suppliers', budgets: 'lines' });

const fyText = (r) => (r.first === r.last ? String(r.first) : `${r.first}/${String(r.last).slice(2)}`);

// What the reports of `scope`, `period` and `state` (the POs of one state, or 'all') hold (`ledger`, `budgets`: as stored).
// Shared with the Finance overview's Export. Budget lines count every PO, whatever the state chosen.
export function reportsData(ctx, { ledger, budgets, scope, period, state = 'all' }) {
  const prefs = financeOf(ctx.settings);
  const today = todayIso();
  const company = ctx.service.company || ctx.settings.company || '';
  const data = insights(ledger, { today, scope, period, fyStart: prefs.fyStart, company, state });
  const lines = isOn(ctx.settings, 'budgets') ? budgetLinesOf(budgets) : [];
  const budgetFacts = lines.length ? insights(ledger, { today, scope: 'all', period: 'all', fyStart: prefs.fyStart, company }).facts : [];
  const options = { facts: data.facts, budgetFacts, months: data.months.map((m) => m.month), lines, fyStart: prefs.fyStart, alertPct: prefs.alertPct, today };
  const ids = REPORTS.filter((id) => id !== 'budgets' || lines.length);
  return { data, tables: Object.fromEntries(ids.map((id) => [id, reportTable(id, options)])), ids };
}

// Every report in one workbook, its summary first.
export function financePack(ctx, { ledger, budgets, scope, period, state = 'all' }) {
  const lang = getLanguage();
  const { data, tables, ids } = reportsData(ctx, { ledger, budgets, scope, period, state });
  const r = data.range;
  const named = t(`ov.period.${period}`, { name: r.first ? fyText(r) : '' });
  const periodText = r.from ? `${named}: ${t('ov.span', { from: displayDate(r.from, lang), to: displayDate(r.to, lang) })}` : named;
  const since = data.coverage.since ? displayDate(todayIso(new Date(data.coverage.since)), lang) : '';
  const c = data.coverage;
  const summary = summaryTable({
    totals: data.totals, periodText, madeAt: displayDateTime(Date.now(), lang),
    scopeText: state === 'all' ? t(`rp.scope.${scope}`) : t('rp.scopeState', { scope: t(`rp.scope.${scope}`), state: stateLabel(state) }),
    coverageText: !since ? '' : c.full ? tn('rp.sum.coverageFull', c.pos, { since, at: displayDateTime(c.full, lang) }) : tn('rp.sum.coverageText', c.pos, { since }),
  });
  const name = t('rp.pack.file', { period: r.first ? fyText(r) : named });
  return { name, title: name, tables: [summary, ...ids.map((id) => tables[id])] };
}

export function renderReports(ctx, root) {
  const lang = getLanguage();
  const service = ctx.service;
  const whole = numberFormat(localeOf(lang), { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const kept = (key, list, fallback) => (list.includes(sessionStorage.getItem(key)) ? sessionStorage.getItem(key) : fallback);
  let scope = kept('reports.scope', SCOPES, financeOf(ctx.settings).scope);
  let period = kept('reports.period', PERIODS, 'fy');
  let state = keptState('reports.state');
  let ledger = null;
  let budgets = null;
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
    const got = loaded ? reportsData(ctx, { ledger, budgets, scope, period, state }) : null;
    page.replaceChildren(head(got), toolbar(got),
      ...(!loaded ? [h('div', { class: 'card empty' }, h('span', { class: 'spinner' }))]
        : !got.data.coverage.pos ? [empty()]
          : [h('div', { class: 'rp-grid' }, ...got.ids.map((id) => card(id, got.tables[id]))), coverage(got.data)]));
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
      type: 'button', class: 'btn primary', 'data-testid': 'rp-pack', title: t('rp.pack.tip'), disabled: !got?.data.facts.length,
      onclick: busyClick(() => saveTables({ ...financePack(ctx, { ledger, budgets, scope, period, state }), format: 'xlsx', settings: ctx.settings })),
    }, icon('download', { size: 16 }), t('rp.pack'));
    return h('div', { class: 'page-head' }, h('div', null, h('h1', null, t('rp.title')), h('p', null, t('rp.subtitle'))),
      h('div', { class: 'head-actions no-print' }, refresh, pack));
  }

  function toolbar(got) {
    const prefs = financeOf(ctx.settings);
    const today = todayIso();
    const scopeBtn = (id) => h('button', {
      type: 'button', class: 'seg-btn', 'aria-pressed': String(scope === id), 'data-testid': `rp-scope-${id}`,
      onclick: () => {
        scope = id;
        sessionStorage.setItem('reports.scope', id);
        render();
      },
    }, t(`ov.scope.${id}`));
    const periodSelect = h('select', {
      class: 'input', id: 'rp-period', 'data-testid': 'rp-period',
      onchange: (e) => {
        period = e.target.value;
        sessionStorage.setItem('reports.period', period);
        render();
      },
    }, ...PERIODS.map((p) => {
      const r = periodRange(p, today, prefs.fyStart);
      return h('option', { value: p }, t(`ov.period.${p}`, { name: r.first ? fyText(r) : '' }));
    }));
    periodSelect.value = period;
    const r = got?.data.range;
    return h('div', { class: 'ov-toolbar', 'data-testid': 'rp-toolbar' },
      h('div', { class: 'seg', role: 'group', 'aria-label': t('ov.scope') }, ...SCOPES.map(scopeBtn)),
      h('label', { class: 'ov-period' }, h('span', { class: 'sr-only' }, t('ov.period')), icon('calendar', { size: 16 }), periodSelect),
      stateSelect({
        testId: 'rp-state', value: state,
        onChange: (next) => {
          state = next;
          sessionStorage.setItem('reports.state', next);
          render();
        },
      }),
      r ? h('span', { class: 'ov-span' }, r.from ? t('ov.span', { from: displayDate(r.from, lang), to: displayDate(r.to, lang) }) : t('ov.spanAll')) : null);
  }

  function card(id, table) {
    const count = table.rows.length;
    const save = (format) => busyClick(() => saveTables({ name: t(`rp.${id}.file`), tables: [table], format, settings: ctx.settings }));
    const meta = [tn(`rp.n.${NOUNS[id] || 'pos'}`, count), count ? whole.format(table.amount) : null,
      id === 'budgets' && table.alerts ? tn('rp.n.alerts', table.alerts) : null].filter(Boolean).join(' · ');
    return h('section', { class: 'card rp-card', 'data-testid': `rp-${id}`, 'data-count': String(count) },
      h('div', { class: 'rp-head' }, h('span', { class: 'cap-icon' }, icon(ICONS[id])), h('h3', null, t(`rp.${id}.title`))),
      h('p', { class: 'help' }, t(`rp.${id}.text`)),
      h('div', { class: 'rp-meta', 'data-testid': 'rp-meta' }, meta),
      h('div', { class: 'rp-actions' },
        h('button', { type: 'button', class: 'btn sm', 'data-testid': `rp-${id}-xlsx`, disabled: !count, title: count ? null : t('rp.emptyTip'), onclick: save('xlsx') },
          icon('fileText', { size: 14 }), t('ex.xlsx')),
        h('button', { type: 'button', class: 'btn sm ghost', 'data-testid': `rp-${id}-csv`, disabled: !count, title: count ? null : t('rp.emptyTip'), onclick: save('csv') },
          icon('file', { size: 14 }), t('ex.csv'))));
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
    const [l, b] = await Promise.all([store.get(store.KEYS.ledger, null), store.get(store.KEYS.budgets, null)]);
    if (my !== seq || destroyed) return;
    [ledger, budgets, loaded] = [l, b, true];
    render();
  }

  ctx.onLedgerChange = load;
  ctx.onOrdersChange = render;
  ctx.onSessionChange = render;
  render();
  load();
  return {
    destroy() {
      destroyed = true;
      ctx.onLedgerChange = null;
      ctx.onOrdersChange = null;
      ctx.onSessionChange = null;
    },
  };
}
