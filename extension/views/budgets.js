// Budgets (an optional feature, 1.22; redesigned in 1.80 for a budget owner): what each budget line really costs this
// fiscal year, from VDoc's ledger of the user's own budget consultation (*Suivi budgétaire*, lib/vdoc/ledger.js) and the
// budget line IDs written on the POs' lines in Talentia (lib/budget-ledger.js).
//   - One main action: Export for my budget workbook (one row per PO and budget line, CSV or Excel).
//   - Update from VDoc: the consultation (found in the organization's budget application when it names one, 1.87: the
//     only one used, one of several picked; else its link asked for once), its three tables, then the lines of the POs found that
//     PO Boost does not know yet, read from Talentia one at a time (bounded, stopped when asked).
//   - Import my budget file…: the user's own budget per budget line (CSV or Excel), for what is left and the checks.
//   - Header figures, the checks as chips that filter, and four views: by budget line (expandable to its POs), by
//     category (VDoc's own figures), by supplier, all POs. Every heading explains itself on hover.
//   - The user's own budget lines of 1.22 (alerts on Home, in the overview and at review) stay, in their own tab; the
//     budgets VDoc showed on POs' pages are shown under By category.
//   - Budget lines and projects (1.89): a companion service's tree of budget lines, projects, POs and PO lines in days
//     (ui/service-hierarchy.js), in its own tab when a service offers it and the organization allows it, with or
//     without VDoc's ledger. Tabs keep their place: one not offered is hidden, never moved.
// What VDoc and Talentia say stays in this browser, never in backups; the budget file and the user's own lines are in
// backups. Expense reports' and payroll's names are never kept. Nothing here writes to Talentia or VDoc.
import { h, icon, keepFocus } from '../ui/dom.js';
import { openModal, confirmDialog, toast } from '../ui/components.js';
import { t, tn, getLanguage, errorText } from '../lib/i18n.js';
import * as store from '../lib/store.js';
import { insights, groupBy, financeOf, fiscalYear } from '../lib/insights.js';
import {
  budgetLinesOf, budgetForecast, vdocBudgetsOf, withBudgetLine, BUDGET_DIMS, BUDGET_LIMITS,
} from '../lib/budgets.js';
import {
  BUDGET_KEYS, storedLedger, ledgerForStore, defaultYear, lineRefOf, budgetView, poLinesOf, poLinesToRead, withPoLines, exportTable, readBudgetFile,
  guessMapping, budgetFromTable, budgetFileOf, storedBudgetFile, checkPos,
} from '../lib/budget-ledger.js';
import { readConsultation, readConsultations, consultationLinkOf, storedConsultation } from '../lib/vdoc/ledger.js';
import { collectOrderLines } from '../lib/po-lines-export.js';
import { vdocSettings } from '../lib/vdoc/settings.js';
import { openPoDrill } from '../ui/po-drill.js';
import { articleGuideForAny, guideLabels } from '../lib/article-guide.js';
import { guideButton, openArticleGuide } from '../ui/article-guide.js';
import { scopeCompanies } from '../lib/companies.js';
import { displayMoney, displayDate, displayDateTime, parseUserNumber, todayIso, numberFormat, localeOf } from '../lib/format.js';
import { exportButton } from '../ui/exports.js';
import { reportTable } from '../lib/reports.js';
import { isOn } from '../lib/features.js';
import { ledgerOf } from '../lib/ledger.js';
import { orderKey } from '../lib/po-key.js';
import { readFullList } from '../ui/full-list.js';
import { hierarchyServices, hierarchyPanel } from '../ui/service-hierarchy.js';
import { poKey } from '../lib/po-key.js';

const TABS = ['line', 'category', 'supplier', 'pos', 'hierarchy', 'mine'];
// Without VDoc's ledger: the user's own lines, and the services' tree when one offers it.
const BARE_TABS = ['hierarchy', 'mine'];
const CHECKS = ['noLine', 'duplicates', 'over', 'noPo'];

