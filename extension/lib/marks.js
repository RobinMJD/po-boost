// Favorites, tags and "Managed by me" for purchase orders, kept in this browser, and how they travel in backups without
// PO numbers or descriptions.
//
// In this browser (store.KEYS.marks):
//   { tags: [{ id, name, color }], pos: { "company|PO number": { fav, tags: [tag id], managed, desc, at } }, pending: [...] }
//   pos      the POs the user marked. `desc` is the PO's description, needed to fingerprint it in a backup.
//   pending  marks imported from a file whose PO Talentia has not shown yet: { salt, ref, fav, tags, managed, period, at }.
//            They are matched, and moved to `pos`, once Talentia's lists show their PO.
// A PO the user follows (favorite or tagged) shows in the lists even when it is a colleague's. A PO the user manages
// (1.43, `managed`) counts as the user's own everywhere Mine does (lib/cover.js ownOrCovered), whether favorites and
// tags are shown or not: a colleague's PO the user takes care of, one by one.
//
// In a backup, each PO is a fingerprint: SHA-256 of a random salt (one per file), the PO's company, number and
// description. The section names no PO. Telling the PO behind a fingerprint takes its exact description (its number is a
// few digits): Talentia's lists give both, and so does the file itself for the POs it holds in clear (sent with PO Boost,
// drafts copied from a PO). The salt only stops lookups prepared in advance; the file is not encrypted. PO Boost finds
// the POs again by fingerprinting the POs in Talentia's lists with the file's salt.
import { checkPeriod } from './pace.js';
import { receiptMonthsOf, monthsForFile, readMonthsData, monthsMerger, isMonth } from './receipt-months.js';
import { orderKey, parsePoKey } from './po-key.js';

export const TAG_COLORS = Object.freeze(['blue', 'green', 'amber', 'red', 'violet', 'pink', 'teal', 'slate']);
// `salts`: files whose marks wait for their PO (a backup has one salt; each file imported brings its own).
export const MARK_LIMITS = Object.freeze({ tags: 50, tagsPerPo: 10, tagName: 30, pos: 2000, pending: 2000, salts: 8 });
export const FINGERPRINT = 'sha256(salt, company, PO number, description)';
const REF = /^[0-9a-f]{64}$/;
const SALT = /^[A-Za-z0-9_-]{16,64}$/;
const TAG_ID = /^[A-Za-z0-9_-]{1,64}$/;
// Characters that change how text shows without being seen (tab and line breaks become spaces).
const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
// A PO's record holds something to keep: a favorite, a tag, or managed by the user.
const holds = (m) => !!m && (m.fav === true || m.tags.length > 0 || m.managed === true);
// `managed` is kept only when true: records and files without it stay as earlier versions wrote them.
const managedPart = (on) => (on === true ? { managed: true } : {});

export const markKey = orderKey;
export const emptyMarks = () => ({ tags: [], pos: {}, pending: [] });

// "100001|90001" → ['100001', '90001'], or null for a key that is not a PO's.
export const splitKey = parsePoKey;

export const isTagId = (id) => typeof id === 'string' && TAG_ID.test(id) && !(id in Object.prototype);

// A tag's name as kept: one line, without invisible characters, spaces collapsed; '' when nothing is left.
export function cleanTagName(name) {
  return String(name ?? '').normalize('NFC').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
}

const sameName = (a, b) => cleanTagName(a).toLocaleLowerCase() === cleanTagName(b).toLocaleLowerCase();

// Why `name` cannot name a tag ('empty', 'long', 'taken'), or null. `exceptId`: the tag being renamed.
export function tagProblem(name, tags, exceptId = null) {
  const clean = cleanTagName(name);
  if (!clean) return 'empty';
  if ([...clean].length > MARK_LIMITS.tagName) return 'long';
  if ((tags || []).some((tg) => tg.id !== exceptId && sameName(tg.name, clean))) return 'taken';
  return null;
}

