import { CONFIG } from './config.js';
import { headerRules, HEADER_RULE_ID, VDOC_RULE_ID, VDOC_POST_RULE_ID } from './lib/net-rules.js';
import { ORG_KEY, storedOrgSettings, vdocOrdersUrl } from './lib/org-config.js';
import {
  BADGE_KEY, REMINDED_KEY, SETTINGS_KEY, REMINDER_ALARM, BADGE_ALARM, NOTIFICATION_ID, NOTIFY_PERMISSION, DUE_HREF, badgeView, reminderPlan,
} from './lib/badge.js';
import { variantOf, titleFor, LOCAL_ICONS, RELOAD_REOPEN, RELOAD_REOPEN_MS } from './lib/install.js';
import { allows } from './lib/services.js';
import { offerOf, contextOf, pageUrlOf, rateCheck, FEATURE_OF, messageId } from './lib/service-protocol.js';
import { anywayHash } from './lib/service-popup.js';
import {
  connectedServices, serviceAt, serviceById, wantsPage, originPattern, pageScriptOf, requestOf, REQUEST_KEY, BUSY_KEY, TABS_KEY, READY_KEY, READY_EVENT, RATES_KEY, MANIFESTS_KEY, OFF_KEY, offerLive, offerBeat, offOf,
} from './lib/service-state.js';
import * as store from './lib/store.js';
import { readLock } from './lib/data-owner.js';
import { saveLeft } from './lib/draft-keeper.js';
import { createProfileSync } from './lib/profile-sync-run.js';
import { UPDATE_KEYS, staleKeys } from './lib/update.js';
import { createOrgRefresh, LINKS_KEY, REFRESH_ALARM } from './lib/org-refresh.js';

const APP_URL = chrome.runtime.getURL('app.html');
const INSECURE = CONFIG.environment === 'development' || CONFIG.insecure === true;

// The organization settings saved by the setup (lib/org-config.js), else a development build's; null before the setup.
async function organization() {
  const saved = (await chrome.storage.local.get(ORG_KEY))[ORG_KEY] ?? null;
  return storedOrgSettings(saved, { insecure: INSECURE }) || (CONFIG.org ? storedOrgSettings({ ...CONFIG.org, source: { kind: 'build' } }, { insecure: INSECURE }) : null);
}

// Another person is signed in to Talentia (1.100, lib/data-owner.js): the data kept here is not theirs, so nothing of it is
// counted, said, synced or handed over, until its owner is back or they start with theirs. The demo's data is never locked.
async function lockedNow() {
  if (!(await readLock().catch(() => null))) return false;
  return (await organization().catch(() => null))?.demo !== true;
}
const unlessLocked = async (work) => ((await lockedNow()) ? null : work());

// PO Boost's own requests to Talentia and VDoc, as the application's pages send them (lib/net-rules.js), for the
// organization's addresses; none before the setup or in the demo (nothing is sent anywhere).
async function installHeaderRules() {
  const org = await organization().catch(() => null);
  const addRules = org && !org.demo
    ? headerRules({ baseUrl: org.talentia.url, vdocBaseUrl: org.vdoc?.url || '', vdocOrdersUrl: vdocOrdersUrl(org.vdoc) }, chrome.runtime.id)
    : [];
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [HEADER_RULE_ID, VDOC_RULE_ID, VDOC_POST_RULE_ID], addRules });
}

// PO Boost's tab brought forward, else opened (on `hash`, a page of it: the reminder opens the receipts due, 1.66). Its
// tab's id (1.75: a service's request is for that tab).
// `go` (1.77): an open PO Boost page is taken to `hash` too (its page shown, as the address asks).
// `from` (1.100): whose data `hash` is about (a page may name people): checked as it is opened, else PO Boost alone opens.
async function openApp(hash = '', { go = false, from } = {}) {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
  const existing = contexts.find((c) => c.documentUrl && c.documentUrl.startsWith(APP_URL));
  const open = existing && existing.tabId > 0
    ? (page) => chrome.tabs.update(existing.tabId, { active: true, ...(go && page ? { url: `${APP_URL}${page}` } : {}) })
    : (page) => chrome.tabs.create({ url: `${APP_URL}${page}` });
  const there = hash ? await store.whileOurs(() => ({ tab: open(hash) }), from).catch((err) => { if (err instanceof store.StaleDataError) return null; throw err; }) : null;
  const tab = await (there ? there.tab : open(''));
  if (existing && existing.tabId > 0) {
    if (existing.windowId > 0) await chrome.windows.update(existing.windowId, { focused: true });
    return existing.tabId;
  }
  return tab.id;
}

