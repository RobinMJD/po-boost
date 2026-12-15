// A PO's receipts as far as PO Boost can tell (1.49), for its page. Talentia's "Révision" page lists each receipt it keeps
// (1.51, lib/order-history.js: its number, day and amount, and the invoices matched to it): those are the rows, with who
// entered them when PO Boost knows it (its journal for its own, Talentia's list for the latest, the months it saw).
// Without that page (a PO no longer in the receipts list, or not read), Talentia's lists give only a PO's latest receipt
// and the total received, so the list is made of: the receipts entered with PO Boost (journal,
// lib/receipts.js: day, amount, quantities), and, for each month PO Boost saw, that month's latest receipt as Talentia's
// list showed it (lib/receipt-months.js: day, who, the total received then). Earlier receipts are in the total only.
//
// Each receipt says whether finance has likely booked its month (`validated`, by date only: Talentia shows no date or flag
// for it; the validation day is a setting, the 1st of the next month: finance's accruals), and whether PO Boost can cancel
// it. Talentia's "Réception Annulation" cancels a PO's latest receipt at once, one per call; the list then shows the receipt
// before it (observed 2026-11-30). Finance closes a month by an action of its own, not on a set
// day (the maintainer, 2026-12-01: a November receipt fixed at 9:00 on the 1st), and no screen a user can read says it (all
// refused to the maintainer, 2026-12-01): so the latest receipt stays offered unless Talentia is known to refuse it (1.61.1):
// invoiced (invoicedBeyond), or refused before in its own words (kept, `refused`; cancellableOf). Cancellations are journaled with the receipts (kind 'cancel'): a cancelled receipt stays in
// the list, said cancelled. Pure functions.
import { autoReceived } from './auto-receipt.js';
import { validationDate, ymOf } from './receipt-months.js';
import { isoDay } from './days.js';
import { receivingClosed } from './stages.js';

// The PO's journal entries (receipts entered with PO Boost), newest first: those Talentia booked, or whose outcome is
// not known.
const fromJournal = (entries) => (Array.isArray(entries) ? entries : [])
  .filter((e) => e && e.kind !== 'cancel' && isoDay(e.date) && ['booked', 'left', 'unknown', 'sending'].includes(e.outcome))
  .sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
// The PO's cancellations (journal entries of kind 'cancel'), newest first.
const cancelsOf = (entries) => (Array.isArray(entries) ? entries : []).filter((e) => e?.kind === 'cancel' && isoDay(e.target?.day))
  .sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));

// The rows, newest first: { key, day, amount (null: not known), total (the total received then, when known), by, mine
// (entered with PO Boost), entry (its journal entry), lines, state ('booked' | 'unconfirmed' | 'cancelled' |
// 'cancelling'), validated, validatedOn, latest (Talentia's latest receipt), n and invoices (from Talentia's history) }.
// `order`: Talentia's row of the PO (or what PO Boost kept of it); `entries`: its journal entries; `months`: its
// receipt months (lib/receipt-months.js monthsOfOrder); `me`: the user's login; `history`: Talentia's history of it
// (lib/order-history.js historyOf), when read.
export function receiptRows({ order, entries = [], months = null, today, validationDay, me = '', history = null }) {
  if (history) return finish(historyRows({ order, entries, months, me, history }), today, validationDay, entries);
  const latestDay = isoDay(order?.raw?.dateReception);
  const anyReceived = (Number(order?.received) || 0) > 0;
  const cancels = cancelsOf(entries);
  // A cancellation of a receipt entered with PO Boost: by its entry; of another one: by its day, who and the total then.
  const cancelOf = (entryId) => cancels.find((c) => c.target.entryId === entryId) || null;
  const stateOf = (c) => (!c ? null : c.outcome === 'cancelled' ? 'cancelled' : c.outcome === 'sending' || c.outcome === 'unknown' ? 'cancelling' : null);
  const rows = [];
  for (const e of fromJournal(entries)) {
    const cancelled = stateOf(cancelOf(e.id));
    const state = cancelled || (e.outcome === 'booked' || e.outcome === 'left' ? 'booked' : 'unconfirmed');
    rows.push({
      key: `j:${e.id}`, day: isoDay(e.date), amount: Number(e.amount) || 0, total: Number.isFinite(e.after) ? e.after : null, by: me, mine: true,
      entry: e, lines: Array.isArray(e.lines) ? e.lines : [], state, cancel: cancelOf(e.id),
    });
  }
  for (const c of cancels) {
    if (c.target.entryId || !stateOf(c)) continue;
    rows.push({
      key: `c:${c.id}`, day: c.target.day, amount: Number.isFinite(c.amount) ? c.amount : null, total: Number.isFinite(c.before) ? c.before : null, by: c.target.by || '',
      mine: false, entry: null, lines: [], state: stateOf(c), cancel: c,
    });
  }
  const journalDays = new Set(rows.map((r) => r.day));
  for (const g of Object.values(months?.got || {})) {
    if (journalDays.has(g.day)) continue;
    rows.push({ key: `m:${g.day}`, day: g.day, amount: null, total: Number.isFinite(g.total) ? g.total : null, by: g.by || '', mine: false, entry: null, lines: [], state: 'booked' });
  }
  // Talentia's latest receipt, when no month PO Boost kept says it (older than the months kept, or not seen yet).
  if (anyReceived && latestDay && !rows.some((r) => r.day === latestDay && r.state !== 'cancelled')) {
    rows.push({ key: `t:${latestDay}`, day: latestDay, amount: null, total: Number(order.received) || 0, by: String(order.raw?.receptionBy || ''), mine: false, entry: null, lines: [], state: 'booked' });
  }
  rows.sort((a, b) => (a.day === b.day ? (Number(b.entry?.at) || 0) - (Number(a.entry?.at) || 0) : a.day < b.day ? 1 : -1));
  const latest = anyReceived && latestDay ? rows.find((r) => r.day === latestDay && r.state === 'booked') : null;
  for (const r of rows) r.latest = r === latest;
  return finish(rows, today, validationDay, entries);
}

