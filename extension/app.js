import { APP_CONFIG as CONFIG } from './org.js';
import { TalentiaService } from './lib/talentia/service.js';
import { findFinanceEntry } from './lib/talentia/portal.js';
import { createSignIn } from './lib/sign-in.js';
import { createAuthTabs } from './lib/auth-tab.js';
import { createMoneyMask } from './ui/money-mask.js';
import { SIDEBAR_KEY } from './ui/page-choices.js';
import { followPage as followSyncedPage } from './lib/profile-sync-page.js';
import { VdocService, pruneKnown, sharedNumbers } from './lib/vdoc/service.js';
import { VdocMail } from './lib/vdoc/mail.js';
import { openMailDialog } from './ui/vdoc-mail.js';
import { withLastSeen } from './lib/lifecycle.js';
import { marksOf, matchFingerprints, resolvePending, withDescriptions } from './lib/marks.js';
import { createVdocConnect } from './lib/vdoc/connect.js';
import * as store from './lib/store.js';
import { keepCopy, keptCopy } from './lib/session-copy.js';
import { checkOwner, readDecision, confirmVdocName, personId, requestGate } from './lib/data-owner.js';
import { setLanguage, getLanguage, setDemoTexts, t, tn, errorText } from './lib/i18n.js';
import { newDraft, isEmptyDraft, settleDraftDate } from './lib/model.js';
import { createDraftKeeper } from './lib/draft-keeper.js';
import { sentDraftIds } from './lib/profile-sync-data.js';
import { h, icon, logo, clear, debounce, focusLater } from './ui/dom.js';
import { toast, toastRegion, busyClick, openModal, confirmDialog } from './ui/components.js';
import { openExternal } from './ui/open.js';
import { drawSignInHelp } from './ui/signin-help.js';
import { installTooltips, hideTooltip } from './ui/tooltip.js';
import { recordOrders } from './lib/ledger.js';
import { receiptMonthsOf, observe, setNotRequired, dayTimeLeft, receiptDueDay } from './lib/receipt-months.js';
import { redrawLifecycleCells, receiptDueOf } from './ui/lifecycle.js';
import { locksOf, withLock, lockOf, lockKey, dueForCheck, dueAmong, LOCK_RECHECK_MS } from './lib/receipt-locks.js';
import { unitsMapOf, withPoUnits, prunePoUnits } from './lib/po-units.js';
import { ratesMapOf, withPoRate, prunePoRates } from './lib/po-rates.js';
import { notesMapOf, withPoNote } from './lib/po-notes.js';
import {
  peopleOf, withPeople, vdocCreatorNames, withDirectory, directoryPlan, directoryReadOf, directoryReadsOf, withDirectoryRead, directoryAfter, directoryAgrees, accountKey,
  directoryOutcome,
} from './lib/people.js';
import { readUserDirectory } from './lib/talentia/users.js';
import { setPeople, peopleEvents } from './ui/people.js';
import { renewHiddenMapOf, withRenewHidden } from './lib/renew.js';
import { createBudgets } from './ui/budgets-state.js';
import { BOOK_KEYS } from './lib/budget-book.js';
import { financeOf } from './lib/insights.js';
import { BUDGET_KEYS } from './lib/budget-ledger.js';
import { todayIso } from './lib/format.js';
import { GROUPS, pageOn, pageOf, isPage, isOn, menuPages, menuIdOf, hrefOf, hasChosenView, sameInterface } from './lib/features.js';
import { openWelcome } from './ui/welcome.js';
import { watchSyncStep } from './ui/sync-step.js';
import { renderHome } from './views/home.js';
import { renderNewPo } from './views/new-po.js';
import { renderOrders } from './views/orders.js';
import { renderTemplates } from './views/templates.js';
import { renderSettings } from './views/settings.js';
import { renderOverview } from './views/overview.js';
import { renderAnalysis } from './views/analysis.js';
import { renderAttributes } from './views/attributes.js';
import { renderBudgets } from './views/budgets.js';
import { renderReports } from './views/reports.js';
import { renderTeam } from './views/team.js';
import { renderInvoices } from './views/invoices.js';
import { renderGuide } from './views/guide.js';
import { renderPublish } from './views/publish.js';
import { renderPerson } from './views/person.js';
import { withGone } from './lib/followups.js';
import { renderSupplier } from './views/supplier.js';
import { renderDepartments, renderDepartment } from './views/departments.js';
import { showReadFailure } from './views/data-unread.js';
import { openPalette } from './ui/palette.js';
import { createReceiptLedger, PAGE_LOCK } from './lib/receipt-ledger.js';
import { sessionMarkOf, withSessionMark, MARKS_KEY } from './lib/talentia/session-mark.js';
import { setDemoAddresses, demoAddress } from './lib/demo/guard.js';
import { watchIconBadge } from './ui/icon-badge.js';
import { createFreshness } from './ui/freshness.js';
import { mountExportChip, exportWaiting, dropExport } from './ui/export-job.js';
import { mountAttributeChip } from './ui/attribute-job.js';
import { syncAttributes } from './ui/attributes-state.js';
import { answerUpdateAsks, watchForUpdate } from './ui/update-prompt.js';
import { watchForOrgNotice } from './ui/org-notice.js';
import { followSettings } from './ui/org-updates.js';
import { unsavedNotes } from './ui/po-notes.js';
import { unsavedSharedNotes } from './ui/shared-notes.js';
import { isLocal } from './ui/install-mark.js';
import { RELOAD_REOPEN } from './lib/install.js';
import { createOwnership } from './lib/talentia/owners.js';
import { createLinks } from './lib/talentia/links.js';
import { createAttributes } from './lib/talentia/attributes.js';
import { knownName as knownPersonName } from './lib/people.js';
import { tagOwners, mineOf } from './lib/owner.js';
import { ledgerOf, withMine } from './lib/ledger.js';
import { ledgerSince } from './lib/waiting.js';
import { installLastLists, noteLeft } from './ui/last-lists.js';
import { whenShown, everyWhileShown } from './lib/visibility.js';
import { usePrefsStorage } from './lib/prefs-memory.js';
import { savedViewsNav } from './ui/saved-views.js';
import { companiesSetting, scopeKey, scopeCompanies, migrateCompanyFilters } from './lib/companies.js';
import { showCompanyColumn } from './lib/stages.js';
import { financeCompany, financePicks } from './ui/companies.js';
import { watchServiceRequests, planKey, refreshKeptPlan } from './ui/service-actions.js';
import { planItemsOf } from './lib/companion-plan.js';
import { poRefreshHooks } from './lib/po-refresh.js';

const VERSION = chrome.runtime.getManifest().version;

// The demo (1.64): PO Boost against a copy of Talentia and VDoc built in, with made-up data. Nothing leaves the browser:
// every request is answered here (lib/demo/engine.js), and its addresses are never opened (lib/demo/guard.js).
const DEMO = CONFIG.demo ? await (await import('./lib/demo/engine.js')).startDemo({ origin: CONFIG.baseUrl }) : null;
let ownerTold = () => {}; // set once whose data this is has been read (VDoc, below)
const gate = DEMO ? null : requestGate(undefined, (owner) => ownerTold(owner));
const fetchImpl = DEMO?.fetch || gate.fetch;
if (DEMO) setDemoAddresses(DEMO.addresses);
setDemoTexts(!!DEMO);
// The demo's remembered choices stay in its page (1.66, lib/prefs-memory.js).
if (DEMO) usePrefsStorage(DEMO.pageStorage);
// The company filters of earlier versions (one company or all) as lists (1.84, ui/companies.js).
migrateCompanyFilters();
const httpLog = [];

// The tab's icon, with the version in its address: after an update the browser shows the current logo, not one it kept.
for (const link of document.querySelectorAll('link[rel~="icon"]')) link.href = `${link.getAttribute('href').split('?')[0]}?v=${encodeURIComponent(VERSION)}`;

// The menu, full or icons only: kept in this browser, and applied before anything is drawn.
let sidebarCollapsed = false;
try {
  sidebarCollapsed = localStorage.getItem(SIDEBAR_KEY) === 'collapsed';
} catch { /* no storage: the full menu */ }
document.querySelector('.app')?.classList.toggle('collapsed', sidebarCollapsed);

const pageNotes = [];
const ctx = {
  config: CONFIG,
  version: VERSION,
  httpLog,
  demo: !!DEMO,
  service: new TalentiaService({
    baseUrl: CONFIG.baseUrl,
    fetchImpl,
    lineCache: {
      get: async (key) => (await store.get(store.KEYS.lineLists, {}))[key],
      // Saved in the background: a picker showing what Talentia gave never waits for it (1.64.1).
      set: (key, value) => { store.update(store.KEYS.lineLists, (all) => ({ ...all, [key]: value }), {}).catch(() => {}); },
    },
    log: (entry) => {
      httpLog.push({ at: Date.now(), ...entry });
      if (httpLog.length > 300) httpLog.shift();
      // Pages that were not the ones asked for, kept apart for the diagnostics report (requests come and go faster).
      if (entry.page) {
        pageNotes.push({ at: Date.now(), label: entry.label, page: entry.page });
        if (pageNotes.length > 20) pageNotes.shift();
      }
    },
  }),
  pageNotes,
  settings: { lang: 'en' },
  // Files chosen in New purchase order, by draft id, attached once the PO is created (1.32). In this window only: a File
  // cannot be kept in the browser's storage.
  pendingFiles: new Map(),
  draft: null,
  vdoc: null,
  sending: false,
  // Batches of attachments being sent (PO details).
  attaching: 0,
  route: store.DEFAULT_START_PAGE,
  lastActivity: Date.now(),
};

// Each page's screen (the menu itself: lib/features.js).
const RENDER = {
  home: renderHome, new: renderNewPo, orders: renderOrders, templates: renderTemplates, overview: renderOverview, analysis: renderAnalysis, budgets: renderBudgets, attributes: renderAttributes, reports: renderReports, settings: renderSettings,
  // Monitoring: the Team page and a person's summary (1.66).
  team: renderTeam, person: renderPerson, invoices: renderInvoices,
  // The Guide (1.78).
  guide: renderGuide,
  // The settings file users' links point to (1.96).
  publish: renderPublish,
  // A supplier's page, department scorecards and one department's (1.66).
  supplier: renderSupplier, departments: renderDepartments, department: renderDepartment,
};
// How wide each page goes (1.86.1, styles/app.css --page-read): forms, settings and the guide keep a reading width;
// every other page (lists, tables, dashboards) takes all the width there is.
const PAGE_WIDTH = Object.freeze({ new: 'read', templates: 'read', settings: 'read', guide: 'read', publish: 'read' });

let currentView = null;
// The welcome dialog, while it asks for a view (ui/welcome.js).
let welcome = null;

// Amounts hidden for demos (1.45): on from the start when it was on (kept in this browser), so no amount shows first. The
// demo's in its own page storage (1.64.4): gone with the demo's data, never the user's own choice.
toastRegion();
ctx.moneyMask = createMoneyMask({
  root: document.body,
  storage: DEMO ? DEMO.pageStorage : globalThis.localStorage,
  onChange: () => {
    if (!ctx.moneyMask) return;
    renderBrand();
    // Settings & help → General says it too (1.60).
    ctx.onMaskChange?.();
  },
});
// Sync between computers (1.85): this page's own choices (amounts hidden, the company chosen) synced too. Not the demo's.
if (!DEMO) followSyncedPage({ store, mask: ctx.moneyMask });

