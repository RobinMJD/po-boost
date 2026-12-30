// chrome.storage.local wrapper. All PO Boost data stays in the browser profile.
import { compactLedger } from './ledger.js';
import { compactReceiptMonths } from './receipt-months.js';
import { compactPoUnits } from './po-units.js';
import { compactPoRates } from './po-rates.js';
import { compactPoNotes } from './po-notes.js';
import { compactFollowups } from './followups.js';
import { compactPeople } from './people.js';
import { compactOwnerCache } from './owner.js';
import { compactSnapshots } from './list-snapshot.js';
import { compactPlan } from './companion-plan.js';
import { outboxOf } from './service-state.js';
import { compactLinkCache } from './po-links.js';
import { compactAttributeCache } from './po-attributes.js';
import { compactExportCache } from './export-cache.js';
import { forgetAllPrefs } from './prefs-memory.js';
import { todayIso } from './format.js';

// The demo (1.64) keeps what it writes apart from the user's own data, in this page only (useDemoArea, org.js): its
// made-up purchase orders start again with the page. Otherwise this browser's local storage.
let areaName = 'local';
let memory = null;
export const areaInUse = () => areaName;
const area = () => (areaName === 'memory' ? memory : globalThis.chrome?.storage?.local);

// What the demo keeps for the browser session (chrome.storage.session): `demo.` and the key.
const DEMO_KEPT = 'demo.';
// VDoc's invoice table, kept for the browser session (1.95, lib/vdoc/service.js).
export const VDOC_INVOICES_KEPT = 'vdocInvoices';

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
    async remove(keys) {
      const changes = {};
      for (const k of [keys].flat()) {
        if (!data.has(k)) continue;
        changes[k] = { oldValue: data.get(k) };
        data.delete(k);
      }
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
  // The invoices read from VDoc's table, with their payment, by fiscal year (1.98, lib/vdoc/payments.js).
  vdocInvoiceRows: 'vdocInvoiceRows',
  // VDoc document → a send of its e-mail not known to have gone ({ at, owner, user }: when, and whose, lib/vdoc/mail.js):
  // no message, no recipient.
  vdocMail: 'vdocMailSends',
  // "person|supplier" → the contact entry last used to e-mail that supplier, on this device only.
  vdocContacts: 'vdocMailContacts',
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
  // "company|PO number" → the day rate the user entered for a PO without days in Talentia (lib/po-rates.js). In
  // backups (1.96).
  poRates: 'poRates',
  // "company|PO number" → the user's note on a PO (lib/po-notes.js). In backups unless the user leaves them out.
  poNotes: 'poNotes',
  // Renewals the user hid or postponed (1.63, lib/renew.js renewHiddenMapOf). In backups (1.96).
  renewHidden: 'renewHidden',
  // The budget lines of versions before 1.93 (lib/budgets.js), taken in by lib/budget-book.js and left as they were. In
  // backups as the lines of lib/budget-book.js.
  budgets: 'budgetLines',
  // "company|PO number" → the user's follow-up of a PO: chased when, to whom, next check (1.66, lib/followups.js). In
  // backups with the notes on POs.
  followups: 'poFollowups',
  // "company|PO number" → the PO's owner the user set in this browser only (1.66, lib/owner.js withLocalOwner). In backups.
  owners: 'poOwners',
  // "company|PO number" → the PO's owner as its Talentia text said it when last read ({ record, readAt }, lib/owner.js
  // ownerCacheOf), for the lists. Talentia's data: never in backups.
  ownerCache: 'poOwnerCache',
  // Talentia's lists as last read, by company, shown the moment PO Boost opens until read again (1.66,
  // lib/list-snapshot.js): 7 days at most. Talentia's data: never in backups.
  listSnapshot: 'listSnapshot',
  // Its full lists (1.81, lib/list-snapshot.js splitSnapshot): kept apart, so that reading the usual lists again never
  // rewrites them. The same rules. Talentia's data: never in backups.
  listSnapshotFull: 'listSnapshotFull',
  // login → the colleague's name, from Talentia's USERS, a PO's view or VDoc (1.66, lib/people.js). Personal data: never in
  // backups; forgotten when the organization changes.
  people: 'people',
  // When Talentia's users (USERS, else the user lookup) were last read and how it went (lib/people.js directoryReadOf; no name).
  peopleRead: 'peopleRead',
  // The companion's receipt plan last imported (1.69, lib/companion-plan.js): days, months and deliverables of one month's
  // lines, no amount; deleted once that month's receipts are due. Never in backups.
  companionPlan: 'companionPlan',
  // "company|PO number" → the PO's linked POs as its Talentia text said them when last read ({ record, readAt }, 1.70,
  // lib/po-links.js linkCacheOf). Talentia's data: never in backups.
  linkCache: 'poLinkCache',
  // "company|PO number" → links made or removed in this browser, waiting to be written in that PO's text (1.70,
  // lib/po-links.js pendingOf). Never in backups.
  linkPending: 'poLinkPending',
  // "company|PO number" → the PO's attributes as its Talentia texts said them when last read (1.97, lib/po-attributes.js
  // attributeCacheOf). Talentia's data: never in backups.
  attributeCache: 'poAttributeCache',
  // "company|PO number" → attributes changed in this browser, waiting to be written in that PO's texts (1.97,
  // lib/po-attributes.js waitingOf). Never in backups.
  attributeWaiting: 'poAttributeWaiting',
  // The attributes the user added (1.97, lib/attribute-defs.js ownAttributesOf): their names, kinds and values. In backups.
  attributeDefs: 'poAttributeDefs',
  // The companies Talentia offered the user when last asked (1.71, lib/companies.js: { origin, at, list: [{ code, name }] }),
  // for Settings & help signed out. Talentia's data: never in backups.
  companyChoices: 'companyChoices',
  // POs closed ("Solder") from PO Boost (1.72, lib/close-po.js): each written before Talentia is asked (no record, no write)
  // and completed once Talentia's list tells; the 100 latest, a year at most. Never in backups.
  closeJournal: 'poCloseJournal',
  // Receipts entered from a service's plan that the user and Talentia confirmed (1.74; 1.75: one acknowledgment per
  // receipt, lib/service-state.js): days only, waiting for the service's tab; 500 entries, 90 days at most. Never in backups.
  serviceOutbox: 'serviceOutbox',
  // The manifests confirmed of the services worked with through their tab (1.75, lib/service-state.js).
  serviceManifests: 'serviceManifests',
  // What the last exports for a companion read of each PO, and what the last one covered (1.82, lib/export-cache.js):
  // taken again for a PO unchanged since, 7 days at most. Talentia's data: never in backups.
  exportCache: 'companionExportCache',
  // Whose data this browser keeps, and the lock set once Talentia names somebody else (1.100, lib/data-owner.js). Never
  // synced, never in backups.
  dataOwner: 'dataOwner',
  dataLock: 'dataLock',
});

