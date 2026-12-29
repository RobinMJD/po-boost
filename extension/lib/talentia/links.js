// Linked POs in Talentia (1.70, lib/po-links.js): each PO's links read from its texts as PO Boost reads them anyway (its
// page, the background owner scan, a write: lib/talentia/owners.js onTexts), kept for the pages (KEYS.linkCache); a link
// made or removed here waits in this browser for each of its two POs (KEYS.linkPending) and is written in that PO's text
// as soon as Talentia holds texts for it (approved; read before and after, one change per PO across tabs: lib/talentia/
// service.js saveSharedNote, deleteSharedNote), at once, after Talentia's lists are read, or as its page opens.
import {
  linkNotesOf, linksText, linkCacheOf, withCachedLinks, pendingOf, withPendingChange, applyPending, sameLinks, linkGraph, refOf, refKey, refsOf,
  wouldLoop, LinksError, MAX_LINKS, RELATIONS, linksForSnapshot,
} from '../po-links.js';
import { canHoldOwnerText, OWNER_RESCAN_MS } from '../owner.js';
import { ownerFallback, changedByHand } from './owners.js';
import { TalentiaError, ErrorKind } from './http.js';
import { todayIso } from '../format.js';
import { forOrigin, madeByOther, mayWrite, originOf, withKnownOrigin } from '../waiting.js';
import { poKey } from '../po-key.js';

