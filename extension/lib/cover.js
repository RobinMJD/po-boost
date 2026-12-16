// Covering for colleagues (1.34): while a colleague is away, their POs count as the user's own in PO Boost (Purchase
// orders' Mine, Home's counts, the receipts to do, quick search), and the user can receive them (Talentia records who
// entered each receipt). Kept in the settings of this browser, and in backups with the interface. Pure functions.
// POs managed by the user (1.43, lib/marks.js isManaged) count the same way, one PO at a time. A PO's owner (1.66,
// lib/owner.js: `order.owner`, told by tagOwners) is whose it is: covering for its owner covers it, not for its requester.
import { isManaged, markedManaged } from './marks.js';
import { sameUser } from './owner.js';
import { poKey } from './po-key.js';

export const MAX_COVERING = 10;
const CODE = /^[a-z0-9][a-z0-9._@-]{0,63}$/;

// A user's code as compared: trimmed, lower case ("ASMITH" and "asmith" are the same user).
export const userKey = (v) => String(v ?? '').trim().toLowerCase();

// The colleagues covered for, as kept in the settings: their codes, each once, at most MAX_COVERING.
export function coveringOf(settings) {
  const list = Array.isArray(settings?.covering) ? settings.covering : [];
  return [...new Set(list.map(userKey).filter((c) => CODE.test(c)))].slice(0, MAX_COVERING);
}

// Whose a PO is, as codes as Talentia writes them: its owner when one is set (1.66), else its requester and who entered it.
export const whoseOf = (order) => (order?.owner?.login ? [order.owner.login] : [order?.requester, order?.createdBy]);

// The colleague a PO is covered for (its owner; else its requester, else who entered it), or null: none of the user's own.
// A code Talentia's lists cut to 10 characters and the whole one are the same user (1.67, lib/owner.js sameUser).
export function coveredFor(order, covering) {
  if (!order || order.mine || !covering?.length) return null;
  for (const v of whoseOf(order)) {
    const found = covering.find((c) => sameUser(v, c));
    if (found) return found;
  }
  return null;
}

// Whether a PO PO Boost keeps a record of (lib/ledger.js: company, number, requester, createdBy, mine) is a covered
// colleague's (1.67: the Finance pages' "+ Covered"): not the user's, and its owner (`owners`: ctx.owners, lib/owner.js)
// when one is set, else its requester or who entered it, among `covering`.
export function coveredEntry(entry, covering, owners = {}) {
  if (!entry || entry.mine === true || !covering?.length) return false;
  const rec = entry.number ? owners?.[poKey(entry.company, entry.number)] : null;
  const who = rec?.login ? [rec.login] : [entry.requester, entry.createdBy];
  return who.some((v) => covering.some((c) => sameUser(v, c)));
}

// The user's own POs, those of the colleagues covered for, and those the user manages (`marks`: lib/marks.js marksOf).
export const ownOrCovered = (order, covering, marks = null) => !!order?.mine || !!coveredFor(order, covering) || (!!marks && isManaged(marks, order));

// Whose a PO is, for what is offered to receive (1.86, lib/receipt-review.js): { kind: 'own' } (the user's, one whose
// owner is not known, or one the user manages), { kind: 'covering', code } (a covered colleague's) or { kind: 'other' }
// (anyone else's), with `login` (whose it is, as Talentia writes it) and `name` (its owner's, when known). Null: no PO.
export function whoseKind(order, covering = [], marks = null) {
  if (!order) return null;
  const login = String(order.owner?.login || order.requester || order.createdBy || '');
  const name = String(order.owner?.name || '');
  if (order.mine !== false || (marks && isManaged(marks, order))) return { kind: 'own', login, name };
  const code = coveredFor(order, covering);
  return code ? { kind: 'covering', code, login, name } : { kind: 'other', login, name };
}

// The colleagues Talentia's lists show POs of (requesters, who entered them and owners, the user apart), most POs first:
// [{ code, label, count, name? }] (`label`: the code as Talentia writes it; `name`: an owner's name when known, 1.66).
export function colleaguesOf(orders, { me = '' } = {}) {
  const self = userKey(me);
  const found = new Map();
  for (const o of orders || []) {
    if (o?.mine) continue;
    const codes = new Set();
    for (const v of [o?.requester, o?.createdBy, o?.owner?.login]) {
      const code = userKey(v);
      if (code && code !== self && CODE.test(code) && !codes.has(code)) {
        codes.add(code);
        const was = found.get(code) || { code, label: String(v).trim(), count: 0 };
        if (!was.name && o.owner?.name && userKey(o.owner.login) === code) was.name = o.owner.name;
        was.count += 1;
        found.set(code, was);
      }
    }
  }
  return [...found.values()].sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
}

// The settings' `covering` with `code` covered for (`on`) or not.
export function withCovering(settings, code, on) {
  const key = userKey(code);
  const now = coveringOf(settings).filter((c) => c !== key);
  return on && CODE.test(key) ? [...now, key].slice(0, MAX_COVERING) : now;
}

// The colleagues covered for, as Purchase orders' "Show only" offers them (1.47): [{ code, label (as Talentia writes
// it), count (their POs in `orders`) }], in the order chosen.
export function coveredPeople(orders, covering) {
  const people = (covering || []).map((code) => ({ code, label: code, count: 0 }));
  const byCode = new Map(people.map((p) => [p.code, p]));
  for (const o of orders || []) {
    const p = byCode.get(coveredFor(o, covering));
    if (!p) continue;
    if (!p.count) p.label = String(whoseOf(o).find((v) => userKey(v) === p.code)).trim();
    p.count += 1;
  }
  return people;
}

// Whether a PO is kept by the "Show only" filters on whose it is (1.47): managed by the user (`managed`; `marks`:
// lib/marks.js marksOf), or covered for one of the colleagues ticked (`covered`, among `covering`); either one when both
// are chosen. Every PO when neither is.
export function matchesWhose(order, { managed = false, covered = [] } = {}, { covering = [], marks = null } = {}) {
  const codes = (covered || []).filter((c) => (covering || []).includes(c));
  if (!managed && !codes.length) return true;
  if (managed && marks && markedManaged(marks, order)) return true;
  return codes.includes(coveredFor(order, covering));
}
