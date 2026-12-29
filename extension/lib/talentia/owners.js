// PO owners in Talentia (1.66, lib/owner.js): read from a PO's texts, written there through PO Boost's shared notes' own
// paths (lib/talentia/service.js saveSharedNote, deleteSharedNote: one change per PO at a time across tabs, the PO's
// texts read again first and after), or kept in this browser only. The owners read are kept for the lists
// (KEYS.ownerCache), and a gentle background scan reads the owners of the POs whose Talentia row says they have texts:
// one PO at a time, in a window of its own (never a receipt's), at most SCAN.max per connection, stopped by a sign-out,
// without opening a PO's view when it can (scanTexts).
import { ownerNotesOf, ownerText, mergeOwners, localOwnersOf, ownerCacheOf, withCachedOwner, withLocalOwner, ownerScanQueue,
  canHoldOwnerText, scanRank, textsFlag, withOwnerReadAgain } from '../owner.js';
import { TEXT_ENTITY, COPY_TEXT_ENTITY, mergeNotes, byNewest, handLines } from '../shared-notes.js';
import { orderKey } from '../po-key.js';
import { TalentiaError, ErrorKind, readOnceMore } from './http.js';
import { listModeOf } from './service.js';
import { todayIso } from '../format.js';
import { knownName, splitName, formatName } from '../people.js';

export const SCAN = Object.freeze({ max: 40, startMs: 5000, gapMs: 1500, failures: 3, busyMs: 30000 });

