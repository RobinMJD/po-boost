// A receipt as PO Boost prepares it (1.36), without UI: the PO's lines as Talentia's view shows them (read-only, no lock),
// what is still expected on each when it can be told, the quantities typed, and PO Boost's own check of them. Nothing is
// sent to Talentia while entering: opening Talentia's receipt page locks the PO (observed 2026-11-28), so it is opened
// only once the user confirmed, entered, checked by Talentia and booked in one go (lib/talentia/receipt.js receive()).
// Lines are received by quantity, or by amount (1.41).
import { parseUserNumber, decimalsOf, roundMoney, lineTotal } from './format.js';

const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const round3 = (v) => Math.round(v * 1000) / 1000;

// A quantity as typed: { qty } (empty is 0), or { error } (an i18n key). Talentia takes three decimals at most; an
// amount (`amount`), two.
export function parseQuantity(text, lang, { amount = false } = {}) {
  const s = String(text ?? '').trim().replace(/\s*€$/, '');
  if (!s) return { qty: 0 };
  const qty = parseUserNumber(s, lang);
  if (!Number.isFinite(qty) || qty < 0) return { error: amount ? 'rd.invalidAmount' : 'rd.invalid' };
  if (decimalsOf(qty) > (amount ? 2 : 3)) return { error: amount ? 'rd.tooPreciseAmount' : 'rd.tooPrecise' };
  return { qty };
}

// A line received by its amount, not a quantity: quantity 0, an amount (licenses, fixed-price work: Talentia then opens
// the amount received, observed 2026-11-28).
export const byAmountLine = (l) => !(Number(l?.quantity) > 0) && Number(l?.amount) > 0;

// The receipt's lines and what is left to receive on the PO (`left`: Talentia's list, ordered less received). What is
// still expected on a line, when it can be told: a PO of one line, all that is left; several lines, ordered less
// received on each, when what the view says received adds up to the list's (else unknown: Talentia checks at booking).
// Lines read from a receipt page carry what Talentia says is still expected. A line by amount (byAmountLine) is
// received by its amount: what is expected of it is an amount only.
export function receiptPlan(order, lines) {
  const left = roundMoney(Math.max(0, n(order?.amount) - n(order?.received)));
  const list = Array.isArray(lines) ? lines : [];
  const sums = Math.abs(roundMoney(list.reduce((s, l) => s + n(l.receivedAmount), 0)) - n(order?.received)) <= 0.01;
  return {
    left,
    lines: list.map((l, index) => {
      const unitPrice = n(l.unitPrice);
      const byAmount = byAmountLine(l);
      let expectedQuantity = null;
      let expectedAmount = null;
      // Worked out here rather than said by a receipt page: a quantity found from a rounded amount.
      let computed = true;
      if (l.expectedAmount != null && (byAmount || l.expectedQuantity != null)) {
        computed = false;
        expectedQuantity = byAmount ? null : n(l.expectedQuantity);
        expectedAmount = n(l.expectedAmount);
      } else if (list.length === 1) {
        expectedAmount = left;
        expectedQuantity = !byAmount && unitPrice > 0 ? round3(left / unitPrice) : null;
      } else if (sums) {
        // From the amount received: Talentia's received quantity is not reliable (lib/companion-days.js).
        const received = unitPrice > 0 ? n(l.receivedAmount) / unitPrice : n(l.receivedQuantity);
        expectedQuantity = byAmount ? null : round3(Math.max(0, n(l.quantity) - received));
        expectedAmount = roundMoney(Math.max(0, n(l.amount) - n(l.receivedAmount)));
      }
      return {
        index, id: String(l.id || ''), unitPrice, quantity: n(l.quantity), unit: String(l.unit || ''), amount: n(l.amount), byAmount,
        description: String(l.description || ''), reference: String(l.reference || ''), item: String(l.item || ''),
        expectedQuantity, expectedAmount, computed,
        // A line with nothing left to receive takes nothing.
        open: byAmount ? expectedAmount == null || expectedAmount > 0 : expectedQuantity == null || expectedQuantity > 0,
      };
    }),
  };
}

// The values typed (`entries`: index → text: a quantity, or an amount on a line by amount), checked: each line's value
// and amount, whether it is more than what is still expected on the line or on the PO, and whether the receipt can be
// confirmed (`ready`).
export function checkReceipt(plan, entries, lang) {
  const lines = plan.lines.map((line) => {
    const parsed = parseQuantity(entries?.get?.(line.index) ?? '', lang, { amount: line.byAmount });
    if (parsed.error) return { index: line.index, error: parsed.error, qty: 0, amount: 0, over: false };
    const qty = line.open ? parsed.qty : 0;
    if (line.byAmount) {
      const over = qty > 0 && line.expectedAmount != null && qty > line.expectedAmount + 0.005;
      return { index: line.index, error: null, qty, amount: roundMoney(qty), over };
    }
    // As Talentia counts it: half-up on the exact product (0.5 × 300.03 = 150.02). A worked-out quantity may fall a
    // little short of the whole one (13.65 / 0.041): more than it only when its amount is more too.
    const amount = lineTotal(qty, line.unitPrice);
    const over = qty > 0 && line.expectedQuantity != null && qty > line.expectedQuantity + 1e-9
      && !(line.computed && line.expectedAmount != null && amount <= line.expectedAmount + 0.01);
    return { index: line.index, error: null, qty, amount, over };
  });
  const amount = roundMoney(lines.reduce((s, l) => s + l.amount, 0));
  const overTotal = amount > plan.left + 0.01;
  const invalid = lines.some((l) => l.error);
  const over = lines.some((l) => l.over) || overTotal;
  const entered = lines.some((l) => l.qty > 0);
  return {
    lines, amount, overTotal, invalid, over, entered,
    ready: entered && !invalid && !over,
    // What Talentia is asked to enter: index → the quantity, or the amount on a line by amount.
    values: new Map(lines.filter((l) => l.qty > 0).map((l) => [l.index, l.qty])),
  };
}

// A PO counted in units (1.48, its page's figures): when every line with a quantity or an amount counts the same unit at
// the same unit price (days at one daily rate…), { unit, price, ordered, of(amount) } (`ordered`: the lines' quantities;
// `of`: an amount in units, unrounded: rounded once, as shown); otherwise null (lines by amount, mixed units or prices),
// and only percentages are shown.
export function unitsOfLines(lines) {
  const used = (lines || []).filter((l) => Number(l?.amount) || Number(l?.quantity));
  const unit = String(used[0]?.unit || '');
  const price = Number(used[0]?.unitPrice);
  if (!used.length || !unit || !(price > 0)) return null;
  if (used.some((l) => String(l.unit || '') !== unit || !(Number(l.quantity) > 0) || Math.abs(Number(l.unitPrice) - price) > 0.0005)) return null;
  const round = (n) => Math.round(n * 1000) / 1000;
  return { unit, price, ordered: round(used.reduce((s, l) => s + Number(l.quantity), 0)), of: (amount) => (Number(amount) || 0) / price };
}
