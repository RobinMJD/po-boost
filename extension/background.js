import { CONFIG } from './config.js';
import { headerRules, HEADER_RULE_ID, VDOC_RULE_ID } from './lib/net-rules.js';
import { ORG_KEY, storedOrgSettings, vdocOrdersUrl } from './lib/org-config.js';
import {
  BADGE_KEY, REMINDED_KEY, SETTINGS_KEY, REMINDER_ALARM, BADGE_ALARM, NOTIFICATION_ID, NOTIFY_PERMISSION, DUE_HREF, badgeView, reminderPlan,
} from './lib/badge.js';
import { variantOf, titleFor, LOCAL_ICONS, RELOAD_REOPEN, RELOAD_REOPEN_MS } from './lib/install.js';

const APP_URL = chrome.runtime.getURL('app.html');
const INSECURE = CONFIG.environment === 'development' || CONFIG.insecure === true;

// The organization settings saved by the setup (lib/org-config.js), else a development build's; null before the setup.
async function organization() {
  const saved = (await chrome.storage.local.get(ORG_KEY))[ORG_KEY] ?? null;
  return storedOrgSettings(saved, { insecure: INSECURE }) || (CONFIG.org ? storedOrgSettings({ ...CONFIG.org, source: { kind: 'build' } }, { insecure: INSECURE }) : null);
}

// PO Boost's own requests to Talentia and VDoc, as the application's pages send them (lib/net-rules.js), for the
// organization's addresses; none before the setup or in the demo (nothing is sent anywhere).
async function installHeaderRules() {
  const org = await organization().catch(() => null);
  const addRules = org && !org.demo
    ? headerRules({ baseUrl: org.talentia.url, vdocBaseUrl: org.vdoc?.url || '', vdocOrdersUrl: vdocOrdersUrl(org.vdoc) }, chrome.runtime.id)
    : [];
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [HEADER_RULE_ID, VDOC_RULE_ID], addRules });
}

// PO Boost's tab brought forward, else opened (on `hash`, a page of it: the reminder opens the receipts due, 1.66).
async function openApp(hash = '') {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
  const existing = contexts.find((c) => c.documentUrl && c.documentUrl.startsWith(APP_URL));
  if (existing && existing.tabId > 0) {
    await chrome.tabs.update(existing.tabId, { active: true });
    if (existing.windowId > 0) await chrome.windows.update(existing.windowId, { focused: true });
    return;
  }
  await chrome.tabs.create({ url: `${APP_URL}${hash}` });
}

chrome.action.onClicked.addListener(() => { openApp(); });

chrome.runtime.onInstalled.addListener(async (details) => {
  await installHeaderRules();
  showInstall();
  followBadge();
  if (details.reason === 'install') openApp();
});

// A local copy reloaded from its files (1.73, app.js reloadFromFiles): its page opened again, once, if asked just before.
// chrome.runtime.reload() fires no onInstalled: checked each time this worker starts (the ask is kept a minute at most).
async function reopenAfterReload() {
  const { [RELOAD_REOPEN]: asked } = await chrome.storage.local.get(RELOAD_REOPEN).catch(() => ({}));
  if (!asked) return;
  await chrome.storage.local.remove(RELOAD_REOPEN).catch(() => {});
  const hash = typeof asked.hash === 'string' && /^#[\w\-/?=&.%:]{0,300}$/.test(asked.hash) ? asked.hash : '';
  if (Number.isFinite(asked.at) && Date.now() - asked.at >= 0 && Date.now() - asked.at < RELOAD_REOPEN_MS) await openApp(hash);
}

chrome.runtime.onStartup.addListener(() => {
  installHeaderRules();
  showInstall();
  followBadge();
});

// New settings (the setup, Settings & help): the rules follow at once.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[ORG_KEY]) installHeaderRules();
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
  const org = await organization().catch(() => null);
  const own = !!org && !org.demo;
  const stored = await chrome.storage.local.get([BADGE_KEY, SETTINGS_KEY, REMINDED_KEY]);
  const state = own ? stored[BADGE_KEY] : null;
  const settings = stored[SETTINGS_KEY];
  const now = Date.now();
  const view = badgeView(state, settings, now);
  await chrome.action.setBadgeText({ text: view.text });
  if (view.text) {
    await chrome.action.setBadgeBackgroundColor({ color: view.color });
    await chrome.action.setBadgeTextColor({ color: '#ffffff' });
  }
  await chrome.action.setTitle({ title: titleFor(view.title || chrome.i18n.getMessage('actionTitle'), await installed) });
  if (view.until) await chrome.alarms.create(BADGE_ALARM, { when: view.until });
  else await chrome.alarms.clear(BADGE_ALARM);
  // Never without the browser's permission to notify (optional, asked as the reminder is turned on; it may be removed in
  // the browser's settings since): the reminder is then off, nothing planned.
  const allowed = await chrome.permissions.contains({ permissions: [...NOTIFY_PERMISSION.permissions] }).catch(() => false);
  const plan = reminderPlan(now, settings, state, { checkedOn: stored[REMINDED_KEY] || '', demo: !own, allowed });
  if (plan.checked) await chrome.storage.local.set({ [REMINDED_KEY]: plan.checked });
  if (plan.next) await chrome.alarms.create(REMINDER_ALARM, { when: plan.next });
  else await chrome.alarms.clear(REMINDER_ALARM);
  if (plan.notify && allowed && chrome.notifications) {
    await chrome.notifications.create(NOTIFICATION_ID, {
      type: 'basic', iconUrl: (await installed) === 'local' ? LOCAL_ICONS[128] : 'icons/icon128.png', title: plan.title, message: plan.message,
      buttons: [{ title: plan.button }], priority: 1,
    });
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
  openApp(DUE_HREF);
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
});
chrome.permissions.onRemoved.addListener(() => { followBadge(); });

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  // Other organization settings, or the demo: the counts were of another Talentia (the app counts again).
  if (changes[ORG_KEY] && changes[ORG_KEY].oldValue !== undefined && !changes[BADGE_KEY]) chrome.storage.local.remove(BADGE_KEY).catch(() => {});
  if (changes[BADGE_KEY] || changes[SETTINGS_KEY] || changes[ORG_KEY]) followBadge();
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

reopenAfterReload().catch(() => {});