// Talentia refuses to cancel a PO's latest receipt when more of the PO is invoiced than would stay received: "Annulation
// impossible, dernière réception facturée", even with no invoice matched to that receipt (observed 2026-12-01: 22 500
// invoiced, 33 375 received, the latest 11 250 matched to none; every refusal captured fits). `received` and `invoiced`:
// Talentia's list (the PO's totals); `amount`: the latest receipt's. Returns { invoiced, amount, left } when it refuses,
// null otherwise or when not known (an amount not known: offered, Talentia says if it refuses).
export function invoicedBeyond({ received, invoiced, amount }) {
  if (received == null || invoiced == null || amount == null) return null;
  const [r, i, a] = [Number(received), Number(invoiced), Number(amount)];
  if (![r, i, a].every(Number.isFinite) || a <= 0) return null;
  const left = Math.round((r - a) * 100) / 100;
  return i > left + 0.005 ? { invoiced: i, amount: a, left } : null;
}

// Talentia's own words when it refused to cancel the latest receipt (a cancellation that changed nothing, with its
// message), unless they only said the PO was locked for a while ("engagement verrouillé": a receipt page open).
const LOCK_WORDS = /engagement\s+verrouill/i;
const refusalsOf = (entries) => cancelsOf(entries).filter((c) => c.outcome === 'notCancelled' && typeof c.message === 'string' && c.message && !LOCK_WORDS.test(c.message));
const refusedFor = (r, refusals) => refusals.find((c) => (c.target.entryId ? c.target.entryId === r.entry?.id
  : c.target.day === r.day && (!c.target.by || !r.by || c.target.by === r.by)
    && (!Number.isFinite(c.target.amount) || !Number.isFinite(r.amount) || Math.abs(c.target.amount - r.amount) < 0.005))) || null;

const finish = (rows, today, validationDay, entries = []) => {
  const refusals = refusalsOf(entries);
  for (const r of rows) {
    r.validatedOn = validationDate(ymOf(r.day), validationDay);
    r.validated = String(today) > r.validatedOn;
    const refused = r.latest ? refusedFor(r, refusals) : null;
    r.refused = refused ? { message: refused.message, at: Number(refused.checkedAt) || Number(refused.at) || 0 } : null;
  }
  return rows;
};

