// Linked POs (1.70): which POs a PO follows (its previous ones: renewed, replaced, split) and which follow it (its next
// ones), many to many: a PO replaced by several narrower ones, several merged into one. Kept as one text of each PO in
// Talentia (its "Textes", as owners are, lib/owner.js), in plain words colleagues read there, French and English, and
// signed with PO Boost's built-in key: it tells a text PO Boost wrote from one edited by hand, not who wrote it (the key
// is in PO Boost's public code). A link is written on both POs: the previous one says "next", the next one says
// "previous". While one of them cannot hold a text yet (in approval: Talentia keeps texts once a PO is approved), or
// Talentia refuses it, that side waits in this browser and is written once it can (lib/talentia/links.js). Pure.
import { poKey, isPoKey } from './po-key.js';
import { cleanText, cleanTitle, sentLength, byNewest, MAX_TEXT, addedLines, lineLike } from './shared-notes.js';
import { signedPayload, personOf, parseOwnerText } from './owner.js';
import { parseAttributesText } from './po-attributes.js';
import { forOrigin, originOf } from './waiting.js';

export const LINKS_VERSION = 1;
// The text's title, as Talentia lists it (never signed: the text is found by its signature line).
export const LINKS_TITLE = 'PO Boost · Commandes liées / Linked POs';
// Each side of a PO holds this many links at most: Talentia's text holds 1,000 characters.
export const MAX_LINKS = 20;
// How far the chain is followed each way, and how many POs it shows at most.
export const CHAIN = Object.freeze({ depth: 10, max: 100 });
// The links read from Talentia (KEYS.linkCache) and those waiting in this browser (KEYS.linkPending).
export const LINK_CACHE = Object.freeze({ max: 12000, days: 400 });
export const MAX_PENDING = 500;
export const RELATIONS = Object.freeze(['previous', 'next']);

const NUMBER = /^\d{1,12}$/;
const COMPANY = /^[A-Za-z0-9_-]{1,20}$/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 24 * 3600 * 1000;
const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

// A PO as a link names it: { company, number }, or null.
export function refOf(v) {
  const company = String(v?.company ?? '').trim();
  const number = String(v?.number ?? '').trim();
  return COMPANY.test(company) && NUMBER.test(number) ? { company, number } : null;
}
export const refKey = (r) => poKey(r.company, r.number);
const sameRef = (a, b) => !!a && !!b && a.company === b.company && a.number === b.number;
const byNumber = (a, b) => (a.company === b.company ? Number(a.number) - Number(b.number) : a.company < b.company ? -1 : 1);
// A list of refs as kept: valid ones, once each, in order.
export function refsOf(list) {
  const out = [];
  for (const v of Array.isArray(list) ? list : []) {
    const r = refOf(v);
    if (r && !out.some((x) => sameRef(x, r))) out.push(r);
  }
  return out.sort(byNumber);
}

// A PO's links as kept: { previous, next, by ({ login, name } or null), on ('YYYY-MM-DD' or '') }.
export function linkRecord(v) {
  if (!isMap(v)) return null;
  return { previous: refsOf(v.previous), next: refsOf(v.next), by: personOf(v.by), on: ISO_DAY.test(String(v.on ?? '')) ? String(v.on) : '' };
}

// ---------------------------------------------------------------- the text in Talentia

// A ref as written in `order`'s text: its number, and its company when not the PO's own ("12345 (999002)").
const refText = (r, order) => (r.company === String(order.company) ? r.number : `${r.number} (${r.company})`);
const sideText = (list, order) => (list.length ? list.map((r) => refText(r, order)).join(', ') : '—');
const label = (p) => (p?.name ? `${p.name} (${p.login})` : String(p?.login || ''));

const payload = (order, rec) => ['PO Boost links', `v${LINKS_VERSION}`, String(order?.company ?? ''), String(order?.number ?? ''),
  rec.previous.map(refKey).join(','), rec.next.map(refKey).join(','), String(rec.by?.login ?? '').trim().toLowerCase(), rec.by?.name || '', rec.on]
  .map((s) => String(s).normalize('NFC')).join('\n');

export const linksSignature = (order, rec, options) => signedPayload(payload(order, rec), options);

