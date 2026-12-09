// Follow-ups (1.66): the user's own chasing of a PO, kept in this browser (store.KEYS.followups) and in backups with the
// notes on POs unless the user leaves them out (lib/backup.js): who was asked to receive or approve it, when and by whom,
// and the day to look at it again (Home's "To check again today", ui/followups.js). Never sent anywhere.
//   { "company|PO number": { chases: [{ at, to: { login, name }, kind: 'receive' | 'approve', by }], next: 'YYYY-MM-DD' | null,
//     note, at (last change), gone (the day Talentia's lists, read in full, no longer showed it) } }
// A PO's follow-up is forgotten GONE_DAYS after its PO left Talentia's open lists (received in full, closed, deleted), or
// once nothing is left in it; MAX_FOLLOWUPS POs at most, the latest changed kept. Pure functions.
import { orderKey, isPoKey, parsePoKey, stillListed } from './po-key.js';

export const MAX_FOLLOWUPS = 2000;
export const MAX_CHASES = 20;
export const MAX_FOLLOWUP_NOTE = 200;
export const GONE_DAYS = 90;
export const CHASE_KINDS = Object.freeze(['receive', 'approve']);
export const followupKey = orderKey;

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const text = (v, max) => String(v ?? '').replace(INVISIBLE, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
export const isDay = (v) => {
  if (typeof v !== 'string' || !DAY.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDate() === d;
};

// `iso` plus `n` days (ISO days, calendar arithmetic).
export function addDays(iso, n) {
  const [y, m, d] = String(iso).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

// A person as kept: their code and name, each short; null without either.
function personOf(v) {
  if (!isMap(v)) return null;
  const login = text(v.login, 64);
  const name = text(v.name, 120);
  return login || name ? { login, name } : null;
}

function chaseOf(c) {
  if (!isMap(c) || !CHASE_KINDS.includes(c.kind) || !(Number(c.at) > 0)) return null;
  const to = personOf(c.to);
  if (!to) return null;
  const by = text(c.by, 64);
  return { at: Number(c.at), to, kind: c.kind, ...(by ? { by } : {}) };
}

// One PO's follow-up, read strictly; null when nothing is left in it.
function entryOf(e) {
  if (!isMap(e)) return null;
  const chases = (Array.isArray(e.chases) ? e.chases : []).map(chaseOf).filter(Boolean).sort((a, b) => a.at - b.at).slice(-MAX_CHASES);
  const next = isDay(e.next) ? e.next : null;
  const note = text(e.note, MAX_FOLLOWUP_NOTE);
  if (!chases.length && !next && !note) return null;
  return { chases, next, ...(note ? { note } : {}), at: Number(e.at) || 0, ...(isDay(e.gone) ? { gone: e.gone } : {}) };
}

// What this browser keeps, read strictly.
export function followupsOf(value) {
  const out = {};
  if (!isMap(value)) return out;
  for (const [key, e] of Object.entries(value)) {
    if (!isPoKey(key)) continue;
    const entry = entryOf(e);
    if (entry) out[key] = entry;
  }
  return out;
}

// `order`'s follow-up, or null.
export const followupOf = (map, order) => (order?.number ? map?.[followupKey(order)] || null : null);
// Its latest chase, or null.
export const lastChase = (entry) => entry?.chases?.[entry.chases.length - 1] || null;

// The kept follow-ups with `order`'s changed by `fn(entry)` (a blank one when it has none; returning null clears it):
// the value as it was when nothing changes.
function change(value, order, fn, now) {
  const key = followupKey(order);
  if (!isPoKey(key)) return value;
  const map = followupsOf(value);
  const before = map[key] || { chases: [], next: null, at: 0 };
  const after = fn({ ...before, chases: [...before.chases] });
  const entry = after ? entryOf({ ...after, at: now }) : null;
  const same = (a, b) => JSON.stringify(a ? { ...a, at: 0 } : null) === JSON.stringify(b ? { ...b, at: 0 } : null);
  if (same(map[key] || null, entry)) return value;
  if (entry) map[key] = entry;
  else delete map[key];
  return compactFollowups(map);
}

// Each of `orders` chased: `chase` { to: { login, name }, kind, by } at `now`, and, when `next` is given and the PO has
// none later, its next check then.
export function withChase(value, orders, { to, kind, by = '', next = null }, now = Date.now()) {
  return (Array.isArray(orders) ? orders : [orders]).reduce((acc, o) => change(acc, o, (e) => ({
    ...e, chases: [...e.chases, { at: now, to, kind, by }], next: next && (!e.next || e.next < next) ? next : e.next,
  }), now), value);
}

// `order`'s next check set to `next` (ISO day), or none (null).
export const withNext = (value, order, next, now = Date.now()) => change(value, order, (e) => ({ ...e, next: isDay(next) ? next : null }), now);
// `order`'s short note (empty: none).
export const withFollowupNote = (value, order, note, now = Date.now()) => change(value, order, (e) => ({ ...e, note: text(note, MAX_FOLLOWUP_NOTE) }), now);
// `order`'s follow-up forgotten.
export const withoutFollowup = (value, order, now = Date.now()) => change(value, order, () => null, now);
// Looked at again later: its next check `days` days after `today`.
export const snoozed = (value, order, days, today, now = Date.now()) => withNext(value, order, addDays(today, days), now);

// The follow-ups to look at again on `today` (their next check is today or past), the oldest first: [{ key, company,
// number, entry }].
export function dueFollowups(map, today) {
  return Object.entries(map || {}).filter(([, e]) => e?.next && e.next <= today)
    .map(([key, entry]) => {
      const [company, number] = parsePoKey(key) || ['', ''];
      return { key, company, number, entry };
    })
    .sort((a, b) => a.entry.next.localeCompare(b.entry.next) || a.number.localeCompare(b.number, 'en', { numeric: true }));
}

// Talentia's open lists of a company read in full on `today`, showing `orders` (lib/po-key.js stillListed): a PO they no
// longer show is marked gone from today (its follow-up forgotten GONE_DAYS later), one they show again is not. The value
// itself when nothing changes.
export function withGone(value, orders, company, today) {
  const map = followupsOf(value);
  const kept = stillListed(orders, company);
  const listed = new Set((orders || []).map(orderKey));
  let changed = false;
  for (const [key, e] of Object.entries(map)) {
    if (!kept(key) && !e.gone) {
      map[key] = { ...e, gone: today };
      changed = true;
    } else if (listed.has(key) && e.gone) {
      const { gone, ...rest } = e;
      map[key] = rest;
      changed = true;
    }
  }
  return changed ? map : value;
}

// Those gone for GONE_DAYS or more on `today` forgotten, and MAX_FOLLOWUPS at most (the latest changed kept). The value
// itself when nothing goes.
export function compactFollowups(value, today = null) {
  if (!isMap(value)) return value;
  const map = followupsOf(value);
  const limit = today ? addDays(today, -GONE_DAYS) : null;
  let entries = Object.entries(map).filter(([, e]) => !(limit && e.gone && e.gone <= limit));
  const same = isMap(value) && entries.length === Object.keys(value).length && entries.length <= MAX_FOLLOWUPS
    && entries.every(([k, e]) => JSON.stringify(e) === JSON.stringify(value[k]));
  if (same) return value;
  entries = entries.sort((a, b) => b[1].at - a[1].at).slice(0, MAX_FOLLOWUPS);
  return Object.fromEntries(entries);
}

// ---------------------------------------------------------------- backups (lib/backup.js)

const isoOf = (ts) => (Number(ts) > 0 ? new Date(Number(ts)).toISOString() : null);

// The follow-ups as a backup holds them, the latest changed first: [{ company, number, chases: [{ at (ISO), to, kind,
// by? }], next?, note?, at }] (`gone` stays in this browser: its PO is still shown or not where the file is opened).
// A colleague with a login is kept by login only: names stay in this browser (lib/people.js); a VDoc approver, who has
// none, by name.
export function followupsForFile(value) {
  const fileTo = (to) => (to.login ? { login: to.login, name: '' } : to);
  return Object.entries(followupsOf(value)).sort((a, b) => b[1].at - a[1].at).map(([key, e]) => {
    const [company, number] = parsePoKey(key);
    return {
      company, number, chases: e.chases.map((c) => ({ ...c, to: fileTo(c.to), at: isoOf(c.at) })), ...(e.next ? { next: e.next } : {}), ...(e.note ? { note: e.note } : {}), at: isoOf(e.at),
    };
  });
}

// The follow-ups a backup holds, or [] (`fail(where)` throws on a damaged one; `readDate(v, where)`: a time in ms):
// [{ company, number, entry }], one per PO.
export function readFollowups(v, { fail, readDate }) {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > MAX_FOLLOWUPS) fail({ part: 'followups' });
  const out = [];
  const seen = new Set();
  v.forEach((x, i) => {
    const where = { part: 'followups', index: i + 1 };
    if (!isMap(x) || typeof x.company !== 'string' || !/^\d{1,12}$/.test(String(x.number ?? ''))) fail(where);
    const key = `${x.company}|${x.number}`;
    if (!isPoKey(key) || !Array.isArray(x.chases ?? []) || (x.chases?.length || 0) > MAX_CHASES * 5) fail(where);
    if (x.next != null && !isDay(x.next)) fail(where);
    const chases = (x.chases || []).map((c) => (isMap(c) ? { ...c, at: readDate(c.at, where) } : c));
    const entry = entryOf({ chases, next: x.next, note: x.note, at: readDate(x.at, where) ?? 0 });
    if (!entry || seen.has(key)) return;
    seen.add(key);
    out.push({ company: x.company, number: String(x.number), entry });
  });
  return out;
}