// The browser's data changed (another tab, what Talentia's lists said saved, a month marked, a lock): the page shown
// reads it again once things settle, once for all the keys written together (1.64.1). `kind`: 'local' (drafts, sends,
// periods, marks, receipt months, locks) or 'ledger' (the ledger, budgets); `keys`: the stored keys written. The page is
// told what changed, { keys (a Set), at (performance.now() when the last change was told) }: one reading its data since
// has it already.
const dataPending = { local: false, ledger: false, keys: new Set(), at: 0 };
function dropDataChanges() {
  dataSettled.cancel();
  Object.assign(dataPending, { local: false, ledger: false, keys: new Set() });
}
const dataSettled = debounce(() => {
  const change = { keys: dataPending.keys, at: dataPending.at };
  const onLocal = dataPending.local ? ctx.onLocalDataChange : null;
  const onLedger = dataPending.ledger ? ctx.onLedgerChange : null;
  dropDataChanges();
  onLocal?.(change);
  if (onLedger !== onLocal) onLedger?.(change);
}, 150);
const dataChanged = (kind, keys) => {
  dataPending[kind] = true;
  for (const key of keys) dataPending.keys.add(key);
  dataPending.at = performance.now();
  dataSettled();
};

// ---------- drafts ----------
// What this tab writes of its draft, and when another tab changed it too: lib/draft-keeper.js.
const draftKeeper = createDraftKeeper({
  store,
  current: () => ctx.draft,
  replace: (draft) => { ctx.draft = draft; },
  onMoved: (from, draft, { gone }) => {
    if (ctx.pendingFiles.has(from)) {
      ctx.pendingFiles.set(draft.id, ctx.pendingFiles.get(from));
      ctx.pendingFiles.delete(from);
    }
    ctx.onDraftMoved?.(from, draft.id);
    toast(t(gone ? 'np.draftGone' : 'np.draftBoth'), 'info', 10000);
  },
  canShow: () => !ctx.sending && !document.querySelector('.modal-backdrop'),
  onTheirs: () => { if (ctx.route === 'new') renderRoute(); },
});
const persistDraft = debounce(async () => {
  if (!ctx.draft || ctx.stale) return;
  await draftKeeper.write();
  ctx.onDraftSaved?.(ctx.draft.updatedAt);
}, 400);

// `auto`: filled in by PO Boost (a label, the company), not by the user.
ctx.saveDraft = (draft, { auto = false } = {}) => {
  ctx.draft = { ...draft, updatedAt: Date.now() };
  draftKeeper.changed({ auto });
  persistDraft();
};

ctx.flushDraft = async () => {
  persistDraft.cancel();
  if (!ctx.draft || ctx.stale) return;
  await draftKeeper.write();
};

// `draft`: the one being edited, changed; or another one, once what was typed in this one is saved. One already stored
// (`stored`) is only opened: not written, so that opening it counts as no change (lib/profile-sync.js).
ctx.setActiveDraft = async (draft, { stored = false } = {}) => {
  if (ctx.draft?.id === draft.id && !stored) {
    ctx.draft = draft;
    draftKeeper.changed();
    await ctx.flushDraft();
    return;
  }
  await ctx.flushDraft();
  persistDraft.cancel();
  ctx.draft = draft;
  draftKeeper.opened(draft);
  if (ctx.stale) return;
  if (!stored) await store.update(store.KEYS.drafts, (all) => ({ ...all, [draft.id]: draft }), {});
  await store.set(store.KEYS.activeDraft, draft.id);
};

// Makes `source` (or a new empty draft) the draft being edited. An empty previous draft is dropped; any other one stays
// in My purchase orders > Drafts, and the user is told so (unless the caller deletes it itself).
ctx.startNewDraft = async (source = null, { notifyKept = true } = {}) => {
  await ctx.flushDraft();
  // A new PO's company: the user's own in Talentia (1.71), else the one connected to.
  const company = ctx.service.state.user?.company || ctx.service.company || ctx.settings.company || '';
  // A draft picked in a list opens as it is stored now: another tab may have changed it since.
  const stored = source ? (await store.get(store.KEYS.drafts, {}))[source.id] : null;
  const draft = source ? await datedByUser(stored || source) : newDraft({ company });
  if (!draft.company) draft.company = company;
  const previous = ctx.draft;
  await ctx.setActiveDraft(draft, { stored: !!stored });
  if (previous && previous.id !== draft.id) {
    const kept = (await store.get(store.KEYS.drafts, {}))[previous.id];
    if (isEmptyDraft(previous) && isEmptyDraft(kept)) await ctx.deleteDraft(previous.id);
    else if (notifyKept && kept) {
      toast(t('np.previousKept', { name: previous.description?.trim() || t('or.untitled') }), 'info', 6000);
    }
  }
  return draft;
};

ctx.deleteDraft = async (id) => {
  if (ctx.draft?.id === id) {
    persistDraft.cancel();
    draftKeeper.opened(ctx.draft); // nothing of it left to save
  }
  await store.update(store.KEYS.drafts, (all) => {
    const copy = { ...all };
    delete copy[id];
    return copy;
  }, {});
};

// Drafts begun before 1.97 started with their creation day as expected delivery date, chosen or not: that date is taken
// out (lib/model.js settleDraftDate) as the draft is opened, and stored with the user's first change to it. Never written
// on its own: the sync would take it for a change newer than another computer's (1.98).
const sentDrafts = async () => sentDraftIds({
  [store.KEYS.history]: await store.get(store.KEYS.history, []), [store.KEYS.journals]: await store.get(store.KEYS.journals, {}),
});
const datedByUser = async (draft) => (draft.dateOwn ? draft : settleDraftDate(draft, { sent: (await sentDrafts()).has(draft.id) }));

async function loadActiveDraft() {
  const drafts = await store.get(store.KEYS.drafts, {});
  const id = await store.get(store.KEYS.activeDraft, null);
  if (id && drafts[id]) {
    ctx.draft = await datedByUser(drafts[id]);
    draftKeeper.opened(ctx.draft);
  } else await ctx.startNewDraft();
}

// ---------- navigation ----------
ctx.navigate = (route, params = null) => {
  const hash = hrefOf(route, params);
  if (location.hash !== hash) location.hash = hash;
  else renderRoute();
};
ctx.routeParams = new URLSearchParams();

// The page in the address, else the start page the user chose (Home by default), else Home.
// Pages of earlier versions, and where they are now: Receipts became Purchase orders' Active stage (1.24).
const MOVED = Object.freeze({ receipts: ['orders', { stage: 'active' }] });

