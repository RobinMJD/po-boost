// "PO Boost 1.x is ready" (1.94): the browser installs a new version only once no PO Boost page is open (lib/update.js),
// so an open page offers to install it now: every open PO Boost tab first says whether something is being sent or saved,
// a dialog is open or text is not saved, then PO Boost reloads and this page opens again. Never during a write, never over
// another dialog; "Ask me again in 10 minutes" (also Escape and the close button) is for every tab.
import { h } from './dom.js';
import { openModal } from './components.js';
import { t } from '../lib/i18n.js';
import { isLocal } from './install-mark.js';
import { isWriting, whileOurs } from '../lib/store.js';
import { SYNC_LOCK } from '../lib/profile-sync-run.js';
import { RELOAD_REOPEN } from '../lib/install.js';
import { postsInFlight } from '../lib/service-client.js';
import { UPDATE_KEYS, SNOOZE_MS, CHECK_OPEN_MS, CHECK_EVERY_MS, dueVersion, staleKeys, checkDue, applyOutcome } from '../lib/update.js';

const CHANNEL = 'po-boost-update';
const REPLY_MS = 1500;
const WRITE_WAIT_MS = 3000;
const POLL_MS = 5000;
const TYPING_MS = 3000;
const OVERLAY_MS = 15000;

let hooks = { busy: () => false, unsaved: () => [], save: async () => {} };
let channel = null;
let cover = null;
let coverTimer = null;

const busy = () => !!hooks.busy() || postsInFlight() > 0;
const otherDialog = () => [...document.querySelectorAll('.modal-backdrop')].some((el) => !el.querySelector('[data-testid="update-ready"]'));
const unsaved = () => [...hooks.unsaved(), ...[...document.querySelectorAll('[data-unsaved]')].map((el) => ({ kind: el.dataset.unsaved }))];
const stateNow = () => ({ busy: busy(), dialog: otherDialog(), unsaved: unsaved() });
const heldLocks = async () => (await globalThis.navigator?.locks?.query?.())?.held || [];
const writing = async () => {
  const held = await heldLocks();
  return isWriting(held) || held.some((l) => l.name === SYNC_LOCK);
};

// This page set aside while PO Boost reloads: nothing typed or clicked meanwhile. Back on its own if no reload comes.
function setAside(on) {
  clearTimeout(coverTimer);
  cover?.remove();
  cover = null;
  document.body.inert = false;
  if (!on) return;
  cover = h('div', { class: 'update-cover', 'data-testid': 'update-cover', role: 'status' }, h('span', { class: 'spinner' }), t('upd.updating'));
  document.body.append(cover);
  document.body.inert = true;
  coverTimer = setTimeout(() => setAside(false), OVERLAY_MS);
}

async function savePending() {
  // A field saved as it is left (Settings) saves now.
  document.activeElement?.blur?.();
  await hooks.save().catch(() => {});
}

// Every PO Boost page answers the one offering the update, the setup, the demo and local copies included.
export function answerUpdateAsks(given = {}) {
  hooks = { ...hooks, ...given };
  if (channel || typeof BroadcastChannel !== 'function') return;
  channel = new BroadcastChannel(CHANNEL);
  channel.addEventListener('message', async (e) => {
    const m = e.data;
    if (m?.type === 'release') setAside(false);
    if (m?.type !== 'ask' && m?.type !== 'prepare') return;
    const state = stateNow();
    if (m.type === 'prepare' && !state.busy && !state.dialog) {
      await savePending();
      state.unsaved = unsaved();
      setAside(true);
    }
    channel.postMessage({ type: 'reply', id: m.id, ...state });
  });
}