// What this browser holds, whatever it is: anything unreadable is left out.
export function marksOf(value) {
  const v = isMap(value) ? value : {};
  const tags = [];
  for (const tg of Array.isArray(v.tags) ? v.tags : []) {
    if (!isMap(tg) || !isTagId(tg.id) || tags.some((x) => x.id === tg.id) || tagProblem(tg.name, tags)) continue;
    tags.push({ id: tg.id, name: cleanTagName(tg.name), color: TAG_COLORS.includes(tg.color) ? tg.color : TAG_COLORS[0] });
    if (tags.length >= MARK_LIMITS.tags) break;
  }
  const ids = new Set(tags.map((tg) => tg.id));
  const tagsOf = (list) => [...new Set(Array.isArray(list) ? list.filter((id) => ids.has(id)) : [])].slice(0, MARK_LIMITS.tagsPerPo);
  const pos = {};
  for (const [key, m] of Object.entries(isMap(v.pos) ? v.pos : {})) {
    if (!splitKey(key) || !isMap(m)) continue;
    const entry = { fav: m.fav === true, tags: tagsOf(m.tags), ...managedPart(m.managed), desc: typeof m.desc === 'string' ? m.desc : '', at: Number(m.at) || 0 };
    if (holds(entry)) pos[key] = entry;
  }
  const salts = new Set();
  const pending = (Array.isArray(v.pending) ? v.pending : []).filter((p) => isMap(p) && SALT.test(p.salt) && REF.test(p.ref)).map((p) => ({
    salt: p.salt, ref: p.ref, fav: p.fav === true, tags: tagsOf(p.tags), ...managedPart(p.managed),
    period: isMap(p.period) && !checkPeriod(p.period) ? { start: p.period.start, end: p.period.end } : null, at: Number(p.at) || 0,
    ...(pendingMonths(p.months) ? { months: pendingMonths(p.months) } : {}),
  })).filter((p) => holds(p) || p.period || p.months).filter((p) => {
    if (!salts.has(p.salt) && salts.size >= MARK_LIMITS.salts) return false;
    salts.add(p.salt);
    return true;
  }).slice(0, MARK_LIMITS.pending);
  return { tags, pos, pending };
}

// Receipt months waiting with a mark ({ nr, got, none }, lib/receipt-months.js), read as kept; null when none.
function pendingMonths(m) {
  if (!isMap(m)) return null;
  const nr = Object.fromEntries(Object.entries(isMap(m.nr) ? m.nr : {}).filter(([ym, at]) => isMonth(ym) && Number(at) > 0));
  const got = Object.fromEntries(Object.entries(isMap(m.got) ? m.got : {}).filter(([ym, r]) => isMonth(ym) && isMap(r) && String(r.day || '').slice(0, 7) === ym)
    .map(([ym, r]) => [ym, { day: r.day, by: '' }]));
  const none = (Array.isArray(m.none) ? m.none : []).filter((ym) => isMonth(ym) && !own(got, ym));
  return Object.keys(nr).length || Object.keys(got).length || none.length ? { nr, got, none } : null;
}

// Two sets of receipt months as one: the first one's months stay, the second adds the others.
function unionMonths(a, b) {
  if (!a || !b) return a || b || null;
  const nr = { ...b.nr, ...a.nr };
  const got = { ...b.got, ...a.got };
  const none = [...new Set([...a.none, ...b.none])].filter((ym) => !own(got, ym)).sort();
  return { nr, got, none };
}

export const markOf = (marks, order) => (own(marks.pos, markKey(order)) ? marks.pos[markKey(order)] : null);
export const isFavorite = (marks, order) => !!markOf(marks, order)?.fav;
export const tagsOfOrder = (marks, order) => (markOf(marks, order)?.tags || []).map((id) => marks.tags.find((tg) => tg.id === id)).filter(Boolean);
// Followed: a favorite, or tagged. Such a PO shows in the lists even when it is a colleague's.
export const isFollowed = (marks, order) => { const m = markOf(marks, order); return !!m && (m.fav || m.tags.length > 0); };
// Managed by the user (1.43): a colleague's PO that counts as the user's own (lib/cover.js ownOrCovered). The user's own
// claim, in this browser: it still counts once the PO's owner (1.66, lib/owner.js) is someone else; a PO the user owns
// is Mine already (`mine`).
export const isManaged = (marks, order) => !!order && !order.mine && markOf(marks, order)?.managed === true;
// Marked "Managed by me", whoever owns it now (1.67: a PO the user manages, then became the owner of, is still one of
// those the filter shows, as its count says).
export const markedManaged = (marks, order) => !!order && markOf(marks, order)?.managed === true;

