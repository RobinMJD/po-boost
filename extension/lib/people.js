// Colleagues' names (1.66): each login's name, shown "First LAST" everywhere PO Boost knows it, the login otherwise (and
// on hover). Talentia's lists give logins only. Sources, the first winning (RANK):
//   'users'      Talentia's USERS list (lib/talentia/users.js, observed, docs §7.9): every user, read once, then at most
//                once a day (directoryDue), each matched to the logins the lists write (usersByListLogin)
//   'talentia'   a PO's view page (lib/talentia/parse.js extractRequesterName): its requester's login and name
//   'lookup'     the criteria pages' Utilisateur lookup (inferred, §7.3), read instead of USERS only when USERS is refused
//   'vdoc'       VDoc's "Créateur de la commande", for a PO's login only when its creator in Talentia is its requester
//                (createdBy = fkDemandeur, vdocCreatorNames): the only certain match. Approvers stay VDoc's names, never
//                matched to a login.
// USERS likely needs Talentia's administration rights (§7.9): most accounts are refused it, and their names come from the
// PO pages they open (then the lookup, VDoc). A refusal is kept per account and USERS asked again a week later
// (directoryPlan); it is never a sign-out nor an error shown.
// A list of users (USERS or the lookup) is trusted only when it agrees with names PO views gave (directoryAgrees).
// Talentia writes names "LAST First", VDoc "First LAST": both are split by case (splitName) and shown by formatName, the
// one place that decides the order. A name that does not split clearly is shown as written.
// Kept in this browser (store.KEYS.people): { login: { last, first, at, source } } or { text, at, source }; `at`: when it
// was last seen. MAX_PEOPLE at most; one not seen for FORGET_DAYS is forgotten (USERS sees its users every day).
// Never in backups, diagnostics or logs (colleagues' personal data); removed by "Delete all data" and when the
// organization changes. Pure functions, apart from the names known in this page (useKnownPeople), which exports read
// (knownName) to add a name beside each login.
export const MAX_PEOPLE = 20000;
export const FORGET_DAYS = 365;
export const SOURCES = Object.freeze(['users', 'talentia', 'lookup', 'vdoc']);
const RANK = Object.freeze({ users: 4, talentia: 3, lookup: 2, vdoc: 1 });
const DAY = 864e5;
const HOUR = 36e5;
// The directory (USERS, else the lookup): read again a day after it was read; after a failed read, tried again RETRY_HOURS
// later, a day later when USERS listed nobody or was too large to read, a week later when nothing could be read for the
// account (`unavailable`: USERS refused, the lookup too). USERS refused: not asked again for USERS_RETRY_DAYS.
export const DIRECTORY_EVERY = DAY;
export const RETRY_HOURS = 6;
export const USERS_RETRY_DAYS = 7;
const WEEK = USERS_RETRY_DAYS * DAY;
const WAIT = Object.freeze({ unavailable: WEEK, empty: DAY, tooLarge: DAY });
// Accounts whose reads are kept (the latest tried).
const MAX_ACCOUNTS = 10;
// Names checked against those PO views gave, at each read of the directory.
export const AGREE_CHECKS = 5;
const LOGIN = /^[a-z0-9][a-z0-9._@-]{0,63}$/;
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// A login as kept and compared: trimmed, lower case; '' when it is not one.
export const loginKey = (v) => {
  const k = String(v ?? '').trim().toLowerCase();
  return LOGIN.test(k) ? k : '';
};
// A name as written: one line, its spaces squeezed, 120 characters at most.
export const cleanName = (v) => String(v ?? '').normalize('NFC').replace(INVISIBLE, ' ').replace(/\s+/g, ' ').trim().slice(0, 120).trim();

// A word in capitals: letters (any alphabet), all upper case (apostrophes, hyphens and dots between them).
const isCaps = (w) => /\p{L}/u.test(w) && w === w.toLocaleUpperCase('fr') && w !== w.toLocaleLowerCase('fr');

