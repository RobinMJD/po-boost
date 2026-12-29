// Sync between computers (1.85, "profile sync"; not the tracker's sync): the engine, pure (no chrome.*, no storage).
// What is synced, and how it is read from and written back to this browser, is lib/profile-sync-data.js; when it runs,
// lib/profile-sync-run.js. The copy lives in the browser's own sync (chrome.storage.sync), which follows the user's
// browser profile: no server, no account, no token.
//
// Every synced thing is an item of a collection (a note: collection `notes`, key "company|PO number"). Each item has a
// version: { t (when it changed, ms), d (the computer that changed it), m (1: stamped once as sync was turned on, not a
// change), z (1: deleted, a tombstone), s (1: a draft sent, which always stays deleted) } and, unless deleted, its value x.
// The synced copy ("the document"):
//   { v: 1, at, by (computer id), devices: { id: { name, at } }, c: { collection: { key: item } } }
// This computer's ledger (kept in this browser only): { collection: { key: { ...version, h, b } } } where h is the hash of
// the value this computer holds, b the hash of the value agreed at the last sync (the base).
//
// Rules:
//   - the newest version wins; a version stamped as sync was turned on (m) loses to any real change, and between two of
//     those the older wins, so a computer that joins adopts what the others already synced;
//   - a deletion leaves a tombstone, kept 90 days (a sent draft's, a year; a collection may say longer), so an older
//     computer never brings it back; a collection may have it win over a change made elsewhere before both synced;
//   - sets (companies, covered people, marks…) are one item per element: a union, removals as tombstones;
//   - a collection may combine both sides when both changed since the last sync (notes: both texts kept).

export const SYNC_FORMAT = 1;
export const DAY_MS = 864e5;
export const TOMB_DAYS = 90;
export const SENT_TOMB_DAYS = 365;
// The synced copy's keys in chrome.storage.sync: its description, then its parts.
export const SYNC_PREFIX = 'pbSync.';
export const META_KEY = `${SYNC_PREFIX}meta`;
export const chunkKey = (i) => `${SYNC_PREFIX}c${i}`;
export const isSyncKey = (k) => typeof k === 'string' && k.startsWith(SYNC_PREFIX);
// chrome.storage.sync's limits (102,400 bytes in all, 8,192 per item): PO Boost keeps to 90,000, in parts of 7,000
// characters (a part's key and quotes included, well under 8,192).
export const SYNC_LIMITS = Object.freeze({ total: 102400, item: 8192, budget: 90000, chunk: 7000, margin: 2048 });

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// ---------------------------------------------------------------- values

// JSON with keys sorted: the same value, the same text.
export function stable(v) {
  if (v === undefined) return 'null';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
}

// A short hash of a value (two 32-bit FNV-1a of its stable text): to tell whether it changed, nothing more.
export function hashOf(v) {
  const s = stable(v);
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 15);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36).padStart(7, '0');
}
const TOMB = '~';
// An item's value hash: '~' when deleted.
export const itemHash = (item) => (!item ? null : item.z ? TOMB : hashOf(item.x));

// ---------------------------------------------------------------- versions

export const versionOf = (e) => ({ t: Number(e.t) || 0, d: String(e.d || ''), ...(e.m ? { m: 1 } : {}), ...(e.z ? { z: 1 } : {}), ...(e.s ? { s: 1 } : {}) });

// > 0 when version `a` wins over `b`, < 0 when `b` wins, 0 when they are the same.
export function compareVersions(a, b) {
  if (!!a.s !== !!b.s) return a.s ? 1 : -1;
  if (!!a.m !== !!b.m) return a.m ? -1 : 1;
  const ta = Number(a.t) || 0;
  const tb = Number(b.t) || 0;
  if (ta !== tb) return a.m ? tb - ta : ta - tb;
  const da = String(a.d || '');
  const db = String(b.d || '');
  return da === db ? 0 : da > db ? 1 : -1;
}

// ---------------------------------------------------------------- stamping (this computer's changes)

// What a ledger entry knows of the copy: `b`, the value agreed; `w` and `p`, when it was to be written there and the
// value agreed before, used if that write never got there.
const agreedOf = (e) => ({
  ...(e?.b !== undefined ? { b: e.b } : {}),
  ...(e?.w ? { w: e.w, ...(e.p !== undefined ? { p: e.p } : {}) } : {}),
});

