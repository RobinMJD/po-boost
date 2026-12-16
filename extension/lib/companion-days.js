// Days from Talentia's amounts (1.69, docs/companion.md), without UI: how each line of a PO counts (its basis), what it
// received in its own unit, a receipt's or an invoice's days, and how each receipt split between the PO's day lines when
// it can be told. Talentia's line quantity received can be wrong when receipts were entered by amount (observed): days
// always come from amounts, an amount divided by the line's unit price. Pure functions.

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
export const round4 = (v) => Math.round(v * 10000) / 10000;
// A day rate a line without a unit is taken to have (a line priced per day): PO Boost's own range, or the organization's
// (1.81, `receipts.dayRateRange`, set once as the page starts: org.js).
export const DAY_RATE_RANGE = Object.freeze({ min: 150, max: 2500 });
let dayRate = DAY_RATE_RANGE;
export const validDayRateRange = (r) => !!r && Number.isFinite(r.min) && Number.isFinite(r.max) && r.min > 0 && r.min < r.max && r.max <= 1e6;
export function setDayRateRange(range) {
  dayRate = validDayRateRange(range) ? Object.freeze({ min: range.min, max: range.max }) : DAY_RATE_RANGE;
}
export const dayRateRange = () => dayRate;
export const DAY_BASES = Object.freeze(['day', 'day_inferred']);

// How a line counts (`line`: lib/talentia/service.js lineOfRow): 'day' (unit J), 'month' (unit M), 'unit_<code>' (another
// unit), and without a unit 'amount_only' (no quantity: received by amount), 'lump_sum' (a quantity of 1), 'day_inferred'
// (a unit price that is a day rate) or 'other'.
export function lineBasis(line) {
  const unit = String(line?.unit ?? '').trim().toUpperCase();
  if (unit === 'J') return 'day';
  if (unit === 'M') return 'month';
  if (unit) return `unit_${unit}`;
  const quantity = num(line?.quantity);
  if (quantity === 0) return 'amount_only';
  if (quantity === 1) return 'lump_sum';
  const price = num(line?.unitPrice);
  return price >= dayRate.min && price <= dayRate.max ? 'day_inferred' : 'other';
}
export const isDayBasis = (basis) => DAY_BASES.includes(basis);

// What a line received, in its own unit (days, months…): its amount received divided by its unit price, 4 decimals; null
// on a line received by amount (no quantity, or no price).
export function receivedFromAmount(line) {
  const quantity = num(line?.quantity);
  const price = num(line?.unitPrice);
  if (!(quantity > 0) || !(price > 0)) return null;
  return round4(num(line?.receivedAmount) / price);
}

// What is left to receive on a line, from amounts: in its unit (quantity less receivedFromAmount), or, on a line received
// by amount, as an amount (`amount: true`).
export function lineRemainder(line) {
  const fromAmount = receivedFromAmount(line);
  if (fromAmount == null) return { amount: true, left: Math.max(0, Math.round((num(line?.amount) - num(line?.receivedAmount)) * 100) / 100) };
  return { amount: false, left: Math.max(0, round4(num(line?.quantity) - fromAmount)) };
}

// A PO's days, from its lines: { basis ('day': day lines only, 'mixed', 'none'), dayLines, ordered (days, or null),
// toDays(amount) → { days, status } }. An amount is in days when the PO's day lines share one price, or when only one of
// them received anything; never when a line that is not in days received something too. Statuses: 'ok',
// 'ok_single_received_price', 'no_day_lines', 'ambiguous_mixed_day_and_non_day_lines', 'ambiguous_several_unit_prices'.
export function poDays(lines) {
  const list = Array.isArray(lines) ? lines : [];
  const bases = list.map(lineBasis);
  const dayLines = list.filter((l, i) => isDayBasis(bases[i]));
  const otherLines = list.filter((l, i) => !isDayBasis(bases[i]));
  const prices = [...new Set(dayLines.map((l) => round4(num(l.unitPrice))))];
  const receivedPrices = [...new Set(dayLines.filter((l) => num(l.receivedAmount) > 0).map((l) => round4(num(l.unitPrice))))];
  const otherReceived = otherLines.some((l) => num(l.receivedAmount) > 0);
  const toDays = (amount) => {
    if (!dayLines.length) return { days: null, status: 'no_day_lines' };
    if (otherReceived) return { days: null, status: 'ambiguous_mixed_day_and_non_day_lines' };
    if (prices.length === 1) return prices[0] > 0 ? { days: round4(num(amount) / prices[0]), status: 'ok' } : { days: null, status: 'ambiguous_several_unit_prices' };
    if (receivedPrices.length === 1 && receivedPrices[0] > 0) return { days: round4(num(amount) / receivedPrices[0]), status: 'ok_single_received_price' };
    return { days: null, status: 'ambiguous_several_unit_prices' };
  };
  return {
    basis: !dayLines.length ? 'none' : otherLines.length ? 'mixed' : 'day',
    dayLines, bases, otherReceived,
    ordered: dayLines.length ? round4(dayLines.reduce((s, l) => s + num(l.quantity), 0)) : null,
    toDays,
  };
}