// Why links cannot be written: too many on one side, a PO linked to itself, nobody who set them.
export class LinksError extends Error {
  constructor(code, params = {}) {
    super(`Links: ${code}`);
    this.code = code;
    this.i18n = { key: `lk.err.${code}`, params };
  }
}

const MANAGED = 'Géré par PO Boost : modifiez-le depuis PO Boost. / Managed by PO Boost: change it from PO Boost.';
// `order`'s links text ({ title, text }, as lib/shared-notes.js checkSharedNote takes it): `rec` (linkRecord's input,
// with `by` and `on`). Throws a LinksError when it cannot be written.
export async function linksText(order, rec, options) {
  const r = linkRecord(rec);
  if (!r?.by || !r.on || !order?.number) throw new LinksError('who');
  for (const side of RELATIONS) if (r[side].length > MAX_LINKS) throw new LinksError('tooMany', { po: order.number, max: MAX_LINKS });
  if ([...r.previous, ...r.next].some((x) => sameRef(x, order))) throw new LinksError('self', { po: order.number });
  const signature = await linksSignature(order, r, options);
  const text = [
    `Précédente(s) / Previous : ${sideText(r.previous, order)}`,
    `Suivante(s) / Next : ${sideText(r.next, order)}`,
    `Défini par / Set by : ${label(r.by)}, ${r.on}`,
    MANAGED,
    `[PO Boost links v${LINKS_VERSION} · ${signature}]`,
  ].join('\n');
  if (sentLength(text) > MAX_TEXT) throw new LinksError('tooLong', { po: order.number });
  return { title: LINKS_TITLE, text };
}

const SP = '[ \\t\\u00a0]*';
const SIGNATURE_LINE = new RegExp(`^${SP}\\[${SP}PO${SP}Boost[ \\t\\u00a0]+links[ \\t\\u00a0]+v(\\d{1,3})${SP}[·•|:-]${SP}([A-Za-z0-9_-]{8,64})${SP}\\]${SP}$`, 'im');
const SIDE_LINE = (word) => new RegExp(`^${SP}${word}${SP}:${SP}(.*?)${SP}$`, 'im');
const PREVIOUS_LINE = SIDE_LINE('Pr[ée]c[ée]dente\\(s\\)\\s*\\/\\s*Previous');
const NEXT_LINE = SIDE_LINE('Suivante\\(s\\)\\s*\\/\\s*Next');
const BY_LINE = new RegExp(`^${SP}D[ée]fini${SP}par${SP}\\/${SP}Set${SP}by${SP}:${SP}(.+?)${SP},${SP}(\\d{4}-\\d{2}-\\d{2})${SP}$`, 'im');
const TITLE = /PO\s*Boost.*\b(li[ée]es|Linked)\b/i;
const OWN_LINES = [PREVIOUS_LINE, NEXT_LINE, BY_LINE, lineLike(MANAGED), SIGNATURE_LINE];

// "12345, 12346 (999002)" in `order`'s text → refs (its own company when none is said), or null when not understood.
function refsIn(text, order) {
  const v = String(text ?? '').trim();
  if (!v || v === '—' || v === '-') return [];
  const out = [];
  for (const part of v.split(',')) {
    const m = /^\s*(\d{1,12})\s*(?:\(\s*([A-Za-z0-9_-]{1,20})\s*\))?\s*$/.exec(part);
    if (!m) return null;
    out.push({ company: m[2] || String(order?.company ?? ''), number: m[1] });
  }
  return refsOf(out);
}
function personIn(s) {
  const v = String(s ?? '').trim();
  const m = /^(.*?)\s*\(\s*([^()\s]+)\s*\)$/.exec(v);
  return personOf(m ? { login: m[2], name: m[1] } : { login: v, name: '' });
}

