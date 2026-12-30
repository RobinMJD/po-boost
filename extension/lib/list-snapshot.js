// The lists as Talentia last gave them (1.66, instant start), kept by company in this browser: shown the moment PO Boost
// opens, marked "as of" their time, until the lists read live replace them. Talentia's data: never in backups, forgotten
// by "Delete all data", when the organization (Talentia's address) changes, and after SNAPSHOT_DAYS. Never what a write
// starts from: receipts, cancels and owners wait for the live lists, or read again first, as always.
//   { v: 1, origin, companies: { [company]: { at, orders, complete, receptionOk,
//       closed: { at, orders, complete, ok, via } | null } } }
// `orders`: Talentia's usual lists (being entered, awaiting approval, to receive: TalentiaService.orders); `closed`: its
// full list's POs received in full and closed ones (TalentiaService.closedOrders).
// Written in two keys (1.81, splitSnapshot / joinSnapshot): the usual lists (KEYS.listSnapshot) and the full lists
// (KEYS.listSnapshotFull: { v: 1, origin, companies: { [company]: closed } }), so that reading the usual lists again never
// rewrites a full list of tens of thousands of POs. A snapshot of earlier versions (one key) is read as it is.
import { orderKey } from './po-key.js';
import { ledgerOf, fullListAt, fullListCut } from './ledger.js';
import { inScope } from './companies.js';
import { partsOf } from './list-reads.js';

export const SNAPSHOT_DAYS = 7;
export const SNAPSHOT_COMPANIES = 3;
// 1.71: several companies' lists (3,204 POs for two, observed 2026-12-11). 1.79: tens of thousands (a wide access's
// full list passed 10,000 rows): never cut below what Talentia gives (LIST_MAX_ROWS a list, lib/talentia/engde.js).
export const MAX_ORDERS = 200000;
// 1.79: what is kept of a PO received in full or closed dated more than COMPACT_YEARS ago, in this browser only (its row
// as read stays whole in the page's memory): its fields and those of Talentia's row PO Boost reads (KEPT_RAW), not empty.
// Shown as any other while kept; never what a write starts from (as before, lib/list-snapshot.js above).
export const COMPACT_YEARS = 2;
export const KEPT_RAW = Object.freeze(['id', 'entityId', 'numeroEngagement', 'libelle', 'fkSociete', 'statusEngagement', 'valueSatut', 'isSolde', 'dateSolde',
  'isBloque', 'isReceptionManuelle', 'dateEngagement', 'dateValidation', 'dateRealisation', 'dateReception', 'receptionBy', 'creationDate', 'createdBy',
  'fkDemandeur', 'fkFournisseur', 'raisonSocialeTiers', 'libelleTiersCourt', 'fkCodeService', 'fkNature', 'fkAxe0', 'fkAxe1', 'fkCodeDevise',
  'montantEngage', 'montantHT', 'montantTTC', 'montantHTDevise', 'montantReception', 'montantFacture', 'nombreFacture', 'texteEntete', 'hasTexte', 'hasPieceJointe']);
const DAY = 24 * 3600 * 1000;
// Talentia's full list read when connecting only when the last one is older than this, or a PO left the usual lists
// since (1.66: "Tous" took 10 s, observed 2026-12-08); Refresh reads it always.
export const FULL_LIST_MAX_AGE = 6 * 3600 * 1000;

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const fresh = (at, now) => Number.isFinite(at) && at > 0 && now - at <= SNAPSHOT_DAYS * DAY && at <= now + 60e3;
const listOf = (orders) => (Array.isArray(orders) ? orders.filter(isMap).slice(0, MAX_ORDERS) : []);
// A PO of a full list as kept (1.79): whole while recent, compact once older than COMPACT_YEARS (`before`: that day).
export function keptOrder(o, before) {
  if (!isMap(o) || o.compact || !(String(o.date || '').slice(0, 10) < before) || !isMap(o.raw)) return o;
  const raw = {};
  for (const k of KEPT_RAW) if (o.raw[k] !== '' && o.raw[k] != null) raw[k] = o.raw[k];
  return { ...o, headerNote: '', raw, compact: true };
}
// As written in this browser (1.79): a compact PO as one array of its values (PACKED, then Talentia's row's own fields
// not said by them, RAW_OWN), read back as the same PO (unpackOrder); a whole one without its empty fields. A full list
// of 60,000 POs is then kept in tens of MB, not hundreds.
const PACKED = Object.freeze(['id', 'number', 'description', 'date', 'realizationDate', 'company', 'supplierCode', 'supplierName', 'department', 'nature',
  'amount', 'received', 'invoiced', 'status', 'statusLabel', 'createdBy', 'requester', 'createdAt', 'source', 'mine', 'hasAttachments']);
