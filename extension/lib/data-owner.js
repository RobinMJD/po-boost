// Whose data this browser keeps (1.100). Two people can use one browser profile, one after the other: what PO Boost keeps
// (lists, drafts, notes, invoices, what waits to be written) is one person's, the owner's: the one Talentia names (its
// user ID) while nothing personal is saved yet, or, for what an earlier version left without saying whose, once their
// access to POs is confirmed. Another person signed in to Talentia locks it: every PO Boost page starts
// again on the locked page (views/locked.js), which shows none of it, and the background does nothing. The owner signed in
// again unlocks it, nothing lost; the other person may delete it and start with theirs (lib/start-fresh.js).
//   KEYS.dataOwner  { origin, userId, name, at, vdocName }: Talentia's address, the person's ID and name there; their
//                   name in VDoc once confirmed (lib/vdoc/service.js).
//   KEYS.dataLock   { generation, locked, name, ownerless, at, lang }: `generation`, new at each lock, tells the tabs that
//                   read the data before it (lib/store.js guarded); `name`, who is signed in; `ownerless`, data of an
//                   earlier version that nobody can be told to own; `lang`, the locked page's language.
// Neither is synced nor in backups. The demo has neither.
import * as store from './store.js';
import { hasSavedData } from './personal-data.js';

export const personId = (id) => String(id ?? '').trim().toLowerCase();
const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
export const isLocked = (lock) => isMap(lock) && lock.locked === true;

// What Talentia naming the signed-in person changes. `id`: theirs; `allowed`: whether Talentia gives them access to POs
// (null: not asked, a session opened again); `saved`: whether this browser keeps something personal (hasSavedData);
// `unlocks`: asked by the locked page, the only one that lifts a lock or names an owner under it.
//   'none'    nothing known, nothing changed      'same'    the owner            'locked'  locked already, and stays so
//   'set'     becomes the owner (and unlocks)     'unlock'  the owner is back    'lock'    another person: locks
export function decideOwner({ id, origin, allowed = null, owner, lock, saved = false, unlocks = false }) {
  const who = personId(id);
  const locked = isLocked(lock);
  if (!who) return locked ? 'locked' : 'none';
  if (locked && !unlocks) return 'locked';
  const known = personId(owner?.userId);
  if (known && owner.origin === origin) {
    if (known === who) return locked ? 'unlock' : 'same';
    // Even with nothing saved: what was typed a moment ago in one of their tabs may not be yet.
    return locked ? 'locked' : 'lock';
  }
  if (allowed === true) return 'set';
  if (locked) return 'locked';
  // Nothing personal yet: theirs from now on, even before they have access to POs, so that a draft they type then is.
  if (!saved) return 'set';
  // Kept by an earlier version, which did not say whose it was: theirs only with access to POs.
  return allowed === false && !known ? 'lock' : 'none';
}

// What is decided now about whose the data is, read before Talentia is asked who is signed in: an answer that comes after
// another decision changes nothing (checkOwner `since`).
const decisionOf = ({ [store.KEYS.dataOwner]: owner, [store.KEYS.dataLock]: lock, [store.GENERATION]: data }) => JSON.stringify([
  data ?? null, lock?.generation ?? null, isLocked(lock), owner?.origin ?? '', personId(owner?.userId),
]);
const DECISION_KEYS = [store.KEYS.dataOwner, store.KEYS.dataLock, store.GENERATION];
export const readDecision = async () => decisionOf(await globalThis.chrome.storage.local.get(DECISION_KEYS));

