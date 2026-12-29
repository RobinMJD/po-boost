// Department scorecards (1.66, an optional feature): a row per department (#departments) and each department's page
// (#department?code=…), from the POs PO Boost kept (the ledger, lib/ledger.js) and Talentia's lists:
//   ordered      what its approved POs of the period commit (received, to receive);
//   received     against time gone: its open POs with a known period started, received vs what time alone would have
//                received by now (lib/pace.js), on track within 10 points, else behind or ahead;
//   this month   its receipts as Home counts them (due, done, not required, missing): signed in only;
//   approvals    its POs awaiting approval, and how long the oldest has waited since its date;
//   dormant      its dormant commitments (Settings & help > Finance says after how long);
//   budgets      the budget lines naming it or holding its POs, this fiscal year (Budgets).
// Each figure opens its POs (ui/entity-drill.js). A department's page adds its top suppliers, its people (each PO's
// owner, lib/owner.js) and its POs. It only reads, and works signed out from the ledger (this month's receipts apart).
import { financeCompanyFilter } from '../ui/companies.js';
import { pickList } from '../ui/list-field.js';
import { h, icon, keepFocus, saidWith } from '../ui/dom.js';
import { busyClick, toast } from '../ui/components.js';
import { t, tn, errorText } from '../lib/i18n.js';
import * as store from '../lib/store.js';
import { financeOf, periodRange, PERIODS } from '../lib/insights.js';
import { fullListAt } from '../lib/ledger.js';
import { entityFacts, departmentScorecards, departmentDetail, scorecardTable, posTable, RECEIPT_STATES } from '../lib/entities.js';
import { matchSentRecords } from '../lib/lifecycle.js';
import { orderKey } from '../lib/po-key.js';
import { ownerOf, ownersOf } from '../lib/owner.js';
import { nameOfLogin } from '../ui/people.js';
import { fyName } from '../lib/reports.js';
import { todayIso } from '../lib/format.js';
import { hrefOf, isOn } from '../lib/features.js';
import { lineWords, everyCompanyNote } from '../ui/budget-line.js';
import { lifeOf } from '../ui/lifecycle.js';
import { createSorter } from '../ui/sort.js';
import { exportButton } from '../ui/exports.js';
import { followFullList, fullListNote, fullListStatus } from '../ui/full-list.js';
import { entityLink } from '../ui/entity-link.js';
import { openPoDrill } from '../ui/po-drill.js';
import { amounts, keptScope, scopeSwitch, figure, poTable } from '../ui/entity-parts.js';

// The budget lines said under a department, at most.
const BUDGETS_SHOWN = 3;
const PACE_TONES = Object.freeze({ onTrack: 'ok', behind: 'warn', ahead: 'bad', none: 'muted' });
const RECEIPT_TONES = Object.freeze({ due: 'warn', received: 'ok', notRequired: 'muted', missing: 'bad' });

// What both pages read and count. `redraw()` once something changed.
function departmentData(ctx, redraw) {
  const service = ctx.service;
  const kept = (key, list, fallback) => (list.includes(sessionStorage.getItem(key)) ? sessionStorage.getItem(key) : fallback);
  const state = {
    scope: keptScope(ctx, 'entity.scope'), period: kept('departments.period', PERIODS, 'fy'),
    stored: null, periods: {}, history: [], loaded: false,
  };
  let seq = 0;
  const company = () => ctx.financeCompany();
  const connected = () => service.state.status === 'connected';

  // This month's receipt of each PO Talentia lists (signed in), as Home reads it; null when not known.
  function months() {
    if (!connected()) return null;
    const orders = service.orders || [];
    const { byOrder } = matchSentRecords(state.history, orders);
    return new Map(orders.map((o) => [orderKey(o), lifeOf(ctx, { order: o, sent: byOrder.get(o) || null }).month]).filter(([, m]) => m));
  }
  function options() {
    const prefs = financeOf(ctx.settings);
    return {
      period: state.period, today: todayIso(), fyStart: prefs.fyStart, periods: state.periods, months: months(), dormantMonths: prefs.dormantMonths,
      budgets: ctx.budgets.active && state.stored ? ctx.budgets.view(state.stored).lines : [],
    };
  }
  const facts = () => entityFacts(state.stored, { company: company(), scope: state.scope });

  async function load() {
    const my = ++seq;
    const [ledger, periods, history] = await Promise.all([store.get(store.KEYS.ledger, null), store.get(store.KEYS.periods, {}),
      store.get(store.KEYS.history, [])]);
    if (my !== seq) return;
    Object.assign(state, { stored: ledger, periods: periods || {}, history: Array.isArray(history) ? history : [], loaded: true });
    redraw();
  }
  return { state, company, connected, months, options, facts, load };
}