chrome.action.onClicked.addListener(() => { openApp(); });

chrome.runtime.onInstalled.addListener(async (details) => {
  await installHeaderRules();
  followServices();
  showInstall();
  followBadge();
  if (details.reason === 'install') openApp();
});

// A newer version downloaded and waiting for PO Boost to be closed (1.94, lib/update.js): kept, for an open page to offer
// installing it (ui/update-prompt.js). Listening changes nothing to when the browser installs it.
chrome.runtime.onUpdateAvailable?.addListener((details) => {
  chrome.storage.local.set({ [UPDATE_KEYS.waiting]: String(details?.version || '') }).catch(() => {});
});

async function dropStaleUpdate() {
  const stale = staleKeys(await chrome.storage.local.get(Object.values(UPDATE_KEYS)), chrome.runtime.getManifest().version);
  if (stale.length) await chrome.storage.local.remove(stale);
}

// A local copy reloaded from its files (1.73, app.js reloadFromFiles), or an update installed from the popup (1.94): its
// page opened again, once, if asked just before.
// chrome.runtime.reload() fires no onInstalled: checked each time this worker starts (the ask is kept a minute at most).
async function reopenAfterReload() {
  const { [RELOAD_REOPEN]: asked, ...marks } = await chrome.storage.local.get([RELOAD_REOPEN, ...store.MARK_KEYS]).catch(() => ({}));
  if (!asked) return;
  await chrome.storage.local.remove(RELOAD_REOPEN).catch(() => {});
  // A page's own address, its filters included.
  const hash = typeof asked.hash === 'string' && /^#[\w\-/?=&.%:+*~]{0,4000}$/.test(asked.hash) ? asked.hash : '';
  if (Number.isFinite(asked.at) && Date.now() - asked.at >= 0 && Date.now() - asked.at < RELOAD_REOPEN_MS) await openApp(hash, { from: store.markOf(marks) });
}

chrome.runtime.onStartup.addListener(() => {
  installHeaderRules();
  followServices();
  showInstall();
  followBadge();
});

// New settings (the setup, Settings & help): the rules follow at once.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[ORG_KEY]) {
    installHeaderRules();
    followServices();
  } else if (area === 'local' && changes[OFF_KEY]) followServices();
});

// ---------- the icon's counts and the month-end reminder (1.66, lib/badge.js) ----------
// What the app counted (BADGE_KEY), on the icon, with the settings as saved: neither before the setup nor in the demo
// (whose settings live in its page). The reminder at its time, once a day; each alarm set again for when something may
// change. Nothing is sent anywhere. One at a time: the browser may tell several changes together.
let following = Promise.resolve();
function followBadge() {
  following = following.then(showBadge).catch(() => {});
  return following;
}

