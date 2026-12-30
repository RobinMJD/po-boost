// Sync between computers (1.85), in Settings & help, Data: turned on or off (off until the user turns it on), the last
// sync and what it brought, "Sync now", and the synced copy deleted. The sync itself runs in the background
// (lib/profile-sync-run.js), asked here by message.
import { h, icon, clear } from './dom.js';
import { t, tn } from '../lib/i18n.js';
import { toast, busyClick, confirmDialog } from './components.js';
import * as store from '../lib/store.js';
import { SYNC_KEYS } from '../lib/profile-sync-data.js';
import { ATTRIBUTE_LIMITS } from '../lib/attribute-defs.js';
import { BLOCKING, accountWhy, askForAccount, afterAsked } from './sync-step.js';

// "2026-11-27 14:05", in this computer's time.
export function syncTimeText(ts) {
  const d = new Date(Number(ts) || 0);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const ERRORS = new Set(['unavailable', 'quota', 'full', 'damaged', 'newer', 'busy', 'account']);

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
  const box = h('input', { type: 'checkbox', 'data-testid': 'profile-sync-on', 'aria-describedby': 'profile-sync-help profile-sync-why', disabled: true });
  const why = h('span', { class: 'help', id: 'profile-sync-why', 'data-testid': 'profile-sync-why', hidden: true });
  const linkBox = h('input', { type: 'checkbox', 'data-testid': 'profile-sync-link', 'aria-describedby': 'profile-sync-link-help profile-sync-link-why', disabled: true });
  const linkWhy = h('span', { class: 'help', id: 'profile-sync-link-why', 'data-testid': 'profile-sync-link-why', hidden: true });
  const linkRow = checkRow(h('label', { class: 'pref-check' }, linkBox,
    h('span', null, h('b', null, t('psync.linkOn')), h('span', { class: 'help', id: 'profile-sync-link-help' }, t('psync.linkHelp')), linkWhy)));
  linkRow.hidden = true;
  const allowBtn = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'profile-sync-allow' }, icon('check', { size: 16 }), t('psync.allow'));
  const allowRow = h('div', { class: 'psync-allow', hidden: true }, h('p', { class: 'help st-note' }, icon('info', { size: 14 }), h('span', null, t('psync.allowText'))), h('div', { class: 'bk-actions' }, allowBtn));
  const status = h('p', { class: 'help', 'data-testid': 'profile-sync-status', 'aria-live': 'polite' }, '…');
  const linkHas = h('li', { hidden: true }, icon('check', { size: 14, cls: 'ok' }), h('span', null, t('psync.hasLink')));
  const notes = h('div', { 'data-testid': 'profile-sync-notes' });
  const nowBtn = h('button', { type: 'button', class: 'btn', 'data-testid': 'profile-sync-now', hidden: true }, icon('refresh', { size: 16 }), t('psync.now'));
  const removeBtn = h('button', { type: 'button', class: 'btn ghost danger', 'data-testid': 'profile-sync-remove', hidden: true }, icon('trash', { size: 16 }), t('psync.remove'));
  let current = null;

  // Where it syncs, and what there is to do: nothing to turn on when the organization or the account decides (1.99).
  const onHelp = h('span', { class: 'help', id: 'profile-sync-help' });
  const sayHelp = (approved, canChoose) => {
    onHelp.textContent = [approved ? t('psync.onHelp.work') : t('psync.onHelp.any'), canChoose && t('psync.onHelp.each'), t('psync.onHelp.merge')].filter(Boolean).join(' ');
  };
  sayHelp(false, true);

  const say = (el, ...texts) => {
    el.textContent = texts.filter(Boolean).join(' ');
    el.hidden = !el.textContent;
  };

  function show(s) {
    if (!s) return;
    current = s;
    const approved = s.accounts === 'approved';
    const blocked = BLOCKING.has(s.account);
    const reason = accountWhy(s.account);
    const link = s.link || {};
    box.checked = !!s.on;
    box.disabled = !!ctx.demo || (!!s.locked && !s.paused) || !!s.noList || (approved && blocked);
    say(why, s.paused && t('psync.paused'), s.noList && t('psync.why.noList'), s.locked && !s.paused && t('psync.locked'), approved && reason);
    sayHelp(approved, !s.locked && !s.noList && !(approved && blocked));
    linkRow.hidden = !link.offered;
    linkBox.checked = !!link.on;
    linkBox.disabled = !!ctx.demo || !!link.locked || blocked || !s.on;
    say(linkWhy, link.locked && t('psync.locked'), !approved && reason, !s.on && !link.locked && !(approved && reason) && t('psync.linkNeedsSync'));
    linkHas.hidden = !link.on;
    allowRow.hidden = !s.needsPermission;
    nowBtn.hidden = !s.on;
    // An account that may no longer sync keeps its copy, and so does sync turned off: the user can still delete it.
    removeBtn.hidden = !(s.on || s.copy);
    const last = s.on ? lastSyncText(s.lastSync) : { text: t('psync.off'), level: '' };
    status.textContent = last.text;
    status.className = `help${last.level === 'warn' ? ' bad' : ''}`;
    const items = [];
    if (s.on && s.available === false) items.push(['alert', t('psync.unavailable')]);
    if (s.on && s.link?.on && s.lastSync?.linkError) items.push(['alert', t('psync.linkFailed')]);
    if (s.on && s.lastSync?.ok && s.lastSync.leftOut?.length) {
      items.push(['alert', t('psync.leftOut', { list: s.lastSync.leftOut.map((c) => t(`psync.col.${c}`)).join(', ') })]);
    }
    if (s.on && s.lastSync?.kept?.includes('org')) items.push(['info', t('psync.orgKept')]);
    if (s.on && s.lastSync?.kept?.includes('attributes')) items.push(['info', t('psync.attributesFull', { max: ATTRIBUTE_LIMITS.own })]);
    if (s.on && s.device) items.push(['monitor', t('psync.device', { device: s.device })]);
    clear(notes).append(...items.map(([name, text]) => h('p', { class: 'help st-note' }, icon(name, { size: 14 }), h('span', null, text))));
  }
  const refresh = () => ask('status').then((r) => show(r?.status), () => show({ on: false, available: false }));

  // The box's op, or back to what it was. The account's permission asked first, while the click still allows it.
  function toggle(el, ops, needsAccount) {
    const run = busyClick(async () => {
      const on = el.checked;
      const resume = on && el === box && !!current?.paused;
      if (resume && !(await confirmDialog({ title: t('psync.resumeTitle'), text: t('psync.resumeText'), confirmLabel: t('psync.resume') }))) {
        el.checked = false;
        return;
      }
      const asked = on && needsAccount() ? askForAccount() : null;
      if (asked && !(await asked)) {
        el.checked = false;
        await ask('dismiss').catch(() => null);
        toast(t('psync.refused'), 'info', 6000);
        return;
      }
      const r = await ask(resume ? 'resume' : ops[on ? 0 : 1]).catch(() => null);
      if (!r) {
        el.checked = !on;
        toast(t('psync.err.unavailable'), 'bad');
        return;
      }
      show(r.status);
      const s = r.status;
      if (on && s.account && s.account !== 'approved') toast(accountWhy(s.account), 'info', 6000);
      else if (el === box) toast(t(on ? 'psync.turnedOn' : 'psync.turnedOff'));
      else if (!on) toast(t(s.linkCopy ? 'psync.linkOffKept' : 'psync.linkOffDone'), 'info', 6000);
    }, { quiet: true });
    el.addEventListener('change', async (e) => {
      await run(e);
      // busyClick enables it again: as the status says.
      show(current);
    });
  }
  toggle(box, ['on', 'off'], () => current?.accounts === 'approved');
  toggle(linkBox, ['link-on', 'link-off'], () => true);
  allowBtn.addEventListener('click', busyClick(() => {
    const asked = askForAccount();
    return asked.then(afterAsked).then((s) => { if (s) show(s); else refresh(); });
  }));
  nowBtn.addEventListener('click', busyClick(async () => {
    const r = await ask('now').catch(() => null);
    show(r?.status);
    const last = r?.status?.lastSync;
    if (r?.result?.busy) toast(t('psync.busy'), 'info');
    else if (last?.ok) toast(lastSyncText(last).text);
    else toast(lastSyncText(last).text, 'bad');
  }));
  removeBtn.addEventListener('click', busyClick(async () => {
    const text = t(current?.locked && current.on ? 'psync.removeTextLocked' : 'psync.removeText');
    const ok = await confirmDialog({ title: t('psync.removeTitle'), text, confirmLabel: t('psync.remove'), danger: true });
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
      h('span', null, h('b', null, t('psync.on')), onHelp, why))),
    linkRow,
    allowRow,
    status,
    h('ul', { class: 'bk-list' },
      h('li', null, icon('check', { size: 14, cls: 'ok' }), h('span', null, t('psync.has'))),
      linkHas,
      h('li', null, icon('shield', { size: 14 }), h('span', null, t('psync.hasNot'))),
      h('li', null, icon('clock', { size: 14 }), h('span', null, t('psync.when'))),
      h('li', null, icon('info', { size: 14 }), h('span', null, t('psync.browserSync')))),
    notes,
    h('div', { class: 'bk-actions' }, nowBtn, removeBtn));
  return { el, stop };
}
