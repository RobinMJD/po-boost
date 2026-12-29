// PO virtual owners (1.66): whose a PO really is, when the colleague who created or requested it in Talentia is not its
// owner. Set on a PO's page, or for several POs at once, and kept:
//  * in Talentia, as one text of the PO ("Textes": PO Boost's shared notes, lib/shared-notes.js) every PO Boost user reads,
//    written in plain words for colleagues who read it in Talentia (French and English), and signed (below);
//  * or in this browser only (a "local" owner), when Talentia cannot hold it: a PO not approved yet (Talentia keeps texts
//    once a PO is approved), or Talentia refusing the text (no right to change the PO's texts).
// Its owner decides whose a PO is wherever PO Boost says "Mine" (mineOf): the user's when its owner is the user, and no
// longer the user's when its owner is someone else, even when the user created or requested it. "Managed by me"
// (lib/marks.js isManaged) stays the user's own claim in this browser: it still counts a PO as the user's, whoever owns
// it (the user said so here; the owner is said to everyone).
//
// The signature: HMAC-SHA256, with a key built into PO Boost, over the PO (company, number), its owner, who set it and
// when. It tells a text PO Boost wrote from one edited by hand in Talentia (a name or a code changed, the text copied to
// another PO). PO Boost's code is public, and so is this key: it does not stop someone who sets out to forge a text. A
// text that fails it is ignored for ownership, and shown as a shared note "not verified".
import { poKey, orderKey, isPoKey } from './po-key.js';
import { cleanText, cleanTitle, sentLength, byNewest, MAX_TITLE, MAX_TEXT, addedLines, lineLike } from './shared-notes.js';

export const OWNER_VERSION = 1;
// The text's title, as Talentia lists it (never part of the signature: found by its signature line).
export const OWNER_TITLE = 'PO Boost · Responsable / Owner';
export const MAX_OWNER_NAME = 60;
// Owners kept in this browser (local), and owners read from Talentia (the cache, for the lists).
export const MAX_LOCAL_OWNERS = 2000;
export const OWNER_CACHE = Object.freeze({ max: 12000, days: 400 });
// A PO's texts read again for its owner by the background scan at most this often (lib/talentia/owners.js).
// A PO's owner read again in the background after 4 hours (1.67: 24 before).
export const OWNER_RESCAN_MS = 4 * 3600 * 1000;
const DAY = 24 * 3600 * 1000;

// Built into PO Boost (see above: it detects texts edited by hand, not a determined forger).
const SIGNING_KEY = 'rIQobooK1vzZGO42wdAjaP59Y0wIMMsuPQX9MMCdt3Y';
// The signature kept: 18 bytes of the HMAC (144 bits), base64url (24 characters).
const SIGNATURE_BYTES = 18;

const LOGIN = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,63}$/;
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

