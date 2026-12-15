// PO Boost's ledger of purchase orders: what Talentia's lists said of each PO the user could see, kept after the PO leaves
// them. Talentia's usual lists show only POs being entered or awaiting approval (ENGDE) and approved POs still to receive
// (ENRDE): a PO received in full or closed is in neither, but in the receipts function's lists of them (1.65: read with
// its "Tous" list, lib/talentia/service.js loadClosedOrders; `listedAs` says which). The Finance pages count POs from here.
// Talentia's data: it stays in this browser and is never in backups. A PO is forgotten 3 years after Talentia last listed
// it; 12,000 POs at most (those listed last: 1.71, several companies).
import { noManualReceipt } from './auto-receipt.js';
import { poKey } from './po-key.js';
import { isoDay } from './days.js';
import { inScope, scopeCompanies } from './companies.js';

export const LEDGER_RETENTION = Object.freeze({ days: 1096, max: 12000 });
// A PO Talentia lists unchanged is written again (its "last seen" time) at most this often.
const REFRESH_MS = 12 * 3600 * 1000;
const DAY = 24 * 3600 * 1000;

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const flag = (v) => v === true || v === 'true';
const money = (v) => Math.round((Number(v) || 0) * 100) / 100;
const text = (v, max = 200) => String(v ?? '').trim().slice(0, max);

export const ledgerKey = poKey;
export const ledgerOf = (stored) => (isMap(stored?.pos) ? stored.pos : {});

// What the ledger keeps of a PO, from its row in Talentia's lists (lib/talentia/engde.js normalizeOrderRow, `mine` from
// mergeOrderLists, as its owner says it since 1.66: lib/owner.js tagOwners). Cost centre and project are the PO's first
// two analytics axes. Read from the lists of POs received in full or closed (its `source`, 1.65): which one (`listedAs`),
// and since when it is closed (`closedOn`, Talentia's dateSolde).
export function ledgerValues(o) {
  const raw = isMap(o?.raw) ? o.raw : {};
  return {
    company: text(o?.company, 20), number: text(o?.number, 20), description: text(o?.description),
    supplierCode: text(o?.supplierCode, 40), supplierName: text(o?.supplierName, 120),
    department: text(o?.department, 40), nature: text(o?.nature, 40), costCenter: text(raw.fkAxe0, 40), project: text(raw.fkAxe1, 40),
    requester: text(o?.requester, 60), createdBy: text(o?.createdBy, 60), mine: o?.mine === true,
    date: isoDay(o?.date), realizationDate: isoDay(o?.realizationDate), approvedOn: isoDay(raw.dateValidation),
    amount: money(o?.amount), received: money(o?.received), invoiced: money(o?.invoiced),
    status: text(o?.status, 4), closed: flag(raw.isSolde), blocked: flag(raw.isBloque), autoReceipt: noManualReceipt(raw.isReceptionManuelle),
    lastReceipt: isoDay(raw.dateReception), lastReceiptBy: text(raw.receptionBy, 60),
    listedAs: o?.source === 'received' || o?.source === 'closed' ? o.source : '', closedOn: isoDay(raw.dateSolde),
  };
}
const FIELDS = Object.freeze(Object.keys(ledgerValues({})));
// A field an older version did not keep is the same as none.
const sameValues = (a, b) => FIELDS.every((f) => (a[f] ?? '') === (b[f] ?? ''));
const fullOf = (stored) => (isMap(stored?.full) ? stored.full : {});
const shaped = (pos, full) => (Object.keys(full).length ? { v: 1, pos, full } : { v: 1, pos });
// The first receipt PO Boost saw of a PO (1.66, its lead times): the earliest of its lists' last receipt days; none once
// nothing is received (its receipts cancelled). Missing (kept before 1.66): not known.
const firstReceiptOf = (old, values) => {
  if (!(values.received > 0)) return '';
  const known = isoDay(old?.firstReceipt);
  return known && (!values.lastReceipt || known < values.lastReceipt) ? known : values.lastReceipt;
};

