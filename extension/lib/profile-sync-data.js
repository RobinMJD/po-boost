// Sync between computers (1.85): what is synced, read from this browser's data and written back. Each collection is
// a set of items (lib/profile-sync.js): `read(stored, env)` gives { items: { key: value } , owns?, sent? } (null: not
// read, left as it is), `write(next, { items, apply, env })` changes the working copy `next` of the stored values (only
// those of its `keys`) to hold what the sync agreed, `combine` (optional) both sides' changes kept.
// Only what Talentia does not hold: the user's preferences, their organization layer and their own work. Never Talentia's
// lists, lines, people or caches, receipts, sends, journals or anything waiting to be written to Talentia.
import { KEYS } from './store.js';
import { notesMapOf, cleanNote, MAX_NOTES, MAX_NOTE } from './po-notes.js';
import { followupsOf, MAX_CHASES, MAX_FOLLOWUPS } from './followups.js';
import { localOwnersOf, ownerRecord, MAX_LOCAL_OWNERS } from './owner.js';
import { ratesMapOf, validRate, MAX_RATES } from './po-rates.js';
import { renewHiddenMapOf, MAX_RENEW_HIDDEN } from './renew.js';
import { marksOf, cleanTagName, isTagId, TAG_COLORS, MARK_LIMITS } from './marks.js';
import { BOOK_KEYS, BOOK_LIMITS, bookOf, bookLineOf, linksOf, partsOf, idKey, convertedBook } from './budget-book.js';
import { BUDGET_KEYS } from './budget-ledger.js';
import { coveringOf, userKey, MAX_COVERING } from './cover.js';
import { keepOptIns } from './features.js';
import { companiesSetting, companyPicks } from './companies.js';
import { checkPeriod } from './pace.js';
import { isPoKey } from './po-key.js';
import { ownForFile, foldValue, slugOf, nameOf, isAttributeKey, ATTRIBUTE_LIMITS, OWN_PREFIX } from './attribute-defs.js';
import { isEmptyDraft } from './model.js';
import { ORG_KEY, ORG_FORMAT, storedOrgSettings } from './org-config.js';
import { layersOf, composeOrg, sensitiveOrgChanges, listKey, newSource, MAX_SOURCES } from './org-merge.js';
import { compareVersions } from './profile-sync.js';
import { USER_SET } from './org-defaults.js';
import { withFiltersKept } from './saved-views.js';

// This computer's sync state, its ledger, and what the page's own storage holds (the page bridge,
// lib/profile-sync-page.js): kept in this browser only, never in backups, never synced themselves.
export const SYNC_KEYS = Object.freeze({ state: 'profileSync', ledger: 'profileSyncLedger', page: 'profileSyncPage' });
// views/setup.js LAYERS_KEY (not imported: the setup view is a page's).
export const LAYERS_KEY = 'orgLayers';
// Set with the settings of an organization set up from the demo or from nothing (views/setup.js), until the next stamp: what
// the user had added before is not among them, but was not deleted by them either (1.98).
export const ORG_ANEW_KEY = 'orgSetUpAnew';

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const mapOf = (v) => (isMap(v) ? v : {});

// lib/talentia/service.js UNSAFE_TO_RESEND (not imported: Talentia's send code is not needed here): a draft whose send
// reached any of these may be in Talentia.
const SENT_PHASES = new Set(['header_sending', 'header_created', 'validation_sending', 'validation_returned', 'done', 'needs_attention']);
export function sentDraftIds(stored) {
  const ids = new Set();
  for (const e of Array.isArray(stored[KEYS.history]) ? stored[KEYS.history] : []) if (isMap(e) && e.draftId) ids.add(String(e.draftId));
  for (const [id, j] of Object.entries(mapOf(stored[KEYS.journals]))) if (isMap(j) && SENT_PHASES.has(j.phase)) ids.add(id);
  return ids;
}

// ---------------------------------------------------------------- sets with "all"

