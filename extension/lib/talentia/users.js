// Colleagues' names from Talentia (1.66, lib/people.js): its USERS list first (Gestion des utilisateurs, observed, docs
// §7.9), else, only when USERS is refused or lists nobody, the criteria pages' Utilisateur lookup (inferred, §7.3). Reads
// only, each in a window of its own, never a receipt window. Of each user, only the login and the name are read: the
// rest of a row (e-mail, rights, groups, dates…) is never kept, logged or passed on, and the answer is dropped once read
// (the transport logs paths only). USERS likely needs Talentia's administration rights (§7.9): most accounts are refused
// it, a refusal kept per account and USERS asked again a week later (lib/people.js directoryPlan). Of USERS, only its page
// and its list are read; Talentia's other administration functions never (lib/talentia/client.js OPENABLE_FUNCTIONS).
import * as P from './parse.js';
import { APP } from './client.js';
import { PATHS } from './engde.js';
import { TalentiaError, ErrorKind, parseJsonOrThrow } from './http.js';

// ---------------------------------------------------------------- USERS

export const USERS_FUNCTION = 'USERS';
// Where opening USERS lands (`action=prepare`), and its list.
export const USERS_PAGE = `${APP}/dashboard/user.action`;
export const USERS_LIST_PATH = `${APP}/services/private/api/users/listview`;
// About 490 kB for 236 users (observed): a larger answer is not read.
export const USERS_LIMITS = Object.freeze({ users: 20000, bytes: 10 * 1024 * 1024 });

// The list's request as Talentia's page sends it (§7.9: these fields, in this order; every user comes at once).
export const usersListBody = (sid) => ({
  componentId: 'userlist', sessionId: sid, sessionList: false, collectionName: 'com.lswe.dashboard.user.USER_LIST', filterable: 'true',
  isort: [{ dir: 'asc', field: 'id' }], formatters: [], take: '50', skip: 0, page: 1, pageSize: '50', defaultLoading: 'ALL',
  visibleColumns: ['id', 'active', 'name', 'phone', 'email'],
});

// Whether `url` is USERS' page on Talentia's host (dashboard/user.action?action=prepare, in a function session): where
// opening USERS lands when the user may. Anywhere else (login/accessDenied, an error page) is a refusal.
export function isUsersPage(url, baseUrl) {
  try {
    const u = new URL(url);
    if (baseUrl && u.origin !== new URL(baseUrl).origin) return false;
    return u.pathname.replace(/\/{2,}/g, '/') === USERS_PAGE && u.searchParams.get('action') === 'prepare' && /^\d+\.\d+$/.test(u.searchParams.get('sessionId') || '');
  } catch {
    return false;
  }
}

const isKind = (err, kind) => err instanceof TalentiaError && err.kind === kind;
// A refusal while opening USERS: the sign-in page (Talentia shows it to some refusals) or a page that is not USERS'.
const refusedOpening = (err, baseUrl) => isKind(err, ErrorKind.SIGNED_OUT) || (isKind(err, ErrorKind.PROTOCOL) && !!err.url && !isUsersPage(err.url, baseUrl));
const failureOf = (err) => {
  if (isKind(err, ErrorKind.SIGNED_OUT) || isKind(err, ErrorKind.FORBIDDEN)) return 'denied';
  if (isKind(err, ErrorKind.PROTOCOL) && /^err\.tooLarge/.test(err.i18n?.key || '')) return 'tooLarge';
  return 'failed';
};

// USERS' list: { ok: true, users: [{ login, name }], total, complete } or { ok: false, reason: 'denied' (Talentia's
// access-denied, error or sign-in page: a refusal, never a sign-out of PO Boost) | 'empty' | 'tooLarge' | 'failed' }.
// Opens USERS in a window of its own and posts its list once; nothing else there (its row menu, Détails, is never
// called). Never throws.
export async function readUsersList(service, { limits = USERS_LIMITS } = {}) {
  const client = service.newClient();
  let opened;
  try {
    await client.ensureWindow();
  } catch {
    return { ok: false, reason: 'failed' };
  }
  try {
    opened = await client.openFunction(USERS_FUNCTION);
  } catch (err) {
    return { ok: false, reason: refusedOpening(err, service.baseUrl) ? 'denied' : 'failed' };
  }
  if (!isUsersPage(opened.url, service.baseUrl) || P.errorPageOf({ text: opened.html, url: opened.url }) || P.isLoginPage(opened.html)) return { ok: false, reason: 'denied' };
  let read;
  try {
    const res = await client.http.request(USERS_LIST_PATH, {
      method: 'POST', query: { sessionId: opened.sid }, json: usersListBody(opened.sid), accept: 'json', ajax: true, csrf: opened.csrf,
      label: 'list users', maxTextBytes: limits.bytes, timeoutMs: 60000,
    });
    const error = P.errorPageOf(res);
    if (res.status === 401 || res.status === 403 || error?.code === 403) return { ok: false, reason: 'denied' };
    if (res.status >= 400 || error) return { ok: false, reason: 'failed' };
    read = P.parseUsersList(parseJsonOrThrow(res, 'list users'), { max: limits.users });
  } catch (err) {
    return { ok: false, reason: failureOf(err) };
  }
  if (!read.users.length) return { ok: false, reason: 'empty' };
  return { ok: true, users: read.users, total: Math.max(read.total, read.users.length), complete: !read.cut && read.users.length >= read.total };
}

