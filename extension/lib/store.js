// chrome.storage.local wrapper. All PO Boost data stays in the browser profile.
import { LEDGER_KEY } from './receipt-ledger.js';
import { MARKS_KEY } from './talentia/session-mark.js';
import { compactLedger } from './ledger.js';
import { compactReceiptMonths } from './receipt-months.js';
import { compactVdocBudgets } from './budgets.js';
import { compactPoUnits } from './po-units.js';
import { compactPoRates } from './po-rates.js';
import { compactPoNotes } from './po-notes.js';
import { todayIso } from './format.js';

// The demo (1.64) keeps what it writes apart from the user's own data, in this page only (useDemoArea, org.js): its
// made-up purchase orders start again with the page. Otherwise this browser's local storage.
let areaName = 'local';
let memory = null;
export const areaInUse = () => areaName;
const area = () => (areaName === 'memory' ? memory : globalThis.chrome?.storage?.local);

// What the demo keeps for the browser session (chrome.storage.session): `demo.` and the key.
const DEMO_KEPT = 'demo.';

// A storage area in this page, as chrome.storage's (get, set, clear), telling onChange of each change. `seed`: what it
// starts with. `kept`: keys also kept for the browser session (the demo's language and view), read back on the next start.
export async function useDemoArea({ seed = {}, kept = [] } = {}) {
  const session = globalThis.chrome?.storage?.session;
  const saved = session ? await session.get(kept.map((k) => `${DEMO_KEPT}${k}`)).catch(() => ({})) : {};
  const data = new Map(Object.entries(structuredClone(seed)));
  for (const k of kept) if (saved[`${DEMO_KEPT}${k}`] !== undefined) data.set(k, saved[`${DEMO_KEPT}${k}`]);
  const listeners = new Set();
  const pick = (keys) => {
    if (keys == null) return Object.fromEntries([...data].map(([k, v]) => [k, structuredClone(v)]));
    const list = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
    const out = {};
    for (const k of list) {
      if (data.has(k)) out[k] = structuredClone(data.get(k));
      else if (keys && typeof keys === 'object' && !Array.isArray(keys) && keys[k] !== undefined) out[k] = keys[k];
    }
    return out;
  };
  const tell = (changes) => { if (Object.keys(changes).length) for (const fn of listeners) fn(changes); };
  memory = {
    async get(keys) { return pick(keys); },
    async set(items) {
      const changes = {};
      for (const [k, v] of Object.entries(items)) {
        changes[k] = { oldValue: data.get(k), newValue: structuredClone(v) };
        data.set(k, structuredClone(v));
        if (kept.includes(k)) session?.set({ [`${DEMO_KEPT}${k}`]: v }).catch(() => {});
      }
      tell(changes);
    },
    async clear() {
      const changes = Object.fromEntries([...data].map(([k, v]) => [k, { oldValue: v }]));
      data.clear();
      tell(changes);
    },
    listeners,
  };
  areaName = 'memory';
}

// The pages PO Boost can open on (settings.startPage); Home unless the user chose another.
export const START_PAGES = Object.freeze(['home', 'orders', 'new', 'overview', 'analysis', 'budgets', 'reports']);
export const DEFAULT_START_PAGE = 'home';
// A start page of an earlier version, as it is now: Receipts became Purchase orders' Active stage (1.24); Templates
// moved into New purchase order's start (1.26).
const MOVED_START = Object.freeze({ receipts: 'orders', templates: 'new' });
export const startPageId = (v) => MOVED_START[v] || v;
export const startPageOf = (settings) => (START_PAGES.includes(startPageId(settings?.startPage)) ? startPageId(settings.startPage) : DEFAULT_START_PAGE);