// What every other PO Boost tab says: { replies, silent } (tabs that did not answer: suspended, or still opening).
async function askOthers(type) {
  if (!channel) return { replies: [], silent: 0 };
  const app = globalThis.chrome.runtime.getURL('app.html');
  const tabs = await globalThis.chrome.runtime.getContexts?.({ contextTypes: ['TAB'] }).catch(() => null) || [];
  const expected = Math.max(0, tabs.filter((c) => c.documentUrl?.startsWith(app)).length - 1);
  const id = globalThis.crypto.randomUUID();
  const replies = [];
  await new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      channel.removeEventListener('message', on);
      resolve();
    };
    const on = (e) => {
      if (e.data?.type !== 'reply' || e.data.id !== id) return;
      replies.push(e.data);
      if (replies.length >= expected) done();
    };
    const timer = setTimeout(done, expected ? REPLY_MS : 0);
    channel.addEventListener('message', on);
    channel.postMessage({ type, id });
  });
  return { replies, silent: Math.max(0, expected - replies.length) };
}
const release = () => channel?.postMessage({ type: 'release' });

// What is not saved, here and in the other tabs, one line each.
function lostLines(mine, replies) {
  const line = (u) => t(`upd.lost.${u.kind}`, { po: u.po || '' });
  return [...new Set([...mine.map(line), ...replies.flatMap((r) => r.unsaved || []).map((u) => t('upd.lost.otherTab', { what: line(u) }))])];
}

let popup = null;
let offering = false;
let lastTyped = 0;

async function offer(version) {
  const { replies } = await askOthers('ask');
  // Opened or started while the other tabs answered: later.
  if (document.querySelector('.modal-backdrop') || busy()) return;
  const shown = new Set(lostLines(unsaved(), replies));
  const lost = h('div', { 'data-testid': 'update-lost' });
  const drawLost = (lines) => {
    lost.replaceChildren(...(lines.length ? [
      h('p', { class: 'upd-warn' }, t('upd.lost.title')),
      h('ul', { class: 'upd-list' }, ...lines.map((x) => h('li', null, x))),
      h('p', { class: 'help' }, t('upd.lost.keep')),
    ] : []));
  };
  drawLost([...shown]);
  const status = h('p', { class: 'upd-status', role: 'status', 'data-testid': 'update-status' });
  const later = h('button', { type: 'button', class: 'btn', 'data-testid': 'update-later', autofocus: true, onclick: () => m.close() }, t('upd.later'));
  const now = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'update-now' }, t('upd.now'));
  let quiet = false;
  const m = openModal({
    title: t('upd.title', { version }), size: 'sm', testId: 'update-ready',
    content: h('div', null, h('p', { class: 'upd-text' }, t('upd.text')), lost, status),
    footer: [later, now],
    onClose: () => {
      popup = null;
      if (!quiet) globalThis.chrome.storage.local.set({ [UPDATE_KEYS.snoozeUntil]: Date.now() + SNOOZE_MS }).catch(() => {});
    },
  });
  popup = { version, hide: () => { quiet = true; m.close(); }, get updating() { return now.disabled; } };

  now.addEventListener('click', async () => {
    const refuse = (key) => {
      release();
      status.textContent = t(key);
      now.disabled = later.disabled = false;
      m.setDismissible(true);
    };
    now.disabled = later.disabled = true;
    m.setDismissible(false);
    status.textContent = '';
    try {
      if (busy() || await writing()) return refuse('upd.busy');
      if (otherDialog()) return refuse('upd.dialog');
      const others = await askOthers('prepare');
      if (others.silent) return refuse('upd.silent');
      if (others.replies.some((r) => r.busy)) return refuse('upd.busy');
      if (others.replies.some((r) => r.dialog)) return refuse('upd.dialogTab');
      const lines = lostLines(unsaved(), others.replies);
      if (lines.some((x) => !shown.has(x))) {
        for (const x of lines) shown.add(x);
        drawLost(lines);
        return refuse('upd.changed');
      }
      await savePending();
      for (const until = Date.now() + WRITE_WAIT_MS; await writing();) {
        if (Date.now() > until) return refuse('upd.busy');
        await new Promise((r) => setTimeout(r, 100));
      }
      if (busy()) return refuse('upd.busy');
      // The background opens this page again once PO Boost is back (as for a local copy reloaded, app.js). Its address may
      // name people: written only while the data is this page's (1.100).
      await whileOurs(() => globalThis.chrome.storage.local.set({
        [RELOAD_REOPEN]: { hash: location.hash || '', at: Date.now() },
        [UPDATE_KEYS.applying]: { to: version, at: Date.now() },
      }));
      setAside(true);
      globalThis.chrome.runtime.reload();
    } catch {
      refuse('upd.failedNow');
    }
    return undefined;
  });
}