const RAW_OWN = Object.freeze(['isSolde', 'dateSolde', 'isBloque', 'isReceptionManuelle', 'dateValidation', 'dateReception', 'receptionBy', 'fkAxe0', 'fkAxe1',
  'fkCodeDevise', 'montantHTDevise', 'nombreFacture', 'libelleTiersCourt', 'montantTTC', 'hasTexte']);
const PACK_TAG = 'p1';
export function packOrder(o) {
  if (!o?.compact) {
    if (!isMap(o?.raw)) return o;
    return { ...o, raw: Object.fromEntries(Object.entries(o.raw).filter(([, v]) => v !== '' && v != null)) };
  }
  return [PACK_TAG, ...PACKED.map((k) => o[k] ?? null), ...RAW_OWN.map((k) => o.raw?.[k] ?? null)];
}
export function unpackOrder(a) {
  if (!Array.isArray(a)) return a;
  if (a[0] !== PACK_TAG || a.length !== 1 + PACKED.length + RAW_OWN.length) return null;
  const o = Object.fromEntries(PACKED.map((k, i) => [k, a[1 + i]]));
  for (const k of ['description', 'date', 'realizationDate', 'company', 'supplierCode', 'supplierName', 'department', 'nature', 'status', 'statusLabel', 'createdBy', 'requester', 'createdAt']) o[k] = o[k] ?? '';
  const raw = {
    id: o.id, entityId: o.id, numeroEngagement: o.number, libelle: o.description, fkSociete: o.company, statusEngagement: o.status, valueSatut: o.statusLabel,
    dateEngagement: o.date, dateRealisation: o.realizationDate, creationDate: o.createdAt, createdBy: o.createdBy, fkDemandeur: o.requester,
    fkFournisseur: o.supplierCode, raisonSocialeTiers: o.supplierName, fkCodeService: o.department, fkNature: o.nature,
    montantEngage: o.amount, montantHT: o.amount, montantReception: o.received, montantFacture: o.invoiced, hasPieceJointe: o.hasAttachments ? 'true' : 'false',
  };
  RAW_OWN.forEach((k, i) => { const v = a[1 + PACKED.length + i]; if (v != null) raw[k] = v; });
  return { ...o, headerNote: '', level: '', raw, compact: true };
}
// A snapshot as written: each full list's POs packed (in memory, they stay as read: packOrder / unpackOrder).
export function packSnapshot(snap) {
  if (!isMap(snap?.companies)) return snap;
  const companies = {};
  for (const [c, e] of Object.entries(snap.companies)) companies[c] = e?.closed ? { ...e, closed: { ...e.closed, orders: (e.closed.orders || []).map(packOrder) } } : e;
  return { ...snap, companies };
}

// A snapshot as written in two keys (1.81): { lists (the usual lists, KEYS.listSnapshot), full (the full lists, packed,
// KEYS.listSnapshotFull; `full: false`: not made, left undefined) }; null for a key with nothing to keep.
export function splitSnapshot(snap, { full: withFull = true } = {}) {
  if (!isMap(snap?.companies)) return { lists: null, full: null };
  const lists = {};
  const full = {};
  for (const [c, e] of Object.entries(snap.companies)) {
    if (!isMap(e)) continue;
    const { closed, ...rest } = e;
    lists[c] = rest;
    if (closed && withFull) full[c] = { ...closed, orders: (closed.orders || []).map(packOrder) };
  }
  const origin = snap.origin || '';
  return {
    lists: Object.keys(lists).length ? { v: 1, origin, companies: lists } : null,
    full: !withFull ? undefined : Object.keys(full).length ? { v: 1, origin, companies: full } : null,
  };
}

// The two keys read back as one snapshot (snapshotOf reads it): the full lists of the same address joined to their
// companies; a snapshot of earlier versions (its full lists inside) as it is.
export function joinSnapshot(lists, full) {
  if (!isMap(lists) || !isMap(lists.companies)) return lists ?? null;
  if (!isMap(full) || full.v !== 1 || full.origin !== lists.origin || !isMap(full.companies)) return lists;
  const companies = {};
  for (const [c, e] of Object.entries(lists.companies)) companies[c] = isMap(e) && full.companies[c] && !e.closed ? { ...e, closed: full.companies[c] } : e;
  return { ...lists, companies };
}

