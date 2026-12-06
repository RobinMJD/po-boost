// A PO Talentia said was locked (1.48, lib/receipt-locks.js), as lists, PO pages and receipts say it: a short mark in a
// list's cell (its explanation on hover), or a banner. Why (someone entering a receipt of it now, or a receipt page left
// open), that Talentia releases it by itself within 24 hours, and whom to contact when it cannot wait. On a PO's page
// (1.56), a way to ask Talentia again, and when it last said so.
import { h, icon } from './dom.js';
import { dataWait } from './components.js';
import { t, getLanguage } from '../lib/i18n.js';
import { dateFormat, localeOf } from '../lib/format.js';

// When Talentia first said so: its time today, else its day and time.
export function lockSince(lock) {
  const d = new Date(lock.since);
  const today = d.toDateString() === new Date().toDateString();
  return dateFormat(localeOf(getLanguage()), today ? { hour: '2-digit', minute: '2-digit' }
    : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d);
}

// In a list's cell: "Locked in Talentia", explained on hover. Null when the PO is not known to be locked.
export function lockMark(ctx, order) {
  const lock = order && ctx.lockOf?.(order);
  if (!lock) return null;
  return h('div', { class: 'lc-lock', 'data-testid': 'lc-locked', 'data-tip': `${t('lock.title', { since: lockSince(lock) })}. ${t('lock.text')}` },
    icon('lock', { size: 12 }), h('span', null, t('lock.short')));
}

// A banner: since when, why, and what to do. Null when the PO is not known to be locked. `onCheck`: a button asking
// Talentia again (ctx.checkLock), waiting while a check of the PO runs, whoever started it; and when Talentia last said so.
export function lockBanner(ctx, order, { testId = 'po-locked', onCheck = null } = {}) {
  const lock = order && ctx.lockOf?.(order);
  if (!lock) return null;
  const checking = !!onCheck && !!ctx.lockChecking?.(order);
  const checked = onCheck && lock.seen - lock.since >= 60000 ? t('lock.checked', { time: lockSince({ since: lock.seen }) }) : '';
  const button = onCheck ? h('button', {
    type: 'button', class: 'btn sm lock-check', 'data-testid': `${testId}-check`, disabled: checking, title: t('lock.checkTip'), onclick: onCheck,
  }, checking ? dataWait(t('lock.checking'), { testId: `${testId}-checking` }) : icon('refresh', { size: 14 }), t(checking ? 'lock.checkingShort' : 'lock.check')) : null;
  return h('div', { class: 'banner warn', 'data-testid': testId }, icon('lock'),
    h('div', { class: 'grow' }, h('b', null, t('lock.title', { since: lockSince(lock) })), h('div', null, t('lock.text')),
      checked ? h('div', { class: 'lock-checked', 'data-testid': `${testId}-checked` }, checked) : null),
    button);
}
