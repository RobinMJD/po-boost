// POs' attributes in Talentia (1.97, lib/po-attributes.js): read from their texts whenever PO Boost reads them (a PO's
// page, the background owner scan, a write: lib/talentia/owners.js onTexts) or asked for many POs (readMany), and written
// there through the shared notes' own paths (lib/talentia/service.js saveSharedNote, deleteSharedNote: the PO's texts read
// again before and after each change, one change per PO at a time across tabs). What a user changes is merged with what
// Talentia holds at that moment: another attribute changed meanwhile by someone else is kept, the same one is asked about.
// A PO Talentia holds no texts for yet (in approval) keeps its changes in this browser until it does.
import {
  AttributesError, attributeNotesOf, attributeTexts, attributeCacheOf, withCachedAttributes, mergeChanges, valuesOf, waitingOf, withWaiting,
  settleWaiting, knownAttributes, seenAttributes, newSetId, setTime, withChanges,
} from '../po-attributes.js';
import { allAttributes, ownAttributesOf } from '../attribute-defs.js';
import { canHoldOwnerText } from '../owner.js';
import { ownerFallback } from './owners.js';
import { TalentiaError, ErrorKind, readOnceMore } from './http.js';
import { listModeOf } from './service.js';
import { RETRY_REFUSED_MS } from './links.js';
import { sameNote, handLines } from '../shared-notes.js';
import { todayIso } from '../format.js';
import { forOrigin, madeByOther, mayWrite, originOf, withKnownOrigin } from '../waiting.js';
import { poKey } from '../po-key.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const signedOut = (err) => err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT;
const isCut = (notes) => (notes || []).some((n) => n?.cut);
// How many times a change is merged again when someone keeps changing the same PO meanwhile, and how many reads failing in
// a row end a long read.
const TURNS = 4;
const FAILURES = 3;
// Texts of a set that is not whole, written less than this long ago: someone may still be writing it, left alone.
const BEING_WRITTEN_MS = 10 * 60 * 1000;