// "DE LA FONTAINE Jean-Pierre" (Talentia) → { last: 'DE LA FONTAINE', first: 'Jean-Pierre' }: the words in capitals
// first are the last name, the rest the first name. null when that is unclear (no capitals first, nothing after them,
// capitals again after the first name).
export function splitLastFirst(text) {
  const words = cleanName(text).split(' ').filter(Boolean);
  const n = words.findIndex((w) => !isCaps(w));
  if (n < 1 || words.slice(n).some(isCaps)) return null;
  return { last: words.slice(0, n).join(' '), first: words.slice(n).join(' ') };
}

// "Jean-Pierre DE LA FONTAINE" (VDoc) → the same: the words in capitals last are the last name. null when unclear.
export function splitFirstLast(text) {
  const words = cleanName(text).split(' ').filter(Boolean);
  let n = words.length;
  while (n > 0 && isCaps(words[n - 1])) n -= 1;
  if (n < 1 || n === words.length || words.slice(0, n).some(isCaps)) return null;
  return { last: words.slice(n).join(' '), first: words.slice(0, n).join(' ') };
}

// A name in either order (`order`: 'lastFirst' first, as Talentia writes them, or 'firstLast', as VDoc does), split by
// case; null when neither splits it clearly.
export const splitName = (text, order = 'lastFirst') => (order === 'firstLast'
  ? splitFirstLast(text) || splitLastFirst(text) : splitLastFirst(text) || splitFirstLast(text));

// How a name shows: the one place that decides the order of first and last names ("First LAST"); a name that did not
// split shows as it was written.
export const formatName = (p) => (p?.text ? p.text : [p?.first, p?.last].filter(Boolean).join(' '));

// One person as kept, read strictly; null when unreadable.
function personOf(e) {
  if (!isMap(e) || !SOURCES.includes(e.source)) return null;
  const at = Number(e.at) > 0 ? Number(e.at) : 0;
  const text = cleanName(e.text);
  if (text) return { text, at, source: e.source };
  const last = cleanName(e.last);
  const first = cleanName(e.first);
  return last && first ? { last, first, at, source: e.source } : null;
}

// What this browser keeps, read strictly.
export function peopleOf(value) {
  const out = {};
  if (!isMap(value)) return out;
  for (const [login, e] of Object.entries(value)) {
    if (loginKey(login) !== login) continue;
    const p = personOf(e);
    if (p) out[login] = p;
  }
  return out;
}

// `login`'s name as shown ("First LAST"), or '' when not known.
export const nameOf = (people, login) => {
  const k = loginKey(login);
  return k && people && own(people, k) ? formatName(people[k]) : '';
};
// `login`'s first name, or '' (not known, or a name that did not split).
export const firstNameOf = (people, login) => {
  const k = loginKey(login);
  return (k && people && own(people, k) && people[k].first) || '';
};

// The names this page knows (ui/people.js setPeople: what this browser keeps), for exports and lists built away from the
// page's ctx.
let pagePeople = {};
export function useKnownPeople(map) {
  pagePeople = isMap(map) ? map : {};
}
// `login`'s name as shown, or '' when not known in this page.
export const knownName = (login) => nameOf(pagePeople, login);

// A sighting as kept: `found` { login, name, source, order: 'lastFirst' | 'firstLast' } → { login, person }, or null (no
// login, no name).
export function entryOf(found, now = Date.now()) {
  const login = loginKey(found?.login);
  const name = cleanName(found?.name);
  if (!login || !name || !SOURCES.includes(found?.source)) return null;
  const split = splitName(name, found.order);
  return { login, person: split ? { ...split, at: now, source: found.source } : { text: name, at: now, source: found.source } };
}