// The shared parts of both pages' heads and toolbars.
function pageTools(ctx, data, { prefix, render, fullList }) {
  const service = ctx.service;
  const refresh = () => {
    const on = data.connected();
    return h('button', {
      type: 'button', class: 'btn', 'data-testid': `${prefix}-refresh`, disabled: !on, title: on ? t('ov.refreshTip') : t('ov.refreshSignedOut'),
      onclick: busyClick(async () => {
        try {
          await Promise.all([service.refreshOrders(), fullList({ force: true })]);
          toast(t('ov.refreshed'));
        } catch (err) {
          toast(errorText(err), 'bad', 6000);
        }
      }),
    }, icon('refresh', { size: 16 }), t('or.refresh'));
  };
  const print = () => h('button', { type: 'button', class: 'btn', 'data-testid': `${prefix}-print`, title: t('ov.printTip'), onclick: () => window.print() },
    icon('printer', { size: 16 }), t('ov.print'));
  function toolbar(range) {
    const fyStart = financeOf(ctx.settings).fyStart;
    const period = pickList({
      id: `${prefix}-period`, testId: `${prefix}-period`, label: t('ov.period'), sized: true, value: data.state.period,
      options: PERIODS.map((p) => {
        const r = periodRange(p, todayIso(), fyStart);
        return { value: p, label: t(`ov.period.${p}`, { name: r.first ? fyName(r.first, fyStart) : '' }) };
      }),
      onChange: (v) => {
        data.state.period = v;
        sessionStorage.setItem('departments.period', data.state.period);
        render();
      },
    });
    return h('div', { class: 'ov-toolbar no-print', 'data-testid': `${prefix}-toolbar` },
      // Whose first, then the company (1.74.1: as every list's filters).
      scopeSwitch({
        scope: data.state.scope, testId: `${prefix}-scope`,
        onChange: (id) => {
          data.state.scope = id;
          sessionStorage.setItem('entity.scope', id);
          render();
        },
      }),
      financeCompanyFilter(ctx, { testId: `${prefix}-company`, onChange: () => render() }),
      h('div', { class: 'ov-period' }, icon('calendar', { size: 16 }), period.el),
      h('span', { class: 'ov-span', 'data-testid': `${prefix}-span` }, range.from ? t('ent.dep.span', { from: amounts(ctx).date(range.from), to: amounts(ctx).date(range.to) }) : t('ov.spanAll')));
  }
  return { refresh, print, toolbar };
}

