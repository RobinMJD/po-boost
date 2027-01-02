// PO Boost's ledger of purchase orders: what Talentia's lists said of each PO the user could see, kept after the PO leaves
// them. Talentia's usual lists show only POs being entered or awaiting approval (ENGDE) and approved POs still to receive
// (ENRDE): a PO received in full or closed is in neither, but in the receipts function's lists of them (1.65: read with
// its "Tous" list, lib/talentia/service.js loadClosedOrders; `listedAs` says which). The Finance pages count POs from here.
// Talentia's data: it stays in this browser and is never in backups. A PO is forgotten 3 years after Talentia last listed
// it. A PO its lists still show is never dropped to make room (1.92): past LEDGER_RETENTION.max POs, only those that left
// them (`goneAt`) are, those listed longest ago first.
//   Up to 1.91 the ledger was cut to 12,000 POs whatever Talentia still listed, and went on saying its full list was held:
// a ledger that may have been is found by its missing `rule` (upgraded), its full list then counts as not read
// (fullListAt), and it is read again as PO Boost connects (fullListCut, lib/list-snapshot.js fullListDue).
import { noManualReceipt } from './auto-receipt.js';
import { poKey } from './po-key.js';
import { isoDay } from './days.js';
import { inScope, scopeCompanies, scopeKey } from './companies.js';

// `max`: as many as the lists kept hold (lib/list-snapshot.js MAX_ORDERS).
export const LEDGER_RETENTION = Object.freeze({ days: 1096, max: 200000 });
// The retention rule the ledger is kept by, and the most POs the one before it kept.
const RULE = 2;
const OLD_MAX = 12000;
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
// mergeOrderLists, as its owner says it since 1.66: lib/owner.js tagOwners). Cost center and project are the PO's first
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
const cutOf = (stored) => (Array.isArray(stored?.cut) ? stored.cut : []);
const readOf = (stored) => (isMap(stored?.read) ? stored.read : {});
const shaped = (pos, full, cut, read) => ({
  v: 1, rule: RULE, pos, ...(Object.keys(full).length ? { full } : {}), ...(cut.length ? { cut } : {}), ...(Object.keys(read).length ? { read } : {}),
});
// Which of its company's lists a PO kept is in: to receive, in entry or approval, received in full or closed.
const kindOf = (e) => (e.listedAs ? 'closed' : e.status === '2' ? 'reception' : 'entry');

// The ledger under the rule above (1.92): one kept by an earlier version and holding as many POs as it allowed may have
// lost some, so the full list of each of its companies counts as not read (`full` removed, the companies in `cut` until
// theirs is read in full again). Reading it once too many is all a ledger that lost nothing costs. The others, as they are.
function upgraded(stored) {
  if (!isMap(stored?.pos) || stored.rule === RULE) return stored;
  if (Object.keys(stored.pos).length < OLD_MAX) return { ...stored, rule: RULE };
  const { full, ...rest } = stored;
  const cut = [...new Set([...Object.keys(fullOf(stored)), ...Object.values(stored.pos).map((e) => e?.company)])].filter(Boolean);
  return { ...rest, rule: RULE, cut };
}

