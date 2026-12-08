import { h, icon, keepFocus } from '../ui/dom.js';
import { toast, confirmDialog, busyClick, progressPanel, connectPanel, copyText, attachMenu, menuItem, dataWait } from '../ui/components.js';
import { rowMenu, rowOpener, followRowMenu } from '../ui/row-menu.js';
import { poMenu, managedItem } from '../ui/po-actions.js';
import { t, tn, getLanguage, relativeTime, errorText } from '../lib/i18n.js';
import { draftTotal, cloneAsNewDraft, isEmptyDraft, copiedFromOrder } from '../lib/model.js';
import { displayMoney, displayDate, todayIso } from '../lib/format.js';
import * as store from '../lib/store.js';
import { Phase, UNSAFE_TO_RESEND } from '../lib/talentia/service.js';
import { matchSentRecords } from '../lib/lifecycle.js';
import { STAGES, STAGE_FILTERS, STAGE_COLUMNS, stageOf, filtersOf, closedFiltersOf, routeOf, closedEntries, closedKey, orderFromLedger, closedLife, columnsOf, closedEntryOf } from '../lib/stages.js';
import { financeOf, periodRange, PERIODS } from '../lib/insights.js';
import { hrefOf, isOn } from '../lib/features.js';
import { checkJournalStatus } from './review.js';
import { openPoDetails } from './po-details.js';
import { openReceiptDialog, receivable, afterReceipt } from '../ui/receipt.js';
import { renderVdocChip, renderVdocBanner } from '../ui/approval.js';
import { updateLifecycleCells, lifeOf, phaseText } from '../ui/lifecycle.js';
import { COLUMNS, columnHeader, sortsOf, actionsHeader, columnsDialog } from '../ui/po-columns.js';
import { saveTables } from '../ui/exports.js';
import { exportOrdersDialog } from '../ui/po-export.js';
import { poTables } from '../lib/reports.js';
import { createSorter } from '../ui/sort.js';
import { savedPeriodOf } from '../ui/pace.js';
import { renewalsOf, renewOrder, renewItem, periodOfOrder } from '../ui/renew.js';
import { markFilters, storedFilters, saveFilters, filtering, toggleFavorite, coveredFilter } from '../ui/marks.js';
import { marksOf, emptyMarks, isFollowed, isFavorite, isManaged, matchesMarks, tagsOfOrder, markKey } from '../lib/marks.js';
import { monthsOfOrder } from '../lib/receipt-months.js';
import { poSummary } from '../lib/po-text.js';
import { bulkBar } from '../ui/bulk.js';
import { openBatchReceipt } from '../ui/receipt-batch.js';
import { coveringOf, coveredFor, colleaguesOf, withCovering, coveredPeople, matchesWhose } from '../lib/cover.js';
import { poKey, orderKey } from '../lib/po-key.js';

