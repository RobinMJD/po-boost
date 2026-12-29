// The Budgets page (1.93, an optional feature of Finance): the user's budget lines (an ID, an optional name and cost center,
// a budget and a forecast per fiscal year), and what the POs linked to them do to each: ordered, received, and what is left
// (the latest forecast, else the budget, less what is RECEIVED). A PO is on a line because it was linked by hand, because
// its lines' external reference in Talentia holds the line's ID, or because the line's rule counts it (lib/budget-book.js).
//   - Budget lines: every line of the fiscal year chosen, its POs under it. Lines are entered one by one, or imported with
//     the PO links from CSV or Excel files (ui/budget-imports.js), each checked before anything is saved.
//   - To link: the year's POs on no line, linked one by one or several at once (ui/budget-link.js).
//   - Hierarchy (1.89): the budget lines a companion service knows (ui/service-hierarchy.js), in its own tab when it offers it.
// POs come from the ledger (lib/ledger.js), their lines from Talentia, read when asked for here (about 4 s each) or when a
// PO is opened. Everything stays in this browser; nothing is written to Talentia.
import { h, icon, keepFocus, tabFor } from '../ui/dom.js';
import { pickList } from '../ui/list-field.js';
import { toast } from '../ui/components.js';
import { rowMenu, followRowMenu } from '../ui/row-menu.js';
import { createSorter } from '../ui/sort.js';
import { followFullList, fullListNote } from '../ui/full-list.js';
import { missingReasons, confirmMissing } from '../ui/export-scope.js';
import { saveTables } from '../ui/exports.js';
import { poButton } from '../ui/entity-drill.js';
import { articleGuideForAny, guideLabels } from '../lib/article-guide.js';
import { guideButton, openArticleGuide } from '../ui/article-guide.js';
import { hierarchyServices, hierarchyPanel } from '../ui/service-hierarchy.js';
import { budgetFormats, budgetYears, deleteBudgetLines, editBudgetLine, ruleWords } from '../ui/budget-line.js';
import { openBudgetLink } from '../ui/budget-link.js';
import { importBudgetLines, importBudgetLinks } from '../ui/budget-imports.js';
import { t, tn, getLanguage, errorText } from '../lib/i18n.js';
import * as store from '../lib/store.js';
import { fullListOfAll, ledgerOf } from '../lib/ledger.js';
import { scopeCompanies } from '../lib/companies.js';
import { financeOf } from '../lib/insights.js';
import { budgetReport } from '../lib/reports.js';
import { linesTable, linksTable } from '../lib/budget-import.js';
import { idKey, countsForBudget } from '../lib/budget-book.js';
import { fold } from '../lib/org-config.js';
import { orderKey, poKey } from '../lib/po-key.js';
import { displayDate, displayNumber, todayIso } from '../lib/format.js';
import { budgetInvoices, companiesByPo, totalsByCurrency } from '../lib/vdoc/payments.js';
import { amountText, createPayments, paymentsReady, paymentsStatus } from '../ui/payments.js';

const TABS = Object.freeze(['lines', 'toLink', 'hierarchy']);
const CHECKS = Object.freeze(['over', 'alert', 'ordered']);
// Rows drawn at once, and more on demand: a file may hold thousands of lines, a year as many POs.
const STEP = 100;