export async function get(key, fallback) {
  if (key === KEYS.ledger) {
    const { value } = await readLedger();
    return value === undefined ? fallback : value;
  }
  const res = await area().get(key);
  return res[key] === undefined ? fallback : res[key];
}

// Several keys in one read ({ key: its default }), each as get() gives it.
export async function getMany(defaults) {
  const keys = Object.keys(defaults).filter((key) => key !== KEYS.ledger);
  const res = await area().get(keys);
  const out = Object.fromEntries(keys.map((key) => [key, res[key] === undefined ? defaults[key] : res[key]]));
  if (Object.prototype.hasOwnProperty.call(defaults, KEYS.ledger)) out[KEYS.ledger] = await get(KEYS.ledger, defaults[KEYS.ledger]);
  return out;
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
export const GENERATION = 'dataGeneration';
let adopted;
// The lock's own generation (KEYS.dataLock, lib/data-owner.js), changed each time the data is locked: a tab that read the
// data before a lock never writes it back, even once the lock is lifted. Only the outcome of what it had already sent to
// Talentia, and the draft being typed, are still written (FINISHING), for its owner.
let adoptedLock;
// This page's own reset: it keeps the mark of what it had read, so nothing it began before writes or leaves; it reloads.
let ownReset = [];
const FINISHING = new Set([KEYS.journals, KEYS.history, KEYS.receipts, KEYS.closeJournal, KEYS.attachmentChecks, KEYS.linkPending, KEYS.attributeWaiting,
  KEYS.serviceOutbox, KEYS.drafts, KEYS.activeDraft, KEYS.vdocMail]);
export class StaleDataError extends Error {
  constructor() {
    super('PO Boost\'s data was reset in another tab: reload this page.');
    this.name = 'StaleDataError';
    this.code = 'stale';
    this.i18n = { key: 'err.staleData' };
  }
}

// What tells the data of one moment from another's: its generation, and its lock's. `locked`: nobody's work goes on.
export const MARK_KEYS = Object.freeze([GENERATION, KEYS.dataLock]);
export const markOf = (kept) => ({
  data: kept?.[GENERATION] ?? null, lock: kept?.[KEYS.dataLock]?.generation ?? null, locked: kept?.[KEYS.dataLock]?.locked === true,
});
export const readMark = async () => markOf(await area().get(MARK_KEYS));
// Read once no reset is under way: a reset tells of what it removes before the data has its new generation.
export const settledMark = (get = (keys) => area().get(keys)) => withLock('po-boost-data', async () => markOf(await get(MARK_KEYS)), { mode: 'shared' });
// What this page adopted, or null (then only a lock counts).
export const adoptedMark = () => (adopted === undefined ? null : { data: adopted, lock: adoptedLock });
// Sent with what this page asks of the background, so that it works for the data this page opened with, not for what is
// kept by the time it is done. Null where the page read none of it (the setup, the demo): then the data's as it is asked.
export const askerMark = () => (areaName === 'memory' ? null : adoptedMark());
export const markGiven = (mark) => (mark && typeof mark === 'object' ? { data: mark.data ?? null, lock: mark.lock ?? null } : null);
const sameMark = (now, from) => !from || (!from.locked && now.data === from.data && now.lock === from.lock);
export const marksOurs = (now, from = adoptedMark()) => !now.locked && sameMark(now, from);

// The one check made right before anything leaves this browser or is shown, whatever was waited for since the work
// started (1.100): the data is not locked, and still what `from` says (what this page adopted, unless given). What
// cannot be read counts as not ours. `get`: another way to read the storage (the sync's, lib/profile-sync-run.js).
export async function stillOurs(from = adoptedMark(), get = (keys) => area().get(keys)) {
  try {
    return marksOurs(markOf(await get(MARK_KEYS)), from);
  } catch {
    return false;
  }
}
// The same check and `fn` together, with neither a lock nor a reset in between (both are set alone). `fn` starts what
// leaves; a long answer is not waited for in here: `fn` gives its promise in an object. Not ours: StaleDataError.
export const whileOurs = (fn, from = adoptedMark(), get = undefined) => withLock('po-boost-data', async () => {
  if (!(await stillOurs(from, get))) throw new StaleDataError();
  return fn();
}, { mode: 'shared' });
// The request kept for PO Boost's tab (lib/service-state.js REQUEST_KEY) is written, or read and removed, by one at a
// time: taken once, and never a newer one with it. This lock first, the data's (whileOurs()) in it.
export const requestTurn = (fn) => withLock('po-boost-svc-request', fn);

// The data this page works for from now on: read already (boot.js), or now.
export function adoptMark(mark) {
  adopted = mark.data;
  adoptedLock = mark.lock;
}
export async function adoptGeneration() {
  adoptMark(await readMark());
  return adopted;
}
// What a tab remembers for itself (sessionStorage: its filters, its open sections), and what outlives the data it was
// about: a message still to be said (ui/org-links.js), and which data that was (lib/data-owner.js followGeneration).
export const SAID_KEY = 'poBoostOrgSaid';
export const PAGE_GENERATION_KEY = 'poBoost.dataGeneration';
export function clearTab(keep = [], page = globalThis.sessionStorage) {
  const kept = keep.map((key) => [key, page.getItem(key)]).filter(([, v]) => v !== null);
  page.clear();
  for (const [key, v] of kept) page.setItem(key, v);
}
export const adoptedGeneration = () => adopted ?? null;
// Whether `changes` (onChange()) lock this tab out: the data was locked since it read it, whatever the lock is now.
export const isLock = (changes) => {
  const lock = changes?.[KEYS.dataLock]?.newValue;
  return !!lock && (lock.locked === true || (adoptedLock !== undefined && (lock.generation ?? null) !== adoptedLock));
};
// Alone: no write of any tab under way, none beginning meanwhile. `fn(area)` reads and writes the area itself.
export const alone = (fn) => withLock('po-boost-data', () => fn(area()), { mode: 'exclusive' });

// Whether `changes` (onChange()) are a reset made elsewhere: this tab's data is then no longer what is stored.
export const isReset = (changes) => !!changes?.[GENERATION] && ![adopted, ...ownReset].includes(changes[GENERATION].newValue ?? null);

function guarded(fn, keys = []) {
  return withLock('po-boost-data', async () => {
    const now = await readMark();
    const from = adoptedMark();
    if (from && now.data !== from.data) throw new StaleDataError();
    if (!marksOurs(now, from) && !(keys.length && keys.every((key) => FINISHING.has(key)))) throw new StaleDataError();
    return fn();
  }, { mode: 'shared' });
}

const write = async (key, value) => {
  await area().set({ [key]: value });
  return value;
};

export function set(key, value) {
  if (key === KEYS.ledger) return withLock(`po-boost-store-${key}`, () => guarded(async () => (await writeLedger(value, await readLedger()), value)));
  return guarded(() => write(key, value), [key]);
}

// Removes keys nothing reads any more.
export const forget = (keys) => guarded(() => area().remove(keys));

// Read-modify-write, one at a time per key across all PO Boost tabs: a write never overwrites another tab's.
// `fn` returning the value it was given (same object) writes nothing.
export function update(key, fn, fallback) {
  return withLock(`po-boost-store-${key}`, () => guarded(async () => {
    if (key === KEYS.ledger) return updateLedger(fn, fallback);
    const current = await get(key, fallback);
    const next = fn(current);
    if (next !== current) await write(key, next);
    return next;
  }, [key]));
}

// Read-modify-write of several keys together, under the lock of each (taken in a fixed order, and no other caller
// holds two of them, so callers never wait on each other), saved in one storage call: all of it is written or none.
// `fn(values)` gets the current value of every key and returns those to change; a key it returns unchanged (same
// object) is not written; a key not asked for is an error (nothing is written). Resolves to the values written.
// GENERATION may be asked for, to be compared with what `fn` returns: it is only read.
export function updateMany(keys, fn) {
  const locked = [...new Set(keys)].sort();
  const run = () => guarded(async () => {
    // The ledger read whole from its buckets, and written back as the buckets that changed, in the same storage call.
    const ledger = locked.includes(KEYS.ledger) ? await readLedger() : null;
    const current = await area().get(locked.filter((key) => key !== KEYS.ledger));
    if (ledger && ledger.value !== undefined) current[KEYS.ledger] = ledger.value;
    const next = fn(current) || {};
    const stray = Object.keys(next).filter((key) => !locked.includes(key));
    if (stray.length) throw new Error(`updateMany: keys not asked for: ${stray.join(', ')}`);
    const changes = {};
    for (const key of locked) if (Object.prototype.hasOwnProperty.call(next, key) && next[key] !== current[key]) changes[key] = next[key];
    const others = Object.fromEntries(Object.entries(changes).filter(([key]) => key !== KEYS.ledger));
    if (ledger && (Object.prototype.hasOwnProperty.call(changes, KEYS.ledger) || ledgerMoving(ledger))) {
      await writeLedger(Object.prototype.hasOwnProperty.call(changes, KEYS.ledger) ? changes[KEYS.ledger] : ledger.value, ledger, others);
    } else if (Object.keys(others).length) await area().set(others);
    return changes;
  }, locked.filter((key) => key !== GENERATION));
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
  }, [KEYS.journals]));
}