// The ledger with this computer's values stamped: a value new or changed since gets a version (now, this computer); one
// gone gets a tombstone; a collection seen for the first time is stamped as sync turned on (m), not as changes.
// `local`: { collection: { items: { key: value }, owns?: (key) => bool, sent?: Set } }; a collection missing there (or
// null) could not be read and is left as it is. `owns`: the keys this computer's values speak for (an organization's
// settings: only those of the Talentia in use). `sent`: drafts sent since; their item becomes a lasting tombstone.
// `anew`: those values start again (an organization set up again): what is missing was not deleted, only forgotten
// here, and comes back from the copy.
// Returns { ledger, stamped } (stamped: how many items changed).
export function stamp(ledger, local, { now = Date.now(), device }) {
  const out = isMap(ledger) ? { ...ledger } : {};
  let stamped = 0;
  for (const [col, read] of Object.entries(local || {})) {
    if (!read || !isMap(read.items)) continue;
    const first = !isMap(out[col]);
    const before = first ? {} : out[col];
    const next = { ...before };
    const owns = typeof read.owns === 'function' ? read.owns : () => true;
    const after = (e) => Math.max(now, (Number(e?.t) || 0) + 1);
    for (const [key, value] of Object.entries(read.items)) {
      if (value === undefined) continue;
      const e = before[key];
      if (e?.s) continue;
      const h = hashOf(value);
      if (e && !e.z && e.h === h) continue;
      next[key] = { t: e ? after(e) : now, d: device, ...(first && !e ? { m: 1 } : {}), h, ...agreedOf(e) };
      stamped += 1;
    }
    for (const [key, e] of Object.entries(before)) {
      if (own(read.items, key) && read.items[key] !== undefined) continue;
      if (!owns(key)) continue;
      if (read.anew && !e.z) {
        delete next[key];
        stamped += 1;
      } else if (read.sent?.has(key) && !e.s) {
        next[key] = { t: after(e), d: device, z: 1, s: 1, h: TOMB, ...agreedOf(e) };
        stamped += 1;
      } else if (!e.z) {
        next[key] = { t: after(e), d: device, z: 1, h: TOMB, ...agreedOf(e) };
        stamped += 1;
      }
    }
    out[col] = next;
  }
  return { ledger: out, stamped };
}

// ---------------------------------------------------------------- merging