// Told each time Talentia names the signed-in person ({ userId, name, allowed }). Resolves to whether this browser's data
// is theirs to use: false once locked; 'again' when `since` is no longer what is decided (nothing changed: ask Talentia
// again). Read again alone before anything is written: two tabs may be told at once.
export async function checkOwner({ userId, name = '', allowed = null }, { origin, since, unlocks = false }) {
  const { dataOwner, dataLock } = store.KEYS;
  const said = String(name || '').trim();
  const at = Date.now();
  const first = await store.getMany({ [dataOwner]: null, [dataLock]: null });
  const quick = decideOwner({ id: userId, origin, allowed, owner: first[dataOwner], lock: first[dataLock], saved: true, unlocks });
  if (quick === 'same' && (!said || said === first[dataOwner].name)) return true;
  if (quick === 'locked') return false;
  return store.alone(async (area) => {
    const stored = await area.get(null);
    const owner = isMap(stored[dataOwner]) ? stored[dataOwner] : null;
    const lock = isMap(stored[dataLock]) ? stored[dataLock] : null;
    const todo = decideOwner({ id: userId, origin, allowed, owner, lock, saved: hasSavedData(stored), unlocks });
    if (todo === 'locked') return false;
    if (todo === 'none') return true;
    if (todo !== 'same' && since !== undefined && since !== decisionOf(stored)) return 'again';
    if (todo === 'lock') {
      await area.set({ [dataLock]: { generation: globalThis.crypto.randomUUID(), locked: true, name: said, at, ...(owner?.userId ? {} : { ownerless: true }) } });
      return false;
    }
    const next = {};
    if (todo === 'set') next[dataOwner] = { origin, userId: personId(userId), name: said, at };
    else if (said && said !== owner.name) next[dataOwner] = { ...owner, name: said };
    if (isLocked(lock)) next[dataLock] = { generation: lock.generation, locked: false, at };
    if (Object.keys(next).length) await area.set(next);
    return true;
  });
}

// The same, Talentia asked again (`ask` names the person) while another decision came before its answer: a few times,
// then false.
export async function askOwner(ask, options) {
  for (let tries = 0; tries < 5; tries++) {
    const since = await readDecision();
    const theirs = await checkOwner(await ask(), { ...options, since });
    if (theirs !== 'again') return theirs;
  }
  return false;
}

// The name in VDoc of `owner` (their ID), kept once: the first that is known to be theirs, or the one the user says is
// (`said`). `from`: the data the caller's page started with. Both checked alone with the write: a late answer, of a page
// opened for the last person, never names the next one. Resolves to the owner as stored then; null: not theirs, nothing written.
export async function confirmVdocName(name, { origin, owner: who, from, said = false }) {
  const { dataOwner } = store.KEYS;
  return store.alone(async (area) => {
    const stored = await area.get([dataOwner, ...store.MARK_KEYS]);
    const owner = stored[dataOwner];
    if (!personId(who) || personId(owner?.userId) !== personId(who) || owner.origin !== origin || !store.marksOurs(store.markOf(stored), from)) return null;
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
// deleted elsewhere: `generation`, the data's own (lib/store.js). `keep`: what it is still to say as it starts. Whether
// it was about other data than now.
const { PAGE_GENERATION_KEY } = store;
export function followGeneration(generation, { page = globalThis.sessionStorage, keep = [] } = {}) {
  try {
    const now = String(generation ?? '');
    const before = page.getItem(PAGE_GENERATION_KEY);
    const changed = before !== null && before !== now;
    if (changed) store.clearTab(keep, page);
    page.setItem(PAGE_GENERATION_KEY, now);
    return changed;
  } catch {
    return false; // no page storage: nothing kept there
  }
}

// Each request to Talentia and VDoc starts only while the data is still this tab's (store.whileOurs), the lock told to it
// yet or not: the session may be another person's. The answer is not waited for in there, and one already on its way is
// still read, so that what was sent is recorded for its owner. Once this tab knows of a lock (`shut`), nothing more is asked.
// What must leave as the page closes (`keepalive`: a receipt page left, engde.js abandonReceipt) can wait for no check.
// Never called from inside store.alone or store.whileOurs: it would wait for itself.
// A request with its own last check (`beforeSend`, lib/talentia/http.js) has it made in there, right before it starts,
// after `ownerTold(owner)`: whose data it is as stored now, which another tab may have written since this one was told.
export function requestGate(fetchImpl = (...args) => globalThis.fetch(...args), ownerTold = null) {
  let shut = false;
  const start = (args) => {
    if (shut) throw new store.StaleDataError();
    args[1]?.beforeSend?.();
    const answer = fetchImpl(...args);
    answer.catch(() => {}); // awaited below, once out of the lock
    return { answer };
  };
  const { dataOwner } = store.KEYS;
  const checked = (args) => {
    if (!ownerTold || !args[1]?.beforeSend) return store.whileOurs(() => start(args));
    let owner;
    return store.whileOurs(() => {
      ownerTold(owner);
      return start(args);
    }, undefined, async (keys) => {
      const kept = await globalThis.chrome.storage.local.get([...keys, dataOwner]);
      owner = kept[dataOwner];
      return kept;
    });
  };
  return {
    fetch: async (...args) => (await (args[1]?.keepalive ? start(args) : checked(args))).answer,
    shut: () => { shut = true; },
    get isShut() { return shut; },
  };
}