// The version a reload did not install: said once.
async function reportLastApply(current) {
  const area = globalThis.chrome.storage.local;
  const { [UPDATE_KEYS.applying]: applying } = await area.get(UPDATE_KEYS.applying);
  if (!applying) return;
  await area.remove(UPDATE_KEYS.applying);
  if (applyOutcome(applying, current) !== 'failed') return;
  await area.set({ [UPDATE_KEYS.failed]: applying.to });
  const ok = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'update-failed-ok', onclick: () => m.close() }, t('g.ok'));
  const m = openModal({
    title: t('upd.failedTitle', { version: applying.to }), size: 'sm', testId: 'update-failed',
    content: h('p', { class: 'upd-text' }, t('upd.failedText')), footer: [ok],
  });
}

async function check(every) {
  const { runtime, storage } = globalThis.chrome;
  if (!runtime.requestUpdateCheck) return;
  const { [UPDATE_KEYS.checkedAt]: checkedAt } = await storage.local.get(UPDATE_KEYS.checkedAt);
  const now = Date.now();
  if (!checkDue(checkedAt, now, every)) return;
  await storage.local.set({ [UPDATE_KEYS.checkedAt]: now });
  // A newer version is then downloaded and told to the background (onUpdateAvailable). Throttled or refused: next time.
  await Promise.resolve(runtime.requestUpdateCheck()).catch(() => {});
}

const typing = () => Date.now() - lastTyped < TYPING_MS && !!document.activeElement?.matches?.('input, textarea, [contenteditable]');

async function tick(current) {
  if (offering || popup?.updating) return;
  offering = true;
  try {
    const area = globalThis.chrome.storage.local;
    const kept = await area.get(Object.values(UPDATE_KEYS));
    const stale = staleKeys(kept, current);
    if (stale.length) await area.remove(stale);
    const version = dueVersion(kept, current, Date.now());
    if (popup) {
      // Answered in another tab, or a newer one since.
      if (popup.version !== version) popup.hide();
      return;
    }
    if (!version || document.visibilityState !== 'visible' || document.querySelector('.modal-backdrop') || busy() || typing() || await writing()) return;
    await offer(version);
  } finally {
    offering = false;
  }
}

// Whether a dialog opened now would disturb this page (ui/org-notice.js, 1.95).
export async function pageInUse() {
  const s = stateNow();
  return s.busy || s.unsaved.length > 0 || !!document.querySelector('.modal-backdrop') || writing();
}

// The copy the store installed only: a local copy is reloaded from its files, the demo keeps to itself.
export async function watchForUpdate({ demo = false } = {}) {
  if (demo || isLocal() || !globalThis.chrome?.runtime?.id) return;
  const current = globalThis.chrome.runtime.getManifest().version;
  const run = () => tick(current).catch(() => {});
  document.addEventListener('input', () => { lastTyped = Date.now(); }, true);
  await reportLastApply(current).catch(() => {});
  check(CHECK_OPEN_MS).catch(() => {});
  setInterval(() => check(CHECK_EVERY_MS).catch(() => {}), 60 * 1000);
  setInterval(run, POLL_MS);
  globalThis.chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && (changes[UPDATE_KEYS.waiting] || changes[UPDATE_KEYS.snoozeUntil])) run();
  });
  document.addEventListener('visibilitychange', run);
  await run();
}