// One collection: this computer's ledger and values with the synced copy's items. `rule.combine(local, remote, env)`
// (optional): when both sides changed since the last sync, the value to keep (or undefined: the newest wins).
// `rule.taken(local, remote, key)` (optional): the remote value about to replace this computer's, with what an earlier
// version took away from it put back (or undefined: as it is).
// `rule.removalWins`: an item both sides knew, deleted on one and changed on the other since, is deleted, whichever is newer.
// `rule.settle(items)` (optional): the items as agreed, tidied before they are kept.
// `written`: when this computer's last write found in the copy was made; a later one never got there.
// Returns { items (the collection as synced now), apply ({ key: value | undefined (deleted) }: what changes here), ledger,
// unsent (whether an item missing from the copy changed here since it was last in it) }.
export function mergeCollection({ ledger = {}, values = {}, remote = {}, rule = {}, device, env = {}, written = Infinity }) {
  const items = {};
  const apply = {};
  const bases = {};
  let unsent = false;
  const keys = new Set([...Object.keys(ledger || {}), ...Object.keys(isMap(remote) ? remote : {})]);
  for (const key of keys) {
    const e = ledger?.[key];
    const r = isMap(remote) && isMap(remote[key]) ? remote[key] : null;
    const l = e ? { ...versionOf(e), ...(e.z ? {} : { x: values[key] }) } : null;
    const base = e?.w > written ? e.p : e?.b;
    bases[key] = base;
    let out;
    if (!r) {
      out = l;
      if (e && e.h !== base) unsent = true;
    } else if (!l) {
      out = { ...versionOf(r), ...(r.z ? {} : { x: r.x }) };
      if (!r.z) apply[key] = r.x;
      else if (own(values, key)) apply[key] = undefined;
    } else if (itemHash(l) === itemHash(r)) {
      out = compareVersions(l, r) >= 0 ? l : { ...versionOf(r), ...(r.z ? {} : { x: l.x }) };
    } else {
      const localChanged = base === undefined || e.h !== base;
      const remoteChanged = base === undefined || itemHash(r) !== base;
      // Never agreed, yet the copy's value was written under this computer's name: sync was turned off, then on.
      const again = base === undefined && r.d === device && !r.s && !l.s;
      const both = localChanged && remoteChanged && (r.d !== device || again) && !r.s && !l.s;
      const removed = !!rule.removalWins && both && base !== undefined && !!l.z !== !!r.z;
      const combined = both && !removed && typeof rule.combine === 'function' ? rule.combine(l, r, env, key) : undefined;
      if (removed) {
        out = { t: Math.max(l.t, Number(r.t) || 0) + 1, d: [l.d, String(r.d || '')].sort()[0], z: 1 };
        if (!l.z) apply[key] = undefined;
      } else if (combined !== undefined) {
        out = { t: Math.max(l.t, Number(r.t) || 0) + 1, d: [l.d, String(r.d || '')].sort()[0], x: combined };
        if (itemHash(out) !== itemHash(l)) apply[key] = combined;
      } else if (again && !l.z) out = { t: Math.max(l.t, Number(r.t) || 0) + 1, d: device, x: l.x };
      else if (compareVersions(l, r) >= 0) out = l;
      else {
        const x = !r.z && !l.z && typeof rule.taken === 'function' ? rule.taken(l.x, r.x, key) : undefined;
        if (x !== undefined && hashOf(x) !== itemHash(r)) out = { t: Math.max(l.t, Number(r.t) || 0) + 1, d: [l.d, String(r.d || '')].sort()[0], x };
        else out = { ...versionOf(r), ...(r.z ? {} : { x: r.x }) };
        if (itemHash(out) !== itemHash(l)) apply[key] = out.x;
      }
    }
    // Sent elsewhere but still here (kept while it was open): removed again at each sync until it is gone.
    if (out?.z && out.s && own(values, key) && values[key] !== undefined && !own(apply, key)) apply[key] = undefined;
    if (out) items[key] = out;
  }
  const settled = typeof rule.settle === 'function' ? rule.settle(items) : items;
  const nextLedger = {};
  for (const [key, item] of Object.entries(settled)) {
    const h = itemHash(item);
    const toWrite = env.now && itemHash(isMap(remote?.[key]) ? remote[key] : null) !== h;
    nextLedger[key] = { ...versionOf(item), h, ...agreedOf({ b: h, ...(toWrite ? { w: env.now, p: bases[key] } : {}) }) };
  }
  return { items: settled, apply, ledger: nextLedger, unsent };
}

// Tombstones older than they are kept (`days`, a sent draft's a year), dropped (from a collection's items or ledger entries).
export function dropExpired(items, now = Date.now(), days = TOMB_DAYS) {
  let changed = false;
  const out = {};
  for (const [key, it] of Object.entries(items || {})) {
    if (it?.z && now - (Number(it.t) || 0) > (it.s ? SENT_TOMB_DAYS : days) * DAY_MS) { changed = true; continue; }
    out[key] = it;
  }
  return changed ? out : items;
}

// ---------------------------------------------------------------- the document

// `out`: the collections left out of the copy (too big), as its writer did.
export const emptyDoc = () => ({ v: SYNC_FORMAT, at: 0, by: '', devices: {}, c: {}, out: [] });

// A document as read: its shape checked, anything unreadable left out. Null when it is not one.
export function docOf(v) {
  if (!isMap(v) || !Number.isInteger(v.v) || v.v < 1) return null;
  const c = {};
  for (const [col, items] of Object.entries(isMap(v.c) ? v.c : {})) {
    if (!isMap(items)) continue;
    const kept = {};
    for (const [key, it] of Object.entries(items)) {
      if (!isMap(it) || !Number.isFinite(Number(it.t)) || typeof it.d !== 'string') continue;
      if (!it.z && !own(it, 'x')) continue;
      kept[key] = it;
    }
    c[col] = kept;
  }
  const devices = {};
  for (const [id, dv] of Object.entries(isMap(v.devices) ? v.devices : {})) {
    if (isMap(dv) && typeof id === 'string' && id.length <= 64) devices[id] = { name: String(dv.name || '').slice(0, 60), at: Number(dv.at) || 0 };
  }
  const out = Array.isArray(v.out) ? [...new Set(v.out.filter((col) => typeof col === 'string' && col.length <= 40))].slice(0, 32) : [];
  return { v: v.v, at: Number(v.at) || 0, by: String(v.by || ''), devices, c, out };
}