export const KEYS = Object.freeze({
  settings: 'settings',
  drafts: 'drafts',
  activeDraft: 'activeDraftId',
  templates: 'templates',
  history: 'history',
  journals: 'journals',
  recent: 'recentValues',
  lineLists: 'lineLists',
  // PO number → its VDoc document ({ docId, state, at }), so POs VDoc no longer lists can still be followed.
  vdocDocs: 'vdocDocs',
  // "company|PO number" → the period the user set for that PO ({ start, end, at, desc }), to compare receipts with time.
  periods: 'poPeriods',
  // Favorites and tags of POs (lib/marks.js).
  marks: 'poMarks',
  // "company:PO id" → files sent whose outcome Talentia has not confirmed yet (name, size, ids seen before, times; never
  // their content), to check them before anything is sent again (ui/attachments.js).
  attachmentChecks: 'attachmentChecks',
  // Receipts entered with PO Boost and their cancellations (PO, amount, date, what Talentia's list said before and after,
  // and each line's quantity or amount, offered again by "Same as last time"; nothing else of the lines), to say before
  // another receipt of a PO that Talentia did not confirm the last one (lib/receipts.js, lib/talentia/receipt.js).
  receipts: 'receipts',
  // What Talentia's lists said of each PO, kept once the PO leaves them, for the Finance pages (lib/ledger.js). Never in
  // backups.
  ledger: 'poLedger',
  // Each approved PO's receipts month by month as PO Boost sees them, and the months marked not required
  // (lib/receipt-months.js). In backups, with favorites and tags.
  receiptMonths: 'receiptMonths',
  // "company|PO number" → when Talentia said the PO was locked (lib/receipt-locks.js): a day at most.
  receiptLocks: 'receiptLocks',
  // "company|PO number" → each line's quantity, unit, unit price and amount, for its page's units (lib/po-units.js).
  poUnits: 'poUnits',
  // "company|PO number" → the day rate the user entered for a PO without days in Talentia (lib/po-rates.js). Never in
  // backups.
  poRates: 'poRates',
  // "company|PO number" → the user's note on a PO (lib/po-notes.js). Never in backups.
  poNotes: 'poNotes',
  // Renewals the user hid or postponed (1.63, lib/renew.js renewHiddenMapOf).
  renewHidden: 'renewHidden',
  // The budgets VDoc showed on POs' pages, as last seen (lib/budgets.js). Never in backups.
  vdocBudgets: 'vdocBudgets',
  // The user's budget lines (lib/budgets.js). In backups.
  budgets: 'budgetLines',
});

export async function get(key, fallback) {
  const res = await area().get(key);
  return res[key] === undefined ? fallback : res[key];
}

// Cross-tab mutual exclusion (Web Locks); runs `fn` directly where the API does not exist (Node tests).
function withLock(name, fn, options) {
  const locks = globalThis.navigator?.locks;
  if (!locks) return fn();
  return options ? locks.request(name, options, fn) : locks.request(name, fn);
}

// A reset gives the data a new generation. Each tab adopts the generation it read its data from (adoptGeneration(), at
// start); every write checks that it is still the stored one, under a lock that a reset takes alone (exclusive, writes
// share it): a tab that read its data before a reset never writes it back, and a reset never lands in a write.
const GENERATION = 'dataGeneration';
let adopted;
export class StaleDataError extends Error {
  constructor() {
    super('PO Boost\'s data was reset in another tab: reload this page.');
    this.name = 'StaleDataError';
    this.code = 'stale';
    this.i18n = { key: 'err.staleData' };
  }
}

export async function adoptGeneration() {
  adopted = (await area().get(GENERATION))[GENERATION] ?? null;
  return adopted;
}

// Whether `changes` (onChange()) are a reset made elsewhere: this tab's data is then no longer what is stored.
export const isReset = (changes) => !!changes?.[GENERATION] && (changes[GENERATION].newValue ?? null) !== adopted;

function guarded(fn) {
  return withLock('po-boost-data', async () => {
    if (adopted !== undefined && ((await area().get(GENERATION))[GENERATION] ?? null) !== adopted) throw new StaleDataError();
    return fn();
  }, { mode: 'shared' });
}

