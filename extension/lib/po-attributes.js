// A PO's attributes in Talentia (1.97, lib/attribute-defs.js says what an attribute and its value are): signed texts on
// the PO, readable in Talentia without PO Boost, one attribute a line with its name, its key, its kind and its value:
//   Type d'achat / Type of purchase [purchase-type, list] : Licenses
//   Période / Period [period, period] : 2026 Q4 - 2027 Q1
//   Défini par / Set by : John DOE (jdoe), 2026-12-28
//   Géré par PO Boost : ... / Managed by PO Boost: ...
//   [PO Boost attributes v1 · 1/2 · mjr0k2abq1z · signature]
// One text when it holds them all, else as many as needed (an attribute is never split): a set, whose parts share an id
// (the moment it was written, then a few random characters) and say how many they are. A set of several texts is written
// whole beside the one before it, which goes once the new one is read back: the newest whole set counts, so a write cut
// short leaves the values as they were. A part missing says incomplete, never empty. The signing key is public
// (lib/owner.js): it tells a text changed by hand, not a deliberate forgery. Pure: no DOM, no Talentia.
import { signedPayload, personOf } from './owner.js';
import { MAX_TEXT, cleanText, sentLength, addedLines, lineLike } from './shared-notes.js';
import { poKey, isPoKey } from './po-key.js';
import { isValidIso } from './format.js';
import { forOrigin, originOf } from './waiting.js';
import { ATTRIBUTE_KINDS, ATTRIBUTE_LIMITS, BUDGET_KEY, cleanValue, isAttributeKey, nameOf, readValue, writtenValue, periodValue } from './attribute-defs.js';

export const ATTRIBUTES_VERSION = 1;
export const ATTRIBUTES_TITLE = 'PO Boost · Attributs / Attributes';
export const MAX_PARTS = 20;
export const MAX_ATTRIBUTES = ATTRIBUTE_LIMITS.attributes;
export const ATTRIBUTE_CACHE = Object.freeze({ max: 12000, days: 400 });
export const MAX_WAITING = 1000;
const DAY = 24 * 3600 * 1000;
const MANAGED = 'Géré par PO Boost : modifiez-les depuis PO Boost. / Managed by PO Boost: change them from PO Boost.';

const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

export class AttributesError extends Error {
  constructor(code, params = {}) {
    super(`Attributes: ${code}`);
    this.name = 'AttributesError';
    this.code = code;
    this.params = params;
    this.i18n = { key: `at.err.${code}`, params };
  }
}

// ---------------------------------------------------------------- entries

// One attribute of a PO: { key, kind, name { en, fr }, value }, checked; null when it is not one.
export function entryOf(v) {
  if (!isMap(v) || !isAttributeKey(v.key) || v.key === BUDGET_KEY || !ATTRIBUTE_KINDS.includes(v.kind)) return null;
  const name = nameOf(v.name);
  const value = typeof v.value === 'string' ? readValue(v.kind, writtenValue(v.kind, v.value)) : null;
  return name && value ? { key: v.key, kind: v.kind, name, value } : null;
}
export const entryFor = (def, value) => ({ key: def.key, kind: def.kind, name: { ...def.name }, value });
export const valuesOf = (entries) => Object.fromEntries((entries || []).map((e) => [e.key, e.value]));

// `entries` with `changes` made ({ key: { kind, name, value } }, '' to remove): in place, new ones last.
export function withChanges(entries, changes) {
  const left = new Map(Object.entries(changes || {}));
  const out = [];
  for (const e of entries || []) {
    const c = left.get(e.key);
    left.delete(e.key);
    if (!c) out.push(e);
    else if (c.value) out.push({ key: e.key, kind: c.kind, name: c.name, value: c.value });
  }
  for (const [key, c] of left) if (c.value) out.push({ key, kind: c.kind, name: c.name, value: c.value });
  return out;
}

// The user's `changes` against what Talentia holds now (`theirs`, entries), from what they saw when changing (`base`,
// { key: value }; null: they saw nothing, the PO not read): { entries (Talentia's with the changes), conflicts, changed }.
// An attribute someone else changed meanwhile, to another value than the user's: a conflict ({ key, kind, name, base,
// mine, theirs }), left as Talentia holds it. Everything else someone changed is kept.
export function mergeChanges(theirs, changes, base) {
  const now = valuesOf(theirs);
  const spelling = (kind, value) => (kind === 'period' ? periodValue(value) : value || '');
  const conflicts = [];
  const take = {};
  for (const [key, c] of Object.entries(changes || {})) {
    const held = spelling(c.kind, now[key]);
    if (held === spelling(c.kind, c.value)) continue;
    const seen = base ? spelling(c.kind, base[key]) : '';
    if (held !== seen && !(base === null && !held)) conflicts.push({ key, kind: c.kind, name: c.name, base: seen, mine: c.value, theirs: held });
    else take[key] = c;
  }
  return { entries: withChanges(theirs, take), conflicts, changed: Object.keys(take).length > 0 };
}

