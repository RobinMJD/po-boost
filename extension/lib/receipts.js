// Receipts entered with PO Boost (store.KEYS.receipts): each written before Talentia is asked to book it (no record, no
// write) and completed once Talentia's list tells. A receipt Talentia did not confirm is said before another receipt of
// the same PO: entering it twice would receive it twice. Each line's quantity (1.30: offered again next time, "Same as last
// time"), never more of the lines; the 100 latest, for a year at most.
import * as store from './store.js';

const KEEP = 100;
const YEAR = 365 * 24 * 3600 * 1000;
const UNCONFIRMED_FOR = 30 * 24 * 3600 * 1000;
const list = (v) => (Array.isArray(v) ? v.filter((e) => e && typeof e === 'object' && e.id) : []);
const kept = (entries, now = Date.now()) => entries.filter((e) => now - (Number(e.at) || 0) < YEAR).slice(0, KEEP);

export const receiptJournal = Object.freeze({
  start: (entry) => store.update(store.KEYS.receipts, (all) => kept([entry, ...list(all).filter((e) => e.id !== entry.id)]), []),
  finish: (entry) => store.update(store.KEYS.receipts, (all) => kept(list(all).map((e) => (e.id === entry.id ? entry : e))), []),
  // Asked before a receipt is entered (lib/talentia/receipt.js pendingReceipt): one not confirmed yet stops it.
  pending: (company, poId) => unconfirmedReceipt(company, poId),
});

// The latest receipt of this PO that Talentia did not confirm (being sent, or its outcome unknown), within 30 days.
export async function unconfirmedReceipt(company, poId, now = Date.now()) {
  const all = list(await store.get(store.KEYS.receipts, []));
  return all.find((e) => e.kind !== 'cancel' && e.company === company && e.poId === String(poId) && (e.outcome === 'sending' || e.outcome === 'unknown')
    && now - (Number(e.at) || 0) < UNCONFIRMED_FOR) || null;
}

// The quantities of the latest receipt of this PO Talentia confirmed ({ [line index]: quantity }, its amount, its day), or
// null; on a line received by amount, its amount (`a`, 1.41).
export async function lastQuantities(company, poId) {
  const all = list(await store.get(store.KEYS.receipts, []));
  const e = all.find((x) => x.kind !== 'cancel' && x.company === company && x.poId === String(poId) && (x.outcome === 'booked' || x.outcome === 'left') && Array.isArray(x.lines));
  if (!e) return null;
  const quantities = {};
  for (const l of e.lines) {
    const v = Number(l?.q) > 0 ? Number(l.q) : Number(l?.a) > 0 ? Number(l.a) : 0;
    if (Number.isInteger(l?.n) && v > 0) quantities[l.n] = v;
  }
  return Object.keys(quantities).length ? { quantities, amount: Number(e.amount) || 0, date: String(e.date || '') } : null;
}

// Everything kept of this PO's receipts (1.49): those entered with PO Boost and their cancellations (kind 'cancel'),
// newest first.
export async function receiptsOf(company, poId) {
  return list(await store.get(store.KEYS.receipts, [])).filter((e) => e.company === company && e.poId === String(poId));
}

// A cancellation of this PO sent from PO Boost (kind 'cancel') whose outcome Talentia did not confirm, within 30 days.
export async function unconfirmedCancel(company, poId, now = Date.now()) {
  const all = list(await store.get(store.KEYS.receipts, []));
  return all.find((e) => e.kind === 'cancel' && e.company === company && e.poId === String(poId) && (e.outcome === 'sending' || e.outcome === 'unknown')
    && now - (Number(e.at) || 0) < UNCONFIRMED_FOR) || null;
}