function routeFromHash() {
  let [r, query = ''] = location.hash.replace(/^#/, '').split('?');
  if (MOVED[r]) {
    const [page, params] = MOVED[r];
    history.replaceState(null, '', hrefOf(page, params));
    [r, query] = [page, new URLSearchParams(params).toString()];
  }
  ctx.routeParams = new URLSearchParams(query);
  if (isPage(r) && pageOn(ctx.settings, r)) return r;
  ctx.routeParams = new URLSearchParams();
  const start = store.startPageOf(ctx.settings);
  return pageOn(ctx.settings, start) ? start : 'home';
}

// The menu: the New purchase order button, Home, then each section under its name, then Settings & help. Icons only,
// each entry keeps its name, for screen readers and on hover; a section's name becomes a line between icons.
function renderNav() {
  const nav = document.getElementById('nav');
  const { scrollTop } = nav;
  clear(nav);
  const current = menuIdOf(ctx.route);
  const newName = t('nav.new');
  nav.append(h('a', {
    href: '#new', class: 'nav-new', 'aria-current': current === 'new' ? 'page' : null, 'data-testid': 'nav-new', title: sidebarCollapsed ? newName : null,
  }, icon('plus'), h('span', { class: 'lbl' }, newName)));
  let group = null;
  for (const page of menuPages(ctx.settings)) {
    if ((page.group || null) !== group) {
      group = page.group || null;
      const section = GROUPS.find((g) => g.id === group);
      if (section) nav.append(h('div', { class: 'nav-group', 'data-group': group }, h('span', { class: 'lbl' }, t(section.label))));
    }
    if (page.last) nav.append(h('div', { class: 'nav-sep', 'aria-hidden': 'true' }));
    const name = t(page.label);
    nav.append(h('a', {
      href: `#${page.id}`, 'aria-current': current === page.id ? 'page' : null, 'data-testid': `nav-${page.id}`, title: sidebarCollapsed ? name : null,
    }, icon(page.icon), h('span', { class: 'lbl' }, name)));
    // Its saved views pinned (1.66, ui/saved-views.js).
    if (page.id === 'orders') {
      const shown = ctx.route === 'orders' ? new URLSearchParams(location.hash.split('?')[1] || '').get('view') : null;
      nav.append(...savedViewsNav(ctx, { collapsed: sidebarCollapsed, current: shown }));
    }
  }
  // Where it was scrolled, then the page shown brought into view: never one hidden above or below.
  nav.scrollTop = scrollTop;
  showInNav(nav);
}
// Only the menu moves (scrollIntoView would move the page too, in a narrow window where the menu is part of it).
function showInNav(nav = document.getElementById('nav')) {
  const el = nav.querySelector('[aria-current="true"]') || nav.querySelector('[aria-current="page"]');
  if (!el || nav.scrollHeight <= nav.clientHeight) return;
  const [box, at] = [nav.getBoundingClientRect(), el.getBoundingClientRect()];
  const margin = 44;
  if (at.top < box.top + margin) nav.scrollTop -= box.top + margin - at.top;
  else if (at.bottom > box.bottom - margin) nav.scrollTop += at.bottom - box.bottom + margin;
}
addEventListener('resize', () => showInNav());
ctx.rerenderNav = () => renderNav();

// Put back as a backup had it (ui/page-choices.js).
ctx.setMenu = (collapsed) => { if (collapsed !== sidebarCollapsed) setSidebar(collapsed); };

function setSidebar(collapsed) {
  sidebarCollapsed = collapsed;
  try {
    localStorage.setItem(SIDEBAR_KEY, collapsed ? 'collapsed' : 'expanded');
  } catch { /* kept for this page only */ }
  const shell = document.querySelector('.app');
  // Slides only when the user asked (styles/app.css .sliding).
  shell.classList.add('sliding');
  clearTimeout(setSidebar.timer);
  setSidebar.timer = setTimeout(() => shell.classList.remove('sliding'), 300);
  shell.classList.toggle('collapsed', collapsed);
  renderBrand();
  renderNav();
}

function renderBrand() {
  const version = `PO Boost ${VERSION}${CONFIG.environment !== 'production' ? ` · ${CONFIG.environment}` : ''}`;
  const brand = clear(document.getElementById('brand'));
  brand.title = sidebarCollapsed ? `${t('app.name')} · ${t('app.tagline')}` : '';
  brand.append(logo(38), h('div', { class: 'brand-text' }, h('div', { class: 'brand-name' }, t('app.name')), h('div', { class: 'brand-tag' }, t('app.tagline'))));
  const foot = clear(document.getElementById('sidebar-foot'));
  const langBtn = (code, label) => h('button', {
    type: 'button', 'aria-pressed': String(getLanguage() === code), 'data-testid': `lang-${code}`,
    onclick: () => changeLanguage(code),
  }, label);
  const toggleName = t(sidebarCollapsed ? 'nav.expand' : 'nav.collapse');
  foot.append(
    h('button', {
      type: 'button', class: 'side-toggle', 'data-testid': 'sidebar-toggle', 'aria-controls': 'nav', 'aria-expanded': String(!sidebarCollapsed),
      'aria-label': toggleName, title: toggleName, onclick: () => { setSidebar(!sidebarCollapsed); document.querySelector('[data-testid="sidebar-toggle"]')?.focus(); },
    }, icon(sidebarCollapsed ? 'sidebarOpen' : 'sidebarClose', { size: 18 }), h('span', { class: 'lbl' }, toggleName)),
    h('div', { class: 'foot-row' },
      h('div', { class: 'lang-switch', role: 'group', 'aria-label': t('st.language') }, langBtn('en', 'EN'), langBtn('fr', 'FR')),
      maskButton()),
    h('div', { class: 'version' }, version, isLocal() ? localTag() : null));
}

// A local copy, loaded unpacked (1.66, ui/install-mark.js): said by the version.
function localTag() {
  return h('span', { class: 'local-tag', 'data-testid': 'local-tag', title: t('app.localTip'), ondblclick: () => reloadFromFiles() }, t('app.local'));
}

// A local copy reloaded from its files (1.73): double-click on "Local". Never during a write in any tab (refused, said);
// asked first, as every PO Boost tab closes. The background reopens this page once PO Boost is back (RELOAD_REOPEN).
let reloading = false;
async function reloadFromFiles() {
  if (!isLocal() || reloading) return;
  if (ctx.sending || ctx.attaching > 0 || store.isWriting((await navigator.locks?.query?.())?.held || [])) {
    toast(t('app.reloadBusy'), 'bad', 7000);
    return;
  }
  if (!(await confirmDialog({ title: t('app.reloadTitle'), text: t('app.reloadText'), confirmLabel: t('app.reloadGo') }))) return;
  if (store.isWriting((await navigator.locks?.query?.())?.held || [])) {
    toast(t('app.reloadBusy'), 'bad', 7000);
    return;
  }
  reloading = true;
  // Its address may name people: written only while the data is this page's (1.100), which otherwise leaves by itself.
  try {
    await store.whileOurs(() => chrome.storage.local.set({ [RELOAD_REOPEN]: { hash: location.hash || '', at: Date.now() } }));
  } catch (err) {
    reloading = false;
    if (err instanceof store.StaleDataError) return;
    throw err;
  }
  chrome.runtime.reload();
}

// Amounts hidden for a demo (ui/money-mask.js): on or off in one click, beside the language.
function maskButton() {
  const on = !!ctx.moneyMask?.on;
  const name = t('mm.hide');
  return h('button', {
    type: 'button', class: 'mask-toggle', 'data-testid': 'money-mask', 'aria-pressed': String(on), 'aria-label': name,
    title: t(on ? 'mm.showTip' : 'mm.hideTip'),
    // Drawn again as it switches: the focus stays on it.
    onclick: (e) => { const back = focusLater(e.currentTarget); ctx.moneyMask.toggle(); back(); },
  }, icon('ghost', { size: 16 }));
}

ctx.changeLanguage = (lang) => changeLanguage(lang);

// Shows PO Boost in `lang`, already saved (an import saves it with the rest of the file).
ctx.showLanguage = (lang) => {
  ctx.settings = { ...ctx.settings, lang };
  if (lang === getLanguage()) return;
  setLanguage(lang);
  renderChrome();
  renderRoute();
};

async function changeLanguage(lang) {
  setLanguage(lang);
  ctx.settings = { ...ctx.settings, lang };
  // Added to the settings as they are now (another tab may have changed another one).
  ctx.settings = { ...ctx.settings, ...(await store.update(store.KEYS.settings, (s) => ({ ...(s && typeof s === 'object' ? s : {}), lang }), {})) };
  // The control used (EN | FR, Settings' list) is drawn again: the focus stays on it (1.98).
  const back = focusLater(document.activeElement);
  renderChrome();
  renderRoute();
  back();
}

ctx.rerenderRoute = () => renderRoute();

function renderRoute() {
  const asked = location.hash.replace(/^#/, '').split('?')[0];
  const shown = ctx.route;
  ctx.route = routeFromHash();
  // A link (or a bookmark) to a page turned off: the page shown instead is in the address, and the user is told why.
  const off = isPage(asked) && asked !== ctx.route && !pageOn(ctx.settings, asked);
  if (off) history.replaceState(null, '', hrefOf(ctx.route));
  renderNav();
  renderTitle();
  hideTooltip();
  // The page drawn next reads the browser's data as it is now.
  dropDataChanges();
  currentView?.destroy?.();
  const content = clear(document.getElementById('content'));
  content.parentElement.dataset.width = PAGE_WIDTH[ctx.route] || 'wide';
  currentView = RENDER[ctx.route](ctx, content) || null;
  content.focus({ preventScroll: true });
  // Another page starts at its top (a Home card low on the page opens its page from the top).
  if (ctx.route !== shown) {
    // Under the menu on a narrow window (1.98): the page chosen there comes into view.
    if (shown && matchMedia('(max-width: 820px)').matches) document.querySelector('.main').scrollIntoView();
    else window.scrollTo(0, 0);
  }
  if (off) toast(t('vw.pageOff', { page: t(pageOf(asked).label) }), 'info', 8000);
}

// ---------- settings ----------
// What the settings change beyond the pages: VDoc is read only with approvals on; lists compact or not.
function applyFlags() {
  ctx.vdoc.enabled = !!CONFIG.vdocBaseUrl && isOn(ctx.settings, 'approvals');
  document.querySelector('.app')?.classList.toggle('dense', ctx.settings.dense === true);
}

// PO Boost as `next` says (saved here or in another tab): when the view or the features shown changed, the menu and the
// page are drawn again; Settings & help, already shown, follows by itself (the focus stays on what was clicked).
function applySettings(next) {
  const before = ctx.settings;
  ctx.settings = { ...ctx.settings, ...(next && typeof next === 'object' ? next : {}) };
  applyFlags();
  // The demo's budget amounts are by fiscal year: its sample lines follow the start chosen (1.101.1).
  const from = financeOf(before).fyStart;
  const to = financeOf(ctx.settings).fyStart;
  if (DEMO?.budgets && from !== to) store.update(BOOK_KEYS.book, (v) => DEMO.budgets.follow(v, from, to) || v, null).catch(() => {});
  ctx.budgets.sync();
  syncAttributes(ctx);
  if (welcome?.open && hasChosenView(ctx.settings)) welcome.close();
  // Saved views changed (here or in another tab): the menu's pinned ones follow (1.66).
  if (JSON.stringify(before.savedViews ?? null) !== JSON.stringify(ctx.settings.savedViews ?? null)) renderNav();
  // Covering for someone else now (1.67): the Finance pages' "+ Covered" shows, or goes, at once.
  const coveringChanged = JSON.stringify(before.covering ?? []) !== JSON.stringify(ctx.settings.covering ?? []);
  // Other companies chosen (1.71, here or in another tab): the lists are read again for them.
  if (scopeKey(companiesSetting(before.companies) || []) !== scopeKey(companiesSetting(ctx.settings.companies) || [])) {
    ctx.service.setWantedCompanies(companiesSetting(ctx.settings.companies)).catch(() => {});
  }
  if (sameInterface(before, ctx.settings)) {
    if (coveringChanged && ['overview', 'analysis', 'reports'].includes(ctx.route)) renderRoute();
    return;
  }
  renderChrome();
  if (ctx.route === 'settings') ctx.onSettingsChange?.();
  else renderRoute();
}

// Saves a change of the settings with the others as stored now (another tab may have changed one), then applies them.
// `change`: the values to set, or (settings) => those values. Resolves to the settings now applied.
ctx.saveSettings = async (change) => {
  const saved = await store.update(store.KEYS.settings, (s) => {
    const base = s && typeof s === 'object' ? s : {};
    return { ...base, ...(typeof change === 'function' ? change(base) : change) };
  }, {});
  applySettings(saved);
  return ctx.settings;
};
// After an import wrote some: applied at once, rather than when the browser tells every tab.
ctx.reloadSettings = async () => applySettings(await store.get(store.KEYS.settings, {}));

// ---------- session ----------
// Waiting for a sign-in: its banner shows the wait, so the pill's dot stays still ('wait').
const STATUS_STYLE = {
  connecting: 'busy', connected: 'ok', signed_out: 'warn', expired: 'warn', error: 'bad', no_access: 'bad', idle: '', waiting: 'wait',
};

// "Connected to Talentia": the name opens Talentia Finance in a new tab.
function connectedLabel() {
  const url = `${ctx.config.baseUrl}/talentiafinance/`;
  const link = h('a', {
    href: url, class: 'pill-link', target: '_blank', rel: 'noopener noreferrer', 'data-testid': 'open-talentia-link', title: t('s.openTalentia'),
    onclick: (e) => { e.preventDefault(); openExternal(url); },
  }, 'Talentia');
  const [before, after = ''] = t('s.connectedTo').split('{link}');
  return h('span', null, before, link, after);
}

// The tab's title (1.98): the page, PO Boost, and the session while not connected.
function renderTitle() {
  const st = document.documentElement.dataset.session;
  document.title = [pageOf(ctx.route) ? t(pageOf(ctx.route).label) : null, t('app.name'), !st || st === 'connected' ? null : t(`s.${st}`)].filter(Boolean).join(' · ');
}
// The top bar's height, which grows when it wraps in a narrow window: what stays in view under it starts there (styles/app.css).
new ResizeObserver(([e]) => document.documentElement.style.setProperty('--topbar-h', `${e.target.offsetHeight}px`)).observe(document.getElementById('topbar'));

function renderTopbar() {
  const bar = clear(document.getElementById('topbar'));
  const st = ctx.signInFlow.state ? 'waiting' : ctx.service.state.status;
  // The page knows it too: while not connected, other waits stay still (styles/app.css).
  document.documentElement.dataset.session = st;
  const label = t(`s.${st}`);
  renderTitle();
  const user = ctx.service.state.user;
  const who = user ? `${ctx.service.state.requesterLabel || user.userName} · ${ctx.service.company}${ctx.service.companies.length > 1 ? ` +${ctx.service.companies.length - 1}` : ''}` : '';
  const pill = h('span', { class: `pill ${STATUS_STYLE[st] || ''}`, 'data-testid': 'session-pill', 'data-status': st },
    h('span', { class: 'dot' }),
    st === 'connected' ? connectedLabel() : label,
    st === 'connected' && who ? h('small', { title: who }, `· ${who}`) : null);
  const actions = [];
  if (['signed_out', 'expired'].includes(st)) {
    // Every Sign in button waits quietly: the sign-in banner shows the wait (one loading animation, 1.44.3).
    actions.push(h('button', { type: 'button', class: 'btn primary sm', 'data-testid': 'signin-button', onclick: busyClick(() => ctx.signIn(), { quiet: true }) },
      icon('login', { size: 16 }), st === 'expired' ? t('s.signInAgain') : t('s.signIn')));
  } else if (['error', 'no_access'].includes(st)) {
    actions.push(h('button', { type: 'button', class: 'btn sm', 'data-testid': 'retry-button', onclick: busyClick(() => ctx.connect()) }, icon('refresh', { size: 16 }), t('s.retry')));
  }
  // Quick search (1.33), from any page; Ctrl+K (⌘K on a Mac) opens it too.
  const keys = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘ K' : 'Ctrl K';
  const search = h('button', {
    type: 'button', class: 'palette-btn', 'data-testid': 'palette-open', title: t('pal.tip', { keys }), 'aria-keyshortcuts': 'Control+K Meta+K',
    onclick: () => openPalette(ctx),
  }, icon('search', { size: 15 }), h('span', { class: 'palette-btn-text' }, t('pal.button')), h('kbd', { 'aria-hidden': 'true' }, keys));
  // The demo says so wherever one is: made-up data, and the way to the organization's own.
  const demoChip = DEMO ? h('a', { class: 'pill demo', href: hrefOf('settings'), 'data-testid': 'demo-chip', title: t('demo.chipTip') }, icon('sparkles', { size: 14 }), t('demo.chip')) : null;
  const session = h('div', { class: 'session' }, demoChip, pill, ...actions);
  bar.append(search, session);
  ctx.freshness?.mount(session, pill);
  mountExportChip(ctx, session);
  mountAttributeChip(ctx, session);
}

const renderSignInHelp = () => drawSignInHelp(ctx.signInFlow, { problem: () => errorText(ctx.service.state) });

// Connecting to VDoc (lib/vdoc/connect.js): Microsoft waiting for the user in the sign-in tab, or more than signing in
// needed there (said here first, with a button to go to the tab).
function renderVdocHelp() {
  const box = clear(document.getElementById('vdoc-help'));
  const flow = ctx.vdocConnect?.state;
  if (!flow || (!flow.shown && !flow.need)) return;
  const tabBtn = h('button', { type: 'button', class: 'btn sm', 'data-testid': 'vdoc-show-tab', onclick: busyClick(() => ctx.vdocConnect.visit()) },
    icon('external', { size: 14 }), t('vd.showTab'));
  const cancelBtn = h('button', { type: 'button', class: 'btn sm ghost', 'data-testid': 'vdoc-connect-cancel', onclick: busyClick(() => ctx.vdocConnect.cancel()) },
    icon('x', { size: 14 }), t('si.cancel'));
  if (flow.shown) {
    box.append(h('div', { class: 'banner info', 'data-testid': 'vdoc-signin', 'data-state': 'shown' }, icon('login'),
      h('div', { class: 'grow' }, t('vd.finishInTab')), h('div', { class: 'head-actions' }, tabBtn, cancelBtn)));
    return;
  }
  box.append(h('div', { class: 'banner warn', 'data-testid': 'vdoc-signin', 'data-state': flow.need }, icon('alert'),
    h('div', { class: 'grow' }, h('b', null, t('vd.needTitle')), h('div', null, t(`vd.need.${flow.need}`))),
    h('div', { class: 'head-actions' }, tabBtn,
      h('button', { type: 'button', class: 'btn sm primary', 'data-testid': 'vdoc-connect-check', onclick: busyClick(() => ctx.vdocConnect.checkAgain()) },
        icon('refresh', { size: 14 }), t('si.checkAgain')),
      cancelBtn)));
}

function renderChrome() {
  renderBrand();
  renderNav();
  renderTopbar();
  renderSignInHelp();
  renderVdocHelp();
}

ctx.connect = () => {
  // The companies listed (1.71): those chosen in Settings & help, else all those Talentia offers.
  ctx.service.wantedCompanies = companiesSetting(ctx.settings.companies);
  return ctx.service.connect({ company: ctx.draft?.company || ctx.settings.company });
};
// The companies the pages count (1.71, lib/companies.js scopeKey: '' = all of those kept).
ctx.scope = () => ctx.service.scope || ctx.keptScope || ctx.settings.company || '';
// The company the Finance pages count (1.71: their company filter, ui/companies.js).
ctx.financeCompany = () => financeCompany(ctx);
// The companies picked in the Finance pages' filter ([] = all listed; 1.84: their exports say them).
ctx.financePicks = () => financePicks(ctx);
// The companies Talentia offered the user when last asked (1.71: Settings & help shows them signed out too).
ctx.companyChoices = () => (ctx.service.state.companyChoices?.length ? ctx.service.state.companyChoices : ctx.keptCompanyChoices || []);
// Several companies listed (1.71): the lists' default columns show each PO's company, once the POs read really come from
// more than one (1.73: a user whose POs are all in one company keeps the room for their descriptions).
const followCompanies = () => {
  if (scopeCompanies(ctx.scope()).length < 2) return showCompanyColumn(false);
  const seen = new Set();
  for (const o of [...(ctx.service.orders || []), ...(ctx.service.closedOrders?.orders || [])]) {
    if (o?.company) seen.add(o.company);
    if (seen.size > 1) break;
  }
  return showCompanyColumn(seen.size > 1);
};
ctx.service.addEventListener('orders', followCompanies);
ctx.service.addEventListener('closed', followCompanies);
ctx.service.addEventListener('state', () => {
  followCompanies();
  const list = ctx.service.state.companyChoices;
  if (!Array.isArray(list) || !list.length || JSON.stringify(list) === JSON.stringify(ctx.keptCompanyChoices || [])) return;
  ctx.keptCompanyChoices = list;
  store.set(store.KEYS.companyChoices, { origin: CONFIG.baseUrl, at: Date.now(), list }).catch(() => {});
});

// Every sign-in opens in a tab of a temporary "PO Boost" tab group, in the background (1.44).
ctx.authTabs = createAuthTabs({ api: chrome, log: (entry) => ctx.service.logFn(entry) });

ctx.signInFlow = createSignIn({
  api: chrome,
  tabs: ctx.authTabs,
  baseUrl: CONFIG.baseUrl,
  signInName: CONFIG.signInName,
  // Signed in means Finance answered: connected, or connected without PO access (no_access), or as another person (locked). An error is neither.
  isSignedIn: async () => {
    const { status } = await ctx.connect();
    if (['connected', 'no_access', 'locked'].includes(status)) return 'yes';
    return status === 'error' ? 'error' : 'no';
  },
  findFinanceEntry: () => findFinanceEntry({ baseUrl: CONFIG.baseUrl, fetchImpl, log: ctx.service.logFn }),
  log: (entry) => ctx.service.logFn(entry),
  onChange: () => {
    renderTopbar();
    renderSignInHelp();
    ctx.onSessionChange?.();
  },
  onDone: (signedIn, { closed }) => {
    if (signedIn) toast(t('s.connected'));
    else if (closed) toast(t('si.closed'), 'info', 7000);
  },
});
// In the demo, its Talentia is always signed in: signing in is connecting again.
ctx.signIn = () => (DEMO ? ctx.connect() : ctx.signInFlow.start());
chrome.tabs.onUpdated.addListener((tabId, info, tab) => ctx.signInFlow.onTabUpdated(tabId, info, tab));
chrome.tabs.onRemoved.addListener((tabId) => ctx.signInFlow.onTabRemoved(tabId));

// ---------- VDoc (approvals) ----------
// The person whose data this browser keeps (lib/data-owner.js), as VDoc's own sign-in is compared to: Talentia's name for
// them, and theirs in VDoc once confirmed. Read by boot() with the data this page starts from (`ownerFrom`); from then on it is
// that person, or whoever takes what was nobody's: another person's record is another page's.
let dataOwner = null;
let ownerFrom = null;
const ownerChanged = (value) => {
  const id = value?.origin === CONFIG.baseUrl ? personId(value.userId) : '';
  if (!id) dataOwner = null;
  else if (!dataOwner || personId(dataOwner.userId) === id) dataOwner = value;
};
let ownerKnown;
const ownerRead = DEMO ? null : new Promise((resolve) => { ownerKnown = resolve; });
const vdocOwner = () => {
  if (DEMO) return { known: false, names: [ctx.service.state.requesterLabel], vdocName: '' };
  if (!dataOwner) return { known: false, names: [], vdocName: '' };
  return { known: true, id: dataOwner.userId, names: [dataOwner.name], vdocName: dataOwner.vdocName || '' };
};
ctx.vdoc = new VdocService({
  baseUrl: CONFIG.vdocBaseUrl,
  fetchImpl,
  log: (entry) => ctx.service.logFn(entry),
  known: {
    get: () => store.get(store.KEYS.vdocDocs, {}),
    merge: (updates, still) => store.update(store.KEYS.vdocDocs, (all) => (still() ? pruneKnown({ ...all, ...updates }) : all), {}),
  },
  kept: DEMO ? null : {
    get: (owner) => keptCopy(store.VDOC_INVOICES_KEPT, owner),
    set: (value, owner) => keepCopy(store.VDOC_INVOICES_KEPT, value, owner),
  },
  ledger: {
    get: () => store.get(store.KEYS.vdocInvoiceRows),
    update: (change) => store.update(store.KEYS.vdocInvoiceRows, change),
  },
  owner: vdocOwner,
  ownerRead,
  confirm: async (name, { said = false } = {}) => {
    if (!dataOwner) return;
    const owner = await confirmVdocName(name, { origin: CONFIG.baseUrl, owner: dataOwner.userId, from: ownerFrom, said });
    if (owner) ownerChanged(owner);
  },
});
// PO e-mails to suppliers (1.101): VDoc writes and sends them; a send not yet settled is marked per VDoc document.
ctx.vdocMail = new VdocMail({
  vdoc: ctx.vdoc,
  data: () => (ctx.stale ? 'stale' : String(store.adoptedGeneration() ?? '')),
  marks: {
    get: async (docId) => (await store.get(store.KEYS.vdocMail, {}))?.[docId] || null,
    set: (docId, mark) => store.update(store.KEYS.vdocMail, (all) => {
      const next = { ...all };
      if (mark) next[docId] = mark;
      else delete next[docId];
      return next;
    }, {}),
  },
});
ctx.openMail = (order, opts) => openMailDialog(ctx, order, opts);
if (!DEMO) {
  store.onChange((changes) => {
    const change = changes[store.KEYS.dataOwner];
    if (!change || ctx.stale || store.isReset(changes)) return;
    ownerChanged(change.newValue);
    ctx.vdoc.look();
  });
}
ctx.service.addEventListener('state', () => ctx.vdoc.look());
// The PO numbers of several companies in Talentia's lists, worked out once per read of them.
{
  let read = null;
  ctx.vdoc.isShared = (po) => {
    const [open, full] = [ctx.service.orders, ctx.service.closedOrders?.orders];
    if (!read || read.open !== open || read.full !== full) read = { open, full, numbers: sharedNumbers([...(open || []), ...(full || [])]) };
    return read.numbers.has(po);
  };
}
// How old what PO Boost shows is, in the top bar, with a Refresh of each source (1.66, ui/freshness.js).
ctx.freshness = createFreshness(ctx);

// VDoc's session comes from VDoc's own sign-in (Microsoft, observed 2026-11-27), which ends on the order list.
ctx.vdocConnect = CONFIG.vdocBaseUrl && !DEMO ? createVdocConnect({
  api: chrome,
  tabs: ctx.authTabs,
  vdoc: ctx.vdoc,
  vdocOrigin: new URL(CONFIG.vdocBaseUrl).origin,
  entryUrl: async () => ctx.vdoc.signInUrl(),
  log: (entry) => ctx.service.logFn(entry),
  onChange: () => renderVdocHelp(),
  onConnected: () => toast(t('vd.connected')),
}) : null;
// Resolves with whether VDoc answers: at once, or once the user is needed (`wait`: once it ends either way).
ctx.connectVdoc = async ({ wait = false } = {}) => (ctx.vdocConnect ? ctx.vdocConnect.start({ wait }) : false);
if (ctx.vdocConnect) {
  chrome.tabs.onUpdated.addListener((tabId, info, tab) => ctx.vdocConnect.onTabUpdated(tabId, info, tab));
  chrome.tabs.onRemoved.addListener((tabId) => ctx.vdocConnect.onTabRemoved(tabId));
}

// Receipt pages this page opens in Talentia are recorded until left (lib/receipt-ledger.js); this page holds its lock
// while it lives, so another page never takes its receipts for left behind.
const PAGE_ID = globalThis.crypto.randomUUID();
globalThis.navigator?.locks?.request(`${PAGE_LOCK}${PAGE_ID}`, () => new Promise(() => {})).catch(() => {});
if (!DEMO) ctx.service.whileOurs = (fn) => store.whileOurs(fn);
// Which Finance session a receipt page was opened in: a digest of its session cookies, never the cookies (1.39).
ctx.service.sessionMark = () => (DEMO ? Promise.resolve(null) : sessionMarkOf(globalThis.chrome?.cookies, CONFIG.baseUrl));
ctx.service.receiptLedger = createReceiptLedger({
  // The demo's receipt pages are its own, in this page: never taken for the organization's (lib/demo/engine.js).
  storage: DEMO ? DEMO.pageStorage : globalThis.localStorage, owner: PAGE_ID, held: async () => (await globalThis.navigator.locks.query()).held,
  data: store.adoptedGeneration,
});

// Whether Finance's session digest changed at each connection (for the diagnostics report; never the digest itself).
let connectionKind = 'start';
let wasConnected = false;
ctx.service.addEventListener('state', () => {
  renderTopbar();
  ctx.onSessionChange?.();
  const st = ctx.service.state.status;
  if (st === 'signed_out' || st === 'expired') connectionKind = 'signIn';
  if (st === 'connected' && !wasConnected && !DEMO) {
    const kind = connectionKind;
    connectionKind = 'reconnect';
    ctx.service.sessionMark().then((mark) => store.whileOurs(() => {
      let kept = null;
      try { kept = JSON.parse(localStorage.getItem(MARKS_KEY) || 'null'); } catch { /* kept again below */ }
      try { localStorage.setItem(MARKS_KEY, JSON.stringify(withSessionMark(kept, mark, kind))); } catch { /* diagnostics only */ }
    })).catch(() => {});
  }
  wasConnected = st === 'connected';
  if (st === 'connected') recoverReceipts();
});

// Receipt pages left open in Talentia: this page's whose Abandonner failed, tried again while Talentia's session is the
// same; those of a closed PO Boost tab (a crash), only said, as their PO may stay locked (TalentiaService.recoverReceipts).
function recoverReceipts() {
  ctx.service.recoverReceipts().then(({ stuck }) => {
    if (stuck.length) toast(t(stuck.length > 1 ? 'rl.stuckMany' : 'rl.stuck', { pos: stuck.join(', ') }), 'bad', 15000);
  }, () => {});
}
// The PO lists can change without a session change (approved POs load in the background). Each sent PO keeps
// Talentia's latest view of it, for when it leaves Talentia's open lists (fully received, closed).
// The ledger (lib/ledger.js) keeps what the lists say of every PO, for the Finance pages; when both lists were read in
// full, a PO they no longer show has left them.
// The day this month's receipts are due (its last, or the fiscal year's earlier one, 1.58; Paris time, 1.54): what is left
// of it is said in hours, then minutes; the lists and pages showing it follow every 30 seconds (and once more as it ends).
// While the tab is hidden it waits, once as it shows again (1.66, lib/visibility.js).
ctx.clock = new EventTarget();
let countingDown = false;
everyWhileShown(() => {
  const left = dayTimeLeft(receiptDueDay(todayIso().slice(0, 7), receiptDueOf(ctx.settings)));
  if (!left && !countingDown) return;
  countingDown = !!left;
  redrawLifecycleCells(ctx, document.body);
  ctx.clock.dispatchEvent(new Event('tick'));
}, 30e3);

// PO owners (1.66, lib/owner.js, lib/talentia/owners.js): read from the POs' Talentia texts (a PO's page, the background
// scan) or kept in this browser only; `ctx.owners` is their map, `ctx.ownerEvents` says 'change' as it changes. Talentia's
// lists are told each PO's owner and whether it is the user's ("Mine", tagOwners) before anything else reads them (these
// listeners come first). An owner changed: the lists are told again and every page follows as when they are read (the
// badge, the receipts to do), and the ledger's "mine" too (the Finance pages).
ctx.owners = {};
ctx.ownerEvents = new EventTarget();
const tagLists = () => {
  const env = { owners: ctx.owners, me: ctx.service.state.requester };
  tagOwners(ctx.service.orders, env);
  tagOwners(ctx.service.closedOrders?.orders, env);
};
ctx.service.addEventListener('orders', tagLists);
ctx.service.addEventListener('closed', tagLists);
ctx.ownership = createOwnership({
  service: ctx.service, store, events: ctx.ownerEvents, busy: () => ctx.sending || ctx.attaching > 0 || !!ctx.exporting,
  onOwners: (owners) => { ctx.owners = owners; },
  // Every PO's texts read: its linked POs too (1.70), and its attributes (1.97).
  onTexts: (order, notes, options) => {
    ctx.attributes?.read(order, notes, options)?.catch?.(() => {});
    return ctx.links?.read(order, notes, options);
  },
});
// Linked POs (1.70, lib/po-links.js, lib/talentia/links.js): read with the owners' texts, written on both POs, waiting in
// this browser while one cannot hold a text yet; `ctx.linkEvents` says 'change' as they change.
ctx.linkEvents = new EventTarget();
const signedInUser = () => {
  const login = String(ctx.service.state.requester || '').trim();
  return { login, name: knownPersonName(login) || String(ctx.service.state.requesterLabel || '').trim() };
};
ctx.links = createLinks({
  service: ctx.service, store, events: ctx.linkEvents, busy: () => ctx.sending || ctx.attaching > 0 || !!ctx.exporting,
  me: signedInUser,
  alsoRead: (order, notes) => { ctx.ownership.read(order, notes).catch(() => {}); },
});
// Talentia's lists read: what waits is written where it now can be (once the tab shows).
const flushLinks = () => { if (!ctx.service.receptionLoading) whenShown('links', () => ctx.links.flush().catch(() => {})); };
ctx.service.addEventListener('orders', flushLinks);
ctx.service.addEventListener('closed', flushLinks);
// POs' attributes (1.97, lib/po-attributes.js, lib/talentia/attributes.js): read with the owners' texts too, waiting in this
// browser while a PO cannot hold a text yet; `ctx.attributeEvents` says 'change' as they change.
ctx.attributeEvents = new EventTarget();
ctx.attributes = createAttributes({
  service: ctx.service, store, events: ctx.attributeEvents, busy: () => ctx.sending || ctx.attaching > 0 || !!ctx.exporting,
  me: signedInUser, org: () => CONFIG.org.attributes || null,
  alsoRead: (order, notes) => { ctx.ownership.read(order, notes).catch(() => {}); },
});
ctx.attributeEvents.addEventListener('change', () => syncAttributes(ctx));
const flushAttributes = () => { if (!ctx.service.receptionLoading) whenShown('attributes', () => ctx.attributes.flush().catch(() => {})); };
ctx.service.addEventListener('orders', flushAttributes);
ctx.service.addEventListener('closed', flushAttributes);
ctx.ownerEvents.addEventListener('change', debounce(() => {
  if (ctx.stale) return;
  tagLists();
  if (ctx.service.state.status === 'connected') ctx.service.dispatchEvent(new CustomEvent('orders', { detail: ctx.service.orders }));
  else ctx.onOrdersChange?.();
  const me = ctx.service.state.requester;
  if (me) store.update(store.KEYS.ledger, (stored) => withMine(stored, (e) => mineOf(e, { owners: ctx.owners, me })) || stored, null).catch(() => {});
}, 250));
// Talentia's lists read (the approved POs, then the full list): the owners of POs with texts read a moment later.
// Not while the tab is hidden: once as it shows again (1.66).
const scanOwners = () => { if (!ctx.service.receptionLoading) whenShown('owners', () => ctx.ownership.scan()); };
ctx.service.addEventListener('orders', scanOwners);
ctx.service.addEventListener('closed', scanOwners);
// The user's budget lines (1.93, ui/budgets-state.js): the pages they show on follow them.
ctx.budgets = createBudgets(ctx, store);
ctx.budgets.addEventListener('change', () => dataChanged('ledger', ctx.budgets.keys));
store.onChange((changes) => {
  if (store.isReset(changes)) return;
  ctx.ownership.follow(changes);
  ctx.links.follow(changes);
  ctx.attributes.follow(changes);
  ctx.budgets.follow(changes);
});

// Talentia's POs received in full and closed POs, read (1.52): the pages showing them follow. The ledger keeps what those
// lists say, for the Finance pages (1.65): they follow its change.
ctx.service.addEventListener('closed', (e) => {
  ctx.onOrdersChange?.();
  // `at`: when the list was read (a row updated in it does not read it again).
  const { company, orders, complete, ok, at } = e.detail || {};
  if (!ok || !company) return;
  const readAt = readTimes(orders, at);
  store.update(store.KEYS.ledger, (stored) => recordOrders(stored, orders, { company, complete, lists: 'closed', at, readAt }) || stored, null).catch(() => {});
});
// One PO read alone (TalentiaService.applyRow): received in full or closed while the full list was not read (1.95), or of a
// company not listed (1.100). It says nothing of its company's lists.
for (const [type, lists] of [['closed-row', 'closed'], ['open-row', 'open']]) {
  ctx.service.addEventListener(type, (e) => {
    const row = e.detail;
    const at = ctx.service.rowReadAt(row) || undefined;
    store.update(store.KEYS.ledger, (stored) => recordOrders(stored, [row], { company: row.company, lists, at, listedAt: () => 0 }) || stored, null).catch(() => {});
  });
}
// When each row of `orders` was read, as told now (`listed`: their list's time, else their company's).
function readTimes(orders, listed) {
  const times = new Map((orders || []).map((o) => [o, ctx.service.rowReadAt(o, listed)]));
  return (o) => times.get(o);
}
// Its read beginning and ending (1.66: it follows the approved POs after connecting): the pages say it is on its way.
ctx.service.addEventListener('closed-loading', () => ctx.onOrdersChange?.());
ctx.service.addEventListener('orders', () => {
  ctx.onOrdersChange?.();
  whenShown('locks', recheckLocks);
  // The lists and their company as told (the service tells only its current company's): read now, not once the writes
  // below run (another company may be chosen meanwhile, 1.64.1).
  const orders = ctx.service.orders || [];
  // The companies listed (1.71: their scope key, lib/companies.js).
  const company = ctx.service.scope;
  if (orders.length) store.update(store.KEYS.history, (all) => withLastSeen(all, orders) || all, []).catch(() => {});
  if (orders.length) syncMarks(orders).catch(() => {});
  // Each approved PO's latest receipt, month by month (lib/receipt-months.js): Talentia's lists only show the latest.
  if (orders.length) store.update(store.KEYS.receiptMonths, (v) => observe(receiptMonthsOf(v), orders, todayIso()) || v, null).catch(() => {});
  const complete = ctx.service.ordersComplete === true && ctx.service.receptionListOk === true;
  // A PO Talentia's lists, read in full, no longer show: its units are forgotten.
  if (complete) store.update(store.KEYS.poUnits, (v) => prunePoUnits(v, orders, company), {}).catch(() => {});
  if (complete) store.update(store.KEYS.poRates, (v) => prunePoRates(v, orders, company), {}).catch(() => {});
  // Follow-ups (1.66): a PO no longer listed is forgotten 90 days later (lib/followups.js).
  if (complete) store.update(store.KEYS.followups, (v) => withGone(v, orders, company, todayIso()), {}).catch(() => {});
  if (orders.length || complete) {
    const at = ctx.service.ordersAt || undefined;
    // A PO gone from the lists makes the full list due again (ui/last-lists.js leftSince).
    // Each row, and each company's absences, as old as their own read: a redraw or one company read changes no other.
    const readAt = readTimes(orders);
    const listed = new Map(ctx.service.companies.map((c) => [c, { entry: ctx.service.heldAtOf(c, 'entry'), reception: ctx.service.heldAtOf(c, 'reception') }]));
    const listedAt = (c, kind) => listed.get(c)?.[kind] || 0;
    ctx.ledgerWrite = store.update(store.KEYS.ledger, (stored) => recordOrders(stored, orders, { company, complete, at, readAt, listedAt }) || stored, null)
      .then((ledger) => noteLeft(ctx, company, ledger)).catch(() => {});
  }
});
// What Home counts, on PO Boost's icon (1.66, ui/icon-badge.js): counted again as these lists and VDoc change; never the demo's.
if (!DEMO) watchIconBadge(ctx);

// POs Talentia said were locked (1.48, lib/receipt-locks.js): kept a day from when Talentia first said so, forgotten once
// a receipt page of the PO opens; lists, PO pages and receipts say so (every tab follows).
ctx.receiptLocks = {};
ctx.lockOf = (order) => lockOf(ctx.receiptLocks, order, ctx.service.company);
// Told 'change' when the locks known change (a PO page, a receipt open then, follows).
ctx.lockEvents = new EventTarget();
const saveLock = (company, po, locked) => {
  if (!locked && !ctx.receiptLocks[lockKey(company, po)]) return Promise.resolve();
  return store.update(store.KEYS.receiptLocks, (v) => withLock(v, company, po, locked), {}).then((saved) => {
    ctx.receiptLocks = locksOf(saved);
    ctx.lockEvents.dispatchEvent(new Event('change'));
    dataChanged('local', [store.KEYS.receiptLocks]);
  }).catch(() => {});
};
ctx.service.onReceiptLock = ({ company, po, locked }) => { saveLock(company, po, locked); };

// Whether a PO said locked still is (1.56, service.checkReceiptLock: its receipt page opened, and left at once when it
// opens). One check at a time in this page; none while a receipt of the PO is being entered (its Web Lock, in every
// tab); by itself (its page opening, Talentia's list read) at most once every LOCK_RECHECK_MS per PO and never while
// something is being sent; asked (`manual`), at once. Resolves to 'locked' | 'free' | 'busy' (a receipt of it being
// entered) | 'notListed' (Talentia no longer lists it to receive) | null (not checked). A PO found free is said once,
// those found together in one message.
const lockChecks = new Map();
const lockTried = new Map();
const released = [];
let lockQueue = Promise.resolve();
ctx.lockChecking = (order) => lockChecks.has(lockKey(order?.company || ctx.service.company, order?.number));
ctx.checkLock = (order, { manual = false } = {}) => {
  const company = order?.company || ctx.service.company;
  const po = String(order?.number || '');
  const key = lockKey(company, po);
  if (lockChecks.has(key)) return lockChecks.get(key);
  const lock = ctx.lockOf(order);
  if (!lock || ctx.service.state.status !== 'connected') return Promise.resolve(null);
  if (!manual && (!dueForCheck(lock) || ctx.sending || Date.now() - (lockTried.get(key) || 0) < LOCK_RECHECK_MS)) return Promise.resolve(null);
  lockTried.set(key, Date.now());
  const check = async (held) => (held ? (await ctx.service.checkReceiptLock(order)) ?? 'notListed' : 'busy');
  const run = async () => {
    const webLocks = globalThis.navigator?.locks;
    const out = webLocks ? await webLocks.request(`po-boost-receipt:${company}:${order.id}`, { ifAvailable: true }, check) : await check({});
    // Answered: kept as Talentia said it (`seen`, or no lock). Not answered: not asked again by itself for a while.
    if (out === 'locked' || out === 'free') {
      lockTried.delete(key);
      await saveLock(company, po, out === 'locked');
    }
    if (out === 'free') released.push(po);
    return out;
  };
  const done = (lockQueue = lockQueue.catch(() => {}).then(run)).finally(() => {
    lockChecks.delete(key);
    ctx.lockEvents.dispatchEvent(new Event('change'));
    if (!lockChecks.size && released.length) {
      const pos = released.splice(0);
      toast(tn('lock.released', pos.length, { list: pos.join(', ') }), 'ok', 9000);
    }
  });
  lockChecks.set(key, done);
  ctx.lockEvents.dispatchEvent(new Event('change'));
  return done;
};
// Talentia's list read: its POs said locked, checked again by themselves.
function recheckLocks() {
  if (!ctx.checkLock) return;
  for (const { order } of dueAmong(ctx.receiptLocks, ctx.service.orders || [], ctx.service.company).slice(0, 10)) ctx.checkLock(order).catch(() => {});
}

// Each PO's units, remembered (1.49, lib/po-units.js): its page shows them at once from the second visit. Kept in
// memory too (read when a page opens), every tab following.
ctx.poUnits = {};
ctx.rememberUnits = (order, lines) => store.update(store.KEYS.poUnits, (v) => withPoUnits(v, order, lines), {})
  .then((saved) => { ctx.poUnits = unitsMapOf(saved); }).catch(() => {});

// Day rates the user entered (1.50, lib/po-rates.js), for POs without days in Talentia: their pages count in estimated
// days. `rate` null: removed. Kept in memory too, every tab following.
ctx.poRates = {};
ctx.setPoRate = (order, rate) => store.update(store.KEYS.poRates, (v) => withPoRate(v, order, rate), {})
  .then((saved) => { ctx.poRates = ratesMapOf(saved); });

// The user's note on each PO (1.55, lib/po-notes.js): written, edited or cleared on its page (`text` empty: cleared);
// kept in memory too, every tab following (`ctx.noteEvents` says 'change').
ctx.poNotes = {};
ctx.noteEvents = new EventTarget();
// The companion's receipt plan last imported (1.69, ui/companion.js planNow: only while its month is open); 'change' as
// it is imported, removed, or changed in another tab.
ctx.companionPlan = null;
ctx.planEvents = new EventTarget();
// What a PO's page's Refresh reads besides Talentia (1.83, lib/po-refresh.js): a service's PO information or plan items,
// read live; none added, nothing.
ctx.poRefresh = poRefreshHooks();
// The receipt plan kept, read live from a service, with items for that PO: read again (its PO page draws them again).
ctx.poRefresh.add(async (order, { fresh }) => {
  const plan = ctx.companionPlan;
  if (!plan?.live || !planItemsOf(plan, { company: order?.company || ctx.service?.company || '', number: order?.number }).length) return;
  const missed = await refreshKeptPlan(ctx, { fresh });
  if (missed) throw new Error(missed);
});
ctx.setPoNote = (order, text) => store.update(store.KEYS.poNotes, (v) => withPoNote(v, order, text), {})
  .then((saved) => {
    ctx.poNotes = notesMapOf(saved);
    ctx.noteEvents.dispatchEvent(new Event('change'));
  });

// Colleagues' names (1.66, lib/people.js): Talentia's USERS list names every login (below); else each PO view Talentia
// opens names its requester, the user lookup (when USERS is refused), and VDoc's creator a PO's requester when certain
// (its creator is its requester). Kept in
// memory too (ctx.people, ui/people.js), every tab following; the page shown draws them again once they change.
ctx.people = {};
const peopleChanged = (value) => {
  ctx.people = peopleOf(value);
  setPeople(ctx.people);
  dataChanged('local', [store.KEYS.people]);
};
const learnPeople = (list) => {
  if (list.length) store.update(store.KEYS.people, (v) => withPeople(v, list), {}).catch(() => {});
};
ctx.service.onRequester = (found) => learnPeople([{ ...found, source: 'talentia', order: 'lastFirst' }]);
const learnVdocPeople = debounce(() => {
  // Names somebody else's list gives are not kept with the owner's.
  if (ctx.vdoc?.enabled && ctx.vdoc.confirmed) learnPeople(vdocCreatorNames(ctx.service.orders || [], (po, company) => ctx.vdoc.approval(po, company)));
}, 1000);
ctx.vdoc.addEventListener('change', learnVdocPeople);
ctx.service.addEventListener('orders', learnVdocPeople);
// The user, as Talentia names them once connected.
ctx.service.addEventListener('state', () => {
  const { status, requester, requesterLabel } = ctx.service.state;
  if (status === 'connected' && requester && requesterLabel) learnPeople([{ login: requester, name: requesterLabel, source: 'talentia', order: 'lastFirst' }]);
});
// Talentia's users (lib/talentia/users.js: USERS, else the lookup): read once Talentia's lists are there (never in the way
// of connecting), then at most once a day, in a window of its own, by one tab at a time; kept only when they agree with
// the names PO views gave. Most accounts are refused USERS (it needs administration rights): that is kept per account
// (Talentia's address and login) and USERS asked again a week later; their names come from the PO pages they open. A
// refusal is never a sign-out nor an error shown: whatever fails leaves the names known as they are (lib/people.js
// directoryPlan says when to try again). How it went is kept, never a name (KEYS.peopleRead).
const peopleAccount = () => accountKey(ctx.service.baseUrl, ctx.service.state.requester);
// The reads kept, in memory too (lib/people.js directoryState), every tab following ('change' on peopleEvents).
ctx.peopleReads = {};
const peopleReadsChanged = (value) => {
  ctx.peopleReads = directoryReadsOf(value);
  peopleEvents.dispatchEvent(new Event('change'));
};
// `force`: asked for ("Load more", ctx.loadPeopleDirectory), even when read within the day (lib/people.js directoryPlan).
async function readPeopleDirectory({ force = false } = {}) {
  const account = peopleAccount();
  const before = directoryReadsOf(await store.get(store.KEYS.peopleRead, null))[account];
  const plan = account ? directoryPlan(before, Date.now(), { force }) : null;
  if (!plan || ctx.sending || ctx.service.state.status !== 'connected') return;
  const tried = Date.now();
  peopleReadsChanged(await store.update(store.KEYS.peopleRead, (v) => withDirectoryRead(v, account, { ...directoryReadOf(before), tried, reason: 'reading' }), {}));
  const read = await readUserDirectory(ctx.service, { users: plan.users });
  const agree = read.ok ? directoryAgrees(await store.get(store.KEYS.people, {}), read.users).agree : true;
  if (read.ok && agree) await store.update(store.KEYS.people, (v) => withDirectory(v, read.users, read.source), {});
  peopleReadsChanged(await store.update(store.KEYS.peopleRead, (v) => withDirectoryRead(v, account, directoryAfter(before, read, tried, agree)), {}));
}
// Where this account's colleagues' names come from, for Settings' diagnostics (no name): { source ('users', 'lookup' or
// '': the PO pages opened), count (names read), usersRefused, known (names kept) }.
ctx.peopleStatus = async () => {
  const r = directoryReadsOf(await store.get(store.KEYS.peopleRead, null))[peopleAccount()];
  return { source: r?.at ? r.source : '', count: r?.at ? r.count : 0, usersRefused: !!r?.usersDenied, known: Object.keys(ctx.people).length };
};
// One tab at a time: in the background, none when another reads (`wait` false); asked for, after it.
const peopleLocked = (fn, wait) => {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request('po-boost-people-directory', wait ? {} : { ifAvailable: true }, (lock) => (lock ? fn() : null)) : fn();
};
let readingPeople = null;
ctx.readPeopleDirectory = () => {
  readingPeople ||= Promise.resolve().then(() => peopleLocked(() => readPeopleDirectory(), false)).catch(() => {}).finally(() => { readingPeople = null; });
  return readingPeople;
};
// Read now, for a picker's "Load more" (lib/people.js loadDirectory): → { ok, count, reason: 'denied'|'empty'|'error'|null }.
ctx.loadPeopleDirectory = async ({ force = false } = {}) => {
  await readingPeople;
  await peopleLocked(() => readPeopleDirectory({ force }), true).catch(() => {});
  return directoryOutcome(directoryReadsOf(await store.get(store.KEYS.peopleRead, null))[peopleAccount()]);
};
const peopleDirectorySoon = debounce(() => {
  if (ctx.service.ordersComplete === true && !ctx.service.receptionLoading) ctx.readPeopleDirectory();
}, 3000);
ctx.service.addEventListener('orders', peopleDirectorySoon);

// Renewals the user hid or postponed (1.63, lib/renew.js): set on a PO's page (`entry` { end, until }, null: suggested
// again), or all cleared from Settings; kept in memory too, every tab following (`ctx.renewEvents` says 'change').
ctx.renewHidden = {};
ctx.renewEvents = new EventTarget();
const renewHiddenChanged = (saved) => {
  ctx.renewHidden = renewHiddenMapOf(saved);
  ctx.renewEvents.dispatchEvent(new Event('change'));
};
ctx.setRenewHidden = (order, entry) => store.update(store.KEYS.renewHidden, (v) => withRenewHidden(v, order, entry), {}).then(renewHiddenChanged);
ctx.clearRenewHidden = () => store.set(store.KEYS.renewHidden, {}).then(() => renewHiddenChanged({}));
// Whether renewals are suggested at all (Settings & help → Lists, on by default).
ctx.renewSuggested = () => ctx.settings.renewSuggest !== false;

// Month `ym` of a PO marked not required (`on`), or required again: kept at once, shown at once (every tab follows).
// Several POs at once (Purchase orders' ticked rows): one save.
ctx.setNotRequiredMany = async (orders, ym, on) => {
  const stored = await store.update(store.KEYS.receiptMonths, (v) => {
    const rm = receiptMonthsOf(v);
    const next = orders.reduce((acc, o) => setNotRequired(acc, o, ym, on), rm);
    return next === rm ? v : next;
  }, null);
  ctx.receiptMonths = receiptMonthsOf(stored);
  dataChanged('local', [store.KEYS.receiptMonths]);
};

ctx.setNotRequired = async (order, ym, on) => {
  const stored = await store.update(store.KEYS.receiptMonths, (v) => {
    const rm = receiptMonthsOf(v);
    const next = setNotRequired(rm, order, ym, on);
    return next === rm ? v : next;
  }, null);
  ctx.receiptMonths = receiptMonthsOf(stored);
  dataChanged('local', [store.KEYS.receiptMonths]);
};

// Favorites, tags and periods against Talentia's lists (lib/marks.js): those imported from a file before Talentia showed
// their PO are matched by their fingerprint as soon as it does, and the descriptions kept for fingerprints follow
// Talentia's. Written from what this browser holds then, and only when something changed.
let marksSync = null;
async function syncMarks(orders) {
  if (!orders.length) return;
  // A newer list supersedes a match still running: only the last one writes.
  marksSync?.abort();
  const run = new AbortController();
  marksSync = run;
  const { pending } = marksOf(await store.get(store.KEYS.marks, null));
  const hits = pending.length ? await matchFingerprints(pending, orders, { signal: run.signal }) : [];
  if (run.signal.aborted) return;
  const found = pending.map((p, i) => (hits[i] ? { salt: p.salt, ref: p.ref, ...hits[i] } : null)).filter(Boolean);
  await store.updateMany([store.KEYS.marks, store.KEYS.periods, store.KEYS.receiptMonths], (current) => {
    const periods = current[store.KEYS.periods] || {};
    const out = resolvePending(current[store.KEYS.marks], periods, found, current[store.KEYS.receiptMonths] ?? null);
    const fresh = withDescriptions(out.marks, out.periods, orders);
    const changes = {};
    if (JSON.stringify(fresh.marks) !== JSON.stringify(marksOf(current[store.KEYS.marks]))) changes[store.KEYS.marks] = fresh.marks;
    if (JSON.stringify(fresh.periods) !== JSON.stringify(periods)) changes[store.KEYS.periods] = fresh.periods;
    if (out.months && JSON.stringify(out.months) !== JSON.stringify(receiptMonthsOf(current[store.KEYS.receiptMonths]))) changes[store.KEYS.receiptMonths] = out.months;
    return changes;
  });
}
ctx.syncMarks = () => syncMarks(ctx.service.orders || []);

// Keep the Talentia session alive while someone is working in PO Boost.
for (const ev of ['keydown', 'mousedown', 'input']) document.addEventListener(ev, () => { ctx.lastActivity = Date.now(); }, { passive: true });
// Quick search from anywhere: Ctrl+K, ⌘K on a Mac.
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && String(e.key).toLowerCase() === 'k') {
    e.preventDefault();
    openPalette(ctx);
  }
});
setInterval(() => {
  if (document.visibilityState === 'visible' && Date.now() - ctx.lastActivity < 30 * 60 * 1000) ctx.service.keepAlive();
  // Not while an export reads Talentia (1.82): after it.
  if (ctx.service.state.status === 'connected' && !ctx.exporting) recoverReceipts();
}, 4 * 60 * 1000);
document.addEventListener('visibilitychange', () => {
  const st = ctx.service.state.status;
  if (document.visibilityState === 'visible' && st === 'connected' && Date.now() - (ctx.service.state.connectedAt || 0) > 10 * 60 * 1000) {
    ctx.service.keepAlive();
  }
});