// ---------------------------------------------------------------- the texts

// A set's id: when it was written, in base 36, then three random characters. `after`: an id it must come after, so that a
// computer whose clock is late never writes a set that would count as the older one.
export function newSetId({ now = Date.now(), after = '', random = Math.random } = {}) {
  const at = Math.max(now, after ? setTime(after) + 1 : 0);
  return `${at.toString(36)}${Math.floor(random() * 46656).toString(36).padStart(3, '0')}`;
}
export const setTime = (id) => parseInt(String(id).slice(0, -3), 36) || 0;
const SET_ID = /^[a-z0-9]{10,12}$/;

const payload = (order, set, part, parts, by, on, entries) => ['po-boost-attributes-v1', order.company || '', order.number, set, `${part}/${parts}`,
  by.name, by.login, on, ...entries.map((e) => [e.key, e.kind, e.name.fr, e.name.en, writtenValue(e.kind, e.value)].join('\t'))].join('\n').normalize('NFC');

const entryLine = (e) => `${e.name.fr === e.name.en ? e.name.en : `${e.name.fr} / ${e.name.en}`} [${e.key}, ${e.kind}] : ${writtenValue(e.kind, e.value)}`;
const byLine = (by, on) => `Défini par / Set by : ${by.name ? `${by.name} (${by.login})` : by.login}, ${on}`;
const signatureLine = (set, part, parts, signature) => `[PO Boost attributes v1 · ${part}/${parts} · ${set} · ${signature}]`;

// `entries` as the texts to write on `order`: { set, texts: [{ title, text }] }, each within Talentia's limit. `by`
// ({ login, name }), `on` ('yyyy-MM-dd'). Throws an AttributesError ('tooMany').
export async function attributeTexts(order, { entries, by, on, set = newSetId() }, options) {
  const person = personOf(by);
  const list = entries.map(entryOf);
  if (!order?.number || !person || !isValidIso(on) || !SET_ID.test(set) || !list.length || list.some((e) => !e)) throw new AttributesError('invalid');
  if (list.length > MAX_ATTRIBUTES) throw new AttributesError('tooMany', { max: MAX_ATTRIBUTES });
  const tail = (part, parts, signature) => [byLine(person, on), MANAGED, signatureLine(set, part, parts, signature)];
  const room = MAX_TEXT - sentLength(['', ...tail(MAX_PARTS, MAX_PARTS, 'x'.repeat(24))].join('\n'));
  const groups = [[]];
  let used = 0;
  for (const e of list) {
    const size = sentLength(entryLine(e)) + 2;
    if (used + size > room && groups.at(-1).length) { groups.push([]); used = 0; }
    groups.at(-1).push(e);
    used += size;
  }
  if (groups.length > MAX_PARTS) throw new AttributesError('tooMany', { max: MAX_ATTRIBUTES });
  const texts = [];
  for (const [i, group] of groups.entries()) {
    const signature = await signedPayload(payload(order, set, i + 1, groups.length, person, on, group), options);
    texts.push({
      title: groups.length > 1 ? `${ATTRIBUTES_TITLE} (${i + 1}/${groups.length})` : ATTRIBUTES_TITLE,
      text: [...group.map(entryLine), ...tail(i + 1, groups.length, signature)].join('\n'),
    });
  }
  return { set, texts };
}

// Spaces and dashes as Talentia or a person may have changed them; the signature says whether the values are the same.
const SP = '[ \\t\\u00a0\\u202f]*';
const SIGNATURE = new RegExp(`^${SP}\\[${SP}PO Boost attributes v1${SP}·${SP}(\\d{1,2})${SP}/${SP}(\\d{1,2})${SP}·${SP}([a-z0-9]{10,12})${SP}·${SP}([\\w-]{0,64})${SP}\\]${SP}$`, 'im');
const SET_BY = new RegExp(`^${SP}D[ée]fini par / Set by${SP}:${SP}(.*?)${SP},${SP}(\\d{4}-\\d{2}-\\d{2})${SP}$`, 'im');
const ENTRY = new RegExp(`^${SP}(.+?)${SP}\\[${SP}([a-z0-9-]{1,32})${SP},${SP}([a-z]+)${SP}\\]${SP}:${SP}(.*?)${SP}$`, 'i');
const NOTICE = lineLike(MANAGED);
const DASH = /[\u2010-\u2015\u2212]/g;
const PERSON = /^(.*?)\s*\(([^()\s]+)\)$/;

