// The one click sync between computers may need (1.99): the browser's permission to read the profile's account
// (lib/sync-account.js). Asked at the end of the setup or, for who is set up, by a banner; refused, sync stays off,
// nothing else changes, and Settings keeps the button.
import { h, icon } from './dom.js';
import { t } from '../lib/i18n.js';
import { toast, busyClick } from './components.js';
import * as store from '../lib/store.js';
import { SYNC_KEYS } from '../lib/profile-sync-data.js';
import { ORG_KEY } from '../lib/org-config.js';
import { ACCOUNT_PERMISSIONS } from '../lib/sync-account.js';

// Asked for the data this page opened with, not for what this browser keeps by the time it is done (1.100). `mark`: null
// where the page read none of it (the setup, the demo).
export const sendSync = (op) => globalThis.chrome.runtime.sendMessage({ kind: 'profile-sync', op, mark: store.areaInUse() === 'memory' ? null : store.adoptedMark() });
export const syncAsk = (op) => Promise.resolve().then(() => sendSync(op)).catch(() => null);

// Accounts that can't be used: no click helps.
export const BLOCKING = new Set(['other', 'personal', 'none', 'noAccount', 'browser']);

export const accountWhy = (state) => (state && state !== 'approved' ? t(`psync.why.${state}`) : '');

// Call it in the click's own task, before any await. `origins`: sites asked at the same time.
export function askForAccount(origins = []) {
  try {
    return Promise.resolve(globalThis.chrome.permissions.request({ permissions: [...ACCOUNT_PERMISSIONS], ...(origins.length ? { origins } : {}) }))
      .then((v) => v === true, () => false);
  } catch {
    return Promise.resolve(false);
  }
}

// The answer to the permission: sync brought up to date, and what came of it said. Resolves to the new status, or null.
export async function afterAsked(granted) {
  if (!granted) {
    await syncAsk('dismiss');
    toast(t('psync.refused'), 'info', 6000);
    return null;
  }
  const status = (await syncAsk('check'))?.status;
  if (!status) toast(t('psync.err.unavailable'), 'bad');
  else if (status.account && status.account !== 'approved') toast(accountWhy(status.account), 'info', 6000);
  else if (status.on) toast(t('psync.turnedOn'));
  return status || null;
}

export const stepNeeded = async () => {
  const s = (await syncAsk('status'))?.status;
  return !!(s?.needsPermission && !s.asked);
};

// The two buttons of the step. `done`: once either was pressed.
export function stepButtons(done) {
  const later = h('button', {
    type: 'button', class: 'btn', 'data-testid': 'sync-step-later',
    onclick: busyClick(async () => { await syncAsk('dismiss'); done(); }),
  }, t('psync.later'));
  const allow = h('button', {
    type: 'button', class: 'btn primary', 'data-testid': 'sync-step-allow',
    onclick: busyClick(() => {
      const asked = askForAccount();
      return asked.then(afterAsked).finally(done);
    }),
  }, icon('check', { size: 16 }), t('psync.allow'));
  return [later, allow];
}

export function watchSyncStep() {
  if (!globalThis.chrome?.permissions?.request || !globalThis.chrome?.runtime?.sendMessage) return;
  let box = null;
  const hide = () => { box?.remove(); box = null; };
  async function look() {
    // The setup asks it itself.
    if (document.querySelector('[data-testid="setup"]')) return hide();
    if (!(await stepNeeded())) return hide();
    if (box) return undefined;
    box = h('aside', { class: 'banner info sync-step', 'data-testid': 'sync-step', 'aria-label': t('psync.title') },
      icon('cloud', { size: 16 }),
      h('div', { class: 'grow' }, h('b', null, t('psync.title')), h('span', { class: 'help' }, t('psync.allowText'))),
      h('div', { class: 'head-actions' }, ...stepButtons(hide)));
    document.getElementById('sync-help').append(box);
    return undefined;
  }
  store.onChange((changes) => {
    if (changes[store.KEYS.settings]) hide();
    if (changes[SYNC_KEYS.state] || changes[ORG_KEY] || changes[store.KEYS.settings]) look();
  });
  globalThis.chrome.permissions.onAdded?.addListener(() => look());
  look();
}