async function showBadge() {
  const from = await store.readMark();
  const org = await organization().catch(() => null);
  const locked = await lockedNow();
  if (locked) chrome.notifications?.clear(NOTIFICATION_ID);
  const own = !!org && !org.demo && !locked;
  // The owner's counts: shown and said only while the data is still theirs, checked last (1.100).
  const say = (fn) => (own ? store.whileOurs(fn, from) : fn());
  const stored = await chrome.storage.local.get([BADGE_KEY, SETTINGS_KEY, REMINDED_KEY]);
  const state = own ? stored[BADGE_KEY] : null;
  const settings = stored[SETTINGS_KEY];
  const now = Date.now();
  const view = badgeView(state, settings, now);
  const source = await installed;
  await say(async () => {
    await chrome.action.setBadgeText({ text: view.text });
    if (view.text) {
      await chrome.action.setBadgeBackgroundColor({ color: view.color });
      await chrome.action.setBadgeTextColor({ color: '#ffffff' });
    }
    await chrome.action.setTitle({ title: titleFor(view.title || chrome.i18n.getMessage('actionTitle'), source) });
  });
  if (view.until) await chrome.alarms.create(BADGE_ALARM, { when: view.until });
  else await chrome.alarms.clear(BADGE_ALARM);
  // Never without the browser's permission to notify (optional, asked as the reminder is turned on; it may be removed in
  // the browser's settings since): the reminder is then off, nothing planned.
  const allowed = await chrome.permissions.contains({ permissions: [...NOTIFY_PERMISSION.permissions] }).catch(() => false);
  const plan = reminderPlan(now, settings, state, { checkedOn: stored[REMINDED_KEY] || '', demo: !own, allowed });
  if (plan.checked) await say(() => chrome.storage.local.set({ [REMINDED_KEY]: plan.checked }));
  if (plan.next) await chrome.alarms.create(REMINDER_ALARM, { when: plan.next });
  else await chrome.alarms.clear(REMINDER_ALARM);
  if (plan.notify && allowed && chrome.notifications) {
    await say(() => chrome.notifications.create(NOTIFICATION_ID, {
      type: 'basic', iconUrl: source === 'local' ? LOCAL_ICONS[128] : 'icons/icon128.png', title: plan.title, message: plan.message,
      buttons: [{ title: plan.button }], priority: 1,
    }));
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === REMINDER_ALARM || alarm.name === BADGE_ALARM) followBadge();
});

// The reminder, or its button: PO Boost on its receipts due. chrome.notifications is there only with the permission
// (optional): followed as this worker starts with it, or once it is given.
const openDue = (id) => {
  if (id !== NOTIFICATION_ID) return;
  chrome.notifications?.clear(NOTIFICATION_ID);
  unlessLocked(() => openApp(DUE_HREF));
};
let notifying = false;
function followNotifications() {
  if (notifying || !chrome.notifications) return;
  notifying = true;
  chrome.notifications.onClicked.addListener(openDue);
  chrome.notifications.onButtonClicked.addListener(openDue);
}
followNotifications();
// The permission given or removed (Settings & help, the browser's settings): the reminder planned again, or stopped.
chrome.permissions.onAdded.addListener(() => {
  followNotifications();
  followBadge();
  followServices();
});
chrome.permissions.onRemoved.addListener(() => {
  followBadge();
  followServices();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  // Another Talentia, or the demo: the counts were not its (the app counts again). Other settings of the same one, read
  // again from their link (1.96), leave them.
  const talentiaOf = (v) => `${v?.demo === true} ${v?.talentia?.url || ''}`;
  if (changes[ORG_KEY] && changes[ORG_KEY].oldValue !== undefined && talentiaOf(changes[ORG_KEY].oldValue) !== talentiaOf(changes[ORG_KEY].newValue) && !changes[BADGE_KEY]) chrome.storage.local.remove(BADGE_KEY).catch(() => {});
  // A new lock or generation too: what was being shown then stopped there (store.whileOurs).
  if (changes[BADGE_KEY] || changes[SETTINGS_KEY] || changes[ORG_KEY] || changes[store.KEYS.dataLock] || changes[store.GENERATION]) followBadge();
  if (changes[store.KEYS.dataLock]) followServices();
});

// ---------- a local copy (1.66, lib/install.js) ----------
// Loaded unpacked, in developer mode ('development'; a release ZIP unpacked too): the toolbar icon on amber with a "DEV"
// tag, and "PO Boost (local)" in its tooltip (showBadge). Installed from the store, or by another program, as it is.
// Asked once each time this worker starts. The extensions page (edge://extensions) shows the manifest's icons, which
// cannot change while PO Boost runs: there, a local copy looks like the store's (its "Unpacked" label tells them apart).
const installed = chrome.management.getSelf().then((info) => variantOf(info.installType), () => 'store');
async function showInstall() {
  if ((await installed) === 'local') await chrome.action.setIcon({ path: { ...LOCAL_ICONS } }).catch(() => {});
}