// A user's code as compared: trimmed, lower case (as lib/cover.js userKey).
const userKey = (v) => String(v ?? '').trim().toLowerCase();
// Talentia's lists and its PO form cut logins to LIST_LOGIN characters (fkDemandeur, the user's own; README §7.9), an
// owner's is whole (Talentia's list of users): the same user when equal, or when one is that cut of the other (1.67.0).
const LIST_LOGIN = 10;
export function sameUser(a, b) {
  const x = userKey(a);
  const y = userKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  return short.length === LIST_LOGIN && long.startsWith(short);
}
export const isOwnerLogin = (v) => LOGIN.test(String(v ?? '').trim());
// A name as kept and signed: one line, its spaces squeezed, no brackets (they frame the code), MAX_OWNER_NAME at most.
export const cleanOwnerName = (v) => String(v ?? '').normalize('NFC').replace(INVISIBLE, ' ').replace(/[()[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_OWNER_NAME).trim();

// A person as kept: { login, name } ('' when the name is the code itself or unknown), or null.
export function personOf(v) {
  if (!isMap(v) || !isOwnerLogin(v.login)) return null;
  const login = String(v.login).trim();
  const name = cleanOwnerName(v.name);
  return { login, name: userKey(name) === userKey(login) ? '' : name };
}

// An owner as kept (in this browser, in the cache, in the owners' map): { login, name, by: { login, name } | null,
// on ('YYYY-MM-DD', when it was set), at (ms, when it was written) }, or null.
export function ownerRecord(v) {
  const who = personOf(v);
  if (!who) return null;
  return { ...who, by: personOf(v.by), on: ISO_DAY.test(String(v.on ?? '')) ? String(v.on) : '', at: Number(v.at) > 0 ? Number(v.at) : 0 };
}

// "John DOE (jdoe)", or "jdoe" without a name.
export const ownerLabel = (p) => (p?.name ? `${p.name} (${p.login})` : String(p?.login || ''));

// ---------------------------------------------------------------- the text in Talentia

const payload = (order, { login, name, by, on }) => ['PO Boost owner', `v${OWNER_VERSION}`, String(order?.company ?? ''), String(order?.number ?? ''),
  userKey(login), name, userKey(by.login), by.name, on].map((s) => String(s).normalize('NFC')).join('\n');

function base64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

let keyPromise = null;
// The signature of `text` (a payload of lines), base64url: the owner texts' and the linked POs' (1.70, lib/po-links.js).
// `key`: another key (tests).
export async function signedPayload(text, { key = SIGNING_KEY } = {}) {
  const subtle = globalThis.crypto.subtle;
  const usedKey = key === SIGNING_KEY
    ? await (keyPromise ||= subtle.importKey('raw', new TextEncoder().encode(SIGNING_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']))
    : await subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await subtle.sign('HMAC', usedKey, new TextEncoder().encode(text)));
  return base64url(mac.slice(0, SIGNATURE_BYTES));
}

// The signature of `owner` (ownerRecord's, with `by` and `on`) on `order`, base64url. `key`: another key (tests).
export const ownerSignature = (order, owner, options) => signedPayload(payload(order, owner), options);

const MANAGED = 'Géré par PO Boost : modifiez-le depuis PO Boost. / Managed by PO Boost: change it from PO Boost.';
// `order`'s owner text ({ title, text }, as lib/shared-notes.js checkSharedNote takes it): `owner` set by `owner.by` on
// `owner.on`. Throws when the owner cannot be written (no code, nobody who set it, no day).
export async function ownerText(order, owner, options) {
  const rec = ownerRecord(owner);
  if (!rec?.by || !rec.on || !order?.number) throw new Error('ownerText: an owner, who set it and when, on a PO');
  const signature = await ownerSignature(order, rec, options);
  const text = [
    `Responsable / Owner : ${ownerLabel(rec)}`,
    // The day as international dates are written (1.67: DD/MM/YYYY before, still read).
    `Défini par / Set by : ${ownerLabel(rec.by)}, ${rec.on}`,
    // Not signed (texts written before 1.66 said "Texte tenu par PO Boost : merci de ne pas le modifier…").
    MANAGED,
    `[PO Boost owner v${OWNER_VERSION} · ${signature}]`,
  ].join('\n');
  // Within Talentia's limits whatever the names (MAX_OWNER_NAME, 64-character codes): never cut by Talentia.
  if (OWNER_TITLE.length > MAX_TITLE || sentLength(text) > MAX_TEXT) throw new Error('ownerText: too long');
  return { title: OWNER_TITLE, text };
}

const SIGNATURE_LINE = /^[ \t\u00a0]*\[[ \t\u00a0]*PO[ \t\u00a0]*Boost[ \t\u00a0]+owner[ \t\u00a0]+v(\d{1,3})[ \t\u00a0]*[·•|:-][ \t\u00a0]*([A-Za-z0-9_-]{8,64})[ \t\u00a0]*\][ \t\u00a0]*$/im;
const OWNER_LINE = /^[ \t\u00a0]*Responsable[ \t\u00a0]*\/[ \t\u00a0]*Owner[ \t\u00a0]*:[ \t\u00a0]*(.+?)[ \t\u00a0]*$/im;
const BY_LINE = /^[ \t\u00a0]*D[ée]fini[ \t\u00a0]+par[ \t\u00a0]*\/[ \t\u00a0]*Set[ \t\u00a0]+by[ \t\u00a0]*:[ \t\u00a0]*(.+?)[ \t\u00a0]*,[ \t\u00a0]*(?:(\d{1,2})\/(\d{1,2})\/(\d{4})|(\d{4})-(\d{2})-(\d{2}))[ \t\u00a0]*$/im;
const TITLE = /PO\s*Boost.*\b(Responsable|Owner)\b/i;
const NOTICE_LINE = new RegExp(`${lineLike(MANAGED).source}|^Texte\\s+tenu\\s+par\\s+PO\\s+Boost\\s+:.*$`, 'i');
const OWN_LINES = [OWNER_LINE, BY_LINE, NOTICE_LINE, SIGNATURE_LINE];

// "John DOE (jdoe)" or "jdoe" → { login, name } (personOf's), or null.
function personIn(s) {
  const v = String(s ?? '').trim();
  const m = /^(.*?)\s*\(\s*([^()\s]+)\s*\)$/.exec(v);
  return personOf(m ? { login: m[2], name: m[1] } : { login: v, name: '' });
}

// What an owner text says (a note as lib/shared-notes.js sharedNoteOf reads it; spaces and line breaks as Talentia gives
// them back): { version, signature ('' without one), owner ({ login, name } or null when not understood), by, on, added
// (the lines PO Boost did not write) }, or null for a note that is not an owner text (neither its signature line nor its title and owner line).
export function parseOwnerText(note) {
  const text = cleanText(note?.text);
  const sig = SIGNATURE_LINE.exec(text);
  const ownerLine = OWNER_LINE.exec(text);
  if (!sig && !(ownerLine && TITLE.test(cleanTitle(note?.title)))) return null;
  const by = BY_LINE.exec(text);
  const day = !by ? '' : by[5] ? `${by[5]}-${by[6]}-${by[7]}` : `${by[4]}-${by[3].padStart(2, '0')}-${by[2].padStart(2, '0')}`;
  return {
    version: sig ? Number(sig[1]) : 0,
    signature: sig ? sig[2] : '',
    owner: ownerLine ? personIn(ownerLine[1]) : null,
    by: by ? personIn(by[1]) : null,
    on: day && !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) ? day : '',
    added: addedLines(text, OWN_LINES),
  };
}

// Whether `parsed` (parseOwnerText's) is signed by PO Boost for `order`, and holds nothing else (1.98: a line added by hand
// makes it a text changed by hand, never replaced without asking).
async function signedFor(parsed, order, options) {
  if (parsed?.added.length || !parsed?.signature || parsed.version !== OWNER_VERSION || !parsed.owner || !parsed.by || !parsed.on || !order?.number) return false;
  return parsed.signature === await ownerSignature(order, { ...parsed.owner, by: parsed.by, on: parsed.on }, options);
}

// `order`'s owner texts among its shared notes (`notes`: the PO's, lib/talentia/service.js sharedNotes): { owner (the
// newest verified one's: an ownerRecord with source 'talentia', verified, noteId, at: when Talentia last changed it) or
// null, note (its text), texts ([{ note, verified, owner, added }], newest first: every owner text, verified or not), others
// (the owner texts but `note`: older ones, or not verified, to clean up) }.
export async function ownerNotesOf(notes, order, options) {
  const texts = [];
  for (const note of [...(Array.isArray(notes) ? notes : [])].sort(byNewest)) {
    const parsed = parseOwnerText(note);
    if (!parsed) continue;
    texts.push({ note, verified: await signedFor(parsed, order, options), owner: parsed.owner, by: parsed.by, on: parsed.on, added: parsed.added });
  }
  const win = texts.find((x) => x.verified) || null;
  const owner = win ? { ...ownerRecord({ ...win.owner, by: win.by, on: win.on, at: win.note.modifiedAt || win.note.createdAt || 0 }), source: 'talentia', verified: true, noteId: win.note.id } : null;
  return { owner, note: win?.note || null, texts, others: texts.filter((x) => x !== win).map((x) => x.note) };
}

// ---------------------------------------------------------------- owners and "Mine"

// `order`'s virtual owner from `owners` (the owners' map: poKey → record, mergeOwners), else its requester (who created
// it when Talentia names no requester): { login, name, source: 'talentia' | 'local' | 'requester', verified (a signed
// Talentia text), by ({ login, name } who set it, or null), on ('YYYY-MM-DD' when, or '') }.
export function ownerOf(order, owners) {
  const rec = order?.number ? owners?.[poKey(order.company, order.number)] : null;
  if (rec?.login) {
    const local = rec.source === 'local';
    return { login: rec.login, name: rec.name || '', source: local ? 'local' : 'talentia', verified: !local && rec.verified !== false, by: rec.by || null, on: rec.on || '' };
  }
  const login = String(order?.requester || order?.createdBy || '').trim();
  return { login, name: '', source: 'requester', verified: false, by: null, on: '' };
}

// Whether `order`'s owner (ownerOf) is `login` (any case).
export const isOwnedBy = (order, login, owners) => sameUser(ownerOf(order, owners).login, login);

// The owners' map PO Boost holds now (ctx.owners), never null.
export const ownersOf = (ctx) => (isMap(ctx?.owners) ? ctx.owners : {});

// Whether `order` is the user's (the one rule of "Mine", 1.66): its owner is the user when it has one (`owners`); else
// the user requested or created it (lib/talentia/service.js isMine). `env`: { owners, me (the user's code) }, or PO
// Boost's ctx (its owners, and the user Talentia says).
export function mineOf(order, env) {
  const me = userKey(env?.me ?? env?.service?.state?.requester);
  if (!me || !order) return false;
  const rec = order.number ? (env?.owners || {})[poKey(order.company, order.number)] : null;
  if (rec?.login) return sameUser(rec.login, me);
  return [order.requester, order.createdBy].some((v) => sameUser(v, me));
}

// Talentia's list rows (`orders`, changed in place) told their owner and whether they are the user's: `owner` ({ login,
// name, source } or null: none set) and `mine` (mineOf). Every page then reads `mine` as before (lib/cover.js, marks,
// the ledger, the badge).
export function tagOwners(orders, env) {
  const owners = env?.owners || {};
  for (const o of Array.isArray(orders) ? orders : []) {
    if (!isMap(o)) continue;
    const rec = o.number ? owners[poKey(o.company, o.number)] : null;
    o.owner = rec?.login ? { login: rec.login, name: rec.name || '', source: rec.source === 'local' ? 'local' : 'talentia' } : null;
    o.mine = mineOf(o, env);
  }
  return orders;
}

// Whether Talentia can hold `order`'s owner text: a PO its receipts list holds (approved; received in full or closed).
export const canHoldOwnerText = (order) => !!order?.number && ['reception', 'received', 'closed'].includes(order.source);
// What Talentia's list row says of the PO's texts (its "hasTexte" column): true, false, or null when it does not say.
export function textsFlag(order) {
  const v = order?.raw?.hasTexte;
  return v === true || v === 'true' ? true : v === false || v === 'false' ? false : null;
}

// ---------------------------------------------------------------- owners kept in this browser (KEYS.owners)

// The local owners as stored: poKey → ownerRecord.
export function localOwnersOf(stored) {
  const out = {};
  if (!isMap(stored)) return out;
  for (const [key, v] of Object.entries(stored)) {
    const rec = isPoKey(key) ? ownerRecord(v) : null;
    if (rec) out[key] = rec;
  }
  return out;
}

// The local owners with `order`'s set (`owner`: ownerRecord's input) or forgotten (null); MAX_LOCAL_OWNERS at most, the
// latest written kept.
export function withLocalOwner(stored, order, owner, now = Date.now()) {
  const key = orderKey(order);
  const all = localOwnersOf(stored);
  if (!isPoKey(key) || !order?.number) return all;
  const rec = owner ? ownerRecord({ ...owner, at: now }) : null;
  if (rec) all[key] = rec;
  else delete all[key];
  const entries = Object.entries(all);
  return entries.length <= MAX_LOCAL_OWNERS ? all : Object.fromEntries(entries.sort((a, b) => b[1].at - a[1].at).slice(0, MAX_LOCAL_OWNERS));
}

// The local owners as a backup holds them (lib/backup.js, personal data like the notes on POs), the latest set first:
// [{ company, number, owner: { login, name: '' }, setBy: { login, name: '' } | null, on, at (ISO) }]. Logins only:
// colleagues' names stay in this browser (lib/people.js), the browser opening the file naming them from its own.
export function ownersForFile(stored) {
  return Object.entries(localOwnersOf(stored)).sort((a, b) => b[1].at - a[1].at).map(([key, rec]) => {
    const i = key.lastIndexOf('|');
    return {
      company: key.slice(0, i), number: key.slice(i + 1), owner: { login: rec.login, name: '' }, setBy: rec.by ? { login: rec.by.login, name: '' } : null, on: rec.on,
      at: new Date(rec.at || 0).toISOString(),
    };
  });
}

// The local owners a backup holds, or [] (`fail(where)` throws on a damaged one; `readDate(v, where)`: a time in ms):
// [{ company, number, owner (ownerRecord's) }], one per PO.
export function readOwnersSection(v, { fail, readDate }) {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > MAX_LOCAL_OWNERS) fail({ part: 'owners' });
  const out = [];
  const seen = new Set();
  v.forEach((x, i) => {
    const where = { part: 'owners', index: i + 1 };
    if (!isMap(x) || typeof x.company !== 'string' || !/^\d{1,12}$/.test(String(x.number ?? '')) || !isMap(x.owner)) fail(where);
    const key = poKey(x.company, String(x.number));
    const rec = ownerRecord({ ...x.owner, by: x.setBy, on: x.on, at: readDate(x.at, where) ?? 0 });
    if (!isPoKey(key) || !rec) fail(where);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ company: x.company, number: String(x.number), owner: rec });
  });
  return out;
}