// One text as read: { set, part, parts, entries, by, on, signature, added }, or null when it is not one of PO Boost's
// attribute texts. `added`: the lines it cannot read or PO Boost did not write, wherever they are. `written`: the entries with their periods as the text spells
// them, when it was written with another spelling than today's; null when it was not.
export function parseAttributesText(note) {
  const text = cleanText(note?.text).normalize('NFC');
  const sign = SIGNATURE.exec(text);
  if (!sign) return null;
  const set = SET_BY.exec(text);
  const who = set ? PERSON.exec(set[1]) : null;
  const by = set ? personOf(who ? { login: who[2], name: who[1] } : { login: set[1], name: '' }) : null;
  const entries = [];
  const written = [];
  const added = [];
  const end = set ? set.index : sign.index;
  for (const line of text.slice(0, end).split('\n')) {
    if (!line.trim()) continue;
    const m = ENTRY.exec(line);
    const names = m ? m[1].split(' / ') : [];
    const entry = m ? entryOf({ key: m[2].toLowerCase(), kind: m[3].toLowerCase(), name: names.length === 2 ? { fr: names[0], en: names[1] } : m[1], value: readValue(m[3].toLowerCase(), m[4]) }) : null;
    if (entry && !entries.some((e) => e.key === entry.key)) {
      entries.push(entry);
      written.push(entry.kind === 'period' ? { ...entry, value: cleanValue(m[4]).replace(DASH, '-') } : entry);
    } else added.push(line.trim());
  }
  added.push(...addedLines(text.slice(end), [SET_BY, NOTICE, SIGNATURE]));
  return { set: sign[3].toLowerCase(), part: Number(sign[1]), parts: Number(sign[2]), entries, by, on: set?.[2] || '', signature: sign[4], added, written: written.some((e, i) => e.value !== entries[i].value) ? written : null };
}

async function verify(parsed, order, options) {
  if (!parsed.by || parsed.added.length || !isValidIso(parsed.on)) return false;
  const signs = async (entries) => parsed.signature === await signedPayload(payload(order, parsed.set, parsed.part, parsed.parts, parsed.by, parsed.on, entries), options);
  return await signs(parsed.entries) || (!!parsed.written && signs(parsed.written));
}

// `order`'s attributes among its texts: { state, entries, by, on, set, parts, missing, notes, others, unread, texts }.
//   state   'none', 'ok', 'incomplete' (a part missing: `missing`, their numbers) or 'unverified' (changed by hand)
//   notes   the texts of the set that counts, in order; `others`: every other attribute text ({ note, verified })
//   unread  an attribute text Talentia listed cut and that could not be read whole: nothing sure can be said
//   texts   those of the set that counts changed by hand: [{ text, added }]
// The newest whole and verified set counts; without one, the newest set.
export async function attributeNotesOf(notes, order, options) {
  const sets = new Map();
  let unread = false;
  for (const note of Array.isArray(notes) ? notes : []) {
    const parsed = parseAttributesText(note);
    if (!parsed) {
      if (note?.cut && String(note.title || '').startsWith(ATTRIBUTES_TITLE)) unread = true;
      continue;
    }
    if (!parsed.part || parsed.part > parsed.parts || parsed.parts > MAX_PARTS) continue;
    const verified = await verify(parsed, order, options);
    if (!sets.has(parsed.set)) sets.set(parsed.set, []);
    sets.get(parsed.set).push({ note, parsed, verified });
  }
  const read = [...sets].map(([set, texts]) => {
    const parts = Math.max(...texts.map((x) => x.parsed.parts));
    const byPart = new Map();
    for (const x of texts) {
      const had = byPart.get(x.parsed.part);
      if (!had || (x.verified && !had.verified)) byPart.set(x.parsed.part, x);
    }
    const missing = Array.from({ length: parts }, (_, i) => i + 1).filter((n) => !byPart.has(n));
    const used = [...byPart.values()].sort((a, b) => a.parsed.part - b.parsed.part);
    const state = missing.length ? 'incomplete' : used.every((x) => x.verified) ? 'ok' : 'unverified';
    return { set, parts, missing, used, state };
  }).sort((a, b) => setTime(b.set) - setTime(a.set) || (a.set < b.set ? 1 : -1));
  const best = read.find((s) => s.state === 'ok') || read[0] || null;
  if (!best) return { state: 'none', entries: [], by: null, on: '', set: '', parts: 0, missing: [], notes: [], others: [], unread, texts: [] };
  const entries = [];
  for (const x of best.used) for (const e of x.parsed.entries) if (!entries.some((y) => y.key === e.key)) entries.push(e);
  const notesUsed = new Set(best.used.map((x) => x.note));
  return {
    state: best.state, entries, by: best.used[0].parsed.by, on: best.used[0].parsed.on, set: best.set, parts: best.parts, missing: best.missing,
    notes: best.used.map((x) => x.note),
    others: [...sets].flatMap(([set, texts]) => texts.filter((x) => !notesUsed.has(x.note)).map((x) => ({ note: x.note, verified: x.verified, set, entries: x.parsed.entries, parts: x.parsed.parts }))),
    unread, texts: best.used.filter((x) => !x.verified).map((x) => ({ text: x.note.text, added: x.parsed.added })),
  };
}