// ---------- the settings read again from their links (1.96, lib/org-refresh.js) ----------
// Every 6 hours, as the browser starts when that is due, at once when a page asks for it, and after an update of PO
// Boost: checked each time this worker starts (an update installed by chrome.runtime.reload() fires no onInstalled).
// Only sites the user allowed are read; what changes the sites PO Boost connects to waits for the user. Open pages
// follow (ui/org-links.js).
const orgRefresh = createOrgRefresh({
  area: chrome.storage.local, permissions: { contains: (asked) => chrome.permissions.contains(asked) }, managed: chrome.storage.managed, version: chrome.runtime.getManifest().version, insecure: INSECURE,
});
async function planRefresh() {
  const at = await orgRefresh.nextAt();
  if (at == null) await chrome.alarms.clear(REFRESH_ALARM);
  else await chrome.alarms.create(REFRESH_ALARM, { when: Math.max(at, Date.now() + 60e3) });
}
const refreshSettings = () => orgRefresh.run().then(planRefresh).catch(() => {});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === REFRESH_ALARM) refreshSettings();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes[ORG_KEY] || changes[LINKS_KEY])) {
    // Asked for at once: settings restored from a backup, or that give a new link (views/setup.js).
    if (changes[LINKS_KEY]?.newValue?.nextAt === 0) refreshSettings();
    else planRefresh().catch(() => {});
  }
  // Another key given by IT (lib/org-policy.js).
  if (area === 'managed') orgRefresh.run({ force: true }).then(planRefresh).catch(() => {});
});
refreshSettings();

reopenAfterReload().catch(() => {});
dropStaleUpdate().catch(() => {});

// ---------- connected services (1.75, docs/companion.md, lib/service-state.js) ----------
// Each service of the organization's settings that PO Boost works with through its tab (`channel` companion/1, `auth`
// session) and whose site the user allowed: PO Boost's page script registered for that origin only (top frame, isolated
// world, document_start), unregistered once the service or the permission is gone; PO Boost's popup on its tabs, the
// icon opening PO Boost everywhere else. The page's offers open PO Boost on its review; nothing is applied or sent
// before the user confirms there.
const EXT_URL = chrome.runtime.getURL('');
const session = chrome.storage.session;
// What the session keeps of a page, an offer or a request: not once another person is signed in, nor after what start
// fresh cleared (1.100). `from`: read as the work started.
const remember = (values, from) => store.whileOurs(() => session.set(values), from);

async function allowedServices() {
  const org = await organization().catch(() => null);
  const out = [];
  if (await lockedNow()) return { org, services: out };
  const off = offOf((await chrome.storage.local.get(OFF_KEY).catch(() => ({})))?.[OFF_KEY]);
  for (const s of connectedServices(org)) {
    if (!wantsPage(s) || off.includes(s.id)) continue;
    if (await chrome.permissions.contains({ origins: [originPattern(s.origin)] }).catch(() => false)) out.push(s);
  }
  return { org, services: out };
}

let reconciling = Promise.resolve();
function followServices() {
  reconciling = reconciling.then(reconcileServices).catch(() => {});
  return reconciling;
}
async function reconcileServices() {
  const { services } = await allowedServices();
  const wanted = new Map(services.map((s) => [pageScriptOf(s).id, pageScriptOf(s)]));
  const registered = await chrome.scripting.getRegisteredContentScripts();
  const ours = registered.filter((r) => r.id.startsWith('svc-'));
  const stale = ours.filter((r) => !wanted.has(r.id) || JSON.stringify(r.matches) !== JSON.stringify(wanted.get(r.id).matches)).map((r) => r.id);
  if (stale.length) await chrome.scripting.unregisterContentScripts({ ids: stale });
  const kept = new Set(ours.map((r) => r.id).filter((id) => !stale.includes(id)));
  const add = [...wanted.values()].filter((r) => !kept.has(r.id));
  if (add.length) await chrome.scripting.registerContentScripts(add);
  // Without a service, and none left to clear: the tabs stay untouched.
  if (!services.length && !ours.length) return;
  // The popup on the tabs of those services, none elsewhere.
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) await popupFor(tab, services);
}