// The words and drill-downs of a scorecard's figures, for a table cell or a key figure.
function figuresOf(ctx, data, a) {
  const name = (r) => r.key || t('ov.unknown');
  // A figure's POs (ui/po-drill.js), `more`: its note, columns and where the same POs are worked on.
  const drill = (r, what, facts, measure, more = {}) => () => openPoDrill(ctx, {
    title: t('ent.drill.title', { what, name: name(r) }), facts, measure, ledger: data.state.stored, testId: 'ent-drill', rowTestId: 'ent-drill-po', ...more,
  });
  const paceText = (r) => (r.pace.status === 'none' ? t('ent.pace.none') : t(`ent.pace.${r.pace.status}`));
  const paceSub = (r) => (r.pace.status === 'none' ? t('ent.pace.noneSub') : t('ent.pace.sub', { received: a.pct(r.pace.receivedShare), time: a.pct(r.pace.timeShare) }));
  const paceNote = (i) => `${t(`pace.status.${i.pace.status}`)} · ${t('ent.pace.po', { received: a.pct(i.pace.receivedShare), time: a.pct(i.pace.time.share) })}`;
  const column = (id, label, type, byFact) => ({ id, label, type, value: (f) => byFact.get(f) ?? '' });
  return {
    name,
    paceText,
    paceSub,
    ordered: (r) => drill(r, t('ov.k.ordered'), r.period.filter((f) => f.ordered > 0), 'ordered'),
    pace: (r) => drill(r, t('ent.col.pace'), r.pace.items.map((i) => i.fact), 'toReceive', {
      note: paceSub(r), columns: [column('pace', t('ent.col.pace'), 'text', new Map(r.pace.items.map((i) => [i.fact, paceNote(i)])))],
    }),
    receipts: (r, s) => drill(r, t(`ent.rc.${s}Title`), r.receipts.pos[s], 'toReceive', {
      link: { href: hrefOf('orders', { stage: 'active', filter: s === 'missing' ? 'due' : s }), label: t('nav.orders') },
    }),
    approvals: (r) => drill(r, t('ent.col.approvals'), r.approvals.items.map((w) => w.fact), 'amount', {
      columns: [column('waiting', t('rp.col.waiting'), 'int', new Map(r.approvals.items.map((w) => [w.fact, w.days])))],
      link: { href: hrefOf('orders', { stage: 'approval', filter: 'waiting' }), label: t('nav.orders') },
    }),
    dormant: (r) => drill(r, t('ov.dm.title'), r.dormant.items.map((d) => d.fact), 'toReceive', {
      note: t('ov.dm.help', { n: r.dormant.months }), columns: [column('idle', t('rp.col.monthsIdle'), 'int', new Map(r.dormant.items.map((d) => [d.fact, d.months])))],
    }),
  };
}

// A department's received-against-time meter: what is received, and a mark where time alone would be.
function paceMeter(r, a) {
  if (r.pace.status === 'none') return null;
  const bar = h('span', { class: `ent-meter ${PACE_TONES[r.pace.status]}`, 'aria-hidden': 'true' });
  const fill = h('span', { class: 'ent-meter-fill' });
  fill.style.width = `${Math.min(100, Math.round((r.pace.receivedShare || 0) * 100))}%`;
  const mark = h('span', { class: 'ent-meter-mark' });
  mark.style.left = `${Math.min(100, Math.round((r.pace.timeShare || 0) * 100))}%`;
  bar.append(fill, mark);
  return bar;
}

// ---------------------------------------------------------------- all departments