// What a links text says (a note as lib/shared-notes.js sharedNoteOf reads it, of `order`): { version, signature, previous,
// next, by, on, added (the lines PO Boost did not write) } (previous/next null when not understood), or null for a note that is not a links text.
export function parseLinksText(note, order) {
  const text = cleanText(note?.text);
  const sig = SIGNATURE_LINE.exec(text);
  const prev = PREVIOUS_LINE.exec(text);
  const next = NEXT_LINE.exec(text);
  if (!sig && !((prev || next) && TITLE.test(cleanTitle(note?.title)))) return null;
  const by = BY_LINE.exec(text);
  return {
    version: sig ? Number(sig[1]) : 0, signature: sig ? sig[2] : '',
    previous: prev ? refsIn(prev[1], order) : null, next: next ? refsIn(next[1], order) : null,
    by: by ? personIn(by[1]) : null, on: by && !Number.isNaN(Date.parse(`${by[2]}T00:00:00Z`)) ? by[2] : '',
    added: addedLines(text, OWN_LINES),
  };
}

// Signed by PO Boost for `order`, and holding nothing else (as lib/owner.js).
async function signedFor(parsed, order, options) {
  if (parsed?.added.length || !parsed?.signature || parsed.version !== LINKS_VERSION || !parsed.previous || !parsed.next || !parsed.by || !parsed.on || !order?.number) return false;
  return parsed.signature === await linksSignature(order, parsed, options);
}

// `order`'s links texts among its shared notes: { links (the newest verified one's: { previous, next, by, on, noteId,
// verified: true }), or else the newest one understood but not verified ({ …, verified: false }), or null; note (the
// text that counts, verified), texts ([{ note, verified, parsed }], newest first), others (the links texts but `note`) }.
export async function linkNotesOf(notes, order, options) {
  const texts = [];
  for (const note of [...(Array.isArray(notes) ? notes : [])].sort(byNewest)) {
    const parsed = parseLinksText(note, order);
    if (!parsed) continue;
    texts.push({ note, verified: await signedFor(parsed, order, options), parsed });
  }
  const win = texts.find((x) => x.verified) || null;
  const loose = win ? null : texts.find((x) => x.parsed.previous && x.parsed.next) || null;
  const chosen = win || loose;
  const links = chosen ? { ...linkRecord(chosen.parsed), noteId: chosen.note.id, verified: !!win } : null;
  return { links, note: win?.note || null, texts, others: texts.filter((x) => x !== win).map((x) => x.note) };
}

// ---------------------------------------------------------------- what this browser keeps

// The links read from Talentia (KEYS.linkCache): poKey → { record (linkRecord, with noteId, verified) or null (no
// links text), readAt (ms) }.
export function linkCacheOf(stored) {
  const out = {};
  if (!isMap(stored)) return out;
  for (const [key, v] of Object.entries(stored)) {
    if (!isPoKey(key) || !isMap(v) || !(Number(v.readAt) > 0)) continue;
    const rec = v.record ? linkRecord(v.record) : null;
    out[key] = { record: rec ? { ...rec, noteId: String(v.record.noteId ?? ''), verified: v.record.verified === true } : null, readAt: Number(v.readAt) };
  }
  return out;
}
// The cache once `order`'s texts were read: `found` linkNotesOf's links (null: none). `partial`: read in part (a text
// listed cut, its form not read): none found then proves nothing, and what was known stays.
export function withCachedLinks(stored, order, found, { partial = false, now = Date.now() } = {}) {
  const key = poKey(order?.company, order?.number);
  const all = linkCacheOf(stored);
  if (!isPoKey(key) || !order?.number) return all;
  if (!found && partial) all[key] = { record: all[key]?.record || null, readAt: now };
  else all[key] = { record: found ? { ...linkRecord(found), noteId: String(found.noteId ?? ''), verified: found.verified === true } : null, readAt: now };
  return all;
}
export function compactLinkCache(stored, now = Date.now()) {
  if (!isMap(stored)) return stored;
  const all = Object.entries(linkCacheOf(stored));
  const kept = all.filter(([, e]) => now - e.readAt <= LINK_CACHE.days * DAY).sort((a, b) => b[1].readAt - a[1].readAt).slice(0, LINK_CACHE.max);
  return kept.length === Object.keys(stored).length ? stored : Object.fromEntries(kept);
}