// Only favorites, POs managed by the user and/or POs with one of `tags` (ids), when asked.
export function matchesMarks(marks, order, { favorites = false, managed = false, tags = [] } = {}) {
  const m = markOf(marks, order);
  if (favorites && !m?.fav) return false;
  if (managed && !markedManaged(marks, order)) return false;
  if (tags.length && !tags.some((id) => m?.tags.includes(id))) return false;
  return true;
}

// ---------------------------------------------------------------- changes (pure: each returns new marks)

function withEntry(marks, order, change, now) {
  const key = markKey(order);
  if (!splitKey(key)) return marks;
  const before = own(marks.pos, key) ? marks.pos[key] : { fav: false, tags: [], desc: '', at: 0 };
  const next = change(before);
  const entry = { fav: next.fav === true, tags: next.tags, ...managedPart(next.managed), desc: String(order.description || before.desc || ''), at: now };
  const pos = { ...marks.pos };
  if (holds(entry)) {
    if (!own(pos, key) && Object.keys(pos).length >= MARK_LIMITS.pos) return marks;
    pos[key] = entry;
  } else delete pos[key];
  return { ...marks, pos };
}

export const setFavorite = (marks, order, on, now = Date.now()) => withEntry(marks, order, (e) => ({ ...e, fav: !!on }), now);
// Managed by the user, or no longer. Never one of the user's own POs (they count as Mine already).
export const setManaged = (marks, order, on, now = Date.now()) => (on && order?.mine ? marks : withEntry(marks, order, (e) => ({ ...e, managed: !!on }), now));

export function addTag(marks, order, tagId, now = Date.now()) {
  if (!marks.tags.some((tg) => tg.id === tagId)) return marks;
  return withEntry(marks, order, (e) => ({ ...e, tags: e.tags.includes(tagId) || e.tags.length >= MARK_LIMITS.tagsPerPo ? e.tags : [...e.tags, tagId] }), now);
}

export const removeTag = (marks, order, tagId, now = Date.now()) => withEntry(marks, order, (e) => ({ ...e, tags: e.tags.filter((id) => id !== tagId) }), now);

