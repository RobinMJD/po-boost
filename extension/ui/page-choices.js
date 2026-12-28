// What this browser's page keeps apart from PO Boost's store, for a backup (1.96, lib/backup-settings.js): the amounts hidden,
// the menu folded, and what each page remembers. Read from the app shown (`ctx`), or from the page's storage while PO Boost
// is being set up, with no app yet.
import { MASK_KEY } from './money-mask.js';
import { allPrefs, remember } from '../lib/prefs-memory.js';

export const SIDEBAR_KEY = 'poBoost.sidebar';

function stored(key) {
  try {
    return globalThis.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function keep(key, value) {
  try {
    globalThis.localStorage.setItem(key, value);
  } catch { /* no page storage */ }
}

export const pageNow = (ctx) => ({
  hideAmounts: ctx?.moneyMask ? ctx.moneyMask.on : stored(MASK_KEY) === '1',
  menu: stored(SIDEBAR_KEY),
  choices: allPrefs(),
});

// `page`: what an import adds (planChoices().page).
export function keepPage(ctx, { hideAmounts = false, menu = null, choices = {} }) {
  for (const [key, value] of Object.entries(choices)) remember(key, value);
  if (hideAmounts) {
    if (ctx?.moneyMask) ctx.moneyMask.set(true);
    else keep(MASK_KEY, '1');
  }
  if (menu) {
    if (ctx?.setMenu) ctx.setMenu(menu === 'collapsed');
    else keep(SIDEBAR_KEY, menu);
  }
}