// What waits in this browser to be written in Talentia (KEYS.linkPending): poKey → { add: { previous, next }, remove:
// { previous, next }, by ({ login, name }), at (ms: the latest change), tries, error (an i18n key: why the last write
// failed), refusedAt (ms: Talentia refused it, tried again a day later), unknownAt (ms: sent, its answer lost: read again,
// never sent again unless the user asks), origin (1.98: the Talentia it is for, lib/waiting.js; '' before) }.
const sides = (v) => ({ previous: refsOf(v?.previous), next: refsOf(v?.next) });
export function pendingOf(stored) {
  const out = {};
  if (!isMap(stored)) return out;
  for (const [key, v] of Object.entries(stored)) {
    if (!isPoKey(key) || !isMap(v)) continue;
    const add = sides(v.add);
    const remove = sides(v.remove);
    if (![add, remove].some((x) => x.previous.length || x.next.length)) continue;
    out[key] = {
      add, remove, by: personOf(v.by), at: Number(v.at) || 0, tries: Number(v.tries) || 0,
      error: typeof v.error === 'string' ? v.error.slice(0, 60) : '', refusedAt: Number(v.refusedAt) || 0,
      ...(Number(v.unknownAt) > 0 ? { unknownAt: Number(v.unknownAt) } : {}),
      origin: originOf(v.origin),
    };
  }
  return out;
}

// The pending changes once `ref` was linked (`on`: true) or unlinked to `other` as `relation` ('previous' | 'next' of
// `ref`): a change cancels its opposite one waiting.
export function withPendingChange(stored, ref, relation, other, on, { by = null, origin = '', now = Date.now() } = {}) {
  const all = pendingOf(stored);
  const key = refKey(ref);
  const was = forOrigin(all, origin)[key] || { add: { previous: [], next: [] }, remove: { previous: [], next: [] }, by: null, at: 0, tries: 0, error: '', refusedAt: 0 };
  const drop = (list) => list.filter((x) => !sameRef(x, other));
  const add = { ...was.add, [relation]: on ? refsOf([...drop(was.add[relation]), other]) : drop(was.add[relation]) };
  const remove = { ...was.remove, [relation]: on ? drop(was.remove[relation]) : refsOf([...drop(was.remove[relation]), other]) };
  all[key] = { add, remove, by: personOf(by) || was.by, at: now, tries: 0, error: '', refusedAt: 0, origin };
  if (![add, remove].some((x) => x.previous.length || x.next.length)) delete all[key];
  const entries = Object.entries(all);
  return entries.length <= MAX_PENDING ? all : Object.fromEntries(entries.sort((a, b) => b[1].at - a[1].at).slice(0, MAX_PENDING));
}

// A PO's links once its pending changes are applied to what its text says (`base`: linkRecord or null).
export function applyPending(base, pending) {
  const out = { previous: [...(base?.previous || [])], next: [...(base?.next || [])] };
  for (const side of RELATIONS) {
    out[side] = refsOf([...out[side].filter((x) => !(pending?.remove?.[side] || []).some((y) => sameRef(x, y))), ...(pending?.add?.[side] || [])]);
  }
  return out;
}
export const sameLinks = (a, b) => RELATIONS.every((side) => (a?.[side] || []).map(refKey).join() === (b?.[side] || []).map(refKey).join());

// ---------------------------------------------------------------- the links as PO Boost knows them

// Every link known (`cache`: linkCacheOf's, `pending`: pendingOf's), each once: Map "A>B" → { from (the previous PO),
// to (the next one), sides: { from, to } }, each side 'talentia' (its verified text says it), 'unverified' (a text not
// verified says it), 'pending' (waiting in this browser) or null (it does not say it), and `read` { from, to }: whether
// that PO's texts were read (a side null on a PO read says it does not hold the link).
export function linkGraph({ cache = {}, pending = {} } = {}) {
  const edges = new Map();
  const edge = (from, to) => {
    const k = `${refKey(from)}>${refKey(to)}`;
    if (!edges.has(k)) edges.set(k, { from, to, sides: { from: null, to: null } });
    return edges.get(k);
  };
  const keys = new Set([...Object.keys(cache), ...Object.keys(pending)]);
  for (const key of keys) {
    const i = key.lastIndexOf('|');
    const me = { company: key.slice(0, i), number: key.slice(i + 1) };
    const rec = cache[key]?.record || null;
    const p = pending[key] || null;
    const state = rec ? (rec.verified ? 'talentia' : 'unverified') : null;
    for (const side of RELATIONS) {
      const told = new Set((rec?.[side] || []).map(refKey));
      for (const other of applyPending(rec, p)[side]) {
        if (sameRef(other, me)) continue;
        const e = side === 'next' ? edge(me, other) : edge(other, me);
        e.sides[side === 'next' ? 'from' : 'to'] = told.has(refKey(other)) && !(p?.add?.[side] || []).some((x) => sameRef(x, other)) ? state : 'pending';
      }
    }
  }
  for (const e of edges.values()) e.read = { from: !!cache[refKey(e.from)], to: !!cache[refKey(e.to)] };
  return edges;
}

