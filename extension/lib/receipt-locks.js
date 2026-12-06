// POs Talentia said were locked (1.48): its receipt page answered "Attention, engagement verrouillé".
// Either someone is entering a receipt of the PO right now, or a receipt page of it was left open (refreshed, or
// closed without Abandonner), whoever opened it. Talentia releases it by itself within a day (observed 2026-11-28; the
// maintainer: within 24 hours). Kept in this browser (chrome.storage, key receiptLocks) so that lists, PO pages and receipts say so:
// { "company|PO number": { since, seen } }, each for LOCK_MS from when it was first seen, and forgotten as soon as a
// receipt page of the PO opens. `seen`: when Talentia last said so, on a receipt or a check (1.56: PO Boost asks again by
// itself, at most once every LOCK_RECHECK_MS, as the PO's page opens and as Talentia's list is read). Pure functions.
import { poKey } from './po-key.js';

export const LOCK_MS = 24 * 3600 * 1000;
export const LOCK_RECHECK_MS = 2 * 60 * 1000;
const MAX_LOCKS = 200;
// Any company code, as earlier versions kept them (lib/po-key.js isPoKey takes fewer): a lock Talentia reported is never
// lost to a stricter reading.
const LOCK_KEY = /^[^|]*\|\d{1,12}$/;

export const lockKey = poKey;
const time = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);

// The locks as kept, without those over a day old or not understood.
export function locksOf(value, now = Date.now()) {
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [key, v] of Object.entries(value).slice(0, MAX_LOCKS)) {
    const since = time(v?.since);
    if (!LOCK_KEY.test(key) || !since || since > now + 60000 || now - since >= LOCK_MS) continue;
    out[key] = { since, seen: Math.max(since, time(v?.seen) || since) };
  }
  return out;
}

// The locks with PO `po` of `company` seen locked at `now` (still locked: first seen kept), or seen open (`locked` false).
export function withLock(value, company, po, locked, now = Date.now()) {
  const locks = locksOf(value, now);
  const key = lockKey(company, po);
  if (!locked) {
    delete locks[key];
    return locks;
  }
  locks[key] = { since: locks[key]?.since ?? now, seen: now };
  return locks;
}

// The lock of `order` (`company`: the PO's company when its row does not say it), or null: { since, seen, until }.
export function lockOf(locks, order, company = '', now = Date.now()) {
  if (!order?.number) return null;
  const v = locks?.[lockKey(order.company || company, order.number)];
  if (!v || now - v.since >= LOCK_MS) return null;
  return { ...v, until: v.since + LOCK_MS };
}

// Whether `lock` ({ since, seen }) is to be checked again by itself: Talentia has not said so for LOCK_RECHECK_MS.
export const dueForCheck = (lock, now = Date.now()) => !!lock && now - lock.seen >= LOCK_RECHECK_MS;

// The POs said locked among `orders` (Talentia's list of POs to receive) that are due for a check, the longest unchecked
// first: [{ order, lock }]. `company`: the PO's company when its row does not say it.
export function dueAmong(locks, orders, company = '', now = Date.now()) {
  const out = [];
  for (const order of Array.isArray(orders) ? orders : []) {
    if (order?.source !== 'reception') continue;
    const lock = lockOf(locks, order, company, now);
    if (dueForCheck(lock, now)) out.push({ order, lock });
  }
  return out.sort((a, b) => a.lock.seen - b.lock.seen);
}