// ---------------------------------------------------------------- what this browser knows of each PO (KEYS.attributeCache)

const STATES = ['none', 'ok', 'incomplete', 'unverified'];
// { poKey: { state, entries, by, on, set, missing, readAt } }: only POs whose texts were read. One that is not here was
// not read yet: said so, never shown as empty.
function cached(v) {
  if (!isMap(v) || !STATES.includes(v.state) || !(Number(v.readAt) > 0)) return null;
  const entries = (Array.isArray(v.entries) ? v.entries : []).filter((e) => isMap(e) && isAttributeKey(e.key) && ATTRIBUTE_KINDS.includes(e.kind) && typeof e.value === 'string' && e.value && isMap(e.name))
    .map((e) => (e.kind === 'period' ? { ...e, value: periodValue(e.value) } : e));
  return {
    state: v.state, entries, by: personOf(v.by), on: isValidIso(v.on) ? v.on : '', set: SET_ID.test(v.set) ? v.set : '',
    missing: Array.isArray(v.missing) ? v.missing.filter(Number.isInteger) : [], readAt: Number(v.readAt),
  };
}
export function attributeCacheOf(stored) {
  const out = {};
  if (!isMap(stored)) return out;
  for (const [key, v] of Object.entries(stored)) {
    const e = isPoKey(key) ? cached(v) : null;
    if (e) out[key] = e;
  }
  return out;
}
// `found` (attributeNotesOf) kept for `order`. `partial`: only some of the PO's texts were read: attributes found count
// when they are not older than those known; none found proves nothing, and a PO not read yet stays so. The stored map
// itself when nothing is to change, so that nothing is written; the same texts read again within a day change nothing.
export function withCachedAttributes(stored, order, found, { partial = false, now = Date.now() } = {}) {
  const all = isMap(stored) ? stored : {};
  const key = poKey(order?.company, order?.number);
  if (!isPoKey(key) || !order?.number || !found) return all;
  const had = cached(all[key]);
  if ((partial || found.unread) && (found.state === 'none' || (had?.set && setTime(found.set) < setTime(had.set)) || (found.state !== 'ok' && had?.state === 'ok'))) return all;
  const next = {
    state: found.state, entries: found.entries.map((e) => ({ ...e })), by: found.by, on: found.on, set: found.set, missing: found.missing, readAt: now,
  };
  const content = (v) => JSON.stringify(cached({ ...v, readAt: 1 }));
  if (had && now - had.readAt < DAY && content(next) === content(had)) return all;
  return { ...all, [key]: next };
}
// The stored map itself when nothing is to be removed, so that nothing is written; an absent key stays absent.
export function compactAttributeCache(stored, now = Date.now()) {
  if (!isMap(stored)) return stored;
  const all = Object.entries(attributeCacheOf(stored));
  const kept = all.filter(([, v]) => now - v.readAt < ATTRIBUTE_CACHE.days * DAY).sort((a, b) => b[1].readAt - a[1].readAt).slice(0, ATTRIBUTE_CACHE.max);
  return kept.length === Object.keys(stored).length ? stored : Object.fromEntries(kept);
}

// The attributes PO texts name ({ key: { kind, name } }), for those no settings here define: the newest text's word.
export function seenAttributes(cache, waiting = {}) {
  const at = {};
  const out = {};
  const see = (e, when) => {
    if (out[e.key] && at[e.key] >= when) return;
    at[e.key] = when;
    out[e.key] = { kind: e.kind, name: e.name };
  };
  for (const v of Object.values(cache || {})) for (const e of v.entries) see(e, setTime(v.set));
  for (const p of Object.values(waiting || {})) for (const [key, c] of Object.entries(p.changes)) see({ key, ...c }, p.at);
  return out;
}