// A set's live elements under `prefix` ("" or "orders.company|"), and whether "all" ('*') stands: only when set by a
// real change (not as sync was turned on) and later than every element.
function resolveSet(items, prefix = '') {
  const live = Object.entries(items).filter(([k, it]) => k.startsWith(prefix) && !it.z);
  const star = live.find(([k]) => k === `${prefix}*`)?.[1];
  const codes = live.filter(([k]) => k !== `${prefix}*`).sort((a, b) => (a[1].t - b[1].t) || (a[0] < b[0] ? -1 : 1));
  const newest = codes.reduce((t, [, it]) => Math.max(t, it.t), 0);
  if (!codes.length || (star && !star.m && star.t > newest)) return { all: true, codes: [] };
  return { all: false, codes: codes.map(([k]) => k.slice(prefix.length)) };
}

// "All" chosen after some codes: those codes are gone, or they would come back once "All" is left.
function settleAll(items, prefixes) {
  const out = { ...items };
  for (const prefix of prefixes) {
    const star = items[`${prefix}*`];
    if (!star || star.z || !resolveSet(items, prefix).all) continue;
    for (const [k, it] of Object.entries(items)) {
      if (k.startsWith(prefix) && k !== `${prefix}*` && !it.z && it.t < star.t) out[k] = { t: star.t, d: star.d, z: 1 };
    }
  }
  return out;
}

// A company choice (a list of codes from 1.84, or one code / '' / 'all' / null as earlier versions kept it): as elements,
// '*' for all.
function companyItems(value, prefix) {
  const list = companyPicks(value);
  return list.length ? Object.fromEntries(list.map((c) => [`${prefix}${c}`, 1])) : { [`${prefix}*`]: 1 };
}

// Back as 1.84 keeps it: the codes picked, sorted, or null for all.
function companyValue(items, prefix) {
  const { all, codes } = resolveSet(items, prefix);
  const list = all ? [] : companyPicks(codes);
  return list.length ? list : null;
}

const sameJson = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// ---------------------------------------------------------------- preferences

// The settings synced one by one: those the user sets in Settings & help, never one of this computer only (`dense`, the
// screen's) nor one that Talentia gives. `finance` field by field.
export const PREF_FIELDS = Object.freeze([
  'lang', 'startPage', 'view', 'features', 'columns', 'exportColumns', 'createMode', 'role', 'savedViews', 'technicalNotes',
  'colleagues', 'csvSeparator', 'receiptReminder', 'receiptAlertDays', 'renewSuggest', 'iconCounts', 'receiptYearEndDay',
  'receiptValidationDay', 'userSet',
]);
const FINANCE = 'finance.';

function settingsPatch(next, fn) {
  const cur = mapOf(next[KEYS.settings]);
  const out = fn({ ...cur, ...(isMap(cur.finance) ? { finance: { ...cur.finance } } : {}) });
  if (!sameJson(out, cur)) next[KEYS.settings] = out;
}

const prefs = {
  name: 'prefs',
  keys: [KEYS.settings],
  // The list of the settings the user chose, changed on both computers: both lists. A name without a value has no effect.
  combine: (l, r, env, key) => (key === USER_SET && Array.isArray(l.x) && Array.isArray(r.x) ? [...new Set([...l.x, ...r.x])].sort() : undefined),
  // Saved views: the filters a PO Boost before 1.97 took away stay.
  taken: (ours, theirs, key) => (key === 'savedViews' ? withFiltersKept(theirs, ours) : undefined),
  read(stored) {
    const s = mapOf(stored[KEYS.settings]);
    const items = {};
    for (const f of PREF_FIELDS) if (s[f] != null) items[f] = s[f];
    for (const [f, v] of Object.entries(mapOf(s.finance))) if (v != null) items[`${FINANCE}${f}`] = v;
    return { items };
  },
  write(next, { apply }) {
    settingsPatch(next, (s) => {
      for (const [key, v] of Object.entries(apply)) {
        if (key.startsWith(FINANCE)) {
          const f = key.slice(FINANCE.length);
          const fin = isMap(s.finance) ? s.finance : {};
          if (v === undefined) delete fin[f]; else fin[f] = v;
          s.finance = fin;
        } else if (PREF_FIELDS.includes(key)) {
          const value = key === 'features' ? keepOptIns(v, s.features) : v;
          if (value === undefined) delete s[key]; else s[key] = value;
        }
      }
      return s;
    });
  },
};