const write = async (key, value) => {
  await area().set({ [key]: value });
  return value;
};

export function set(key, value) {
  return guarded(() => write(key, value));
}

// Read-modify-write, one at a time per key across all PO Boost tabs: a write never overwrites another tab's.
// `fn` returning the value it was given (same object) writes nothing.
export function update(key, fn, fallback) {
  return withLock(`po-boost-store-${key}`, () => guarded(async () => {
    const current = await get(key, fallback);
    const next = fn(current);
    if (next !== current) await write(key, next);
    return next;
  }));
}

// Read-modify-write of several keys together, under the lock of each (taken in a fixed order, and no other caller
// holds two of them, so callers never wait on each other), saved in one storage call: all of it is written or none.
// `fn(values)` gets the current value of every key and returns those to change; a key it returns unchanged (same
// object) is not written. Resolves to the values written.
export function updateMany(keys, fn) {
  const locked = [...new Set(keys)].sort();
  const run = () => guarded(async () => {
    const current = await area().get(locked);
    const next = fn(current) || {};
    const changes = {};
    for (const key of locked) if (Object.prototype.hasOwnProperty.call(next, key) && next[key] !== current[key]) changes[key] = next[key];
    if (Object.keys(changes).length) await area().set(changes);
    return changes;
  });
  return locked.reduceRight((inner, key) => () => withLock(`po-boost-store-${key}`, inner), run)();
}

// Forgets a draft's send record, unless it proves a send (`keepPhases`) or a send is running in some tab.
// Returns whether the record is gone.
export function forgetJournal(draftId, keepPhases) {
  return withLock(`po-boost-store-${KEYS.journals}`, () => guarded(async () => {
    const all = await get(KEYS.journals, {});
    const j = all[draftId];
    if (!j) return true;
    if (keepPhases.has(j.phase)) return false;
    const held = (await globalThis.navigator?.locks?.query?.())?.held || [];
    if (held.some((l) => l.name === 'po-boost-send')) return false;
    const copy = { ...all };
    delete copy[draftId];
    await write(KEYS.journals, copy);
    return true;
  }));
}

export async function getAll() {
  return area().get(null);
}

// Forgets everything PO Boost keeps in this browser, alone: never while a purchase order or files are being sent (in any
// tab: `busy` thrown), no write lands in it, and tabs that read the old data can no longer write (StaleDataError).
// Files being added to a PO, or a receipt being booked: writes to Talentia under way in some tab.
const isUploading = (held) => held.some((l) => String(l.name).startsWith('po-boost-attachments:') || String(l.name).startsWith('po-boost-receipt:'));
export const isSending = (held) => held.some((l) => l.name === 'po-boost-send') || isUploading(held);
export class BusyError extends Error {
  constructor() {
    super('A purchase order or files are being sent: wait until it is done.');
    this.name = 'BusyError';
    this.busy = true;
    this.i18n = { key: 'err.resetBusy' };
  }
}

async function forgetDemoSession() {
  const session = globalThis.chrome?.storage?.session;
  try {
    const keys = Object.keys((await session?.get(null)) || {}).filter((k) => k.startsWith(DEMO_KEPT));
    if (keys.length) await session.remove(keys);
  } catch { /* nothing kept there */ }
}

export function resetAll() {
  const generation = globalThis.crypto.randomUUID();
  // The send lock, held by the reset (no send starts meanwhile), and no file being sent in any tab.
  return withLock('po-boost-send', async (lock) => {
    if (lock === null) throw new BusyError();
    if (isUploading((await globalThis.navigator?.locks?.query?.())?.held || [])) throw new BusyError();
    return withLock('po-boost-data', async () => {
      await area().clear();
      // The demo's receipt pages are in its own page storage (lib/demo/engine.js): this browser's are the user's (1.64.1).
      if (areaName !== 'memory') {
        try {
          globalThis.localStorage?.removeItem(LEDGER_KEY);
          globalThis.localStorage?.removeItem(MARKS_KEY);
        } catch { /* unavailable: nothing kept there */ }
      }
      // What a demo kept for the browser session goes too, in the demo or after it (1.64.4).
      await forgetDemoSession();
      await area().set({ [GENERATION]: generation });
      adopted = generation;
    }, { mode: 'exclusive' });
  }, { ifAvailable: true });
}

