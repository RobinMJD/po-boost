// Sync between computers (1.85): what a page keeps in its own storage (localStorage, which the background cannot read)
// brought to the synced data and back. Amounts hidden, and the company chosen on Purchase orders and Finance: copied to
// the browser's data (SYNC_KEYS.page) as they change here; what a sync brought, put back in the page's storage. A mark
// (the last values exchanged) tells which side changed. Never in the demo (its choices stay in its page).
import { recall, remember, reloadPrefs } from './prefs-memory.js';
import { MASK_KEY } from '../ui/money-mask.js';
import { SYNC_KEYS, PAGE_PREFS } from './profile-sync-data.js';
import { stable } from './profile-sync.js';
import { companyPicks } from './companies.js';

export const SEEN_KEY = 'poBoost.profileSyncSeen';
const CHECK_MS = 15000;
const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

// A company choice as compared and kept (1.84): the codes picked, sorted, or null for all (a single code of an earlier
// version, a list of one).
const choiceOf = (v) => { const codes = companyPicks(v); return codes.length ? codes : null; };

export function pageSnapshot(storage = globalThis.localStorage) {
  let hideMoney = false;
  try { hideMoney = storage?.getItem(MASK_KEY) === '1'; } catch { /* not kept */ }
  return { hideMoney, prefs: Object.fromEntries(PAGE_PREFS.map((k) => [k, choiceOf(recall(k))])) };
}
const normal = (p) => ({ hideMoney: p?.hideMoney === true, prefs: Object.fromEntries(PAGE_PREFS.map((k) => [k, choiceOf(isMap(p?.prefs) ? p.prefs[k] : null)])) });

// `get`/`update`/`whileOurs`: the store's (lib/store.js); `mask`: ctx.moneyMask. The page's storage is written only while
// the data read is still this page's (1.100): what start fresh cleared never comes back. Resolves to 'sent', 'applied' or ''.
export async function exchangePage({ get, update, whileOurs = (fn) => fn(), mask, storage = globalThis.localStorage }) {
  const state = await get(SYNC_KEYS.state, null);
  if (!isMap(state) || state.on !== true) return '';
  const here = pageSnapshot(storage);
  let seen = null;
  try { seen = storage?.getItem(SEEN_KEY) ?? null; } catch { /* none */ }
  const mark = (v) => { try { storage?.setItem(SEEN_KEY, stable(v)); } catch { /* checked again */ } };
  const stored = await get(SYNC_KEYS.page, null);
  const there = isMap(stored) ? normal(stored) : null;
  if (stable(here) !== seen || !there) {
    // Changed here since (or never copied): copied to the browser's data.
    if (!there || stable(there) !== stable(here)) await update(SYNC_KEYS.page, (cur) => ({ ...(isMap(cur) ? cur : {}), ...here }), null);
    await whileOurs(() => mark(here));
    return 'sent';
  }
  if (stable(there) === seen) return '';
  // A sync brought other values: put back in this page's storage.
  return whileOurs(() => {
    for (const k of PAGE_PREFS) remember(k, there.prefs[k]);
    reloadPrefs();
    mask?.set(there.hideMoney);
    try {
      if (there.hideMoney) storage?.setItem(MASK_KEY, '1'); else storage?.removeItem(MASK_KEY);
    } catch { /* this page only */ }
    mark(there);
    return 'applied';
  });
}

// Followed while the page is open: at start, every 15 s, as it shows again, as the browser's data changes. Another tab
// that put values back: this one's amounts hidden or shown as well. `onApplied`: the page shows its choices again.
export function followPage({ store, mask, onApplied = () => {}, storage = globalThis.localStorage }) {
  let busy = null;
  const run = () => {
    busy ||= exchangePage({ get: store.get, update: store.update, whileOurs: store.whileOurs, mask, storage })
      .then((r) => { if (r === 'applied') onApplied(); return r; })
      .catch(() => '')
      .finally(() => { busy = null; });
    return busy;
  };
  run();
  const timer = setInterval(() => { if (globalThis.document?.visibilityState !== 'hidden') run(); }, CHECK_MS);
  globalThis.document?.addEventListener('visibilitychange', () => { if (globalThis.document.visibilityState === 'visible') run(); });
  store.onChange((changes) => { if (changes[SYNC_KEYS.page] || changes[SYNC_KEYS.state]) run(); });
  globalThis.addEventListener?.('storage', (e) => {
    if (e.key !== SEEN_KEY) return;
    try { mask?.set(storage?.getItem(MASK_KEY) === '1'); } catch { /* as it is */ }
    reloadPrefs();
  });
  return { run, stop: () => clearInterval(timer) };
}