// The colleagues covered for: a set.
const cover = {
  name: 'cover',
  keys: [KEYS.settings],
  read(stored) {
    return { items: Object.fromEntries(coveringOf(stored[KEYS.settings]).map((c) => [c, 1])) };
  },
  write(next, { items }) {
    settingsPatch(next, (s) => {
      const now = coveringOf(s);
      const live = Object.entries(items).filter(([k, it]) => !it.z && userKey(k) === k).sort((a, b) => a[1].t - b[1].t).map(([k]) => k);
      const list = [...now.filter((c) => live.includes(c)), ...live.filter((c) => !now.includes(c))].slice(0, MAX_COVERING);
      if (!sameJson(list, now)) s.covering = list;
      return s;
    });
  },
};

// The companies listed (null: all): a set, '*' for all.
const companies = {
  name: 'companies',
  keys: [KEYS.settings],
  settle: (items) => settleAll(items, ['']),
  read(stored) {
    return { items: companyItems(companiesSetting(mapOf(stored[KEYS.settings]).companies) || '', '') };
  },
  write(next, { items }) {
    settingsPatch(next, (s) => {
      const { all, codes } = resolveSet(items, '');
      const value = all ? null : companiesSetting(codes);
      if (!sameJson(value, companiesSetting(s.companies))) s.companies = value;
      return s;
    });
  },
};

// What the page keeps in its own storage (hide amounts, the company chosen on Purchase orders and Finance), as the page
// bridge copied it.
export const PAGE_PREFS = Object.freeze(['orders.company', 'finance.company']);
const page = {
  name: 'page',
  keys: [SYNC_KEYS.page],
  settle: (items) => settleAll(items, PAGE_PREFS.map((k) => `${k}|`)),
  read(stored) {
    const p = stored[SYNC_KEYS.page];
    if (!isMap(p)) return null;
    const items = { hideMoney: p.hideMoney === true };
    for (const k of PAGE_PREFS) Object.assign(items, companyItems(mapOf(p.prefs)[k], `${k}|`));
    return { items };
  },
  write(next, { items, apply }) {
    const p = mapOf(next[SYNC_KEYS.page]);
    if (!isMap(next[SYNC_KEYS.page])) return;
    const out = { ...p, prefs: { ...mapOf(p.prefs) } };
    if (own(apply, 'hideMoney')) out.hideMoney = apply.hideMoney === true;
    for (const k of PAGE_PREFS) {
      if (!Object.keys(apply).some((key) => key.startsWith(`${k}|`))) continue;
      out.prefs[k] = companyValue(items, `${k}|`);
    }
    if (!sameJson(out, p)) next[SYNC_KEYS.page] = out;
  },
};

// ---------------------------------------------------------------- the user's work, by PO

// A map by PO ("company|PO number"), each value as synced (`out`) and back as kept (`back`), the latest `max` kept.
function poMap({ name, key, of, out, back, max, combine }) {
  return {
    name,
    keys: [key],
    combine,
    read(stored) {
      return { items: Object.fromEntries(Object.entries(of(stored[key])).map(([k, v]) => [k, out(v)]).filter(([, v]) => v !== undefined)) };
    },
    write(next, { apply, env }) {
      const cur = of(next[key]);
      const map = { ...cur };
      for (const [k, v] of Object.entries(apply)) {
        if (!isPoKey(k)) continue;
        const kept = v === undefined ? undefined : back(v, env, cur[k]);
        if (kept === undefined) delete map[k]; else map[k] = kept;
      }
      const entries = Object.entries(map);
      const capped = entries.length <= max ? map : Object.fromEntries(entries.sort((a, b) => (Number(b[1].at) || 0) - (Number(a[1].at) || 0)).slice(0, max));
      if (!sameJson(capped, cur)) next[key] = capped;
    },
  };
}