// ---------------------------------------------------------------- what is kept, and for how long (README "Data kept")

const DAY = 24 * 3600 * 1000;
export const RETENTION = Object.freeze({
  snapshotDays: 30, doneDays: 365, nothingSentDays: 30, periods: 2000, attachmentPos: 200, uncheckedDays: 30, lineLists: 300, lineListDays: 365,
});

// Send records: one confirmed more than 30 days ago keeps only what proves it (number, company, fingerprint, dates; no
// copy of the PO) and is forgotten after a year; one where nothing was sent (preparing, refused) after 30 days. A send not
// confirmed stays whole, whatever its age: it may have created a PO. Returns `all` itself when nothing changes.
export function compactJournals(all, now = Date.now()) {
  if (!all || typeof all !== 'object') return all;
  let changed = false;
  const out = {};
  for (const [id, j] of Object.entries(all)) {
    const age = now - (Number(j?.updatedAt) || Number(j?.startedAt) || 0);
    const nothingSent = j?.phase === 'preparing' || j?.phase === 'rejected';
    if (!j || typeof j !== 'object' || (nothingSent && age > RETENTION.nothingSentDays * DAY) || (j.phase === 'done' && age > RETENTION.doneDays * DAY)) {
      changed = true;
      continue;
    }
    if (j.phase === 'done' && age > RETENTION.snapshotDays * DAY && ('draft' in j || 'history' in j || 'error' in j)) {
      const { draft, history, error, ...proof } = j;
      out[id] = { ...proof, compactedAt: now };
      changed = true;
      continue;
    }
    out[id] = j;
  }
  return changed ? out : all;
}

// Periods: the RETENTION.periods set last. Files to check (attachmentChecks): those not confirmed for 30 days are
// forgotten, and only the RETENTION.attachmentPos POs with files sent last are kept.
export function compactPeriods(periods) {
  if (!periods || typeof periods !== 'object') return periods;
  const keys = Object.keys(periods);
  if (keys.length <= RETENTION.periods) return periods;
  const kept = keys.sort((a, b) => (Number(periods[b]?.at) || 0) - (Number(periods[a]?.at) || 0)).slice(0, RETENTION.periods);
  return Object.fromEntries(kept.map((k) => [k, periods[k]]));
}

export function compactChecks(checks, now = Date.now()) {
  if (!checks || typeof checks !== 'object') return checks;
  let changed = false;
  const lists = Object.entries(checks).map(([k, list]) => {
    const fresh = (Array.isArray(list) ? list : []).filter((e) => e && typeof e === 'object' && now - (Number(e.sentAt) || 0) < RETENTION.uncheckedDays * DAY);
    if (fresh.length !== (Array.isArray(list) ? list.length : -1)) changed = true;
    return [k, fresh];
  }).filter(([, list]) => list.length);
  const latest = ([, list]) => Math.max(...list.map((e) => Number(e.sentAt) || 0));
  lists.sort((a, b) => latest(b) - latest(a));
  if (lists.length > RETENTION.attachmentPos) changed = true;
  return changed || lists.length !== Object.keys(checks).length ? Object.fromEntries(lists.slice(0, RETENTION.attachmentPos)) : checks;
}

