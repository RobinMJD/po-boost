// Closing a PO ("Solder", 1.72), without UI: when PO Boost offers it, what blocks it, the fiscal year's last months, and
// the record of each close sent (store.KEYS.closeJournal). Closing is Talentia's, irreversible: the PO can no longer be
// received or invoiced, and what was not received is released. An invoice not booked yet could then not be paid against
// the PO: while more is received than invoiced, PO Boost holds it back, and closes it only when the user closes it anyway
// after a stronger confirmation naming what is not invoiced (1.77: Talentia itself allows it).
import * as store from './store.js';
import { fiscalYear } from './insights.js';

// Amounts are the same within a cent.
export const CLOSE_TOLERANCE = 0.01;
// The fiscal year's last months, where an invoice arriving after closing falls on next year's budget.
export const CLOSE_YEAR_END_MONTHS = 2;
const num = (v) => Number(v) || 0;
const round = (v) => Math.round(num(v) * 100) / 100;
const yes = (v) => v === true || v === 'true';

// Whether PO Boost may offer to close `order` (a row of Talentia's lists): approved (status 2) or marked received (3),
// not closed, with its id and number; Talentia's menu says the rest when asked. { ok, reason: 'status' | 'closed' | 'id' }.
export function closeEligible(order) {
  if (!order?.id || !order?.number) return { ok: false, reason: 'id' };
  if (order.source === 'closed' || yes(order.raw?.isSolde) || order.closed === true) return { ok: false, reason: 'closed' };
  if (!['2', '3'].includes(String(order.status ?? ''))) return { ok: false, reason: 'status' };
  return { ok: true, reason: null };
}

// What its amounts say of closing it: 'blocked' (more received than invoiced: an invoice is missing), 'invoicedMore' (more
// invoiced than received: unusual, a receipt may be missing), 'unused' (nothing received nor invoiced), 'ok' (received =
// invoiced). `notInvoiced`, `overInvoiced`: the differences; `released`: what closing releases (ordered − received).
export function closeVerdict({ amount, received, invoiced }) {
  const r = round(received);
  const i = round(invoiced);
  const notInvoiced = round(Math.max(0, r - i));
  const overInvoiced = round(Math.max(0, i - r));
  const kind = notInvoiced > CLOSE_TOLERANCE ? 'blocked' : overInvoiced > CLOSE_TOLERANCE ? 'invoicedMore'
    : r <= CLOSE_TOLERANCE / 2 && i <= CLOSE_TOLERANCE / 2 ? 'unused' : 'ok';
  return { kind, received: r, invoiced: i, amount: round(amount), notInvoiced, overInvoiced, released: round(Math.max(0, num(amount) - r)) };
}

// Whether `today` (yyyy-mm-dd) is in the fiscal year's last CLOSE_YEAR_END_MONTHS months (the year starting in month
// `fyStart`): { ending, yearEnd (its last day) }.
export function fiscalYearEnding(today, fyStart = 1, months = CLOSE_YEAR_END_MONTHS) {
  const fy = fiscalYear(today, fyStart);
  const [y, m] = fy.to.split('-').map(Number);
  const index = (yy, mm) => yy * 12 + (mm - 1);
  const [ty, tm] = String(today).split('-').map(Number);
  const left = index(y, m) - index(ty, tm);
  return { ending: left >= 0 && left < months, yearEnd: fy.to };
}

// The figures the confirmation shows: from the PO's row read now and its history (lib/order-history.js historyOf, or null).
export function closeFacts(row, history = null) {
  const invoices = history?.invoices || [];
  const days = (list) => list.map((x) => x.day).filter(Boolean).sort();
  return {
    ordered: round(row?.amount), received: round(row?.received), invoiced: round(row?.invoiced),
    invoices: history ? invoices.length : Number.isFinite(Number(row?.raw?.nombreFacture)) && row.raw.nombreFacture !== '' ? Number(row.raw.nombreFacture) : null,
    lastInvoice: days(invoices).at(-1) || null,
    lastReceipt: days(history?.receipts || []).at(-1) || String(row?.raw?.dateReception || '').slice(0, 10) || null,
  };
}

// The button closes only once the box is ticked and the PO's number typed (spaces aside).
export const closeReady = ({ ticked, typed, po }) => ticked === true && String(typed ?? '').replace(/\s+/g, '') === String(po ?? '') && String(po ?? '') !== '';

const KEEP = 100;
const YEAR = 365 * 24 * 3600 * 1000;
const UNCONFIRMED_FOR = 30 * 24 * 3600 * 1000;
const list = (v) => (Array.isArray(v) ? v.filter((e) => e && typeof e === 'object' && e.id) : []);
const kept = (entries, now = Date.now()) => entries.filter((e) => now - (Number(e.at) || 0) < YEAR).slice(0, KEEP);

// Each close sent: written before Talentia is asked, completed once its list tells ({ id, company, poId, po, at, outcome:
// 'sending' | 'closed' | 'notClosed' | 'unknown', facts, closedOn, checkedAt; 1.77: forced, notInvoiced when closed with an
// invoice missing }).
export const closeJournal = Object.freeze({
  start: (entry) => store.update(store.KEYS.closeJournal, (all) => kept([entry, ...list(all).filter((e) => e.id !== entry.id)]), []),
  finish: (entry) => store.update(store.KEYS.closeJournal, (all) => kept(list(all).map((e) => (e.id === entry.id ? entry : e))), []),
});

// A close of this PO sent from PO Boost whose outcome Talentia did not confirm (being sent, or not known), within 30 days.
export async function unconfirmedClose(company, poId, now = Date.now()) {
  const all = list(await store.get(store.KEYS.closeJournal, []));
  return all.find((e) => e.company === company && e.poId === String(poId) && (e.outcome === 'sending' || e.outcome === 'unknown')
    && now - (Number(e.at) || 0) < UNCONFIRMED_FOR) || null;
}

// The close of this PO sent from PO Boost with an invoice missing (1.77: `forced`, `notInvoiced`) that Talentia confirmed,
// or null: its page says it.
export async function closedWithMissing(company, poId) {
  const all = list(await store.get(store.KEYS.closeJournal, []));
  return all.find((e) => e.company === company && e.poId === String(poId) && e.forced === true && e.outcome === 'closed') || null;
}