window.addEventListener('beforeunload', (e) => {
  if (ctx.leaving) return;
  // A PO or files being sent: leaving would lose what Talentia did with them; an export being read (1.82), what it read.
  if (ctx.sending || ctx.telling > 0 || ctx.attaching > 0 || ctx.exporting) {
    e.preventDefault();
    e.returnValue = '';
  }
  // Only what was typed here and is not saved yet: this tab's draft may be an old version of one changed, sent or deleted
  // in another tab. By PO Boost's worker: this page may be gone before its own write is done.
  const left = ctx.stale ? null : draftKeeper.unsaved();
  if (left && !DEMO) globalThis.chrome?.runtime?.sendMessage?.({ kind: 'draft-left', left, generation: store.adoptedGeneration() })?.catch?.(() => {});
});
// PO Boost's page closing (or reloading): every receipt page still open in Talentia is left (Abandonner), its PO released
// (an open receipt page locks its PO, observed 2026-11-28); the requests outlive the page.
window.addEventListener('pagehide', () => { ctx.service.releaseReceipts({ keepalive: true, shut: !!gate?.isShut }); });

// PO Boost's data was reset in another tab: this tab's (its draft, its lists) is no longer what is stored, and it must not
// write it back (the store refuses anyway). Only a reload starts again from what is stored.
function showDataReset() {
  if (ctx.stale) return;
  ctx.stale = true;
  persistDraft.cancel();
  openModal({
    title: t('g.resetTitle'), size: 'sm', dismissible: false, testId: 'data-reset',
    content: h('p', { style: { margin: '4px 0 0' } }, t('g.resetText')),
    footer: [h('button', { type: 'button', class: 'btn primary', 'data-testid': 'data-reset-reload', onclick: () => location.reload() }, icon('refresh', { size: 16 }), t('g.reload'))],
  });
}