// Line lists read in Talentia (KEYS.lineLists: one per company, nature and field, { at, items }, offered when Talentia's
// own cannot be read): one not read again for RETENTION.lineListDays is forgotten, and only the RETENTION.lineLists read
// last are kept (1.64.1).
export function compactLineLists(lists, now = Date.now()) {
  if (!lists || typeof lists !== 'object' || Array.isArray(lists)) return lists;
  const all = Object.entries(lists);
  const readAt = (e) => Date.parse(e?.at) || 0;
  const kept = all.filter(([, e]) => e && typeof e === 'object' && Array.isArray(e.items) && now - readAt(e) <= RETENTION.lineListDays * DAY);
  if (kept.length === all.length && kept.length <= RETENTION.lineLists) return lists;
  return Object.fromEntries(kept.sort((a, b) => readAt(b[1]) - readAt(a[1])).slice(0, RETENTION.lineLists));
}

// Applies the retention rules above, and the ledger's (lib/ledger.js), at start.
export function compact(now = Date.now()) {
  const keys = [KEYS.journals, KEYS.periods, KEYS.attachmentChecks, KEYS.ledger, KEYS.receiptMonths, KEYS.vdocBudgets, KEYS.poUnits, KEYS.poRates, KEYS.poNotes,
    KEYS.lineLists];
  return updateMany(keys, (current) => ({
    [KEYS.journals]: compactJournals(current[KEYS.journals], now),
    [KEYS.periods]: compactPeriods(current[KEYS.periods]),
    [KEYS.attachmentChecks]: compactChecks(current[KEYS.attachmentChecks], now),
    [KEYS.ledger]: compactLedger(current[KEYS.ledger], now),
    [KEYS.receiptMonths]: compactReceiptMonths(current[KEYS.receiptMonths], todayIso(new Date(now))),
    [KEYS.vdocBudgets]: compactVdocBudgets(current[KEYS.vdocBudgets], now),
    [KEYS.poUnits]: compactPoUnits(current[KEYS.poUnits]),
    [KEYS.poRates]: compactPoRates(current[KEYS.poRates]),
    [KEYS.poNotes]: compactPoNotes(current[KEYS.poNotes]),
    [KEYS.lineLists]: compactLineLists(current[KEYS.lineLists], now),
  }));
}

// Calls `fn(changes)` for each change made in this browser's storage (by any PO Boost tab); returns how to stop.
export function onChange(fn) {
  if (areaName === 'memory') {
    memory.listeners.add(fn);
    return () => memory.listeners.delete(fn);
  }
  const listener = (changes, name) => {
    if (name === 'local') fn(changes);
  };
  globalThis.chrome?.storage?.onChanged?.addListener(listener);
  return () => globalThis.chrome?.storage?.onChanged?.removeListener(listener);
}

// Per-draft send journal (see Phase in lib/talentia/service.js).
export function journalFor(draftId) {
  return {
    async get() {
      return (await get(KEYS.journals, {}))[draftId] || null;
    },
    async update(patch) {
      return (await update(KEYS.journals, (all) => {
        const prev = all[draftId] || { draftId, startedAt: Date.now(), history: [] };
        const entry = { ...prev, ...patch, updatedAt: Date.now() };
        if (patch.phase && patch.phase !== prev.phase) entry.history = [...(prev.history || []), { phase: patch.phase, at: Date.now() }];
        return { ...all, [draftId]: entry };
      }, {}))[draftId];
    },
    async clear() {
      await update(KEYS.journals, (all) => {
        const copy = { ...all };
        delete copy[draftId];
        return copy;
      }, {});
    },
  };
}

// Small "recently used" lists per lookup, shown when Talentia lists are unavailable.
export async function rememberValue(kind, value, context = '') {
  if (!value?.code) return;
  const key = context ? `${kind}:${context}` : kind;
  await update(KEYS.recent, (all) => {
    const list = (all[key] || []).filter((v) => v.code !== value.code);
    return { ...all, [key]: [{ code: value.code, label: value.label || value.code }, ...list].slice(0, 12) };
  }, {});
}

export async function recentValues(kind, context = '') {
  const all = await get(KEYS.recent, {});
  return all[context ? `${kind}:${context}` : kind] || [];
}