// A refused write (no right on the PO's texts) is tried again after this; others at the next chance.
export const RETRY_REFUSED_MS = 24 * 3600 * 1000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// `service`: the TalentiaService; `store`: lib/store.js; `events`: told 'change' (links known changed) and 'notes'
// ({ key, notes }: a PO's texts as read after a write); `busy()`: something is being sent (writes wait); `me()`: the user
// ({ login, name }); `alsoRead(order, notes)`: texts read here, told to the owners too.
export function createLinks({ service, store, events = null, busy = () => false, me = () => ({ login: '', name: '' }), alsoRead = null }) {
  const { KEYS } = store;
  const origin = originOf(service.baseUrl);
  // What waits here for this Talentia.
  const waitingHere = (stored) => forOrigin(pendingOf(stored), origin);
  let cache = {};
  let pending = {};
  let graph = null;
  const writing = new Set();
  // The links texts changed by hand in Talentia that a change waits on, as last read in this page: key → { text, lines }.
  const byHand = new Map();
  // `same` (1.98): a PO's texts were read again and no PO's links changed: the lists need not be drawn again.
  let told = '';
  const tell = () => {
    graph = null;
    const now = JSON.stringify([Object.entries(cache).filter(([, e]) => e.record), pending], (k, v) => (k === 'readAt' ? undefined : v));
    const same = now === told;
    told = now;
    events?.dispatchEvent(new CustomEvent('change', { detail: { same } }));
  };

  // `since()`: since when what waits without saying for which Talentia is this one's (lib/waiting.js ledgerSince).
  async function load({ since = async () => Infinity } = {}) {
    cache = linkCacheOf(await store.get(KEYS.linkCache, {}));
    pending = waitingHere(await store.get(KEYS.linkPending, {}));
    if (Object.values(pending).some((p) => !p.origin)) {
      const known = { origin, since: await since() };
      pending = waitingHere(await store.update(KEYS.linkPending, (v) => withKnownOrigin(pendingOf(v), known), {}));
    }
    tell();
  }
  function follow(changes) {
    let changed = false;
    if (changes[KEYS.linkCache]) { cache = linkCacheOf(changes[KEYS.linkCache].newValue); changed = true; }
    if (changes[KEYS.linkPending]) { pending = waitingHere(changes[KEYS.linkPending].newValue); changed = true; }
    if (changed) tell();
  }

  // `order`'s texts as read (`partial`: some listed cut, their form not read): its links text found, kept.
  async function read(order, notes, { partial = false } = {}) {
    if (!order?.number) return null;
    const out = await linkNotesOf(notes, order);
    const saved = await store.update(KEYS.linkCache, (v) => withCachedLinks(v, order, out.links, { partial: partial && !out.links }), {});
    cache = linkCacheOf(saved);
    // A write whose answer was lost: this read says whether Talentia holds it.
    const key = refKey(refOf({ company: order.company || service.company, number: order.number }) || order);
    if (pending[key]?.unknownAt && !(partial && !out.links)) pending = waitingHere(await store.update(KEYS.linkPending, (v) => settled(v, key, out.links), {}));
    tell();
    return out;
  }

  const lists = () => [...(service.orders || []), ...(service.closedOrders?.company === service.scope ? service.closedOrders.orders || [] : [])];
  const listed = (ref) => lists().find((o) => o.number === ref.number && (o.company || service.company) === ref.company) || null;
  const graphNow = () => (graph ||= linkGraph({ cache, pending }));
  // A PO's links as PO Boost knows them now: its text's, its changes waiting applied.
  const linksOf = (ref) => applyPending(cache[refKey(ref)]?.record || null, pending[refKey(ref)] || null);

  // `from` linked as previous of `to` (`on`), or that link removed (`on` false), on both POs: waiting in this browser,
  // then written where Talentia can hold it. Throws a LinksError (self, loop, too many).
  async function setLink(fromRaw, toRaw, on) {
    const from = refOf(fromRaw);
    const to = refOf(toRaw);
    if (!from || !to) throw new LinksError('ref');
    if (refKey(from) === refKey(to)) throw new LinksError('self', { po: from.number });
    if (on) {
      if (wouldLoop(from, to, graphNow())) throw new LinksError('loop', { from: from.number, to: to.number });
      for (const [ref, side, other] of [[from, 'next', to], [to, 'previous', from]]) {
        const now = linksOf(ref)[side];
        if (!now.some((x) => refKey(x) === refKey(other)) && now.length >= MAX_LINKS) throw new LinksError('tooMany', { po: ref.number, max: MAX_LINKS });
      }
    }
    const by = me();
    const saved = await store.update(KEYS.linkPending, (v) => {
      const a = withPendingChange(v, from, 'next', to, on, { by, origin });
      return withPendingChange(a, to, 'previous', from, on, { by, origin });
    }, {});
    pending = waitingHere(saved);
    tell();
    flush([from, to]).catch(() => {});
  }

  // What is left waiting for `key` once its text says `record`: each change done is forgotten.
  function settled(stored, key, record) {
    const all = pendingOf(stored);
    const p = all[key];
    if (!p) return all;
    const has = (side, r) => (record?.[side] || []).some((x) => refKey(x) === refKey(r));
    const add = Object.fromEntries(RELATIONS.map((side) => [side, p.add[side].filter((r) => !has(side, r))]));
    const remove = Object.fromEntries(RELATIONS.map((side) => [side, p.remove[side].filter((r) => has(side, r))]));
    if ([add, remove].some((x) => x.previous.length || x.next.length)) all[key] = { ...p, add, remove };
    else delete all[key];
    return all;
  }
  async function mark(key, patch) {
    const saved = await store.update(KEYS.linkPending, (v) => {
      const all = pendingOf(v);
      if (all[key]) all[key] = { ...all[key], ...patch(all[key]) };
      return all;
    }, {});
    pending = waitingHere(saved);
    tell();
  }

  // Writes what waits for `order` in its text: its texts read first, its links text changed (or added, or deleted once
  // empty), read again after. Resolves to 'written', 'unchanged', 'waiting' (Talentia holds no texts for it yet, or read
  // in part, or holding lines written by hand: `accept`, the text the user agreed to replace; or made by another user, or
  // for a Talentia not known), 'refused' or 'unknown' (its answer lost: never sent again by itself); throws on a sign-out.
  async function writeOne(order, { accept = null } = {}) {
    const key = poKey(order.company || service.company, order.number);
    const p = pending[key];
    if (!p || writing.has(key)) return 'unchanged';
    if (!mayWrite(p, { origin, user: me() })) return 'waiting';
    writing.add(key);
    try {
      const before = await service.sharedNotes(order);
      if (!before.available) {
        await mark(key, (x) => ({ error: 'notesNone', tries: x.tries + 1 }));
        return 'waiting';
      }
      alsoRead?.(order, before.notes);
      const found = await read(order, before.notes, { partial: before.notes.some((n) => n?.cut) });
      if (!found.links && before.notes.some((n) => n?.cut)) {
        await mark(key, (x) => ({ error: 'partial', tries: x.tries + 1 }));
        return 'waiting';
      }
      const base = found.links || null;
      const target = found.note || (found.links ? found.texts.find((x) => x.note.id === found.links.noteId)?.note : null) || null;
      const want = applyPending(base, p);
      if (sameLinks(want, base) && found.links?.verified) {
        const saved = await store.update(KEYS.linkPending, (v) => settled(v, key, base), {});
        pending = waitingHere(saved);
        tell();
        return 'unchanged';
      }
      const hand = target ? found.texts.find((x) => x.note === target && !x.verified) : null;
      if (hand && !target.cut && target.text !== accept) throw changedByHand(order, target, hand.parsed.added);
      byHand.delete(key);
      let out;
      if (!want.previous.length && !want.next.length) {
        out = target ? await service.deleteSharedNote(order, target) : { notes: before.notes };
      } else {
        const by = me();
        const sent = await linksText(order, { ...want, by: by.login ? by : p.by, on: todayIso() });
        out = await service.saveSharedNote(order, { note: target, ...sent });
      }
      alsoRead?.(order, out.notes);
      const now = await read(order, out.notes);
      events?.dispatchEvent(new CustomEvent('notes', { detail: { key, notes: out.notes } }));
      const saved = await store.update(KEYS.linkPending, (v) => settled(v, key, now.links), {});
      pending = waitingHere(saved);
      tell();
      return 'written';
    } catch (err) {
      const unknown = err?.outcome === 'unknown';
      if (unknown) await mark(key, (x) => ({ error: err?.i18n?.key || 'failed', tries: x.tries + 1, unknownAt: Date.now() })).catch(() => {});
      if (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT) throw err;
      if (Array.isArray(err?.notes)) await read(order, err.notes).catch(() => {});
      if (unknown) return pending[key] ? 'unknown' : 'written';
      if (err?.code === 'byHand') {
        byHand.set(key, { text: err.text, lines: err.lines });
        await mark(key, (x) => ({ error: 'byHand', tries: x.tries + 1 })).catch(() => {});
        return 'waiting';
      }
      const refused = ownerFallback(err) && !(err instanceof LinksError);
      await mark(key, (x) => ({ error: err?.i18n?.key || 'failed', tries: x.tries + 1, ...(refused ? { refusedAt: Date.now() } : {}) })).catch(() => {});
      return refused ? 'refused' : 'waiting';
    } finally {
      writing.delete(key);
    }
  }

  // Writes, one PO at a time, what waits for the POs `refs` (all those waiting when none given) that Talentia can hold
  // texts for now; a PO Talentia refused is tried again a day later, one whose answer was lost is only
  // read again. Never while something is being sent, nor signed out.
  let chain = Promise.resolve();
  function flush(refs = null) {
    const run = chain.then(async () => {
      if (service.state.status !== 'connected') return;
      const keys = refs ? refs.map((r) => refKey(refOf(r) || r)).filter((k) => pending[k]) : Object.keys(pending);
      for (const key of keys) {
        if (busy()) await sleep(2000);
        if (busy() || service.state.status !== 'connected') return;
        const p = pending[key];
        if (!p || (p.refusedAt && Date.now() - p.refusedAt < RETRY_REFUSED_MS && !refs)) continue;
        const i = key.lastIndexOf('|');
        const order = listed({ company: key.slice(0, i), number: key.slice(i + 1) });
        if (!order || !canHoldOwnerText(order)) continue;
        try {
          if (!p.unknownAt) await writeOne(order);
          else if (refs || !(cache[key]?.readAt > p.unknownAt)) await check([{ company: key.slice(0, i), number: key.slice(i + 1) }], { force: true });
        } catch (err) {
          service.handleSignedOut?.(err);
          return;
        }
      }
    });
    chain = run.catch(() => {});
    return run;
  }
  // What waits for `ref` written because the user asked (sent again after a lost answer, or in place of a text changed by
  // hand: `accept`, that text). Resolves as writeOne; throws on a sign-out.
  function writeNow(ref, { accept = null } = {}) {
    const order = listed(refOf(ref) || ref);
    const run = chain.then(() => (order && canHoldOwnerText(order) ? writeOne(order, { accept }) : 'waiting'));
    chain = run.catch(() => {});
    return run;
  }

  // The texts of the POs `refs` read when not read for OWNER_RESCAN_MS (a PO's Linked POs tab: whether the other side
  // says the link), one at a time, those Talentia's lists hold and can hold texts for. Resolves to how many were read.
  // `force` (1.83, a PO's page's Refresh): however lately they were read.
  async function check(refs, { force = false } = {}) {
    let n = 0;
    for (const r of refs) {
      const ref = refOf(r);
      const e = ref ? cache[refKey(ref)] : null;
      if (!ref || (!force && e && Date.now() - e.readAt < OWNER_RESCAN_MS)) continue;
      const order = listed(ref);
      if (!order || !canHoldOwnerText(order) || busy()) continue;
      try {
        const got = await service.sharedNotes(order);
        if (!got.available) continue;
        alsoRead?.(order, got.notes);
        await read(order, got.notes, { partial: got.notes.some((x) => x?.cut) });
        n += 1;
      } catch (err) {
        if (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT) return n;
      }
    }
    return n;
  }

  return {
    load, follow, read, flush, check, writeOne, writeNow,
    byHand: (ref) => byHand.get(refKey(refOf(ref) || ref)) || null,
    link: (from, to) => setLink(from, to, true),
    unlink: (from, to) => setLink(from, to, false),
    linksOf, listed,
    get cache() { return cache; },
    get pending() { return pending; },
    get graph() { return graphNow(); },
    // The companion snapshot's links of a PO (lib/companion-snapshot.js).
    forSnapshot: (order) => linksForSnapshot({ company: order.company || service.company, number: order.number }, { cache, pending }),
    waiting: (ref) => pending[refKey(refOf(ref) || ref)] || null,
    // Who made what waits for a PO, when that is not the user connected: it waits for them.
    waitingFor: (ref) => { const p = pending[refKey(refOf(ref) || ref)]; return madeByOther(p, me()) ? p.by : null; },
  };
}
export { refsOf };