// Another person is signed in to Talentia (1.100, lib/data-owner.js): this page starts again on the locked one
// (views/locked.js). Covered at once, it asks Talentia and VDoc nothing more; what was already sent is first recorded for
// its owner, and the draft typed here saved.
const LEAVE_WITHIN_MS = 90 * 1000;
async function leaveForLock() {
  if (ctx.stale) return;
  gate.shut();
  dropExport(ctx);
  document.documentElement.classList.add('data-locked');
  document.title = 'PO Boost';
  document.body.append(h('div', { class: 'lock-cover', role: 'status', 'data-testid': 'lock-cover' }, h('span', { class: 'spinner' }), t('lk.leaving')));
  const draft = ctx.flushDraft().catch(() => {});
  ctx.stale = true;
  await draft;
  const since = Date.now();
  const pause = () => new Promise((resolve) => { setTimeout(resolve, 200); });
  // The sign-in tab closes by itself once Talentia answered.
  while (ctx.signInFlow.state && Date.now() - since < 3000) await pause();
  if (ctx.signInFlow.state) await ctx.signInFlow.cancel().catch(() => {});
  const underWay = async () => ctx.sending || ctx.telling > 0 || ctx.attaching > 0 || store.isWriting((await navigator.locks?.query?.().catch(() => null))?.held || []);
  do await pause(); while (Date.now() - since < LEAVE_WITHIN_MS && await underWay());
  ctx.leaving = true;
  location.reload();
}
// Told each time Talentia names who is signed in: whether what this browser keeps is theirs ('again': decided meanwhile).
if (!DEMO) {
  ctx.service.ownerDecision = readDecision;
  ctx.service.checkOwner = async (who, since) => {
    const theirs = await checkOwner(who, { origin: CONFIG.baseUrl, since });
    if (!theirs) leaveForLock();
    return theirs;
  };
}