// `service`: the TalentiaService; `store`: lib/store.js; `events`: told 'change' (attributes known changed) and 'notes'
// ({ key, notes }: a PO's texts as read after a write); `busy()`: something is being sent (waiting changes wait); `me()`:
// the user ({ login, name }); `org()`: the organization's attributes; `alsoRead(order, notes)`: texts read here, told to
// the owners and the linked POs (which tells them back: read).
export function createAttributes({ service, store, events = null, busy = () => false, me = () => ({ login: '', name: '' }), org = () => null, alsoRead = null, retryMs = RETRY_REFUSED_MS }) {
  const { KEYS } = store;
  const origin = originOf(service.baseUrl);
  // What waits here for this Talentia.
  const waitingHere = (stored) => forOrigin(waitingOf(stored), origin);
  let cache = {};
  let waiting = {};
  let own = [];
  let defs = null;
  let seen = null;
  const writing = new Set();
  // The last texts read: told by the owners and the links too, taken once.
  let last = null;
  const keyOf = (order) => poKey(order?.company || service.company, order?.number);
  // `detail.same`: nothing to draw again, only when something was read (F19, as links.js does).
  let said = '';
  const tell = () => {
    const names = seenAttributes(cache, waiting);
    if (JSON.stringify(names) !== JSON.stringify(seen)) { seen = names; defs = null; }
    const now = JSON.stringify([cache, waiting, own, org()], (k, v) => (k === 'readAt' ? undefined : v));
    const same = now === said;
    said = now;
    events?.dispatchEvent(new CustomEvent('change', { detail: { same } }));
  };

  // When each PO was last read in full here: shown even when the unchanged texts were not stored again.
  const readTimes = new Map();
  const cacheOf = (stored) => {
    const all = attributeCacheOf(stored);
    for (const [k, at] of readTimes) if (all[k] && all[k].readAt < at) all[k].readAt = at;
    return all;
  };

  // `since()`: since when what waits without saying for which Talentia is this one's (lib/waiting.js ledgerSince).
  async function load({ since = async () => Infinity } = {}) {
    cache = cacheOf(await store.get(KEYS.attributeCache, {}));
    waiting = waitingHere(await store.get(KEYS.attributeWaiting, {}));
    if (Object.values(waiting).some((w) => !w.origin)) {
      const known = { origin, since: await since() };
      waiting = waitingHere(await store.update(KEYS.attributeWaiting, (v) => withKnownOrigin(waitingOf(v), known), {}));
    }
    own = ownAttributesOf(await store.get(KEYS.attributeDefs, []));
    defs = null;
    tell();
  }
  function follow(changes) {
    let changed = false;
    if (changes[KEYS.attributeCache]) { cache = cacheOf(changes[KEYS.attributeCache].newValue); changed = true; }
    if (changes[KEYS.attributeWaiting]) { waiting = waitingHere(changes[KEYS.attributeWaiting].newValue); changed = true; }
    if (changes[KEYS.attributeDefs]) { own = ownAttributesOf(changes[KEYS.attributeDefs].newValue); defs = null; changed = true; }
    if (changed) tell();
  }
  const definitions = () => (defs ||= allAttributes({ org: org(), own, seen: seen || {} }));

  async function setOwn(fn) {
    own = ownAttributesOf(await store.update(KEYS.attributeDefs, (v) => fn(ownAttributesOf(v)), []));
    defs = null;
    tell();
  }
  async function updateWaiting(fn) {
    waiting = waitingHere(await store.update(KEYS.attributeWaiting, (v) => fn(v), {}));
    tell();
  }

  // `order`'s texts as read (`partial`: not all of them): its attributes kept, and a waiting change they hold forgotten.
  async function read(order, notes, { partial = false } = {}) {
    if (!order?.number) return null;
    if (last && last.notes === notes && last.key === keyOf(order)) return last.found;
    const some = partial || isCut(notes);
    const at = { ...order, company: order.company || service.company };
    const found = await attributeNotesOf(notes, at);
    const stored = await store.update(KEYS.attributeCache, (v) => withCachedAttributes(v, at, found, { partial: some }), {});
    const key = keyOf(order);
    if (!some && !found.unread) readTimes.set(key, Date.now());
    cache = cacheOf(stored);
    if (waiting[key] && found.state === 'ok') await updateWaiting((v) => settleWaiting(v, key, found.entries));
    else tell();
    last = { key, notes, found };
    return found;
  }
  async function took(order, notes) {
    const found = await read(order, notes);
    alsoRead?.(order, notes);
    events?.dispatchEvent(new CustomEvent('notes', { detail: { key: keyOf(order), notes } }));
    return found;
  }

  // `order`'s attribute texts someone changed by hand, as last read in this page: { texts, lines } (what to show of them
  // before they are replaced: `texts` is then change's `accept`), or null.
  const byHand = (order) => (last?.key === keyOf(order) && last.found.texts.length
    ? { texts: last.found.texts.map((x) => x.text), lines: last.found.texts.flatMap((x) => handLines(x.text, x.added)) } : null);

  // Lists hold a PO as its page shows it.
  const lists = () => [...(service.orders || []), ...(service.closedOrders?.company === service.scope ? service.closedOrders.orders || [] : [])];
  const listed = (key) => lists().find((o) => keyOf(o) === key) || null;

  // ---------------------------------------------------------------- one PO written

  const noteNow = (notes, note) => notes.find((n) => sameNote(n, note)) || null;
  // The set `id` among `notes`, as attributeNotesOf reads it when nothing else is there.
  const setAmong = (found, id, notes, order) => {
    const ids = new Set([...(found.set === id ? found.notes : []), ...found.others.filter((x) => x.set === id).map((x) => x.note)].map((n) => n.id));
    return attributeNotesOf(notes.filter((n) => ids.has(n.id)), order);
  };
  // The newest whole set someone else wrote since `known` (the sets there before), other than `mine`.
  async function foreignSet(notes, order, known, mine) {
    const found = await attributeNotesOf(notes, order);
    const ids = [...new Set([found.set, ...found.others.map((x) => x.set)])].filter((id) => id && id !== mine && !known.has(id)).sort((a, b) => setTime(b) - setTime(a));
    for (const id of ids) {
      const set = await setAmong(found, id, notes, order);
      if (set.state === 'ok') return set;
    }
    return null;
  }

  // Deletes the texts `old`, each as it was read, those someone changed meanwhile left; resolves to { notes (the PO's now),
  // left (how many stayed), error (why the last one did) }. One whose answer is not known ends it.
  async function deleteTexts(order, notes, old) {
    let now = notes;
    let left = 0;
    let error = null;
    for (const note of old) {
      const current = noteNow(now, note);
      if (!current) continue;
      try {
        now = (await service.deleteSharedNote(order, current)).notes;
      } catch (err) {
        if (signedOut(err)) throw err;
        if (Array.isArray(err?.notes)) now = err.notes;
        if (err?.code === 'changed' || err?.code === 'gone') continue;
        left += 1;
        error = err;
        if (err?.outcome === 'unknown') break;
      }
    }
    return { notes: now, left, error };
  }

  // Writes `texts` on `order`: in place of `old` when both are one text, else beside it, the old ones deleted once every new
  // one is read back (`whole(notes)`). Resolves to { notes, left }; throws as saveSharedNote does, after taking back the new texts
  // already written when Talentia refused one (never when the answer to one is not known).
  async function writeTexts(order, notes, texts, old, whole) {
    if (texts.length === 1 && old.length <= 1) {
      const out = await service.saveSharedNote(order, { note: old[0] || null, ...texts[0] });
      return { notes: out.notes, left: 0 };
    }
    let now = notes;
    const wrote = [];
    for (const text of texts) {
      try {
        const out = await service.saveSharedNote(order, { note: null, ...text });
        wrote.push(out.note);
        now = out.notes;
      } catch (err) {
        if (!signedOut(err) && err?.outcome !== 'unknown' && wrote.length) {
          const back = await deleteTexts(order, Array.isArray(err?.notes) ? err.notes : now, wrote);
          err.notes = back.notes;
        }
        throw err;
      }
    }
    if (!(await whole(now))) throw Object.assign(new AttributesError('notKept', { po: order.number }), { notes: now });
    return deleteTexts(order, now, old);
  }

  // `changes` ({ key: { kind, name, value } }) made to `order`'s attributes in Talentia. `base`: the values the user saw
  // ({ key: value }, null: none read). `accept`: the user agreed to save although a text of them is missing or was changed
  // by hand (`true`, or the texts shown: byHand). Resolves to { state: 'saved' | 'unchanged', found (attributeNotesOf), notes, left }.
  // Throws an AttributesError: 'conflict' (`conflicts`: someone changed the same attributes; the user's other changes are
  // saved: nothing of the two is lost while they choose), 'unsure' (`found`), 'partial', 'notKept' (`found`: Talentia holds
  // something else than what was saved), 'moving' (someone keeps changing it); or as saveSharedNote does (outcome
  // 'refused', 'unknown': never sent again here).
  async function save(order, changes, { base = null, accept = false } = {}) {
    const key = keyOf(order);
    const at = { ...order, company: order.company || service.company };
    if (!Object.keys(changes || {}).length) return { state: 'unchanged' };
    if (!canHoldOwnerText(order)) throw new TalentiaError(ErrorKind.VALIDATION, 'Talentia offers texts once the PO is approved.', { code: 'notApproved', i18n: { key: 'err.notesNone' } });
    if (writing.has(key)) throw new TalentiaError(ErrorKind.VALIDATION, `The attributes of PO ${order.number} are being saved: try again in a moment.`, { busy: true, i18n: { key: 'err.noteBusy', params: { po: order.number } } });
    const by = me();
    if (!by.login) throw new TalentiaError(ErrorKind.SIGNED_OUT, 'Not connected', { i18n: { key: 'err.notConnected' } });
    writing.add(key);
    let notes = null;
    try {
      const before = await service.sharedNotes(order);
      if (!before.available) throw new TalentiaError(ErrorKind.VALIDATION, `Talentia offers no texts for PO ${order.number}.`, { code: 'noTexts', i18n: { key: 'err.notesNone' } });
      notes = before.notes;
      let found = await took(order, notes);
      let seenBase = base;
      let mine = '';
      let mineNotes = [];
      let conflicts = [];
      // What is still to write: an attribute someone else changed is the user's to choose, not written.
      let todo = changes;
      let left = 0;
      // Sets there before this change was written: only one written since is someone else's change made meanwhile.
      let known = new Set([found.set, ...found.others.map((x) => x.set)]);
      let theirs = found;
      let wrote = false;
      // The texts changed by hand the user agreed to replace: those shown, else those there now, not one changed since.
      const agreed = new Set(Array.isArray(accept) ? accept : accept ? found.texts.map((x) => x.text) : []);
      for (let turn = 0; ; turn += 1) {
        if (turn >= TURNS) throw new AttributesError('moving', { po: order.number });
        if (theirs.unread || (theirs.state === 'none' && isCut(notes))) throw new AttributesError('partial', { po: order.number });
        if (['incomplete', 'unverified'].includes(theirs.state) && (!accept || theirs.texts.some((x) => !agreed.has(x.text)))) throw Object.assign(new AttributesError('unsure', { po: order.number }), { found: theirs });
        const merged = mergeChanges(theirs.entries, todo, seenBase);
        conflicts = [...conflicts, ...merged.conflicts];
        if (conflicts.length) todo = Object.fromEntries(Object.entries(changes).filter(([k]) => !conflicts.some((c) => c.key === k)));
        const same = !merged.changed && theirs.state !== 'incomplete' && theirs.state !== 'unverified';
        // Nothing of the user's left to write, and nothing of theirs beside a set of ours.
        if (same && !mine) break;
        // What an interrupted write left goes with the text replaced: verified (or the user agreed), and not being written.
        const { others } = await attributeNotesOf(notes, at);
        const goes = (x) => x.set === mine || ((x.verified || accept) && (x.set === theirs.set || Date.now() - setTime(x.set) > BEING_WRITTEN_MS));
        const old = [...new Map([...theirs.notes, ...others.filter(goes).map((x) => x.note), ...(mine ? mineNotes : [])].map((n) => [n.id, n])).values()];
        let out;
        try {
          if (!merged.entries.length) {
            out = await deleteTexts(order, notes, old);
            if (out.left) throw out.error;
            mine = '';
          } else {
            const set = newSetId({ after: [...known, mine].reduce((a, b) => (setTime(b) > setTime(a) ? b : a), '') });
            const { texts } = await attributeTexts(at, { entries: merged.entries, by, on: todayIso(), set });
            out = await writeTexts(order, notes, texts, old, async (now) => (await setAmong(await attributeNotesOf(now, at), set, now, at)).state === 'ok');
            mine = set;
            mineNotes = (await setAmong(await attributeNotesOf(out.notes, at), set, out.notes, at)).notes;
          }
          wrote = true;
        } catch (err) {
          // Someone changed or deleted the text between the read and the write: nothing was sent, read and merged again.
          if (!['changed', 'gone'].includes(err?.code) || err.outcome) throw err;
          const again = await service.sharedNotes(order);
          if (!again.available) throw err;
          notes = again.notes;
          found = await took(order, notes);
          theirs = found;
          known = new Set([found.set, ...found.others.map((x) => x.set)]);
          continue;
        }
        notes = out.notes;
        left = out.left;
        const other = await foreignSet(notes, at, known, mine);
        if (!other) break;
        // Written by someone else in the moment between: theirs and ours merged, from what both started from.
        seenBase = valuesOf(theirs.entries);
        known = new Set([...known, mine]);
        theirs = other;
      }
      found = wrote ? await took(order, notes) : found;
      const held = valuesOf(found.entries);
      if (conflicts.length) throw Object.assign(new AttributesError('conflict', { po: order.number }), { conflicts: conflicts.map((c) => ({ ...c, theirs: held[c.key] || '' })), others: Object.keys(todo).length, found, notes });
      if (!wrote) return { state: 'unchanged', found, notes, left: 0 };
      const kept = ['ok', 'none'].includes(found.state) && Object.entries(todo).every(([k, c]) => (held[k] || '') === c.value);
      if (!kept) throw Object.assign(new AttributesError('notKept', { po: order.number }), { found, notes });
      return { state: 'saved', found, notes, left };
    } catch (err) {
      if (Array.isArray(err?.notes) && err.notes !== notes) await took(order, err.notes).catch(() => {});
      throw err;
    } finally {
      writing.delete(key);
    }
  }

  // ---------------------------------------------------------------- changes waiting

  // `changes` kept in this browser for `order`, written once Talentia holds texts for it. `chosen`: the user chose between
  // two values, `base` being what Talentia holds.
  const wait = (order, changes, { base = null, state = 'approval', error = '', chosen = false } = {}) => {
    const by = me();
    return updateWaiting((v) => withWaiting(v, { ...order, company: order.company || service.company }, changes, { base, by: by.login ? by : null, state, error, chosen, origin }));
  };
  // `keys`: only these attributes (all when none given).
  const cancel = (order, keys = null) => updateWaiting((v) => {
    const all = waitingOf(v);
    const key = keyOf(order);
    if (!all[key]) return all;
    if (keys) for (const k of keys) delete all[key].changes[k];
    if (!keys || !Object.keys(all[key].changes).length) delete all[key];
    return all;
  });
  // A change of the user's: written now, or kept waiting when Talentia holds no texts for the PO yet. What already waited
  // for it goes with it. Resolves to { state: 'saved' | 'unchanged' | 'waiting' }; throws as save does.
  async function change(order, changes, { base = null, accept = false, chosen = false } = {}) {
    const key = keyOf(order);
    if (!canHoldOwnerText(order)) {
      await wait(order, changes, { base, chosen });
      return { state: 'waiting' };
    }
    const w = waiting[key];
    if (!w) {
      try {
        return await save(order, changes, { base, accept });
      } catch (err) {
        // Sent, its answer not known: kept as such, never sent again unless the user asks; a later read settles it.
        if (err?.outcome === 'unknown') await wait(order, changes, { base, state: 'unknown', error: String(err?.i18n?.key || '') }).catch(() => {});
        throw err;
      }
    }
    await wait(order, changes, { base, state: w.state === 'unknown' ? 'unknown' : 'later', chosen });
    const now = waiting[key];
    try {
      const out = await save(order, now.changes, { base: now.base, accept });
      await updateWaiting((v) => settleWaiting(v, key, out.found.entries));
      return out;
    } catch (err) {
      await noteFailure(key, err);
      throw err;
    }
  }

  // 'conflict': the user has something to look at before it is tried again.
  const stateAfter = (err) => (err?.outcome === 'unknown' ? 'unknown'
    : err instanceof AttributesError && ['conflict', 'notKept', 'unsure'].includes(err.code) ? 'conflict' : !(err instanceof AttributesError) && ownerFallback(err) && err?.code !== 'noTexts' ? 'refused' : 'later');
  const noteFailure = (key, err) => updateWaiting((v) => {
    const all = waitingOf(v);
    if (all[key]) all[key] = { ...all[key], state: stateAfter(err), error: String(err?.i18n?.key || err?.code || 'failed'), triedAt: Date.now() };
    return all;
  }).catch(() => {});

  // Writes, one PO at a time, what waits for POs Talentia can now hold texts for. Not again by itself: a change whose answer
  // is not known (never sent twice), one the user has to choose about, and one refused less than a day ago. `keys`: only
  // these POs, asked for by the user (all of them tried). Never one another user made, or for a Talentia not known (1.98).
  let chain = Promise.resolve();
  function flush(keys = null) {
    const run = chain.then(async () => {
      if (service.state.status !== 'connected') return;
      for (const key of keys || Object.keys(waiting)) {
        if (busy()) await sleep(2000);
        if (busy() || service.state.status !== 'connected') return;
        const w = waiting[key];
        if (!w || (!keys && (['conflict', 'unknown'].includes(w.state) || (w.state === 'refused' && Date.now() - w.triedAt < retryMs)))) continue;
        const order = listed(key);
        if (!order || !canHoldOwnerText(order) || writing.has(key) || !mayWrite(w, { origin, user: me() })) continue;
        try {
          const out = await save(order, w.changes, { base: w.base });
          await updateWaiting((v) => settleWaiting(v, key, out.found.entries));
        } catch (err) {
          if (signedOut(err)) {
            service.handleSignedOut?.(err);
            return;
          }
          await noteFailure(key, err);
        }
      }
    });
    chain = run.catch(() => {});
    return run;
  }

  // ---------------------------------------------------------------- many POs read

  // The texts of `orders` read one PO after another, in a window of its own that keeps Talentia's list open: every text of
  // each (a PO's view is opened, as its page in PO Boost does). `stopped()`: asked between two POs. `onRead({ order, ok,
  // error })` after each. Resolves to { read, failed, stopped, error } (`error`: what ended it early).
  async function readMany(orders, { stopped = () => false, onRead = () => {} } = {}) {
    let session = null;
    let mode = null;
    let inARow = 0;
    const out = { read: 0, failed: 0, stopped: false, error: null };
    // Grouped by the Talentia list that holds them: no list opened again for each.
    const modeOf = (o) => `${o.company || service.company}|${listModeOf(o) || 'usual'}`;
    const rank = new Map();
    for (const o of orders) if (!rank.has(modeOf(o))) rank.set(modeOf(o), rank.size);
    for (const order of [...orders].sort((a, b) => rank.get(modeOf(a)) - rank.get(modeOf(b)))) {
      if (stopped()) { out.stopped = true; break; }
      if (service.state.status !== 'connected') { out.error = new TalentiaError(ErrorKind.SIGNED_OUT, 'Not connected', { i18n: { key: 'err.notConnected' } }); break; }
      const wanted = modeOf(order);
      try {
        const notes = await readOnceMore(async (s) => {
          const got = await service.textsOf(s, order, { listed: s === session && mode === wanted });
          session = s;
          mode = wanted;
          return got;
        }, () => service.openSession('ENRDE'), session);
        // Its attributes first, then its owner and its links (which tell them again: nothing changes).
        await read(order, notes || []);
        if (notes) await alsoRead?.(order, notes);
        out.read += 1;
        inARow = 0;
        onRead({ order, ok: true });
      } catch (err) {
        session = null;
        mode = null;
        if (signedOut(err)) {
          service.handleSignedOut?.(err);
          out.error = err;
          break;
        }
        out.failed += 1;
        inARow += 1;
        onRead({ order, ok: false, error: err });
        if (inARow >= FAILURES) { out.error = err; break; }
      }
    }
    return out;
  }

  // Whether Talentia can be asked for `order`'s attributes: it lists it, and holds texts for it.
  const canRead = (order) => canHoldOwnerText(order);
  // Who made what waits for the PO `key`, when that is not the user connected: it waits for them.
  const waitingFor = (key) => (madeByOther(waiting[key], me()) ? waiting[key].by : null);
  // `order`'s attributes as known: as knownAttributes, its state 'approval' for a PO Talentia holds no texts for yet.
  function of(order) {
    const out = knownAttributes(keyOf(order), { cache, waiting });
    return out.state === 'unread' && order?.source === 'entry' ? { ...out, state: 'approval' } : out;
  }

  return {
    load, follow, read, save, change, wait, cancel, flush, readMany, canRead, of, keyOf, listed, byHand, waitingFor,
    // The user's own attributes: added, renamed or forgotten here only; the POs that hold them keep them.
    addOwn: (def) => setOwn((list) => [...list, def]),
    changeOwn: (key, patch) => setOwn((list) => list.map((d) => (d.key === key ? { ...d, ...patch, key: d.key } : d))),
    removeOwn: (key) => setOwn((list) => list.filter((d) => d.key !== key)),
    settingsChanged() { defs = null; tell(); },
    get defs() { return definitions(); },
    get own() { return own; },
    get cache() { return cache; },
    get waiting() { return waiting; },
  };
}
export { AttributesError, withChanges };