export function renderBudgets(ctx, root) {
  const { budgets } = ctx;
  let ledger = null;
  let loaded = false;
  let fy = budgets.year();
  // The tab the user is on, and the one shown: another when it has nothing (no line yet, a service gone).
  let wanted = 'lines';
  let tab = 'lines';
  let check = null;
  let query = '';
  const open = new Set();
  const shown = { lines: STEP, toLink: STEP };
  const link = { scope: 'all', centres: false, query: '', picked: new Set() };
  let hyServices = [];
  let hy = null;
  let seq = 0;
  let destroyed = false;
  const page = h('div', { class: 'budgets bl-page', 'data-testid': 'budgets' });
  root.append(page);

  const formats = () => budgetFormats(ctx);
  const facts = () => budgets.facts(ledger);
  const viewOf = (year) => budgets.view(ledger, { fy: year });
  const render = () => {
    if (destroyed) return;
    keepFocus(page, draw);
    followRowMenu(page);
  };
  const fullList = followFullList(ctx, render);
  const lineSorter = createSorter('budget-lines', {
    line: { type: 'text', value: (u) => u.line.id }, costCenter: { type: 'text', value: (u) => u.line.costCenter },
    budget: { type: 'number', value: (u) => u.budget }, forecast: { type: 'number', value: (u) => u.forecast },
    ordered: { type: 'number', value: (u) => u.ordered }, received: { type: 'number', value: (u) => u.received }, left: { type: 'number', value: (u) => u.left, first: 'asc' },
    invoiced: { type: 'number', value: (u) => (invoiced && !invoiced.notRead ? invoiced.lines.get(u.line)?.invoiced ?? null : null) },
  }, render);
  // VDoc's invoices (1.98), beside the figures and never in place of them: read once lines are there.
  const payments = paymentsReady(ctx) ? createPayments(ctx, () => render()) : null;
  let paymentsAsked = false;
  let invoiced = null;
  const linkSorter = createSorter('budget-to-link', {
    po: { type: 'text', value: (x) => x.fact.number }, supplier: { type: 'text', value: (x) => x.fact.supplier }, costCenter: { type: 'text', value: (x) => x.fact.costCenter },
    date: { type: 'date', value: (x) => x.fact.date }, amount: { type: 'number', value: (x) => x.entry.ordered + x.entry.approval },
  }, render);

  const listed = () => new Map([...(ctx.service.orders || []), ...(ctx.service.closedOrders?.orders || [])].map((o) => [orderKey(o), o]));
  const importLines = () => importBudgetLines(ctx, { onDone: (done) => { if (done?.fy) fy = Number(done.fy); wanted = 'lines'; render(); } });
  const importLinks = () => importBudgetLinks(ctx, { ledger, onDone: render });
  const newLine = (id = '') => editBudgetLine(ctx, null, { id, facts, onSaved: render });
  const itemOf = (f) => ({ key: f.key, number: f.number, company: f.company, description: f.description, fact: f });
  const linkPos = (list) => openBudgetLink(ctx, list.map(itemOf), { facts, onDone: () => { link.picked.clear(); render(); } });

  // ---------------------------------------------------------------- the page

  function draw() {
    const has = budgets.book.lines.length > 0;
    if (loaded && has) fullList({ ledger });
    if (!loaded) {
      page.replaceChildren(head(null), h('div', { class: 'loading', role: 'status' }, h('span', { class: 'spinner' }), t('bb.loading')));
      return;
    }
    const v = has ? viewOf(fy) : null;
    const tabs = tabsShown(v);
    tab = tabs.includes(wanted) ? wanted : tabs[0] || 'lines';
    if (has && payments && !paymentsAsked) {
      paymentsAsked = true;
      payments.load();
    }
    invoiced = has && payments?.state.rows
      ? budgetInvoices({
        rows: payments.state.rows, facts: facts().filter(countsForBudget), allocate: budgets.factAllocation, fy, fyStart: financeOf(ctx.settings).fyStart, today: todayIso(),
        companies: companiesByPo(Object.keys(ledgerOf(ledger))),
      })
      : null;
    page.replaceChildren(...[
      head(v), notice(), progress(), has ? unread(v) : startCard(),
      has ? kpis(v) : null, has ? invoicedNote() : null, has ? chips(v) : null,
      tabs.length > 1 ? tabBar(tabs, v) : null,
      has || tab === 'hierarchy' ? h('div', { id: 'bl-panel', class: 'bl-panel', ...(tabs.length > 1 ? { role: 'tabpanel', 'aria-labelledby': `bl-tab-${tab}` } : {}) }, panel(v)) : null,
    ].filter(Boolean));
  }
  // The tabs keep their order; those with nothing to show are not there.
  const tabsShown = (v) => TABS.filter((id) => (id === 'hierarchy' ? hyServices.length > 0 : !!v));
  const panel = (v) => (tab === 'hierarchy' ? hierarchyEl() : tab === 'toLink' ? linkCard(v) : linesCard(v));

  function head(v) {
    const { fyName } = formats();
    const guide = articleGuideForAny(ctx.config?.org, [ctx.service?.company, ...scopeCompanies(ctx.scope?.() || '')].filter(Boolean));
    const years = v ? budgetYears(ctx, [fy]) : [];
    return h('div', { class: 'page-head bl-head' },
      h('div', { class: 'grow' },
        h('div', { class: 'bl-titleline' }, h('h1', { class: 'bl-title' }, t('nav.budgets')),
          v ? pickList({
            id: 'bb-fy', testId: 'bb-year', cls: 'bl-year', label: t('bb.fy'), sized: true, value: fy, options: years.map((y) => ({ value: String(y), label: t('bb.fyOf', { fy: fyName(y) }) })),
            onChange: (v) => { fy = Number(v); shown.lines = STEP; shown.toLink = STEP; link.picked.clear(); render(); },
          }).el : null),
        h('p', null, t('bb.lead'))),
      h('div', { class: 'head-actions no-print' },
        guide ? guideButton(() => openArticleGuide(guide, { labels: guideLabels(ctx.config?.org) }), { testId: 'bl-guide', cls: 'btn' }) : null,
        v ? menuButton('bb-import', 'upload', t('bb.import'), () => [
          { id: 'lines', iconName: 'list', label: t('bb.import.lines'), onSelect: importLines },
          { id: 'links', iconName: 'link', label: t('bb.import.links'), onSelect: importLinks },
        ]) : null,
        v ? menuButton('bb-export', 'download', t('ex.export'), () => [
          { id: 'figures', iconName: 'barChart', label: t('bb.export.figures', { fy: fyName(fy) }), onSelect: () => save(exportFigures) },
          'sep',
          { id: 'lines', iconName: 'list', label: t('bb.export.lines'), onSelect: () => save(exportLines) },
          { id: 'links', iconName: 'link', label: t('bb.export.links'), onSelect: () => save(exportLinks) },
        ]) : null,
        v ? h('button', { type: 'button', class: 'btn primary', id: 'bb-new', 'data-testid': 'bb-new', onclick: () => newLine() }, icon('plus', { size: 16 }), t('bb.new')) : null));
  }
  function menuButton(testId, iconName, label, items) {
    const btn = rowMenu({ label, testId, items });
    btn.id = testId;
    btn.className = 'btn';
    btn.removeAttribute('title');
    btn.replaceChildren(icon(iconName, { size: 16 }), h('span', null, label));
    return btn;
  }

  // ---------------------------------------------------------------- exports

  const save = (fn) => fn().catch((err) => toast(t('ex.failed', { error: err?.message || String(err) }), 'bad', 6000));
  // The figures as shown, whatever the search: the year's lines, their POs, and the POs to link.
  async function exportFigures() {
    if (!(await confirmMissing(missingReasons(ctx, { full: fullListOfAll(ledger, ctx.scope?.() || '') })))) return;
    const table = budgetReport([viewOf(fy)], { fyStart: financeOf(ctx.settings).fyStart });
    await saveTables({ name: t('bb.export.figuresName', { fy: formats().fyName(fy).replace('/', '-') }), tables: [table, ...table.more], settings: ctx.settings });
  }
  // The lines, and the links made by hand, as files another user can import.
  async function exportLines() {
    await saveTables({ name: t('bb.export.linesName'), tables: [linesTable(budgets.book, { t, name: t('bb.tab.lines') })], settings: ctx.settings });
  }
  async function exportLinks() {
    const table = linksTable(budgets.links, { t, name: t('bb.export.linksName') });
    if (!table.rows.length) toast(t('bb.export.noLinks'), 'info', 7000);
    else await saveTables({ name: t('bb.export.linksName'), tables: [table], settings: ctx.settings });
  }

  // ---------------------------------------------------------------- what is said above the figures

  // Once, after an earlier version's budget lines or file were taken in: what changed.
  function notice() {
    if (!budgets.book.notice) return null;
    return h('div', { class: 'banner info', role: 'status', 'data-testid': 'bb-notice' }, icon('info'),
      h('div', { class: 'grow' }, h('b', null, t('bb.notice.title')), ' ', t('bb.notice.text')),
      h('button', { type: 'button', class: 'btn sm', 'data-testid': 'bb-notice-ok', onclick: () => budgets.dismissNotice() }, t('bb.notice.ok')));
  }

  function progress() {
    const r = budgets.reading;
    if (!r) return null;
    return h('div', { class: 'banner info bl-progress', role: 'status', 'data-testid': 'bb-progress' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }),
      h('span', { class: 'grow' }, t('bb.read.progress', { done: r.done, total: r.total })),
      h('button', { type: 'button', class: 'btn sm', id: 'bb-read-stop', 'data-testid': 'bb-read-stop', onclick: () => r.stop() }, t('bb.read.stop')));
  }

  // The year's POs whose lines are not known: neither their references nor their dates are, so their line and year may change.
  function unread(v) {
    if (budgets.reading || !v.unread) return null;
    const { keys, left } = budgets.toRead(facts(), fy);
    const on = ctx.service.state.status === 'connected';
    return h('div', { class: 'banner info', 'data-testid': 'bb-unread', 'data-count': String(v.unread) }, icon('info'),
      h('div', { class: 'grow' }, h('b', null, tn('bb.unread', v.unread, { fy: formats().fyName(fy) })), ' ', t('bb.unread.text'),
        on ? null : h('span', { class: 'help' }, ' ', t('bb.unread.signedOut'))),
      keys.length ? h('button', {
        type: 'button', class: 'btn sm', id: 'bb-read', 'data-testid': 'bb-read', disabled: !on, onclick: () => readLines(),
      }, icon('refresh', { size: 14 }), left ? t('bb.read.some', { n: keys.length }) : t('bb.read')) : null);
  }

  async function readLines() {
    const { keys } = budgets.toRead(facts(), fy);
    const byKey = new Map(facts().map((f) => [f.key, f.description]));
    try {
      const got = await budgets.readLines(keys, { listed: listed(), labels: new Map(keys.map((k) => [k, byKey.get(k) || ''])) });
      if (got.busy) return;
      if (got.signedOut && !got.read) toast(t('bb.unread.signedOut'), 'bad', 7000);
      else {
        const left = budgets.toRead(facts(), fy);
        const more = left.keys.length + left.left;
        toast([tn('bb.read.done', got.read), got.failed ? tn('bb.read.failed', got.failed) : '', more ? tn('bb.read.left', more) : ''].filter(Boolean).join(' '), got.failed ? 'info' : 'ok', 8000);
      }
    } catch (err) {
      toast(errorText(err), 'bad', 7000);
    }
  }

  function startCard() {
    return h('section', { class: 'card bl-start', 'data-testid': 'bb-start' },
      h('div', { class: 'bl-start-icon' }, icon('target', { size: 26 })),
      h('div', { class: 'grow' }, h('h3', null, t('bb.start.title')), h('p', null, t('bb.start.text')), h('p', { class: 'help' }, t('bb.start.local'))),
      h('div', { class: 'bb-start-actions' },
        h('button', { type: 'button', class: 'btn primary', id: 'bb-start-import', 'data-testid': 'bb-start-import', onclick: importLines }, icon('upload', { size: 16 }), t('bb.start.import')),
        h('button', { type: 'button', class: 'btn', id: 'bb-start-new', 'data-testid': 'bb-start-new', onclick: () => newLine() }, icon('plus', { size: 16 }), t('bb.new')),
        h('button', { type: 'button', class: 'btn', id: 'bb-start-links', 'data-testid': 'bb-start-links', onclick: importLinks }, icon('link', { size: 16 }), t('bb.import.links'))));
  }

  // ---------------------------------------------------------------- figures

  function kpis(v) {
    const T = v.totals;
    const { big, pct } = formats();
    const tile = (id, value, label, sub, tone = '') => h('div', {
      class: `tile kpi bl-kpi ${tone}`.trim(), 'data-testid': `bl-kpi-${id}`, 'data-value': value == null ? '' : String(value), 'data-tip': t(`bb.k.${id}Tip`),
    }, h('span', { class: 'tile-label' }, label), h('span', { class: 'tile-num' }, value == null ? '—' : big(value)), h('span', { class: 'tile-sub' }, sub));
    const share = (n) => (T.base > 0 ? t('bb.k.ofBase', { pct: pct(n / T.base) }) : '');
    return h('div', { class: 'tiles kpis bl-kpis', 'data-testid': 'bl-kpis' },
      tile('base', T.base, t(T.forecast ? 'bb.k.baseForecast' : 'bb.budget'), T.base == null ? t('bb.k.noBase') : tn('bb.k.lines', T.withBase)),
      tile('ordered', T.ordered, t('bb.ordered'), [T.awaiting ? t('bb.awaiting', { amount: big(T.awaiting) }) : share(T.ordered)].join('')),
      tile('received', T.received, t('bb.received'), T.assumed ? t('bb.assumed', { amount: big(T.assumed) }) : share(T.received)),
      tile('left', T.left, t('bb.left'), T.left == null ? t('bb.k.noBase') : T.over ? tn('bb.k.over', T.over) : t('bb.k.leftSub'), T.left != null && T.left < 0 ? 'bad' : ''),
      tile('unlinked', T.unlinked, t('bb.tab.toLink'), tn('bb.k.pos', v.toLink.length)));
  }

  const isIn = { over: (u) => u.level === 'over', alert: (u) => u.level === 'alert', ordered: (u) => u.orderedOver > 0 };
  function chips(v) {
    const count = Object.fromEntries(CHECKS.map((c) => [c, v.lines.filter(isIn[c]).length]));
    if (check && !count[check]) check = null;
    if (v.totals.base == null) return null;
    return h('div', { class: 'bl-chips no-print', role: 'group', 'aria-label': t('bb.checks'), 'data-testid': 'bl-chips' },
      ...CHECKS.map((c) => h('button', {
        type: 'button', id: `bb-chip-${c}`, class: `bl-chip ${count[c] ? (c === 'over' ? 'bad' : 'warn') : 'ok'}`, 'data-testid': 'bl-chip', 'data-tag': c, 'data-check': c, 'data-count': String(count[c]),
        'aria-pressed': String(check === c), disabled: !count[c], 'data-tip': t(`bb.chip.${c}Tip`, { pct: financeOf(ctx.settings).alertPct }),
        onclick: () => { check = check === c ? null : c; wanted = 'lines'; render(); },
      }, icon(count[c] ? 'alert' : 'check', { size: 13 }), tn(`bb.chip.${c}`, count[c]))),
      check ? h('button', { type: 'button', class: 'link-btn', 'data-testid': 'bl-chip-clear', onclick: () => { check = null; render(); } }, t('bb.chip.clear')) : null);
  }

  function tabBar(tabs, v) {
    const count = { lines: v?.lines.length, toLink: v?.toLink.length };
    return h('div', { class: 'tabs bl-tabs', role: 'tablist', 'aria-label': t('bb.tabs'),
      onkeydown: (e) => {
        const next = tabFor(e, tabs, tab);
        if (!next) return;
        wanted = next;
        render();
        document.getElementById(`bl-tab-${next}`)?.focus();
      } },
      ...tabs.map((id) => h('button', {
        type: 'button', role: 'tab', id: `bl-tab-${id}`, tabindex: tab === id ? '0' : '-1', 'aria-selected': String(tab === id), 'aria-controls': 'bl-panel', 'data-testid': `bl-tab-${id}`, 'data-tip': t(`bb.tab.${id}Tip`),
        onclick: () => { wanted = id; render(); },
      }, t(`bb.tab.${id}`), count[id] == null ? null : h('span', { class: 'count' }, String(count[id])))));
  }

  // The same field at each draw: what is being typed, and where, stays.
  const boxes = new Map();
  const searchBox = (id, label, onInput) => {
    if (!boxes.has(id)) {
      boxes.set(id, h('input', {
        type: 'search', class: 'input search', id, 'data-testid': id, placeholder: label, 'aria-label': label, autocomplete: 'off', oninput: (e) => onInput(e.target.value),
      }));
    }
    return boxes.get(id);
  };
  // Without accents, and "-" and "_" the same, as IDs are compared.
  const plain = (text) => fold(text).replace(/_/g, '-');
  const matches = (q, ...texts) => { const all = plain(texts.join(' ')); return plain(q).split(' ').every((w) => all.includes(w)); };
  const moreBtn = (id, total) => (total > shown[id] ? h('div', { class: 'bb-more' }, h('button', {
    type: 'button', class: 'btn', id: `bb-more-${id}`, 'data-testid': `bb-more-${id}`, onclick: () => { shown[id] += STEP; render(); },
  }, t('bb.more', { shown: shown[id], total }))) : null);

  // ---------------------------------------------------------------- VDoc's invoices

  // What VDoc's list says of these lines, what it covers, and every invoice it could not place on a line.
  function invoicedNote() {
    if (!payments) return null;
    const parts = [paymentsStatus(ctx, payments)];
    if (invoiced?.notRead) {
      parts.push(h('p', { class: 'help', 'data-testid': 'bb-invoiced-not-read' }, t('pay.budget.notRead', { fy: formats().fyName(fy) })));
    } else if (invoiced) {
      const f = formats();
      const { totals, unmatched } = invoiced;
      const off = Object.keys(unmatched).filter((k) => unmatched[k].length);
      const count = new Set(off.flatMap((k) => unmatched[k].map((r) => r.of || r))).size;
      const sums = (list) => totalsByCurrency(list).map((s) => amountText(s.amount, s.currency)).join(', ');
      parts.push(h('p', { class: 'bb-invoiced-total', 'data-testid': 'bb-invoiced-total', 'data-invoiced': String(totals.invoiced), 'data-paid': String(totals.paid) },
        tn('pay.budget.total', totals.count, { invoiced: f.money(totals.invoiced), paid: f.money(totals.paid) }), ' ', t('pay.budget.tax')),
      totals.unknown ? h('p', { class: 'help', 'data-testid': 'bb-invoiced-unknown' }, t('pay.budget.unknown', { amount: f.money(totals.unknown) })) : null,
      totals.repeated ? h('p', { class: 'help', 'data-testid': 'bb-invoiced-repeated' }, t('pay.budget.repeated', { n: totals.repeated })) : null,
      count ? h('details', { class: 'bb-unmatched', 'data-testid': 'bb-unmatched' }, h('summary', null, tn('pay.budget.unmatched', count)),
        h('ul', null, ...off.map((k) => h('li', { 'data-why': k, 'data-count': String(unmatched[k].length) },
          t(`pay.budget.why.${k}`, { n: unmatched[k].length, amounts: sums(unmatched[k]) }))))) : null);
    }
    return h('div', { class: 'bb-invoiced', 'data-testid': 'bb-invoiced' }, ...parts.filter(Boolean));
  }

  // ---------------------------------------------------------------- budget lines

  function linesCard(v) {
    const f = formats();
    const rows = lineSorter.apply(v.lines.filter((u) => (!check || isIn[check](u))
      && (!query || matches(query, u.line.id, u.line.name, u.line.costCenter, ...u.pos.map((p) => `${p.fact.number} ${p.fact.supplier}`)))));
    const forecast = v.lines.some((u) => u.forecast != null);
    const centre = v.lines.some((u) => u.line.costCenter);
    const cols = 6 + (forecast ? 1 : 0) + (centre ? 1 : 0) + (invoiced ? 1 : 0);
    const num = { class: 'num' };
    return h('section', { class: 'card bl-card' },
      h('div', { class: 'toolbar bb-toolbar no-print' }, searchBox('bb-search', t('bb.search'), (q) => { query = q; shown.lines = STEP; render(); }),
        h('span', { class: 'help', role: 'status', 'data-testid': 'bb-count' }, rows.length === v.lines.length ? tn('bb.k.lines', rows.length) : t('bb.countOf', { n: rows.length, total: v.lines.length }))),
      h('div', { class: 'table-scroll' }, h('table', { class: 'table bl-table bb-table', 'data-testid': 'bb-lines' },
        h('thead', null, h('tr', null, lineSorter.th('line', t('bb.line')), centre ? lineSorter.th('costCenter', t('bb.costCenter')) : null,
          lineSorter.th('budget', t('bb.budget'), num), forecast ? lineSorter.th('forecast', t('bb.forecast'), num) : null,
          lineSorter.th('ordered', t('bb.ordered'), num), lineSorter.th('received', t('bb.received'), num), lineSorter.th('left', t('bb.left'), num),
          invoiced ? lineSorter.th('invoiced', t('pay.budget.invoiced'), num) : null,
          h('th', { class: 'no-print' }, h('span', { class: 'sr-only' }, t('bb.actions'))))),
        h('tbody', null, ...(rows.length ? rows.slice(0, shown.lines).flatMap((u) => [lineRow(u, { f, forecast, centre }), ...(open.has(idKey(u.line.id)) ? poRows(u, { f, forecast, centre, cols }) : [])])
          : [h('tr', null, h('td', { colspan: String(cols), class: 'empty' }, t('bb.none')))])))),
      moreBtn('lines', rows.length),
      h('p', { class: 'bl-foot' }, t('bb.foot'), v.others ? ` ${tn('bb.others', v.others)}` : '', ' ', fullListNote(ctx, fullListOfAll(ledger, ctx.scope?.() || ''))));
  }

  function lineRow(u, { f, forecast, centre }) {
    const { line } = u;
    const key = idKey(line.id);
    const isOpen = open.has(key);
    const rule = ruleWords(line, (dim, code) => (dim === 'supplier' ? facts().find((x) => x.supplierCode === code)?.supplier || code : code));
    const amount = (n, used) => h('td', { class: `num${used ? '' : ' bb-quiet'}` }, n == null ? '—' : f.money(n));
    return h('tr', { class: `bl-line-row ${u.level}`, 'data-testid': 'bb-row', 'data-key': line.id, 'data-level': u.level, 'data-left': u.left == null ? '' : String(u.left) },
      h('td', { class: 'bl-line-cell' },
        u.count ? h('button', {
          type: 'button', class: 'bl-toggle', id: `bb-open-${key}`, 'aria-expanded': String(isOpen), 'aria-label': t(isOpen ? 'bb.close' : 'bb.open', { id: line.id }), 'data-testid': 'bb-toggle', 'data-tag': key,
          onclick: () => { if (isOpen) open.delete(key); else open.add(key); render(); },
        }, icon(isOpen ? 'chevronDown' : 'chevronRight', { size: 16 })) : h('span', { class: 'bl-toggle-gap' }),
        h('b', null, line.id), h('span', { class: 'sub bb-name' }, [line.name, tn('bb.k.pos', u.count), rule].filter(Boolean).join(' · '))),
      centre ? h('td', null, line.costCenter || '—') : null,
      amount(u.budget, u.kind === 'budget'), forecast ? amount(u.forecast, u.kind === 'forecast') : null,
      h('td', { class: 'num' }, f.money(u.ordered), u.awaiting ? h('span', { class: 'sub' }, t('bb.awaiting', { amount: f.money(u.awaiting) })) : null,
        u.orderedOver ? h('span', { class: 'badge bl-tag warn', 'data-testid': 'bb-ordered-over', 'data-tip': t('bb.orderedOverTip') }, t('bb.orderedOver', { amount: f.money(u.orderedOver) })) : null),
      h('td', { class: 'num' }, f.money(u.received), u.assumed ? h('span', { class: 'sub', 'data-testid': 'bb-assumed', 'data-tip': t('bb.assumedTip') }, t('bb.assumed', { amount: f.money(u.assumed) })) : null),
      h('td', { class: `num${u.level === 'over' ? ' bad' : ''}`, 'data-testid': 'bb-left' }, u.left == null ? '—' : h('div', { class: 'bl-left-wrap' }, h('span', null, f.money(u.left)), bar(u, f))),
      invoiced ? invoicedCell(line, f) : null,
      h('td', { class: 'actions no-print' }, rowMenu({ label: t('bb.actionsOf', { id: line.id }), testId: 'bb-row-menu', items: () => [
        { id: 'edit', iconName: 'edit', label: t('bb.edit'), onSelect: () => editBudgetLine(ctx, line, { facts, onSaved: render }) },
        'sep',
        { id: 'delete', iconName: 'trash', label: t('bb.deleteLine'), danger: true, onSelect: () => deleteBudgetLines(ctx, [line.id]) },
      ] })));
  }

  const invoicedCell = (line, f) => {
    if (invoiced.notRead) return h('td', { class: 'num bb-quiet', 'data-testid': 'bb-line-invoiced' }, '—');
    const got = invoiced.lines.get(line);
    return h('td', { class: 'num', 'data-testid': 'bb-line-invoiced' }, f.money(got?.invoiced || 0), h('span', { class: 'sub' }, t('pay.budget.paid', { amount: f.money(got?.paid || 0) })),
      got?.unknown ? h('span', { class: 'sub', 'data-testid': 'bb-line-unknown' }, t('pay.budget.unknown.line', { amount: f.money(got.unknown) })) : null);
  };

  // How much of the line is received: a share in words, the bar for the eye.
  const bar = (u, f) => (u.share == null ? null : h('div', { class: `bd-used bl-bar ${u.level}`, 'data-tip': t('bb.barTip', { pct: f.pct(u.share), what: t(`bb.${u.kind}`) }) },
    h('span', { class: 'bd-pct' }, f.pct(u.share)), h('span', { class: 'bd-track', 'aria-hidden': 'true' }, h('span', { class: 'bd-fill', style: { width: `${Math.min(100, Math.max(0, u.share * 100))}%` } }))));

  const dateOf = (iso) => (iso ? displayDate(iso, getLanguage()) : '');
  const about = (x) => [x.supplier, dateOf(x.date)].filter(Boolean).join(' · ');
  function poRows(u, { f, forecast, centre, cols }) {
    const list = [...u.pos].sort((a, b) => b.entry.ordered + b.entry.approval - (a.entry.ordered + a.entry.approval));
    const max = STEP;
    return [...list.slice(0, max).map(({ fact, entry }) => h('tr', { class: 'bl-po-row', 'data-testid': 'bb-po', 'data-key': fact.key, 'data-po': fact.number },
      h('td', { colspan: String(2 + (forecast ? 1 : 0) + (centre ? 1 : 0)) }, poButton(ctx, fact, ledger), ' ', h('span', null, fact.description), ' ',
        h('span', { class: `badge bl-tag${entry.how === 'hand' ? '' : ' split'}`, 'data-how': entry.how, 'data-tip': t(`bb.how.${entry.how}Tip`) }, t(`bb.how.${entry.how}`)),
        entry.share < 0.9995 ? ' ' : null,
        entry.share < 0.9995 ? h('span', { class: 'badge bl-tag split', 'data-testid': 'bb-share' }, t('bb.shareOf', { pct: displayNumber(Math.round(entry.share * 1000) / 10, getLanguage(), 1) })) : null,
        h('span', { class: 'sub' }, about(fact))),
      h('td', { class: 'num' }, f.money(entry.ordered), entry.approval ? h('span', { class: 'sub' }, t('bb.awaiting', { amount: f.money(entry.approval) })) : null),
      h('td', { class: 'num' }, f.money(entry.received), entry.assumed ? h('span', { class: 'sub', 'data-tip': t('bb.assumedTip') }, t('bb.assumedShort')) : null),
      h('td', { class: 'bl-po-state' }, t(`ana.state.${fact.state}`)),
      invoiced ? h('td') : null,
      h('td', { class: 'actions no-print' }, h('button', {
        type: 'button', class: 'btn sm ghost icon-only', title: t('bb.relink'), 'aria-label': t('bb.relinkOf', { n: fact.number }), 'data-testid': 'bb-po-link', onclick: () => linkPos([fact]),
      }, icon('link', { size: 15 }))))),
    ...(list.length > max ? [h('tr', { class: 'bl-po-row' }, h('td', { colspan: String(cols) }, t('bb.morePos', { n: list.length - max })))] : [])];
  }

  // ---------------------------------------------------------------- POs to link

  function linkCard(v) {
    const f = formats();
    const centres = new Set(budgets.book.lines.map((l) => idKey(l.costCenter)).filter(Boolean));
    if (!centres.size) link.centres = false;
    const rows = linkSorter.apply(v.toLink.filter(({ fact }) => (link.scope === 'all' || fact.mine) && (!link.centres || centres.has(idKey(fact.costCenter)))
      && (!link.query || matches(link.query, fact.number, fact.description, fact.supplier, fact.supplierCode, fact.costCenter, fact.department, fact.project, fact.nature)))
      .sort((a, b) => b.entry.ordered + b.entry.approval - (a.entry.ordered + a.entry.approval)));
    const keys = new Set(rows.map((x) => x.fact.key));
    for (const key of link.picked) if (!keys.has(key)) link.picked.delete(key);
    const all = rows.length > 0 && link.picked.size === rows.length;
    const filter = () => { shown.toLink = STEP; render(); };
    const num = { class: 'num' };
    const total = rows.reduce((n, x) => n + x.entry.ordered + x.entry.approval, 0);
    return h('section', { class: 'card bl-card' },
      h('div', { class: 'toolbar bb-toolbar no-print' }, searchBox('bb-link-search', t('bb.link.search'), (q) => { link.query = q; filter(); }),
        h('div', { class: 'seg', role: 'group', 'aria-label': t('bb.link.whose') }, ...['mine', 'all'].map((s) => h('button', {
          type: 'button', id: `bb-link-${s}`, 'aria-pressed': String(link.scope === s), 'data-testid': `bb-link-${s}`, onclick: () => { link.scope = s; filter(); },
        }, t(`rp.scope.${s}`)))),
        centres.size ? h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'bb-link-centres', checked: link.centres, 'data-testid': 'bb-link-centres', onchange: (e) => { link.centres = e.target.checked; filter(); } }), t('bb.link.centres')) : null,
        h('span', { class: 'help', role: 'status', 'data-testid': 'bb-link-count' }, `${tn('bb.k.pos', rows.length)} · ${f.money(total)}`),
        h('button', {
          type: 'button', class: 'btn primary', id: 'bb-link-picked', 'data-testid': 'bb-link-picked', disabled: !link.picked.size,
          onclick: () => linkPos(rows.filter((x) => link.picked.has(x.fact.key)).map((x) => x.fact)),
        }, icon('link', { size: 15 }), link.picked.size ? tn('bb.link.picked', link.picked.size) : t('bb.link.pick'))),
      rows.length ? h('div', { class: 'table-scroll' }, h('table', { class: 'table bl-table bb-table', 'data-testid': 'bb-to-link' },
        h('thead', null, h('tr', null,
          h('th', { class: 'no-print' }, h('input', { type: 'checkbox', id: 'bb-pick-all', checked: all, 'aria-label': t('bb.link.all'), 'data-testid': 'bb-pick-all', onchange: () => { if (all) link.picked.clear(); else for (const k of keys) link.picked.add(k); render(); } })),
          linkSorter.th('po', t('bb.check.po')), linkSorter.th('supplier', t('ana.g.supplier')), linkSorter.th('costCenter', t('bb.costCenter')), linkSorter.th('date', t('rp.col.date')),
          linkSorter.th('amount', t('bb.link.amount'), num), h('th', { class: 'no-print' }, h('span', { class: 'sr-only' }, t('bb.actions'))))),
        h('tbody', null, ...rows.slice(0, shown.toLink).map((x) => linkRow(x, f)))))
        : h('div', { class: 'empty', 'data-testid': 'bb-link-none' }, icon('check', { size: 22 }), h('p', null, t(v.toLink.length ? 'bb.link.noneFound' : 'bb.link.none'))),
      moreBtn('toLink', rows.length),
      h('p', { class: 'bl-foot' }, t('bb.link.foot'), ' ', fullListNote(ctx, fullListOfAll(ledger, ctx.scope?.() || ''))));
  }

  function linkRow({ fact, entry, allocation }, f) {
    // Why it is on no line: part of it only, a reference no line has, or its lines not read.
    const unknown = allocation.unknown[0];
    return h('tr', { 'data-testid': 'bb-link-row', 'data-key': fact.key, 'data-po': fact.number, 'aria-selected': String(link.picked.has(fact.key)) },
      h('td', { class: 'no-print' }, h('input', {
        type: 'checkbox', id: `bb-pick-${fact.key}`, checked: link.picked.has(fact.key), 'aria-label': t('bb.link.pickOne', { n: fact.number }), 'data-testid': 'bb-pick',
        onchange: (e) => { if (e.target.checked) link.picked.add(fact.key); else link.picked.delete(fact.key); render(); },
      })),
      h('td', { class: 'bl-po-cell' }, poButton(ctx, fact, ledger), h('span', { class: 'sub' }, fact.description),
        entry.share < 0.9995 ? h('span', { class: 'badge bl-tag split' }, t('bb.link.part', { pct: displayNumber(Math.round(entry.share * 1000) / 10, getLanguage(), 1) })) : null,
        unknown ? h('span', { class: 'sub bl-noline', 'data-testid': 'bb-link-unknown', 'data-tip': t('bb.link.unknownTip') }, t('bb.link.unknown', { id: unknown }), ' ',
          h('button', { type: 'button', class: 'link-btn', 'data-testid': 'bb-link-create', onclick: () => newLine(unknown) }, t('bb.link.create'))) : null),
      h('td', null, fact.supplier || '—'), h('td', null, fact.costCenter || '—'), h('td', null, dateOf(fact.date) || '—'),
      h('td', { class: 'num' }, f.money(entry.ordered + entry.approval), h('span', { class: 'sub' }, t(`ana.state.${fact.state}`))),
      h('td', { class: 'actions no-print' }, h('button', { type: 'button', class: 'btn sm', 'data-testid': 'bb-link-one', 'aria-label': t('bb.link.oneOf', { n: fact.number }), onclick: () => linkPos([fact]) }, t('bb.link.one'))));
  }

  // ---------------------------------------------------------------- the companion service's tree

  function hierarchyEl() {
    if (!hy) {
      hy = hierarchyPanel(hyServices, {
        orderOf: (companyCode, number) => {
          const orders = listed();
          if (companyCode) return orders.get(poKey(companyCode, number)) || null;
          const same = [...orders.values()].filter((o) => String(o.number) === String(number));
          return same.length === 1 ? same[0] : null;
        },
        openPo: async (order) => (await import('./po-details.js')).openPoDetails(ctx, order),
      });
    }
    return hy.el;
  }

  // ---------------------------------------------------------------- loading

  async function load() {
    const my = ++seq;
    const kept = await store.get(store.KEYS.ledger, null);
    if (my !== seq || destroyed) return;
    ledger = kept;
    loaded = true;
    render();
  }

  ctx.onLedgerChange = load;
  ctx.onOrdersChange = () => { render(); hy?.redraw(); };
  ctx.onSessionChange = render;
  budgets.addEventListener('change', render);
  budgets.addEventListener('reading', render);
  // Signed in meanwhile (in VDoc's tab): the invoices are read.
  const onVdoc = () => {
    if (payments?.state.status === 'signed_out' && ctx.vdoc.state.status === 'ok') payments.load({ force: true });
  };
  ctx.vdoc?.addEventListener('change', onVdoc);
  render();
  load();
  hierarchyServices(ctx).then((list) => {
    if (destroyed || !list.length) return;
    hyServices = list;
    render();
  }, () => {});
  return {
    destroy() {
      destroyed = true;
      hy?.dispose();
      payments?.stop();
      ctx.vdoc?.removeEventListener('change', onVdoc);
      budgets.reading?.stop();
      budgets.removeEventListener('change', render);
      budgets.removeEventListener('reading', render);
      ctx.onLedgerChange = null;
      ctx.onOrdersChange = null;
      ctx.onSessionChange = null;
    },
  };
}