// Purchase orders (1.24): every PO in one place, by stage (lib/stages.js), each stage showing what matters there.
//   Drafts       started in PO Boost, not sent yet (this browser)
//   In approval  until the supplier has the PO: being entered, VDoc's approval levels, the supplier e-mail; sends PO
//                Boost could not confirm
//   Active       approved and with the supplier: receipts, month by month ("Receive" on each)
//   Closed       received in full or closed: Talentia's full list (its "Tous", 1.65: its POs received in full and closed
//                ones), what its lists said of others before they stopped showing them (the ledger), and sends they do
//                not show
//   All          every PO but drafts, those of Talentia's full list included
// Talentia is the truth for the POs it lists; Drafts and Closed come from this browser too, and show signed out.
// The address says the stage and its quick filter (#orders?stage=active&filter=due); those of earlier versions
// (?show=…, ?tab=local, #receipts) open the matching stage. Closed and All show the POs of one period (1.65: by their
// date, kept for this browser tab).
export function renderOrders(ctx, root) {
  const service = ctx.service;
  const lang = getLanguage();
  const on = (id) => isOn(ctx.settings, id);
  let { stage, filter: quick } = routeOf(ctx.routeParams, sessionStorage.getItem('orders.stage') || 'active');
  // A PO the address asks to open (?po=…, quick search, 1.33): opened once its row is there, then left out of the address.
  let openPo = /^\d{1,12}$/.test(ctx.routeParams?.get('po') || '') ? ctx.routeParams.get('po') : null;
  // Mine (and the ones followed) or everyone's: for this browser tab once changed; else as Settings & help says.
  const keptScope = sessionStorage.getItem('orders.scope') || (sessionStorage.getItem('orders.colleagues') === '1' ? 'all' : null);
  let scope = keptScope === 'all' || keptScope === 'mine' ? keptScope : ctx.settings.colleagues === true ? 'all' : 'mine';
  let period = PERIODS.includes(sessionStorage.getItem('orders.period')) ? sessionStorage.getItem('orders.period') : 'all';
  let search = '';
  let loading = false;
  let destroyed = false;
  let local = null;
  // Show only favorites and/or some tags, the POs managed, those of some colleagues covered for (kept for this browser tab).
  let marksFilter = null;
  let renderSeq = 0;
  // When renderAll last began reading the browser's data (performance.now()).
  let readAt = 0;
  // POs whose approval the page shows (asked to VDoc after each render), and whether the next ask is forced.
  let shownPos = [];
  let forceVdoc = false;
  // The rows drawn last (for Export), and what decided each PO's stage (VDoc changing it redraws the page).
  let shownRows = [];
  let stagesSeen = '';
  // Every row the page can show, and what they were built from: kept while only how they are shown changes (the search,
  // a quick filter, the stage, the order), built again once anything they come from does (1.64.1).
  let built = null;
  // The rows ticked (their keys), and the last one ticked or unticked (Shift extends from it). A new stage starts with
  // none; rows the list no longer shows leave the selection.
  let selected = new Set();
  let lastTicked = null;
  let barSig = '';

  const tabsEl = h('div', { class: 'tabs stage-tabs', role: 'tablist', 'aria-label': t('or.stages') });
  const toolbar = h('div', { class: 'toolbar' });
  const filterBar = h('div');
  const marksBar = h('div');
  const filterRow = h('div', { class: 'filter-row' }, filterBar, marksBar);
  const notices = h('div');
  const bulkEl = h('div', { class: 'bulk-host', 'data-testid': 'bulk-host' });
  const body = h('div', { class: 'orders-body' });
  const searchInput = h('input', {
    class: 'input search', type: 'search', placeholder: t('or.search'), 'aria-label': t('or.search'), 'data-testid': 'orders-filter',
    oninput: (e) => { search = e.target.value; paint(); },
  });
  // The list's tools are icons, each named on hover and for screen readers: the list keeps the screen (1.35).
  const refreshBtn = h('button', {
    type: 'button', class: 'btn icon-only', 'data-testid': 'orders-refresh', title: t('or.refreshTip'), 'aria-label': t('or.refreshTip'),
    // The page shows the wait (Talentia's steps): the button only waits with it.
    onclick: busyClick(() => refreshTalentia(), { quiet: true }),
  }, icon('refresh', { size: 16 }));
  // The list as shown (its stage, filters and order), each PO's state as the list says it (Reports on), with the columns
  // shown or the user's own (ui/po-export.js).
  const exportBtn = h('button', {
    type: 'button', class: 'btn icon-only no-print', 'data-testid': 'orders-export', title: t('or.exportTip'), 'aria-label': t('or.exportTip'), 'aria-haspopup': 'dialog',
    onclick: () => exportOrdersDialog(ctx, {
      stage, env, rows: sorters[stage]?.apply(shownRows) || shownRows, name: `${t('rp.orders.file')} - ${t(`or.stage.${stage}`)}`,
    }),
  }, icon('download', { size: 16 }));
  // The columns the stage shows, chosen (ui/po-columns.js).
  // This month's receipts still to do (Active), all in one screen (ui/receipt-batch.js).
  let dueRows = [];
  const receiveMonthBtn = h('button', {
    type: 'button', class: 'btn primary', 'data-testid': 'orders-receive-month', hidden: true,
    onclick: () => openBatchReceipt(ctx, dueRows.map((r) => r.o), { onDone: afterReceipt(ctx) }),
  }, icon('truck', { size: 16 }), h('span'));
  // Covering for colleagues (1.34): their POs count as the user's own (Mine, the receipts to do), here, at Home and in
  // quick search; chosen from the colleagues Talentia's lists show.
  const covering = () => coveringOf(ctx.settings);
  const coverBtn = h('button', { type: 'button', class: 'btn', 'data-testid': 'orders-cover', title: t('cv.tip') }, icon('users', { size: 16 }), h('span'));
  const coverMenu = attachMenu(coverBtn, (close) => coverItems(close));
  function coverItems(close) {
    const now = covering();
    const seen = colleaguesOf(connected() ? service.orders || [] : [], { me: service.state.requester });
    // Those covered for whom the lists show no PO now stay offered, to stop covering for them.
    for (const code of now) if (!seen.some((c) => c.code === code)) seen.push({ code, label: code, count: 0 });
    // Only some of a colleague's POs: "Managed by me", PO by PO, rather than covering for them.
    const managedNote = h('div', { class: 'menu-note managed-note', 'data-testid': 'cover-managed-note' }, icon('userCheck', { size: 14 }), h('span', null, t('mg.coverNote')));
    const sep = () => h('div', { class: 'menu-sep', role: 'separator' });
    if (!seen.length) return [h('div', { class: 'combo-msg', 'data-testid': 'cover-none' }, t('cv.none')), sep(), managedNote];
    return [h('div', { class: 'menu-note' }, t('cv.menuNote')), ...seen.slice(0, 30).map((c) => {
      const on = now.includes(c.code);
      const item = menuItem({
        iconName: on ? 'check' : 'user', title: c.label, subtitle: on ? t('cv.covering') : tn('cv.count', c.count), testId: 'cover-item',
        onClick: async () => {
          close();
          await ctx.saveSettings({ covering: withCovering(ctx.settings, c.code, !on) });
          toast(t(on ? 'cv.stopped' : 'cv.started', { name: c.label }));
          paint();
        },
      });
      item.dataset.code = c.code;
      item.setAttribute('aria-checked', String(on));
      item.setAttribute('role', 'menuitemcheckbox');
      return item;
    }), sep(), managedNote];
  }
  // "Show only" the POs of some colleagues covered for (1.47): beside "Managed by me", while covering for someone.
  const coverFilter = coveredFilter((codes) => onMarksFilter({ ...shownFilter(), covered: codes }));
  const columnsBtn = h('button', {
    type: 'button', class: 'btn icon-only', 'data-testid': 'orders-columns', title: t('cols.tip'), 'aria-label': t('cols.button'),
    onclick: () => columnsDialog(ctx, stage, () => paint()),
  }, icon('columns', { size: 16 }));
  const scopeSeg = h('div', { class: 'seg', role: 'group', 'aria-label': t('ov.scope'), 'data-testid': 'orders-scope' });
  // Closed and All: the period their POs are dated in (1.65), as the Finance pages choose it.
  const periodSelect = h('select', { class: 'input', id: 'orders-period', 'data-testid': 'orders-period', onchange: (e) => setPeriod(e.target.value) });
  const periodEl = h('label', { class: 'ov-period orders-period', title: t('or.periodTip') }, h('span', { class: 'sr-only' }, t('ov.period')), icon('calendar', { size: 16 }), periodSelect);
  let periodSig = '';
  // Each period named as in the Finance overview ("This fiscal year (2026)"): its options drawn again when a name changes.
  function syncPeriod() {
    const today = todayIso();
    const fyStart = financeOf(ctx.settings).fyStart;
    const fyName = (r) => (r.first === r.last ? String(r.first) : `${r.first}/${String(r.last).slice(2)}`);
    const labels = PERIODS.map((p) => {
      const r = periodRange(p, today, fyStart);
      return t(`ov.period.${p}`, { name: r.first ? fyName(r) : '' });
    });
    const sig = labels.join('|');
    if (sig !== periodSig) {
      periodSig = sig;
      periodSelect.replaceChildren(...PERIODS.map((p, i) => h('option', { value: p }, labels[i])));
    }
    if (periodSelect.value !== period) periodSelect.value = period;
  }
  const vdocChip = h('span', { class: 'vd-chip', 'data-testid': 'vdoc-status', hidden: true });
  const vdocBanner = h('div', { 'data-testid': 'vdoc-banner', hidden: true });
  const signInBtn = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'orders-signin', onclick: busyClick(() => ctx.signIn(), { quiet: true }) }, icon('login', { size: 16 }), t('s.signIn'));
  const retryConnectBtn = h('button', { type: 'button', class: 'btn', 'data-testid': 'orders-retry', onclick: busyClick(() => ctx.connect()) }, icon('refresh', { size: 16 }), t('s.retry'));

  // The title and the stages on one line; the list's tools on the next; then its quick filters, its favourites and tags,
  // and what the stage is for (1.35: the list keeps most of the screen).
  const titleEl = h('h1', { title: t('or.subtitle') }, t('or.title'));
  const headEl = h('div', { class: 'orders-head' }, titleEl, tabsEl);
  root.append(headEl, toolbar, filterRow, notices, vdocBanner, bulkEl, body);

  // The title and the stages on one line: when they would not fit, the stages lose their icons. (New purchase order is
  // the menu's, and VDoc is a PO's link: 1.35.)
  const fitHead = () => {
    if (!headEl.isConnected) return;
    headEl.classList.remove('tight');
    if (tabsEl.getBoundingClientRect().top > titleEl.getBoundingClientRect().top + 4) headEl.classList.add('tight');
  };
  let headWidth = 0;
  const headObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(([entry]) => {
    const w = Math.round(entry.contentRect.width);
    if (w !== headWidth) {
      headWidth = w;
      fitHead();
    }
  }) : null;
  headObserver?.observe(headEl);

  const connected = () => service.state.status === 'connected';
  const marks = () => (on('marks') && local?.marks) || emptyMarks();
  // The marks as stored, favorites and tags shown or not: "Managed by me" (1.43) is there either way.
  const allMarks = () => local?.marks || emptyMarks();
  const managedOf = (o) => isManaged(allMarks(), o);
  // The filters as they apply: favorites and tags only while shown; only colleagues still covered for.
  const shownFilter = () => {
    const covered = (marksFilter?.covered || []).filter((c) => covering().includes(c));
    return on('marks') && marksFilter ? { ...marksFilter, covered } : { favorites: false, tags: [], managed: !!marksFilter?.managed, covered };
  };
  const words = () => search.trim().toLowerCase();
  const matches = (...parts) => {
    const w = words();
    return !w || parts.filter(Boolean).join(' ').toLowerCase().includes(w);
  };
  // A row's words, lowercased once for all the searches of its list (1.64.1).
  const textOf = (r) => (r.text ??= [r.o.number, r.o.description, r.o.supplierName, r.o.supplierCode, r.o.createdBy, r.o.requester, r.sent ? 'PO Boost' : '',
    ...tagsOfOrder(marks(), r.o).map((tg) => tg.name)].filter(Boolean).join(' ').toLowerCase());
  const rowMatches = (r) => {
    const w = words();
    return !w || textOf(r).includes(w);
  };
  // Mine (with those followed, covered for or managed), or everyone's; `extra`: shown anyway (a send of the user's).
  const scoped = (o, extra = false) => scope === 'all' || o.mine || extra || isFollowed(marks(), o) || !!coveredFor(o, covering()) || managedOf(o);

  // How far Talentia's lists can tell which sends they hold.
  function compared() {
    if (!connected()) return 'none';
    if (loading || (service.receptionListOk == null && service.state.receptions !== false)) return 'loading';
    if (service.ordersComplete === false || service.receptionListOk === false || service.state.receptions === false) return 'partial';
    return 'full';
  }
  // Whether Talentia's lists are there to show (the stages but Drafts and Closed need them).
  const listsReady = () => connected() && !loading;
  // Approved POs (Talentia's receipts list) still read in the background after connecting: Active and All wait for them,
  // their progress shown, never an empty list or counts of 0 meanwhile (1.63.1).
  const receptionsPending = () => connected() && service.receptionLoading === true;
  const stageReady = (id) => listsReady() && !((id === 'active' || id === 'all') && receptionsPending());

  // A send as a PO row: what the record says (its PO number, description, supplier, amount; what Talentia last showed).
  const orderFromRecord = (e) => ({
    id: '', number: e.poNumber || '', description: e.draft?.description || '', company: e.draft?.company || e.company || '',
    supplierCode: e.draft?.supplier?.code || '', supplierName: e.draft?.supplier?.label || '',
    amount: e.amount ?? draftTotal(e.draft || { lines: [] }), received: Number(e.lastSeen?.received) || 0, invoiced: 0,
    date: e.sentAt ? todayIso(new Date(e.sentAt)) : '', mine: true, raw: {}, record: e,
  });

  // renewalsOf reads every PO's period (in its description): once for the same POs, data and Active POs (1.64.1).
  let renewals = null;
  function renewalsFor(orders, active) {
    const from = [orders, local, ctx.renewHidden, ctx.renewSuggested?.() !== false, todayIso()];
    const same = renewals && from.every((x, i) => x === renewals.from[i]) && renewals.active.size === active.size && [...active].every((o) => renewals.active.has(o));
    if (!same) {
      renewals = {
        from, active, map: renewalsOf(orders, {
          drafts: local.drafts, history: local.history, periods: local.periods, active: (o) => active.has(o), hidden: ctx.renewHidden, enabled: from[3],
        }),
      };
    }
    return renewals.map;
  }

  // Every PO the page can show (drafts apart), each with its life and stage: Talentia's lists (when read), the POs
  // they no longer show (the ledger), and sends they do not show. Mine (and followed) or everyone's; favorites and tags
  // as filtered.
  function buildRows() {
    if (!local) return [];
    const comp = compared();
    const orders = connected() ? service.orders || [] : [];
    const { byOrder, unmatched } = matchSentRecords(local.history, orders);
    const filters = shownFilter();
    const whose = { covering: covering(), marks: allMarks() };
    const marked = (o) => matchesWhose(o, filters, whose) && matchesMarks(allMarks(), o, { ...filters, managed: false });
    const rows = [];
    for (const o of orders) {
      if (!scoped(o) || !marked(o)) continue;
      const sent = byOrder.get(o) || null;
      const src = { order: o, sent, period: savedPeriodOf(local.periods, o) };
      const life = lifeOf(ctx, src);
      rows.push({ key: `o:${o.company}|${o.number}|${o.id}`, kind: 'order', o, sent, src, life, stage: stageOf(life), filters: filtersOf(life) });
    }
    const company = service.company || ctx.settings.company || '';
    const listed = new Set(orders.map(orderKey));
    // A send to check stays one (In approval), whatever the lists said before.
    const byKey = new Map(unmatched.filter((e) => e.poNumber && e.phase !== Phase.NEEDS_ATTENTION).map((e) => [poKey(e.draft?.company || e.company || company, e.poNumber), e]));
    const used = new Set();
    // Talentia's POs received in full and closed POs (1.52): what its full list says of them (1.65, read when Closed or All
    // shows).
    const closedListed = connected() && service.closedOrders?.company === company ? service.closedOrders.orders : [];
    for (const c of closedListed) {
      const key = orderKey(c);
      if (listed.has(key)) continue;
      listed.add(key);
      const entry = closedEntryOf(c);
      const sent = byKey.get(key) || null;
      if (sent) used.add(sent);
      const day = entry.closedOn || entry.lastReceipt;
      const o = { ...c, ledger: entry, goneAt: day ? new Date(`${day}T00:00:00`).getTime() : null };
      if (!scoped(o, !!sent) || !marked(o)) continue;
      const life = closedLife(entry);
      rows.push({ key: `c:${key}|${c.id}`, kind: 'ledger', listed: true, o, sent, src: { ledger: entry }, life, stage: 'closed', filters: closedFiltersOf(life) });
    }
    for (const e of closedEntries(local.ledger, { company })) {
      if (listed.has(closedKey(e))) continue;
      const sent = byKey.get(closedKey(e)) || null;
      if (sent) used.add(sent);
      const o = orderFromLedger(e);
      if (!scoped(o, !!sent) || !marked(o)) continue;
      const life = closedLife(e);
      rows.push({ key: `l:${closedKey(e)}`, kind: 'ledger', o, sent, src: { ledger: e }, life, stage: 'closed', filters: closedFiltersOf(life) });
    }
    for (const e of unmatched) {
      if (used.has(e)) continue;
      const o = orderFromRecord(e);
      if (filtering(shownFilter()) && (!o.number || !marked(o))) continue;
      const src = { sent: e, compared: comp };
      const life = lifeOf(ctx, src);
      rows.push({ key: `r:${e.id}`, kind: 'record', o, sent: e, src, life, stage: stageOf(life), filters: filtersOf(life) });
    }
    // Active POs whose period ends soon (or almost all received), not renewed yet: To renew.
    const active = new Set(rows.filter((r) => r.kind === 'order' && r.stage === 'active').map((r) => r.o));
    const renewals = renewalsFor(orders, active);
    for (const r of rows) {
      if (r.kind !== 'order' || !renewals.has(r.o)) continue;
      r.renew = renewals.get(r.o);
      r.filters.add('renew');
    }
    return rows;
  }

  const otherDrafts = () => Object.values(local?.drafts || {}).filter((d) => d.id !== ctx.draft?.id && !isEmptyDraft(d)).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const draftsShown = () => otherDrafts().filter((d) => matches(d.description, d.supplier?.label, d.supplier?.code));
  // Closed and All: the POs dated in the period chosen (1.65; undated ones under All periods only); `dated` false: every
  // date.
  const periodOn = (id) => (id === 'closed' || id === 'all') && period !== 'all';
  let rangeOf = null;
  const inPeriod = (r) => {
    const today = todayIso();
    const fyStart = financeOf(ctx.settings).fyStart;
    if (rangeOf?.today !== today || rangeOf.period !== period || rangeOf.fyStart !== fyStart) rangeOf = { today, period, fyStart, ...periodRange(period, today, fyStart) };
    const d = r.o.date || '';
    return !!d && (!rangeOf.from || d >= rangeOf.from) && (!rangeOf.to || d <= rangeOf.to);
  };
  const inStage = (rows, id, dated = true) => {
    const shown = id === 'all' ? rows : rows.filter((r) => r.stage === id);
    return dated && periodOn(id) ? shown.filter(inPeriod) : shown;
  };
  // What a stage shows from Talentia's lists is known once they are read; Drafts and Closed come from this browser.
  const fromTalentia = (id) => id === 'approval' || id === 'active' || id === 'all';

  // The address says the stage and its quick filter, so that a reload (or Back) shows the same; never a new page.
  const keepAddress = () => history.replaceState(null, '', hrefOf('orders', { stage, filter: quick }));
  function setStage(next, nextFilter = null) {
    if (next !== stage) selected = new Set();
    stage = next;
    quick = STAGE_FILTERS[next]?.includes(nextFilter) ? nextFilter : null;
    sessionStorage.setItem('orders.stage', next);
    keepAddress();
    paint();
    readClosed();
  }

  // Talentia's full list (1.65, its "Tous": its POs received in full and closed ones too): read when Closed or All shows,
  // again after 10 minutes or on a refresh there.
  let closedReading = false;
  const readsClosed = (id) => id === 'closed' || id === 'all';
  function readClosed({ force = false } = {}) {
    if (!connected() || closedReading || !readsClosed(stage) || !service.loadClosedOrders) return null;
    const known = service.closedOrders;
    if (!force && known && known.company === service.company && Date.now() - known.at < 10 * 60e3) return null;
    closedReading = true;
    if (local) paint();
    return service.loadClosedOrders().catch((err) => toast(errorText(err), 'bad')).finally(() => {
      closedReading = false;
      if (!destroyed && local) paint();
    });
  }
  const setQuick = (next) => {
    quick = next;
    keepAddress();
    paint();
  };
  const onMarksFilter = (next) => {
    // Favorites and tags hidden: their filters stay as they were, for when they show again.
    marksFilter = on('marks') ? next : { ...marksFilter, managed: !!next.managed, covered: next.covered || [] };
    saveFilters('orders.marks', next);
    paint();
  };
  const setScope = (next) => {
    scope = next;
    sessionStorage.setItem('orders.scope', next);
    paint();
  };
  const setPeriod = (next) => {
    period = next;
    sessionStorage.setItem('orders.period', next);
    paint();
  };

  // Each stage sorted by the column the user picks (ui/sort.js), kept per stage; newest first until then.
  const sorters = Object.fromEntries(Object.entries(STAGE_COLUMNS).map(([id, cols]) => [id, createSorter(`orders.${id}`, sortsOf(cols), () => paint())]));
  const draftSort = createSorter('orders.drafts', {
    description: { type: 'text', value: (d) => d.description },
    supplier: { type: 'text', value: (d) => d.supplier?.label },
    amount: { type: 'number', value: (d) => draftTotal(d) },
    date: { type: 'number', value: (d) => d.updatedAt },
  }, () => paint());

  const card = (...children) => h('div', { class: 'card', style: { overflow: 'hidden' } }, ...children);
  const listCard = (table) => h('div', { class: 'card list-card' }, h('div', { class: 'table-scroll' }, table));
  const empty = (text, iconName = 'file', ...extra) => h('div', { class: 'empty' }, icon(iconName, { size: 40 }), h('div', null, text),
    extra.filter(Boolean).length ? h('div', { class: 'empty-actions' }, ...extra.filter(Boolean)) : null);

  // ----- actions

  async function useAsStart(draft, label) {
    await ctx.startNewDraft(cloneAsNewDraft(draft, { copiedFrom: { kind: 'history', label } }));
    ctx.navigate('new');
  }

  let usingOrder = false;
  async function useOrderAsStart(o) {
    // One PO at a time (also from the details dialog): a second one would race the first.
    if (usingOrder) return;
    usingOrder = true;
    toast(t('sf.loadingPo', { po: o.number }), 'info');
    try {
      const details = await service.orderDetails(o);
      await ctx.startNewDraft(cloneAsNewDraft(details, { copiedFrom: copiedFromOrder(o, details) }));
      if (details.headerOnly) toast(t('sf.headerOnly', { po: o.number }), 'info', 7000);
      if (details.truncated) toast(t('np.copiedTruncated', { total: details.lineCount, kept: details.lines.length }), 'bad', 9000);
      ctx.navigate('new');
    } catch (err) {
      toast(errorText(err), 'bad', 6000);
    } finally {
      usingOrder = false;
    }
  }

  async function verifyByNumber(e) {
    const { order } = await service.verify(e.poNumber, e.draft?.company);
    if (!order) {
      toast(t('or.notFound', { po: e.poNumber }), 'info', 7000);
      return;
    }
    await store.update(store.KEYS.history, (all) => all.map((x) => (x.id === e.id ? { ...x, status: order.status, statusLabel: order.statusLabel, amount: order.amount } : x)), []);
    toast(t('g.poStatus', { po: order.number, status: order.statusLabel }));
  }

  // A send that needs attention is checked through its send record; without one (draft deleted by an older version),
  // through its number; without either, the user is told to look in Talentia.
  async function checkSent(e) {
    if (e.phase === Phase.NEEDS_ATTENTION || !e.poNumber) {
      const j = await checkJournalStatus(ctx, { id: e.draftId, ...e.draft });
      if (!j) {
        if (e.poNumber) await verifyByNumber(e);
        else toast(t('or.noRecord'), 'info', 7000);
      }
    } else {
      await verifyByNumber(e);
    }
    await renderAll();
  }

  // A PO sent from this computer starts again from exactly what was sent (every line); another one, or one whose record
  // came from a file (what a file says is not proof), from Talentia while it lists it.
  function useAgainOf(r) {
    const fromRecord = !!r.sent?.draft && !r.sent.importedAt;
    if (r.kind === 'order') return { run: fromRecord ? () => useAsStart(r.sent.draft, `PO ${r.o.number}`) : () => useOrderAsStart(r.o), tip: fromRecord ? t('or.useAgainSentTip') : t('or.useAgainTalentiaTip') };
    if (r.sent?.draft) return { run: () => useAsStart(r.sent.draft, r.o.number ? `PO ${r.o.number}` : r.o.description), tip: t('or.useAgainSentTip') };
    return null;
  }
  const onCheckOf = (r) => (r.sent ? () => checkSent(r.sent) : null);

  function openRow(r, focus = null) {
    const again = useAgainOf(r);
    if (r.kind === 'order') {
      return openPoDetails(ctx, r.o, {
        sent: r.sent, onUseAgain: again?.run || null, onCheck: onCheckOf(r), focus, renewal: r.renew || null,
        onRenew: r.stage === 'active' && periodOfOrder(r.o, local?.periods) ? () => renewOrder(ctx, r.o, { sent: r.sent, periods: local?.periods }) : null,
      });
    }
    if (r.kind === 'ledger') return openPoDetails(ctx, r.o, { sent: r.sent, archived: !r.listed, onUseAgain: again?.run || null });
    return openPoDetails(ctx, null, { sent: r.sent, compared: compared(), onUseAgain: again?.run || null, onCheck: onCheckOf(r) });
  }

  // The list narrowed to one supplier's POs (a row's menu).
  function showSupplier(o) {
    searchInput.value = o.supplierName || o.supplierCode;
    search = searchInput.value;
    paint();
    searchInput.focus();
  }

  // A PO Talentia's lists no longer show: what PO Boost kept of it (no Talentia read: it would not find it).
  function closedMenu(r) {
    const again = useAgainOf(r);
    const o = r.o;
    const status = phaseText(r.life);
    return rowMenu({
      label: t('ra.actions', { po: o.number }),
      items: () => {
        const favorite = on('marks') && isFavorite(marks(), o);
        return [
          { id: 'details', iconName: 'file', label: t('ra.details'), onSelect: () => openRow(r) },
          again ? { id: 'use', iconName: 'copy', label: t('or.useAgain'), title: again.tip, onSelect: again.run } : null,
          'sep',
          { id: 'copy-number', iconName: 'hash', label: t('ra.copyNumber'), onSelect: () => copyText(o.number, t('ra.copiedNumber', { po: o.number })) },
          { id: 'copy-summary', iconName: 'clipboard', label: t('ra.copySummary'), title: t('ra.copySummaryTip'), onSelect: () => copyText(poSummary(o, { status }), t('ra.copiedSummary')) },
          r.sent ? { id: 'check', iconName: 'refresh', label: t('or.check'), onSelect: () => checkSent(r.sent) } : null,
          on('reports') ? {
            id: 'export', iconName: 'download', label: t('ra.export'), title: t('ra.exportTip'),
            onSelect: () => saveTables({ name: t('rp.po.file', { po: o.number }), tables: poTables(o, null, { status }), format: 'xlsx', settings: ctx.settings }),
          } : null,
          on('marks') ? 'sep' : null,
          on('marks') ? { id: 'favorite', iconName: favorite ? 'starFilled' : 'star', label: t(favorite ? 'mk.unfavorite' : 'mk.favorite'), onSelect: () => toggleFavorite(o) } : null,
          managedItem(o, allMarks),
        ];
      },
    });
  }

  // A send Talentia's lists do not show: its details, starting again from it, its number, checking it.
  function recordMenu(r) {
    const e = r.sent;
    const again = useAgainOf(r);
    return rowMenu({
      label: e.poNumber ? t('ra.actions', { po: e.poNumber }) : t('ra.actionsRecord'),
      items: () => [
        { id: 'details', iconName: 'file', label: t('ra.details'), onSelect: () => openRow(r) },
        again ? { id: 'use', iconName: 'copy', label: t('or.useAgain'), title: again.tip, onSelect: again.run } : null,
        'sep',
        e.poNumber ? { id: 'copy-number', iconName: 'hash', label: t('ra.copyNumber'), onSelect: () => copyText(e.poNumber, t('ra.copiedNumber', { po: e.poNumber })) } : null,
        { id: 'check', iconName: 'refresh', label: t('or.check'), onSelect: () => checkSent(e) },
      ],
    });
  }

  function actionsOf(r) {
    if (r.kind === 'ledger') return [closedMenu(r)];
    if (r.kind === 'record') return [recordMenu(r)];
    const receive = receivable(r.o) ? () => openReceiptDialog(ctx, r.o, { onDone: afterReceipt(ctx) }) : null;
    const again = useAgainOf(r);
    return [
      receive && stage === 'active' ? h('button', {
        type: 'button', class: `btn sm rc-go${['due', 'missing'].includes(r.life?.month) ? ' primary' : ''}`, 'data-testid': 'receipt-open',
        title: t('rc.receiveTip', { po: r.o.number }), 'aria-label': t('rc.receiveTip', { po: r.o.number }), onclick: receive,
      }, icon('truck', { size: 15 })) : null,
      poMenu(ctx, r.o, {
        sent: r.sent, open: (focus) => openRow(r, focus), useAgain: again?.run, useTip: again?.tip, marks: on('marks') ? marks() : null, managedMarks: allMarks, onSupplier: showSupplier, receive,
        renew: r.stage === 'active' ? () => renewItem(ctx, r.o, { sent: r.sent, periods: local?.periods }) : null,
      }),
    ].filter(Boolean);
  }

  const env = {
    ctx, lang, on, marks, covered: (o) => coveredFor(o, covering()), managed: managedOf, get periods() { return local?.periods || null; }, get stage() { return stage; }, open: (r, focus) => openRow(r, focus), onCheck: onCheckOf,
    shows: (id) => columnsOf(ctx.settings, stage).includes(id),
  };

  function poTable(id, rows) {
    const cols = columnsOf(ctx.settings, id);
    const sorter = sorters[id];
    const ordered = sorter.apply(rows);
    const all = h('input', {
      type: 'checkbox', class: 'sel-box', 'aria-label': t('bk.selectAll'), title: t('bk.selectAll'), 'data-testid': 'select-all',
      onchange: (e) => {
        selected = e.target.checked ? new Set(ordered.map((r) => r.key)) : new Set();
        lastTicked = null;
        syncSelection();
      },
    });
    const box = (r, i) => h('input', {
      type: 'checkbox', class: 'sel-box', checked: selected.has(r.key), 'aria-label': t('bk.select', { po: r.o.number || r.o.description || '' }), 'data-testid': 'select-row',
      onclick: (e) => {
        // Shift: every row from the last one ticked or unticked, set as this one.
        const at = lastTicked == null ? -1 : ordered.findIndex((x) => x.key === lastTicked);
        const range = e.shiftKey && at >= 0 ? ordered.slice(Math.min(at, i), Math.max(at, i) + 1) : [r];
        for (const x of range) {
          if (e.target.checked) selected.add(x.key);
          else selected.delete(x.key);
        }
        lastTicked = r.key;
        syncSelection();
      },
    });
    return listCard(h('table', { class: `table orders-table${cols.length > 6 ? ' many-cols' : ''}`, 'data-testid': 'talentia-table', 'data-stage': id },
      h('thead', null, h('tr', null, h('th', { class: 'sel' }, all), ...cols.map((c) => columnHeader(c, sorter)), actionsHeader())),
      h('tbody', null, ...ordered.map((r, i) => h('tr', {
        'data-po': r.o.number || null, 'data-record': r.kind === 'record' ? r.sent.id : null, 'data-kind': r.kind, 'data-stage': r.stage,
        'data-poboost': r.sent ? '1' : null, 'data-key': r.key, class: `clickable${selected.has(r.key) ? ' selected' : ''}`, onclick: rowOpener(() => openRow(r)),
      }, h('td', { class: 'sel' }, box(r, i)), ...cols.map((c) => COLUMNS[c].cell(r, env)), h('td', { class: 'actions' }, ...actionsOf(r)))))));
  }

  // The ticked rows: their boxes, the header's box (all, some or none), and the bar of what can be done to them.
  function syncSelection() {
    const shownKeys = new Set(shownRows.map((r) => r.key));
    const table = body.querySelector('[data-testid="talentia-table"]');
    // While the list is read again nothing is drawn: the selection waits for it.
    if (table) selected = new Set([...selected].filter((k) => shownKeys.has(k)));
    if (table) {
      for (const tr of table.querySelectorAll('tbody tr[data-key]')) {
        const on = selected.has(tr.dataset.key);
        tr.classList.toggle('selected', on);
        const input = tr.querySelector('[data-testid="select-row"]');
        if (input) input.checked = on;
      }
      const all = table.querySelector('[data-testid="select-all"]');
      if (all) {
        all.checked = selected.size > 0 && selected.size === shownKeys.size;
        all.indeterminate = selected.size > 0 && selected.size < shownKeys.size;
      }
    }
    const rows = shownRows.filter((r) => selected.has(r.key));
    // Drawn again only when what it shows changed (a menu open on it stays open).
    const m = allMarks();
    const sig = JSON.stringify([stage, on('marks'), rows.map((r) => [r.key, r.life?.month, m.pos[markKey(r.o)] || null, monthsOfOrder(ctx.receiptMonths, r.o)?.nr || null]), m.tags]);
    if (sig === barSig) return;
    barSig = sig;
    keepFocus(bulkEl, () => bulkEl.replaceChildren(...(rows.length ? [bulkBar(ctx, rows, {
      marks: marks(), managedMarks: allMarks(), on,
      onReceive: (list) => openBatchReceipt(ctx, list.map((r) => r.o), { onDone: afterReceipt(ctx) }),
      exportRows: on('reports') ? (list) => exportOrdersDialog(ctx, {
        stage, env, rows: sorters[stage]?.apply(list) || list, name: `${t('rp.orders.file')} - ${t('bk.selection')}`, selection: true,
      }) : null,
      onClear: () => {
        selected = new Set();
        lastTicked = null;
        syncSelection();
        body.querySelector('[data-testid="select-all"]')?.focus();
      },
    })] : [])));
  }

  // ----- the page's parts

  function renderTabs(rows) {
    const count = (id) => {
      if (id === 'drafts') return draftsShown().length;
      if (fromTalentia(id) && !stageReady(id)) return null;
      return inStage(rows, id).filter(rowMatches).length;
    };
    tabsEl.replaceChildren(...STAGES.map((id) => {
      const n = count(id);
      return h('button', {
        type: 'button', role: 'tab', 'aria-selected': String(stage === id), 'data-testid': `stage-${id}`, 'data-stage': id, title: t(`or.stageHelp.${id}`),
        onclick: () => { if (stage !== id) setStage(id); },
      }, icon({ drafts: 'edit', approval: 'clock', active: 'truck', closed: 'checkCircle', all: 'list' }[id], { size: 14 }), t(`or.stage.${id}`),
      n == null ? null : h('span', { class: 'count' }, String(n)));
    }));
    fitHead();
  }

  // What the stage is for is its tab's tooltip (1.44: no line of its own). Quick filters and marks hidden: no empty row.
  function placeHelp() {
    filterRow.hidden = !filterBar.childElementCount && !marksBar.childElementCount;
  }

  function renderToolbar() {
    scopeSeg.replaceChildren(...['mine', 'all'].map((id) => h('button', {
      type: 'button', class: 'seg-btn', 'aria-pressed': String(scope === id), 'data-testid': `scope-${id}`, title: t(`or.scopeTip.${id}`), onclick: () => setScope(id),
    }, t(`ov.scope.${id}`))));
    const talentia = stage !== 'drafts';
    const n = covering().length;
    coverBtn.lastChild.textContent = n ? tn('cv.buttonOn', n) : t('cv.button');
    coverBtn.classList.toggle('on', n > 0);
    const dated = readsClosed(stage);
    if (dated) syncPeriod();
    toolbar.replaceChildren(...[searchInput, talentia ? scopeSeg : null, dated ? periodEl : null, talentia && stage !== 'closed' ? coverMenu.wrap : null, talentia ? refreshBtn : null, talentia ? columnsBtn : null,
      talentia && on('reports') ? exportBtn : null, stage === 'approval' || stage === 'all' ? vdocChip : null, stage === 'active' ? receiveMonthBtn : null].filter(Boolean));
    coverFilter.update(coveredPeople(connected() ? service.orders || [] : [], covering()), shownFilter().covered);
    keepFocus(marksBar, () => marksBar.replaceChildren(...[stage !== 'drafts' && local
      ? markFilters(allMarks(), shownFilter(), onMarksFilter, { marksOn: on('marks'), whose: coverFilter.el }) : null].filter(Boolean)));
    if (refreshBtn.dataset.busy !== '1') refreshBtn.disabled = !connected() || loading;
  }

  // The stage's quick filters, each with how many POs it holds (those holding none are left out, but the one shown).
  function renderFilters(rows) {
    const ids = STAGE_FILTERS[stage];
    if (!ids || (fromTalentia(stage) && !stageReady(stage))) {
      filterBar.replaceChildren();
      return;
    }
    const mine = inStage(rows, stage).filter(rowMatches);
    const counts = { all: mine.length };
    for (const r of mine) for (const f of r.filters) counts[f] = (counts[f] || 0) + 1;
    const shown = [null, ...ids.filter((id) => counts[id] || quick === id)];
    filterBar.replaceChildren(h('div', { class: 'show-chips', role: 'group', 'aria-label': t('or.filters'), 'data-testid': 'orders-filters' },
      ...shown.map((id) => h('button', {
        type: 'button', class: `show-chip${id === 'you' ? ' you' : ''}`, 'aria-pressed': String(quick === id), 'data-filter': id || 'all', 'data-testid': `quick-${id || 'all'}`,
        onclick: () => setQuick(id),
      }, t(`or.f.${id || 'all'}`), h('span', { class: 'n' }, String(id ? counts[id] || 0 : counts.all))))));
  }

  // Lists Talentia could only read in part: said, with a way to read them again.
  function renderNotices() {
    const parts = [];
    if (fromTalentia(stage) && stageReady(stage)) {
      const partial = service.receptionListOk === false ? t('or.partialApproved') : service.ordersComplete === false ? t('or.partialLists') : '';
      if (partial) {
        parts.push(h('div', { class: 'banner warn', 'data-testid': 'orders-partial' }, icon('alert'), h('div', { class: 'grow' }, partial),
          h('button', { type: 'button', class: 'btn sm', 'data-testid': 'orders-partial-retry', onclick: busyClick(() => refreshTalentia()) }, icon('refresh', { size: 14 }), t('s.retry'))));
      }
      if (stage === 'active' && service.state.receptions === false) {
        parts.push(h('div', { class: 'banner info', 'data-testid': 'receipts-no-access' }, icon('info'), h('div', { class: 'grow' }, t('rc.noAccess'))));
      }
    }
    notices.replaceChildren(...parts);
  }

  function renderVdocState() {
    if (stage !== 'approval' && stage !== 'all') {
      vdocChip.hidden = true;
      vdocBanner.hidden = true;
      return;
    }
    renderVdocBanner(ctx, vdocBanner, { poNumbers: () => shownPos });
    // One loading animation at a time: while Talentia's lists load, VDoc's banner button works or a VDoc sign-in runs,
    // the chip only says VDoc is being read.
    renderVdocChip(ctx, vdocChip, { calm: loading || !vdocBanner.hidden || !!ctx.vdocConnect?.state });
  }

  // Reads VDoc when the shown POs were never asked or the last read is old; Refresh forces it.
  function askVdoc(poNumbers) {
    shownPos = poNumbers;
    const force = forceVdoc;
    forceVdoc = false;
    if (ctx.vdoc?.enabled && (poNumbers.length || force)) ctx.vdoc.refresh({ poNumbers, force });
  }

  // Nothing here, but the search finds POs in other stages: said, one click away.
  function elsewhere(rows) {
    if (!words()) return null;
    const found = STAGES.filter((id) => id !== stage && id !== 'all').map((id) => [id, id === 'drafts' ? draftsShown().length : inStage(rows, id).filter(rowMatches).length])
      .filter(([, n]) => n > 0);
    if (!found.length) return null;
    return h('div', { class: 'found-in', 'data-testid': 'found-in' }, h('span', null, t('or.foundIn')),
      ...found.map(([id, n]) => h('button', { type: 'button', class: 'btn sm', 'data-testid': `found-${id}`, onclick: () => setStage(id) }, `${t(`or.stage.${id}`)} · ${n}`)));
  }

  function stageBody(rows) {
    shownRows = [];
    if (stage === 'drafts') return renderDrafts(rows);
    if (fromTalentia(stage)) {
      const st = service.state.status;
      // Waiting shows what Talentia is doing (connection, then each list), never a blank or a misleading message.
      if (st === 'connecting' || !connected() || loading || !stageReady(stage)) {
        dueRows = [];
        receiveMonthBtn.hidden = true;
      }
      if (st === 'connecting') return [card(connectPanel(service, false))];
      if (!connected()) {
        shownPos = [];
        const canSignIn = ['signed_out', 'expired', 'idle'].includes(st) && !ctx.signInFlow?.state;
        return [card(empty(st === 'no_access' ? t('or.noAccess') : t('or.signInToSee'), 'lock',
          canSignIn ? signInBtn : null, ['error', 'no_access'].includes(st) ? retryConnectBtn : null))];
      }
      if (loading) {
        return [card(progressPanel({
          service, task: 'orders', title: t('or.loading'), testId: 'orders-progress', framed: false,
          steps: [['window', t('pp.window')], ['entry', t('pp.entry')], ['reception', t('pp.reception')]],
        }).el)];
      }
      // Connected, the approved POs on their way: the same steps, those done said done.
      if (!stageReady(stage)) {
        const panel = progressPanel({
          service, task: 'reception', title: t('or.loading'), testId: 'orders-progress', framed: false,
          steps: [['window', t('pp.window')], ['entry', t('pp.entry')], ['reception', t('pp.reception')]],
        });
        panel.set('window', 'done');
        panel.set('entry', 'done', { count: (service.orders || []).filter((o) => o.source !== 'reception').length });
        return [card(panel.el)];
      }
    }
    const all = inStage(rows, stage);
    const visible = all.filter((r) => !quick || r.filters.has(quick)).filter(rowMatches);
    shownRows = visible;
    dueRows = stage === 'active' ? all.filter((r) => r.kind === 'order' && r.filters.has('due') && receivable(r.o) && rowMatches(r)) : [];
    receiveMonthBtn.hidden = !dueRows.length;
    receiveMonthBtn.lastChild.textContent = t('rb.receiveMonth', { n: dueRows.length });
    const parts = [];
    if (!visible.length) {
      // What the period hides (1.65): said, All periods one click away.
      const hidden = periodOn(stage) ? inStage(rows, stage, false).filter((r) => !quick || r.filters.has(quick)).filter(rowMatches).length : 0;
      if (hidden) {
        parts.push(card(empty(t('or.periodNone', { period: periodSelect.selectedOptions[0]?.textContent || t(`ov.period.${period}`, { name: '' }) }), 'calendar',
          h('button', { type: 'button', class: 'btn sm', 'data-testid': 'period-all-empty', onclick: () => setPeriod('all') }, t('or.periodAll')))));
      } else if (quick && all.length) {
        parts.push(card(empty(t('or.filterNone', { filter: t(`or.f.${quick}`) }), 'filter',
          h('button', { type: 'button', class: 'btn sm', 'data-testid': 'quick-all-empty', onclick: () => setQuick(null) }, t('or.f.all')))));
      } else if (words() && all.length) {
        parts.push(card(empty(t('or.noMatch', { q: search.trim() }), 'search', elsewhere(rows))));
      } else if (filtering(shownFilter())) {
        parts.push(card(empty(t('mk.noneMatch'), 'search',
          h('button', { type: 'button', class: 'btn sm', 'data-testid': 'filter-clear-empty', onclick: () => onMarksFilter({ favorites: false, managed: false, tags: [], covered: [] }) }, t('mk.clear')))));
      } else {
        parts.push(card(empty(t(`or.empty.${stage}`), { approval: 'clock', active: 'truck', closed: 'checkCircle', all: 'list' }[stage], elsewhere(rows))));
      }
    } else {
      parts.push(poTable(stage, visible));
    }
    if (readsClosed(stage)) parts.push(closedNote({ status: stage === 'all' }));
    return parts.filter(Boolean);
  }

  // Where the closed POs come from: Talentia's full list (1.65), and what its lists said of others before they stopped
  // showing them; whether it is being read, or could not be. All (`status`): only those last two.
  function closedNote({ status = false } = {}) {
    const known = connected() && service.closedOrders?.company === service.company ? service.closedOrders : null;
    const read = closedReading ? h('span', { class: 'rp-note-read' }, ' ', dataWait(t('or.closedReading'), { testId: 'closed-wait' }), ' ', t('or.closedReading'))
      : known && known.ok === false ? h('span', { class: 'rp-note-read', 'data-testid': 'closed-failed' }, ' ', t('or.closedFailed')) : null;
    if (status) return read ? h('p', { class: 'rp-note muted', 'data-testid': 'closed-note' }, icon('info', { size: 14 }), read) : null;
    const since = Object.values(local?.ledger?.pos || {}).reduce((m, e) => Math.min(m, Number(e?.firstSeen) || Infinity), Infinity);
    return h('p', { class: 'rp-note muted', 'data-testid': 'closed-note' }, icon('info', { size: 14 }),
      Number.isFinite(since) ? t('or.closedNote', { since: displayDate(todayIso(new Date(since)), lang) }) : t('or.closedNoteNone'), read);
  }

  // A draft opens in the form (a click on its row); its ⋮ menu also deletes it.
  function draftRow(d, sentJournal) {
    const sent = sentJournal(d);
    const open = async () => {
      try {
        await ctx.startNewDraft(d);
        ctx.navigate('new');
      } catch (err) {
        toast(errorText(err), 'bad', 6000);
      }
    };
    // A sent draft keeps its send record: deleting it must not make the PO look unsent.
    const remove = async () => {
      const text = !sent ? t('or.deleteConfirm') : sent.poNumber ? t('or.deleteSentConfirm', { po: sent.poNumber }) : t('or.deleteSentUnknownConfirm');
      if (!(await confirmDialog({ title: t('or.delete'), text, confirmLabel: t('or.delete'), danger: true }))) return;
      await ctx.deleteDraft(d.id);
      if (!sent) await store.forgetJournal(d.id, UNSAFE_TO_RESEND);
      await renderAll();
    };
    const menu = rowMenu({
      label: t('ra.actionsDraft', { name: d.description || t('or.untitled') }),
      testId: 'draft-menu',
      items: () => [
        { id: 'open', iconName: 'edit', label: t('or.open'), onSelect: open },
        'sep',
        { id: 'delete', iconName: 'trash', label: t('or.delete'), danger: true, onSelect: remove },
      ],
    });
    return h('tr', { 'data-draft': d.id, class: 'clickable', onclick: rowOpener(open) },
      h('td', { class: 'desc-cell' }, d.description || h('span', { class: 'muted' }, t('or.untitled')),
        sent ? h('div', null, h('span', { class: 'status warn', 'data-testid': 'draft-sent' }, icon('lock', { size: 12 }),
          sent.poNumber ? t('or.sentDraft', { po: sent.poNumber }) : t('or.sentDraftUnknown'))) : null),
      h('td', null, d.supplier?.label || '—'),
      h('td', { class: 'num' }, displayMoney(draftTotal(d), lang)),
      h('td', { class: 'nowrap' }, relativeTime(d.updatedAt)),
      h('td', { class: 'actions' }, menu));
  }

  function renderDrafts(rows) {
    shownPos = [];
    const journals = local?.journals || {};
    const sentJournal = (d) => (journals[d.id] && UNSAFE_TO_RESEND.has(journals[d.id].phase) ? journals[d.id] : null);
    const allDrafts = otherDrafts();
    const drafts = draftSort.apply(draftsShown());
    if (!drafts.length) {
      return [card(allDrafts.length ? empty(t('or.noMatch', { q: search.trim() }), 'search', elsewhere(rows))
        : empty(t('or.empty.drafts'), 'edit', h('a', { class: 'btn sm primary', href: hrefOf('new'), 'data-testid': 'drafts-new' }, icon('plus', { size: 14 }), t('nav.new')), elsewhere(rows)))];
    }
    return [listCard(h('table', { class: 'table', 'data-testid': 'drafts-table' },
      h('thead', null, h('tr', null, draftSort.th('description', t('or.col.description')), draftSort.th('supplier', t('or.col.supplier')), draftSort.th('amount', t('or.col.amount'), { class: 'num' }),
        draftSort.th('date', t('or.col.updated')), actionsHeader())),
      h('tbody', null, ...drafts.map((d) => draftRow(d, sentJournal)))))];
  }

  // Which stage and quick filters each PO is in: VDoc saying more can move a PO (approved, then e-mailed).
  const stageSignature = (rows) => rows.map((r) => `${r.key}:${r.stage}:${[...r.filters].join('+')}`).join(',');

  // What the rows come from: the browser's data, Talentia's lists, the settings, the scope and filters, the day.
  const rowSources = () => [local, ctx.settings, ctx.receiptMonths, ctx.renewHidden, service.orders, service.closedOrders, service.state, service.company,
    service.ordersComplete, service.receptionListOk, loading, scope, marksFilter, todayIso()];
  function keepRows(rows) {
    built = { rows, from: rowSources() };
    stagesSeen = stageSignature(rows);
    return rows;
  }
  const rowsNow = () => (built && rowSources().every((x, i) => x === built.from[i]) ? built.rows : keepRows(buildRows()));

  // Everything drawn at once from one read of the browser's data: two overlapping redraws never mix. `fresh`: rows just
  // built (VDoc moved a PO).
  function paint(fresh = null) {
    if (!local || destroyed) return;
    const rows = fresh ? keepRows(fresh) : rowsNow();
    if (listsReady()) askVdoc((connected() ? service.orders || [] : []).filter((o) => scoped(o) && ['8', '2'].includes(String(o.status))).map((o) => o.number));
    keepFocus(root, () => {
      renderTabs(rows);
      renderToolbar();
      renderFilters(rows);
      placeHelp();
      renderNotices();
      body.replaceChildren(...stageBody(rows));
      // A row's ⋮ menu open stays open on its row drawn again, acting on it as it is now; closed if no longer shown.
      followRowMenu(body);
      syncSelection();
      renderVdocState();
    });
    openAsked(rows);
  }

  function openAsked(rows) {
    if (!openPo) return;
    const row = rows.find((r) => r.o.number === openPo && r.kind !== 'record') || rows.find((r) => r.o.number === openPo);
    if (!row) {
      // Talentia's lists read, and no such PO: said once. Until they are read (approved POs too), it waits.
      if (stageReady('all')) {
        toast(t('pal.notFound', { po: openPo }), 'info', 6000);
        openPo = null;
        keepAddress();
      }
      return;
    }
    openPo = null;
    keepAddress();
    setTimeout(() => { if (!destroyed) openRow(row); }, 0);
  }

  async function renderAll() {
    if (destroyed) return;
    const my = ++renderSeq;
    readAt = performance.now();
    const [history, drafts, journals, periods, marksValue, ledger] = await Promise.all([
      store.get(store.KEYS.history, []), store.get(store.KEYS.drafts, {}), store.get(store.KEYS.journals, {}), store.get(store.KEYS.periods, {}),
      store.get(store.KEYS.marks, null), store.get(store.KEYS.ledger, null),
    ]);
    if (my !== renderSeq || destroyed) return;
    local = { history, drafts, journals, periods, marks: marksOf(marksValue), ledger };
    // Tags deleted meanwhile leave the filter.
    marksFilter = storedFilters('orders.marks', local.marks);
    paint();
  }

  async function refreshTalentia() {
    if (!connected() || loading) return;
    loading = true;
    forceVdoc = true;
    paint();
    try { await Promise.all([service.refreshOrders(), readClosed({ force: true })]); } catch (err) { toast(errorText(err), 'bad'); }
    loading = false;
    if (!destroyed) await renderAll();
  }

  // What VDoc says can move POs between stages and filters (whose turn it is, the supplier e-mail sent): the page is
  // drawn again then; otherwise the cells are updated in place (rows and their buttons stay as they are). Each row keeps
  // what VDoc said (sorting, export); the Approver and Waiting columns, which say it too, are drawn again when shown or
  // sorting the list (1.64.1).
  const VDOC_COLUMNS = ['approver', 'waiting'];
  const onVdocChange = () => {
    if (destroyed || !local) return;
    const fresh = buildRows();
    if (!built || stageSignature(fresh) !== stagesSeen) {
      paint(fresh);
      return;
    }
    const lives = new Map(fresh.map((r) => [r.key, r.life]));
    for (const r of built.rows) if (lives.has(r.key)) r.life = lives.get(r.key);
    const sortedBy = sorters[stage]?.state?.by;
    if (stage !== 'drafts' && VDOC_COLUMNS.some((id) => sortedBy === id || columnsOf(ctx.settings, stage).includes(id))) {
      paint();
      return;
    }
    updateLifecycleCells(ctx, body);
    renderVdocState();
  };
  ctx.vdoc?.addEventListener('change', onVdocChange);
  // A note written or cleared (1.55): its mark by the PO's number follows.
  const onNotes = () => { if (!destroyed && local) paint(); };
  ctx.noteEvents?.addEventListener('change', onNotes);
  // A renewal hidden or postponed (1.63): To renew follows.
  const onRenewHidden = () => { if (!destroyed && !loading) renderAll(); };
  ctx.renewEvents?.addEventListener('change', onRenewHidden);
  // Talentia's lists read: drawn once what PO Boost keeps of them is saved too (each send's latest view, the ledger, this
  // month's receipts), in one redraw rather than two (1.64.1).
  let ordersTimer = null;
  // What this page shows of the browser's data (kept, or held by app.js), and when it last began reading it.
  const READS = new Set([store.KEYS.history, store.KEYS.drafts, store.KEYS.journals, store.KEYS.periods, store.KEYS.marks, store.KEYS.ledger,
    store.KEYS.receiptMonths, store.KEYS.receiptLocks]);
  ctx.onSessionChange = () => renderAll();
  ctx.onOrdersChange = () => {
    if (loading) return;
    clearTimeout(ordersTimer);
    ordersTimer = setTimeout(() => {
      ordersTimer = null;
      if (!loading) renderAll();
    }, 300);
  };
  // Drafts, send records, PO periods or the ledger changed (another PO Boost tab, Talentia's latest view saved, a period
  // set in a PO's details; app.js waits for things to settle): drawn again, unless a redraw reading them is on its way,
  // one read them since, or nothing this page shows changed (budgets): a ⋮ menu just opened stays as it is (1.64.1).
  ctx.onLocalDataChange = (change = null) => {
    if (ordersTimer || (change && (readAt > change.at || ![...change.keys].some((key) => READS.has(key))))) return;
    renderAll();
  };
  ctx.onLedgerChange = ctx.onLocalDataChange;
  keepAddress();
  renderAll().then(() => {
    if (!destroyed && connected()) refreshTalentia();
  });
  readClosed();
  return {
    destroy() {
      destroyed = true;
      headObserver?.disconnect();
      clearTimeout(ordersTimer);
      ctx.onSessionChange = null;
      ctx.onOrdersChange = null;
      ctx.onLocalDataChange = null;
      ctx.onLedgerChange = null;
      ctx.vdoc?.removeEventListener('change', onVdocChange);
      ctx.noteEvents?.removeEventListener('change', onNotes);
      ctx.renewEvents?.removeEventListener('change', onRenewHidden);
    },
  };
}