// A text of PO Boost's that someone changed in Talentia is never replaced nor deleted without asking (1.98): thrown before
// anything is sent. `text`: that text, to give back as `accept` once the user agreed; `lines`: what to show of it.
export function changedByHand(order, note, added) {
  return Object.assign(new TalentiaError(ErrorKind.VALIDATION, `A text of PO ${order.number} was changed by hand in Talentia.`, { code: 'byHand', i18n: { key: 'err.textByHand', params: { po: order.number } } }),
    { text: note.text, lines: handLines(note.text, added) });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Errors after which the owner can be kept in this browser instead (ownerFallback): Talentia does not hold texts for
// the PO (in approval, no "Textes" offered), refused the text (no right: its page said so, or answered an error page),
// or showed something else than its texts. Never when what happened is not known (it may be kept), when the text
// changed meanwhile (read again first), when another tab is saving it, or once signed out.
export function ownerFallback(err) {
  if (!err) return false;
  if (err.outcome === 'unknown' || err.busy || ['changed', 'gone', 'byHand'].includes(err.code)) return false;
  if (err instanceof TalentiaError && [ErrorKind.SIGNED_OUT, ErrorKind.NETWORK, ErrorKind.TIMEOUT].includes(err.kind)) return false;
  return true;
}

// `service`: the TalentiaService; `store`: lib/store.js; `events`: told 'change' ({ keys: the poKeys whose owner may have
// changed, or null: all }), 'read' ({ key }: a PO's owner texts read, lastRead) and 'notes' ({ key, notes }: a PO's shared
// notes as read after an owner change);
// `onOwners(map)`: the owners' map (lib/owner.js mergeOwners) each time it changes; `busy()`: the user is sending
// something (the scan waits); `onTexts(order, notes, { partial })`: every read of a PO's texts, told on (1.70: its linked
// POs, lib/talentia/links.js).
export function createOwnership({ service, store, events, onOwners = () => {}, busy = () => false, scan: tune = {}, onTexts = () => {} }) {
  const SCAN_TUNE = { ...SCAN, ...tune };
  const { KEYS } = store;
  let local = {};
  let cache = {};
  let owners = {};
  let published = '{}';
  // What the latest read of each PO found (ownerNotesOf), in this page: its owner texts, verified or not.
  const found = new Map();
  // POs whose owner is being written in this page.
  const writing = new Set();

  function publish(keys = null) {
    owners = mergeOwners(local, cache);
    const text = JSON.stringify(owners);
    if (text === published) return;
    published = text;
    onOwners(owners);
    events?.dispatchEvent(new CustomEvent('change', { detail: { keys } }));
  }

  async function load() {
    local = localOwnersOf(await store.get(KEYS.owners, {}));
    cache = ownerCacheOf(await store.get(KEYS.ownerCache, {}));
    publish();
  }

  // Another tab (or this one) wrote them.
  function follow(changes) {
    let changed = false;
    if (changes[KEYS.owners]) {
      local = localOwnersOf(changes[KEYS.owners].newValue);
      changed = true;
    }
    if (changes[KEYS.ownerCache]) {
      cache = ownerCacheOf(changes[KEYS.ownerCache].newValue);
      changed = true;
    }
    if (changed) publish();
  }

  // `order`'s shared notes as read (a PO's page, the scan, a write): its owner texts found, the owner kept for the lists.
  async function read(order, notes) {
    const out = await ownerNotesOf(notes, order);
    const key = orderKey(order);
    found.set(key, out);
    // A text still listed cut (its form not read, lib/talentia/service.js readNotes) may be its owner text: no owner found
    // then proves nothing, and the owner known stays (1.67.0).
    const partial = !out.owner && (Array.isArray(notes) ? notes : []).some((n) => n?.cut);
    try { await onTexts(order, notes, { partial: (Array.isArray(notes) ? notes : []).some((n) => n?.cut) }); } catch { /* the owner first */ }
    const saved = await store.update(KEYS.ownerCache, (v) => (partial ? withOwnerReadAgain(v, order) : withCachedOwner(v, order, out.owner)) || v, {});
    cache = ownerCacheOf(saved);
    publish([key]);
    events?.dispatchEvent(new CustomEvent('read', { detail: { key } }));
    return out;
  }
  const lastRead = (order) => found.get(orderKey(order)) || null;

  // The user, as Talentia names them: who sets an owner.
  // Named "First LAST" as everywhere (lib/people.js), else as Talentia names them ("LAST First" turned round when clear).
  const me = () => {
    const login = String(service.state.requester || '').trim();
    const label = String(service.state.requesterLabel || '').trim();
    const split = label ? splitName(label) : null;
    return { login, name: knownName(login) || (split ? formatName(split) : label) };
  };

  async function setLocal(order, owner) {
    const by = me();
    const saved = await store.update(KEYS.owners, (v) => withLocalOwner(v, order, owner ? { ...owner, by: by.login ? by : null, on: todayIso() } : null), {});
    local = localOwnersOf(saved);
    publish([orderKey(order)]);
  }

  // `order`'s owner written in Talentia (`owner` { login, name }; null: its owner text deleted): its texts read first,
  // its owner text changed (the one that counts, else the newest one), or added; deleted when cleared. The owner kept in
  // this browser for it, if any, goes once Talentia holds one. Resolves to { notes (the PO's, read after), unchanged };
  // throws as saveSharedNote and deleteSharedNote do, or a VALIDATION error when Talentia holds no texts for the PO
  // (ownerFallback says when keeping it in this browser can be offered), or changedByHand's when that text was changed by
  // hand and is not the one the user agreed to replace (`accept`: its text).
  async function setTalentia(order, owner, { accept = null } = {}) {
    const key = orderKey(order);
    if (!canHoldOwnerText(order)) throw new TalentiaError(ErrorKind.VALIDATION, 'Talentia offers texts once the PO is approved.', { code: 'notApproved', i18n: { key: 'err.notesNone' } });
    if (writing.has(key)) throw new TalentiaError(ErrorKind.VALIDATION, `The owner of PO ${order.number} is being saved: try again in a moment.`, { busy: true, i18n: { key: 'err.noteBusy', params: { po: order.number } } });
    writing.add(key);
    try {
      const by = me();
      if (owner && !by.login) throw new TalentiaError(ErrorKind.SIGNED_OUT, 'Not connected', { i18n: { key: 'err.notConnected' } });
      const before = await service.sharedNotes(order);
      if (!before.available) throw new TalentiaError(ErrorKind.VALIDATION, `Talentia offers no texts for PO ${order.number}.`, { code: 'noTexts', i18n: { key: 'err.notesNone' } });
      const now = await read(order, before.notes);
      const target = now.note || now.texts[0]?.note || null;
      const hand = target ? now.texts.find((x) => x.note === target && !x.verified) : null;
      if (hand && !target.cut && target.text !== accept) throw changedByHand(order, target, hand.added);
      let out;
      if (!owner) {
        if (!target) return { notes: before.notes, unchanged: true };
        out = await service.deleteSharedNote(order, target);
      } else {
        const sent = await ownerText(order, { ...owner, by, on: todayIso() });
        out = await service.saveSharedNote(order, { note: target, ...sent });
      }
      await read(order, out.notes);
      events?.dispatchEvent(new CustomEvent('notes', { detail: { key, notes: out.notes } }));
      if (local[key]) await setLocal(order, null);
      return { notes: out.notes, unchanged: !!out.unchanged || !!out.already };
    } catch (err) {
      // What Talentia holds now, when the error read it: the owner follows it.
      if (Array.isArray(err?.notes)) {
        await read(order, err.notes).catch(() => {});
        events?.dispatchEvent(new CustomEvent('notes', { detail: { key, notes: err.notes } }));
      }
      throw err;
    } finally {
      writing.delete(key);
    }
  }

  // The owner texts of `order` but the one that counts (a race between two users, or texts edited by hand), deleted
  // once the user asked, one at a time, each read again first. Those changed by hand go only when the user saw them
  // (`accept`: their texts). Resolves to how many went.
  async function cleanUp(order, { accept = [] } = {}) {
    const key = orderKey(order);
    if (writing.has(key)) return 0;
    writing.add(key);
    let gone = 0;
    try {
      const before = await service.sharedNotes(order);
      if (!before.available) return 0;
      let now = await read(order, before.notes);
      const byHand = new Set(now.texts.filter((x) => !x.verified && !accept.includes(x.note.text)).map((x) => x.note));
      for (const note of now.others.filter((x) => !byHand.has(x))) {
        const out = await service.deleteSharedNote(order, note);
        now = await read(order, out.notes);
        events?.dispatchEvent(new CustomEvent('notes', { detail: { key, notes: out.notes } }));
        if (!out.already) gone += 1;
      }
      return gone;
    } finally {
      writing.delete(key);
    }
  }

  // ---------------------------------------------------------------- the background scan

  let timer = null;
  let running = null;
  let again = false;
  let generation = -1;
  let scanned = 0;
  let failures = 0;
  let session = null;
  let sessionMode = null;
  let tried = new Set();
  let stopped = false;

  // Talentia's lists as the service holds them: the usual ones, and its POs received in full or closed.
  const lists = () => [...(service.orders || []), ...(service.closedOrders?.company === service.scope ? service.closedOrders.orders || [] : [])];
  const modeOf = (o) => `${o.company || service.company}|${listModeOf(o) || 'usual'}`;

  // Whether a PO's texts are being written in some PO Boost tab (its Web Lock, lib/talentia/service.js withTexts).
  async function lockedKeys(orders) {
    const held = new Set(((await globalThis.navigator?.locks?.query?.())?.held || []).map((l) => l.name));
    return new Set(orders.filter((o) => held.has(`po-boost-texts:${o.company || service.company}:${o.id}`)).map(orderKey));
  }

  function schedule(ms = SCAN_TUNE.startMs) {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; run(); }, ms);
  }

  // The scan's read of a PO's texts. Opening a PO's view ("Visualiser") moves every text on the PO itself to its working
  // copy (README §7.8), which colleagues then find only from the view. When the row says the PO has texts, the scan reads
  // those on the PO itself first, from the receipts list's row action ("Textes", entityName=EngEngagementEntete), which
  // moves nothing; any found there: read in part (its working copy, which may hold older ones, is not read, so nothing
  // moves); an owner text found counts, none found proves nothing (the owner known stays). None there, or a row saying it
  // has none (Talentia's flag counts the texts on the PO itself only, observed 2026-12-09; 1.67: read too): its view is
  // opened, which moves nothing, and its working copy's texts read (read in part when Talentia offers no view or no
  // texts page there). Never a receipt page. { notes, complete }, null when Talentia offers no texts page on the PO.
  async function scanTexts(s, order, listed) {
    if (listed) await s.backToSearch();
    else await service.listedIn(s, order);
    let own = [];
    if (textsFlag(order) === true) {
      if (!(await s.openTexts(order))) return null;
      own = await service.readNotes(s, order, TEXT_ENTITY);
      if (own.length) return { notes: own, complete: false };
      await s.backToSearch();
    }
    // No view, or no texts page on it, offered: its working copy cannot be read, which proves nothing.
    if (!(await s.openView(order, { background: true })) || !(await s.openCopyTexts())) return { notes: own, complete: false };
    const copy = await service.readNotes(s, order, COPY_TEXT_ENTITY);
    return { notes: mergeNotes(own, copy).sort(byNewest), complete: true };
  }

  // Texts read in part (scanTexts): an owner text found is kept; none found leaves the owner known as it is.
  async function readPart(order, notes) {
    try { await onTexts(order, notes, { partial: true }); } catch { /* the owner first */ }
    const out = await ownerNotesOf(notes, order);
    const saved = await store.update(KEYS.ownerCache, (v) => (out.owner ? withCachedOwner(v, order, out.owner) : withOwnerReadAgain(v, order)) || v, {});
    cache = ownerCacheOf(saved);
    publish([orderKey(order)]);
  }

  async function readOne(order) {
    const key = modeOf(order);
    const listed = !!session && sessionMode === key;
    const got = await readOnceMore(async (s) => {
      const out = await scanTexts(s, order, s === session && listed);
      session = s;
      sessionMode = key;
      return out;
    }, () => service.openSession('ENRDE'), session);
    if (got?.complete) await read(order, got.notes);
    else if (got) await readPart(order, got.notes);
    else {
      // No texts page offered for it: no owner.
      const saved = await store.update(KEYS.ownerCache, (v) => withCachedOwner(v, order, null) || v, {});
      cache = ownerCacheOf(saved);
      publish([orderKey(order)]);
    }
  }

  function run() {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      if (service.state.status !== 'connected') return;
      if (generation !== service.generation) {
        generation = service.generation;
        scanned = 0;
        failures = 0;
        session = null;
        sessionMode = null;
        tried = new Set();
      }
      while (scanned < SCAN_TUNE.max && !stopped) {
        if (service.state.status !== 'connected' || generation !== service.generation) return;
        if (busy()) {
          schedule(SCAN_TUNE.busyMs);
          return;
        }
        const all = lists();
        const skip = new Set([...tried, ...writing, ...(await lockedKeys(all))]);
        const queue = ownerScanQueue(all, cache, { me: me().login, owners, skip });
        if (!queue.length) return;
        // The user's first; among them, one of the list the window shows already (no list read again).
        const rank = scanRank(queue[0], { me: me().login, owners });
        const order = queue.find((o) => scanRank(o, { me: me().login, owners }) === rank && session && modeOf(o) === sessionMode) || queue[0];
        tried.add(orderKey(order));
        scanned += 1;
        try {
          await readOne(order);
          failures = 0;
        } catch (err) {
          session = null;
          sessionMode = null;
          if (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT) {
            service.handleSignedOut(err);
            return;
          }
          failures += 1;
          if (failures >= SCAN_TUNE.failures) return;
        }
        await sleep(SCAN_TUNE.gapMs);
      }
    })().catch(() => {}).finally(() => {
      running = null;
      if (again) {
        again = false;
        schedule();
      }
    });
    return running;
  }

  return {
    load, follow, read, lastRead, setLocal, setTalentia, cleanUp,
    get owners() { return owners; },
    // Talentia's lists read: the scan begins a moment later (each new reading puts it off).
    scan: (ms) => schedule(ms),
    // The scan's work so far (tests): { scanned, running }.
    get scanning() { return { scanned, running: !!running }; },
    stop() { stopped = true; clearTimeout(timer); },
  };
}