async function popupFor(tab, services = null) {
  if (!tab || !(tab.id > 0)) return;
  let origin = '';
  try {
    origin = tab.url ? new URL(tab.url).origin : '';
  } catch { origin = ''; }
  const list = services || (await allowedServices()).services;
  // A tab event without a service: nothing to set (a removed one's tabs are cleared by reconcileServices).
  if (!services && !list.length) return;
  const on = !!origin && list.some((s) => s.origin === origin);
  await chrome.action.setPopup({ tabId: tab.id, popup: on ? 'popup.html' : '' }).catch(() => {});
}
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.url || change.status === 'loading') popupFor(tab);
});
chrome.tabs.onActivated.addListener(({ tabId }) => {
  chrome.tabs.get(tabId).then((tab) => popupFor(tab), () => {});
});
// Tabs speak at the same time: each read, change and write of the session's maps takes its turn, and only that.
let turns = Promise.resolve();
function inTurn(work) {
  const run = turns.then(work);
  turns = run.catch(() => {});
  return run;
}
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const from = await store.readMark();
  const busy = await inTurn(async () => {
    // The maps read and written back with no reset in between (1.100): what start fresh cleared never comes back.
    await store.whileOurs(async () => {
      const { [TABS_KEY]: tabs = {}, [READY_KEY]: ready = {} } = await session.get([TABS_KEY, READY_KEY]);
      if (!tabs[tabId] && !ready[tabId]) return;
      delete tabs[tabId];
      delete ready[tabId];
      await session.set({ [TABS_KEY]: tabs, [READY_KEY]: ready });
    }, from).catch(() => {});
    return lastOffer();
  });
  // PO Boost's tab closed during an offer's review: the offer is over (said canceled to its page).
  if (busy && busy.appTabId === tabId) await endOffer(busy.id, { status: 'cancelled', summary: '' }, from);
});

// The latest offer (whether still under way or not), and the one under way: one at a time, kept while PO Boost's tab
// works on it (1.82: its beats, 2 h at most; lib/service-state.js offerLive).
async function lastOffer() {
  const { [BUSY_KEY]: busy = null } = await session.get(BUSY_KEY).catch(() => ({}));
  return busy && typeof busy === 'object' ? busy : null;
}
async function busyNow() {
  const busy = await lastOffer();
  return offerLive(busy) ? busy : null;
}
// Its offering tab, while it still shows that service's site (1.75.1).
async function offerTab(busy) {
  const tab = busy.tabId > 0 && busy.nonce ? await chrome.tabs.get(busy.tabId).catch(() => null) : null;
  let origin = '';
  try {
    origin = tab?.url ? new URL(tab.url).origin : '';
  } catch { origin = ''; }
  return tab && origin && origin === busy.origin ? tab : null;
}
// Never once another person is signed in (1.100), checked last: `from`, read as what is said here was asked for.
const toOfferTab = (busy, msg, from) => store.whileOurs(() => ({ answer: chrome.tabs.sendMessage(busy.tabId, { ...msg, origin: busy.origin, nonce: busy.nonce, action: busy.action }, { frameId: 0, ...(busy.documentId ? { documentId: busy.documentId } : {}) }) }), from).then((sent) => sent.answer).catch(() => {});
// An offer's result, back to its page. Late too (1.82: its page takes it while open), unless another offer started since.
async function endOffer(requestId, { status, summary }, from) {
  const busy = await inTurn(async () => {
    const last = await lastOffer();
    if (!last || last.id !== requestId) return null;
    await session.remove(BUSY_KEY).catch(() => {});
    return last;
  });
  if (busy && (await offerTab(busy))) await toOfferTab(busy, { kind: 'svc-result', status, summary }, from);
}
// PO Boost's tab still works on the offer (1.82): kept; its page told so (`progress`) every 30 s at most.
async function offerProgress(msg, from) {
  const beat = await inTurn(async () => {
    const next = offerBeat(await lastOffer(), msg);
    if (next) await remember({ [BUSY_KEY]: next.busy }, from).catch(() => {});
    return next;
  });
  if (beat?.progress && (await offerTab(beat.busy))) await toOfferTab(beat.busy, { kind: 'svc-progress', ...beat.progress }, from);
}
// The offer still the latest one changed (or removed, with none given), if it is.
const changeOffer = (id, change, from) => inTurn(async () => {
  const last = await lastOffer();
  if (last?.id !== id) return;
  if (change) await remember({ [BUSY_KEY]: { ...last, ...change } }, from);
  else await session.remove(BUSY_KEY);
});