// How a link stands: 'both' (both POs' texts in Talentia say it), 'pending' (one side or both waiting in this browser),
// 'oneSided' (only one PO says it: `by` that one), 'unverified' (said only by a text not verified).
export function linkState(e) {
  const s = e.sides;
  if (s.from === 'pending' || s.to === 'pending') return { state: 'pending' };
  if (s.from === 'talentia' && s.to === 'talentia') return { state: 'both' };
  if (s.from === 'talentia' || s.to === 'talentia') return { state: 'oneSided', by: s.from === 'talentia' ? e.from : e.to, other: s.from === 'talentia' ? e.to : e.from };
  return { state: 'unverified', by: s.from ? e.from : e.to };
}

// The chain around `ref`, both ways: { previous: [{ ref, depth (1: linked to it), via (the PO it is linked through),
// edge }], next: [same] }, each PO once each way (a loop, said by hand, is cut there), CHAIN.depth levels and CHAIN.max POs
// at most.
export function chainOf(ref, edges) {
  const out = { previous: [], next: [] };
  for (const [side, near, far] of [['previous', 'to', 'from'], ['next', 'from', 'to']]) {
    const seen = new Set([refKey(ref)]);
    let level = [ref];
    for (let depth = 1; depth <= CHAIN.depth && level.length; depth += 1) {
      const nextLevel = [];
      for (const at of level) {
        for (const e of edges.values()) {
          if (!sameRef(e[near], at) || seen.has(refKey(e[far]))) continue;
          if (out.previous.length + out.next.length >= CHAIN.max) return out;
          seen.add(refKey(e[far]));
          out[side].push({ ref: e[far], depth, via: at, edge: e });
          nextLevel.push(e[far]);
        }
      }
      level = nextLevel;
    }
  }
  return out;
}

// Whether linking `from` as previous of `to` would close a loop: `from` is already after `to` in the chain.
export function wouldLoop(from, to, edges) {
  if (sameRef(from, to)) return true;
  return chainOf(to, edges).next.some((x) => sameRef(x.ref, from));
}

// The links of `ref` as the companion's snapshot says them (1.70, lib/companion-snapshot.js): [{ po, company, relation,
// verified (its text: true signed, false not, null only known in this browser), pending }].
export function linksForSnapshot(ref, { cache = {}, pending = {} } = {}) {
  const key = refKey(ref);
  const rec = cache[key]?.record || null;
  const p = pending[key] || null;
  const out = [];
  for (const side of RELATIONS) {
    const told = new Set((rec?.[side] || []).map(refKey));
    for (const other of applyPending(rec, p)[side]) {
      const waiting = (p?.add?.[side] || []).some((x) => sameRef(x, other));
      const inText = told.has(refKey(other));
      out.push({ po: other.number, company: other.company, relation: side, verified: inText ? rec.verified === true : null, pending: waiting || !inText });
    }
  }
  return { links: out, setBy: rec?.by?.login || null, setOn: rec?.on || null };
}

// ---------------------------------------------------------------- technical notes (1.70)

// Whether a shared note is one of PO Boost's own texts: 'owner' (lib/owner.js), 'links' (this module), 'attributes' (1.97,
// lib/po-attributes.js), else null; a text
// edited by hand since (not verified) too. The PO page's Notes tab hides them unless the user shows them.
export function technicalKind(note) {
  if (parseOwnerText(note)) return 'owner';
  if (parseLinksText(note, {})) return 'links';
  if (parseAttributesText(note)) return 'attributes';
  return null;
}
// The user's choice (settings.technicalNotes): shown or not, for every PO; not by default.
export const TECHNICAL_SETTING = 'technicalNotes';
export const technicalShown = (settings) => settings?.[TECHNICAL_SETTING] === true;
