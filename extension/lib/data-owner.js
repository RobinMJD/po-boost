// Whose data this browser keeps (1.100). Two people can use one browser profile, one after the other: what PO Boost keeps
// (lists, drafts, notes, invoices, what waits to be written) is one person's, the owner's: the one Talentia names (its
// user ID) once their access is confirmed. Another person signed in to Talentia locks it: every PO Boost page starts
// again on the locked page (views/locked.js), which shows none of it, and the background does nothing. The owner signed in
// again unlocks it, nothing lost; the other person may delete it and start with theirs (lib/start-fresh.js).
//   KEYS.dataOwner  { origin, userId, name, at, vdocName }: Talentia's address, the person's ID and name there; their
//                   name in VDoc once confirmed (lib/vdoc/service.js).
//   KEYS.dataLock   { generation, locked, name, ownerless, at, lang }: `generation`, new at each lock, tells the tabs that
//                   read the data before it (lib/store.js guarded); `name`, who is signed in; `ownerless`, data of an
//                   earlier version that nobody can be told to own; `lang`, the locked page's language.
// Neither is synced nor in backups. The demo has neither.
import * as store from './store.js';

export const personId = (id) => String(id ?? '').trim().toLowerCase();
const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
export const isLocked = (lock) => isMap(lock) && lock.locked === true;

// Only what somebody with access to POs can have saved. An owner who only typed a draft before their access was given is
// not locked out of it; VDoc's data alone says nothing of Talentia's access.
const SAVED_KEYS = [store.KEYS.ledger, store.LEDGER_META, store.KEYS.listSnapshot, store.KEYS.listSnapshotFull, store.KEYS.history, store.KEYS.journals, store.KEYS.receipts, store.KEYS.people];
const filled = (v) => (Array.isArray(v) ? v.length > 0 : isMap(v) ? Object.keys(v).length > 0 : v != null && v !== '');
export const hasSavedData = (stored) => SAVED_KEYS.some((key) => filled(stored?.[key]));

// What Talentia naming the signed-in person changes. `id`: theirs; `allowed`: whether Talentia gives them access to POs
// (null: not asked, a session opened again); `saved`: whether this browser keeps data (hasSavedData).
//   'none'    nothing known, nothing changed      'same'    the owner            'locked'  locked already, and stays so
//   'set'     becomes the owner (and unlocks)     'unlock'  the owner is back    'lock'    another person: locks
export function decideOwner({ id, origin, allowed = null, owner, lock, saved = false }) {
  const who = personId(id);
  const locked = isLocked(lock);
  if (!who) return locked ? 'locked' : 'none';
  const known = personId(owner?.userId);
  if (known && owner.origin === origin) {
    if (known === who) return locked ? 'unlock' : 'same';
    return locked ? 'locked' : 'lock';
  }
  if (allowed === true) return 'set';
  if (locked) return 'locked';
  // Kept by an earlier version, which did not say whose it was.
  return allowed === false && !known && saved ? 'lock' : 'none';
}

// Told each time Talentia names the signed-in person ({ userId, name, allowed }). Resolves to whether this browser's data
// is theirs to use: false once locked. Read again alone before anything is written: two tabs may be told at once.
export async function checkOwner({ userId, name = '', allowed = null }, { origin }) {
  const { dataOwner, dataLock } = store.KEYS;
  const said = String(name || '').trim();
  const at = Date.now();
  const first = await store.getMany({ [dataOwner]: null, [dataLock]: null });
  const quick = decideOwner({ id: userId, origin, allowed, owner: first[dataOwner], lock: first[dataLock], saved: true });
  if (quick === 'none' || (quick === 'same' && (!said || said === first[dataOwner].name))) return true;
  if (quick === 'locked') return false;
  return store.alone(async (area) => {
    const stored = await area.get([dataOwner, dataLock, ...SAVED_KEYS]);
    const owner = isMap(stored[dataOwner]) ? stored[dataOwner] : null;
    const lock = isMap(stored[dataLock]) ? stored[dataLock] : null;
    const todo = decideOwner({ id: userId, origin, allowed, owner, lock, saved: hasSavedData(stored) });
    if (todo === 'locked') return false;
    if (todo === 'lock') {
      await area.set({ [dataLock]: { generation: globalThis.crypto.randomUUID(), locked: true, name: said, at, ...(owner?.userId ? {} : { ownerless: true }) } });
      return false;
    }
    const next = {};
    if (todo === 'set') {
      next[dataOwner] = { origin, userId: personId(userId), name: said, at };
    } else if (said && owner && said !== owner.name && todo !== 'none') next[dataOwner] = { ...owner, name: said };
    if (isLocked(lock) && (todo === 'set' || todo === 'unlock')) next[dataLock] = { generation: lock.generation, locked: false, at };
    if (Object.keys(next).length) await area.set(next);
    return true;
  });
}

// The owner's name in VDoc, kept once: the first that is known to be theirs, or the one the user says is (`said`).
// Resolves to the owner as stored then.
export async function confirmVdocName(name, { origin, said = false }) {
  const { dataOwner, dataLock } = store.KEYS;
  return store.alone(async (area) => {
    const stored = await area.get([dataOwner, dataLock]);
    const owner = stored[dataOwner];
    if (!personId(owner?.userId) || owner.origin !== origin || isLocked(stored[dataLock])) return owner ?? null;
    if (!name || owner.vdocName === name || (owner.vdocName && !said)) return owner;
    const next = { ...owner, vdocName: name };
    await area.set({ [dataOwner]: next });
    return next;
  });
}

// Whether this browser's data is known to be somebody's, for this Talentia.
export async function hasOwner({ origin }) {
  const owner = await store.get(store.KEYS.dataOwner, null);
  return !!personId(owner?.userId) && owner.origin === origin;
}

// The lock as stored, whatever area the page uses; null for none.
export async function readLock(area = globalThis.chrome?.storage?.local) {
  const lock = (await area?.get(store.KEYS.dataLock))?.[store.KEYS.dataLock];
  return isLocked(lock) ? lock : null;
}

// What a tab remembers for itself (sessionStorage: its filters, its open sections) goes with the data it was about, once
// deleted elsewhere: `generation`, the data's own (lib/store.js). `keep`: what it is still to say as it starts.
export const PAGE_GENERATION_KEY = 'poBoost.dataGeneration';
export function followGeneration(generation, { page = globalThis.sessionStorage, keep = [] } = {}) {
  try {
    const now = String(generation ?? '');
    const before = page.getItem(PAGE_GENERATION_KEY);
    if (before !== null && before !== now) {
      const kept = keep.map((key) => [key, page.getItem(key)]).filter(([, v]) => v !== null);
      page.clear();
      for (const [key, v] of kept) page.setItem(key, v);
    }
    page.setItem(PAGE_GENERATION_KEY, now);
  } catch { /* no page storage: nothing kept there */ }
}

// Once this tab knows of a lock, it asks Talentia and VDoc nothing more: the session is another person's. An answer already
// on its way is still read, so that what was sent is recorded for its owner.
export function requestGate(fetchImpl = (...args) => globalThis.fetch(...args)) {
  let shut = false;
  return {
    fetch: (...args) => (shut ? Promise.reject(new Error('Another person is signed in: PO Boost asks nothing more.')) : fetchImpl(...args)),
    shut: () => { shut = true; },
    get isShut() { return shut; },
  };
}
