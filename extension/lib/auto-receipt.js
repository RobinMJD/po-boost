// POs received automatically (1.78): Talentia's own flag on each PO, `isReceptionManuelle` (Réception manuelle), set from
// the PO's nature as it is created. Off, Talentia receives the PO itself when the supplier's invoice comes in
// (subscriptions, maintenance, services paid in advance; observed 2026-12-11: every PO of one nature, and only those,
// had it off, each received by a technical account). Such a PO is never received by hand in PO Boost: no receipt, lock
// or cancel, and never among the receipts to do. Missing (a list without the field): received by hand, as before.

// Whether `v` (the flag as a list gives it: true/false, 'true'/'false', 1/0, '1'/'0') says no manual receipt.
export function noManualReceipt(v) {
  if (v === false || v === 0) return true;
  return typeof v === 'string' && ['false', '0'].includes(v.trim().toLowerCase());
}
// Whether `order` (a Talentia list row, or a ledger entry's row: lib/stages.js orderFromLedger) is received automatically.
// Whether `order` is received by hand: true, false (received automatically), or null when no list said.
export function manualReceiptOf(order) {
  if (autoReceived(order)) return false;
  const v = order?.raw?.isReceptionManuelle;
  return v === undefined || v === null || String(v).trim() === '' ? null : true;
}
export const autoReceived = (order) => noManualReceipt(order?.raw?.isReceptionManuelle) || order?.ledger?.autoReceipt === true;
