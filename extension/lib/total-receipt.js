// Receiving everything left on a PO at once (Talentia's "Réception totale", 1.77), without UI: when a PO's page offers it,
// the figures its confirmation shows, the receipt date's limits, the amount Talentia's form says is left compared with the
// one shown (to the cent), and the form posted as Talentia's page posts it (docs/talentia-api §7.4, observed 2026-12-10 and
// 2026-12-15). One receipt for everything not received yet, its amounts set by Talentia: the PO then counts as received in
// full, listed among the POs received, where its latest receipt is cancelled as any ("Réception Annulation", 1.77.1,
// observed 2026-12-15).
import { frAmount } from './talentia/parse.js';
import { isoToFr, isValidIso } from './format.js';
import { isoDay } from './days.js';

// Amounts are the same to the cent.
export const TOTAL_TOLERANCE = 0.005;
// Talentia's delivery note field (bonLivraison) takes 15 characters on its receipt pages (observed).
export const NOTE_MAX = 15;
// Talentia's form of a total receipt (its __formJveName).
export const TOTAL_FORM = 'engCriteresReceptionTotaleForm';
// The form's fields, in the order Talentia's page posts them (captured twice).
export const TOTAL_FIELDS = Object.freeze(['validate', 'sessionId', 'CSRFTOKEN', '__formJveName', 'numeroEngagement', 'dateEngagement', 'montantReceptionne',
  'dateReception', 'bonLivraison', 'fkCodeBlocage_input', 'fkCodeBlocage']);

const num = (v) => Number(v) || 0;
const round = (v) => Math.round(num(v) * 100) / 100;

// What is left to receive on a PO (a row of Talentia's lists): ordered less received, never below 0.
export const leftToReceive = (row) => round(Math.max(0, num(row?.amount) - num(row?.received)));

// Whether a PO's page may offer it: approved and to receive (Talentia's receipts list), something left, and Talentia's own
// row menu offering "Réception totale" (`offered`, read with the PO's lines: TalentiaService.orderLines).
export const totalOffered = (order, offered) => offered === true && order?.source === 'reception' && String(order?.status) === '2'
  && !!order?.id && leftToReceive(order) > TOTAL_TOLERANCE;

// A PO's own date (yyyy-mm-dd), or null.
export const poDateOf = (row) => isoDay(row?.date ?? row?.raw?.dateEngagement) || null;

// The figures the confirmation shows, from the PO's row read now: ordered, received so far, invoiced, left (what this
// receipt takes), its share of the ordered amount (a whole percentage), the latest receipt (its day and who).
export function totalFacts(row) {
  const ordered = round(row?.amount);
  const left = leftToReceive(row);
  return {
    ordered, received: round(row?.received), invoiced: round(row?.invoiced), left,
    pct: ordered > 0 ? Math.round((left / ordered) * 100) : 0,
    lastReceipt: isoDay(row?.raw?.dateReception) || null, lastBy: String(row?.raw?.receptionBy || '') || null,
    poDate: poDateOf(row),
  };
}

// What is wrong with any receipt's date (yyyy-mm-dd): 'invalid', 'future' (after today), 'beforePo' (before the PO's date);
// null when it can be used.
export function totalDateProblem(iso, { today, poDate = null }) {
  const day = String(iso || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !isValidIso(day)) return 'invalid';
  if (day > String(today)) return 'future';
  if (poDate && day < String(poDate)) return 'beforePo';
  return null;
}

// Whether the amount Talentia's form says is left (its text, French format: "17 835,00") is the one shown, to the cent.
// Unreadable: never the same.
export function sameLeft(formText, shown) {
  const got = frAmount(formText);
  return got != null && Number.isFinite(Number(shown)) && Math.abs(got - Number(shown)) <= TOTAL_TOLERANCE;
}

// The delivery note as sent: plain text on one line, NOTE_MAX characters at most.
export const noteOf = (text) => String(text ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX);

// The body Talentia's page posts (`form`: the form as read, lib/talentia/parse.js totalReceiptFormOf), every field as the
// form held it but the receipt date (DD/MM/YYYY) and the delivery note, in its order. No blocking code: that is another
// action ("Réception avec blocage"), never sent here.
export function totalReceiptBody(form, { sid, date, note = '' }) {
  return [
    ['validate', 'Valider'], ['sessionId', String(sid)], ['CSRFTOKEN', String(form.csrf)], ['__formJveName', TOTAL_FORM],
    ['numeroEngagement', form.number], ['dateEngagement', form.poDate], ['montantReceptionne', form.left],
    ['dateReception', isoToFr(date)], ['bonLivraison', noteOf(note)], ['fkCodeBlocage_input', ''], ['fkCodeBlocage', ''],
  ];
}

// Why Talentia's form cannot be posted as the user confirmed it: 'number' (another PO's), 'amount' (another amount left),
// 'blocking' (a blocking code already set), 'form' (not that form); null when it can.
export function totalFormProblem(form, { po, left }) {
  if (!form || form.name !== TOTAL_FORM || !form.csrf) return 'form';
  if (String(form.number).trim() !== String(po)) return 'number';
  if (!sameLeft(form.left, left)) return 'amount';
  if (form.blocking || form.blockingInput) return 'blocking';
  return null;
}

// What locking a PO after a receipt releases (1.77; never received on it): over every line of the PO, in a plan or not,
// ticked or not.
// `plan`: lib/receipt-plan.js receiptPlan (its `left`, and each line's amount still expected when known); `taken`: the
// lines this receipt takes (checkReceipt's: { index, amount }); `units`: the PO in units (lib/receipt-plan.js
// unitsOfLines), else null. { amount, pct (of the ordered amount, whole), qty (in its unit, or null), unit, lines: [{ index,
// description, left, now, never }] (each line's amount left, taken now and never received, when known) }.
export function neverReceived({ order, plan, taken = [], units = null }) {
  const now = new Map((taken || []).map((l) => [l.index, round(l.amount)]));
  const takenAll = round([...now.values()].reduce((a, b) => a + b, 0));
  const amount = round(Math.max(0, num(plan?.left) - takenAll));
  const ordered = round(order?.amount);
  const lines = (plan?.lines || []).map((l) => {
    const left = l.expectedAmount == null ? null : round(l.expectedAmount);
    const got = now.get(l.index) || 0;
    return { index: l.index, description: l.description, left, now: got, never: left == null ? null : round(Math.max(0, left - got)) };
  });
  return {
    amount, pct: ordered > 0 ? Math.round((amount / ordered) * 100) : 0,
    qty: units?.price > 0 ? amount / units.price : null, unit: units?.unit || null, lines,
  };
}