// ---------------------------------------------------------------- owners read from Talentia (KEYS.ownerCache)

// The cache as stored: poKey → { record (ownerRecord with noteId, or null: no owner text), readAt (ms) }.
export function ownerCacheOf(stored) {
  const out = {};
  if (!isMap(stored)) return out;
  for (const [key, v] of Object.entries(stored)) {
    if (!isPoKey(key) || !isMap(v) || !(Number(v.readAt) > 0)) continue;
    const rec = v.record ? ownerRecord(v.record) : null;
    out[key] = { record: rec ? { ...rec, noteId: String(v.record.noteId ?? '') } : null, readAt: Number(v.readAt) };
  }
  return out;
}

// The cache once `order`'s texts were read (`found`: ownerNotesOf's owner, or null: none). Returns null when nothing
// changes but the time read, kept every OWNER_RESCAN_MS / 4 at most (fewer writes).
export function withCachedOwner(stored, order, found, now = Date.now()) {
  const key = orderKey(order);
  if (!isPoKey(key) || !order?.number) return null;
  const all = ownerCacheOf(stored);
  const rec = found ? ownerRecord(found) : null;
  const record = rec ? { ...rec, noteId: String(found.noteId ?? '') } : null;
  const was = all[key];
  if (was && JSON.stringify(was.record) === JSON.stringify(record) && now - was.readAt < OWNER_RESCAN_MS / 4) return null;
  all[key] = { record, readAt: now };
  return all;
}