// Other PO Boost tabs editing the same data.
store.onChange((changes) => {
  if (ctx.stale) return;
  if (!DEMO && store.isLock(changes)) {
    leaveForLock();
    return;
  }
  if (store.isReset(changes)) {
    showDataReset();
    return;
  }
  if (changes[store.KEYS.journals]) ctx.onJournalChange?.();
  const written = (keys) => keys.filter((key) => changes[key]);
  const ledgerKeys = written([store.KEYS.ledger]);
  if (ledgerKeys.length) dataChanged('ledger', ledgerKeys);
  if (changes[store.KEYS.receiptMonths]) {
    ctx.receiptMonths = receiptMonthsOf(changes[store.KEYS.receiptMonths].newValue);
    dataChanged('local', [store.KEYS.receiptMonths]);
  }
  if (changes[store.KEYS.periods]) ctx.periods = changes[store.KEYS.periods].newValue || {};
  if (changes[store.KEYS.poUnits]) ctx.poUnits = unitsMapOf(changes[store.KEYS.poUnits].newValue);
  if (changes[store.KEYS.poRates]) ctx.poRates = ratesMapOf(changes[store.KEYS.poRates].newValue);
  if (changes[store.KEYS.people]) peopleChanged(changes[store.KEYS.people].newValue);
  if (changes[store.KEYS.peopleRead]) peopleReadsChanged(changes[store.KEYS.peopleRead].newValue);
  if (changes[store.KEYS.poNotes]) {
    ctx.poNotes = notesMapOf(changes[store.KEYS.poNotes].newValue);
    ctx.noteEvents.dispatchEvent(new Event('change'));
  }
  if (changes[store.KEYS.renewHidden]) renewHiddenChanged(changes[store.KEYS.renewHidden].newValue);
  if (changes[store.KEYS.companionPlan]) {
    const next = changes[store.KEYS.companionPlan].newValue ?? null;
    // Another plan (from another tab, a file, removed): no ETag kept for the one before applies (1.75.2).
    if (planKey(next) !== planKey(ctx.companionPlan)) ctx.planEtags = {};
    ctx.companionPlan = next;
    ctx.planEvents.dispatchEvent(new Event('change'));
  }
  // The results waiting for a service (1.75): sent or added from another tab, the banners follow.
  if (changes[store.KEYS.serviceOutbox]) ctx.planEvents.dispatchEvent(new Event('outbox'));
  if (changes[store.KEYS.receiptLocks]) {
    ctx.receiptLocks = locksOf(changes[store.KEYS.receiptLocks].newValue);
    ctx.lockEvents.dispatchEvent(new Event('change'));
    dataChanged('local', [store.KEYS.receiptLocks]);
  }
  // The draft shown here, changed in another tab: shown as it is now, unless a dialog is open on it.
  const newer = changes[store.KEYS.drafts] ? draftKeeper.newer(changes[store.KEYS.drafts].newValue) : null;
  if (newer) {
    ctx.draft = settleDraftDate(newer);
    draftKeeper.opened(ctx.draft);
    if (ctx.route === 'new') renderRoute();
  }
  const localKeys = written([store.KEYS.history, store.KEYS.drafts, store.KEYS.journals, store.KEYS.periods, store.KEYS.marks]);
  if (localKeys.length) dataChanged('local', localKeys);
  // Settings changed in another tab (or by an import): this tab follows, so that it never writes back older ones.
  const settings = changes[store.KEYS.settings]?.newValue;
  if (settings && typeof settings === 'object') applySettings(settings);
  if (changes[store.KEYS.settings]?.newValue?.lang && changes[store.KEYS.settings].newValue.lang !== getLanguage()) {
    setLanguage(changes[store.KEYS.settings].newValue.lang);
    renderChrome();
    renderRoute();
  }
});