export const newTagId = () => `g_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

// A new tag (its colour: the first one no tag has yet), as { marks, tag }; `tag` null when the name cannot be used or
// the tags are full. A name already used gives that tag.
export function createTag(marks, name, { id = newTagId() } = {}) {
  const existing = marks.tags.find((tg) => sameName(tg.name, name));
  if (existing) return { marks, tag: existing };
  if (tagProblem(name, marks.tags) || marks.tags.length >= MARK_LIMITS.tags) return { marks, tag: null };
  const used = new Set(marks.tags.map((tg) => tg.color));
  const color = TAG_COLORS.find((c) => !used.has(c)) || TAG_COLORS[marks.tags.length % TAG_COLORS.length];
  const tag = { id, name: cleanTagName(name), color };
  return { marks: { ...marks, tags: [...marks.tags, tag] }, tag };
}

export function renameTag(marks, id, name) {
  if (tagProblem(name, marks.tags, id)) return marks;
  return { ...marks, tags: marks.tags.map((tg) => (tg.id === id ? { ...tg, name: cleanTagName(name) } : tg)) };
}

export function recolorTag(marks, id, color) {
  if (!TAG_COLORS.includes(color)) return marks;
  return { ...marks, tags: marks.tags.map((tg) => (tg.id === id ? { ...tg, color } : tg)) };
}

// The tag goes, from every PO too; a PO left with nothing is no longer followed (one the user manages stays).
export function deleteTag(marks, id) {
  const pos = {};
  for (const [key, m] of Object.entries(marks.pos)) {
    const entry = { ...m, tags: m.tags.filter((x) => x !== id) };
    if (holds(entry)) pos[key] = entry;
  }
  const pending = marks.pending.map((p) => ({ ...p, tags: p.tags.filter((x) => x !== id) })).filter((p) => holds(p) || p.period || p.months);
  return { tags: marks.tags.filter((tg) => tg.id !== id), pos, pending };
}

// Whether a PO holds tag `id`: one shown, or one a backup brought that Talentia has not shown yet (`pending`).
export const tagInUse = (marks, id) => Object.values(marks.pos).some((m) => m.tags.includes(id)) || marks.pending.some((p) => p.tags.includes(id));

// How many POs carry each tag, how many are favorites, and how many the user manages.
export function markCounts(marks) {
  const tags = Object.fromEntries(marks.tags.map((tg) => [tg.id, 0]));
  let favorites = 0;
  let managed = 0;
  for (const m of Object.values(marks.pos)) {
    if (m.fav) favorites += 1;
    if (m.managed) managed += 1;
    for (const id of m.tags) if (own(tags, id)) tags[id] += 1;
  }
  return { favorites, managed, tags };
}

// ---------------------------------------------------------------- fingerprints

const encoder = new TextEncoder();
export const normalizeDescription = (s) => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('fr');

export function newSalt() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// What a PO's fingerprint is made of, fixed for good: favorites, tags and periods kept in backups and waiting for Talentia
// are found again only with the same (it predates the extension's name).
const FINGERPRINT_DOMAIN = 'easy-po:po:1';

export async function poFingerprint(salt, company, number, description) {
  const text = [FINGERPRINT_DOMAIN, salt, String(company || ''), String(number || ''), normalizeDescription(description)].join('\n');
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', encoder.encode(text)));
  return [...hash].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Fingerprints already made, by salt and PO: Talentia's lists change little from one refresh to the next.
const made = new Map();
const MADE_LIMIT = 20000;
// At most this many new fingerprints in one go, whatever a file holds: matching never keeps PO Boost busy for long. What
// was not matched is tried again at the next refresh of the lists.
export const MATCH_BUDGET = 20000;

// Fingerprints of Talentia's POs for each salt of `entries` (items of a file, or pending marks; MARK_LIMITS.salts at
// most): Map(salt → Map(ref → { key, desc })). POs without a description cannot be matched. Stops when `signal` aborts
// (a newer match superseded this one) or the budget is spent.
async function fingerprintsFor(entries, orders, { budget = MATCH_BUDGET, signal = null } = {}) {
  const out = new Map();
  let left = budget;
  for (const salt of [...new Set(entries.map((e) => e.salt))].slice(0, MARK_LIMITS.salts)) {
    const refs = new Map();
    out.set(salt, refs);
    for (const o of orders || []) {
      if (signal?.aborted) return out;
      const key = markKey(o);
      const desc = normalizeDescription(o.description);
      if (!splitKey(key) || !desc) continue;
      const id = [salt, o.company, o.number, desc].join('\n');
      let ref = made.get(id);
      if (!ref) {
        if (left <= 0) return out;
        left -= 1;
        ref = await poFingerprint(salt, o.company, o.number, o.description);
        if (made.size >= MADE_LIMIT) made.delete(made.keys().next().value);
        made.set(id, ref);
      }
      refs.set(ref, { key, desc: String(o.description) });
    }
  }
  return out;
}

// For each entry ({ salt, ref }), the PO of Talentia's lists it is, or null. `options`: { budget, signal }.
export async function matchFingerprints(entries, orders, options = {}) {
  const bySalt = await fingerprintsFor(entries, orders, options);
  return entries.map((e) => bySalt.get(e.salt)?.get(e.ref) || null);
}

// ---------------------------------------------------------------- backups

const isoOf = (ts) => (Number(ts) > 0 ? new Date(Number(ts)).toISOString() : null);

// The favorites, tags, POs managed, PO periods and receipt months of a backup, as { section, skipped }. `periods`:
// store.KEYS.periods; `months`: store.KEYS.receiptMonths; `orders`: Talentia's lists, for the description of a PO whose
// period was set by an earlier version (it did not keep it). `skipped`: POs whose description is unknown, which cannot be fingerprinted (they
// stay in this browser).
export async function exportMarks({ marks: value, periods = {}, orders = [], months: monthsValue = null } = {}, { salt = newSalt() } = {}) {
  const marks = marksOf(value);
  const rm = receiptMonthsOf(monthsValue);
  const byKey = new Map((orders || []).map((o) => [markKey(o), o]));
  const periodOf = (key) => {
    const p = isMap(periods) && own(periods, key) ? periods[key] : null;
    return isMap(p) && !checkPeriod(p) ? p : null;
  };
  const keys = new Set([...Object.keys(marks.pos), ...Object.keys(isMap(periods) ? periods : {}), ...Object.keys(rm.pos)]);
  const items = [];
  let skipped = 0;
  for (const key of keys) {
    const parts = splitKey(key);
    const mark = own(marks.pos, key) ? marks.pos[key] : null;
    const period = periodOf(key);
    const monthsEntry = own(rm.pos, key) ? rm.pos[key] : null;
    const months = monthsForFile(monthsEntry);
    if (!parts || (!mark && !period && !months)) continue;
    // Talentia's description first: the one kept may be older (a PO renamed since would no longer match).
    const listed = byKey.get(key)?.description;
    const desc = (normalizeDescription(listed) ? listed : '') || mark?.desc || (typeof period?.desc === 'string' ? period.desc : '') || monthsEntry?.desc || '';
    if (!normalizeDescription(desc)) {
      skipped += 1;
      continue;
    }
    items.push({
      ref: await poFingerprint(salt, parts[0], parts[1], desc),
      ...(mark?.fav ? { favorite: true } : {}), ...(mark?.tags.length ? { tags: [...mark.tags] } : {}), ...(mark?.managed ? { managed: true } : {}),
      ...(period ? { period: { start: period.start, end: period.end } } : {}),
      ...(months ? { months } : {}),
      setAt: isoOf(Math.max(mark?.at || 0, Number(period?.at) || 0, monthsEntry?.at || 0)),
    });
  }
  for (const p of marks.pending) {
    items.push({
      salt: p.salt, ref: p.ref, ...(p.fav ? { favorite: true } : {}), ...(p.tags.length ? { tags: [...p.tags] } : {}), ...(p.managed ? { managed: true } : {}),
      ...(p.period ? { period: { ...p.period } } : {}), ...(p.months ? { months: monthsForFile(p.months) } : {}), setAt: isoOf(p.at),
    });
  }
  // In no particular order: the file does not tell which PO was marked first.
  items.sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
  return { section: { hash: FINGERPRINT, salt, tags: marks.tags.map(({ id, name, color }) => ({ id, name, color })), items }, skipped };
}

// The marks section of a file, read strictly: `fail(where)` throws for anything damaged.
export function readMarksSection(v, { fail, readDate }) {
  if (v == null) return null;
  if (!isMap(v) || (v.salt != null && !(typeof v.salt === 'string' && SALT.test(v.salt)))) fail({ part: 'marks' });
  const tags = [];
  const tagList = v.tags ?? [];
  if (!Array.isArray(tagList) || tagList.length > MARK_LIMITS.tags) fail({ part: 'marks' });
  tagList.forEach((tg, i) => {
    const where = { part: 'marks', index: i + 1 };
    if (!isMap(tg) || !isTagId(tg.id) || tags.some((x) => x.id === tg.id)) fail(where);
    const name = cleanTagName(tg.name);
    if (!name || [...name].length > MARK_LIMITS.tagName) fail(where);
    tags.push({ id: tg.id, name, color: TAG_COLORS.includes(tg.color) ? tg.color : TAG_COLORS[0] });
  });
  const ids = new Set(tags.map((tg) => tg.id));
  const list = v.items ?? [];
  if (!Array.isArray(list) || list.length > MARK_LIMITS.pos + MARK_LIMITS.pending) fail({ part: 'marks' });
  // A backup has its own salt, and those of the files imported before whose POs were not found yet: a few at most.
  if (new Set([v.salt, ...list.map((x) => (isMap(x) ? x.salt : null))].filter((x) => x != null)).size > MARK_LIMITS.salts) fail({ part: 'marks' });
  const seen = new Set();
  const items = [];
  list.forEach((x, i) => {
    const where = { part: 'marks', index: i + 1 };
    if (!isMap(x) || typeof x.ref !== 'string' || !REF.test(x.ref)) fail(where);
    const salt = x.salt ?? v.salt;
    if (typeof salt !== 'string' || !SALT.test(salt)) fail(where);
    if (x.favorite != null && typeof x.favorite !== 'boolean') fail(where);
    if (x.managed != null && typeof x.managed !== 'boolean') fail(where);
    const itemTags = x.tags ?? [];
    if (!Array.isArray(itemTags) || itemTags.length > MARK_LIMITS.tagsPerPo || itemTags.some((id) => !ids.has(id))) fail(where);
    let period = null;
    if (x.period != null) {
      if (!isMap(x.period) || checkPeriod(x.period)) fail(where);
      period = { start: x.period.start, end: x.period.end };
    }
    const months = readMonthsData(x.months, { fail: () => fail(where), readDate: (d) => readDate(d, where) });
    const item = { salt, ref: x.ref, fav: x.favorite === true, tags: [...new Set(itemTags)], ...managedPart(x.managed), period, months, at: readDate(x.setAt, where) ?? 0 };
    if (!holds(item) && !item.period && !item.months) return;
    // Twice the same PO: the first one.
    if (seen.has(`${salt}:${x.ref}`)) return;
    seen.add(`${salt}:${x.ref}`);
    items.push(item);
  });
  return { tags, items };
}

// The file's tags against this browser's: one of the same name is the same tag; the others are added as long as there
// is room. Returns { map: file id → local id, add: [new tags], full: [file tags left out, MARK_LIMITS.tags reached] }.
export function mapTags(fileTags, localTags, { newId = newTagId } = {}) {
  const map = new Map();
  const add = [];
  const full = [];
  for (const tg of fileTags) {
    const same = [...localTags, ...add].find((x) => sameName(x.name, tg.name));
    if (same) map.set(tg.id, same.id);
    else if (localTags.length + add.length < MARK_LIMITS.tags) {
      const tag = { id: newId(), name: tg.name, color: tg.color };
      add.push(tag);
      map.set(tg.id, tag.id);
    } else full.push(tg);
  }
  return { map, add, full };
}

// Adds `entries` ({ key, desc, fav, tags (local ids), managed, period, months, at }) to this browser's marks, periods and
// receipt months (`monthsValue`, store.KEYS.receiptMonths): a favorite stays one, so does a PO managed, tags add up (up to
// 10 per PO), a period already set stays, months add to what this browser knows. Returns { marks, periods, months,
// changed, full }: `changed` counts the POs that gained something, `full` lists the entries whose favorite, tags or managed found no room (PO Boost marks
// MARK_LIMITS.pos POs at most; their period and months, if any, are kept all the same).
export function mergeMarks(marks, periods, entries, monthsValue = null) {
  const months = monthsMerger(receiptMonthsOf(monthsValue));
  const pos = { ...marks.pos };
  const nextPeriods = { ...(isMap(periods) ? periods : {}) };
  const ids = new Set(marks.tags.map((tg) => tg.id));
  let count = Object.keys(pos).length;
  let changed = 0;
  const full = [];
  for (const e of entries) {
    if (!splitKey(e.key)) continue;
    const before = own(pos, e.key) ? pos[e.key] : null;
    const tags = [...new Set([...(before?.tags || []), ...(e.tags || []).filter((id) => ids.has(id))])].slice(0, MARK_LIMITS.tagsPerPo);
    const fav = !!before?.fav || !!e.fav;
    const managed = !!before?.managed || !!e.managed;
    const entry = { fav, tags, ...managedPart(managed), desc: e.desc || before?.desc || '', at: Math.max(before?.at || 0, e.at || 0) };
    let gained = fav !== !!before?.fav || managed !== !!before?.managed || tags.length !== (before?.tags.length || 0);
    if (holds(entry) && (before || count < MARK_LIMITS.pos)) {
      if (!before) count += 1;
      pos[e.key] = entry;
    } else {
      if (holds(entry)) full.push(e);
      gained = false;
    }
    const hasPeriod = isMap(nextPeriods[e.key]) && !checkPeriod(nextPeriods[e.key]);
    if (e.period && !hasPeriod) {
      nextPeriods[e.key] = { start: e.period.start, end: e.period.end, at: e.at || Date.now(), desc: e.desc || '' };
      gained = true;
    }
    if (e.months && months.merge(e.key, e.desc || '', e.months)) gained = true;
    if (gained) changed += 1;
  }
  return { marks: { ...marks, pos }, periods: nextPeriods, months: months.done(), changed, full };
}

// Adds marks waiting for their PO (entries: { salt, ref, fav, tags, managed, period, at }). One already waiting for the
// same PO takes what the new one adds: a favorite stays one, so does managed, tags add up (up to 10), its period stays.
// Returns { pending, added, grown, full }: `added` new entries, `grown` waiting ones that gained something, `full` those
// left out (MARK_LIMITS.pending reached).
export function addPending(pending, entries) {
  const next = [...pending];
  const index = new Map(next.map((p, i) => [`${p.salt}:${p.ref}`, i]));
  const salts = new Set(next.map((p) => p.salt));
  let added = 0;
  let grown = 0;
  const full = [];
  for (const e of entries) {
    const tags = [...new Set(e.tags || [])].slice(0, MARK_LIMITS.tagsPerPo);
    if (!(e.fav || tags.length || e.managed || e.period || e.months)) continue;
    const id = `${e.salt}:${e.ref}`;
    if (index.has(id)) {
      const p = next[index.get(id)];
      const months = unionMonths(p.months || null, e.months || null);
      const merged = {
        ...p, fav: p.fav || !!e.fav, tags: [...new Set([...p.tags, ...tags])].slice(0, MARK_LIMITS.tagsPerPo), ...managedPart(!!p.managed || !!e.managed),
        period: p.period || e.period || null, ...(months ? { months } : {}),
      };
      if (merged.fav !== p.fav || !!merged.managed !== !!p.managed || merged.tags.length !== p.tags.length || merged.period !== p.period
        || JSON.stringify(months) !== JSON.stringify(p.months || null)) {
        next[index.get(id)] = { ...merged, at: Math.max(p.at || 0, e.at || 0) };
        grown += 1;
      }
      continue;
    }
    if (next.length >= MARK_LIMITS.pending || (!salts.has(e.salt) && salts.size >= MARK_LIMITS.salts)) {
      full.push(e);
      continue;
    }
    salts.add(e.salt);
    index.set(id, next.length);
    next.push({ salt: e.salt, ref: e.ref, fav: !!e.fav, tags, ...managedPart(!!e.managed), period: e.period || null, ...(e.months ? { months: e.months } : {}), at: e.at || 0 });
    added += 1;
  }
  return { pending: next, added, grown, full };
}

// Pending marks Talentia's lists now show: moved into `pos` (and periods, receipt months), from what this browser holds
// now (`found`: { salt, ref, key, desc } of the pending entries matchFingerprints matched). Returns { marks, periods,
// months, resolved, changed }: `resolved` entries left the waiting list, `changed` POs gained something. One whose
// favorite, tags or managed find no room (MARK_LIMITS.pos) keeps waiting, whole: merging it again later adds nothing twice.
export function resolvePending(marksValue, periods, found, monthsValue = null) {
  const marks = marksOf(marksValue);
  const keyOf = new Map(found.map((f) => [`${f.salt}:${f.ref}`, f]));
  const entries = [];
  const pending = [];
  for (const p of marks.pending) {
    const hit = keyOf.get(`${p.salt}:${p.ref}`);
    if (hit) entries.push({ key: hit.key, desc: hit.desc, fav: p.fav, tags: p.tags, ...managedPart(p.managed), period: p.period, months: p.months, at: p.at, waiting: p });
    else pending.push(p);
  }
  if (!entries.length) return { marks, periods, months: monthsValue == null ? null : receiptMonthsOf(monthsValue), resolved: 0, changed: 0 };
  const merged = mergeMarks({ ...marks, pending }, periods, entries, monthsValue);
  const kept = merged.full.map((e) => e.waiting);
  return {
    marks: { ...merged.marks, pending: [...pending, ...kept] }, periods: merged.periods, months: merged.months, resolved: entries.length - kept.length, changed: merged.changed,
  };
}

// The descriptions kept for fingerprints, as Talentia's lists now give them (a PO renamed since keeps matching).
// Returns { marks, periods, changed } (changed: how many records were updated).
export function withDescriptions(marksValue, periods, orders) {
  const marks = marksOf(marksValue);
  const current = new Map();
  for (const o of orders || []) if (normalizeDescription(o.description)) current.set(markKey(o), String(o.description));
  let changed = 0;
  // Only a change the fingerprint sees (not spaces or case, which differ between Talentia's lists).
  const fresh = (key, desc) => {
    const now = current.get(key);
    return now !== undefined && normalizeDescription(now) !== normalizeDescription(desc) ? now : null;
  };
  const pos = { ...marks.pos };
  for (const [key, m] of Object.entries(pos)) {
    const desc = fresh(key, m.desc);
    if (desc !== null) {
      pos[key] = { ...m, desc };
      changed += 1;
    }
  }
  const nextPeriods = { ...(isMap(periods) ? periods : {}) };
  for (const [key, p] of Object.entries(nextPeriods)) {
    if (!isMap(p) || checkPeriod(p)) continue;
    const desc = fresh(key, p.desc);
    if (desc !== null) {
      nextPeriods[key] = { ...p, desc };
      changed += 1;
    }
  }
  return { marks: { ...marks, pos }, periods: nextPeriods, changed };
}