// The kept names with `list` (sightings, entryOf) seen at `now`: a name from a better source (RANK) is never replaced by
// a lesser one's (only seen again when they agree); otherwise the latest wins. A name seen again the same day is not
// written again. The value itself when nothing changes.
export function withPeople(value, list, now = Date.now()) {
  const before = peopleOf(value);
  const map = { ...before };
  let changed = Object.keys(before).length !== (isMap(value) ? Object.keys(value).length : 0);
  for (const found of Array.isArray(list) ? list : [list]) {
    const e = entryOf(found, now);
    if (!e) continue;
    const was = map[e.login];
    const same = !!was && formatName(was) === formatName(e.person);
    if (was && RANK[was.source] > RANK[e.person.source]) {
      if (same && now - was.at >= DAY) {
        map[e.login] = { ...was, at: now };
        changed = true;
      }
      continue;
    }
    if (same && was.source === e.person.source && now - was.at < DAY) continue;
    map[e.login] = e.person;
    changed = true;
  }
  return changed ? compactPeople(map, now) : value;
}

// Those not seen for FORGET_DAYS forgotten, and MAX_PEOPLE at most (the latest seen kept). The value itself when nothing
// goes.
export function compactPeople(value, now = Date.now()) {
  if (!isMap(value)) return value;
  const map = peopleOf(value);
  const kept = Object.entries(map).filter(([, p]) => now - p.at < FORGET_DAYS * DAY);
  const same = kept.length === Object.keys(value).length && kept.length <= MAX_PEOPLE && kept.every(([k, p]) => JSON.stringify(p) === JSON.stringify(value[k]));
  if (same) return value;
  return Object.fromEntries(kept.sort((a, b) => b[1].at - a[1].at).slice(0, MAX_PEOPLE));
}

// The names VDoc gives for sure: a PO's "Créateur de la commande" (`approvalOf(number, company)?.creator`, "First LAST") is its
// requester's only when Talentia says its creator is its requester (createdBy, in capitals, is fkDemandeur). Approvers and
// everyone else: never matched. → sightings for withPeople.
export function vdocCreatorNames(orders, approvalOf) {
  const out = [];
  const seen = new Set();
  for (const o of orders || []) {
    const login = loginKey(o?.requester);
    if (!login || seen.has(login) || loginKey(o?.createdBy) !== login) continue;
    const creator = cleanName(approvalOf(o.number, o.company)?.creator);
    if (!creator) continue;
    seen.add(login);
    out.push({ login, name: creator, source: 'vdoc', order: 'firstLast' });
  }
  return out;
}

// ---------------------------------------------------------------- the directory (USERS, else the user lookup)

// The account a read is kept for: Talentia's address and the user's login ('' without either).
export function accountKey(baseUrl, login) {
  const k = loginKey(login);
  try {
    return k ? `${new URL(baseUrl).origin}|${k}` : '';
  } catch {
    return '';
  }
}

// How a read of the directory went for an account (no name in it): { at (last read kept), tried (last attempt), ok,
// reason ('unavailable', 'empty', 'tooLarge', 'failed', 'mismatch', 'reading'…), count, complete, source ('users' or
// 'lookup': where the names kept came from), usersDenied (when USERS last refused the account, 0: not refused) }.
export function directoryReadOf(value) {
  const num = (v) => (Number(v) > 0 ? Number(v) : 0);
  if (!isMap(value)) return { at: 0, tried: 0, ok: false, reason: '', count: 0, complete: false, source: '', usersDenied: 0 };
  return {
    at: num(value.at), tried: num(value.tried), ok: value.ok === true, reason: typeof value.reason === 'string' ? value.reason.slice(0, 20) : '',
    count: Math.floor(num(value.count)), complete: value.complete === true, source: value.source === 'users' || value.source === 'lookup' ? value.source : '',
    usersDenied: num(value.usersDenied),
  };
}

// The reads kept (store.KEYS.peopleRead): { [account]: read }, read strictly.
export function directoryReadsOf(value) {
  const out = {};
  if (!isMap(value)) return out;
  for (const [account, read] of Object.entries(value)) if (/^https?:\/\/[^|]+\|[a-z0-9]/.test(account) && isMap(read)) out[account] = directoryReadOf(read);
  return out;
}
// The reads kept with `account`'s set to `read`: MAX_ACCOUNTS at most, the latest tried.
export function withDirectoryRead(value, account, read) {
  const all = { ...directoryReadsOf(value), [account]: directoryReadOf(read) };
  return Object.fromEntries(Object.entries(all).sort((a, b) => b[1].tried - a[1].tried).slice(0, MAX_ACCOUNTS));
}