// Whether POs of `company` (one, or several companies' scope key) may be missing since an earlier version cut the ledger.
export function fullListCut(stored, company) {
  const cut = cutOf(upgraded(stored));
  return cut.length > 0 && scopeCompanies(company).some((c) => cut.includes(c));
}
// The first receipt PO Boost saw of a PO (1.66, its lead times): the earliest of its lists' last receipt days; none once
// nothing is received (its receipts canceled). Missing (kept before 1.66): not known.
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
// `at`: when the lists were read; `readAt(order)` and `listedAt(company)`: when a row, and a company's lists, were read,
// where that differs (0: that company's lists not read, nothing said gone); `listedAt(company, kind)`, by list (kindOf).
// What was read before what the ledger holds is not written (1.100), and a PO's `lastSeen` is when it was read. A PO listed
// unchanged is not written again: when each company's list was last read is kept once (`read`: { company: { kind: ms } }),
// and stands for the POs it showed; not for one it did not show or that was read before it (`missed`).
// Returns null when nothing changes (nothing to write).
export function recordOrders(kept, orders, { company = '', complete = false, now = Date.now(), lists = 'open', at = now, readAt = null, listedAt = null } = {}) {
  const stored = upgraded(kept);
  const prev = ledgerOf(stored);
  const pos = { ...prev };
  let full = fullOf(stored);
  let cut = cutOf(stored);
  const closedLists = lists === 'closed';
  const was = readOf(stored);
  const read = { ...was };
  const timeOf = (times, e, kind = kindOf(e)) => Number(times[e.company]?.[kind]) || 0;
  let changed = false;
  for (const c of scopeCompanies(company)) {
    for (const kind of closedLists ? ['closed'] : ['entry', 'reception']) {
      const time = Number(listedAt ? listedAt(c, kind) : at) || 0;
      if (time <= timeOf(was, { company: c }, kind)) continue;
      read[c] = { ...read[c], [kind]: time };
      changed = true;
    }
  }
  // When what the ledger holds of a PO was last seen, before these lists.
  const heldAt = (e) => Math.max(Number(e.lastSeen) || 0, e.missed ? 0 : timeOf(was, e));
  const listed = new Set();
  for (const o of Array.isArray(orders) ? orders : []) {
    const values = ledgerValues(o);
    if (!values.company || !values.number) continue;
    const key = ledgerKey(values.company, values.number);
    listed.add(key);
    const old = isMap(prev[key]) ? prev[key] : null;
    const seen = Number(readAt?.(o)) || at;
    if (old && (old.goneAt ? Math.max(Number(old.lastSeen) || 0, Number(old.goneAt)) : heldAt(old)) > seen) continue;
    const firstReceipt = firstReceiptOf(old, values);
    if (old && !old.goneAt && sameValues(old, values) && (old.firstReceipt ?? '') === firstReceipt && seen - (Number(old.lastSeen) || 0) < REFRESH_MS
      && Math.max(Number(old.lastSeen) || 0, old.missed ? 0 : timeOf(read, old)) >= seen) continue;
    pos[key] = { ...values, firstReceipt, firstSeen: Number(old?.firstSeen) || seen, lastSeen: seen, goneAt: null, ...(timeOf(read, values) > seen ? { missed: true } : {}) };
    changed = true;
  }
  const leftAt = (e) => {
    if (!complete || !company || !!e.listedAs !== closedLists) return 0;
    if (!listedAt) return at;
    return closedLists ? Number(listedAt(e.company, 'closed')) || 0 : Math.min(Number(listedAt(e.company, 'entry')) || 0, Number(listedAt(e.company, 'reception')) || 0);
  };
  for (const [key, e] of Object.entries(prev)) {
    if (!isMap(e) || e.goneAt || listed.has(key) || !inScope(company, e.company)) continue;
    // A PO seen after its company's list was read cannot be told gone by it.
    const left = leftAt(e);
    if (left && heldAt(e) <= left) {
      pos[key] = { ...e, goneAt: left };
      changed = true;
    } else if (!e.missed && timeOf(read, e) > timeOf(was, e) && timeOf(read, e) > (Number(e.lastSeen) || 0)) {
      pos[key] = { ...e, lastSeen: heldAt(e), missed: true };
      changed = true;
    }
  }
  if (complete && company && closedLists) {
    // Read again at each Refresh, and as PO Boost connects or a page opens once 6 hours old (1.66): written again at most
    // every REFRESH_MS, or once a PO still in no list left since (1.100: it asks for this read until its time says it was
    // done). A company whose list was read since keeps what that read said (1.100).
    const each = scopeCompanies(company).filter((c) => at >= Math.max(timeOf(was, { company: c }, 'closed'), Number(full[c]) || 0));
    const leftSince = (c) => Object.values(pos).some((e) => isMap(e) && e.company === c && !e.listedAs && Number(e.goneAt) > 0 && Number(e.goneAt) >= (Number(full[c]) || 0));
    if (each.some((c) => !(at - (Number(full[c]) || 0) < REFRESH_MS) || (at > (Number(full[c]) || 0) && leftSince(c)))) {
      full = { ...full, ...Object.fromEntries(each.map((c) => [c, at])) };
      cut = cut.filter((c) => !each.includes(c));
      changed = true;
    }
  }
  return changed ? shaped(pos, full, cut, read) : null;
}

// When `company`'s lists of POs received in full and closed POs were last read in full (1.65; '' = the latest of any
// company; several companies' scope key, 1.71: the oldest of theirs, null when one never was), or null.
export function fullListAt(stored, company = '') {
  const ledger = upgraded(stored);
  if (!company && cutOf(ledger).length) return null;
  const full = fullOf(ledger);
  const valid = (n) => Number.isFinite(n) && n > 0;
  if (!company) {
    const times = Object.values(full).map(Number).filter(valid);
    return times.length ? Math.max(...times) : null;
  }
  const times = scopeCompanies(company).map((c) => Number(full[c]));
  return times.length && times.every(valid) ? Math.min(...times) : null;
}

// The same for every company at once: those of `scope` and those of the POs kept (what budget lines count, 1.93). The
// oldest of theirs, null when one never was.
export function fullListOfAll(stored, scope = '') {
  const { pos } = upgraded(stored) || {};
  return fullListAt(stored, scopeKey([...scopeCompanies(scope), ...Object.values(isMap(pos) ? pos : {}).map((e) => e?.company)]));
}

// The retention above (at start). Returns `stored` itself when nothing goes and nothing is to be said of it.
export function compactLedger(stored, now = Date.now()) {
  if (!isMap(stored?.pos)) return stored;
  const ledger = upgraded(stored);
  const all = Object.entries(ledger.pos);
  const seen = ([, e]) => Number(e.lastSeen) || 0;
  let kept = all.filter((x) => isMap(x[1]) && now - seen(x) <= LEDGER_RETENTION.days * DAY);
  if (kept.length > LEDGER_RETENTION.max) {
    const listed = kept.filter(([, e]) => !e.goneAt);
    const gone = kept.filter(([, e]) => e.goneAt).sort((a, b) => seen(b) - seen(a));
    kept = [...listed, ...gone.slice(0, Math.max(0, LEDGER_RETENTION.max - listed.length))];
  }
  if (kept.length !== all.length) return { ...ledger, pos: Object.fromEntries(kept) };
  return ledger.cut && ledger !== stored ? ledger : stored;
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