const QUARTER = 4;
// The search's limit: past it, a split is not told ("never guess").
export const SPLIT_MAX_STEPS = 200000;
const isQuarter = (v) => Math.abs(v * QUARTER - Math.round(v * QUARTER)) < 1e-6;

// How each receipt split between the PO's day lines (`receipts`: [{ n, day, amount }], each one receipt of the PO's
// history; `lines`: its lines as Talentia's view shows them now; `consistent`: the receipts add up to what the PO says
// received). Each: { receiptNo, date, lineId, days, confidence }. 'exact': the PO has one day line, or only one of its
// day lines received anything, and nothing else received anything (each receipt is that line's). 'inferred': exactly one
// split in quarter days fits every receipt's amount and each line's total received. Otherwise none (left out).
export function receiptLineSplits(receipts, lines, { consistent = true, maxSteps = SPLIT_MAX_STEPS } = {}) {
  const list = (Array.isArray(receipts) ? receipts : []).filter((r) => r && num(r.amount) > 0);
  const po = poDays(lines);
  if (!list.length || !po.dayLines.length || po.otherReceived) return [];
  const received = po.dayLines.filter((l) => num(l.receivedAmount) > 0);
  const single = po.dayLines.length === 1 ? po.dayLines[0] : received.length === 1 ? received[0] : null;
  if (single) {
    const price = num(single.unitPrice);
    if (!(price > 0)) return [];
    return list.map((r) => ({ receiptNo: String(r.n), date: r.day, lineId: String(single.id), days: round4(num(r.amount) / price), confidence: 'exact' }));
  }
  if (!consistent) return [];
  const used = received;
  const totals = used.map((l) => receivedFromAmount(l));
  if (totals.some((v) => v == null || !isQuarter(v)) || used.some((l) => !(num(l.unitPrice) > 0))) return [];
  const quarters = totals.map((v) => Math.round(v * QUARTER));
  // Amounts in cents; a quarter day of each line, in cents.
  const cents = list.map((r) => Math.round(num(r.amount) * 100));
  const step = used.map((l) => num(l.unitPrice) * 100 / QUARTER);
  const tolerance = (k) => 1 + k;
  const left = [...quarters];
  const pick = list.map(() => used.map(() => 0));
  let steps = 0;
  let found = null;
  let count = 0;
  let gaveUp = false;
  // Receipt r, line i: how many quarters of line i receipt r took.
  function walk(r, i, rest) {
    if (count > 1 || gaveUp) return;
    if ((steps += 1) > maxSteps) { gaveUp = true; return; }
    if (r === list.length) {
      if (left.every((q) => q === 0)) {
        count += 1;
        found = pick.map((row) => [...row]);
      }
      return;
    }
    if (i === used.length) {
      if (Math.abs(rest) <= tolerance(used.length)) walk(r + 1, 0, r + 1 < list.length ? cents[r + 1] : 0);
      return;
    }
    // What the lines after this one could still give this receipt.
    let after = 0;
    for (let j = i + 1; j < used.length; j += 1) after += left[j] * step[j];
    const max = Math.min(left[i], Math.floor((rest + tolerance(used.length)) / step[i]));
    for (let q = max; q >= 0; q -= 1) {
      const now = rest - q * step[i];
      if (now - after > tolerance(used.length)) break;
      left[i] -= q;
      pick[r][i] = q;
      walk(r, i + 1, now);
      left[i] += q;
      pick[r][i] = 0;
      if (count > 1 || gaveUp) return;
    }
  }
  walk(0, 0, cents[0]);
  if (gaveUp || count !== 1) return [];
  const out = [];
  list.forEach((r, k) => used.forEach((l, i) => {
    if (found[k][i] > 0) out.push({ receiptNo: String(r.n), date: r.day, lineId: String(l.id), days: found[k][i] / QUARTER, confidence: 'inferred' });
  }));
  return out;
}