// The local day of `t` as yyyy-MM-dd.
export function dayOf(t) {
  const d = new Date(Number(t) || 0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// The line between two texts of a note kept together: not through i18n (the background has no page to translate in).
const SEPARATOR = {
  en: (device, day) => `— From ${device}, ${day} —`,
  fr: (device, day) => `— Depuis ${device}, le ${day} —`,
};
const OTHER_COMPUTER = { en: 'another computer', fr: 'un autre ordinateur' };
const CUT = ' […]';

// Both computers changed a PO's note since the last sync: an edit beats a deletion; a text that holds the other is kept;
// otherwise both, the older first, then a line saying where and when the newer was written.
export function combineNotes(l, r, env = {}) {
  if (l.z && r.z) return undefined;
  if (l.z || r.z) return l.z ? r.x : l.x;
  const a = String(l.x ?? '');
  const b = String(r.x ?? '');
  if (a.includes(b)) return a;
  if (b.includes(a)) return b;
  const [older, newer] = compareVersions({ t: l.t, d: l.d }, { t: r.t, d: r.d }) <= 0 ? [l, r] : [r, l];
  const lang = env.lang === 'fr' ? 'fr' : 'en';
  const device = env.deviceName?.(newer.d) || OTHER_COMPUTER[lang];
  const rest = `\n\n${SEPARATOR[lang](device, dayOf(newer.t))}\n${newer.x}`;
  let first = String(older.x);
  // Too long to keep both whole: the newer one is, the older one is cut where marked, or left out with no room for it.
  if (first.length + rest.length > MAX_NOTE) {
    const room = MAX_NOTE - rest.length - CUT.length;
    if (room <= 0) return cleanNote(String(newer.x));
    first = `${first.slice(0, room)}${CUT}`;
  }
  return cleanNote(`${first}${rest}`);
}

// Both changed a PO's follow-up: every chase kept, the next check and its note the newer's.
export function combineFollowups(l, r) {
  if (l.z || r.z) return undefined;
  const [older, newer] = compareVersions({ t: l.t, d: l.d }, { t: r.t, d: r.d }) <= 0 ? [l, r] : [r, l];
  const seen = new Set();
  const chases = [...(older.x.chases || []), ...(newer.x.chases || [])].filter((c) => {
    const k = `${c.at}|${c.kind}|${c.to?.login ?? c.to}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).sort((a, b) => a.at - b.at).slice(-MAX_CHASES);
  const { chases: _c, ...rest } = newer.x;
  return { ...rest, chases };
}

const notes = poMap({
  name: 'notes', key: KEYS.poNotes, of: notesMapOf, max: MAX_NOTES, combine: combineNotes,
  out: (v) => v.text,
  back: (text, env, cur) => {
    const clean = cleanNote(text);
    if (!clean) return undefined;
    return cur?.text === clean ? cur : { text: clean, at: env.now };
  },
});

const followups = poMap({
  name: 'followups', key: KEYS.followups, of: followupsOf, max: MAX_FOLLOWUPS, combine: combineFollowups,
  out: (v) => v,
  back: (v) => (isMap(v) ? followupsOf({ '|1': v })['|1'] : undefined),
});

const owners = poMap({
  name: 'owners', key: KEYS.owners, of: localOwnersOf, max: MAX_LOCAL_OWNERS,
  out: (v) => v,
  back: (v) => ownerRecord(v) || undefined,
});

const rates = poMap({
  name: 'rates', key: KEYS.poRates, of: ratesMapOf, max: MAX_RATES,
  out: (v) => v.r,
  back: (r, env, cur) => {
    const rate = validRate(r);
    if (rate == null) return undefined;
    return cur?.r === rate ? cur : { r: rate, at: env.now };
  },
});

const periodsOf = (v) => Object.fromEntries(Object.entries(mapOf(v)).filter(([k, p]) => isPoKey(k) && isMap(p) && !checkPeriod(p)));
const periods = poMap({
  name: 'periods', key: KEYS.periods, of: periodsOf, max: 5000,
  out: (p) => ({ start: p.start, end: p.end }),
  back: (p, env, cur) => {
    if (!isMap(p) || checkPeriod(p)) return undefined;
    if (cur && cur.start === p.start && cur.end === p.end) return cur;
    return { start: p.start, end: p.end, at: env.now, desc: typeof cur?.desc === 'string' ? cur.desc : '' };
  },
});

const renew = poMap({
  name: 'renew', key: KEYS.renewHidden, max: MAX_RENEW_HIDDEN,
  of: (v) => renewHiddenMapOf(v),
  out: (e) => ({ end: e.end, until: e.until || null }),
  back: (e, env, cur) => {
    const kept = renewHiddenMapOf({ '|1': { ...mapOf(e), at: env.now } }, env.today)['|1'];
    if (!kept) return undefined;
    return cur && cur.end === kept.end && cur.until === kept.until ? cur : kept;
  },
});

// Favorites, tags and POs managed: each tag, and each PO's favorite, managed and tag, is an element. Marks waiting for
// their PO (from a backup file) stay on this computer.
const marks = {
  name: 'marks',
  keys: [KEYS.marks],
  read(stored) {
    const m = marksOf(stored[KEYS.marks]);
    const items = {};
    for (const tg of m.tags) items[`tg|${tg.id}`] = { name: tg.name, color: tg.color };
    for (const [key, e] of Object.entries(m.pos)) {
      if (e.fav) items[`fav|${key}`] = 1;
      if (e.managed) items[`managed|${key}`] = 1;
      for (const id of e.tags) items[`tag|${id}|${key}`] = 1;
    }
    return { items };
  },
  write(next, { items, apply }) {
    if (!Object.keys(apply).length) return;
    const cur = marksOf(next[KEYS.marks]);
    const live = Object.entries(items).filter(([, it]) => !it.z);
    const tags = [];
    const order = [...cur.tags.map((tg) => tg.id)];
    for (const [k] of live) if (k.startsWith('tg|') && !order.includes(k.slice(3))) order.push(k.slice(3));
    // Of two tags of one name, the same one keeps it on every computer (the smaller id), or each renames the other's.
    const names = new Map();
    const taken = (n) => [...names.values()].some((x) => x.toLocaleLowerCase() === n.toLocaleLowerCase());
    for (const id of [...order].sort()) {
      const it = items[`tg|${id}`];
      if (!it || it.z || !isTagId(id) || !isMap(it.x)) continue;
      let name = cleanTagName(it.x.name);
      if (!name) continue;
      for (let n = 2; taken(name) && n < 100; n += 1) name = `${cleanTagName(it.x.name).slice(0, MARK_LIMITS.tagName - String(n).length - 1)} ${n}`;
      names.set(id, name);
    }
    for (const id of order) {
      const name = names.get(id);
      const color = name && items[`tg|${id}`].x.color;
      if (name) tags.push({ id, name, color: TAG_COLORS.includes(color) ? color : TAG_COLORS[0] });
    }
    const pos = {};
    const entry = (key) => {
      pos[key] ||= { fav: false, tags: [], desc: cur.pos[key]?.desc || '', at: cur.pos[key]?.at || 0 };
      return pos[key];
    };
    for (const [k] of live) {
      if (k.startsWith('fav|')) entry(k.slice(4)).fav = true;
      else if (k.startsWith('managed|')) entry(k.slice(8)).managed = true;
      else if (k.startsWith('tag|')) {
        const rest = k.slice(4);
        const i = rest.indexOf('|');
        entry(rest.slice(i + 1)).tags.push(rest.slice(0, i));
      }
    }
    const out = marksOf({ tags, pos, pending: cur.pending });
    if (!sameJson(out, cur)) next[KEYS.marks] = out;
  },
};

// ---------------------------------------------------------------- by id

const templates = {
  name: 'templates',
  keys: [KEYS.templates],
  read(stored) {
    const list = Array.isArray(stored[KEYS.templates]) ? stored[KEYS.templates] : [];
    return { items: Object.fromEntries(list.filter((x) => isMap(x) && typeof x.id === 'string' && x.id && isMap(x.draft)).map((x) => [x.id, x])) };
  },
  write(next, { apply }) {
    if (!Object.keys(apply).length) return;
    const cur = Array.isArray(next[KEYS.templates]) ? next[KEYS.templates] : [];
    const byId = new Map(cur.filter((x) => isMap(x) && x.id).map((x) => [x.id, x]));
    for (const [id, v] of Object.entries(apply)) {
      if (v === undefined) byId.delete(id);
      else if (isMap(v) && v.id === id && isMap(v.draft)) byId.set(id, v);
    }
    const others = cur.filter((x) => !isMap(x) || !x.id);
    const list = [...byId.values()].sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0) || (a.id < b.id ? -1 : 1));
    next[KEYS.templates] = [...list, ...others];
  },
};

// Drafts not sent: a draft sent (or whose send may have reached Talentia) leaves a lasting tombstone, so no computer
// brings it back; one is never written here once this computer knows it as sent. The draft open here is never removed.
const drafts = {
  name: 'drafts',
  keys: [KEYS.drafts, KEYS.history, KEYS.journals, KEYS.activeDraft],
  read(stored) {
    const sent = sentDraftIds(stored);
    const items = {};
    for (const [id, d] of Object.entries(mapOf(stored[KEYS.drafts]))) {
      if (!isMap(d) || d.id !== id || sent.has(id) || isEmptyDraft(d)) continue;
      items[id] = d;
    }
    return { items, sent };
  },
  // Returns the keys left as they are because open here: not recorded as taken (profile-sync-run.js).
  write(next, { apply }) {
    const sent = sentDraftIds(next);
    const active = next[KEYS.activeDraft];
    const cur = mapOf(next[KEYS.drafts]);
    const map = { ...cur };
    const kept = [];
    for (const [id, v] of Object.entries(apply)) {
      if (v === undefined) { if (id !== active) delete map[id]; else kept.push(id); continue; }
      if (sent.has(id) || !isMap(v) || v.id !== id) continue;
      if (id === active && own(cur, id)) { kept.push(id); continue; }
      map[id] = v;
    }
    if (!sameJson(map, cur)) next[KEYS.drafts] = map;
    return kept;
  },
};

// The budget lines (1.93, lib/budget-book.js), one item each; and the links made by hand, one per PO. Links are the first left
// out when the copy is full, then the lines: said on the page (`psync.leftOut`), and a backup file moves them.
const budgetBook = {
  name: 'budgetBook',
  keys: [BOOK_KEYS.book, KEYS.budgets, BUDGET_KEYS.file],
  read(stored) {
    // What an earlier version kept is not taken in yet (a page does it at start): left as it is until then, or those lines
    // would count as a change made that day, newer than another computer's.
    if (convertedBook(stored[BOOK_KEYS.book], { oldLines: stored[KEYS.budgets], oldFile: stored[BUDGET_KEYS.file], fy: 2000 })) return null;
    return { items: Object.fromEntries(bookOf(stored[BOOK_KEYS.book]).lines.map(({ at: _at, ...l }) => [idKey(l.id), l])) };
  },
  write(next, { apply, env }) {
    if (!Object.keys(apply).length) return;
    const book = bookOf(next[BOOK_KEYS.book]);
    const byId = new Map(book.lines.map((l) => [idKey(l.id), l]));
    for (const [id, v] of Object.entries(apply)) {
      if (v === undefined) { byId.delete(id); continue; }
      const line = bookLineOf({ ...mapOf(v), at: env.now });
      if (line && idKey(line.id) === id) byId.set(id, line);
    }
    next[BOOK_KEYS.book] = { ...book, lines: [...byId.values()].slice(0, BOOK_LIMITS.lines) };
  },
};
const budgetLinks = {
  name: 'budgetLinks',
  keys: [BOOK_KEYS.links],
  read(stored) {
    return { items: Object.fromEntries(Object.entries(linksOf(stored[BOOK_KEYS.links]).pos).map(([key, l]) => [key, l.parts])) };
  },
  write(next, { apply, env }) {
    const pos = { ...linksOf(next[BOOK_KEYS.links]).pos };
    for (const [key, v] of Object.entries(apply)) {
      const parts = v === undefined ? [] : partsOf(v);
      if (parts.length && isPoKey(key)) pos[key] = { parts, at: env.now };
      else delete pos[key];
    }
    const kept = Object.entries(pos).sort((a, b) => (Number(b[1].at) || 0) - (Number(a[1].at) || 0)).slice(0, BOOK_LIMITS.links);
    next[BOOK_KEYS.links] = { v: 1, pos: Object.fromEntries(kept) };
  },
};

// ---------------------------------------------------------------- the attributes the user added (1.97)

// Both computers changed one: the newer's name, and every value either offers (an addition is never lost).
export function combineAttributes(l, r) {
  if (l.z || r.z || l.x?.kind !== 'list' || r.x?.kind !== 'list') return undefined;
  const [older, newer] = compareVersions(l, r) <= 0 ? [l, r] : [r, l];
  const values = new Map();
  for (const v of [...(newer.x.values || []), ...(older.x.values || [])]) if (!values.has(foldValue(v))) values.set(foldValue(v), v);
  return { ...newer.x, values: [...values.values()].slice(0, ATTRIBUTE_LIMITS.values) };
}

// Two attributes given the same name on two computers: the same one keeps it on both (the smaller key), the other gets a
// number, or this browser would drop one of them (ownAttributesOf). `defs`: { key: def }, changed here.
function nameApart(defs) {
  const keys = Object.keys(defs).sort();
  const names = new Set();
  for (const key of keys) {
    const { name } = defs[key];
    const free = (n) => !names.has(foldValue(n.en)) && !names.has(foldValue(n.fr)) && !keys.some((k) => k !== key && k === `${OWN_PREFIX}${slugOf(n.en)}`);
    let kept = name;
    // Cut to 26: the number must still show in the key made from the name (28 characters at most).
    for (let n = 2; !free(kept) && n < 100; n += 1) kept = nameOf({ en: `${name.en.slice(0, 26).trim()} ${n}`, fr: `${name.fr.slice(0, 26).trim()} ${n}` });
    names.add(foldValue(kept.en)).add(foldValue(kept.fr));
    if (kept !== name) defs[key] = { ...defs[key], name: kept };
  }
}

// One item per attribute, by its key: its name, kind and values offered. What POs say of it stays in Talentia, and is
// never synced. One removed goes from every computer, even where it was changed meanwhile.
const attributes = {
  name: 'attributes',
  keys: [KEYS.attributeDefs],
  removalWins: true,
  tombDays: 365,
  combine: combineAttributes,
  read(stored) {
    return { items: Object.fromEntries(ownForFile(stored[KEYS.attributeDefs]).map(({ key, ...def }) => [key, def])) };
  },
  write(next, { apply, env }) {
    const cur = ownForFile(next[KEYS.attributeDefs]);
    const defs = Object.fromEntries(cur.map((d) => [d.key, d]));
    const unread = [];
    let full = false;
    // Removals first: they make room for the others.
    for (const [key, v] of Object.entries(apply)) if (v === undefined) delete defs[key];
    for (const [key, v] of Object.entries(apply)) {
      if (v === undefined) continue;
      const def = isMap(v) && isAttributeKey(key) && key.startsWith(OWN_PREFIX) ? ownForFile([{ ...v, key }])[0] : null;
      if (!def) unread.push(key);
      else if (!defs[key] && Object.keys(defs).length >= ATTRIBUTE_LIMITS.own) full = true;
      else defs[key] = def;
    }
    if (full) env?.report?.('attributes', 'full');
    nameApart(defs);
    const list = Object.values(defs);
    if (!sameJson(list, cur)) next[KEYS.attributeDefs] = list;
    return unread;
  },
};

// ---------------------------------------------------------------- the user's organization layer

// What the user added on top of their organization's settings themselves (a file or pasted text, never a link's nor a
// service's: those are read again from where they came), field by field as lib/org-merge.js merges them: the receipts'
// and budgets' fields, and starter lists by their key. Never Talentia's, VDoc's, the companion's or a service's
// addresses, sign-in or scope. Kept for the Talentia they were set for (its address the items' prefix). Never the article
// guide (1.88): the organization's own data, read from its file again, and too large for the browser's sync.
const OWN_KINDS = new Set(['file', 'paste', 'manual']);
const ORG_FIELD_SECTIONS = ['receipts', 'budgets'];
const isOwnLayer = (l) => l?.source?.role === 'added' && OWN_KINDS.has(l.source.kind);
const originOf = (url) => { try { return new URL(url).origin.toLowerCase(); } catch { return ''; } };

function orgNow(stored, env) {
  const settings = storedOrgSettings(stored[ORG_KEY], { insecure: !!env.insecure });
  if (!settings || settings.demo) return null;
  const origin = originOf(settings.talentia?.url);
  if (!origin) return null;
  return { settings, origin, layers: layersOf(settings, stored[LAYERS_KEY]) };
}

const org = {
  name: 'org',
  keys: [ORG_KEY, LAYERS_KEY, ORG_ANEW_KEY],
  anewKey: ORG_ANEW_KEY,
  read(stored, env) {
    const now = orgNow(stored, env);
    if (!now) return null;
    const items = {};
    for (const l of now.layers.filter(isOwnLayer)) {
      for (const section of ORG_FIELD_SECTIONS) for (const [f, v] of Object.entries(mapOf(l.raw[section]))) if (v != null) items[`${now.origin}|${section}.${f}`] = v;
      for (const list of Array.isArray(l.raw.lineLists) ? l.raw.lineLists : []) items[`${now.origin}|lineLists.${listKey(list)}`] = list;
    }
    return { items, owns: (key) => key.startsWith(`${now.origin}|`), anew: stored[ORG_ANEW_KEY] === true };
  },
  write(next, { apply, env }) {
    const now = orgNow(next, env);
    if (!now) return;
    const changes = Object.entries(apply).filter(([k]) => k.startsWith(`${now.origin}|`));
    if (!changes.length) return;
    let layers = now.layers.map((l) => ({ source: l.source, raw: structuredClone(l.raw) }));
    const owned = () => layers.filter(isOwnLayer);
    const drop = (raw, field) => {
      const [section, ...rest] = field.split('.');
      const name = rest.join('.');
      if (section === 'lineLists') {
        if (Array.isArray(raw.lineLists)) raw.lineLists = raw.lineLists.filter((x) => listKey(x) !== name);
      } else if (isMap(raw[section])) delete raw[section][name];
    };
    for (const [key, v] of changes) {
      const field = key.slice(now.origin.length + 1);
      const [section, ...rest] = field.split('.');
      const name = rest.join('.');
      if (section !== 'lineLists' && !ORG_FIELD_SECTIONS.includes(section)) continue;
      if (v === undefined) { for (const l of owned()) drop(l.raw, field); continue; }
      let top = owned().at(-1);
      if (!top) {
        if (layers.length >= MAX_SOURCES) { env.report?.('org', 'full'); return; }
        const ids = new Set(layers.map((l) => l.source.id));
        let n = layers.length;
        while (ids.has(`add-${n}`)) n += 1;
        top = { source: { ...newSource('manual', { role: 'added', id: `add-${n}`, at: new Date(env.now).toISOString() }) }, raw: { format: ORG_FORMAT, version: 2 } };
        layers.push(top);
      }
      for (const l of owned()) if (l !== top) drop(l.raw, field);
      // The receipts' and budgets' fields need format 2.
      if (ORG_FIELD_SECTIONS.includes(section)) top.raw.version = 2;
      if (section === 'lineLists') {
        if (!isMap(v) || listKey(v) !== name) continue;
        const lists = Array.isArray(top.raw.lineLists) ? top.raw.lineLists : [];
        const i = lists.findIndex((x) => listKey(x) === name);
        if (i >= 0) lists[i] = v; else lists.push(v);
        top.raw.lineLists = lists;
      } else top.raw[section] = { ...mapOf(top.raw[section]), [name]: v };
    }
    // An own layer that no longer sets anything goes.
    const holds = (raw) => ORG_FIELD_SECTIONS.some((s) => Object.keys(mapOf(raw[s])).length) || (Array.isArray(raw.lineLists) && raw.lineLists.length)
      || Object.keys(raw).some((k) => !['format', 'version', 'lineLists', ...ORG_FIELD_SECTIONS].includes(k) && raw[k] != null);
    layers = layers.filter((l) => !isOwnLayer(l) || holds(l.raw));
    const result = composeOrg(layers, { insecure: !!env.insecure });
    if (result.problems || sensitiveOrgChanges(now.settings, result.settings).length || originOf(result.settings.talentia?.url) !== now.origin) {
      env.report?.('org', 'refused');
      return;
    }
    next[ORG_KEY] = result.settings;
    next[LAYERS_KEY] = layers;
  },
};

// ---------------------------------------------------------------- all of them

// In the order written; `LEAVE_OUT` the order they are left out of the synced copy when it is full (the least needed
// first). Each collection is a category the user will be able to keep on this computer only (1.86).
export const COLLECTIONS = Object.freeze([prefs, cover, companies, page, notes, followups, owners, rates, periods, renew, marks, templates, drafts, budgetBook, budgetLinks, attributes, org]);
export const LEAVE_OUT = Object.freeze(['drafts', 'budgetLinks', 'budgetBook', 'attributes', 'templates', 'org', 'followups', 'periods', 'rates', 'owners', 'marks', 'renew', 'notes', 'page', 'companies', 'cover', 'prefs']);
export const collectionNamed = (name) => COLLECTIONS.find((c) => c.name === name) || null;
// Every storage key read or written.
export const DATA_KEYS = Object.freeze([...new Set(COLLECTIONS.flatMap((c) => c.keys))]);