// Everything kept, the ledger whole under KEYS.ledger (its buckets left out).
export async function getAll() {
  const all = await area().get(null);
  if (!isLedgerMeta(all[LEDGER_META])) return all;
  const out = Object.fromEntries(Object.entries(all).filter(([key]) => !key.startsWith(LEDGER_PREFIX)));
  out[KEYS.ledger] = joinLedger(all[LEDGER_META], all);
  return out;
}

// Forgets everything PO Boost keeps in this browser, alone: never while a purchase order or files are being sent (in any
// tab: `busy` thrown), no write lands in it, and tabs that read the old data can no longer write (StaleDataError).
// Files being added to a PO, a receipt being booked, or an order e-mail being sent: writes under way in some tab.
const isUploading = (held) => held.some((l) => String(l.name).startsWith('po-boost-attachments:') || String(l.name).startsWith('po-boost-receipt:')
  || String(l.name).startsWith('po-boost-mail:'));
export const isSending = (held) => held.some((l) => l.name === 'po-boost-send') || isUploading(held);
// Any write under way in some tab (1.73): a send, files, a receipt or its cancellation, a close, a shared text (owner,
// notes, links), an order's e-mail, or this browser's data being written. Reloading PO Boost waits for none of them: it is
// refused.
const TALENTIA_LOCKS = ['po-boost-send', 'po-boost-attachments:', 'po-boost-receipt:', 'po-boost-close:', 'po-boost-texts:', 'po-boost-mail:'];
const WRITE_LOCKS = [...TALENTIA_LOCKS, 'po-boost-data', 'po-boost-store-'];
const heldAmong = (names) => (held) => held.some((l) => names.some((w) => String(l.name).startsWith(w)));
export const isWriting = heldAmong(WRITE_LOCKS);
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

