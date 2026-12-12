// The lists as Talentia last gave them (1.66, instant start), kept by company in this browser: shown the moment PO Boost
// opens, marked "as of" their time, until the lists read live replace them. Talentia's data: never in backups, forgotten
// by "Delete all data", when the organization (Talentia's address) changes, and after SNAPSHOT_DAYS. Never what a write
// starts from: receipts, cancels and owners wait for the live lists, or read again first, as always.
//   { v: 1, origin, companies: { [company]: { at, orders, complete, receptionOk,
//       closed: { at, orders, complete, ok, via } | null } } }
// `orders`: Talentia's usual lists (being entered, awaiting approval, to receive: TalentiaService.orders); `closed`: its
// full list's POs received in full and closed ones (TalentiaService.closedOrders).
import { orderKey } from './po-key.js';
import { ledgerOf, fullListAt } from './ledger.js';
import { inScope } from './companies.js';

export const SNAPSHOT_DAYS = 7;
export const SNAPSHOT_COMPANIES = 3;
// 1.71: several companies' lists (3,204 POs for two, observed 2026-12-11).
const MAX_ORDERS = 12000;
const DAY = 24 * 3600 * 1000;
// Talentia's full list read when connecting only when the last one is older than this, or a PO left the usual lists
// since (1.66: "Tous" took 10 s, observed 2026-12-08); Refresh reads it always.
export const FULL_LIST_MAX_AGE = 6 * 3600 * 1000;

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const fresh = (at, now) => Number.isFinite(at) && at > 0 && now - at <= SNAPSHOT_DAYS * DAY && at <= now + 60e3;
const listOf = (orders) => (Array.isArray(orders) ? orders.filter(isMap).slice(0, MAX_ORDERS) : []);

function closedOf(c, now) {
  if (!isMap(c) || !fresh(Number(c.at), now) || !Array.isArray(c.orders)) return null;
  return { at: Number(c.at), orders: listOf(c.orders), complete: c.complete === true, ok: c.ok !== false, via: c.via === 'lists' ? 'lists' : 'all' };
}

function entryOf(e, now) {
  if (!isMap(e)) return null;
  const at = Number(e.at);
  const lists = fresh(at, now) && Array.isArray(e.orders);
  const closed = closedOf(e.closed, now);
  if (!lists && !closed) return null;
  return {
    at: lists ? at : null, orders: lists ? listOf(e.orders) : [], complete: lists && e.complete === true,
    receptionOk: lists && typeof e.receptionOk === 'boolean' ? e.receptionOk : null, closed,
  };
}

// What is kept for Talentia at `origin`, each company's lists not older than SNAPSHOT_DAYS (another address's: none).
export function snapshotOf(stored, { origin = '', now = Date.now() } = {}) {
  if (!isMap(stored) || stored.v !== 1 || (origin && stored.origin !== origin) || !isMap(stored.companies)) return { v: 1, origin, companies: {} };
  const companies = {};
  for (const [company, e] of Object.entries(stored.companies)) {
    const entry = entryOf(e, now);
    if (entry) companies[company] = entry;
  }
  return { v: 1, origin: origin || String(stored.origin || ''), companies };
}

// `company`'s lists as kept, or null.
export const listsOf = (stored, company, options) => snapshotOf(stored, options).companies[company] || null;

const newest = (e) => Math.max(Number(e.at) || 0, Number(e.closed?.at) || 0);
function shaped(snap, company, entry) {
  const companies = { ...snap.companies, [company]: entry };
  const kept = Object.entries(companies).sort((a, b) => newest(b[1]) - newest(a[1])).slice(0, SNAPSHOT_COMPANIES);
  return { v: 1, origin: snap.origin, companies: Object.fromEntries(kept) };
}

// The usual lists of `company` read live (both read: `complete` in full, `receptionOk` the receipts list's), kept.
export function withLists(stored, { origin = '', company, orders, complete = false, receptionOk = null, now = Date.now() }) {
  if (!company) return stored;
  const snap = snapshotOf(stored, { origin, now });
  const prev = snap.companies[company];
  return shaped(snap, company, {
    at: now, orders: listOf(orders), complete: complete === true, receptionOk: typeof receptionOk === 'boolean' ? receptionOk : null, closed: prev?.closed || null,
  });
}

// Talentia's full list of `company` read live (TalentiaService.closedOrders: its POs received in full and closed ones), kept.
export function withClosed(stored, { origin = '', company, closed, now = Date.now() }) {
  if (!company || !isMap(closed) || closed.ok === false) return stored;
  const snap = snapshotOf(stored, { origin, now });
  const prev = snap.companies[company] || { at: null, orders: [], complete: false, receptionOk: null };
  return shaped(snap, company, {
    ...prev, closed: { at: Number(closed.at) || now, orders: listOf(closed.orders), complete: closed.complete === true, ok: true, via: closed.via === 'lists' ? 'lists' : 'all' },
  });
}

// The retention above (at start, lib/store.js compact): the snapshot itself when nothing goes, else what is left (null
// for nothing).
export function compactSnapshot(stored, now = Date.now()) {
  if (!isMap(stored)) return stored;
  const snap = snapshotOf(stored, { now });
  const before = isMap(stored.companies) ? Object.keys(stored.companies) : [];
  const after = Object.keys(snap.companies);
  const same = stored.v === 1 && before.length === after.length
    && before.every((c) => snap.companies[c] && (snap.companies[c].closed != null) === (stored.companies[c]?.closed != null) && snap.companies[c].at === (Number(stored.companies[c]?.at) || null));
  if (same) return stored;
  return after.length ? snap : null;
}

// Whether Talentia's full list is to be read as PO Boost connects to `company` (1.66): never read in full ('never'), last
// read in full more than FULL_LIST_MAX_AGE ago ('old': the ledger's time or the snapshot's, the later), or a PO the usual
// lists showed has left them since ('left': the ledger says so, or the lists kept before showed it and those just read,
// in full, do not); else null.
//   kept: the lists as kept before connecting (listsOf); live: the usual lists just read; complete: read in full.
export function fullListDue({ company, ledger = null, kept = null, live = [], complete = false, now = Date.now() }) {
  const fullAt = Math.max(fullListAt(ledger, company) || 0, Number(kept?.closed?.at) || 0);
  if (!fullAt) return 'never';
  if (now - fullAt > FULL_LIST_MAX_AGE) return 'old';
  for (const e of Object.values(ledgerOf(ledger))) {
    if (isMap(e) && inScope(company, e.company) && !e.listedAs && Number(e.goneAt) > fullAt) return 'left';
  }
  if (complete && kept?.complete && Array.isArray(kept.orders)) {
    const listed = new Set((Array.isArray(live) ? live : []).map(orderKey));
    if (kept.orders.some((o) => !listed.has(orderKey(o)))) return 'left';
  }
  return null;
}