export function renderBudgets(ctx, root) {
  const lang = getLanguage();
  const locale = localeOf(lang);
  const compact = numberFormat(locale, { style: 'currency', currency: 'EUR', notation: 'compact', maximumFractionDigits: 1 });
  const whole = numberFormat(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const big = (n) => (financeOf(ctx.settings).thousands ? compact.format(n) : whole.format(n));
  const money = (n) => whole.format(Math.round(Number(n) || 0) || 0);
  const pct = (share) => numberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(share);
  const org = ctx.config?.org || null;
  const vdocOrigin = ctx.config?.vdocBaseUrl || org?.vdoc?.url || '';
  const ref = lineRefOf(org);
  let ledger = null;
  let stored = null;
  let vdoc = null;
  let bl = null;
  let consultation = null;
  let poLines = {};
  let file = null;
  let loaded = false;
  let year = null;
  let tab = 'line';
  let check = null;
  const open = new Set();
  // Update from VDoc under way: { step: 'connecting' | 'page' | 'chart' | 'categories' | 'ledger' | 'lines', done, total, po }.
  let run = null;
  let stopper = null;
  let seq = 0;
  let destroyed = false;
  // The services offering their budget lines' tree (1.89): [] until known; its panel made when first shown, then kept.
  let hyServices = [];
  let hy = null;
  const page = h('div', { class: 'budgets bl-page', 'data-testid': 'budgets' });
  root.append(page);

  const prefs = () => financeOf(ctx.settings);
  const fyName = (first) => (prefs().fyStart === 1 ? String(first) : `${first}/${String(first + 1).slice(2)}`);
  const facts = () => insights(ledger, { today: todayIso(), scope: 'all', period: 'all', fyStart: prefs().fyStart, company: ctx.financeCompany() }).facts;
  const render = () => keepFocus(page, draw);
  const thisYear = () => fiscalYear(todayIso(), prefs().fyStart).first;

  // What PO Boost's ledger says of a PO (lib/ledger.js), for its description, supplier, ordered, received and period.
  const poInfo = (key) => {
    const e = ledgerOf(ledger)[key];
    return e ? { description: e.description, supplierName: e.supplierName, amount: e.amount, received: e.received, date: e.date, realizationDate: e.realizationDate } : null;
  };
  const view = () => (bl ? budgetView({ ledger: bl, year, poLines, poInfo, ref, budget: file }) : null);
  // The POs Talentia's lists hold now (to open one or read its lines), by key.
  const listed = () => new Map([...(ctx.service.orders || []), ...(ctx.service.closedOrders?.orders || [])].map((o) => [orderKey(o), o]));

  // A heading with its explanation on hover.
  const th = (key, cls = '') => h('th', { class: cls || null, 'data-tip': t(`bl.tip.${key}`), scope: 'col' }, t(`bl.col.${key}`));
  const dash = (n) => (Math.abs(n) < 0.005 ? h('span', { class: 'muted' }, '—') : money(n));
  const period = (from, to) => (from || to ? `${from ? displayDate(from, lang) : '…'} – ${to ? displayDate(to, lang) : '…'}` : '');

  function draw() {
    if (destroyed) return;
    readFullList(ctx);
    const v = view();
    page.replaceChildren(...[head(v), progress(), partialNotice(), ...(loaded ? body(v) : [h('div', { class: 'card empty' }, h('span', { class: 'spinner' }))])].filter(Boolean));
  }

  // ---------------------------------------------------------------- the head

  // The organization's article guide (1.88), when it is for one of the user's companies: its budget headings to read.
  function guideBtn() {
    const guide = articleGuideForAny(org, [ctx.service?.company, ...scopeCompanies(ctx.scope?.() || '')].filter(Boolean));
    return guide ? guideButton(() => openArticleGuide(guide, { labels: guideLabels(org) }), { testId: 'bl-guide', cls: 'btn' }) : null;
  }

  function head(v) {
    const years = Object.keys(bl?.years || {}).sort().reverse();
    const yearPick = years.length > 1 ? h('select', {
      class: 'input bl-year', 'data-testid': 'bl-year', 'aria-label': t('bl.year'), onchange: (e) => { year = e.target.value; open.clear(); render(); },
    }, ...years.map((y) => h('option', { value: y, selected: y === year }, y))) : null;
    const scope = v?.costCenters?.[0] || bl?.chart?.[0]?.label || '';
    const updateBtn = h('button', {
      type: 'button', class: 'btn', 'data-testid': 'bl-update', disabled: !!run || !ctx.vdoc?.enabled, 'aria-busy': run ? 'true' : null,
      'data-tip': ctx.vdoc?.enabled ? t('bl.updateTip') : t('bl.vdocOff'), onclick: () => update(),
    }, icon('refresh', { size: 15 }), t('bl.update'));
    const importBtn = h('button', { type: 'button', class: 'btn', 'data-testid': 'bl-import', 'data-tip': t('bl.importTip'), onclick: () => importDialog() },
      icon('upload', { size: 15 }), t(file ? 'bl.importAgain' : 'bl.import'));
    const exportBtn = exportButton(ctx, {
      testId: 'bl-export', label: t('bl.export'), companies: ctx.financePicks,
      build: () => {
        const cur = view();
        return cur ? { name: t('bl.x.file', { year: cur.year }), tables: [exportTable(cur, { t, pct, name: t('bl.x.sheet') })] } : null;
      },
    });
    exportBtn.classList.add('primary');
    exportBtn.disabled = !v?.entries.length;
    exportBtn.dataset.tip = t('bl.exportTip');
    const read = bl ? h('span', { 'data-testid': 'bl-read-at' }, t('bl.readAt', { at: displayDateTime(bl.at, lang) })) : null;
    const link = consultation ? h('span', { class: 'bl-consultation', 'data-testid': 'bl-consultation' }, ' ', t('bl.consultation', { title: consultation.title || bl?.title || t('bl.consultationNoTitle') }), ' ',
      h('button', { type: 'button', class: 'link-btn', 'data-testid': 'bl-change-link', onclick: () => changeConsultation() }, t('bl.changeLink'))) : null;
    return h('div', { class: 'page-head bl-head' },
      h('div', { class: 'grow' },
        h('div', { class: 'bl-titleline' }, h('h1', { 'data-testid': 'bl-title' }, year && bl ? t('bl.titleYear', { year }) : t('bd.title')), yearPick,
          scope ? h('span', { class: 'chip bl-scope', 'data-testid': 'bl-scope', title: scope }, scope) : null),
        h('p', null, t('bl.subtitle'), ' ', read, link)),
      h('div', { class: 'head-actions no-print' }, guideBtn(), importBtn, updateBtn, exportBtn));
  }

  function progress() {
    if (!run) return null;
    const text = run.step === 'connecting' ? t('bd.vdocConnecting')
      : run.step === 'lines' ? (run.total ? t('bl.readingLines', { done: Math.min(run.done + 1, run.total), total: run.total, po: run.po || '' }) : t('bl.readingLinesStart'))
        : t(`bl.step.${run.step}`);
    return h('div', { class: 'banner info bl-progress no-print', 'data-testid': 'bl-progress', role: 'status' }, h('span', { class: 'spinner' }), h('div', { class: 'grow' }, text),
      run.step === 'lines' && stopper ? h('button', { type: 'button', class: 'btn sm', 'data-testid': 'bl-stop', onclick: () => stopper.abort() }, t('cx.stop')) : null);
  }

  // VDoc's ledger read in part, or the year's smallest POs left out beyond what is kept: said, never in silence (1.80.1).
  function partialNotice() {
    const cut = year ? bl?.years?.[year]?.cut : null;
    if (!bl?.partial && !cut) return null;
    const said = [];
    if (bl.partial) said.push(t('bl.partial', { read: bl.partial.read.toLocaleString(locale), total: bl.partial.total.toLocaleString(locale) }));
    if (cut) said.push(t('bl.cut', { n: cut.pos.toLocaleString(locale), year, amount: money(cut.amount) }));
    return h('div', { class: 'banner warn no-print', 'data-testid': 'bl-partial', role: 'status' }, icon('alert'),
      h('div', { class: 'grow' }, h('strong', null, t('bl.partialTitle')), ' ', [...said, t('bl.partialLower')].join(' ')));
  }

  // ---------------------------------------------------------------- the body

  function body(v) {
    if (!bl) return hyServices.length ? [startCard(), tabsOf(null), panel(null)] : [startCard(), panel(null)];
    return [kpis(v), chips(v), tabsOf(v), panel(v)];
  }

  // The tabs shown, in TABS' order: none is ever moved, only hidden.
  const shownTabs = () => TABS.filter((id) => (id === 'hierarchy' ? hyServices.length > 0 : bl || BARE_TABS.includes(id)));
  const shownTab = () => {
    const shown = shownTabs();
    return shown.includes(tab) ? tab : bl ? 'line' : 'mine';
  };

  function hierarchyEl() {
    if (!hy) {
      hy = hierarchyPanel(hyServices, {
        orderOf: (company, number) => {
          const orders = listed();
          if (company) return orders.get(poKey(company, number)) || null;
          const same = [...orders.values()].filter((o) => String(o.number) === String(number));
          return same.length === 1 ? same[0] : null;
        },
        openPo: async (order) => (await import('./po-details.js')).openPoDetails(ctx, order),
      });
    }
    return hy.el;
  }

  function startCard() {
    const off = !ctx.vdoc?.enabled;
    return h('section', { class: 'card bl-start', 'data-testid': 'bl-empty' },
      h('div', { class: 'bl-start-icon' }, icon('target', { size: 26 })),
      h('div', { class: 'grow' }, h('h3', null, t('bl.startTitle')), h('p', null, t('bl.startText')),
        off ? h('p', { class: 'help', 'data-testid': 'bl-vdoc-off' }, t('bl.vdocOff')) : null),
      off ? null : h('button', { type: 'button', class: 'btn primary', 'data-testid': 'bl-start', disabled: !!run, onclick: () => update() }, icon('refresh', { size: 15 }), t('bl.update')));
  }

  function kpis(v) {
    const T = v.totals;
    const tile = ({ id, value, label, sub, tone = '', testValue }) => h('div', {
      class: `tile kpi bl-kpi ${tone}`.trim(), 'data-testid': `bl-kpi-${id}`, 'data-value': testValue == null ? '' : String(testValue), 'data-tip': t(`bl.k.${id}Tip`),
    }, h('span', { class: 'tile-label' }, label), h('span', { class: 'tile-num' }, value), h('span', { class: 'tile-sub' }, sub));
    const types = Object.entries(v.nonPo).filter(([, n]) => Math.abs(n) >= 0.005).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
    return h('div', { class: 'tiles kpis bl-kpis', 'data-testid': 'bl-kpis' },
      tile({ id: 'budget', label: t('bl.k.budget'), value: T.budget == null ? '—' : big(T.budget), testValue: T.budget,
        sub: T.budget == null ? h('button', { type: 'button', class: 'link-btn', 'data-testid': 'bl-kpi-import', onclick: () => importDialog() }, t('bl.k.budgetNone')) : tn('bl.k.budgetLines', T.budgetLines) }),
      tile({ id: 'amount', label: t('bl.k.amount'), value: big(T.amount), testValue: T.amount,
        sub: [tn('bl.k.pos', T.pos), T.share != null ? t('bl.k.ofBudget', { pct: pct(T.share) }) : null].filter(Boolean).join(' · ') }),
      tile({ id: 'left', label: t('bl.k.left'), value: T.left == null ? '—' : big(T.left), testValue: T.left, tone: T.left != null && T.left < 0 ? 'bad' : '',
        sub: T.left == null ? t('bl.k.leftNone') : tn('bl.k.over', T.over) }),
      tile({ id: 'nonpo', label: t('bl.k.nonPo'), value: big(T.nonPo), testValue: T.nonPo,
        sub: types.length ? types.slice(0, 3).map(([k]) => t(`bl.type.${k}`)).join(', ') : t('bl.k.nonPoNone') }));
  }

  function chips(v) {
    const count = { noLine: v.checks.noLine.length, duplicates: v.checks.duplicates.length, over: v.checks.over.length, noPo: v.checks.noPo.length };
    const shown = CHECKS.filter((c) => (c === 'over' || c === 'noPo' ? v.totals.budget != null : true));
    if (check && !count[check]) check = null;
    return h('div', { class: 'bl-chips no-print', role: 'group', 'aria-label': t('bl.checks'), 'data-testid': 'bl-chips' },
      ...shown.map((c) => h('button', {
        type: 'button', class: `bl-chip ${count[c] ? (c === 'over' ? 'bad' : c === 'noPo' ? 'quiet' : 'warn') : 'ok'}`, 'data-testid': 'bl-chip', 'data-check': c, 'data-count': String(count[c]),
        'aria-pressed': String(check === c), disabled: !count[c], 'data-tip': t(`bl.chip.${c}Tip`),
        onclick: () => { check = check === c ? null : c; if (check && tab !== 'line' && tab !== 'pos') tab = 'line'; render(); },
      }, icon(count[c] ? (c === 'noPo' ? 'info' : 'alert') : 'check', { size: 13 }), tn(`bl.chip.${c}`, count[c]))),
      check ? h('button', { type: 'button', class: 'link-btn', 'data-testid': 'bl-chip-clear', onclick: () => { check = null; render(); } }, t('bl.chip.clear')) : null);
  }

  function tabsOf(v) {
    const on = shownTab();
    return h('div', { class: 'tabs bl-tabs', role: 'tablist', 'aria-label': t('bl.tabs') },
      ...shownTabs().map((id) => h('button', {
        type: 'button', role: 'tab', id: `bl-tab-${id}`, 'aria-selected': String(on === id), 'aria-controls': 'bl-panel', 'data-testid': `bl-tab-${id}`, 'data-tip': t(`bl.tab.${id}Tip`),
        onclick: () => { tab = id; render(); },
      }, t(`bl.tab.${id}`), id === 'line' && v ? h('span', { class: 'count' }, String(v.lines.filter((l) => l.id).length)) : null)));
  }

  function panel(v) {
    const tab = shownTab();
    const tabbed = !!v || hyServices.length > 0;
    if (tab === 'hierarchy') return h('div', { id: 'bl-panel', role: 'tabpanel', 'aria-labelledby': 'bl-tab-hierarchy', class: 'bl-panel' }, hierarchyEl());
    const content = !v ? [linesCard(budgetLinesOf(stored)), vdocCard()] : tab === 'mine' ? [linesCard(budgetLinesOf(stored))] : tab === 'line' ? [byLine(v)] : tab === 'category' ? [byCategory(v), vdocCard()]
      : tab === 'supplier' ? [bySupplier(v)] : [allPos(v)];
    return h('div', { id: 'bl-panel', role: tabbed ? 'tabpanel' : null, 'aria-labelledby': tabbed ? `bl-tab-${tab}` : null, class: 'bl-panel' }, ...content);
  }

  // ---------------------------------------------------------------- by budget line

  // Which lines and POs a chip shows.
  function filtered(v) {
    const pos = check ? checkPos(v, check) : null;
    let lines = v.lines;
    if (check === 'noLine') lines = lines.filter((l) => !l.id);
    else if (check === 'duplicates') lines = lines.filter((l) => l.entries.some((e) => pos.has(e.poKey)));
    else if (check === 'over') lines = lines.filter((l) => l.over);
    else if (check === 'noPo') lines = lines.filter((l) => l.id && l.budget != null && !l.entries.length);
    return { lines, pos };
  }

  const duplicatesOf = (v) => {
    const m = new Map();
    for (const d of v.checks.duplicates) {
      m.set(d.a, [...(m.get(d.a) || []), { other: d.b, kind: d.kind }]);
      m.set(d.b, [...(m.get(d.b) || []), { other: d.a, kind: d.kind }]);
    }
    return m;
  };
  const split = (key) => [key.slice(0, key.lastIndexOf('|')), key.slice(key.lastIndexOf('|') + 1)];

  // What a PO row says at its end: what it ordered and received, or why it is on no budget line.
  function poState(e) {
    const parts = [];
    if (!e.line) parts.push(t(`bl.note.${e.note || 'noRef'}`));
    if (e.known && e.ordered > 0) {
      parts.push(e.received >= e.ordered - 0.005 ? t('bl.po.receivedAll') : t('bl.po.orderedReceived', { ordered: money(e.ordered), received: money(e.received) }));
    }
    if (e.accrued > 0.005 && Math.abs(e.paid + e.invoiced) < 0.005 && Math.abs(e.committed) < 0.005) parts.push(t('bl.po.accruedOnly'));
    return parts.join(' · ');
  }

  function poCell(e, dupes) {
    const d = dupes.get(e.poKey) || [];
    const older = e.years.some((y) => y < e.year);
    const order = listed().get(e.poKey);
    const number = order ? h('button', {
      type: 'button', class: 'link-btn', 'data-testid': 'bl-po-open', 'aria-label': t('bl.po.open', { po: e.po }),
      onclick: async () => (await import('./po-details.js')).openPoDetails(ctx, order),
    }, t('bl.po.number', { po: e.po })) : h('span', null, t('bl.po.number', { po: e.po }));
    return [number, ' ',
      e.supplier ? h('span', { class: 'chip bl-tag' }, e.supplier) : null,
      older ? h('span', { class: 'chip bl-tag', 'data-testid': 'bl-older', 'data-tip': t('bl.po.olderTip', { years: e.years.join(', '), year: e.year }) }, t('bl.po.older', { year: e.years[0] })) : null,
      e.split ? h('span', { class: 'chip bl-tag split', 'data-testid': 'bl-split', 'data-tip': t('bl.po.splitTip') }, t('bl.po.split', { pct: pct(e.share) })) : null,
      d.length ? h('span', {
        class: 'chip bl-tag warn', 'data-testid': 'bl-duplicate', 'data-tip': d.map((x) => t(`bl.dup.${x.kind}`, { po: split(x.other)[1], company: split(x.other)[0] })).join(' '),
      }, t('bl.po.duplicate')) : null,
    ].filter(Boolean);
  }

  function poRow(e, dupes) {
    return h('tr', {
      class: `bl-po-row${dupes.has(e.poKey) ? ' dup' : ''}`, 'data-testid': 'bl-po', 'data-po': e.po, 'data-key': e.poKey, 'data-line': e.line, 'data-split': e.split ? 'true' : null,
      'data-note': e.line ? null : e.note || 'noRef', 'data-duplicate': dupes.has(e.poKey) ? 'true' : null, 'data-amount': String(e.amount),
    },
    h('td', { class: 'bl-po-cell' }, ...poCell(e, dupes)),
    h('td', null, e.label || h('span', { class: 'muted' }, '—'), e.from || e.to ? h('span', { class: 'sub' }, period(e.from, e.to)) : null),
    h('td'), h('td'),
    h('td', { class: 'num', 'data-tip': Math.abs(e.other) >= 0.005 ? t('bl.po.otherTip', { amount: money(e.other) }) : null }, money(e.amount)),
    h('td', { class: 'num' }, dash(e.paid + e.invoiced)), h('td', { class: 'num' }, dash(e.accrued)), h('td', { class: 'num' }, dash(e.committed)),
    h('td', { class: 'bl-po-state', 'data-testid': 'bl-po-state' }, poState(e)));
  }

  function bar(share, { label = false } = {}) {
    const fill = h('span', { class: 'bd-fill' });
    fill.style.width = `${Math.min(100, Math.max(0, share * 100))}%`;
    const level = share > 1 + 1e-9 ? 'over' : share * 100 >= prefs().alertPct ? 'alert' : 'ok';
    return h('span', { class: `bd-used bl-bar ${level}` }, label ? h('span', { class: 'bd-pct' }, pct(share)) : null, h('span', { class: 'bd-track', 'aria-hidden': 'true' }, fill));
  }

  function byLine(v) {
    const { lines, pos } = filtered(v);
    const dupes = duplicatesOf(v);
    if (!v.lines.length) return h('div', { class: 'card empty', 'data-testid': 'bl-none' }, icon('target', { size: 28 }), h('div', null, t('bl.noneYear', { year: v.year })));
    const rows = [];
    for (const l of lines) {
      const id = l.id || '';
      const expanded = open.has(id) || check === 'noLine' || check === 'duplicates';
      const none = !l.id;
      const toggle = l.entries.length ? h('button', {
        type: 'button', class: 'bl-toggle', 'data-testid': 'bl-toggle', 'aria-expanded': String(expanded), 'aria-label': t(expanded ? 'bl.collapse' : 'bl.expand', { line: l.id || t('bl.noLine') }),
        onclick: () => { if (open.has(id)) open.delete(id); else open.add(id); render(); },
      }, icon(expanded ? 'chevronDown' : 'chevronRight', { size: 14 })) : h('span', { class: 'bl-toggle-gap' });
      rows.push(h('tr', {
        class: `bl-line-row${none ? ' none' : ''}${l.over ? ' over' : ''}`, 'data-testid': 'bl-line', 'data-id': id, 'data-over': l.over ? 'true' : null,
        'data-amount': String(l.amount), 'data-budget': l.budget == null ? '' : String(l.budget), 'data-left': l.left == null ? '' : String(l.left),
      },
      h('td', { class: 'bl-line-cell' }, toggle, h('b', null, l.id || t('bl.noLine'))),
      h('td', null, none ? t('bl.noLineText') : l.label || h('span', { class: 'muted' }, '—')),
      h('td', { class: 'num' }, String(l.pos)),
      h('td', { class: 'num' }, l.budget == null ? h('span', { class: 'muted' }, '—') : money(l.budget)),
      h('td', { class: `num ${l.over || none ? 'bad' : ''}`.trim() }, money(l.amount)),
      h('td', { class: 'num' }, dash(l.paid + l.invoiced)), h('td', { class: 'num' }, dash(l.accrued)), h('td', { class: 'num' }, dash(l.committed)),
      h('td', { class: `num bl-left ${l.left != null && l.left < 0 ? 'bad' : ''}`.trim(), 'data-testid': 'bl-left' },
        none ? (l.entries.length && check !== 'noLine' ? h('button', { type: 'button', class: 'link-btn', 'data-testid': 'bl-pick', 'data-tip': t('bl.pickTip'), onclick: () => { check = 'noLine'; render(); } },
          t('bl.pick'), ' ', icon('arrowRight', { size: 13 })) : null)
          : l.left == null ? h('span', { class: 'muted' }, '—') : h('span', { class: 'bl-left-wrap' }, money(l.left), l.budget ? bar(l.amount / l.budget) : null))));
      if (expanded) for (const e of l.entries.slice().sort((a, b) => b.amount - a.amount)) if (!pos || pos.has(e.poKey)) rows.push(poRow(e, dupes));
    }
    const T = v.totals;
    const sum = (f) => v.lines.reduce((n, l) => n + f(l), 0);
    return h('section', { class: 'card bl-card' },
      h('div', { class: 'table-scroll' }, h('table', { class: 'table compact bl-table', 'data-testid': 'bl-lines-table' },
        h('thead', null, h('tr', null, th('line'), th('description'), th('pos', 'num'), th('budget', 'num'), th('amount', 'num'), th('paidInvoiced', 'num'), th('accrued', 'num'),
          th('committed', 'num'), th('left', 'num'))),
        h('tbody', null, ...rows),
        check ? null : h('tfoot', null, h('tr', { 'data-testid': 'bl-total' }, h('td', null, t('bl.total')), h('td'), h('td', { class: 'num' }, String(T.pos)),
          h('td', { class: 'num' }, T.budget == null ? '—' : money(T.budget)), h('td', { class: 'num' }, money(T.amount)), h('td', { class: 'num' }, money(sum((l) => l.paid + l.invoiced))),
          h('td', { class: 'num' }, money(sum((l) => l.accrued))), h('td', { class: 'num' }, money(sum((l) => l.committed))), h('td', { class: 'num' }, T.left == null ? '—' : money(T.left)))))),
      h('p', { class: 'help bl-foot' }, t('bl.foot', { year: v.year })));
  }

  // ---------------------------------------------------------------- by category, by supplier, all POs

  function byCategory(v) {
    const rows = (bl.categories || []).filter((c) => !c.year || c.year === v.year);
    const onPos = new Map();
    for (const p of v.pos) onPos.set(p.category, (onPos.get(p.category) || 0) + p.amount);
    if (!rows.length) return h('div', { class: 'card empty', 'data-testid': 'bl-category-none' }, t('bl.categoryNone'));
    const sum = (f) => rows.reduce((n, r) => n + (Number(r[f]) || 0), 0);
    return h('section', { class: 'card bl-card' },
      h('div', { class: 'table-scroll' }, h('table', { class: 'table compact bl-table', 'data-testid': 'bl-category-table' },
        h('thead', null, h('tr', null, th('category'), th('budget', 'num'), th('vdocCommitted', 'num'), th('onPos', 'num'), th('toCommit', 'num'), th('used'))),
        h('tbody', null, ...rows.map((r) => h('tr', { 'data-testid': 'bl-category', 'data-category': r.category },
          h('td', null, h('b', null, r.category)), h('td', { class: 'num' }, money(r.budget)), h('td', { class: 'num' }, money(r.committed)),
          h('td', { class: 'num' }, money(onPos.get(r.category) || 0)), h('td', { class: `num ${r.toCommit < 0 ? 'bad' : ''}`.trim() }, money(r.toCommit)),
          h('td', null, r.budget ? bar(r.committed / r.budget, { label: true }) : null)))),
        h('tfoot', null, h('tr', null, h('td', null, t('bl.total')), h('td', { class: 'num' }, money(sum('budget'))), h('td', { class: 'num' }, money(sum('committed'))),
          h('td', { class: 'num' }, money(v.totals.amount)), h('td', { class: 'num' }, money(sum('toCommit'))), h('td'))))),
      h('p', { class: 'help bl-foot' }, t('bl.categoryFoot')));
  }

  function bySupplier(v) {
    const by = new Map();
    for (const p of v.pos) {
      const k = p.supplier || '';
      const s = by.get(k) || { supplier: k, pos: 0, amount: 0, paid: 0, accrued: 0, committed: 0 };
      s.pos += 1;
      s.amount += p.amount;
      s.paid += p.paid + p.invoiced;
      s.accrued += p.accrued;
      s.committed += p.committed;
      by.set(k, s);
    }
    const rows = [...by.values()].sort((a, b) => b.amount - a.amount);
    return h('section', { class: 'card bl-card' }, h('div', { class: 'table-scroll' }, h('table', { class: 'table compact bl-table', 'data-testid': 'bl-supplier-table' },
      h('thead', null, h('tr', null, th('supplier'), th('pos', 'num'), th('amount', 'num'), th('paidInvoiced', 'num'), th('accrued', 'num'), th('committed', 'num'))),
      h('tbody', null, ...rows.map((s) => h('tr', { 'data-testid': 'bl-supplier', 'data-supplier': s.supplier },
        h('td', null, h('b', null, s.supplier || t('bl.noSupplier'))), h('td', { class: 'num' }, String(s.pos)), h('td', { class: 'num' }, money(s.amount)),
        h('td', { class: 'num' }, dash(s.paid)), h('td', { class: 'num' }, dash(s.accrued)), h('td', { class: 'num' }, dash(s.committed))))))));
  }

  function allPos(v) {
    const pos = check ? checkPos(v, check) : null;
    const dupes = duplicatesOf(v);
    const list = v.pos.filter((p) => !pos || pos.has(p.poKey))
      .filter((p) => (check === 'over' ? p.lines.some((id) => v.checks.over.includes(id)) : check === 'noPo' ? false : true));
    const ids = (p) => p.lines.filter(Boolean);
    return h('section', { class: 'card bl-card' }, h('div', { class: 'table-scroll' }, h('table', { class: 'table compact bl-table', 'data-testid': 'bl-pos-table' },
      h('thead', null, h('tr', null, th('po'), th('company'), th('supplier'), th('label'), th('line'), th('amount', 'num'), th('paidInvoiced', 'num'), th('accrued', 'num'),
        th('committed', 'num'), th('ordered', 'num'), th('received', 'num'), th('period'))),
      h('tbody', null, ...list.map((p) => h('tr', { 'data-testid': 'bl-allpo', 'data-key': p.poKey, 'data-duplicate': dupes.has(p.poKey) ? 'true' : null },
        h('td', null, p.po), h('td', null, p.entity), h('td', null, p.supplier), h('td', null, p.label || h('span', { class: 'muted' }, '—')),
        h('td', null, ids(p).length ? ids(p).join(', ') : h('span', { class: 'bl-noline', 'data-tip': t(`bl.note.${p.note || 'noRef'}`) }, t('bl.noLine')),
          p.split ? h('span', { class: 'sub' }, t('bl.po.splitShort')) : null),
        h('td', { class: 'num' }, money(p.amount)), h('td', { class: 'num' }, dash(p.paid + p.invoiced)), h('td', { class: 'num' }, dash(p.accrued)), h('td', { class: 'num' }, dash(p.committed)),
        h('td', { class: 'num' }, p.known ? money(p.ordered) : '—'), h('td', { class: 'num' }, p.known ? money(p.received) : '—'),
        h('td', null, period(p.from, p.to))))))));
  }

  // ---------------------------------------------------------------- Update from VDoc

  const orgBudgets = () => org?.budgets || null;
  const linkOptions = () => ({ ordersApp: vdocSettings()?.ordersApp || '' });

  // Keeps the consultation chosen ({ path, title }): the one read from then on.
  async function keepConsultation({ path, title = '' }) {
    const kept = { path, title, at: Date.now() };
    await store.set(BUDGET_KEYS.consultation, kept);
    consultation = storedConsultation(kept, vdocOrigin, linkOptions());
    return consultation;
  }

  // The user's consultations in the organization's budget application (budgets.vdoc.app, 1.87): its index read (GET only),
  // signing in to VDoc first when needed. Resolves to readConsultations' answer, null when there is no such application,
  // or { status: 'not_connected' }.
  async function listConsultations() {
    const app = orgBudgets()?.vdoc?.app || '';
    if (!app || !ctx.vdoc?.enabled) return null;
    run = { step: 'consultations' };
    render();
    try {
      let res = await readConsultations(ctx.vdoc, app, linkOptions());
      if (res.status === 'signed_out' && ctx.connectVdoc) {
        run = { step: 'connecting' };
        if (!destroyed) render();
        if (!(await ctx.connectVdoc({ wait: true }))) return { status: 'not_connected' };
        res = await readConsultations(ctx.vdoc, app, linkOptions());
      }
      return res;
    } catch (err) {
      return { status: 'error', message: errorText(err) };
    } finally {
      run = null;
      if (!destroyed) render();
    }
  }

  // The consultation to read: the only one found is used and kept; one of several picked; none found (or the list not
  // read), its link asked for with the reason. `change`: the user asked to change it (always offered the choice).
  // Resolves to the consultation kept, or null.
  async function findConsultation({ change = false } = {}) {
    const found = await listConsultations();
    if (destroyed) return null;
    if (!found) return askLink();
    if (found.status === 'not_connected') {
      toast(t('bd.vdocNotConnected'), 'info', 8000);
      return null;
    }
    const items = found.status === 'ok' ? found.items : [];
    if (items.length === 1 && !change) return keepConsultation(items[0]);
    if (items.length) return pickConsultation(found);
    return askLink({ reason: found.status === 'ok' && found.readable ? 'none' : 'unreadable' });
  }

  // Change link: the consultation chosen again (from the list when the organization names its budget application), then
  // read when it is another one.
  async function changeConsultation() {
    if (run) return;
    const before = consultation?.docId || '';
    const next = await (orgBudgets()?.vdoc?.app && ctx.vdoc?.enabled ? findConsultation({ change: true }) : askLink());
    if (destroyed) return;
    render();
    if (next && next.docId !== before) await update();
  }

  // One of the user's consultations, picked by its title (newest first; the one in use chosen): resolves to the one
  // kept, or null. Its link can be pasted instead.
  function pickConsultation({ items, total }) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (value) => { if (!done) { done = true; resolve(value); } };
      const initial = items.find((c) => c.docId === consultation?.docId)?.docId || items[0].docId;
      let current = initial;
      const rows = items.map((c) => {
        const input = h('input', { type: 'radio', name: 'bl-pick', value: c.docId, checked: c.docId === initial, autofocus: c.docId === initial || null, 'data-testid': `bl-pick-${c.docId}` });
        const row = h('label', { class: `split-option${c.docId === initial ? ' on' : ''}`, 'data-value': c.docId }, input,
          h('span', { class: 'opt-text' }, h('b', null, c.title || t('bl.consultationNoTitle')),
            c.date ? h('span', { class: 'help' }, t('bl.pick.created', { date: displayDate(c.date, lang) })) : null));
        input.addEventListener('change', () => {
          current = c.docId;
          for (const r of rows) r.classList.toggle('on', r.dataset.value === current);
        });
        input.addEventListener('dblclick', () => use.click());
        return row;
      });
      const use = h('button', {
        type: 'button', class: 'btn primary', 'data-testid': 'bl-pick-use',
        onclick: async () => {
          const chosen = items.find((c) => c.docId === current);
          if (!chosen) return;
          const same = consultation?.docId === chosen.docId;
          finish(same ? consultation : await keepConsultation(chosen));
          m.close();
        },
      }, icon('check', { size: 15 }), t('bl.pick.use'));
      const paste = h('button', {
        type: 'button', class: 'link-btn', 'data-testid': 'bl-pick-paste',
        onclick: () => { const next = askLink(); finish(next); m.close(); },
      }, t('bl.pick.paste'));
      const m = openModal({
        title: t('bl.pick.title'), testId: 'bl-pick-dialog', onClose: () => finish(null),
        content: h('div', { class: 'stack' },
          h('p', null, tn('bl.pick.text', items.length)),
          h('div', { class: 'rn-options bl-picks', role: 'radiogroup', 'aria-label': t('bl.pick.title') }, ...rows),
          total > items.length ? h('p', { class: 'help', 'data-testid': 'bl-pick-more' }, t('bl.pick.more', { shown: items.length, total })) : null,
          h('p', { class: 'help' }, t('bl.pick.other'), ' ', paste)),
        footer: [h('button', { type: 'button', class: 'btn', 'data-testid': 'bl-pick-cancel', onclick: () => m.close() }, t('g.cancel')), use],
      });
    });
  }

  // The consultation's link, asked for once (or to change it): resolves to the link kept, or null. `reason`: why it is
  // asked for although the organization names its budget application ('none' found, or the list 'unreadable').
  function askLink({ reason = '' } = {}) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (value) => { if (!done) { done = true; resolve(value); } };
      const input = h('input', {
        class: 'input', id: 'bl-link-input', type: 'url', 'data-testid': 'bl-link-input', autocomplete: 'off', spellcheck: 'false', autofocus: true,
        placeholder: 'https://…/vdoc/easysite/workplace/…/edit-document/…', value: consultation ? `${vdocOrigin}${consultation.path}` : '',
      });
      input.setAttribute('aria-describedby', 'bl-link-help');
      const problem = h('p', { class: 'field-error', 'data-testid': 'bl-link-problem', hidden: true, role: 'alert' });
      const demoNote = h('p', { class: 'help', 'data-testid': 'bl-link-demo', hidden: true });
      if (ctx.demo) {
        import('../lib/demo/vdoc-budget.js').then((demo) => {
          const url = `${vdocOrigin}${demo.BUDGET_PLUGIN}`;
          demoNote.hidden = false;
          demoNote.replaceChildren(t('bl.link.demo'), ' ', h('button', { type: 'button', class: 'link-btn', 'data-testid': 'bl-link-use-demo', onclick: () => { input.value = url; input.focus(); } }, t('bl.link.useDemo')));
        }).catch(() => {});
      }
      const save = h('button', {
        type: 'button', class: 'btn primary', 'data-testid': 'bl-link-save',
        onclick: async () => {
          const got = consultationLinkOf(input.value, vdocOrigin, linkOptions());
          problem.hidden = !got.problem;
          if (got.problem) {
            problem.textContent = t(`bl.link.problem.${got.problem}`);
            input.setAttribute('aria-invalid', 'true');
            return;
          }
          const kept = { path: got.link.path, title: consultation?.path === got.link.path ? consultation.title : '', at: Date.now() };
          await store.set(BUDGET_KEYS.consultation, kept);
          consultation = storedConsultation(kept, vdocOrigin, linkOptions());
          finish(consultation);
          m.close();
        },
      }, icon('save', { size: 15 }), t('bl.link.save'));
      const m = openModal({
        title: t('bl.link.title'), testId: 'bl-link-dialog', onClose: () => finish(null),
        content: h('div', { class: 'stack' },
          reason ? h('p', { class: 'banner info', 'data-testid': 'bl-link-reason', role: 'status' }, t(`bl.link.reason.${reason}`)) : null,
          h('p', { id: 'bl-link-help' }, t('bl.link.text')),
          h('ol', { class: 'bl-steps' }, h('li', null, t('bl.link.step1')), h('li', null, t('bl.link.step2')), h('li', null, t('bl.link.step3'))),
          h('div', { class: 'field' }, h('label', { for: 'bl-link-input' }, t('bl.link.label')), input), demoNote, problem,
          h('p', { class: 'help' }, t('bl.link.privacy'))),
        footer: [h('button', { type: 'button', class: 'btn', 'data-testid': 'bl-link-cancel', onclick: () => m.close() }, t('g.cancel')), save],
      });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save.click(); } });
    });
  }

  // Reads the consultation (signing in to VDoc first when needed, in the background), keeps it, then reads the lines of
  // the POs it names that PO Boost does not know yet.
  async function update() {
    if (run) return;
    if (!ctx.vdoc?.enabled) {
      toast(t('bl.vdocOff'), 'info', 8000);
      return;
    }
    let link = consultation;
    if (!link) {
      link = await findConsultation();
      if (!link || destroyed || run) return;
    }
    run = { step: 'page' };
    render();
    try {
      const options = { scope: orgBudgets()?.vdoc?.scope || '', commands: orgBudgets()?.vdoc || {}, onStep: (step) => { run = { step }; if (!destroyed) render(); } };
      let res = await readConsultation(ctx.vdoc, link, options);
      if (res.status === 'signed_out' && ctx.connectVdoc) {
        run = { step: 'connecting' };
        if (!destroyed) render();
        if (!(await ctx.connectVdoc({ wait: true }))) {
          toast(t('bd.vdocNotConnected'), 'info', 8000);
          return;
        }
        res = await readConsultation(ctx.vdoc, link, options);
      }
      if (res.status !== 'ok') {
        const why = res.reason === 'scope' ? t('bl.err.scope') : res.status === 'signed_out' ? t('bd.vdocNotConnected') : res.i18n || res.message ? errorText(res) : t('bl.err.read');
        toast(why, 'bad', 10000);
        return;
      }
      const kept = ledgerForStore(res);
      await store.set(BUDGET_KEYS.ledger, kept);
      // Kept where VDoc's own link led (the document in its application): read directly next time.
      const title = res.page?.title || '';
      const linkKept = { path: consultationLinkOf(`${vdocOrigin}${res.path}`, vdocOrigin, linkOptions()).link?.path || link.path, title, at: Date.now() };
      await store.set(BUDGET_KEYS.consultation, linkKept);
      consultation = storedConsultation(linkKept, vdocOrigin, linkOptions());
      bl = storedLedger(kept);
      if (!year || !bl.years[year]) year = defaultYear(bl, thisYear());
      render();
      const lines = await readLines(bl);
      await load();
      const v = view();
      const said = [tn('bl.done', v?.totals.pos || 0, { year: v?.year || year })];
      if (lines?.signedOut) said.push(t('bl.linesSignedOut'));
      else if (lines?.stopped) said.push(t('bl.linesStopped'));
      else if (lines?.left) said.push(tn('bl.linesLeft', lines.left));
      toast(said.join(' '), lines?.signedOut || lines?.stopped ? 'info' : 'ok', 8000);
    } catch (err) {
      toast(errorText(err), 'bad', 8000);
    } finally {
      run = null;
      stopper = null;
      if (!destroyed) render();
    }
  }

  // The lines of the ledger's POs not read yet (or long ago), from Talentia, one at a time (lib/po-lines-export.js: those
  // a PO page or an export kept are reused); those its lists do not hold are said so. Signed out of Talentia: none read.
  async function readLines(current) {
    const signedIn = ctx.service.state.status === 'connected';
    if (signedIn) await readFullList(ctx);
    const have = await store.get(BUDGET_KEYS.poLines, null);
    const { keys, left } = poLinesToRead(current, have);
    if (!keys.length) return { left };
    if (!signedIn) return { signedOut: true, left };
    const orders = listed();
    const items = keys.map((key) => {
      const [company, number] = split(key);
      const o = orders.get(key);
      return { key, order: o || { company, number }, readable: !!o?.id };
    });
    stopper = new AbortController();
    run = { step: 'lines', done: 0, total: items.filter((it) => it.readable).length };
    render();
    const got = await collectOrderLines({
      service: ctx.service, items, busy: () => !!ctx.sending || ctx.attaching > 0, signal: stopper.signal,
      onProgress: ({ done, toRead, order }) => {
        run = { step: 'lines', done, total: toRead, po: order?.number || '' };
        if (!destroyed) render();
      },
    });
    const labels = new Map(items.filter((it) => it.order?.description).map((it) => [it.key, it.order.description]));
    await store.update(BUDGET_KEYS.poLines, (v) => withPoLines(v, got.lines, { labels }), null);
    const signedOut = [...got.lines.values()].some((x) => x.missing === 'signedOut');
    return { stopped: got.stopped && !signedOut, signedOut, left };
  }

  // ---------------------------------------------------------------- Import my budget file…

  function importDialog() {
    const fileInput = h('input', {
      type: 'file', id: 'bl-file-input', class: 'input', 'data-testid': 'bl-file-input',
      accept: '.csv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const area = h('div', { class: 'stack bl-import-area' });
    const problem = h('p', { class: 'field-error', 'data-testid': 'bl-import-problem', hidden: true, role: 'alert' });
    let table = null;
    let name = '';
    let maps = null;
    const years = [...new Set([...Object.keys(bl?.years || {}), String(thisYear())])].sort().reverse();
    const yearSelect = h('select', { class: 'input', id: 'bl-map-year', 'data-testid': 'bl-map-year' }, ...years.map((y) => h('option', { value: y }, y)));
    yearSelect.value = file?.year || year || String(thisYear());
    const select = (id, label, optional) => {
      const el = h('select', { class: 'input', id: `bl-map-${id}`, 'data-testid': `bl-map-${id}`, onchange: () => preview() },
        ...(optional ? [h('option', { value: '' }, t('bl.imp.noColumn'))] : []), ...(table?.headers || []).map((x, i) => h('option', { value: String(i) }, x)));
      return { el, field: h('div', { class: 'field' }, h('label', { for: `bl-map-${id}` }, label), el) };
    };
    const summary = h('div', { 'data-testid': 'bl-import-preview', class: 'bl-import-preview', 'aria-live': 'polite' });
    const save = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'bl-import-save', disabled: true, onclick: () => keep() }, icon('save', { size: 15 }), t('bl.imp.save'));
    const column = (el) => (el.value === '' ? null : Number(el.value));
    const mapping = () => ({ line: column(maps.line.el), amount: column(maps.amount.el), label: column(maps.label.el) });
    function preview() {
      const got = budgetFromTable(table, mapping());
      save.disabled = !got.lines.length;
      const total = got.lines.reduce((n, l) => n + l.amount, 0);
      summary.replaceChildren(
        h('p', { 'data-testid': 'bl-import-count' }, tn('bl.imp.found', got.lines.length, { total: money(total) }), got.skipped ? ` ${tn('bl.imp.skipped', got.skipped)}` : '',
          got.merged ? ` ${tn('bl.imp.merged', got.merged)}` : ''),
        got.lines.length ? h('table', { class: 'table compact' }, h('thead', null, h('tr', null, h('th', null, t('bl.col.line')), h('th', null, t('bl.col.description')), h('th', { class: 'num' }, t('bl.col.budget')))),
          h('tbody', null, ...got.lines.slice(0, 5).map((l) => h('tr', null, h('td', null, l.id), h('td', null, l.label), h('td', { class: 'num' }, money(l.amount)))))) : null);
    }
    fileInput.addEventListener('change', async () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      problem.hidden = true;
      try {
        if (f.size > 5 * 1024 * 1024) throw Object.assign(new Error('too large'), { code: 'tooLarge' });
        table = await readBudgetFile(new Uint8Array(await f.arrayBuffer()));
        name = f.name;
      } catch (err) {
        table = null;
        problem.hidden = false;
        problem.textContent = t(err?.code === 'tooLarge' ? 'bl.imp.tooLarge' : 'bl.imp.unreadable');
        area.replaceChildren();
        save.disabled = true;
        return;
      }
      maps = { line: select('line', t('bl.imp.lineColumn')), amount: select('amount', t('bl.imp.amountColumn')), label: select('label', t('bl.imp.labelColumn'), true) };
      const guess = guessMapping(table, ref);
      maps.line.el.value = String(guess.line ?? 0);
      maps.amount.el.value = String(guess.amount ?? Math.min(1, table.headers.length - 1));
      maps.label.el.value = guess.label == null ? '' : String(guess.label);
      area.replaceChildren(h('p', { class: 'help' }, t('bl.imp.mapHelp')), h('div', { class: 'bl-map' }, maps.line.field, maps.amount.field, maps.label.field,
        h('div', { class: 'field' }, h('label', { for: 'bl-map-year' }, t('bl.imp.year')), yearSelect)), summary);
      preview();
    });
    async function keep() {
      const value = budgetFileOf({ name, year: yearSelect.value, lines: budgetFromTable(table, mapping()).lines });
      if (!value) return;
      await store.set(BUDGET_KEYS.file, value);
      m.close();
      toast(tn('bl.imp.saved', value.lines.length, { name }));
      await load();
    }
    const remove = file ? h('button', {
      type: 'button', class: 'btn ghost', 'data-testid': 'bl-import-remove',
      onclick: async () => {
        if (!(await confirmDialog({ title: t('bl.imp.removeTitle'), text: t('bl.imp.removeText', { name: file.name || '—' }), confirmLabel: t('bd.delete'), danger: true }))) return;
        await store.set(BUDGET_KEYS.file, null);
        m.close();
        await load();
      },
    }, icon('trash', { size: 15 }), t('bl.imp.remove')) : null;
    const m = openModal({
      title: t('bl.imp.title'), testId: 'bl-import-dialog', size: 'lg',
      content: h('div', { class: 'stack' },
        h('p', null, t('bl.imp.text')),
        file ? h('p', { class: 'help', 'data-testid': 'bl-import-current' }, tn('bl.imp.current', file.lines.length, { name: file.name || '—', year: file.year || '—' })) : null,
        h('div', { class: 'field' }, h('label', { for: 'bl-file-input' }, t('bl.imp.file')), fileInput), problem, area,
        h('p', { class: 'help' }, t('bl.imp.privacy'))),
      footer: [remove, h('button', { type: 'button', class: 'btn', 'data-testid': 'bl-import-cancel', onclick: () => m.close() }, t('g.cancel')), save],
    });
  }

  // ---------------------------------------------------------------- the user's own budget lines (1.22)

  function scopeText(line) {
    if (line.dim === 'all') return t('bd.scope.all');
    const names = line.values.map((v) => (line.dim === 'supplier' ? supplierName(v) : v));
    return t('bd.scopeOf', { dim: t(`ana.g.${line.dim}`), list: `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` +${names.length - 3}` : ''}` });
  }
  const supplierName = (code) => facts().find((x) => x.supplierCode === code)?.supplier || code;

  const usedBar = (share, level, testId) => {
    const fill = h('span', { class: 'bd-fill' });
    fill.style.width = `${Math.min(100, Math.max(0, share * 100))}%`;
    return h('div', { class: `bd-used ${level}`, 'data-testid': testId }, h('span', { class: 'bd-pct' }, pct(share)), h('span', { class: 'bd-track', 'aria-hidden': 'true' }, fill));
  };

  function linesCard(lines) {
    const options = { fyStart: prefs().fyStart, today: todayIso(), alertPct: prefs().alertPct };
    const all = facts();
    const uses = lines.map((l) => budgetForecast(l, all, options)).sort((a, b) => b.line.fy - a.line.fy || b.share - a.share);
    const drill = (u, what, list, measure) => openPoDrill(ctx, {
      title: `${u.line.name} · ${what}`, facts: list, measure, ledger, note: `${scopeText(u.line)} · ${fyName(u.line.fy)}`, exportName: `${t('bd.title')} - ${u.line.name}`,
    });
    const figure = (u, testId, what, list, measure, value) => h('button', {
      type: 'button', class: 'cell-link', 'data-testid': testId, 'aria-label': t('drill.open', { what: `${u.line.name}, ${what}` }), onclick: () => drill(u, what, list, measure),
    }, value);
    const method = (u) => t('bd.fc.method', {
      received: displayMoney(u.received, lang), gone: pct(u.year.timeShare), share: pct(u.paceShare), pace: displayMoney(u.pace, lang), beyond: displayMoney(u.beyond, lang),
      projection: displayMoney(u.projection, lang), budget: displayMoney(u.line.amount, lang),
    });
    const body = uses.length
      ? h('div', { class: 'table-scroll' }, h('table', { class: 'table compact bd-table', 'data-testid': 'bd-lines-table' },
        h('thead', null, h('tr', null, h('th', null, t('bd.col.line')), h('th', null, t('bd.col.fy')), h('th', { class: 'num' }, t('bd.col.budget')),
          h('th', { class: 'num' }, t('bd.col.committed')), h('th', { class: 'num' }, t('bd.col.pending')), h('th', { class: 'num' }, t('bd.col.remaining')),
          h('th', null, t('bd.col.used')), h('th', { class: 'num', title: t('bd.fc.how') }, t('bd.col.forecast')),
          h('th', { class: 'actions' }, h('span', { class: 'sr-only' }, t('or.col.actions'))))),
        h('tbody', null, ...uses.map((u) => h('tr', { 'data-testid': 'bd-line', 'data-id': u.line.id, 'data-level': u.level },
          h('td', null, h('b', null, u.line.name), h('span', { class: 'sub' }, scopeText(u.line)),
            h('span', { class: 'sub' }, u.line.pending ? t('bd.withPending') : t('bd.approvedOnly'))),
          h('td', null, fyName(u.line.fy), h('span', { class: 'sub' }, t('bd.timeGone', { pct: pct(u.year.timeShare) }))),
          h('td', { class: 'num' }, big(u.line.amount)),
          h('td', { class: 'num', 'data-testid': 'bd-committed', title: tn('ov.k.pos', u.count) },
            u.approved.length ? figure(u, 'bd-committed-open', t('bd.col.committed'), u.approved, 'ordered', big(u.ordered)) : big(u.ordered)),
          h('td', { class: 'num' }, u.pending ? figure(u, 'bd-pending-open', t('bd.col.pending'), u.awaiting, 'approval', big(u.pending)) : h('span', { class: 'muted' }, '—')),
          h('td', { class: `num ${u.remaining < 0 ? 'bad' : ''}` }, big(u.remaining)),
          h('td', null, usedBar(u.share, u.level, 'bd-used')),
          h('td', { class: 'num bd-forecast', 'data-testid': 'bd-forecast', 'data-risk': u.risk, 'data-projection': String(u.projection), 'data-tip': method(u) },
            big(u.projection), h('span', { class: 'sub' }, pct(u.projectedShare)), h('span', { class: 'sr-only' }, ` (${method(u)})`),
            u.risk !== 'ok' ? h('span', { class: `ov-fc-risk ${u.risk}`, 'data-testid': 'bd-forecast-risk' }, t(`ov.fc.risk.${u.risk}`)) : null),
          h('td', { class: 'actions' },
            h('button', { type: 'button', class: 'btn ghost sm icon-only', title: t('bd.edit'), 'aria-label': t('bd.editLine', { name: u.line.name }), 'data-testid': 'bd-edit', onclick: () => editLine(u.line) }, icon('edit', { size: 15 })),
            h('button', {
              type: 'button', class: 'btn ghost sm icon-only', title: t('bd.delete'), 'aria-label': t('bd.deleteLine', { name: u.line.name }), 'data-testid': 'bd-delete',
              onclick: async () => {
                if (!(await confirmDialog({ title: t('bd.deleteTitle'), text: t('bd.deleteText', { name: u.line.name }), confirmLabel: t('bd.delete'), danger: true }))) return;
                await store.update(store.KEYS.budgets, (v) => withBudgetLine(v, null, { id: u.line.id }), null);
                toast(t('bd.deleted', { name: u.line.name }));
              },
            }, icon('trash', { size: 15 }))))))))
      : h('div', { class: 'empty', 'data-testid': 'bd-none' }, icon('target', { size: 32 }), h('div', null, t('bd.none')));
    return h('section', { class: 'card ov-card', 'data-testid': 'bd-lines' },
      h('div', { class: 'ov-card-head' }, h('h3', null, icon('target'), t('bl.mine.title')),
        h('div', { class: 'bl-card-actions' },
          isOn(ctx.settings, 'reports') && lines.length ? exportButton(ctx, {
            testId: 'bd-export', companies: ctx.financePicks,
            build: () => ({
              name: t('rp.budgets.file'),
              tables: [reportTable('budgets', { budgetFacts: facts(), lines, fyStart: prefs().fyStart, alertPct: prefs().alertPct, today: todayIso() })],
            }),
          }) : null,
          h('button', { type: 'button', class: 'btn sm', 'data-testid': 'bd-new', disabled: lines.length >= BUDGET_LIMITS.lines, onclick: () => editLine(null) },
            icon('plus', { size: 15 }), t('bd.new')))),
      h('p', { class: 'help' }, t('bl.mine.help', { pct: pct(prefs().alertPct / 100) })), body);
  }

  // The budgets VDoc showed on POs' pages (1.22), as last seen: VDoc's own figures, under By category.
  function vdocCard() {
    const rows = vdocBudgetsOf(vdoc);
    if (!rows.length) return null;
    const companies = new Set(rows.map((r) => r.company)).size > 1;
    const level = (r) => (r.usedPct == null ? 'ok' : r.usedPct > 100 ? 'over' : r.usedPct >= prefs().alertPct ? 'alert' : 'ok');
    return h('section', { class: 'card ov-card', 'data-testid': 'bd-vdoc' },
      h('div', { class: 'ov-card-head' }, h('h3', null, icon('building'), t('bl.seen.title'))),
      h('p', { class: 'help' }, t('bl.seen.help')),
      h('div', { class: 'table-scroll' }, h('table', { class: 'table compact bd-table', 'data-testid': 'bd-vdoc-table' },
        h('thead', null, h('tr', null, h('th', null, t('bd.col.vdocName')), h('th', null, t('bd.col.vdocYear')), h('th', { class: 'num' }, t('bd.col.budget')), h('th', { class: 'num' }, t('bd.col.vdocCommitted')),
          h('th', null, t('bd.col.used')), h('th', { class: 'num' }, t('bd.col.available')), h('th', null, t('bd.col.seen')))),
        h('tbody', null, ...rows.map((r) => h('tr', { 'data-testid': 'bd-vdoc-row', 'data-level': level(r), 'data-year': String(r.year) },
          h('td', null, h('b', null, r.name), h('span', { class: 'sub' }, t(`bd.kind.${r.kind}`))),
          h('td', null, String(r.year), companies && r.company ? h('span', { class: 'sub', title: r.companyName || null }, r.company) : null),
          h('td', { class: 'num' }, big(r.budget)), h('td', { class: 'num' }, big(r.committed)),
          h('td', null, r.usedPct == null ? '—' : usedBar(r.usedPct / 100, level(r), 'bd-vdoc-used')),
          h('td', { class: `num ${r.available != null && r.available < 0 ? 'bad' : ''}` }, r.available == null ? '—' : big(r.available)),
          h('td', null, displayDate(todayIso(new Date(r.at)), lang), r.po ? h('span', { class: 'sub' }, t('bd.seenOn', { po: r.po })) : null)))))));
  }

  // A line, new or changed: its name, fiscal year, amount, the POs it covers (all, or the chosen ones of a kind Talentia's
  // lists showed), and whether POs awaiting approval count.
  function editLine(line) {
    const fy = thisYear();
    const all = facts();
    let dim = line?.dim || 'all';
    const chosen = new Set(line?.values || []);
    const name = h('input', { class: 'input', id: 'bd-name', 'data-testid': 'bd-name', maxlength: String(BUDGET_LIMITS.name), value: line?.name || '', autofocus: true });
    const yearSel = h('select', { class: 'input', id: 'bd-fy', 'data-testid': 'bd-fy' },
      ...[fy - 1, fy, fy + 1].map((y) => h('option', { value: String(y) }, fyName(y))));
    yearSel.value = String(line?.fy || fy);
    const amount = h('input', { class: 'input money-input', id: 'bd-amount', 'data-testid': 'bd-amount', inputmode: 'decimal', value: line ? String(line.amount) : '' });
    const pending = h('input', { type: 'checkbox', 'data-testid': 'bd-pending', checked: line ? line.pending : true });
    const dimSelect = h('select', { class: 'input', id: 'bd-dim', 'data-testid': 'bd-dim', onchange: (e) => { dim = e.target.value; chosen.clear(); drawValues(); } },
      ...BUDGET_DIMS.map((d) => h('option', { value: d }, d === 'all' ? t('bd.scope.all') : t(`ana.g.${d}`))));
    dimSelect.value = dim;
    const valuesBox = h('div', { class: 'bd-values', 'data-testid': 'bd-values' });
    const problem = h('p', { class: 'field-error', 'data-testid': 'bd-problem', hidden: true });
    function drawValues() {
      if (dim === 'all') return valuesBox.replaceChildren(h('p', { class: 'help' }, t('bd.allHelp')));
      const groups = groupBy(all, dim).filter((g) => g.key).slice(0, BUDGET_LIMITS.values);
      for (const v of chosen) if (!groups.some((g) => g.key === v)) groups.push({ key: v, label: v, total: 0 });
      if (!groups.length) return valuesBox.replaceChildren(h('p', { class: 'help' }, t('bd.noValues')));
      return valuesBox.replaceChildren(...groups.map((g) => h('label', { class: 'bd-value' },
        h('input', { type: 'checkbox', value: g.key, checked: chosen.has(g.key), 'data-testid': 'bd-value', onchange: (e) => (e.target.checked ? chosen.add(g.key) : chosen.delete(g.key)) }),
        h('span', null, dim === 'supplier' ? g.label || g.key : g.key), g.total ? h('span', { class: 'sub' }, big(g.total)) : null)));
    }
    drawValues();
    const saveBtn = h('button', {
      type: 'button', class: 'btn primary', 'data-testid': 'bd-save',
      onclick: async () => {
        const value = parseUserNumber(amount.value, lang);
        const why = !name.value.trim() ? 'name' : !(value > 0) ? 'amount' : dim !== 'all' && !chosen.size ? 'values' : null;
        problem.hidden = !why;
        if (why) {
          problem.textContent = t(`bd.problem.${why}`);
          return;
        }
        const next = { ...(line || {}), name: name.value, fy: Number(yearSel.value), amount: value, dim, values: [...chosen], pending: pending.checked };
        await store.update(store.KEYS.budgets, (v) => withBudgetLine(v, next, { id: line?.id }), null);
        m.close();
        toast(t(line ? 'bd.saved' : 'bd.added', { name: name.value.trim() }));
      },
    }, icon('save', { size: 16 }), t('bd.save'));
    const field = (id, label, control, help) => h('div', { class: 'field' }, h('label', { for: id }, label), control, help ? h('div', { class: 'help' }, help) : null);
    const m = openModal({
      title: t(line ? 'bd.editTitle' : 'bd.newTitle'), testId: 'bd-editor',
      content: h('div', { class: 'stack bd-form' },
        field('bd-name', t('bd.name'), name),
        h('div', { class: 'bd-row' }, field('bd-fy', t('bd.fy'), yearSel), field('bd-amount', t('bd.amount'), amount)),
        field('bd-dim', t('bd.dim'), dimSelect), valuesBox,
        h('label', { class: 'pref-check' }, pending, h('span', null, h('b', null, t('bd.pending')), h('span', { class: 'help' }, t('bd.pendingHelp')))),
        problem),
      footer: [h('button', { type: 'button', class: 'btn', 'data-testid': 'bd-cancel', onclick: () => m.close() }, t('g.cancel')), saveBtn],
    });
  }

  // ---------------------------------------------------------------- loading

  async function load() {
    const my = ++seq;
    const [l, b, v, led, con, lines, f] = await Promise.all([store.get(store.KEYS.ledger, null), store.get(store.KEYS.budgets, null), store.get(store.KEYS.vdocBudgets, null),
      store.get(BUDGET_KEYS.ledger, null), store.get(BUDGET_KEYS.consultation, null), store.get(BUDGET_KEYS.poLines, null), store.get(BUDGET_KEYS.file, null)]);
    if (my !== seq || destroyed) return;
    [ledger, stored, vdoc] = [l, b, v];
    bl = storedLedger(led);
    consultation = vdocOrigin ? storedConsultation(con, vdocOrigin, linkOptions()) : null;
    poLines = poLinesOf(lines);
    file = storedBudgetFile(f);
    if (bl && (!year || !bl.years[year])) year = defaultYear(bl, thisYear());
    loaded = true;
    render();
  }

  // The services offering their tree: asked once a page, as the organization's settings and their manifests say.
  async function loadServices() {
    const list = await hierarchyServices(ctx).catch(() => []);
    if (destroyed || !list.length) return;
    hyServices = list;
    render();
  }

  ctx.onLedgerChange = load;
  ctx.onOrdersChange = () => { render(); hy?.redraw(); };
  ctx.onSessionChange = render;
  // Another tab updated from VDoc or imported a budget file: read again.
  const stopWatching = store.onChange((changes) => {
    if (Object.values(BUDGET_KEYS).some((k) => changes[k]) && !run) load();
  });
  // VDoc connected or signed out elsewhere: the button says what it can do.
  let vdocStatus = ctx.vdoc?.state.status;
  const onVdocChange = () => {
    if (ctx.vdoc.state.status === vdocStatus) return;
    vdocStatus = ctx.vdoc.state.status;
    if (!run) render();
  };
  ctx.vdoc?.addEventListener('change', onVdocChange);
  render();
  load();
  loadServices();
  return {
    destroy() {
      destroyed = true;
      hy?.dispose();
      stopper?.abort();
      stopWatching?.();
      ctx.vdoc?.removeEventListener('change', onVdocChange);
      ctx.onLedgerChange = null;
      ctx.onOrdersChange = null;
      ctx.onSessionChange = null;
    },
  };
}