// The send lock, held meanwhile (no send starts), and nothing else being sent (`busy`: which locks held say so).
const withoutSends = (fn, busy = isUploading) => withLock('po-boost-send', async (lock) => {
  if (lock === null) throw new BusyError();
  if (busy((await globalThis.navigator?.locks?.query?.())?.held || [])) throw new BusyError();
  return fn();
}, { ifAvailable: true });
const writesElsewhere = heldAmong(TALENTIA_LOCKS.slice(1));

// Only the data this page shows (1.100): never what another person began with since, while the question was open.
// Its generation changes first, and again once nothing is left. The page script of the Talentia tab reads it without this
// lock (service/page.js): work begun before finds another one at every moment. A page opened in between held some of what
// goes: it is told of the reset by the second.
export function resetAll() {
  const [first, last] = [globalThis.crypto.randomUUID(), globalThis.crypto.randomUUID()];
  return withoutSends(() => withLock('po-boost-data', async () => {
    if (!(await stillOurs())) throw new StaleDataError();
    ownReset = [first, last];
    await area().set({ [GENERATION]: first });
    const gone = Object.keys(await area().get(null)).filter((key) => key !== GENERATION);
    if (gone.length) await area().remove(gone);
    // The choices pages remember (1.66, lib/prefs-memory.js: the demo's in its page).
    forgetAllPrefs();
    // The demo's data lives in its page: this browser's page storage and session are the user's own (the receipt pages
    // left open in Talentia, 1.64.1); only what a demo kept for the browser session goes (1.64.4).
    if (areaName === 'memory') await forgetDemoSession();
    else {
      try {
        globalThis.localStorage?.clear();
      } catch { /* unavailable: nothing kept there */ }
      // This tab's own too: the setup page may be what opens next, and only a tab opened on other data clears its own.
      try {
        clearTab([SAID_KEY, PAGE_GENERATION_KEY]);
      } catch { /* unavailable: nothing kept there */ }
      await globalThis.chrome?.storage?.session?.clear?.().catch(() => {});
    }
    await area().set({ [GENERATION]: last });
  }, { mode: 'exclusive' }));
}