// What to read for an account at `now` (its `read`): null when nothing is due (read less than DIRECTORY_EVERY ago; an
// attempt that failed or never ended, `tried` being kept first, less than its wait ago), else { users: whether USERS is
// asked (not within USERS_RETRY_DAYS of its refusal; the lookup instead) }. `force` (asked for: "Load more"): read now
// unless read in the last minute, or nothing could be read for the account within the week.
export function directoryPlan(read, now = Date.now(), { force = false } = {}) {
  const r = directoryReadOf(read);
  if (force) {
    if ((r.at && now - r.at < 60e3) || (r.tried > r.at && r.reason === 'unavailable' && now - r.tried < WEEK)) return null;
    return { users: !(r.usersDenied && now - r.usersDenied < WEEK) };
  }
  if (r.tried > r.at && now - r.tried < (WAIT[r.reason] || RETRY_HOURS * HOUR)) return null;
  if (r.tried <= r.at && r.at && now - r.at < DIRECTORY_EVERY) return null;
  return { users: !(r.usersDenied && now - r.usersDenied < WEEK) };
}
export const directoryDue = (read, now = Date.now()) => !!directoryPlan(read, now);

// An account's read after `got` (lib/talentia/users.js readUserDirectory) at `now`; `agree`: whether the names agreed
// with those PO views gave (directoryAgrees). USERS refusing is kept (usersDenied), USERS listing clears it.
export function directoryAfter(read, got, now = Date.now(), agree = true) {
  const r = directoryReadOf(read);
  const usersDenied = got?.usersRefused ? now : got?.ok && got.source === 'users' ? 0 : r.usersDenied;
  if (got?.ok && agree) {
    return { at: now, tried: now, ok: true, reason: '', count: got.users.length, complete: got.complete === true, source: got.source, usersDenied };
  }
  return { ...r, tried: now, ok: false, reason: got?.ok ? 'mismatch' : String(got?.reason || 'failed'), usersDenied };
}

// Talentia's lists cut logins to LIST_LOGIN characters (fkDemandeur, receptionBy…; some users' are longer, §7.9). The
// logins a list may write for `users` ([{ login, name }]): { pairs: [[listLogin, user]], shared: [listLogin] }. Each
// user's login (lower case), and its first LIST_LOGIN characters when no other user's starts the same and no user's
// login is just that; a start two users share (`shared`) names nobody: the login shows.
export const LIST_LOGIN = 10;
export function usersByListLogin(users) {
  const full = new Map();
  for (const u of Array.isArray(users) ? users : []) {
    const k = loginKey(u?.login);
    if (k && !full.has(k)) full.set(k, u);
  }
  const cut = new Map();
  for (const [k, u] of full) {
    if (k.length <= LIST_LOGIN) continue;
    const start = k.slice(0, LIST_LOGIN);
    cut.set(start, cut.has(start) ? null : u);
  }
  const pairs = [...full];
  const shared = [];
  for (const [start, u] of cut) {
    if (full.has(start)) continue;
    if (u) pairs.push([start, u]);
    else shared.push(start);
  }
  return { pairs, shared };
}

