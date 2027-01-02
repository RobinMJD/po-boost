import { h, icon, keepFocus, tabFor, debounce as debounceLinks } from '../ui/dom.js';
import { partialBanner } from '../ui/list-reads.js';
import { attributesOn, unreadAttributes } from '../ui/attributes-state.js';
import { readAttributes } from '../ui/attribute-job.js';
import { toast, confirmDialog, openModal, busyClick, progressPanel, connectPanel, copyText, attachMenu, menuItem, dataWait } from '../ui/components.js';
import { connectText, readErrorText } from '../ui/connect-note.js';
import { rowMenu, rowOpener, followRowMenu } from '../ui/row-menu.js';
import { poMenu, managedItem } from '../ui/po-actions.js';
import { poPdfItem } from '../ui/po-pdf.js';
import { t, tn, getLanguage, relativeTime, errorText } from '../lib/i18n.js';
import { ageOf } from '../lib/freshness.js';
import { draftTotal, cloneAsNewDraft, copiedFromOrder, openDrafts, readSource, unlistedOrder, keptEnough } from '../lib/model.js';
import { displayMoney, displayDate, todayIso } from '../lib/format.js';
import * as store from '../lib/store.js';
import { Phase, UNSAFE_TO_RESEND } from '../lib/talentia/service.js';
import { matchSentRecords } from '../lib/lifecycle.js';
import { STAGES, STAGE_FILTERS, STAGE_COLUMNS, stageOf, filtersOf, closedFiltersOf, routeOf, closedEntries, closedKey, orderFromLedger, closedLife, columnsOf, closedEntryOf, withColumns, attributeOfColumn } from '../lib/stages.js';
import { financeOf, periodRange, PERIODS } from '../lib/insights.js';
import { hrefOf, isOn, optInOn } from '../lib/features.js';
import { checkJournalStatus } from './review.js';
import { openPoDetails } from './po-details.js';
import { companyCode } from '../lib/vdoc/service.js';
import { openReceiptDialog, receivable, afterReceipt } from '../ui/receipt.js';
import { renderVdocChip, renderVdocBanner } from '../ui/approval.js';
import { redrawLifecycleCells, lifeOf, phaseText } from '../ui/lifecycle.js';
import { columnDef, columnHeader, sortsOf, actionsHeader, columnsDialog } from '../ui/po-columns.js';
import { saveTables } from '../ui/exports.js';
import { exportOrdersDialog } from '../ui/po-export.js';
import { missingReasons } from '../ui/export-scope.js';
import { poTables } from '../lib/reports.js';
import { createSorter, LONG_LIST } from '../ui/sort.js';
import { savedPeriodOf } from '../ui/pace.js';
import { renewalsOf, renewOrder, renewItem, periodOfOrder } from '../ui/renew.js';
import { startCarried } from '../ui/carry-over.js';
import { markFilters, storedFilters, saveFilters, filtering, toggleFavorite, coveredFilter } from '../ui/marks.js';
import { marksOf, emptyMarks, isFollowed, isFavorite, isManaged, matchesMarks, tagsOfOrder, markKey } from '../lib/marks.js';
import { monthsOfOrder } from '../lib/receipt-months.js';
import { poSummary } from '../lib/po-text.js';
import { bulkBar } from '../ui/bulk.js';
import { pickList } from '../ui/list-field.js';
import { openBatchReceipt } from '../ui/receipt-batch.js';
import { coveringOf, coveredFor, colleaguesOf, withCovering, coveredPeople, matchesWhose } from '../lib/cover.js';
import { poKey, orderKey } from '../lib/po-key.js';
import { shownLists, asOfMark, asOfTime, fullListRecent, leftSince } from '../ui/last-lists.js';
import { fullListFailedAt } from '../ui/full-list.js';
import { tabHidden, onShown } from '../lib/visibility.js';
import { recall, remember, forget, remembers } from '../lib/prefs-memory.js';
import { scopeCompanies, companyPicks, picksIn, pickTest, pickedScope } from '../lib/companies.js';
import { manyCompanies, companyPicker, picksLong, companyText } from '../ui/companies.js';
import { createPreloader } from '../ui/po-preload.js';
import { viewsMenu, viewItems } from '../ui/saved-views.js';
import { findView, viewState, sameViewState } from '../lib/saved-views.js';
import { knownName, nameOfLogin } from '../ui/people.js';
import { companionFilesOn, importPlanButton, planBanner, planChips, planNow } from '../ui/companion.js';
import { openPlanReview } from '../ui/receipt-review.js';
import { outboxDialog, waitingResults } from '../ui/service-actions.js';
import { serviceName } from '../lib/services.js';
import { personMatch, posOfParam } from '../lib/service-popup.js';
import { linksCount, linkedText } from '../ui/links.js';
import { cleanFilters, filterTest, appliesTo, problemOf } from '../lib/po-filters.js';
import { openAdvancedFilters, advancedChips, fieldReader, filterEnv, fieldLabel, filterText } from '../ui/advanced-filters.js';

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
// date). The stage, Mine or everyone's and the period are remembered across sessions (1.66, lib/prefs-memory.js; "Reset
// filters" forgets them); a view saved (1.66, lib/saved-views.js) is opened by its address (?view=…), which keeps it
// while the list shows it as saved.
// The lists show at once as PO Boost last read them (1.66, ui/last-lists.js), "as of" their time, until read live: no
// receipt is offered on a row shown from them. Long lists draw ROWS_STEP rows, more as the list scrolls (1.66).
const ROWS_STEP = 100;
// How long typing pauses before a long list is searched (1.81).
const SEARCH_PAUSE_MS = 160;
// Lists read this recently are not read again as the page opens (1.100).
const LISTS_FRESH_MS = 60000;
export function renderOrders(ctx, root) {
  const service = ctx.service;
  const lang = getLanguage();
  const on = (id) => isOn(ctx.settings, id);
  let { stage, filter: quick } = routeOf(ctx.routeParams, recall('orders.stage') || sessionStorage.getItem('orders.stage') || 'active');
  // A PO the address asks to open (?po=…, quick search, 1.33): opened once its row is there, then left out of the address.
  let openPo = /^\d{1,12}$/.test(ctx.routeParams?.get('po') || '') ? ctx.routeParams.get('po') : null;
  // Its company, when the address says it (1.71: several companies listed).
  const openCompany = /^[A-Za-z0-9_.-]{1,20}$/.test(ctx.routeParams?.get('company') || '') ? ctx.routeParams.get('company') : null;
  // Its Receive opened with it (1.77: a service's page said there was nothing to receive, the user receives in Talentia anyway).
  const openReceive = ctx.routeParams?.get('receive') === '1';
  // A person's POs to receive (1.77, the same): found by their name (`who`, the quick search filled with it), or, their page
  // naming them, those POs only (`pos`); none found: the whole list, said so (never an empty list).
  const person = (() => {
    const who = String(ctx.routeParams?.get('who') || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80);
    if (!who) return null;
    const pos = posOfParam(ctx.routeParams?.get('pos'));
    return { who, pos, match: pos.length ? null : personMatch(who), none: false, checked: false };
  })();
  // Mine (and the ones followed) or everyone's: as last chosen; else as Settings & help says.
  const keptScope = recall('orders.scope') || sessionStorage.getItem('orders.scope') || (sessionStorage.getItem('orders.colleagues') === '1' ? 'all' : null);
  let scope = keptScope === 'all' || keptScope === 'mine' ? keptScope : ctx.settings.colleagues === true ? 'all' : 'mine';
  let period = [recall('orders.period'), sessionStorage.getItem('orders.period')].find((p) => PERIODS.includes(p)) || 'all';
  // Some companies' POs only (1.71: one; 1.84: any set, several companies listed): [] for all of them. The address says
  // them (?companies=A,B: a link or a reload keeps them), else as last chosen.
  const askedCompanies = ctx.routeParams?.has('companies') ? companyPicks(ctx.routeParams.get('companies')) : null;
  let companyPick = askedCompanies || companyPicks(recall('orders.company'));
  if (askedCompanies) remember('orders.company', askedCompanies.length ? askedCompanies : null);
  let search = person && !person.pos.length ? person.who : '';
  // The saved view shown (1.66), while the list shows it as saved.
  let activeView = null;
  // The columns of a view being opened while they are saved (applyView): the view's own, until ctx.settings has them.
  let pendingColumns = null;
  let loading = false;
  let destroyed = false;
  let local = null;
  // Show only favorites and/or some tags, the POs managed, those of some colleagues covered for (kept for this browser tab).
  let marksFilter = null;
  // The advanced filters (1.92, lib/po-filters.js), kept for this browser tab, as favorites and tags are; each applies on
  // the tabs that have its field.
  let advanced = (() => { try { return cleanFilters(JSON.parse(sessionStorage.getItem('orders.advanced') || '[]')); } catch { return []; } })();
  // What they say of each row, by stage: read once, until they or what the rows come from changes.
  let advancedSeen = null;
  let renderSeq = 0;
  // When renderAll last began reading the browser's data (performance.now()).
  let readAt = 0;
  // POs whose approval the page shows (asked to VDoc after each render), and whether the next ask is forced.
  let shownPos = [];
  let forceVdoc = false;
  // The rows drawn last (for Export), and what decided each PO's stage (VDoc changing it redraws the page).
  let shownRows = [];
  // The rows the stages were last counted from (Refresh's tint, 1.74).
  let tabRows = [];
  let stagesSeen = '';
  // Every row the page can show, and what they were built from: kept while only how they are shown changes (the search,
  // a quick filter, the stage, the order), built again once anything they come from does (1.64.1).
  let built = null;
  // The rows ticked (their keys), and the last one ticked or unticked (Shift extends from it). A new stage starts with
  // none; rows the list no longer shows leave the selection.
  let selected = new Set();
  let lastTicked = null;
  let barSig = '';

  const tabsEl = h('div', {
    class: 'tabs stage-tabs', role: 'tablist', 'aria-label': t('or.stages'),
    onkeydown: (e) => {
      const next = tabFor(e, STAGES, stage);
      if (!next) return;
      if (next !== stage) setStage(next);
      tabButtons.get(next).focus();
    },
  });
  // The tabs are kept and updated in place: a click is lost when its button is replaced between press and release.
  const tabButtons = new Map(STAGES.map((id) => [id, h('button', {
    type: 'button', role: 'tab', 'data-testid': `stage-${id}`, 'data-stage': id, title: t(`or.stageHelp.${id}`),
    onclick: () => { if (stage !== id) setStage(id); },
  }, icon({ drafts: 'edit', approval: 'clock', active: 'truck', closed: 'checkCircle', all: 'list' }[id], { size: 14 }), t(`or.stage.${id}`))]));
  const toolbar = h('div', { class: 'toolbar or-toolbar', 'data-testid': 'orders-toolbar' });
  const filterBar = h('div');
  const marksBar = h('div');
  const filterRow = h('div', { class: 'filter-row', 'data-testid': 'orders-chips' }, filterBar, marksBar);
  const advancedRow = h('div', { class: 'af-chips', role: 'group', 'aria-label': t('af.title'), 'data-testid': 'af-chips', hidden: true });
  const notices = h('div');
  const bulkEl = h('div', { class: 'bulk-host', 'data-testid': 'bulk-host' });
  const body = h('div', { class: 'orders-body' });
  const searchInput = h('input', {
    class: 'input search', type: 'search', placeholder: t('or.search'), 'aria-label': t('or.search'), 'data-testid': 'orders-filter', value: search,
    oninput: (e) => { search = e.target.value; searched(); },
  });
  // Typing in a long list (1.81): drawn once the typing pauses, not at each key; a short list at once.
  let searchTimer = 0;
  // Said to screen readers once the typing stops (1.98): how many POs the search leaves.
  const foundEl = h('div', { class: 'sr-only', role: 'status', 'data-testid': 'orders-found' });
  let foundTimer = 0;
  function sayFound() {
    clearTimeout(foundTimer);
    foundTimer = setTimeout(() => {
      if (!destroyed) foundEl.textContent = search.trim() && stage !== 'drafts' && listsReady() ? tn('ov.k.pos', shownRows.length) : '';
    }, SEARCH_PAUSE_MS + 700);
  }
  function searched() {
    sayFound();
    clearTimeout(searchTimer);
    if ((built?.rows?.length || 0) < LONG_LIST) paint();
    else searchTimer = setTimeout(() => { if (!destroyed) paint(); }, SEARCH_PAUSE_MS);
  }
  // Refresh (1.74): in the head, beside the stages and Active's main action, named, with how old the list is (as the top
  // bar's data chip says it); "Reading…" while Talentia is read, tinted while the list shown is as last read.
  const refreshIcon = h('span', { class: 'rf-icon' }, icon('refresh', { size: 16 }));
  const refreshLabel = h('span', { class: 'rf-label' }, t('or.refresh'));
  const refreshAge = h('span', { class: 'rf-age', 'data-testid': 'orders-refresh-age' });
  const runRefresh = busyClick(() => refreshTalentia(), { quiet: true });
  const refreshBtn = h('button', {
    type: 'button', class: 'btn rf-btn', 'data-testid': 'orders-refresh', title: t('or.refreshTip'),
    // The page shows the wait (Talentia's steps): the button only waits with it.
    // Drawn again once the click's work has ended: every paint before that still finds it busy.
    onclick: async (event) => { await runRefresh(event); if (!destroyed) enableRefresh(); },
  }, refreshIcon, h('span', { class: 'rf-text' }, refreshLabel, refreshAge));
  // The list as shown (its stage, filters and order), each PO's state as the list says it (Reports on), with the columns
  // shown or the user's own (ui/po-export.js).
  const exportBtn = h('button', {
    type: 'button', class: 'btn icon-only no-print', 'data-testid': 'orders-export', title: t('or.exportTip'), 'aria-label': t('or.exportTip'), 'aria-haspopup': 'dialog',
    onclick: () => exportOrdersDialog(ctx, {
      stage, env, rows: sorters[stage]?.apply(shownRows) || shownRows, name: `${t('rp.orders.file')} - ${t(`or.stage.${stage}`)}`, companies: companiesOn(), ...exportScope(),
    }),
  }, icon('download', { size: 16 }));
  // The columns the stage shows, chosen (ui/po-columns.js).
  // This month's receipts still to do (Active), all in one screen (ui/receipt-batch.js).
  let dueRows = [];
  const receiveMonthBtn = h('button', {
    type: 'button', class: 'btn primary', 'data-testid': 'orders-receive-month', hidden: true,
    onclick: () => {
      const batch = () => openBatchReceipt(ctx, dueRows.map((r) => r.o), { onDone: afterReceipt(ctx) });
      // A receipt plan for this month (1.74): its review first, this screen one click away.
      if (planImport && planNow(ctx)) reviewPlan({ onWithout: batch });
      else batch();
    },
  }, icon('truck', { size: 16 }), h('span'));
  // A service's receipt plan imported from a file (1.69, ui/companion.js): Active, with a service allowed to send plans; its
  // review opens once imported (1.74, ui/receipt-review.js).
  const planImport = companionFilesOn(ctx) ? importPlanButton(ctx, { onImported: () => reviewPlan() }) : null;
  // The review of the plan in use, on Talentia's lists read live (not those kept: 1.66).
  const planOrders = () => [...(service.orders || []), ...(service.closedOrders?.company === service.scope ? service.closedOrders.orders || [] : [])];
  // Whose POs it offers (1.86): Mine's (the user's, managed, covered) or Everyone's, as the list shows now.
  const planWhose = { scope: () => scope, covering: () => covering(), marks: () => allMarks() };
  function reviewPlan({ onWithout = null, live = null } = {}) {
    if (!connected() || !stageReady('active') || keptAt() != null) {
      toast(t('ls.receiveWait'), 'info', 6000);
      return;
    }
    openPlanReview(ctx, {
      orders: planOrders, onDone: afterReceipt(ctx), onWithout, live, whose: planWhose,
    });
  }
  // A plan read live from its service's tab (1.75, ui/service-actions.js): its review opened once Active's lists are read.
  function reviewPending() {
    const p = ctx.pendingReview;
    if (!p || destroyed || stage !== 'active' || !connected() || !stageReady('active') || keptAt() != null) return;
    ctx.pendingReview = null;
    reviewPlan({ live: { tabId: p.tabId, request: p.request, service: p.service, scope: p.scope || {} } });
  }
  const onPlanReview = () => { if (!destroyed) reviewPending(); };
  // The results waiting to send to a service (1.75): a banner on Active, Send opens their dialog.
  let waiting = [];
  const readWaiting = () => waitingResults(ctx).then((w) => { waiting = w; if (!destroyed && local) renderNotices(); }, () => {});
  const onOutbox = () => readWaiting();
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
        iconName: on ? 'check' : 'user', title: knownName(c.code) || c.label, subtitle: [knownName(c.code) ? c.label : '', on ? t('cv.covering') : tn('cv.count', c.count)].filter(Boolean).join(' · '), testId: 'cover-item',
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
  // Views saved (1.66, ui/saved-views.js): this one saved, another opened (its address: the page opens on it).
  const viewOpts = { state: () => currentState(), current: () => activeView?.id || null, onOpen: (view) => ctx.navigate('orders', { stage: view.state.stage, filter: view.state.filter, view: view.id }) };
  const viewsEl = viewsMenu(ctx, viewOpts);
  // The view tools in one group (1.74.1), and, when the list is narrower, all of them in one View menu instead.
  const toolsGroup = h('div', { class: 'tb-tools', role: 'group', 'aria-label': t('or.viewTools') });
  const viewMenuBtn = h('button', { type: 'button', class: 'btn tb-viewmenu', 'data-testid': 'orders-view-menu', title: t('or.viewTools') },
    icon('sliders', { size: 16 }), h('span', null, t('or.viewMenu')), icon('chevronDown', { size: 14 }));
  const viewMenu = attachMenu(viewMenuBtn, (close) => [
    stage !== 'drafts' ? menuItem({ iconName: 'columns', title: t('cols.button'), testId: 'view-menu-columns', onClick: () => { close(); columnsDialog(ctx, stage, () => paint()); } }) : null,
    stage !== 'drafts' && on('reports') ? menuItem({ iconName: 'download', title: t('or.exportTip'), testId: 'view-menu-export', onClick: () => { close(); exportBtn.click(); } }) : null,
    stage !== 'drafts' ? h('div', { class: 'menu-sep', role: 'separator' }) : null,
    ...viewItems(ctx, viewOpts, close),
  ].filter(Boolean));
  viewMenu.wrap.classList.add('tb-viewmenu-wrap');
  // Every filter back to how the list opens (1.66), the choices remembered forgotten: shown while one is set.
  const resetBtn = h('button', { type: 'button', class: 'btn ghost', 'data-testid': 'orders-reset-filters', title: t('or.resetFiltersTip'), hidden: true, onclick: () => resetFilters() },
    icon('x', { size: 16 }), h('span', null, t('or.resetFilters')));
  const scopeSeg = h('div', { class: 'seg', role: 'group', 'aria-label': t('ov.scope'), 'data-testid': 'orders-scope' });
  // Closed and All: the period their POs are dated in (1.65), as the Finance pages choose it.
  const periodList = pickList({ id: 'orders-period', testId: 'orders-period', label: t('ov.period'), tip: t('or.periodTip'), sized: true, onChange: (v) => setPeriod(v) });
  const periodEl = h('div', { class: 'ov-period orders-period', title: t('or.periodTip') }, icon('calendar', { size: 16 }), periodList.el);
  const periodText = () => periodOptions.find((o) => o.value === period)?.label || t(`ov.period.${period}`, { name: '' });
  let periodOptions = [];
  // The companies listed (1.71): all of them, or some (1.84); shown while several are.
  // Rarely changed (1.73): an icon only while all count; the choice beside it otherwise ("3 companies", ui/companies.js).
  const pickCompanies = (next) => {
    companyPick = companyPicks(next);
    remember('orders.company', companyPick.length ? companyPick : null);
    keepAddress();
    paint();
  };
  const companyMenu = companyPicker(ctx, { testId: 'orders-company', compact: true, picks: () => companyPick, onChange: pickCompanies });
  const companyEl = companyMenu.el;
  const companiesListed = () => scopeCompanies(ctx.scope());
  // The companies picked that count now ([]: all), and a quick test of a row's (null: every company).
  const companiesOn = () => (manyCompanies(ctx) ? picksIn(companyPick, ctx.scope()) : []);
  const companyOn = () => companiesOn().length > 0;
  // Several companies' full list takes longer (1.71: minutes for thousands of POs): said so.
  const closedReadingText = () => (manyCompanies(ctx) ? t('or.closedReadingMany', { n: companiesListed().length }) : t('or.closedReading'));
  const syncCompany = () => companyMenu.sync();
  // Each period named as in the Finance overview ("This fiscal year (2026)"): its options drawn again when a name changes.
  function syncPeriod() {
    const today = todayIso();
    const fyStart = financeOf(ctx.settings).fyStart;
    const fyName = (r) => (r.first === r.last ? String(r.first) : `${r.first}/${String(r.last).slice(2)}`);
    const next = PERIODS.map((p) => {
      const r = periodRange(p, today, fyStart);
      return { value: p, label: t(`ov.period.${p}`, { name: r.first ? fyName(r) : '' }) };
    });
    if (next.some((o, i) => o.label !== periodOptions[i]?.label)) {
      periodOptions = next;
      periodList.setOptions(next);
    }
    if (periodList.value !== period) periodList.value = period;
  }
  const vdocChip = h('span', { class: 'vd-chip', 'data-testid': 'vdoc-status', hidden: true });
  const vdocBanner = h('div', { 'data-testid': 'vdoc-banner', hidden: true });
  const signInBtn = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'orders-signin', onclick: busyClick(() => ctx.signIn(), { quiet: true }) }, icon('login', { size: 16 }), t('s.signIn'));
  const retryConnectBtn = h('button', { type: 'button', class: 'btn', 'data-testid': 'orders-retry', onclick: busyClick(() => ctx.connect()) }, icon('refresh', { size: 16 }), t('s.retry'));

  // The title and the stages on one line; the list's tools on the next; then its quick filters, its favorites and tags,
  // and what the stage is for (1.35: the list keeps most of the screen).
  const titleEl = h('h1', { title: t('or.subtitle') }, t('or.title'));
  // Active's main action at the end of the title's line (1.66), not alone on a line of the tools when they wrap.
  receiveMonthBtn.classList.add('orders-head-action');
  // The page's actions (1.74.1): Refresh, Invoices (1.98, while an option showing them is on), Import receipt plan
  // (Active), then its main one.
  const invoicesBtn = optInOn(ctx.settings, 'payToCheck') || optInOn(ctx.settings, 'payDelays')
    ? h('a', { class: 'btn inv-btn', href: hrefOf('invoices'), 'data-testid': 'orders-invoices', title: t('pay.page.title') }, icon('wallet', { size: 16 }), h('span', null, t('nav.invoices')))
    : null;
  const headActions = h('div', { class: 'orders-head-actions' }, refreshBtn, invoicesBtn, planImport, receiveMonthBtn);
  const headEl = h('div', { class: 'orders-head' }, titleEl, tabsEl, headActions);
  root.append(headEl, toolbar, foundEl, filterRow, advancedRow, notices, vdocBanner, bulkEl, body);

  // The title and the stages on one line; the stages' icons only where the widest actions fit beside them too (1.98):
  // decided by the width alone, never by the actions of the stage shown, so the stages keep their place from one to the
  // next. (New purchase order is the menu's, and VDoc is a PO's link: 1.35.)
  const ICONS_FROM = 1440;
  let headWidth = 0;
  // What the line holds, as last fitted (1.98): measured again only once some of it changed. Any action added to
  // `headActions` counts, by its words (`data-full` for one whose words are shortened here).
  let fitted = '';
  const headHolds = () => JSON.stringify([headWidth, getLanguage(), titleEl.textContent, stage, tabsEl.textContent, tabsEl.querySelectorAll('.data-wait').length,
    [...headActions.children].map((b) => [b.hidden, b.dataset.full ?? b.textContent, b.dataset.short, b.dataset.state])]);
  const fitHead = () => {
    if (!headEl.isConnected) return;
    const holds = headHolds();
    if (holds === fitted) return;
    fitted = holds;
    headEl.classList.toggle('tight', headEl.clientWidth < ICONS_FROM);
    // Receive this month (1.66): its count alone beside the stages when its words would put it on a line of its own;
    // Refresh (1.74) gives way first: its age, then its word (an icon, named on hover).
    const label = receiveMonthBtn.lastChild;
    label.textContent = receiveMonthBtn.dataset.full || '';
    receiveMonthBtn.classList.remove('compact');
    refreshBtn.classList.remove('rf-short', 'rf-icon-only');
    planImport?.classList.remove('compact');
    invoicesBtn?.classList.remove('compact');
    // In turn, until they fit beside the stages: Refresh's age (then in its tooltip), Receive this month's words,
    // Import receipt plan's words (then its tooltip), Invoices' word, Refresh's word. Still on a line of their own:
    // Refresh keeps its word there.
    const wraps = () => headActions.getBoundingClientRect().top > tabsEl.getBoundingClientRect().top + 4;
    if (wraps()) refreshBtn.classList.add('rf-short');
    if (!receiveMonthBtn.hidden && wraps()) {
      label.textContent = receiveMonthBtn.dataset.short || '';
      receiveMonthBtn.classList.add('compact');
    }
    if (planImport && !planImport.hidden && wraps()) planImport.classList.add('compact');
    if (wraps()) invoicesBtn?.classList.add('compact');
    if (wraps()) refreshBtn.classList.add('rf-icon-only');
    if (wraps()) refreshBtn.classList.remove('rf-icon-only');
  };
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
  // Found by a colleague's name too, when known (1.66, ui/people.js).
  const textOf = (r) => (r.text ??= [r.o.number, r.o.description, r.o.supplierName, r.o.supplierCode, r.o.createdBy, r.o.requester, knownName(r.o.requester), knownName(r.o.createdBy), r.sent ? 'PO Boost' : '',
    ...tagsOfOrder(marks(), r.o).map((tg) => tg.name)].filter(Boolean).join(' ').toLowerCase());
  const matchOf = (r) => {
    if (personOn() && person.pos.length) return person.pos.some((p) => p.po === r.o.number && (!p.company || String(r.o.company || '') === p.company));
    if (personOn() && person.match) return person.match(textOf(r));
    const w = words();
    return !w || textOf(r).includes(w);
  };
  // Whether a row matches the search, worked out once per row and search for the stages' counts, the list and "found in"
  // (1.81: a long list is searched once per key, not once per stage).
  let matchMemo = { search: null, person: null, seen: new WeakMap() };
  const rowMatches = (r) => {
    if (matchMemo.search !== search || matchMemo.person !== person) matchMemo = { search, person, seen: new WeakMap() };
    let m = matchMemo.seen.get(r);
    if (m === undefined) matchMemo.seen.set(r, (m = matchOf(r)));
    return m;
  };
  // The person filter (1.77) while it holds: its name still the search (or their POs), and it found some.
  const personOn = () => !!person && !person.none && (person.pos.length ? !search.trim() : search === person.who);
  // Mine (with those followed, covered for or managed), or everyone's; `extra`: shown anyway (a send of the user's).
  const scoped = (o, extra = false) => scope === 'all' || o.mine || extra || isFollowed(marks(), o) || !!coveredFor(o, covering()) || managedOf(o);

  // How far Talentia's lists can tell which sends they hold.
  function compared() {
    if (!connected()) return 'none';
    if (loading || (service.receptionListOk == null && service.state.receptions !== false)) return 'loading';
    if (service.ordersComplete === false || service.receptionListOk === false || service.state.receptions === false) return 'partial';
    return 'full';
  }
  // This company's lists as read live: shown while they are read again (1.100).
  const liveRows = () => service.ordersScope === service.scope;
  // Read again with nothing live to show meanwhile.
  const blank = () => loading && !liveRows();
  // Whether Talentia's lists are there to show (the stages but Drafts and Closed need them).
  const listsReady = () => connected() && !blank();
  // Approved POs (Talentia's receipts list) still read in the background after connecting: Active and All wait for them,
  // their progress shown, never an empty list or counts of 0 meanwhile (1.63.1).
  const receptionsPending = () => connected() && service.receptionLoading === true;
  // The lists as PO Boost last read them shown meanwhile (1.66): when they are what the stages show (`keptAt`), they are
  // ready, "as of" that time.
  let listsMemo = null;
  const lists = () => {
    const from = [service.orders, ctx.keptLists, service.closedOrders, service.state, service.receptionLoading, service.scope, ctx.settings];
    if (!listsMemo || from.some((x, i) => x !== listsMemo.from[i])) listsMemo = { from, value: shownLists(ctx) };
    return listsMemo.value;
  };
  const keptAt = () => (loading ? null : lists().keptAt);
  const stageReady = (id) => keptAt() != null || (listsReady() && !((id === 'active' || id === 'all') && receptionsPending()));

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
    const shown = lists();
    const orders = shown.orders;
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
      rows.push({ key: `o:${o.company}|${o.number}|${o.id}`, kind: 'order', o, sent, src, life, stage: stageOf(life), filters: filtersOf(life), stale: shown.stale.has(o) });
    }
    const company = shown.company;
    const listed = new Set(orders.map(orderKey));
    // A send to check stays one (In approval), whatever the lists said before.
    const byKey = new Map(unmatched.filter((e) => e.poNumber && e.phase !== Phase.NEEDS_ATTENTION).map((e) => [poKey(e.draft?.company || e.company || company, e.poNumber), e]));
    const used = new Set();
    // Talentia's POs received in full and closed POs (1.52): what its full list says of them (1.65, read after connecting
    // when due, 1.66, and when Closed or All shows), as last read until then.
    const closedListed = shown.closed?.orders || [];
    const closedStale = !!shown.closed?.kept;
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
      rows.push({ key: `c:${key}|${c.id}`, kind: 'ledger', listed: true, o, sent, src: { ledger: entry }, life, stage: 'closed', filters: closedFiltersOf(life), stale: closedStale });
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

  const listedDrafts = () => openDrafts(local?.drafts, local?.history, local?.journals);
  const draftsShown = () => listedDrafts().filter((d) => matches(d.description, d.supplier?.label, d.supplier?.code));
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
  // `filters`: the advanced filters applied (those set; [] for none).
  const inStage = (rows, id, dated = true, filters = advanced) => {
    let shown = id === 'all' ? rows : rows.filter((r) => r.stage === id);
    const inCompanies = pickTest(companiesOn());
    if (inCompanies) shown = shown.filter((r) => inCompanies(r.o.company));
    if (dated && periodOn(id)) shown = shown.filter(inPeriod);
    const passes = filters === advanced ? advancedTest(id) : filterTest(filters, id, fieldReader(ctx), filterEnv(ctx));
    return passes ? shown.filter(passes) : shown;
  };
  function advancedTest(id) {
    if (!advanced.length) return null;
    // "This quarter" and "me" are read anew when the day, the fiscal year or the user changes.
    const env = filterEnv(ctx);
    const on = `${env.today} ${env.fyStart} ${ctx.service.state.requester || ''}`;
    if (advancedSeen?.of !== advanced || advancedSeen.owners !== ctx.owners || advancedSeen.on !== on) advancedSeen = { of: advanced, owners: ctx.owners, on, stages: new Map() };
    if (!advancedSeen.stages.has(id)) {
      const test = filterTest(advanced, id, fieldReader(ctx), env);
      const seen = new WeakMap();
      advancedSeen.stages.set(id, test && ((r) => {
        if (!seen.has(r)) seen.set(r, test(r));
        return seen.get(r);
      }));
    }
    return advancedSeen.stages.get(id);
  }
  // Those that apply on the tab shown.
  const advancedOn = () => (stage === 'drafts' ? [] : advanced.filter((f) => appliesTo(f, stage) && !problemOf(f)));
  const keepAdvanced = (next) => {
    advanced = next;
    if (next.length) sessionStorage.setItem('orders.advanced', JSON.stringify(next));
    else sessionStorage.removeItem('orders.advanced');
  };
  const setAdvanced = (next) => {
    keepAdvanced(next);
    paint();
  };
  const editAdvanced = (field = null) => openAdvancedFilters(ctx, {
    stage, filters: advanced, field, onApply: setAdvanced,
    rowsFor: (filters) => inStage(rowsNow(), stage, true, filters).filter((r) => !quick || r.filters.has(quick)).filter(rowMatches),
  });
  const advancedCount = h('span', { class: 'n' });
  const advancedBtn = h('button', { type: 'button', class: 'btn af-btn', 'data-testid': 'orders-advanced', 'aria-haspopup': 'dialog', onclick: () => editAdvanced() }, icon('filter', { size: 16 }), h('span', { class: 'lb' }, t('af.title')), advancedCount);
  function renderAdvanced() {
    const n = stage === 'drafts' ? 0 : advanced.length;
    advancedBtn.classList.toggle('on', n > 0);
    advancedBtn.title = n ? tn('af.tipOn', n) : t('af.tip');
    advancedCount.textContent = n ? String(n) : '';
    advancedCount.hidden = !n;
    advancedRow.hidden = !n;
    advancedRow.replaceChildren(...(n ? advancedChips(ctx, {
      filters: advanced, stage, onEdit: editAdvanced,
      onRemove: (field) => {
        const i = advanced.findIndex((f) => f.field === field);
        setAdvanced(advanced.filter((f) => f.field !== field));
        const next = advanced[i] || advanced[i - 1];
        ((next && advancedRow.querySelector(`[data-testid="af-remove-${next.field}"]`)) || advancedBtn).focus();
      },
      onClear: () => { setAdvanced([]); advancedBtn.focus(); },
    }) : []));
  }
  // What a stage shows from Talentia's lists is known once they are read; Drafts and Closed come from this browser.
  const fromTalentia = (id) => id === 'approval' || id === 'active' || id === 'all';

  // The address says the stage and its quick filter (and the view saved shown, 1.66), so that a reload (or Back) shows the
  // same; never a new page.
  const keepAddress = () => history.replaceState(null, '', hrefOf('orders', { stage, filter: quick, view: activeView?.id, companies: companyPick.join(',') || null }));
  function setStage(next, nextFilter = null) {
    if (next !== stage) selected = new Set();
    stage = next;
    quick = STAGE_FILTERS[next]?.includes(nextFilter) ? nextFilter : null;
    remember('orders.stage', next);
    keepAddress();
    paint();
    readClosed();
  }

  // Talentia's full list (1.65, its "Tous": its POs received in full and closed ones too): read after connecting when due,
  // behind the approved POs (1.66, lib/talentia/service.js); when Closed or All shows, unless read in the last 6 hours (in
  // this page, kept with the lists or as the ledger says: then shown "as of" that time, 1.66), or on a refresh there.
  // A read on its way (that one, another page's) is followed, never begun again.
  let closedReading = false;
  const readsClosed = (id) => id === 'closed' || id === 'all';
  // Whether it is on its way (1.66): being read, or to be read once the approved POs are.
  const fullListReading = () => connected() && (!!service.closedLoading || service.closedPending === true);
  // Or to be read after connecting (the user has the receipts function, as far as known).
  const fullListComing = () => fullListReading() || (service.state.status === 'connecting' && service.state.receptions !== false);
  // This company's, read (since PO Boost opened), or as last read (1.66: shown "as of" its time meanwhile).
  const fullListKnown = () => !!lists().closed;
  // Not by itself while the tab is hidden (1.66): as it shows again.
  function readClosed({ force = false } = {}) {
    if (!connected() || closedReading || !readsClosed(stage) || !service.loadClosedOrders) return null;
    if (!force && tabHidden()) return null;
    const known = service.closedOrders;
    // One that failed in the last 10 minutes is not tried again by itself (no loop).
    const tried = known && known.company === service.scope && Date.now() - known.at < 10 * 60e3
      && (known.ok === false || !leftSince(ctx, service.scope, known.at, { ledger: local?.ledger }));
    if (!service.closedLoading && !force && (tried || Date.now() - fullListFailedAt(service) < 10 * 60e3 || fullListRecent(ctx, service.scope, { ledger: local?.ledger }))) return null;
    closedReading = true;
    if (local) paint();
    return service.loadClosedOrders().catch((err) => toast(readErrorText(err), 'bad', 6000)).finally(() => {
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
    remember('orders.scope', next);
    paint();
  };
  const setPeriod = (next) => {
    period = next;
    remember('orders.period', next);
    paint();
  };
  // What "Reset filters" sets back (1.66): Mine or everyone's as Settings & help says, every period, no quick filter,
  // favorites, tags, colleague, advanced filter (1.92) or search; the choices remembered forgotten.
  const scopeDefault = () => (ctx.settings.colleagues === true ? 'all' : 'mine');
  // On Drafts only the search applies (1.99): the other tabs' filters change nothing there.
  const filtered = () => (stage === 'drafts' ? !!search.trim()
    : scope !== scopeDefault() || period !== 'all' || !!quick || !!search.trim() || filtering(shownFilter()) || companyOn() || advanced.length > 0 || remembers('orders.scope', 'orders.period'));
  // What an export of the list says before it is saved (1.92, ui/export-scope.js): the filters that limit it, in words (whose,
  // the period and the companies said even while all count), and why POs may be missing from it.
  function exportScope() {
    const f = shownFilter();
    const names = f.tags.map((id) => allMarks().tags.find((tg) => tg.id === id)?.name).filter(Boolean);
    const only = [f.managed ? t('mg.chip') : '', f.favorites ? t('mk.favorites') : ''].filter(Boolean);
    const mine = t('ov.scope.mine');
    return {
      filters: [
        { id: 'tab', label: t('xw.tab'), value: t(`or.stage.${stage}`) },
        { id: 'scope', label: t('ov.scope'), value: scope === 'mine' && covering().length ? t('cvf.mineWith', { mine, names: covering().map((c) => nameOfLogin(c)).join(', ') }) : t(`ov.scope.${scope}`) },
        { id: 'quick', label: t('xw.quick'), value: quick ? t(`or.f.${quick}`) : '' },
        { id: 'period', label: t('ov.period'), value: readsClosed(stage) ? periodText() : '' },
        { id: 'company', label: t('co.filter'), value: manyCompanies(ctx) ? picksLong(ctx, companiesOn()) : '' },
        { id: 'search', label: t('xw.search'), value: personOn() ? person.who : search.trim() },
        { id: 'only', label: t('xw.only'), value: only.join(', ') },
        { id: 'tags', label: t('xw.tags'), value: names.join(', ') },
        { id: 'covered', label: t('xw.covered'), value: f.covered.map((c) => nameOfLogin(c)).join(', ') },
        ...advancedOn().map((x) => ({ id: `af-${x.field}`, label: fieldLabel(x.field), value: filterText(ctx, x, { max: 10 }) })),
      ].filter((x) => x.value),
      missing: [...unreadSaid(), ...missingReasons(ctx, { full: lists().closed?.at ?? null, needsFull: readsClosed(stage), company: pickedScope(companiesOn(), ctx.scope?.() || '') })],
    };
  }
  // Attributes shown, sorted or filtered by (1.97): the POs of the tab whose attributes are not read yet, before the
  // advanced filters (a filter on an attribute leaves them out).
  const usesAttributes = () => attributesOn(ctx) && stage !== 'drafts' && (columnsOf(ctx.settings, stage).some(attributeOfColumn)
    || !!attributeOfColumn(sorters[stage]?.state?.by || '') || advancedOn().some((f) => attributeOfColumn(f.field)));
  const unreadHere = () => (usesAttributes() && local ? unreadAttributes(inStage(rowsNow(), stage, true, []).map((r) => r.o)) : { read: [], gone: [] });
  const unreadSaid = () => {
    const x = unreadHere();
    const n = x.read.length + x.gone.length;
    return n ? [tn('at.unread.export', n)] : [];
  };
  function resetFilters() {
    forget('orders.scope', 'orders.period', 'orders.company');
    companyPick = [];
    sessionStorage.removeItem('orders.scope');
    sessionStorage.removeItem('orders.period');
    scope = scopeDefault();
    period = 'all';
    quick = null;
    search = '';
    searchInput.value = '';
    marksFilter = { favorites: false, managed: false, tags: [], covered: [] };
    saveFilters('orders.marks', marksFilter);
    keepAdvanced([]);
    keepAddress();
    paint();
    searchInput.focus();
  }

  // The view as shown now (1.66, lib/saved-views.js): what a view saved keeps.
  const currentState = () => viewState({
    stage, filter: quick, period, scope, marks: shownFilter(), search, columns: stage === 'drafts' ? null : pendingColumns?.stage === stage ? pendingColumns.columns : columnsOf(ctx.settings, stage), sort: sorters[stage]?.state || null,
    advanced: stage === 'drafts' ? [] : advanced,
  });
  // A view saved, shown as saved: its stage, filters, period, scope, search, order and columns (the stage's columns as
  // set: kept as the view's).
  function applyView(view) {
    const v = view.state;
    activeView = view;
    if (v.stage !== stage) selected = new Set();
    stage = v.stage;
    quick = v.filter;
    period = v.period;
    scope = v.scope;
    search = v.search;
    searchInput.value = v.search;
    marksFilter = { ...v.marks };
    saveFilters('orders.marks', marksFilter);
    keepAdvanced(v.advanced || []);
    sorters[stage]?.set(v.sort);
    remember('orders.stage', stage);
    remember('orders.scope', scope);
    remember('orders.period', period);
    if (v.columns && v.columns.join() !== columnsOf(ctx.settings, stage).join()) {
      const pending = { stage: v.stage, columns: v.columns };
      pendingColumns = pending;
      ctx.saveSettings((cur) => ({ columns: withColumns(cur, v.stage, v.columns).columns || null })).catch(() => {}).finally(() => {
        if (pendingColumns === pending) pendingColumns = null;
        if (!destroyed) paint();
      });
    }
    keepAddress();
  }
  // The view saved shown is no longer as saved once anything is changed: the address and the menu stop naming it.
  function followView() {
    if (!activeView) return;
    const saved = findView(ctx.settings.savedViews, activeView.id);
    if (saved && sameViewState(saved.state, currentState())) return;
    activeView = null;
    keepAddress();
    ctx.rerenderNav?.();
  }

  // Each stage sorted by the column the user picks (ui/sort.js), kept per stage; newest first until then.
  const sorters = Object.fromEntries(Object.entries(STAGE_COLUMNS).map(([id, cols]) => [id, createSorter(`orders.${id}`, sortsOf(cols), () => paint(), { more: (id) => (attributeOfColumn(id) ? columnDef(id).sort : null) })]));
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

  // `from`: the PO it was sent as (1.70: its review asks whether the new PO continues it).
  async function useAsStart(draft, label, from = null) {
    const copy = cloneAsNewDraft(draft, { copiedFrom: { kind: 'history', label, ...(from?.number ? { from: { company: String(from.company || draft.company || ''), number: String(from.number) } } : {}) } });
    if (await startCarried(ctx, copy)) ctx.navigate('new');
  }

  let usingOrder = false;
  async function useOrderAsStart(o) {
    // One PO at a time (also from the details dialog): a second one would race the first.
    if (usingOrder) return;
    usingOrder = true;
    if (!unlistedOrder(o)) toast(t('sf.loadingPo', { po: o.number }), 'info');
    try {
      const details = await readSource(service, o);
      if (!(await startCarried(ctx, cloneAsNewDraft(details, { copiedFrom: copiedFromOrder(o, details) })))) return;
      if (details.headerOnly && !details.asRead) toast(t('sf.headerOnly', { po: o.number }), 'info', 7000);
      if (details.truncated) toast(t('np.copiedTruncated', { total: details.lineCount, kept: details.lines.length }), 'bad', 9000);
      ctx.navigate('new');
    } catch (err) {
      toast(readErrorText(err), 'bad', 6000);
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
  // came from a file (what a file says is not proof), from Talentia while it lists it; one it no longer lists, from what
  // was sent, else its header as last read.
  function useAgainOf(r) {
    const fromRecord = !!r.sent?.draft && !r.sent.importedAt;
    if (r.kind === 'order' || r.listed) return { run: fromRecord ? () => useAsStart(r.sent.draft, `PO ${r.o.number}`, r.o) : () => useOrderAsStart(r.o), tip: fromRecord ? t('or.useAgainSentTip') : t('or.useAgainTalentiaTip') };
    if (r.sent?.draft) return { run: () => useAsStart(r.sent.draft, r.o.number ? `PO ${r.o.number}` : r.o.description, r.o.number && !unlistedOrder(r.o) ? r.o : null), tip: t('or.useAgainSentTip') };
    if (r.kind === 'ledger' && keptEnough(r.o)) return { run: () => useOrderAsStart(r.o), tip: t('or.useAgainKeptTip') };
    return null;
  }
  const onCheckOf = (r) => (r.sent ? () => checkSent(r.sent) : null);
  // Renewed from what can be copied, over its period (approval pending: nothing to renew yet).
  const renewableOf = (r) => !!useAgainOf(r) && !!periodOfOrder(r.o, local?.periods);

  function openRow(r, focus = null, { receive = false } = {}) {
    const again = useAgainOf(r);
    // Offered once the PO's page shows it approved (a PO approved while open, 1.93.1).
    const onRenew = r.kind !== 'record' && renewableOf(r) ? () => renewOrder(ctx, r.o, { sent: r.sent, periods: local?.periods }) : null;
    if (r.kind === 'order') {
      return openPoDetails(ctx, r.o, {
        sent: r.sent, onUseAgain: again?.run || null, onCheck: onCheckOf(r), focus, renewal: r.renew || null, receive, onRenew,
      });
    }
    if (r.kind === 'ledger') return openPoDetails(ctx, r.o, { sent: r.sent, archived: !r.listed, onUseAgain: again?.run || null, onRenew });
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
          renewableOf(r) ? renewItem(ctx, o, { sent: r.sent, periods: local?.periods }) : null,
          poPdfItem(ctx, o),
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
        poPdfItem(ctx, { number: e.poNumber, company: e.draft?.company || e.company || '' }),
        'sep',
        e.poNumber ? { id: 'copy-number', iconName: 'hash', label: t('ra.copyNumber'), onSelect: () => copyText(e.poNumber, t('ra.copiedNumber', { po: e.poNumber })) } : null,
        { id: 'check', iconName: 'refresh', label: t('or.check'), onSelect: () => checkSent(e) },
      ],
    });
  }

  function actionsOf(r) {
    if (r.kind === 'ledger') return [closedMenu(r)];
    if (r.kind === 'record') return [recordMenu(r)];
    // A row shown as last read (1.66): no receipt until Talentia's list is read live.
    const live = !r.stale && connected();
    const receive = live && receivable(r.o) ? () => openReceiptDialog(ctx, r.o, { onDone: afterReceipt(ctx) }) : null;
    const again = useAgainOf(r);
    return [
      receive && stage === 'active' ? h('button', {
        type: 'button', class: `btn sm rc-go${['due', 'missing'].includes(r.life?.month) ? ' primary' : ''}`, 'data-testid': 'receipt-open',
        title: t('rc.receiveTip', { po: r.o.number }), 'aria-label': t('rc.receiveTip', { po: r.o.number }), onclick: receive,
      }, icon('truck', { size: 15 })) : null,
      !live && stage === 'active' && receivable(r.o) ? h('button', {
        type: 'button', class: 'btn sm rc-go', 'data-testid': 'receipt-wait', disabled: true, title: t('ls.receiveWait'), 'aria-label': t('ls.receiveWait'),
      }, icon('truck', { size: 15 })) : null,
      poMenu(ctx, r.o, {
        sent: r.sent, open: (focus) => openRow(r, focus), useAgain: again?.run, useTip: again?.tip, marks: on('marks') ? marks() : null, managedMarks: allMarks, onSupplier: showSupplier, receive,
        renew: r.stage !== 'approval' ? () => renewItem(ctx, r.o, { sent: r.sent, periods: local?.periods }) : null,
      }),
    ].filter(Boolean);
  }

  const env = {
    ctx, lang, on, marks, covered: (o) => coveredFor(o, covering()), managed: managedOf, get periods() { return local?.periods || null; }, get stage() { return stage; }, open: (r, focus) => openRow(r, focus), onCheck: onCheckOf,
    shows: (id) => columnsOf(ctx.settings, stage).includes(id),
    // A companion's receipt plan's chips under the description (1.69), in Active.
    plan: (o) => (planImport && stage === 'active' ? planChips(ctx, o) : null),
    // How many POs it is linked to (1.70, ui/links.js).
    linked: (o) => {
      const n = linksCount(ctx, o);
      return n ? h('span', { class: 'chip lk-row', 'data-testid': 'row-linked', title: linkedText(n) }, icon('layers', { size: 11 }), String(n)) : null;
    },
  };

  // How many rows the list draws (1.66), and of which list; what reads ahead the row under the pointer (1.66).
  const drawn = { sig: '', count: ROWS_STEP };
  let moreWatch = null;
  const preloader = createPreloader(ctx);
  let stopPreload = null;
  function poTable(id, rows, base = null) {
    const cols = columnsOf(ctx.settings, id);
    const sorter = sorters[id];
    const ordered = sorter.apply(rows, base);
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
    // Someone else's PO (1.86: neither the user's, covered nor managed), marked along its row.
    const whoseOfRow = (r) => (r.o?.mine === false ? (coveredFor(r.o, covering()) ? 'covering' : managedOf(r.o) ? 'managed' : 'other') : null);
    const rowEl = (r, i) => h('tr', {
      'data-po': r.o.number || null, 'data-record': r.kind === 'record' ? r.sent.id : null, 'data-kind': r.kind, 'data-stage': r.stage,
      'data-poboost': r.sent ? '1' : null, 'data-key': r.key, 'data-stale': r.stale ? '1' : null, 'data-whose': whoseOfRow(r),
      class: `clickable${selected.has(r.key) ? ' selected' : ''}${r.stale ? ' stale' : ''}`, onclick: rowOpener(() => openRow(r)),
    }, h('td', { class: 'sel' }, box(r, i)), ...cols.map((c) => columnDef(c).cell(r, env)), h('td', { class: 'actions' }, ...actionsOf(r)));
    // Long lists (1.66): ROWS_STEP rows drawn, ROWS_STEP more as the list scrolls near its end, or all at once; as many as
    // before when the same list is drawn again (its data read again), ROWS_STEP again for another list or order. Search,
    // filters, counts, the selection, Copy and Export cover every row, drawn or not.
    const sig = JSON.stringify([id, quick, words(), shownFilter(), scope, period, companiesOn(), sorter.state, advanced]);
    if (sig !== drawn.sig) Object.assign(drawn, { sig, count: ROWS_STEP });
    const tbody = h('tbody', null, ...ordered.slice(0, drawn.count).map(rowEl));
    const more = h('tr', { class: 'more-row', 'data-testid': 'orders-more' }, h('td', { colspan: String(cols.length + 2) },
      h('span', { class: 'muted', 'data-testid': 'orders-more-text' }), ' ',
      h('button', { type: 'button', class: 'btn sm', 'data-testid': 'orders-show-all', onclick: () => grow(ordered.length) }, h('span'))));
    const sayMore = () => {
      more.querySelector('[data-testid="orders-more-text"]').textContent = t('or.moreShown', { shown: Math.min(drawn.count, ordered.length), total: ordered.length });
      more.querySelector('[data-testid="orders-show-all"] span').textContent = t('or.showAll', { n: ordered.length });
    };
    function grow(to) {
      const from = tbody.querySelectorAll('tr[data-key]').length;
      drawn.count = Math.min(ordered.length, Math.max(to, drawn.count));
      more.before(...ordered.slice(from, drawn.count).map((r, k) => rowEl(r, from + k)));
      if (drawn.count >= ordered.length) {
        moreWatch?.disconnect();
        more.remove();
      } else sayMore();
    }
    moreWatch?.disconnect();
    moreWatch = null;
    if (ordered.length > drawn.count) {
      sayMore();
      tbody.append(more);
      if (typeof IntersectionObserver === 'function') {
        moreWatch = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) grow(drawn.count + ROWS_STEP); }, { rootMargin: '600px 0px' });
        moreWatch.observe(more);
      }
    }
    // Read ahead while the pointer rests on a row (1.66, ui/po-preload.js): a PO Talentia lists, as read live.
    const byKey = new Map(ordered.map((r) => [r.key, r]));
    stopPreload?.();
    stopPreload = preloader.watch(tbody, (tr) => {
      const r = byKey.get(tr.dataset.key);
      return r && !r.stale && (r.kind === 'order' || (r.kind === 'ledger' && r.listed)) ? r.o : null;
    });
    return listCard(h('table', { class: `table orders-table${cols.length > 6 ? ' many-cols' : ''}`, 'data-testid': 'talentia-table', 'data-stage': id, 'data-rows': String(ordered.length) },
      h('thead', null, h('tr', null, h('th', { class: 'sel' }, all), ...cols.map((c) => columnHeader(c, sorter)), actionsHeader())),
      tbody));
  }
  // Printing shows every row (1.66).
  const printAll = () => body.querySelector('[data-testid="orders-show-all"]')?.click();
  window.addEventListener('beforeprint', printAll);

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
      // Rows shown as last read (1.66): no receipt until Talentia's list is read live.
      onReceive: (list) => {
        const live = connected() ? list.filter((r) => !r.stale) : [];
        if (!live.length) toast(t('ls.receiveWait'), 'info', 6000);
        else openBatchReceipt(ctx, live.map((r) => r.o), { onDone: afterReceipt(ctx) });
      },
      exportRows: on('reports') ? (list) => exportOrdersDialog(ctx, {
        stage, env, rows: sorters[stage]?.apply(list) || list, name: `${t('rp.orders.file')} - ${t('bk.selection')}`, selection: true, companies: companiesOn(), ...exportScope(),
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
    tabRows = rows;
    // What each Talentia stage still waits for (1.66): its mark says it, in place of its count until first known (its
    // count beside it while read again). In approval: the entry list; Active: the receipts list; Closed: the full list;
    // All: the three. Drafts never; signed out, none.
    const st = service.state.status;
    const entryWait = st === 'connecting' || (connected() && loading);
    const receptionWait = entryWait || receptionsPending();
    const fullWait = fullListComing();
    const waits = {
      approval: entryWait ? t('or.waitEntry') : null,
      active: receptionWait ? t('or.waitReception') : null,
      closed: fullWait ? closedReadingText() : null,
      all: entryWait ? t('or.waitEntry') : receptionWait ? t('or.waitReception') : fullWait ? closedReadingText() : null,
    };
    const count = (id) => {
      if (id === 'drafts') return draftsShown().length;
      if (fromTalentia(id) && !stageReady(id)) return null;
      if (readsClosed(id) && waits[id] && !fullListKnown()) return null;
      return inStage(rows, id).filter(rowMatches).length;
    };
    // A count of POs as last read (1.66): said so, in a quieter style, until read live.
    const staleAt = (id) => {
      if (id === 'drafts') return null;
      const kept = inStage(rows, id).filter((r) => r.stale);
      if (!kept.length) return null;
      const shown = lists();
      return kept.some((r) => r.kind === 'order') ? shown.keptAt : shown.closed?.at ?? null;
    };
    if (!tabsEl.firstChild) tabsEl.append(...tabButtons.values());
    for (const id of STAGES) {
      const n = count(id);
      const wait = waits[id] ? dataWait(waits[id], { testId: `stage-wait-${id}` }) : null;
      const old = n == null ? null : staleAt(id);
      const tab = tabButtons.get(id);
      tab.setAttribute('aria-selected', String(stage === id));
      tab.tabIndex = stage === id ? 0 : -1;
      const next = n == null ? (wait ? h('span', { class: 'count wait' }, wait) : null)
        : h('span', { class: `count${old ? ' stale' : ''}`, 'data-stale': old ? '1' : null, 'data-tip': old ? t('ls.countAsOf', { when: asOfTime(old) }) : null }, String(n), wait);
      const shown = tab.querySelector(':scope > .count');
      if (!next) shown?.remove();
      else if (!shown) tab.append(next);
      else if (!shown.isEqualNode(next)) shown.replaceWith(next);
    }
    drawRefresh();
    fitHead();
  }

  // The chips' row faded at an edge with more beyond it (1.74.1).
  function fadeChips() {
    requestAnimationFrame(() => {
      const more = filterRow.scrollWidth - filterRow.clientWidth;
      filterRow.classList.toggle('fade-start', filterRow.scrollLeft > 1);
      filterRow.classList.toggle('fade-end', more > 1 && filterRow.scrollLeft < more - 1);
    });
  }
  filterRow.addEventListener('scroll', fadeChips, { passive: true });

  // What the stage is for is its tab's tooltip (1.44: no line of its own). Quick filters and marks hidden: no empty row.
  function placeHelp() {
    // The chips on one line (1.74.1), scrolled sideways when too many; Reset filters at their end while one is set.
    if (resetBtn.parentElement !== filterRow) filterRow.append(resetBtn);
    filterRow.hidden = !filterBar.childElementCount && !marksBar.childElementCount && resetBtn.hidden;
    fadeChips();
  }

  function renderToolbar() {
    const talentia = stage !== 'drafts';
    const n = covering().length;
    // Whose POs (1.74.1): Mine, Everyone's, and Covering in the same control, its menu from there.
    const coverHere = talentia && stage !== 'closed';
    scopeSeg.replaceChildren(...['mine', 'all'].map((id) => h('button', {
      type: 'button', class: 'seg-btn', 'aria-pressed': String(scope === id), 'data-testid': `scope-${id}`, title: t(`or.scopeTip.${id}`), onclick: () => setScope(id),
    }, t(`ov.scope.${id}`))), ...(coverHere ? [coverMenu.wrap] : []));
    coverBtn.lastChild.textContent = n ? t('cv.segOn', { n }) : t('cv.button');
    coverBtn.title = n ? `${tn('cv.buttonOn', n)}: ${covering().map((c) => nameOfLogin(c)).join(', ')}` : t('cv.tip');
    coverBtn.classList.toggle('on', n > 0);
    const dated = readsClosed(stage);
    if (dated) syncPeriod();
    const companies = talentia && manyCompanies(ctx);
    if (companies) syncCompany();
    resetBtn.hidden = !filtered();
    // Row 1 (1.74.1): the filters on the left (search, whose, company, period), the view tools on the right in one group
    // (Columns, Export, Views; one View menu when the list is narrower), the stage's status chip between. Row 2: the chips.
    const tools = [talentia ? columnsBtn : null, talentia && on('reports') ? exportBtn : null, viewsEl].filter(Boolean);
    toolsGroup.replaceChildren(...tools);
    toolbar.replaceChildren(...[
      h('div', { class: 'tb-filters', role: 'group', 'aria-label': t('or.filtersGroup') }, searchInput,
        h('div', { class: 'tb-controls' }, talentia ? scopeSeg : null, companies ? companyEl : null, dated ? periodEl : null, talentia ? advancedBtn : null)),
      stage === 'approval' || stage === 'all' ? vdocChip : null,
      toolsGroup, viewMenu.wrap,
    ].filter(Boolean));
    if (planImport) planImport.hidden = stage !== 'active';
    refreshBtn.hidden = !talentia;
    if (stage !== 'active') receiveMonthBtn.hidden = true;
    // Colleagues by name (1.74.1), their login on hover.
    coverFilter.update(coveredPeople(connected() ? service.orders || [] : [], covering()).map((p) => ({ ...p, label: knownName(p.code) || p.label, login: p.label })), shownFilter().covered);
    keepFocus(marksBar, () => marksBar.replaceChildren(...[stage !== 'drafts' && local
      ? markFilters(allMarks(), shownFilter(), onMarksFilter, { marksOn: on('marks'), whose: coverFilter.el }) : null].filter(Boolean)));
    enableRefresh();
  }

  function enableRefresh() {
    if (refreshBtn.dataset.busy !== '1') refreshBtn.disabled = !connected() || loading;
    drawRefresh();
  }

  // Refresh's words: Reading… while read; else how old the list shown is, tinted when it is as last read (not live yet).
  function drawRefresh() {
    const kept = stage !== 'drafts' && inStage(tabRows, stage, true, []).some((r) => r.stale);
    // The tab's own list not read yet (1.98): no age, whatever the other lists say.
    const unread = !kept && (receptionsPending() || (readsClosed(stage) && !fullListKnown() && fullListReading()));
    const reading = loading || refreshBtn.dataset.busy === '1' || service.state.status === 'connecting' || unread;
    const at = kept ? lists().keptAt : service.ordersAt || lists().keptAt;
    const age = ageOf(at);
    refreshBtn.dataset.state = reading ? 'reading' : kept ? 'old' : 'fresh';
    refreshBtn.classList.toggle('old', !reading && kept);
    refreshBtn.setAttribute('aria-busy', reading ? 'true' : 'false');
    refreshIcon.replaceChildren(reading ? dataWait(t('df.reading'), { testId: 'orders-refresh-wait' }) : icon('refresh', { size: 16 }));
    refreshLabel.textContent = reading ? t('df.reading') : t('or.refresh');
    refreshAge.textContent = reading || !age ? '' : age.unit === 'now' ? t('df.age.now') : tn(`df.age.${age.unit}`, age.n);
    refreshBtn.title = [t('or.refreshTip'), refreshAge.textContent, kept && !reading ? t('or.refreshOld') : ''].filter(Boolean).join(' · ');
    refreshBtn.setAttribute('aria-label', [refreshLabel.textContent, refreshAge.textContent, kept && !reading ? t('or.refreshOld') : ''].filter(Boolean).join(', '));
  }
  // The age said again each half minute, while the page shows.
  const refreshTimer = setInterval(() => { if (!headEl.isConnected) clearInterval(refreshTimer); else keepFocus(refreshBtn, drawRefresh); }, 30000);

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

  // Lists Talentia could only read in part: said, with a way to read them again. Lists shown as last read (1.66): said
  // "as of" their time, and why (connecting, being read, signed out: with a way to sign in).
  function renderNotices() {
    const parts = [];
    // A refresh that failed (1.98): said until one succeeds, the lists shown being those read before it.
    if (stage !== 'drafts' && connected() && service.ordersFailedAt && !loading) {
      parts.push(h('div', { class: 'banner warn', role: 'status', 'data-testid': 'orders-refresh-failed' }, icon('alert'),
        h('div', { class: 'grow' }, t('or.refreshFailed', { when: asOfTime(service.ordersFailedAt) })),
        h('button', { type: 'button', class: 'btn sm', 'data-testid': 'orders-refresh-again', onclick: () => refreshTalentia() }, icon('refresh', { size: 14 }), t('s.retry'))));
    }
    const kept = fromTalentia(stage) ? keptAt() : null;
    if (kept != null) {
      const st = service.state.status;
      const why = st === 'connecting' ? 'ls.connecting' : connected() ? 'ls.receipts' : st === 'error' ? 'ls.unreachable' : st === 'no_access' ? 'ls.noAccess' : 'ls.signedOut';
      const canSignIn = ['signed_out', 'expired', 'idle'].includes(st) && !ctx.signInFlow?.state;
      parts.push(h('div', { class: 'banner info as-of-banner', 'data-testid': 'orders-as-of', 'data-why': why }, icon('clock'),
        h('div', { class: 'grow' }, asOfMark(kept, { testId: 'orders-as-of-time' }), ' ', t(why)),
        canSignIn ? signInBtn : ['error', 'no_access'].includes(st) ? retryConnectBtn : null));
    }
    if (fromTalentia(stage) && stageReady(stage) && kept == null) {
      const partial = service.receptionListOk === false ? t('or.partialApproved') : service.ordersComplete === false ? t('or.partialLists') : '';
      if (partial) {
        parts.push(h('div', { class: 'banner warn', 'data-testid': 'orders-partial' }, icon('alert'), h('div', { class: 'grow' }, partial),
          h('button', { type: 'button', class: 'btn sm', 'data-testid': 'orders-partial-retry', onclick: busyClick(() => refreshTalentia()) }, icon('refresh', { size: 14 }), t('s.retry'))));
      }
      if (stage === 'active' && service.state.receptions === false) {
        parts.push(h('div', { class: 'banner info', 'data-testid': 'receipts-no-access' }, icon('info'), h('div', { class: 'grow' }, t('rc.noAccess'))));
      }
    }
    // A list read in part, by list and company (1.79): never in silence (the usual lists' failure is said just above).
    if (fromTalentia(stage) || stage === 'closed') {
      const pb = partialBanner(ctx, { testId: 'orders-lists-partial', skipUsual: service.receptionListOk === false });
      if (pb) parts.push(pb);
    }
    // Attributes in use not read yet (1.97): how many, and reading them.
    const unread = unreadHere();
    if (unread.read.length || unread.gone.length) {
      parts.push(h('div', { class: 'banner info', 'data-testid': 'orders-attributes-unread', 'data-n': String(unread.read.length) }, icon('clock'),
        h('div', { class: 'grow' }, [unread.read.length ? tn('at.unread.banner', unread.read.length) : '', unread.gone.length ? tn('at.read.gone', unread.gone.length) : ''].filter(Boolean).join(' ')),
        unread.read.length ? h('button', { type: 'button', class: 'btn sm', 'data-testid': 'orders-attributes-read', onclick: () => readAttributes(ctx, unread) }, t('at.unread.read')) : null));
    }
    // The receipt plan in use (1.69): what it holds, and its items whose PO the lists read now do not show.
    if (stage === 'active' && planImport) {
      const read = connected() && stageReady('active') && keptAt() == null && service.ordersComplete !== false;
      const banner = planBanner(ctx, { orders: read ? planOrders() : null, whose: planWhose, onReview: read ? () => reviewPlan() : null });
      if (banner) parts.push(banner);
      if (read && ctx.pendingReview) setTimeout(reviewPending, 0);
    }
    if (stage === 'active') {
      for (const w of waiting) {
        parts.push(h('div', { class: 'banner info', 'data-testid': 'svc-outbox-banner', 'data-service': w.service.id }, icon('send'),
          h('div', { class: 'grow' }, tn('svc.ob.banner', w.entries.length, { service: serviceName(w.service, getLanguage()) })),
          h('button', { type: 'button', class: 'btn sm', 'data-testid': 'svc-outbox-open', onclick: () => outboxDialog(ctx, w.service) }, icon('send', { size: 14 }), t('svc.ob.open'))));
      }
    }
    // A person's POs asked from a service's page (1.77): said in one line, with its way out.
    if (person && !person.cleared && stage === 'active' && (personOn() || person.none)) {
      const text = person.none ? t('or.person.none', { name: person.who }) : person.pos.length ? t('or.person.pos', { name: person.who }) : t('or.person.matching', { name: person.who });
      parts.unshift(h('div', { class: `banner ${person.none ? 'warn' : 'info'}`, 'data-testid': 'orders-person', 'data-state': person.none ? 'none' : 'on' }, icon(person.none ? 'alert' : 'search'),
        h('div', { class: 'grow' }, text),
        person.none ? null : h('button', { type: 'button', class: 'btn sm ghost', 'data-testid': 'orders-person-clear', onclick: () => { person.none = true; person.cleared = true; search = ''; searchInput.value = ''; paint(); } }, t('or.person.clear'))));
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

  // The way out of a search which finds nothing (1.98).
  const clearSearchBtn = () => h('button', {
    type: 'button', class: 'btn sm', 'data-testid': 'search-clear-empty',
    onclick: () => {
      searchInput.value = '';
      search = '';
      searched();
      searchInput.focus();
    },
  }, icon('x', { size: 14 }), t('or.clearSearch'));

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
    // The lists as last read shown meanwhile (1.66): their rows, said "as of" their time above them.
    if (fromTalentia(stage) && keptAt() == null) {
      const st = service.state.status;
      // Waiting shows what Talentia is doing (connection, then each list), never a blank or a misleading message.
      if (st === 'connecting' || !connected() || blank() || !stageReady(stage)) {
        dueRows = [];
        receiveMonthBtn.hidden = true;
      }
      if (st === 'connecting') return [card(connectPanel(service, false))];
      if (!connected()) {
        shownPos = [];
        const canSignIn = ['signed_out', 'expired', 'idle'].includes(st) && !ctx.signInFlow?.state;
        return [card(empty(connectText(ctx, 'or.signInToSee'), st === 'error' ? 'alert' : 'lock',
          canSignIn ? signInBtn : null, ['error', 'no_access'].includes(st) ? retryConnectBtn : null))];
      }
      if (blank()) {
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
    dueRows = stage === 'active' && connected() ? all.filter((r) => r.kind === 'order' && !r.stale && r.filters.has('due') && receivable(r.o) && rowMatches(r)) : [];
    receiveMonthBtn.hidden = !dueRows.length;
    Object.assign(receiveMonthBtn.dataset, { full: t('rb.receiveMonth', { n: dueRows.length }), short: t('rb.receiveShort', { n: dueRows.length }) });
    receiveMonthBtn.setAttribute('aria-label', receiveMonthBtn.dataset.full);
    receiveMonthBtn.title = receiveMonthBtn.dataset.full;
    requestAnimationFrame(fitHead);
    const parts = [];
    if (!visible.length) {
      // What the advanced filters hide (1.92): said first, the whole of them removed one click away.
      const base = advancedOn().length ? inStage(rows, stage, true, []) : all;
      const masked = base === all ? 0 : base.filter((r) => !quick || r.filters.has(quick)).filter(rowMatches).length;
      // What the period hides (1.65): said, All periods one click away.
      const hidden = periodOn(stage) ? inStage(rows, stage, false).filter((r) => !quick || r.filters.has(quick)).filter(rowMatches).length : 0;
      if (masked) {
        parts.push(card(empty(tn('af.hidden', masked), 'filter',
          h('button', { type: 'button', class: 'btn sm', 'data-testid': 'af-clear-empty', onclick: () => { setAdvanced([]); advancedBtn.focus(); } }, t('af.clear')), elsewhere(rows))));
      } else if (hidden) {
        parts.push(card(empty(t('or.periodNone', { period: periodText() }), 'calendar',
          h('button', { type: 'button', class: 'btn sm', 'data-testid': 'period-all-empty', onclick: () => setPeriod('all') }, t('or.periodAll')))));
      } else if (quick && base.length) {
        parts.push(card(empty(t('or.filterNone', { filter: t(`or.f.${quick}`) }), 'filter',
          h('button', { type: 'button', class: 'btn sm', 'data-testid': 'quick-all-empty', onclick: () => setQuick(null) }, t('or.f.all')))));
      } else if (words() && base.length) {
        parts.push(card(empty(t('or.noMatch', { q: search.trim() }), 'search', clearSearchBtn(), elsewhere(rows))));
      } else if (filtering(shownFilter())) {
        parts.push(card(empty(t('mk.noneMatch'), 'search',
          h('button', { type: 'button', class: 'btn sm', 'data-testid': 'filter-clear-empty', onclick: () => onMarksFilter({ favorites: false, managed: false, tags: [], covered: [] }) }, t('mk.clear')))));
      } else if (readsClosed(stage) && !fullListKnown() && fullListComing()) {
        // Talentia's full list on its way (1.66): what it holds is not known yet, never said to be nothing.
        parts.push(card(h('div', { class: 'empty', 'data-testid': 'orders-full-wait' }, icon(stage === 'closed' ? 'checkCircle' : 'list', { size: 40 }), h('div', null, t('or.empty.reading')))));
      } else {
        parts.push(card(empty(t(`or.empty.${stage}`), { approval: 'clock', active: 'truck', closed: 'checkCircle', all: 'list' }[stage], elsewhere(rows))));
      }
    } else {
      parts.push(poTable(stage, visible, rows));
    }
    if (readsClosed(stage)) parts.push(closedNote({ status: stage === 'all' }));
    return parts.filter(Boolean);
  }

  // Where the closed POs come from: Talentia's full list (1.65), and what its lists said of others before they stopped
  // showing them; whether it is being read, or could not be. All (`status`): only those last two.
  // When the full list shown was read (1.66: "as of", as last read until read again).
  function closedNote({ status = false } = {}) {
    const failed = connected() && !!fullListFailedAt(service);
    const full = lists().closed;
    const asOf = full ? h('span', { class: 'rp-note-asof' }, ' ', asOfMark(full.at, { testId: 'closed-as-of', tip: full.kept ? 'ls.fullKeptTip' : 'ls.fullTip' })) : null;
    const read = fullListReading() ? h('span', { class: 'rp-note-read' }, ' ', dataWait(closedReadingText(), { testId: 'closed-wait' }), ' ', closedReadingText())
      : failed ? h('span', { class: 'rp-note-read', 'data-testid': 'closed-failed' }, ' ', t('or.closedFailed')) : null;
    if (status) return read || asOf ? h('p', { class: 'rp-note muted', 'data-testid': 'closed-note' }, icon('info', { size: 14 }), h('span', null, asOf, read)) : null;
    const since = Object.values(local?.ledger?.pos || {}).reduce((m, e) => Math.min(m, Number(e?.firstSeen) || Infinity), Infinity);
    return h('p', { class: 'rp-note muted', 'data-testid': 'closed-note' }, icon('info', { size: 14 }),
      h('span', null, Number.isFinite(since) ? t('or.closedNote', { since: displayDate(todayIso(new Date(since)), lang) }) : t('or.closedNoteNone'), asOf, read));
  }

  // A draft opens in the form (a click on its row); its ⋮ menu also deletes it.
  function draftRow(d, sentJournal) {
    const sent = sentJournal(d);
    const current = ctx.draft?.id === d.id;
    const open = async () => {
      try {
        // The one being filled in is shown as it was left (1.99).
        if (!current) await ctx.startNewDraft(d);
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
      if (ctx.draft?.id === d.id) await ctx.startNewDraft(null, { notifyKept: false });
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
          sent.poNumber ? t('or.sentDraft', { po: sent.poNumber }) : t('or.sentDraftUnknown')))
          : current ? h('div', null, h('span', { class: 'status info', 'data-testid': 'draft-current' }, icon('edit', { size: 12 }), t('or.draftCurrent'))) : null),
      h('td', null, d.supplier?.label || '—'),
      h('td', { class: 'num' }, displayMoney(draftTotal(d), lang)),
      h('td', { class: 'nowrap' }, relativeTime(d.updatedAt)),
      h('td', { class: 'actions' }, menu));
  }

  function renderDrafts(rows) {
    shownPos = [];
    const journals = local?.journals || {};
    const sentJournal = (d) => (journals[d.id] && UNSAFE_TO_RESEND.has(journals[d.id].phase) ? journals[d.id] : null);
    const allDrafts = listedDrafts();
    const drafts = draftSort.apply(draftsShown());
    if (!drafts.length) {
      return [card(allDrafts.length ? empty(t('or.noMatch', { q: search.trim() }), 'search', clearSearchBtn(), elsewhere(rows))
        : empty(t('or.empty.noDraft'), 'edit', h('a', { class: 'btn sm primary', href: hrefOf('new'), 'data-testid': 'drafts-new' }, icon('plus', { size: 14 }), t('nav.new')), elsewhere(rows)))];
    }
    return [listCard(h('table', { class: 'table', 'data-testid': 'drafts-table' },
      h('thead', null, h('tr', null, draftSort.th('description', t('or.col.description')), draftSort.th('supplier', t('or.col.supplier')), draftSort.th('amount', t('or.col.amount'), { class: 'num' }),
        draftSort.th('date', t('or.col.updated')), actionsHeader())),
      h('tbody', null, ...drafts.map((d) => draftRow(d, sentJournal)))))];
  }

  // Which stage and quick filters each PO is in: VDoc saying more can move a PO (approved, then e-mailed).
  const stageSignature = (rows) => rows.map((r) => `${r.key}:${r.stage}:${[...r.filters].join('+')}`).join(',');

  // What the rows come from: the browser's data, Talentia's lists, the settings, the scope and filters, the day.
  const rowSources = () => [local, ctx.settings, ctx.receiptMonths, ctx.renewHidden, service.orders, service.closedOrders, service.state, service.scope,
    service.ordersComplete, service.receptionListOk, loading, scope, marksFilter, todayIso(), ctx.keptLists, service.receptionLoading];
  function keepRows(rows) {
    built = { rows, from: rowSources() };
    advancedSeen = null;
    stagesSeen = stageSignature(rows);
    return rows;
  }
  const rowsNow = () => (built && rowSources().every((x, i) => x === built.from[i]) ? built.rows : keepRows(buildRows()));

  // Everything drawn at once from one read of the browser's data: two overlapping redraws never mix. `fresh`: rows just
  // built (VDoc moved a PO).
  function paint(fresh = null) {
    if (!local || destroyed) return;
    const rows = fresh ? keepRows(fresh) : rowsNow();
    followView();
    // VDoc not asked while the tab is hidden (1.66): the page is drawn again as it shows.
    if (listsReady() && !tabHidden()) askVdoc((connected() ? service.orders || [] : []).filter((o) => scoped(o) && ['8', '2'].includes(String(o.status))).map((o) => o.number));
    keepFocus(root, () => {
      renderTabs(rows);
      renderToolbar();
      renderFilters(rows);
      renderAdvanced();
      placeHelp();
      renderNotices();
      body.replaceChildren(...stageBody(rows));
      // A row's ⋮ menu open stays open on its row drawn again, acting on it as it is now; closed if no longer shown.
      followRowMenu(body);
      syncSelection();
      renderVdocState();
    });
    openAsked(rows);
    checkPerson(rows);
  }

  function openAsked(rows) {
    if (!openPo) return;
    const sameCompany = (code) => String(code || '') === openCompany || (!!companyCode(openCompany) && companyCode(code) === companyCode(openCompany));
    const found = rows.filter((r) => r.o.number === openPo && (!openCompany || sameCompany(r.o.company)));
    // Talentia's lists read: approved POs too, and its full list the first time (1.66).
    const read = stageReady('all') && keptAt() == null && !(fullListComing() && service.closedOrders?.company !== service.scope);
    // A number given without a company may be used in several (1.100): all read first.
    if (!read && !openCompany && scopeCompanies(service.scope).length > 1) return;
    if (!found.length) {
      // No such PO: said once. Until the lists are read, it waits.
      if (read) {
        toast(t('pal.notFound', { po: openPo }), 'info', 6000);
        openPo = null;
        keepAddress();
      }
      return;
    }
    const po = openPo;
    openPo = null;
    keepAddress();
    const open = (company) => {
      const own = company == null ? found : found.filter((r) => String(r.o.company || '') === company);
      const row = own.find((r) => r.kind !== 'record') || own[0];
      if (!destroyed) openRow(row, null, { receive: openReceive });
    };
    const companies = [...new Set(found.map((r) => String(r.o.company || '')).filter(Boolean))];
    setTimeout(() => {
      if (companies.length < 2) open(null);
      else if (!destroyed) chooseCompany(po, companies, open);
    }, 0);
  }

  function chooseCompany(po, companies, pick) {
    const modal = openModal({
      title: t('or.whichCompany', { po }), size: 'sm', testId: 'po-company-choice',
      content: h('div', { class: 'stack' }, h('p', null, t('or.whichCompany.text')), ...companies.sort().map((code) => h('button', {
        type: 'button', class: 'btn', 'data-testid': 'po-company-pick', 'data-company': code, onclick: () => { modal.close(); pick(code); },
      }, companyText(ctx, code)))),
    });
  }

  // The person's POs (1.77) once the lists are read: none found, the whole list shown and said so.
  function checkPerson(rows) {
    if (!person || person.checked || stage !== 'active' || !stageReady('active') || keptAt() != null) return;
    person.checked = true;
    if (personOn() && !inStage(rows, 'active', true, []).some(rowMatches)) {
      person.none = true;
      if (search === person.who) {
        search = '';
        searchInput.value = '';
      }
      paint();
    }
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

  const listsJustRead = () => Date.now() - (service.ordersAt || 0) < LISTS_FRESH_MS && liveRows() && !service.ordersFailedAt
    && service.ordersComplete === true && service.receptionListOk !== false
    && (service.receptionListOk === true || service.receptionLoading === true || service.state.receptions === false);

  // Talentia's lists read again (Refresh, and as the page opens), its full list too on Refresh (`full`): that one
  // followed on its own (1.66), the lists shown once read, its POs joining when it is.
  async function refreshTalentia({ full = true } = {}) {
    if (!connected() || loading) return;
    forceVdoc = true;
    // As the page opens, lists read in full under a minute ago are not read again (1.100).
    if (!full && listsJustRead()) {
      paint();
      return;
    }
    loading = true;
    paint();
    const closed = full ? readClosed({ force: true }) : null;
    // A failure stays said above the list (renderNotices); a sign-out, or on Drafts, by a message.
    try { await service.refreshOrders(); } catch (err) { if (stage === 'drafts' || !service.ordersFailedAt) toast(readErrorText(err), 'bad', 6000); }
    loading = false;
    if (!destroyed) await renderAll();
    await closed;
  }

  // What VDoc says can move POs between stages and filters (whose turn it is, the supplier e-mail sent): the page is
  // drawn again then; otherwise the cells are updated in place (rows and their buttons stay as they are). Each row keeps
  // what VDoc said (sorting, export); the Approver and Waiting columns, which say it too, are drawn again when shown or
  // sorting the list (1.64.1).
  const VDOC_COLUMNS = ['approver', 'waiting'];
  // The advanced filters on what VDoc says: the list is filtered again.
  const VDOC_FILTERS = [...VDOC_COLUMNS, 'approval', 'month', 'closed', 'status'];
  const onVdocChange = () => {
    if (destroyed || !local) return;
    const fresh = buildRows();
    if (!built || stageSignature(fresh) !== stagesSeen) {
      paint(fresh);
      return;
    }
    const lives = new Map(fresh.map((r) => [r.key, r.life]));
    for (const r of built.rows) if (lives.has(r.key)) r.life = lives.get(r.key);
    advancedSeen = null;
    // A long list's sorted order is kept (ui/sort.js): the rows changed in place.
    for (const s of Object.values(sorters)) s.forget?.();
    const sortedBy = sorters[stage]?.state?.by;
    if (advanced.some((f) => VDOC_FILTERS.includes(f.field))) {
      paint();
      return;
    }
    if (stage !== 'drafts' && VDOC_COLUMNS.some((id) => sortedBy === id || columnsOf(ctx.settings, stage).includes(id))) {
      paint();
      return;
    }
    // Not under a press (1.100.2): the pressed link or button would be replaced and its click lost.
    redrawLifecycleCells(ctx, body);
    keepFocus(vdocBanner, () => { if (!destroyed) renderVdocState(); });
  };
  ctx.vdoc?.addEventListener('change', onVdocChange);
  // A note written or cleared (1.55): its mark by the PO's number follows.
  const onNotes = () => { if (!destroyed && local) paint(); };
  ctx.noteEvents?.addEventListener('change', onNotes);
  // A receipt plan imported or removed (1.69): its chips and banner follow.
  ctx.planEvents?.addEventListener('change', onNotes);
  ctx.planEvents?.addEventListener('review', onPlanReview);
  ctx.planEvents?.addEventListener('outbox', onOutbox);
  readWaiting();
  // Links known or changed (1.70): each row's mark follows.
  const drawLinks = debounceLinks(() => { if (!destroyed && local) paint(); }, 300);
  // Texts read again with no link changed (1.98): nothing to draw.
  const onLinks = (e) => { if (!e.detail?.same) drawLinks(); };
  ctx.linkEvents?.addEventListener('change', onLinks);
  // Attributes read or changed (1.97): their columns, filters and sort follow.
  const onAttributes = debounceLinks(() => {
    if (destroyed || !local) return;
    advancedSeen = null;
    for (const s of Object.values(sorters)) s.forget?.();
    if (usesAttributes()) paint();
  }, 300);
  const onAttributesChange = (e) => { if (!e.detail?.same) onAttributes(); };
  ctx.attributeEvents?.addEventListener('change', onAttributesChange);
  // A renewal hidden or postponed (1.63): To renew follows.
  const onRenewHidden = () => { if (!destroyed && !loading) renderAll(); };
  ctx.renewEvents?.addEventListener('change', onRenewHidden);
  // Talentia's lists read: drawn once what PO Boost keeps of them is saved too (each send's latest view, the ledger, this
  // month's receipts), in one redraw rather than two (1.64.1).
  let ordersTimer = null;
  // What this page shows of the browser's data (kept, or held by app.js), and when it last began reading it.
  const READS = new Set([store.KEYS.history, store.KEYS.drafts, store.KEYS.journals, store.KEYS.periods, store.KEYS.marks, store.KEYS.ledger,
    store.KEYS.receiptMonths, store.KEYS.receiptLocks, store.KEYS.people, ...ctx.budgets.keys]);
  ctx.onSessionChange = () => renderAll();
  const onFailed = () => { if (!destroyed && local && !loading) renderNotices(); };
  service.addEventListener('orders-failed', onFailed);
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
  // A view saved, asked by the address (1.66).
  const askedView = findView(ctx.settings.savedViews, ctx.routeParams?.get('view') || '');
  if (askedView) applyView(askedView);
  keepAddress();
  // The full list once what this browser keeps is read (the ledger's time of it counts).
  renderAll().then(() => {
    if (destroyed) return;
    readClosed();
    if (connected()) refreshTalentia({ full: false });
  });
  // Shown again (1.66): what waited for the tab (Talentia's full list, when Closed or All shows).
  const offShown = onShown(() => { if (!destroyed) readClosed(); });
  return {
    destroy() {
      destroyed = true;
      offShown();
      stopPreload?.();
      moreWatch?.disconnect();
      window.removeEventListener('beforeprint', printAll);
      headObserver?.disconnect();
      clearInterval(refreshTimer);
      clearTimeout(ordersTimer);
      clearTimeout(searchTimer);
      ctx.onSessionChange = null;
      ctx.onOrdersChange = null;
      service.removeEventListener('orders-failed', onFailed);
      ctx.onLocalDataChange = null;
      ctx.onLedgerChange = null;
      ctx.vdoc?.removeEventListener('change', onVdocChange);
      ctx.noteEvents?.removeEventListener('change', onNotes);
      ctx.planEvents?.removeEventListener('change', onNotes);
      ctx.planEvents?.removeEventListener('review', onPlanReview);
      ctx.planEvents?.removeEventListener('outbox', onOutbox);
      ctx.linkEvents?.removeEventListener('change', onLinks);
      ctx.attributeEvents?.removeEventListener('change', onAttributesChange);
      ctx.renewEvents?.removeEventListener('change', onRenewHidden);
    },
  };
}