// ---------------------------------------------------------------- changes waiting in this browser (KEYS.attributeWaiting)

// { poKey: { changes: { key: { kind, name, value } }, base: { key: value }, by, at, state, error, conflicts, triedAt, origin } }.
//   origin (1.98): the Talentia it is for (lib/waiting.js), '' before.
//   state  'approval' (Talentia has no texts for the PO yet), 'refused', 'later' (tried again at the next chance),
//          'conflict' (someone changed the same attribute: the user chooses), 'unknown' (sent, the answer not known:
//          never sent again unless asked)
export const WAITING_STATES = Object.freeze(['approval', 'refused', 'later', 'conflict', 'unknown']);
const changeOf = (key, c) => {
  if (!isMap(c) || !isAttributeKey(key) || key === BUDGET_KEY || !ATTRIBUTE_KINDS.includes(c.kind) || !nameOf(c.name)) return null;
  if (c.value === '') return { kind: c.kind, name: nameOf(c.name), value: '' };
  const e = entryOf({ ...c, key });
  return e ? { kind: e.kind, name: e.name, value: e.value } : null;
};
export function waitingOf(stored) {
  const out = {};
  for (const [key, v] of Object.entries(isMap(stored) ? stored : {})) {
    if (!isPoKey(key) || !isMap(v) || !isMap(v.changes)) continue;
    const changes = {};
    for (const [k, c] of Object.entries(v.changes)) {
      const read = changeOf(k, c);
      if (read) changes[k] = read;
    }
    if (!Object.keys(changes).length) continue;
    const base = isMap(v.base) ? Object.fromEntries(Object.entries(v.base).filter(([k, x]) => isAttributeKey(k) && typeof x === 'string')) : null;
    out[key] = {
      changes, base, by: personOf(v.by), at: Number(v.at) || 0, state: WAITING_STATES.includes(v.state) ? v.state : 'later',
      error: typeof v.error === 'string' ? v.error.slice(0, 80) : '', triedAt: Number(v.triedAt) || 0,
      origin: originOf(v.origin),
    };
  }
  return out;
}
// `changes` waiting for `order`, over those already waiting for it. `base`: what the user saw (null: not read); an attribute
// already waiting keeps what was seen when it was first changed, unless the user just chose between two values (`chosen`).
export function withWaiting(stored, order, changes, { base = null, by = null, state = 'approval', error = '', chosen = false, origin = '', now = Date.now() } = {}) {
  const all = waitingOf(stored);
  const key = poKey(order?.company, order?.number);
  if (!isPoKey(key) || !order?.number) return all;
  const had = forOrigin(all, origin)[key];
  if (!all[key] && Object.keys(all).length >= MAX_WAITING) throw new AttributesError('waitingFull', { max: MAX_WAITING });
  const first = chosen || !had?.base ? {} : Object.fromEntries(Object.keys(had.changes).map((k) => [k, had.base[k] || '']));
  const mixed = had?.base || base ? { ...had?.base, ...base, ...first } : null;
  all[key] = { changes: { ...had?.changes, ...changes }, base: mixed, by, at: now, state, error, triedAt: had?.triedAt || 0, origin };
  return waitingOf(all);
}
// What is left waiting for `key` once Talentia holds `entries`: a change it holds is done.
export function settleWaiting(stored, key, entries) {
  const all = waitingOf(stored);
  if (!all[key]) return all;
  const now = valuesOf(entries);
  const left = Object.entries(all[key].changes).filter(([k, c]) => (now[k] || '') !== c.value);
  if (left.length) all[key] = { ...all[key], changes: Object.fromEntries(left) };
  else delete all[key];
  return all;
}

// A PO's attributes as PO Boost knows them now: { state ('unread', 'none', 'ok', 'incomplete', 'unverified'), entries
// (its waiting changes made), waiting (its waiting changes, or null), by, on, missing, readAt }.
export function knownAttributes(key, { cache = {}, waiting = {} } = {}) {
  const c = cache[key] || null;
  const w = waiting[key] || null;
  return {
    state: c?.state || 'unread', entries: w ? withChanges(c?.entries || [], w.changes) : c?.entries || [], waiting: w,
    by: c?.by || null, on: c?.on || '', missing: c?.missing || [], readAt: c?.readAt || 0,
  };
}