// A request for PO Boost's page (an offer, a popup's action): kept for its tab, which takes it (ui/service-actions.js) while
// its data is still the one of `mark`.
async function handOver(request, from) {
  const appTabId = await openApp();
  await store.requestTurn(() => remember({ [REQUEST_KEY]: { ...request, appTabId, at: Date.now(), mark: { data: from.data, lock: from.lock } } }, from));
  return appTabId;
}

// From PO Boost's page script on a service's tab: the page's hello (answered when the service may use the channel), and
// its offers.
async function fromPage(msg, sender) {
  const from = await store.readMark();
  const origin = new URL(sender.url).origin;
  const { services } = await allowedServices();
  const service = services.find((s) => s.origin === origin);
  if (!service) return null;
  const tabId = sender.tab.id;
  // PO Boost's page script started on the service's tab (1.77.1): PO Boost's own requests may go there (its document,
  // the latest first); a dialog waiting for the service tries again. Nothing a page can trigger changes with it.
  if (msg.kind === 'svc-ready') {
    await inTurn(async () => {
      const { [READY_KEY]: ready = {} } = await session.get(READY_KEY).catch(() => ({}));
      ready[tabId] = { service: service.id, origin, at: Date.now(), ...(typeof sender.documentId === 'string' ? { documentId: sender.documentId } : {}) };
      await remember({ [READY_KEY]: ready }, from);
    });
    tellReady(service, tabId);
    return { ok: true };
  }
  if (msg.kind === 'svc-hello') {
    if (typeof msg.nonce !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(msg.nonce)) return null;
    await inTurn(async () => {
      const { [TABS_KEY]: tabs = {} } = await session.get(TABS_KEY).catch(() => ({}));
      // The document that said hello (Chromium 106+, no permission needed): PO Boost's requests go to that one only. Its
      // context (1.76, checked: contextOf), the latest one of that tab and page, for the popup.
      tabs[tabId] = {
        // Its page's address (1.76.1: origin, path and query, no fragment): the context holds for that page only. The
        // page script's own address now (the sender's stays the document's first after an in-app navigation), on the
        // sender's origin only.
        nonce: msg.nonce, service: service.id, origin, at: Date.now(), context: contextOf(msg.context), url: helloUrl(msg.url, sender.url),
        ...(typeof sender.documentId === 'string' ? { documentId: sender.documentId } : {}),
      };
      await remember({ [TABS_KEY]: tabs }, from);
    });
    tellReady(service, tabId);
    // The channel answered only when the service may hand pages over.
    return allows(service, 'pageHandoff') ? { ok: true, version: chrome.runtime.getManifest().version } : null;
  }
  if (!allows(service, 'pageHandoff')) return null;
  // An offer: the nonce this tab's hello gave, an action the service may do (and its manifest offers, once confirmed),
  // five a minute at most, one at a time.
  const { [TABS_KEY]: tabs = {}, [MANIFESTS_KEY]: manifests = {} } = {
    ...(await session.get(TABS_KEY).catch(() => ({}))), ...(await chrome.storage.local.get(MANIFESTS_KEY).catch(() => ({}))),
  };
  const known = tabs[tabId];
  if (!known || known.service !== service.id || known.nonce !== msg.nonce) return null;
  const offer = offerOf(msg.payload);
  if (!offer) return { status: 'failed', summary: 'invalid' };
  if (!allows(service, FEATURE_OF[offer.action])) return { status: 'failed', summary: 'not allowed' };
  const confirmed = manifests[service.id]?.raw;
  if (confirmed && !confirmedKinds(confirmed).includes(offer.action)) return { status: 'failed', summary: 'not offered' };
  const id = `of_${messageId()}`;
  // Counted, checked and reserved in one turn: of two offers at once, one goes on.
  const refused = await inTurn(async () => {
    const { [RATES_KEY]: rates = {} } = await session.get(RATES_KEY).catch(() => ({}));
    const rate = rateCheck(rates[tabId]);
    rates[tabId] = rate.times;
    await remember({ [RATES_KEY]: rates }, from);
    if (!rate.ok) return 'rate';
    if (await busyNow()) return 'busy';
    await remember({ [BUSY_KEY]: { id, tabId, nonce: msg.nonce, action: offer.action, appTabId: null, service: service.id, origin: service.origin, documentId: known.documentId || null, at: Date.now() } }, from);
    return '';
  });
  if (refused) return { status: 'failed', summary: refused };
  // Its scope (1.76): what the page offered (a person, a PO, a line), with the person's name the page gave as context.
  const label = offer.scope?.personId && known.context?.kind === 'person' && known.context.personId === offer.scope.personId ? known.context.personName : null;
  // A person's POs (1.82, a scoped snapshot): only those that tab's hello gave for that very person (10 at most).
  const pos = offer.scope?.personId && known.context?.kind === 'person' && known.context.personId === offer.scope.personId ? known.context.pos || [] : null;
  try {
    const appTabId = await handOver({ id, action: offer.action, month: offer.month || null, scope: offer.scope || null, label, ...(pos ? { pos } : {}), service: service.id, tabId, offer: true }, from);
    await changeOffer(id, { appTabId }, from);
  } catch (e) {
    await changeOffer(id, null);
    throw e;
  }
  return { status: 'opened' };
}
// PO Boost's pages told a service's tab is ready (a waiting dialog tries again): the service's id only.
function tellReady(service, tabId) {
  chrome.runtime.sendMessage({ kind: READY_EVENT, service: service.id, tabId }).catch(() => {});
}
// The address a hello was said on: the page script's (checked: a string on the sender's own origin), else the sender's.
function helloUrl(said, senderUrl) {
  const own = typeof said === 'string' && said.length <= 2000 ? pageUrlOf(said) : '';
  const base = pageUrlOf(senderUrl);
  try {
    return own && new URL(own).origin === new URL(base).origin ? own : base;
  } catch {
    return base;
  }
}
// The kinds a confirmed manifest offers (its raw text, read again).
function confirmedKinds(raw) {
  try {
    const m = JSON.parse(raw);
    return Array.isArray(m?.actions) ? m.actions.map((a) => a?.kind).filter((k) => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

// From PO Boost's own pages (its tab, its popup): a request handed to PO Boost's tab, an offer's result, the services
// followed again. For the data of the page that asks (1.100): its mark, else the data's as it asks.
async function fromExtension(msg) {
  const now = store.readMark();
  const from = store.markGiven(msg.mark) || await now;
  if ((await lockedNow()) || !(await store.stillOurs(from))) {
    if (msg.kind === 'svc-open') await openApp();
    else if (msg.kind === 'svc-result') await endOffer(msg.requestId, {}, from);
    else if (msg.kind === 'svc-follow') await followServices();
    else return null;
    return { ok: true };
  }
  if (msg.kind === 'svc-request') {
    const request = requestOf({ ...msg.request, id: `rq_${messageId()}`, offer: false });
    if (!request) return null;
    const org = await organization().catch(() => null);
    if (!serviceById(org, request.service)) return null;
    await handOver(request, from);
    return { ok: true };
  }
  if (msg.kind === 'svc-progress') {
    await offerProgress({ requestId: msg.requestId, step: msg.step, done: msg.done, total: msg.total }, from);
    return { ok: true };
  }
  if (msg.kind === 'svc-result') {
    if (typeof msg.requestId !== 'string' || !['done', 'cancelled', 'failed'].includes(msg.status)) return null;
    await endOffer(msg.requestId, { status: msg.status, summary: typeof msg.summary === 'string' ? msg.summary.slice(0, 200) : '' }, from);
    return { ok: true };
  }
  if (msg.kind === 'svc-open') {
    // A route (1.77, the popup's "Receive in Talentia anyway…"): its address built here from its checked parts only.
    const hash = msg.route ? anywayHash(msg.route) : '';
    await openApp(hash, { go: !!hash, from });
    return { ok: true };
  }
  if (msg.kind === 'svc-follow') {
    await followServices();
    return { ok: true };
  }
  return null;
}

// ---------- sync between computers (1.85, lib/profile-sync-run.js) ----------
// Off until turned on in Settings & help, Data, or by the organization's settings (1.99). Then once a day, as the browser
// starts when the last sync is more than a day old, when another computer synced, and on "Sync now". Only through the
// browser's own sync (chrome.storage.sync); the account it may require is read with the optional `identity` permission.
const profileSync = createProfileSync({ insecure: INSECURE, builtIn: CONFIG.org });
const PROFILE_SYNC_OPS = {
  on: (sync) => sync.turnOn(), resume: (sync) => sync.turnOn({ resume: true }), off: (sync) => sync.turnOff(), now: (sync) => sync.run('now'), status: (sync) => sync.status(), remove: (sync) => sync.removeCopy(),
  'link-on': (sync) => sync.linkOn(), 'link-off': (sync) => sync.linkOff(), check: (sync) => sync.check(), dismiss: (sync) => sync.putAway(),
  reset: (sync) => sync.removeForReset(),
};
// For the person whose page asked (1.100): its mark, else the data's as it asks, to the last thing done and the answer.
async function profileSyncAsked(msg) {
  const op = PROFILE_SYNC_OPS[msg.op];
  if (!op) return null;
  const now = store.readMark();
  const from = store.markGiven(msg.mark) || await now;
  if ((await lockedNow()) || !(await store.stillOurs(from))) return null;
  const sync = profileSync.at(from);
  const result = await op(sync);
  const answer = msg.op === 'reset' ? { result } : { result, status: msg.op === 'now' ? await sync.status() : result };
  return (await store.stillOurs(from)) ? answer : null;
}
// Its mark read as the event comes, before anything else.
const forSync = (work) => {
  const sync = profileSync.at(store.readMark());
  return unlessLocked(() => work(sync)).catch(() => {});
};
chrome.runtime.onStartup.addListener(() => { forSync((sync) => sync.onStart()); });
chrome.alarms.onAlarm.addListener((alarm) => { forSync((sync) => sync.onAlarm(alarm.name)); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local') {
    forSync((sync) => sync.onLocalChanged(changes));
    // The owner is back: what other computers synced meanwhile.
    if (changes[store.KEYS.dataLock]?.oldValue?.locked === true) forSync((sync) => sync.run('soon'));
  } else if (area === 'sync') forSync((sync) => sync.onSyncChanged(changes));
  else if (area === 'managed' && changes.sync) forSync((sync) => sync.onSettingsChanged());
});
chrome.permissions.onAdded.addListener((added) => { if (added?.permissions?.includes('identity.email')) forSync((sync) => sync.check()); });
forSync((sync) => sync.onStart());

// Every message checked: PO Boost's own id, then either a page script on an allowed service's tab (top frame) or one of
// PO Boost's own pages; anything else is ignored. No other extension or site can send (externally_connectable: none).
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !msg || typeof msg !== 'object' || typeof msg.kind !== 'string') return false;
  const fromOwnPage = typeof sender.url === 'string' && sender.url.startsWith(EXT_URL);
  let work = null;
  if (fromOwnPage && ['svc-request', 'svc-result', 'svc-progress', 'svc-open', 'svc-follow'].includes(msg.kind)) work = fromExtension(msg);
  else if (fromOwnPage && msg.kind === 'profile-sync') work = profileSyncAsked(msg);
  else if (fromOwnPage && msg.kind === 'draft-left') work = saveLeft(store, msg.left, msg.generation);
  else if (!fromOwnPage && ['svc-ready', 'svc-hello', 'svc-offer'].includes(msg.kind) && sender.tab?.id > 0 && sender.frameId === 0 && typeof sender.url === 'string') work = fromPage(msg, sender);
  if (!work) return false;
  work.then((answer) => respond(answer ?? null), () => respond(null));
  return true;
});

// Each time this worker starts: the page scripts registered again if missing (a service's tabs opened before are reached
// by PO Boost's requests themselves, lib/service-client.js viaTab, 1.77.1).
followServices();