// Every user Talentia names (lib/people.js directoryPlan): USERS' list (`users`: asked; false within a week of its
// refusal), else, USERS refused or listing nobody, the lookup. { ok, users, total, complete, source: 'users' | 'lookup',
// reason, usersRefused }: on failure, the reason ('unavailable': neither can be read for this account, USERS refused
// or not asked; 'empty': USERS listed nobody and the lookup gave nothing; else what failed, to try again sooner).
// Never throws; a refusal is never a sign-out.
const LOOKUP_UNAVAILABLE = new Set(['refused', 'noLookup', 'empty']);
export async function readUserDirectory(service, { users = true, limits, lookupLimits } = {}) {
  let usersReason = '';
  if (users) {
    const list = await readUsersList(service, { limits });
    if (list.ok) return { ...list, source: 'users', reason: '', usersRefused: false };
    if (list.reason !== 'denied' && list.reason !== 'empty') return { ...list, source: 'users', usersRefused: false };
    usersReason = list.reason;
  }
  const usersRefused = usersReason === 'denied';
  const lookup = await readUsersLookup(service, { limits: lookupLimits });
  if (lookup.ok) return { ...lookup, source: 'lookup', reason: '', usersRefused };
  const reason = !LOOKUP_UNAVAILABLE.has(lookup.reason) ? lookup.reason : usersReason === 'empty' ? 'empty' : 'unavailable';
  return { ok: false, source: 'lookup', reason, usersRefused };
}

// ---------------------------------------------------------------- the Utilisateur lookup (inferred)

// The requester picker of a function's criteria page lists Talentia's users, their login (`ukCode`) and name
// (`libelleUtilisateur`). A read: the payload as the page renders it (lib/talentia/parse.js extractUserLookupPayloads),
// sent to the dropdowns service with an empty search. What it answers is not known for sure (all users or the unit's,
// whether pageSize 0 means all, the name's format): an empty or cut answer is read again page by page, within USER_LIMITS.
export const USER_LIMITS = Object.freeze({ users: 20000, bytes: 5 * 1024 * 1024, pageSize: 500, pages: 40 });
// Where the lookup is sent (the one place to change once a capture says otherwise).
export const USER_LOOKUP_PATH = PATHS.dropdowns;

// The users the criteria page of `session` (lib/talentia/engde.js EngdeSession: criteriaHtml) can list:
// { ok: true, users: [{ login, name }], total, complete } or { ok: false, reason: 'noLookup' | 'empty' | 'refused' |
// 'signedOut' }. Never throws.
export async function readUsersIn(session, { limits = USER_LIMITS } = {}) {
  const [payload] = P.extractUserLookupPayloads(session?.criteriaHtml || '');
  if (!payload) return { ok: false, reason: 'noLookup' };
  const columns = Array.isArray(payload.columns) ? payload.columns.map(String) : undefined;
  const byLogin = new Map();
  let bytes = 0;
  let total = 0;
  let capped = false;
  const ask = async (patch) => {
    const body = { ...structuredClone(payload), search: '', ...patch };
    const res = await session.ajax(USER_LOOKUP_PATH, { method: 'POST', query: { sessionId: session.sid }, json: body, accept: 'json', label: 'look up users' });
    session.check(res, 'look up users');
    bytes += String(res.text || '').length;
    const read = P.parseUserLookup(parseJsonOrThrow(res, 'look up users'), columns);
    total = Math.max(total, read.total);
    for (const u of read.users) {
      if (byLogin.size >= limits.users) {
        capped = true;
        break;
      }
      if (!byLogin.has(u.login.toLowerCase())) byLogin.set(u.login.toLowerCase(), u);
    }
    if (bytes > limits.bytes) capped = true;
    return read.users.length;
  };
  try {
    const first = await ask({});
    // Nothing, or less than it says it has: page by page, a few pages at most.
    if (!capped && (!first || total > byLogin.size)) {
      for (let page = 0; page < limits.pages && !capped; page++) {
        const n = await ask({ page, pageSize: limits.pageSize });
        if (n < limits.pageSize || (total && byLogin.size >= total)) break;
      }
    }
  } catch (err) {
    if (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT) return { ok: false, reason: 'signedOut' };
    return { ok: false, reason: 'refused' };
  }
  const users = [...byLogin.values()];
  if (!users.length) return { ok: false, reason: 'empty' };
  return { ok: true, users, total: Math.max(total, users.length), complete: !capped && users.length >= total };
}

// The users the lookup names, from a window of its own (`service.openSession`: a fresh criteria page, never a receipt
// window): the PO list's function; the receipts list's only when that one has no lookup or does not open (one answer
// asked for at most). Never throws.
export async function readUsersLookup(service, { limits = USER_LIMITS } = {}) {
  let last = { ok: false, reason: 'noLookup' };
  for (const fn of ['ENGDE', 'ENRDE']) {
    if (fn === 'ENRDE' && service.state?.receptions === false) continue;
    let session;
    try {
      session = await service.openSession(fn);
    } catch (err) {
      if (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT) return { ok: false, reason: 'signedOut' };
      last = { ok: false, reason: 'refused' };
      continue;
    }
    last = await readUsersIn(session, { limits });
    if (last.reason !== 'noLookup') return last;
  }
  return last;
}