// The cache once `order`'s texts were read in part and no owner text found there (the background scan reads a PO's own
// texts only, lib/talentia/owners.js; an owner text may be on its working copy): what it said stays, read again in
// OWNER_RESCAN_MS. Null when nothing changes.
export function withOwnerReadAgain(stored, order, now = Date.now()) {
  const key = orderKey(order);
  if (!isPoKey(key) || !order?.number) return null;
  const all = ownerCacheOf(stored);
  const was = all[key];
  if (was && now - was.readAt < OWNER_RESCAN_MS / 4) return null;
  all[key] = { record: was?.record || null, readAt: now };
  return all;
}


// The cache's retention (at start): an entry not read again for OWNER_CACHE.days goes, OWNER_CACHE.max at most (those
// read last). Returns `stored` itself when nothing goes. Talentia's data: never in backups.
export function compactOwnerCache(stored, now = Date.now()) {
  if (!isMap(stored)) return stored;
  const all = Object.entries(ownerCacheOf(stored));
  const kept = all.filter(([, e]) => now - e.readAt <= OWNER_CACHE.days * DAY).sort((a, b) => b[1].readAt - a[1].readAt).slice(0, OWNER_CACHE.max);
  return kept.length === Object.keys(stored).length ? stored : Object.fromEntries(kept);
}