// ---------------------------------------------------------------- encoding (gzip, base64, parts, checksum)

const b64 = {
  encode(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return globalThis.btoa(s);
  },
  decode(text) {
    const s = globalThis.atob(text);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
    return out;
  },
};

async function pipe(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}
export const gzip = (bytes) => pipe(bytes, new CompressionStream('gzip'));
export const gunzip = (bytes) => pipe(bytes, new DecompressionStream('gzip'));

export async function sha256(text) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

// How many bytes chrome.storage.sync counts for an item: its key and its value as JSON.
export const itemBytes = (key, value) => new TextEncoder().encode(key).length + new TextEncoder().encode(JSON.stringify(value)).length;

// A document as stored: { items ({ key: value } to set), meta, bytes }.
export async function encodeDoc(doc, { chunk = SYNC_LIMITS.chunk } = {}) {
  const text = b64.encode(await gzip(new TextEncoder().encode(JSON.stringify(doc))));
  const parts = [];
  for (let i = 0; i < text.length; i += chunk) parts.push(text.slice(i, i + chunk));
  if (!parts.length) parts.push('');
  const meta = { v: SYNC_FORMAT, n: parts.length, sum: await sha256(text), at: doc.at, by: doc.by, size: text.length };
  const items = { [META_KEY]: meta };
  parts.forEach((p, i) => { items[chunkKey(i)] = p; });
  const bytes = Object.entries(items).reduce((n, [k, v]) => n + itemBytes(k, v), 0);
  return { items, meta, bytes };
}

export class SyncCopyError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'SyncCopyError';
    this.code = code;
  }
}

// The synced copy read back from chrome.storage.sync's items (all of them, or only PO Boost's): { doc, meta } or
// { doc: null } when there is none. Throws SyncCopyError 'newer' (written by a later PO Boost: never overwritten) or
// 'damaged' (a part missing, or not what its checksum says: parts still arriving, or two computers writing at once).
export async function decodeDoc(all) {
  const meta = all?.[META_KEY];
  if (meta == null) return { doc: null, meta: null };
  // Before its shape: a later format may change it.
  if (isMap(meta) && Number.isInteger(meta.v) && meta.v > SYNC_FORMAT) throw new SyncCopyError('newer');
  if (!isMap(meta) || !Number.isInteger(meta.n) || meta.n < 1 || meta.n > 64 || typeof meta.sum !== 'string') throw new SyncCopyError('damaged');
  if (!Number.isInteger(meta.v) || meta.v > SYNC_FORMAT) throw new SyncCopyError('newer');
  const parts = [];
  for (let i = 0; i < meta.n; i += 1) {
    const p = all[chunkKey(i)];
    if (typeof p !== 'string') throw new SyncCopyError('damaged');
    parts.push(p);
  }
  const text = parts.join('');
  if (await sha256(text) !== meta.sum) throw new SyncCopyError('damaged');
  let doc;
  try {
    doc = docOf(JSON.parse(new TextDecoder().decode(await gunzip(b64.decode(text)))));
  } catch {
    throw new SyncCopyError('damaged');
  }
  if (!doc) throw new SyncCopyError('damaged');
  if (doc.v > SYNC_FORMAT) throw new SyncCopyError('newer');
  return { doc, meta };
}

// The document within `budget` bytes: whole collections left out, in `order` (the least needed first), until it fits.
// Resolves to { encoded, doc (as written; its `out` with those left out added), leftOut: [collection left out here] } or
// throws SyncCopyError 'full' when even the smallest does not fit.
export async function fitDoc(doc, budget, order = []) {
  let current = { ...doc, out: [...(Array.isArray(doc.out) ? doc.out : [])] };
  const leftOut = [];
  let encoded = await encodeDoc(current);
  const queue = order.filter((col) => own(doc.c, col));
  while (encoded.bytes > budget) {
    const col = queue.shift();
    if (!col) throw new SyncCopyError('full');
    const c = { ...current.c };
    delete c[col];
    current = { ...current, c, out: [...current.out, col] };
    leftOut.push(col);
    encoded = await encodeDoc(current);
  }
  return { encoded, doc: current, leftOut };
}

// The keys of PO Boost's copy no longer used once `items` are written (parts beyond the last).
export const staleKeys = (all, items) => Object.keys(all || {}).filter((k) => isSyncKey(k) && !own(items, k));