// Everything of the last person forgotten, for the next one (1.100, lib/start-fresh.js): alone, as resetAll().
// `check(stored)` may refuse by throwing, `next(stored)` gives what is kept or set. What goes goes first: the lock, set
// again by `next`, stays until nothing is left. The browser session's data and the page's own storage go too.
export function emptyFor({ check, next }) {
  const generation = globalThis.crypto.randomUUID();
  return withoutSends(() => alone(async (at) => {
    const stored = await at.get(null);
    check(stored);
    const kept = { ...next(stored), [GENERATION]: generation };
    const gone = Object.keys(stored).filter((key) => !Object.prototype.hasOwnProperty.call(kept, key));
    if (gone.length) await at.remove(gone);
    await globalThis.chrome?.storage?.session?.clear?.();
    for (const page of ['localStorage', 'sessionStorage']) {
      try {
        globalThis[page]?.clear();
      } catch { /* unavailable: nothing kept there */ }
    }
    await at.set(kept);
  }), writesElsewhere);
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

// Receipt results waiting to send (1.74): those older than 90 days dropped, 500 lines at most.
function compactOutbox(stored, now) {
  if (stored == null) return stored;
  const kept = outboxOf(stored, now);
  return Array.isArray(stored) && kept.length === stored.length ? stored : kept;
}

// Applies the retention rules above, and the ledger's (lib/ledger.js), at start; the ledger moved to its buckets if an
// earlier version kept it whole (1.66), and buckets no longer in use removed.
export async function compact(now = Date.now()) {
  const changes = await compactAll(now);
  await sweepLedger();
  return changes;
}

function snapshotsOf(current, now) {
  const { lists, full } = compactSnapshots(current[KEYS.listSnapshot], current[KEYS.listSnapshotFull], now);
  return { [KEYS.listSnapshot]: lists, [KEYS.listSnapshotFull]: full };
}

function compactAll(now) {
  const keys = [KEYS.journals, KEYS.periods, KEYS.attachmentChecks, KEYS.ledger, KEYS.receiptMonths, KEYS.poUnits, KEYS.poRates, KEYS.poNotes,
    KEYS.lineLists, KEYS.followups, KEYS.ownerCache, KEYS.listSnapshot, KEYS.listSnapshotFull, KEYS.people, KEYS.companionPlan, KEYS.linkCache, KEYS.serviceOutbox, KEYS.exportCache, KEYS.attributeCache];
  // A key never set is left out: written, it would be told as a change, and the page drawn again (1.100: after it shows).
  return updateMany(keys, (current) => Object.fromEntries(Object.entries({
    ...snapshotsOf(current, now),
    [KEYS.journals]: compactJournals(current[KEYS.journals], now),
    [KEYS.periods]: compactPeriods(current[KEYS.periods]),
    [KEYS.attachmentChecks]: compactChecks(current[KEYS.attachmentChecks], now),
    [KEYS.ledger]: compactLedger(current[KEYS.ledger], now),
    [KEYS.receiptMonths]: compactReceiptMonths(current[KEYS.receiptMonths], todayIso(new Date(now))),
    [KEYS.poUnits]: compactPoUnits(current[KEYS.poUnits]),
    [KEYS.poRates]: compactPoRates(current[KEYS.poRates]),
    [KEYS.poNotes]: compactPoNotes(current[KEYS.poNotes]),
    [KEYS.lineLists]: compactLineLists(current[KEYS.lineLists], now),
    [KEYS.followups]: compactFollowups(current[KEYS.followups], todayIso(new Date(now))),
    [KEYS.ownerCache]: compactOwnerCache(current[KEYS.ownerCache], now),
    [KEYS.people]: compactPeople(current[KEYS.people], now),
    [KEYS.companionPlan]: compactPlan(current[KEYS.companionPlan], todayIso(new Date(now))),
    [KEYS.linkCache]: compactLinkCache(current[KEYS.linkCache], now),
    [KEYS.serviceOutbox]: compactOutbox(current[KEYS.serviceOutbox], now),
    [KEYS.exportCache]: compactExportCache(current[KEYS.exportCache], now),
    [KEYS.attributeCache]: compactAttributeCache(current[KEYS.attributeCache], now),
  }).filter(([key]) => current[key] !== undefined)));
}

// Calls `fn(changes)` for each change made in this browser's storage (by any PO Boost tab); returns how to stop.
// A change of the ledger's buckets is told as one of KEYS.ledger (its whole value is not given: get() reads it).
export function onChange(fn) {
  const tell = (changes) => fn(withLedgerChange(changes));
  if (areaName === 'memory') {
    memory.listeners.add(tell);
    return () => memory.listeners.delete(tell);
  }
  const listener = (changes, name) => {
    if (name === 'local') tell(changes);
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

// ---------------------------------------------------------------- the ledger, in buckets (1.66, "lighter saves")
// The ledger (lib/ledger.js: up to 200,000 POs) is kept in LEDGER_BUCKETS keys, each PO in the one a stable hash
// of its key names (`poLedger:<n>`: { [PO key]: entry }), and `poLedger:meta` (the value's other fields, `v`, `rule`, `full`, `cut` and `read`, and
// the buckets in use), so that a change writes only the buckets it touches, with meta when it changed, in one storage call;
// buckets left empty are then removed. get, set, update and updateMany of KEYS.ledger keep their contract (the whole
// { v, pos, full } in and out); onChange tells a change of any of these keys as one of KEYS.ledger.
// The single key of earlier versions is moved at the first write (compact() at start, or any update): every bucket and
// meta (marked `moving`) written first, then that key removed, then meta unmarked. Reading prefers the buckets once meta
// exists, and a write finishes a move found marked: an interrupted move loses nothing. Backups never carry the ledger
// (lib/backup.js names what it carries); "Delete all data" clears every key, and forgetLedger() removes these.
export const LEDGER_BUCKETS = 64;
const LEDGER_PREFIX = `${KEYS.ledger}:`;
export const LEDGER_META = `${LEDGER_PREFIX}meta`;
export const ledgerBucketKey = (n) => `${LEDGER_PREFIX}${n}`;
const BUCKET_KEYS = Array.from({ length: LEDGER_BUCKETS }, (_, n) => ledgerBucketKey(n));
// Every key the ledger may use: the single one of earlier versions, meta and the buckets.
export const LEDGER_STORAGE_KEYS = Object.freeze([KEYS.ledger, LEDGER_META, ...BUCKET_KEYS]);

const isMapValue = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const isLedgerMeta = (v) => isMapValue(v) && Array.isArray(v.buckets);
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// The bucket of PO key `key` (lib/po-key.js): FNV-1a over its characters, the same in every version and browser.
export function ledgerBucketOf(key) {
  let hash = 0x811c9dc5;
  const s = String(key);
  for (let i = 0; i < s.length; i += 1) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % LEDGER_BUCKETS;
}

// A ledger value as stored: `meta` (its fields but `pos`, and the buckets in use, in order) and `buckets` ({ n: { PO key:
// entry } }, those holding a PO only).
export function splitLedger(value) {
  const { pos, ...rest } = isMapValue(value) ? value : {};
  const buckets = {};
  for (const [key, entry] of Object.entries(isMapValue(pos) ? pos : {})) (buckets[ledgerBucketOf(key)] ||= {})[key] = entry;
  return { meta: { ...rest, buckets: Object.keys(buckets).map(Number).sort((a, b) => a - b) }, buckets };
}

// The ledger value of `meta` and the buckets stored (`stored`: { [bucket key]: { PO key: entry } }).
export function joinLedger(meta, stored) {
  const { buckets = [], moving, v = 1, ...rest } = meta;
  const pos = {};
  for (const n of buckets) {
    const bucket = stored[ledgerBucketKey(n)];
    if (isMapValue(bucket)) Object.assign(pos, bucket);
  }
  return { v, pos, ...rest };
}

// What is stored: { value (undefined: nothing), meta (null: not in buckets yet), stored (the buckets read), legacy (the
// single key of earlier versions, when read because there is no meta) }.
async function readLedger() {
  const meta = (await area().get(LEDGER_META))[LEDGER_META];
  if (isLedgerMeta(meta)) {
    const stored = meta.buckets.length ? await area().get(meta.buckets.map(ledgerBucketKey)) : {};
    return { value: joinLedger(meta, stored), meta, stored, legacy: false };
  }
  const legacy = (await area().get(KEYS.ledger))[KEYS.ledger];
  return { value: legacy, meta: null, stored: {}, legacy: legacy !== undefined };
}

// Whether a move from the single key is due or was interrupted.
const ledgerMoving = (read) => (read.meta ? read.meta.moving === true : read.legacy);

// A bucket unchanged: the same entries (the same objects, as a ledger function keeps those it does not change), or the
// same content.
function sameBucket(before, after) {
  if (!isMapValue(before)) return false;
  const keys = Object.keys(after);
  if (keys.length !== Object.keys(before).length) return false;
  return keys.every((k) => before[k] === after[k]) || JSON.stringify(before) === JSON.stringify(after);
}

// Writes `next` over what `read` found: the buckets that changed and meta when it changed (with `extra`, other keys to
// write) in one storage call, then removes the buckets no longer in use (and the single key, finishing a move). A value
// that is not a ledger removes it all. Returns the keys written and removed.
async function writeLedger(next, read, extra = {}) {
  if (!isMapValue(next)) {
    if (Object.keys(extra).length) await area().set(extra);
    await area().remove([...LEDGER_STORAGE_KEYS]);
    return { written: Object.keys(extra), removed: [...LEDGER_STORAGE_KEYS] };
  }
  const moving = ledgerMoving(read);
  const { meta, buckets } = splitLedger(next);
  const sets = { ...extra };
  for (const [n, bucket] of Object.entries(buckets)) {
    const key = ledgerBucketKey(n);
    if (moving || !sameBucket(read.stored[key], bucket)) sets[key] = bucket;
  }
  const before = { ...(read.meta || {}) };
  delete before.moving;
  if (moving || !read.meta || JSON.stringify(before) !== JSON.stringify(meta)) sets[LEDGER_META] = moving ? { ...meta, moving: true } : meta;
  const removed = [...(read.meta?.buckets || []).filter((n) => !hasOwn(buckets, n)).map(ledgerBucketKey), ...(moving ? [KEYS.ledger] : [])];
  if (Object.keys(sets).length) await area().set(sets);
  if (removed.length) await area().remove(removed);
  if (moving) await area().set({ [LEDGER_META]: meta });
  return { written: Object.keys(sets), removed };
}

// update() of KEYS.ledger (under its lock): `fn` gets the whole value; returning it unchanged writes nothing, unless a
// move from the single key is due.
async function updateLedger(fn, fallback) {
  const read = await readLedger();
  const current = read.value === undefined ? fallback : read.value;
  const next = fn(current);
  if (next !== current) await writeLedger(next, read);
  else if (ledgerMoving(read)) await writeLedger(read.value, read);
  return next;
}

// Buckets an interrupted write left out of meta, removed (at start; removing a key not stored changes nothing).
function sweepLedger() {
  return withLock(`po-boost-store-${KEYS.ledger}`, () => guarded(async () => {
    const meta = (await area().get(LEDGER_META))[LEDGER_META];
    if (!isLedgerMeta(meta)) return;
    const used = new Set(meta.buckets.map(ledgerBucketKey));
    const unused = BUCKET_KEYS.filter((key) => !used.has(key));
    if (unused.length) await area().remove(unused);
  }));
}

// Forgets the ledger, in whatever keys it is kept.
export function forgetLedger() {
  return withLock(`po-boost-store-${KEYS.ledger}`, () => guarded(() => area().remove([...LEDGER_STORAGE_KEYS])));
}

// `changes` (onChange) with a change of KEYS.ledger when one of its buckets or meta changed; not when all that changed is
// when Talentia's lists were read (`read`, 1.100: at each refresh, no page shows it).
export function withLedgerChange(changes) {
  if (!changes || changes[KEYS.ledger]) return changes;
  const keys = Object.keys(changes).filter((key) => key.startsWith(LEDGER_PREFIX));
  if (!keys.length) return changes;
  const { oldValue: before, newValue: after } = changes[LEDGER_META] || {};
  const but = ({ read, ...rest }) => JSON.stringify(rest);
  if (keys.length === 1 && isLedgerMeta(before) && isLedgerMeta(after) && but(before) === but(after)) return changes;
  return { ...changes, [KEYS.ledger]: { chunked: true } };
}