const compactBefore = (now) => {
  const d = new Date(now);
  return `${d.getUTCFullYear() - COMPACT_YEARS}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
};

// What snapshotOf made (1.81): taken as it is while still fresh, never read again, so that what did not change stays the
// same object (the page's memory, and what is written: ui/last-lists.js).
const made = new WeakSet();
const keep = (v) => (v && made.add(v), v);

function closedOf(c, now) {
  if (made.has(c)) return fresh(c.at, now) ? c : null;
  if (!isMap(c) || !fresh(Number(c.at), now) || !Array.isArray(c.orders)) return null;
  return keep({ at: Number(c.at), orders: listOf(c.orders.map(unpackOrder)), complete: c.complete === true, ok: c.ok !== false, via: c.via === 'lists' ? 'lists' : 'all', diag: partsOf(c.diag) });
}

function entryOf(e, now) {
  if (made.has(e) && (e.at == null || fresh(e.at, now)) && closedOf(e.closed, now) === e.closed) return e;
  if (!isMap(e)) return null;
  const at = Number(e.at);
  const lists = fresh(at, now) && Array.isArray(e.orders);
  const closed = closedOf(e.closed, now);
  if (!lists && !closed) return null;
  return keep({
    at: lists ? at : null, orders: lists ? listOf(e.orders) : [], complete: lists && e.complete === true,
    receptionOk: lists && typeof e.receptionOk === 'boolean' ? e.receptionOk : null, closed, diag: lists ? partsOf(e.diag) : [],
  });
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

// The usual lists of `company` read live (both read: `complete` in full, `receptionOk` the receipts list's), kept; `diag`
// (1.79): how they were read (lib/list-reads.js parts, counts only).
export function withLists(stored, { origin = '', company, orders, complete = false, receptionOk = null, diag = [], now = Date.now(), at = now }) {
  if (!company) return stored;
  const snap = snapshotOf(stored, { origin, now });
  const prev = snap.companies[company];
  return shaped(snap, company, keep({
    at, orders: listOf(orders), complete: complete === true, receptionOk: typeof receptionOk === 'boolean' ? receptionOk : null, closed: prev?.closed || null,
    diag: partsOf(diag),
  }));
}

// What a tab read since it last kept its lists (`mine`, its snapshot in memory), put in the stored keys without undoing
// another tab's: only the companies it read (`usual`, `full`: their lists changed), and never a read older than the one
// stored. `lists`, `stored`: the two keys as stored (`full: undefined` left out: the full lists not read, not written).
// Returns { lists, full } to write (`full` undefined: unchanged).
export function mergeKept(lists, stored, mine, { usual = new Set(), full = new Set(), now = Date.now() } = {}) {
  const origin = mine?.origin || '';
  const ours = (v) => (isMap(v) && v.v === 1 && v.origin === origin && isMap(v.companies) ? { ...v.companies } : {});
  const usuals = ours(lists);
  const fulls = stored === undefined ? undefined : ours(stored);
  const packed = (closed) => ({ ...closed, orders: (closed.orders || []).map(packOrder) });
  let fullChanged = false;
  // An earlier version's full lists, kept inside the usual key: moved apart when the full key is at hand.
  if (fulls) {
    for (const [c, e] of Object.entries(usuals)) {
      if (!e?.closed) continue;
      const { closed, ...rest } = e;
      usuals[c] = rest;
      if (!fulls[c]) { fulls[c] = packed(closed); fullChanged = true; }
    }
  }
  const newer = (a, b) => (Number(a) || 0) > (Number(b) || 0);
  for (const c of usual) {
    const e = mine.companies[c];
    if (!e || newer(usuals[c]?.at, e.at)) continue;
    const { closed, ...rest } = e;
    usuals[c] = usuals[c]?.closed ? { ...rest, closed: usuals[c].closed } : rest;
  }
  for (const c of full) {
    const e = mine.companies[c];
    if (!fulls || !e?.closed) continue;
    if (!usuals[c]) { const { closed, ...rest } = e; usuals[c] = rest; }
    if (newer(fulls[c]?.at, e.closed.at)) continue;
    fulls[c] = packed(e.closed);
    fullChanged = true;
  }
  // The retention of the lists kept: SNAPSHOT_DAYS old at most, the newest SNAPSHOT_COMPANIES companies.
  const at = (c) => Math.max(Number(usuals[c]?.at) || 0, Number((fulls?.[c] || usuals[c]?.closed || mine.companies[c]?.closed)?.at) || 0);
  const names = Object.keys(usuals).filter((c) => fresh(at(c), now)).sort((a, b) => at(b) - at(a)).slice(0, SNAPSHOT_COMPANIES);
  const only = (map) => Object.fromEntries(names.filter((c) => map[c]).map((c) => [c, map[c]]));
  const out = (map) => (Object.keys(map).length ? { v: 1, origin, companies: map } : null);
  if (fulls && Object.keys(fulls).some((c) => !names.includes(c))) fullChanged = true;
  return { lists: out(only(usuals)), full: fullChanged ? out(only(fulls)) : undefined };
}

// Talentia's full list of `company` read live (TalentiaService.closedOrders: its POs received in full and closed ones), kept.
export function withClosed(stored, { origin = '', company, closed, now = Date.now() }) {
  if (!company || !isMap(closed) || closed.ok === false) return stored;
  const snap = snapshotOf(stored, { origin, now });
  const prev = snap.companies[company] || { at: null, orders: [], complete: false, receptionOk: null, diag: [] };
  const before = compactBefore(now);
  return shaped(snap, company, keep({
    ...prev,
    closed: keep({
      at: Number(closed.at) || now, orders: listOf(closed.orders).map((o) => keptOrder(o, before)), complete: closed.complete === true, ok: true,
      via: closed.via === 'lists' ? 'lists' : 'all', diag: partsOf(closed.parts || closed.diag),
    }),
  }));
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
  return after.length ? packSnapshot(snap) : null;
}

// The same for the two keys as written (1.81: splitSnapshot), at start: { lists, full }, each the value stored when
// nothing of it goes; a snapshot of earlier versions (one key) moved to the two.
export function compactSnapshots(lists, full, now = Date.now()) {
  if (!isMap(lists)) return { lists, full: isMap(full) ? null : full };
  const joined = joinSnapshot(lists, full);
  const kept = compactSnapshot(joined, now);
  const legacy = isMap(lists.companies) && Object.values(lists.companies).some((e) => isMap(e) && e.closed);
  const fullSame = kept === joined && isMap(full) && full.v === 1 && full.origin === lists.origin
    && Object.keys(full.companies || {}).every((c) => isMap(lists.companies?.[c]));
  if (kept === joined && !legacy && (fullSame || full == null)) return { lists, full };
  const split = splitSnapshot(kept ? snapshotOf(kept, { now }) : null);
  return { lists: split.lists, full: split.full };
}

// When a PO of `company` last left the usual lists, as the ledger says (0: none). Talentia's full list read before that
// does not say where it went, whatever its age: it is due again.
export function lastLeftAt(ledger, company) {
  let at = 0;
  for (const e of Object.values(ledgerOf(ledger))) {
    if (isMap(e) && inScope(company, e.company) && !e.listedAs && Number(e.goneAt) > at) at = Number(e.goneAt);
  }
  return at;
}

// Whether a PO left the usual lists (`left`, lastLeftAt) at or after the full list was read (`fullAt`): in the same
// millisecond, that read may have been answered before the PO left (1.100).
export const leftUnread = (left, fullAt) => left > 0 && left >= (Number(fullAt) || 0);

// Whether Talentia's full list is to be read as PO Boost connects to `company` (1.66): never read in full ('never'), last
// read in full more than FULL_LIST_MAX_AGE ago ('old': the ledger's time or the snapshot's, the later), or a PO the usual
// lists showed has left them since ('left': the ledger says so, or the lists kept before showed it and those just read,
// in full, do not); else null.
//   kept: the lists as kept before connecting (listsOf); live: the usual lists just read; complete: read in full.
// A full list kept as read in part (1.79) is never taken as read: it is read again as PO Boost connects. So is one whose
// POs an earlier version may have dropped from the ledger ('cut', 1.92), whatever its time.
export function fullListDue({ company, ledger = null, kept = null, live = [], complete = false, now = Date.now() }) {
  if (kept?.closed && kept.closed.complete !== true) return 'partial';
  if (fullListCut(ledger, company)) return 'cut';
  const fullAt = Math.max(fullListAt(ledger, company) || 0, Number(kept?.closed?.at) || 0);
  if (!fullAt) return 'never';
  if (now - fullAt > FULL_LIST_MAX_AGE) return 'old';
  if (leftUnread(lastLeftAt(ledger, company), fullAt)) return 'left';
  if (complete && kept?.complete && Array.isArray(kept.orders)) {
    const listed = new Set((Array.isArray(live) ? live : []).map(orderKey));
    if (kept.orders.some((o) => !listed.has(orderKey(o)))) return 'left';
  }
  return null;
}
