// Sync between computers (1.85), in Settings & help, Data: turned on or off (off until the user turns it on), the last
// sync and what it brought, "Sync now", and the synced copy deleted. The sync itself runs in the background
// (lib/profile-sync-run.js), asked here by message.
import { h, icon, clear } from './dom.js';
import { t, tn } from '../lib/i18n.js';
import { toast, busyClick, confirmDialog } from './components.js';
import * as store from '../lib/store.js';
import { SYNC_KEYS } from '../lib/profile-sync-data.js';
import { ATTRIBUTE_LIMITS } from '../lib/attribute-defs.js';

// "2026-11-27 14:05", in this computer's time.
export function syncTimeText(ts) {
  const d = new Date(Number(ts) || 0);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const ERRORS = new Set(['unavailable', 'quota', 'full', 'damaged', 'newer', 'busy']);

// What the last sync did, as a sentence (and a level: 'ok', 'warn').
export function lastSyncText(last) {
  if (!last || !Number(last.at)) return { text: t('psync.never'), level: '' };
  const when = syncTimeText(last.at);
  if (!last.ok) return { text: t('psync.failed', { when, why: t(`psync.err.${ERRORS.has(last.error) ? last.error : 'unavailable'}`) }), level: 'warn' };
  const n = Object.values(last.got || {}).reduce((a, b) => a + (Number(b) || 0), 0);
  return { text: n ? tn('psync.lastGot', n, { when }) : t('psync.lastNothing', { when }), level: 'ok' };
}

// `helpers`: the Settings view's card() and checkRow() (views/settings.js).
export function profileSyncCard(ctx, { card, checkRow }) {
  const ask = (op) => globalThis.chrome.runtime.sendMessage({ kind: 'profile-sync', op });
  const box = h('input', { type: 'checkbox', 'data-testid': 'profile-sync-on', 'aria-describedby': 'profile-sync-help', disabled: true });
  const status = h('p', { class: 'help', 'data-testid': 'profile-sync-status', 'aria-live': 'polite' }, '…');
  const notes = h('div', { 'data-testid': 'profile-sync-notes' });
  const nowBtn = h('button', { type: 'button', class: 'btn', 'data-testid': 'profile-sync-now', hidden: true }, icon('refresh', { size: 16 }), t('psync.now'));
  const removeBtn = h('button', { type: 'button', class: 'btn ghost danger', 'data-testid': 'profile-sync-remove', hidden: true }, icon('trash', { size: 16 }), t('psync.remove'));

  function show(s) {
    if (!s) return;
    box.checked = !!s.on;
    box.disabled = !!ctx.demo;
    nowBtn.hidden = !s.on;
    removeBtn.hidden = !s.on;
    const last = s.on ? lastSyncText(s.lastSync) : { text: t('psync.off'), level: '' };
    status.textContent = last.text;
    status.className = `help${last.level === 'warn' ? ' bad' : ''}`;
    const items = [];
    if (s.on && s.available === false) items.push(['alert', t('psync.unavailable')]);
    if (s.on && s.lastSync?.ok && s.lastSync.leftOut?.length) {
      items.push(['alert', t('psync.leftOut', { list: s.lastSync.leftOut.map((c) => t(`psync.col.${c}`)).join(', ') })]);
    }
    if (s.on && s.lastSync?.kept?.includes('org')) items.push(['info', t('psync.orgKept')]);
    if (s.on && s.lastSync?.kept?.includes('attributes')) items.push(['info', t('psync.attributesFull', { max: ATTRIBUTE_LIMITS.own })]);
    if (s.on && s.device) items.push(['monitor', t('psync.device', { device: s.device })]);
    clear(notes).append(...items.map(([name, text]) => h('p', { class: 'help st-note' }, icon(name, { size: 14 }), h('span', null, text))));
  }
  const refresh = () => ask('status').then((r) => show(r?.status), () => show({ on: false, available: false }));

  box.addEventListener('change', busyClick(async () => {
    const on = box.checked;
    const r = await ask(on ? 'on' : 'off').catch(() => null);
    if (!r) {
      box.checked = !on;
      toast(t('psync.err.unavailable'), 'bad');
      return;
    }
    show(r.status);
    toast(t(on ? 'psync.turnedOn' : 'psync.turnedOff'));
  }, { quiet: true }));
  nowBtn.addEventListener('click', busyClick(async () => {
    const r = await ask('now').catch(() => null);
    show(r?.status);
    const last = r?.status?.lastSync;
    if (r?.result?.busy) toast(t('psync.busy'), 'info');
    else if (last?.ok) toast(lastSyncText(last).text);
    else toast(lastSyncText(last).text, 'bad');
  }));
  removeBtn.addEventListener('click', busyClick(async () => {
    const ok = await confirmDialog({ title: t('psync.removeTitle'), text: t('psync.removeText'), confirmLabel: t('psync.remove'), danger: true });
    if (!ok) return;
    const r = await ask('remove').catch(() => null);
    show(r?.status);
    toast(r ? t('psync.removed') : t('psync.err.unavailable'), r ? 'ok' : 'bad');
  }));
  // Another tab, or the background's daily sync: shown as it is now.
  const stop = store.onChange((changes) => { if (changes[SYNC_KEYS.state]) refresh(); });
  if (!ctx.demo) refresh(); else show({ on: false });

  const el = card('profile-sync-card', 'cloud', t('psync.title'), t('psync.text'),
    ctx.demo ? h('div', { class: 'banner info', 'data-testid': 'profile-sync-demo' }, icon('info'), h('div', { class: 'grow' }, t('psync.demo'))) : null,
    checkRow(h('label', { class: 'pref-check' }, box,
      h('span', null, h('b', null, t('psync.on')), h('span', { class: 'help', id: 'profile-sync-help' }, t('psync.onHelp'))))),
    status,
    h('ul', { class: 'bk-list' },
      h('li', null, icon('check', { size: 14, cls: 'ok' }), h('span', null, t('psync.has'))),
      h('li', null, icon('shield', { size: 14 }), h('span', null, t('psync.hasNot'))),
      h('li', null, icon('clock', { size: 14 }), h('span', null, t('psync.when')))),
    notes,
    h('div', { class: 'bk-actions' }, nowBtn, removeBtn));
  return { el, stop };
}