// The rows from Talentia's history: each receipt it keeps (the latest: the one of the highest number), with its journal
// entry when PO Boost entered it (same day and amount); then what Talentia no longer lists: the receipts PO Boost
// cancelled (struck through), and those it entered whose outcome is not known yet.
function historyRows({ order, entries, months, me, history }) {
  const latestDay = isoDay(order?.raw?.dateReception);
  const cancels = cancelsOf(entries);
  const cancelOf = (entryId) => cancels.find((c) => c.target.entryId === entryId) || null;
  const stateOf = (c) => (!c ? null : c.outcome === 'cancelled' ? 'cancelled' : c.outcome === 'sending' || c.outcome === 'unknown' ? 'cancelling' : null);
  const journal = fromJournal(entries);
  const used = new Set();
  const top = Math.max(0, ...history.receipts.map((r) => r.n));
  const rows = [];
  for (const r of history.receipts) {
    // Its entry: one PO Boost booked that day for that amount, not cancelled, and not taken by another receipt.
    const e = journal.find((x) => !used.has(x.id) && isoDay(x.date) === r.day && Math.abs((Number(x.amount) || 0) - r.amount) < 0.005
      && (x.outcome === 'booked' || x.outcome === 'left') && stateOf(cancelOf(x.id)) !== 'cancelled');
    if (e) used.add(e.id);
    const latest = r.n === top;
    const seen = Object.values(months?.got || {}).find((g) => g.day === r.day);
    const by = e ? me : latest && latestDay === r.day ? String(order.raw?.receptionBy || '') : seen?.by || '';
    // A cancellation sent whose outcome is not known: of its entry, or of the latest receipt someone else entered.
    const pending = (e ? [cancelOf(e.id)] : latest ? cancels.filter((c) => !c.target.entryId && c.target.day === r.day) : []).find((c) => stateOf(c) === 'cancelling') || null;
    rows.push({
      key: `r:${r.n}`, n: r.n, day: r.day, amount: r.amount, total: null, by, mine: !!e, entry: e || null, lines: e && Array.isArray(e.lines) ? e.lines : [],
      state: pending ? 'cancelling' : 'booked', cancel: pending || (e ? cancelOf(e.id) : null), latest, invoices: r.invoices, invoiced: r.invoiced,
    });
  }
  for (const e of journal) {
    if (used.has(e.id)) continue;
    const cancelled = stateOf(cancelOf(e.id));
    const unconfirmed = e.outcome === 'unknown' || e.outcome === 'sending';
    if (!cancelled && !unconfirmed) continue;
    rows.push({
      key: `j:${e.id}`, day: isoDay(e.date), amount: Number(e.amount) || 0, total: Number.isFinite(e.after) ? e.after : null, by: me, mine: true,
      entry: e, lines: Array.isArray(e.lines) ? e.lines : [], state: cancelled || 'unconfirmed', cancel: cancelOf(e.id), latest: false, invoices: [],
    });
  }
  for (const c of cancels) {
    if (c.target.entryId || stateOf(c) !== 'cancelled') continue;
    rows.push({
      key: `c:${c.id}`, day: c.target.day, amount: Number.isFinite(c.amount) ? c.amount : null, total: Number.isFinite(c.before) ? c.before : null, by: c.target.by || '',
      mine: false, entry: null, lines: [], state: 'cancelled', cancel: c, latest: false, invoices: [],
    });
  }
  const rank = (r) => (r.n ? r.n * 2 : 0);
  return rows.sort((a, b) => (a.day === b.day ? (rank(b) - rank(a)) || (Number(b.entry?.at) || Number(b.cancel?.at) || 0) - (Number(a.entry?.at) || Number(a.cancel?.at) || 0) : a.day < b.day ? 1 : -1));
}

// Whether PO Boost can cancel `row` in Talentia, as observed: Talentia's latest receipt (Réception Annulation cancels
// only that one) of a PO still in its list of POs to receive, or in its list of POs received in full (1.52), in a month
// the PO not locked, not invoiced (Talentia refuses it then, observed 2026-11-30: matched to an invoice in its history,
// lib/order-history.js, or more of the PO invoiced than would stay received: invoicedBeyond, `invoiced`, `amount`,
// `left`), and not refused by Talentia already (its words kept, 1.61.1). Its month past finance's day is no reason: finance
// closes it by an action of its own (`mayBeBooked` then, said on the button). Returns { ok, reason, mayBeBooked }: reason
// 'cancelled', 'cancelling', 'validated' (an earlier receipt, its month past finance's day), 'unconfirmed', 'locked',
// 'notListed', 'notLatest' (cancel the later ones first), 'invoiced', 'refused' (`message`, `at`), 'final' (1.77: a final
// receipt, Talentia's "Réception avec blocage": entered with PO Boost, or the PO locked after it, isBloque; Talentia
// offers no cancellation then, observed 2026-12-15) or 'notOffered' (1.77.1: `offered` false, Talentia's own menu for the
// PO, as last read, offers no "Réception Annulation"). A receipt of everything left ("Réception totale") is cancelled as
// any latest receipt (observed 2026-12-15).
export function cancellableOf(row, { order, locked = false, offered = null } = {}) {
  if (row.state === 'cancelled' || row.state === 'cancelling') return { ok: false, reason: row.state };
  if (row.entry?.kind === 'final' || receivingClosed(order)) return { ok: false, reason: 'final' };
  // Received automatically by Talentia when invoiced (1.78): never cancelled by hand.
  if (autoReceived(order)) return { ok: false, reason: 'auto' };
  if (row.validated && !row.latest) return { ok: false, reason: 'validated' };
  if (row.state === 'unconfirmed') return { ok: false, reason: 'unconfirmed' };
  if (locked) return { ok: false, reason: 'locked' };
  const listed = (order?.source === 'reception' && String(order?.status) === '2') || (order?.source === 'received' && String(order?.status) === '3');
  if (!listed || !((Number(order?.received) || 0) > 0)) return { ok: false, reason: 'notListed' };
  if (!row.latest) return { ok: false, reason: 'notLatest' };
  if ((Number(row.invoiced) || 0) > 0 || row.invoices?.length) return { ok: false, reason: 'invoiced' };
  const beyond = row.latest ? invoicedBeyond({ received: order?.received, invoiced: order?.invoiced, amount: row.amount }) : null;
  if (beyond) return { ok: false, reason: 'invoiced', ...beyond };
  if (offered === false) return { ok: false, reason: 'notOffered' };
  if (row.refused) return { ok: false, reason: 'refused', message: row.refused.message, at: row.refused.at };
  return { ok: true, reason: null, mayBeBooked: !!row.validated };
}