// The ledger once Talentia listed `orders` (the lists of `company`: one company, or several read together, 1.71: their
// scope key, lib/companies.js). `lists`: which lists they are:
//   'open'    Talentia's usual lists, as TalentiaService.setOrders has them. `complete`: both were read in full, so a PO of
//             `company` they no longer show has left them (`goneAt`); listed again, it is back. A PO the lists of POs
//             received in full or closed show (`listedAs`) is not in them by design: it stays as those said (1.65).
//   'closed'  the receipts function's lists of POs received in full and closed POs (1.65, TalentiaService.closedOrders).
//             `complete`: read in full, so a PO they showed and no longer show has left them; and when they were last
//             read in full is kept (`full`, by company: what the Finance pages count is all Talentia shows since).
// Returns null when nothing changes (nothing to write).
export function recordOrders(stored, orders, { company = '', complete = false, now = Date.now(), lists = 'open' } = {}) {
  const prev = ledgerOf(stored);
  const pos = { ...prev };
  let full = fullOf(stored);
  const closedLists = lists === 'closed';
  const listed = new Set();
  let changed = false;
  for (const o of Array.isArray(orders) ? orders : []) {
    const values = ledgerValues(o);
    if (!values.company || !values.number) continue;
    const key = ledgerKey(values.company, values.number);
    listed.add(key);
    const old = isMap(prev[key]) ? prev[key] : null;
    const firstReceipt = firstReceiptOf(old, values);
    if (old && !old.goneAt && sameValues(old, values) && (old.firstReceipt ?? '') === firstReceipt && now - (Number(old.lastSeen) || 0) < REFRESH_MS) continue;
    pos[key] = { ...values, firstReceipt, firstSeen: Number(old?.firstSeen) || now, lastSeen: now, goneAt: null };
    changed = true;
  }
  if (complete && company) {
    for (const [key, e] of Object.entries(prev)) {
      if (!isMap(e) || !inScope(company, e.company) || e.goneAt || listed.has(key) || !!e.listedAs !== closedLists) continue;
      pos[key] = { ...e, goneAt: now };
      changed = true;
    }
    // Read again at each Refresh, and as PO Boost connects or a page opens once 6 hours old (1.66): written again at most
    // every REFRESH_MS, not each time.
    const each = scopeCompanies(company);
    if (closedLists && each.some((c) => !(now - (Number(full[c]) || 0) < REFRESH_MS))) {
      full = { ...full, ...Object.fromEntries(each.map((c) => [c, now])) };
      changed = true;
    }
  }
  return changed ? shaped(pos, full) : null;
}

// When `company`'s lists of POs received in full and closed POs were last read in full (1.65; '' = the latest of any
// company; several companies' scope key, 1.71: the oldest of theirs, null when one never was), or null.
export function fullListAt(stored, company = '') {
  const full = fullOf(stored);
  const valid = (n) => Number.isFinite(n) && n > 0;
  if (!company) {
    const times = Object.values(full).map(Number).filter(valid);
    return times.length ? Math.max(...times) : null;
  }
  const times = scopeCompanies(company).map((c) => Number(full[c]));
  return times.length && times.every(valid) ? Math.min(...times) : null;
}

// The retention above (at start). Returns `stored` itself when nothing goes.
export function compactLedger(stored, now = Date.now()) {
  if (!isMap(stored?.pos)) return stored;
  const all = Object.entries(stored.pos);
  const kept = all.filter(([, e]) => isMap(e) && now - (Number(e.lastSeen) || 0) <= LEDGER_RETENTION.days * DAY)
    .sort((a, b) => (Number(b[1].lastSeen) || 0) - (Number(a[1].lastSeen) || 0))
    .slice(0, LEDGER_RETENTION.max);
  return kept.length === all.length ? stored : { ...stored, pos: Object.fromEntries(kept) };
}

// The ledger with each PO's `mine` as `mineOf(entry)` says it now (1.66: a PO's owner changed, lib/owner.js mineOf):
// the Finance pages' "Mine" follows, POs Talentia's lists no longer show too. Null when nothing changes.
export function withMine(stored, mineOf) {
  const pos = ledgerOf(stored);
  let changed = false;
  const next = {};
  for (const [key, e] of Object.entries(pos)) {
    const mine = isMap(e) && mineOf(e) === true;
    if (isMap(e) && (e.mine === true) !== mine) {
      next[key] = { ...e, mine };
      changed = true;
    } else next[key] = e;
  }
  return changed ? { ...stored, pos: next } : null;
}