export function renderDepartments(ctx, root) {
  const a = amounts(ctx);
  let destroyed = false;
  const page = h('div', { class: 'entity-page departments-page', 'data-testid': 'departments-page' });
  root.append(page);
  const render = () => keepFocus(page, draw);
  const data = departmentData(ctx, () => { if (!destroyed) render(); });
  const fullList = followFullList(ctx, () => { if (!destroyed) render(); });
  const tools = pageTools(ctx, data, { prefix: 'dep', render, fullList });
  const fig = figuresOf(ctx, data, a);
  const cards = () => departmentScorecards(data.facts(), data.options());

  function draw() {
    if (destroyed) return;
    fullList();
    const result = data.state.loaded ? cards() : null;
    const range = result?.range || periodRange(data.state.period, todayIso(), financeOf(ctx.settings).fyStart);
    page.replaceChildren(head(), tools.toolbar(range), ...(!result ? [h('div', { class: 'card empty' }, h('span', { class: 'spinner' }))] : body(result)));
  }

  function head() {
    return h('div', { class: 'page-head' }, h('div', null, h('h1', null, t('ent.dep.title')), h('p', null, t('ent.dep.subtitle'))),
      h('div', { class: 'head-actions no-print' }, tools.refresh(),
        isOn(ctx.settings, 'reports') ? exportButton(ctx, { testId: 'dep-export', build: exportTables, companies: ctx.financePicks }) : null, tools.print()));
  }

  // The table as shown: sorted as chosen.
  function exportTables() {
    const { rows } = cards();
    return { name: t('ent.x.departmentsFile'), tables: [scorecardTable(sorterOf(null).apply(rows), { paceText: fig.paceText })] };
  }

  function body({ rows }) {
    if (!data.state.stored || !Object.keys(data.state.stored.pos || {}).length) {
      return [h('div', { class: 'card empty', 'data-testid': 'dep-empty' }, icon('grid', { size: 36 }),
        h('div', null, t(data.connected() ? 'ov.emptyConnected' : 'ent.dep.empty')), fullListStatus(ctx),
        h('div', { class: 'empty-actions' }, h('a', { class: 'btn sm', href: hrefOf('orders') }, icon('list', { size: 14 }), t('nav.orders'))))];
    }
    if (!rows.length) return [h('div', { class: 'card empty', 'data-testid': 'dep-none' }, icon('search', { size: 32 }), h('div', null, t(`ov.none.${data.state.scope}`)))];
    return [h('section', { class: 'card ana-card' }, h('p', { class: 'help', 'data-testid': 'dep-summary' }, tn('ent.dep.count', rows.length)),
      rows.some((r) => r.budgets.length) ? everyCompanyNote(ctx) : null, table(rows)),
      h('p', { class: 'rp-note muted', 'data-testid': 'dep-notes' }, icon('info', { size: 14 }),
        h('span', null, data.connected() ? t('ent.dep.monthNote') : t('ent.dep.monthSignedOut'), ' ', fullListNote(ctx, fullListAt(data.state.stored, data.company()))))];
  }

  const sorterOf = (redraw) => createSorter('departments', {
    department: { type: 'text', value: (r) => fig.name(r) },
    count: { type: 'number', value: (r) => r.count },
    ordered: { type: 'number', value: (r) => r.totals.ordered },
    pace: { type: 'number', first: 'asc', value: (r) => (r.pace.status === 'none' ? null : r.pace.receivedShare - r.pace.timeShare) },
    receipts: { type: 'number', value: (r) => (r.receipts.known ? r.receipts.due : null) },
    approvals: { type: 'number', value: (r) => r.approvals.count || null },
    dormant: { type: 'number', value: (r) => r.dormant.amount || null },
    budgets: { type: 'number', value: (r) => (r.budgets.length ? Math.max(...r.budgets.map((u) => u.share)) : null) },
  }, redraw);

  function table(rows) {
    const sorter = sorterOf(render);
    const btn = (testId, label, onclick, content, tone = '') => h('button', { type: 'button', class: `ent-fig ${tone}`.trim(), 'data-testid': testId, 'aria-label': saidWith(content, label), title: label, onclick }, content);
    const none = () => h('span', { class: 'muted' }, '—');
    const tr = (r) => h('tr', { 'data-testid': 'dep-row', 'data-key': r.key, 'data-pace': r.pace.status },
      h('th', { scope: 'row', class: 'ent-name' }, r.key ? entityLink(ctx, { kind: 'department', code: r.key, label: r.key, company: data.company() }) : t('ov.unknown')),
      h('td', { class: 'num' }, String(r.count)),
      h('td', { class: 'num', 'data-testid': 'dep-ordered', 'data-value': String(r.totals.ordered) }, r.totals.ordered
        ? btn('dep-open-ordered', t('ent.openOf', { what: t('ov.k.ordered'), name: fig.name(r) }), fig.ordered(r), a.big(r.totals.ordered)) : none(),
      r.totals.toReceive ? h('span', { class: 'sub' }, t('ent.dep.toReceive', { amount: a.big(r.totals.toReceive) })) : null),
      h('td', { class: 'ent-pace', 'data-testid': 'dep-pace' }, r.pace.status === 'none' ? h('span', { class: 'muted', title: t('ent.pace.noneSub') }, t('ent.pace.none'))
        : btn('dep-open-pace', t('ent.openOf', { what: t('ent.col.pace'), name: fig.name(r) }), fig.pace(r),
          [h('span', { class: `ent-pace-label ${PACE_TONES[r.pace.status]}` }, fig.paceText(r)), paceMeter(r, a), h('span', { class: 'sub' }, fig.paceSub(r))])),
      h('td', { class: 'ent-receipts', 'data-testid': 'dep-receipts' }, !r.receipts.known ? h('span', { class: 'muted', title: t('ent.dep.monthSignedOut') }, '—')
        : RECEIPT_STATES.some((s) => r.receipts[s]) ? h('span', { class: 'ent-chips' }, ...RECEIPT_STATES.filter((s) => r.receipts[s]).map((s) => btn(`dep-open-${s}`,
          t('ent.openOf', { what: t(`ent.rc.${s}Title`), name: fig.name(r) }), fig.receipts(r, s), tn(`ent.rc.${s}`, r.receipts[s]), `chip ${RECEIPT_TONES[s]}`))) : none()),
      h('td', { class: 'num', 'data-testid': 'dep-approvals', 'data-count': String(r.approvals.count) }, r.approvals.count
        ? btn('dep-open-approvals', t('ent.openOf', { what: t('ent.col.approvals'), name: fig.name(r) }), fig.approvals(r), String(r.approvals.count)) : none(),
      r.approvals.oldest != null ? h('span', { class: 'sub' }, tn('ent.oldest', r.approvals.oldest)) : null),
      h('td', { class: 'num', 'data-testid': 'dep-dormant', 'data-count': String(r.dormant.count) }, r.dormant.count
        ? btn('dep-open-dormant', t('ent.openOf', { what: t('ov.dm.title'), name: fig.name(r) }), fig.dormant(r), tn('ov.k.pos', r.dormant.count)) : none(),
      r.dormant.count ? h('span', { class: 'sub' }, a.big(r.dormant.amount)) : null),
      h('td', { 'data-testid': 'dep-budgets' }, r.budgets.length ? h('span', { class: 'ent-budgets' }, ...r.budgets.slice(0, BUDGETS_SHOWN).map((u) => h('a', {
        class: `ent-budget ${u.level}`, href: hrefOf('budgets'), title: t('ent.budgetTip', { name: lineWords(u.line), used: a.full(u.received), amount: a.full(u.base) }),
      }, `${u.line.name || u.line.id} ${a.pct(u.share)}`)), r.budgets.length > BUDGETS_SHOWN ? h('span', { class: 'sub' }, `+${r.budgets.length - BUDGETS_SHOWN}`) : null) : none()));
    return h('div', { class: 'table-scroll' }, h('table', { class: 'table compact ent-table dep-table', 'data-testid': 'dep-table' },
      h('caption', { class: 'sr-only' }, t('ent.dep.title')),
      h('thead', null, h('tr', null, sorter.th('department', t('ana.g.department')), sorter.th('count', t('rp.col.pos'), { class: 'num' }),
        sorter.th('ordered', t('ov.k.ordered'), { class: 'num' }), sorter.th('pace', t('ent.col.pace')), sorter.th('receipts', t('ent.col.receipts')),
        sorter.th('approvals', t('ent.col.approvals'), { class: 'num' }), sorter.th('dormant', t('ov.dm.title'), { class: 'num' }), sorter.th('budgets', t('nav.budgets')))),
      h('tbody', null, ...sorter.apply(rows).map(tr))));
  }

  ctx.onLedgerChange = data.load;
  ctx.onLocalDataChange = data.load;
  ctx.onOrdersChange = render;
  ctx.onSessionChange = render;
  render();
  data.load();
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

// ---------------------------------------------------------------- one department

export function renderDepartment(ctx, root) {
  const a = amounts(ctx);
  const code = (ctx.routeParams?.get('code') || '').trim();
  let destroyed = false;
  const page = h('div', { class: 'entity-page department-page', 'data-testid': 'department-page', 'data-code': code });
  root.append(page);
  const render = () => keepFocus(page, draw);
  const data = departmentData(ctx, () => { if (!destroyed) render(); });
  const fullList = followFullList(ctx, () => { if (!destroyed) render(); });
  const tools = pageTools(ctx, data, { prefix: 'dpt', render, fullList });
  const fig = figuresOf(ctx, data, a);
  const owners = () => ownersOf(ctx);
  const ownerName = (f) => {
    const o = ownerOf({ company: f.company, number: f.number, requester: f.requester }, owners());
    // Their name when known (1.66, ui/people.js).
    return o.name || nameOfLogin(o.login);
  };
  const detail = () => departmentDetail(data.facts(), code, { ...data.options(), ownerOf: ownerName });

  function draw() {
    if (destroyed) return;
    fullList();
    const d = data.state.loaded ? detail() : null;
    const range = d?.range || periodRange(data.state.period, todayIso(), financeOf(ctx.settings).fyStart);
    page.replaceChildren(head(d), tools.toolbar(range), ...(!data.state.loaded ? [h('div', { class: 'card empty' }, h('span', { class: 'spinner' }))] : body(d)));
  }

  function head(d) {
    return h('div', { class: 'page-head' },
      h('div', null, h('p', { class: 'ent-kind' }, h('a', { href: hrefOf('departments'), 'data-testid': 'dpt-back', class: 'no-print' }, icon('arrowLeft', { size: 14 }), t('ent.dep.all')),
        h('span', { class: 'ent-print-only' }, t('ent.department'))),
      h('h1', { 'data-testid': 'dpt-name' }, code || t('ov.unknown')), h('p', null, t('ent.dep.detailSub', { company: data.company() || '—' }))),
      h('div', { class: 'head-actions no-print' }, tools.refresh(),
        isOn(ctx.settings, 'reports') && d ? exportButton(ctx, { testId: 'dpt-export', csv: false, build: exportTables, companies: ctx.financePicks }) : null, tools.print()));
  }

  function exportTables() {
    const d = detail();
    if (!d) return null;
    const pos = [...new Set([...d.period, ...d.facts.filter((f) => f.state !== 'completed')])];
    return { name: t('ent.x.departmentFile', { name: code }), title: code, tables: [scorecardTable([d], { paceText: fig.paceText }), posTable(pos)] };
  }

  function body(d) {
    if (!d) {
      return [h('div', { class: 'card empty', 'data-testid': 'dpt-none' }, icon('grid', { size: 36 }), h('div', null, t(`ent.dpt.none.${data.state.scope}`)),
        h('div', { class: 'empty-actions' }, h('a', { class: 'btn sm', href: hrefOf('departments') }, icon('grid', { size: 14 }), t('ent.dep.all'))))];
    }
    const pos = [...new Set([...d.period, ...d.facts.filter((f) => f.state !== 'completed')])];
    return [kpis(d), ...[d.budgets.length ? everyCompanyNote(ctx) : null].filter(Boolean), h('div', { class: 'ov-grid ov-grid-2' }, suppliers(d), people(d)),
      h('section', { class: 'card ov-card', 'data-testid': 'dpt-pos', 'data-count': String(pos.length) },
        h('div', { class: 'ov-card-head' }, h('h3', null, icon('list'), tn('ent.dpt.pos', pos.length))),
        h('p', { class: 'help' }, t('ent.dpt.posHelp')),
        poTable(ctx, { facts: pos, ledger: data.state.stored, listId: 'department.pos', testId: 'dpt-pos-table', redraw: render, caption: tn('ent.dpt.pos', pos.length),
          columns: ['number', 'description', 'supplier', 'date', 'state', 'amount', 'received', 'toReceive'] })),
      h('p', { class: 'rp-note muted', 'data-testid': 'dpt-notes' }, icon('info', { size: 14 }),
        h('span', null, data.connected() ? t('ent.dep.monthNote') : t('ent.dep.monthSignedOut'), ' ', fullListNote(ctx, fullListAt(data.state.stored, data.company()))))];
  }

  function kpis(d) {
    const open = t('ent.openPos');
    const rc = d.receipts;
    const rcSub = !rc.known ? t('ent.dep.monthSignedOut') : RECEIPT_STATES.filter((s) => s !== 'due').map((s) => tn(`ent.rc.${s}`, rc[s])).join(' · ');
    return h('div', { class: 'tiles kpis ent-kpis', 'data-testid': 'dpt-kpis' },
      figure({ id: 'ordered', iconName: 'wallet', value: a.big(d.totals.ordered), label: t('ov.k.ordered'), tone: 'info', testId: 'dpt-kpi-ordered', openLabel: open,
        sub: t('ent.dpt.orderedSub', { received: a.big(d.totals.received), toReceive: a.big(d.totals.toReceive) }), data: { value: String(d.totals.ordered) },
        onOpen: d.totals.ordered ? fig.ordered(d) : null }),
      figure({ id: 'pace', iconName: 'activity', value: d.pace.status === 'none' ? '—' : a.pct(d.pace.receivedShare), label: `${t('ent.col.pace')} · ${fig.paceText(d)}`,
        sub: fig.paceSub(d), tone: PACE_TONES[d.pace.status], testId: 'dpt-kpi-pace', openLabel: open, data: { status: d.pace.status },
        onOpen: d.pace.count ? fig.pace(d) : null }),
      figure({ id: 'receipts', iconName: 'truck', value: rc.known ? String(rc.due) : '—', label: t('ent.dpt.due'), sub: rcSub, tone: rc.missing ? 'bad' : rc.due ? 'warn' : '',
        testId: 'dpt-kpi-receipts', openLabel: open, data: { value: rc.known ? String(rc.due) : '' }, onOpen: rc.known && rc.due ? fig.receipts(d, 'due') : null }),
      figure({ id: 'approvals', iconName: 'clock', value: String(d.approvals.count), label: t('ent.col.approvals'), tone: d.approvals.count ? 'warn' : '',
        sub: d.approvals.oldest != null ? tn('ent.oldest', d.approvals.oldest) : '—', testId: 'dpt-kpi-approvals', openLabel: open, data: { value: String(d.approvals.count) },
        onOpen: d.approvals.count ? fig.approvals(d) : null }),
      figure({ id: 'dormant', iconName: 'alert', value: String(d.dormant.count), label: t('ov.dm.title'), tone: d.dormant.count ? 'warn' : '',
        sub: d.dormant.count ? t('ent.dpt.dormantSub', { amount: a.big(d.dormant.amount) }) : t('ent.dpt.dormantNone', { n: d.dormant.months }),
        testId: 'dpt-kpi-dormant', openLabel: open, data: { value: String(d.dormant.count) }, onOpen: d.dormant.count ? fig.dormant(d) : null }),
      d.budgets.length ? figure({ id: 'budgets', iconName: 'target', value: a.pct(Math.max(...d.budgets.map((u) => u.share))), label: t('nav.budgets'),
        sub: `${d.budgets.slice(0, BUDGETS_SHOWN).map((u) => `${u.line.name || u.line.id} ${a.pct(u.share)}`).join(' · ')}${d.budgets.length > BUDGETS_SHOWN ? ` · +${d.budgets.length - BUDGETS_SHOWN}` : ''}`, tone: d.budgets.some((u) => u.level === 'over') ? 'bad' : d.budgets.some((u) => u.level === 'alert') ? 'warn' : 'ok',
        testId: 'dpt-kpi-budgets' }) : null);
  }

  function ranked(testId, title, iconName, rows, label) {
    const max = Math.max(0, ...rows.map((g) => g.total));
    return h('section', { class: 'card ov-card', 'data-testid': testId },
      h('div', { class: 'ov-card-head' }, h('h3', null, icon(iconName), title)),
      rows.length ? h('ul', { class: 'hbars', 'aria-label': title }, ...rows.slice(0, 8).map((g) => {
        const track = h('span', { class: 'hb-track', 'aria-hidden': 'true' });
        if (max > 0 && g.total > 0) {
          const seg = h('span', { class: 'hb-seg part-received' });
          seg.style.width = `${(g.total / max) * 100}%`;
          track.append(seg);
        }
        return h('li', { class: 'hb-row', 'data-testid': `${testId}-row`, 'data-key': g.key },
          h('span', { class: 'hb-label' }, label(g)), h('span', { class: 'hb-value' }, `${a.big(g.total)} · ${tn('ov.k.pos', g.count)}`), track);
      })) : h('p', { class: 'help' }, t('ent.dpt.nonePeriod')),
      rows.length > 8 ? h('div', { class: 'help' }, tn('ov.more', rows.length - 8)) : null);
  }
  const suppliers = (d) => ranked('dpt-suppliers', t('ent.dpt.suppliers'), 'truck', d.suppliers,
    (g) => (g.key ? entityLink(ctx, { kind: 'supplier', code: g.key, label: g.label, company: data.company() }) : t('ov.unknown')));
  const people = (d) => ranked('dpt-people', t('ent.dpt.people'), 'users', d.people, (g) => g.label || t('ov.unknown'));

  ctx.onLedgerChange = data.load;
  ctx.onLocalDataChange = data.load;
  ctx.onOrdersChange = render;
  ctx.onSessionChange = render;
  render();
  data.load();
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