const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Whether `users` ([{ login, name }], USERS or the lookup) agree with the names PO views gave (`people`, source
// 'talentia'): up to AGREE_CHECKS logins found in both, compared as shown (accents, case and punctuation aside).
// { checked, agree }.
export function directoryAgrees(people, users) {
  const map = peopleOf(people);
  let checked = 0;
  for (const [login, u] of usersByListLogin(users).pairs) {
    const known = map[login]?.source === 'talentia' ? map[login] : null;
    if (!known) continue;
    const e = entryOf({ login, name: u?.name, source: 'users' });
    if (!e) continue;
    checked += 1;
    if (fold(formatName(e.person)) !== fold(formatName(known))) return { checked, agree: false };
    if (checked >= AGREE_CHECKS) break;
  }
  return { checked, agree: true };
}

// The kept names with `users` read at `now` from `source` ('users' or 'lookup'), under each login a list may write
// (usersByListLogin); a cut login that became shared loses the name that source gave it.
export function withDirectory(value, users, source = 'users', now = Date.now()) {
  const { pairs, shared } = usersByListLogin(users);
  let base = value;
  if (isMap(value) && shared.some((k) => own(value, k) && value[k]?.source === source)) {
    base = { ...value };
    for (const k of shared) if (base[k]?.source === source) delete base[k];
  }
  return withPeople(base, pairs.map(([login, u]) => ({ login, name: u?.name, source })), now);
}

// ---------------------------------------------------------------- for pickers (ui/owner.js)

// The account's read as kept in this page (`ctx.peopleReads`, app.js), or null.
const accountReadOf = (ctx) => {
  const account = accountKey(ctx?.service?.baseUrl, ctx?.service?.state?.requester);
  return account && isMap(ctx?.peopleReads) && ctx.peopleReads[account] ? directoryReadOf(ctx.peopleReads[account]) : null;
};

// Every person this browser knows (`ctx.people`): [{ login, first, last, label ("First LAST", else the name as written,
// else the login), source }], by label. A login longer than Talentia's lists keep shows once, as the lists write it (its
// first LIST_LOGIN characters, when those name only that person).
export function knownPeople(ctx) {
  const map = peopleOf(ctx?.people);
  const list = Object.entries(map).map(([login, p]) => ({ login, first: p.first || '', last: p.last || '', label: formatName(p) || login, source: p.source }));
  const cut = new Set(list.filter((p) => p.login.length === LIST_LOGIN).map((p) => `${p.login}|${p.label}`));
  return list.filter((p) => !(p.login.length > LIST_LOGIN && cut.has(`${p.login.slice(0, LIST_LOGIN)}|${p.label}`)))
    .sort((a, b) => a.label.localeCompare(b.label, 'fr', { sensitivity: 'base' }) || a.login.localeCompare(b.login));
}

// Whether Talentia's users can be read for this account, from its last read: { available (true: read, by USERS or the
// lookup; false: USERS refused and nothing else read; null: not known yet), at (when last read, 0: never), count (users
// read), source ('users', 'lookup' or ''), usersRefused }.
export function directoryState(ctx) {
  const r = accountReadOf(ctx);
  if (!r || !r.tried) return { available: null, at: 0, count: 0, source: '', usersRefused: false };
  const available = r.tried > r.at && r.reason === 'unavailable' ? false : r.at ? true : r.usersDenied ? false : null;
  return { available, at: r.at, count: r.at ? r.count : 0, source: r.at ? r.source : '', usersRefused: !!r.usersDenied };
}

// The read's outcome as a picker says it: { ok, count, reason: 'denied' | 'empty' | 'error' | null }.
export function directoryOutcome(read) {
  const r = directoryReadOf(read);
  if (r.ok && r.at && r.tried <= r.at) return { ok: true, count: r.count, reason: null };
  if (r.reason === 'unavailable' || (r.usersDenied && !r.at)) return { ok: false, count: 0, reason: 'denied' };
  return { ok: false, count: r.at ? r.count : 0, reason: r.reason === 'empty' ? 'empty' : 'error' };
}

// Talentia's users read now (a picker's "Load more"): every user USERS lists, else the lookup, never USERS within the week
// it refused this account (directoryPlan); kept in this browser as any read (app.js ctx.loadPeopleDirectory). `force`:
// even when read within the day. → Promise of directoryOutcome().
export const loadDirectory = (ctx, { force = false } = {}) => (typeof ctx?.loadPeopleDirectory === 'function'
  ? ctx.loadPeopleDirectory({ force }).catch(() => ({ ok: false, count: 0, reason: 'error' }))
  : Promise.resolve({ ok: false, count: 0, reason: 'error' }));