// The owners' map (ctx.owners) from the local owners and the cache: per PO, the one written last (a local owner set
// after Talentia's text wins in this browser; a text written in Talentia after it wins back). Each: an ownerRecord with
// `source` ('talentia' | 'local'), `verified`, and `other` (the one it won over: { source, login, name }, or null).
export function mergeOwners(local, cache) {
  const out = {};
  for (const [key, e] of Object.entries(isMap(cache) ? cache : {})) {
    if (e?.record?.login) out[key] = { ...e.record, source: 'talentia', verified: true, other: null };
  }
  for (const [key, rec] of Object.entries(isMap(local) ? local : {})) {
    const theirs = out[key];
    const mine = { ...rec, source: 'local', verified: false, other: null };
    if (!theirs) out[key] = mine;
    else if ((rec.at || 0) > (theirs.at || 0)) out[key] = { ...mine, other: { source: 'talentia', login: theirs.login, name: theirs.name } };
    else theirs.other = { source: 'local', login: rec.login, name: rec.name };
  }
  return out;
}

// The POs whose texts the background scan reads next (lib/talentia/owners.js), in order: those Talentia can hold an
// owner text for, not read for OWNER_RESCAN_MS; the user's first (theirs, or requested or created by them), then those
// whose row says they have texts on the PO itself, the latest first. Every one (1.67): Talentia's row flag does not count
// the texts on a PO's working copy, where an owner text sits once anyone opened its view. `skip`: poKeys left out (being
// written, read already).
export function ownerScanQueue(orders, cache, { now = Date.now(), me = '', owners = {}, skip = null } = {}) {
  const seen = new Set();
  const queue = [];
  for (const o of Array.isArray(orders) ? orders : []) {
    const key = orderKey(o);
    if (!canHoldOwnerText(o) || seen.has(key) || skip?.has(key)) continue;
    seen.add(key);
    const e = cache?.[key];
    if (e && now - e.readAt < OWNER_RESCAN_MS) continue;
    queue.push(o);
  }
  const flagged = (o) => (textsFlag(o) === true ? 0 : 1);
  return queue.sort((a, b) => scanRank(a, { me, owners }) - scanRank(b, { me, owners }) || flagged(a) - flagged(b) || (Number(b.id) || 0) - (Number(a.id) || 0));
}

// 0 for a PO in the user's scope (the user's, or requested or created by them), else 1: the scan reads those first.
export function scanRank(order, { me = '', owners = {} } = {}) {
  const who = userKey(me);
  return who && (mineOf(order, { owners, me }) || [order?.requester, order?.createdBy].some((v) => sameUser(v, who))) ? 0 : 1;
}