// ---------- boot ----------
installTooltips();
// The demo's addresses lead nowhere real: a link to one is not followed.
if (DEMO) {
  document.addEventListener('click', (e) => {
    const a = e.target?.closest?.('a[href]');
    if (!a || !demoAddress(a.href)) return;
    e.preventDefault();
    e.stopPropagation();
    toast(t('demo.noLink'), 'info', 5000);
  }, true);
}
// A file dropped beside a drop zone would open in this tab, in place of PO Boost.
for (const type of ['dragover', 'drop']) {
  window.addEventListener(type, (e) => {
    if (e.defaultPrevented || ![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'none';
  });
}
// The update popup (1.94, ui/update-prompt.js): what this tab says before PO Boost reloads.
answerUpdateAsks({
  busy: () => !!ctx.sending || ctx.attaching > 0 || ctx.telling > 0 || !!ctx.exporting || ctx.service.receiptWindows.size > 0,
  unsaved: () => [
    ...unsavedNotes(ctx),
    ...unsavedSharedNotes(),
    // Files chosen in New purchase order, attached only once it is created.
    ...([...ctx.pendingFiles.values()].some((list) => list.length) ? [{ kind: 'files' }] : []),
    ...(exportWaiting() ? [{ kind: 'document' }] : []),
  ],
  save: async () => { await persistDraft.flush(); },
});

(async function boot() {
  const { KEYS } = store;
  let kept;
  try {
    // The data this tab reads from now on: a reset elsewhere is then seen (showDataReset), and stale writes refused.
    // boot.js adopted it as it decided what the address may say: another since (locked, or deleted) starts again there.
    if (DEMO) await store.adoptGeneration();
    else {
      if (!store.adoptedMark()) throw new Error('The data kept could not be read as this page opened.');
      if (!store.marksOurs(await store.readMark())) {
        ctx.leaving = true;
        location.reload();
        return;
      }
      ownerFrom = store.adoptedMark();
      ownerChanged(await store.get(KEYS.dataOwner, null));
      ownerTold = ownerChanged;
      ownerKnown();
    }
    // The demo's sample receipt plan (1.69), for its companion: once per demo, for this month's POs.
    if (DEMO?.plan && (await store.get(KEYS.companionPlan, undefined)) === undefined) await store.set(KEYS.companionPlan, DEMO.plan).catch(() => {});
    kept = await store.getMany({
      [KEYS.settings]: { lang: navigator.language?.startsWith('fr') ? 'fr' : 'en' }, [KEYS.receiptMonths]: null, [KEYS.periods]: {}, [KEYS.receiptLocks]: {},
      [KEYS.poUnits]: {}, [KEYS.poRates]: {}, [KEYS.poNotes]: {}, [KEYS.people]: {}, [KEYS.peopleRead]: null, [KEYS.renewHidden]: {},
      [KEYS.companionPlan]: null, [KEYS.companyChoices]: null,
    });
  } catch (err) {
    showReadFailure(err);
    return;
  }
  ctx.settings = kept[KEYS.settings];
  ctx.receiptMonths = receiptMonthsOf(kept[KEYS.receiptMonths]);
  ctx.periods = kept[KEYS.periods];
  ctx.receiptLocks = locksOf(kept[KEYS.receiptLocks]);
  ctx.poUnits = unitsMapOf(kept[KEYS.poUnits]);
  ctx.poRates = ratesMapOf(kept[KEYS.poRates]);
  ctx.poNotes = notesMapOf(kept[KEYS.poNotes]);
  ctx.people = peopleOf(kept[KEYS.people]);
  setPeople(ctx.people);
  ctx.peopleReads = directoryReadsOf(kept[KEYS.peopleRead]);
  ctx.renewHidden = renewHiddenMapOf(kept[KEYS.renewHidden]);
  ctx.companionPlan = kept[KEYS.companionPlan];
  // A closed month received anyway (1.90) is for its own review only, never a later load's.
  if (ctx.companionPlan?.override) ctx.companionPlan = null;
  const keptChoices = kept[KEYS.companyChoices];
  ctx.keptCompanyChoices = keptChoices?.origin === CONFIG.baseUrl && Array.isArray(keptChoices.list) ? keptChoices.list : [];
  await ctx.ownership.load().catch(() => {});
  // What earlier versions left waiting without saying for which Talentia (1.98, lib/waiting.js).
  const since = async () => ledgerSince(ledgerOf(await store.get(store.KEYS.ledger, null)), { keptFor: await store.get('orgDataOrigin', ''), url: CONFIG.baseUrl });
  await ctx.links.load({ since }).catch(() => {});
  // The demo's attributes waiting for a PO's approval (1.97), once per demo.
  if (DEMO?.attributeWaiting && (await store.get(store.KEYS.attributeWaiting, undefined)) === undefined) await store.set(store.KEYS.attributeWaiting, DEMO.attributeWaiting).catch(() => {});
  await ctx.attributes.load({ since }).catch(() => {});
  // The demo's budget lines (1.93), once per demo.
  if (DEMO?.budgets && (await store.get(BOOK_KEYS.book, undefined)) === undefined) {
    const { book, links, poLines } = DEMO.budgets.for(financeOf(ctx.settings).fyStart);
    await Promise.all([[BOOK_KEYS.book, book], [BOOK_KEYS.links, links], [BUDGET_KEYS.poLines, poLines]].map(([k, v]) => store.set(k, v))).catch(() => {});
  }
  await ctx.budgets.load().catch(() => {});
  // The lists as last read, shown at once until read again (1.66).
  await installLastLists(ctx, { origin: CONFIG.baseUrl }).catch(() => {});
  followCompanies();
  setLanguage(ctx.settings.lang || 'en');
  applyFlags();
  try {
    await loadActiveDraft();
  } catch (err) {
    showReadFailure(err);
    return;
  }
  ctx.route = routeFromHash();
  renderChrome();
  renderRoute();
  // Old data cleaned up once the first screen is up: it reads everything kept, which delayed it (1.100).
  setTimeout(() => {
    const cleanUp = () => { if (!ctx.stale) store.compact().catch(() => {}); };
    if (globalThis.requestIdleCallback) requestIdleCallback(cleanUp, { timeout: 10000 });
    else cleanUp();
  }, 3000);
  window.addEventListener('hashchange', renderRoute);
  // The first start (also the first after the update that brought views): Simplified or Advanced, asked once.
  if (!hasChosenView(ctx.settings)) welcome = openWelcome(ctx);
  // A service's page that offered something, or the toolbar's popup (1.75, ui/service-actions.js): its request, for this tab.
  watchServiceRequests(ctx).catch(() => {});
  // A newer version downloaded: offered in a popup (1.94).
  watchForUpdate({ demo: !!DEMO }).catch(() => {});
  // Settings read again in the background (1.96), then what is not set up yet or a link needs (1.95): one popup at a time.
  if (!DEMO) {
    followSettings(ctx);
    watchForOrgNotice(ctx);
    watchSyncStep();
  }
  await ctx.connect();
})();

// Development builds only (dev/scripts/build-dev.mjs): the browser tests drive PO Boost through it.
// The demo's scenario, for the end-to-end tests (lib/demo/talentia.js: its keys; 1.87).
if (CONFIG.environment === 'development' && DEMO) ctx.demoScenario = DEMO.state.scenario;
if (CONFIG.environment === 'development') window.__poBoost = ctx;
