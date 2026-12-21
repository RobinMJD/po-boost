// A companion's receipt plan (1.69, docs/companion.md), without UI: the file read and checked strictly, what is kept of
// it in this browser (days, months and deliverables only: a plan holds no amount), until its month's receipts are due,
// and each item's checks before it may fill a receipt in (its line, its unit, what is left, what was received since the
// plan was made, the month). A plan only ever helps fill in receipts of its own month: the user checks them and
// confirms, and the receipt is entered as any other (lib/talentia/receipt.js), nothing more.
import { isoDay } from './days.js';
import { poKey } from './po-key.js';
import { monthEnd, receiptDueDay, yearEndDayOf } from './receipt-months.js';
import { effectiveOf } from './org-defaults.js';
import { lineBasis, isDayBasis, receivedFromAmount, lineRemainder } from './companion-days.js';

export const PLAN_SCHEMA = 'companion.receipt-plan';
export const PLAN_VERSION = 1;
export const PLAN_LIMITS = Object.freeze({ bytes: 2 * 1024 * 1024, items: 5000, quantity: 500, people: 50 });
export const PLAN_STATUSES = Object.freeze(['approved', 'confirmed', 'needs_attention']);
export const PLAN_UNITS = Object.freeze(['day', 'month', 'deliverable']);
// Why an item needs attention, as the companion says it (another reason shows as its code).
export const PLAN_REASONS = Object.freeze(['line_unlinked', 'work_without_line', 'line_overrun', 'split_unknown', 'amendment_pending', 'transfer_to_confirm']);
// What was received on a line and what the plan says, in the item's unit: any larger difference refuses the item.
export const STALE_TOLERANCE = 0.001;

const CODE_RE = /^[A-Za-z0-9_-]{1,20}$/;
const LINE_RE = /^[A-Za-z0-9_-]{1,30}$/;
const REF_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
// An item's ref (1.76): a line's, or a person's share of it (`<lineRef>/p/<12 hex digits>`, a plan read for one person,
// as the tracker 0.30.0 makes it).
export const ITEM_REF_RE = /^[A-Za-z0-9_.:-]{1,64}(\/p\/[a-f0-9]{12})?$/;
// Whether an item is a person's share of its line.
export const isShare = (item) => /\/p\/[a-f0-9]{12}$/.test(String(item?.ref ?? ''));
const REASON_RE = /^[a-z][a-z0-9_]{0,39}$/;
const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v, max) => {
  if (v == null) return '';
  if (typeof v !== 'string') return null;
  const s = v.replace(INVISIBLE, ' ').replace(/\s+/g, ' ').trim();
  return s.length > max ? null : s;
};
const validDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && isoDay(new Date(`${v}T12:00:00Z`).toISOString()) === v;
const validInstant = (v) => typeof v === 'string' && v.length <= 40 && /^\d{4}-\d{2}-\d{2}T/.test(v) && !Number.isNaN(Date.parse(v));
const steps = (v, per) => Math.abs(v * per - Math.round(v * per)) < 1e-9;
const decimals4 = (v) => Math.abs(v * 10000 - Math.round(v * 10000)) < 1e-6;

// The day a plan of month `month` stops being used: its closing day when it says one, else the day that month's receipts
// are due by (Settings → Receipts, else the organization's defaults: its last day, the fiscal year's last month earlier).
export function planEndOf(month, closesOn, settings = {}) {
  if (closesOn) return closesOn;
  return receiptDueDay(month, { fyStart: effectiveOf(settings, 'fyStart'), yearEndDay: yearEndDayOf(settings) });
}

function itemOf(raw, i, problems) {
  const path = `items[${i}]`;
  const bad = (key, field) => { problems.push({ key, path: field ? `${path}.${field}` : path }); return null; };
  if (!isMap(raw)) return bad('cpl.err.item');
  if (typeof raw.ref !== 'string' || !ITEM_REF_RE.test(raw.ref)) return bad('cpl.err.ref', 'ref');
  if (!Number.isInteger(raw.revision) || raw.revision < 0 || raw.revision > 1e6) return bad('cpl.err.revision', 'revision');
  if (!PLAN_STATUSES.includes(raw.status)) return bad('cpl.err.status', 'status');
  if (typeof raw.company !== 'string' || !CODE_RE.test(raw.company)) return bad('cpl.err.company', 'company');
  if (typeof raw.poNumber !== 'string' || !CODE_RE.test(raw.poNumber)) return bad('cpl.err.po', 'poNumber');
  const attention = raw.status === 'needs_attention';
  const lineId = raw.lineId == null ? null : String(raw.lineId);
  if ((lineId == null && !attention) || (lineId != null && (!['string', 'number'].includes(typeof raw.lineId) || !LINE_RE.test(lineId)))) return bad('cpl.err.line', 'lineId');
  if (!PLAN_UNITS.includes(raw.unit)) return bad('cpl.err.unit', 'unit');
  const q = raw.quantity;
  if (q == null) {
    if (raw.unit !== 'deliverable' && !attention) return bad('cpl.err.quantity', 'quantity');
  } else if (typeof q !== 'number' || !Number.isFinite(q) || q < 0 || q > PLAN_LIMITS.quantity) return bad('cpl.err.quantity', 'quantity');
  // Days in quarter days, or else four decimals at most: a quantity not in quarter days is shown to check (1.74).
  else if (raw.unit === 'day' && !decimals4(q)) return bad('cpl.err.quarter', 'quantity');
  else if (raw.unit === 'month' && !steps(q, 2)) return bad('cpl.err.half', 'quantity');
  else if (raw.unit === 'deliverable' && q !== 1) return bad('cpl.err.deliverable', 'quantity');
  const at = raw.lineReceivedAtPlan;
  if (at != null && (typeof at !== 'number' || !Number.isFinite(at) || at < 0 || at > 100000 || !decimals4(at))) return bad('cpl.err.receivedAtPlan', 'lineReceivedAtPlan');
  // What was validated, and received of it (1.76: "Received 8 of 16"), in the item's unit; optional.
  const amount = (v) => v == null || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100000 && decimals4(v));
  if (!amount(raw.validated)) return bad('cpl.err.validated', 'validated');
  if (!amount(raw.received)) return bad('cpl.err.validated', 'received');
  const reason = raw.reason == null ? null : raw.reason;
  if (attention ? typeof reason !== 'string' || !REASON_RE.test(reason) : reason != null && (typeof reason !== 'string' || !REASON_RE.test(reason))) return bad('cpl.err.reason', 'reason');
  const poLabel = text(raw.poLabel, 200);
  const lineLabel = text(raw.lineLabel, 200);
  const waitingFor = text(raw.waitingFor, 40);
  if (poLabel == null || lineLabel == null || waitingFor == null) return bad('cpl.err.label');
  let components = null;
  if (raw.components != null) {
    if (!isMap(raw.components)) return bad('cpl.err.components', 'components');
    components = {};
    for (const k of ['approvedThisMonth', 'carriedOver', 'advanceUsed']) {
      const v = raw.components[k];
      if (v == null) continue;
      if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > PLAN_LIMITS.quantity) return bad('cpl.err.components', `components.${k}`);
      components[k] = v;
    }
  }
  const people = [];
  if (raw.people != null) {
    if (!Array.isArray(raw.people) || raw.people.length > PLAN_LIMITS.people) return bad('cpl.err.people', 'people');
    for (const p of raw.people) {
      const name = isMap(p) ? text(p.name, 80) : null;
      if (!isMap(p) || typeof p.ref !== 'string' || !REF_RE.test(p.ref) || name == null) return bad('cpl.err.people', 'people');
      people.push({ ref: p.ref, name });
    }
  }
  if (raw.approvedAt != null && !validInstant(raw.approvedAt)) return bad('cpl.err.date', 'approvedAt');
  return {
    ref: raw.ref, revision: raw.revision, status: raw.status, company: raw.company, poNumber: raw.poNumber, lineId, unit: raw.unit, quantity: q ?? null,
    lineReceivedAtPlan: at ?? null, validated: raw.validated ?? null, received: raw.received ?? null, reason, poLabel, lineLabel, waitingFor, components, people, approvedAt: raw.approvedAt ?? null,
  };
}

// A plan file (`input`: its text, or the parsed object) checked strictly: { plan } (what is kept) or { problems } (i18n
// keys, with where). `today` (YYYY-MM-DD): a plan is taken only during its own month, until planEndOf. Unknown fields are
// ignored. `name`: the file's name, said with it. `closedPeriod` ({ closedOn }, 1.90): the user chose to receive anyway in
// this month its service says is closed ("Continue anyway"): taken until the month's end, marked (withClosedPeriod).
export function parsePlan(input, { today, settings = {}, name = '', now = Date.now(), closedPeriod = null } = {}) {
  let raw = input;
  if (typeof input === 'string') {
    if (new TextEncoder().encode(input).length > PLAN_LIMITS.bytes) return { problems: [{ key: 'cpl.err.tooLarge' }] };
    try {
      raw = JSON.parse(input.replace(/^\ufeff/, ''));
    } catch {
      return { problems: [{ key: 'cpl.err.json' }] };
    }
  }
  if (!isMap(raw) || raw.schema !== PLAN_SCHEMA) return { problems: [{ key: 'cpl.err.notPlan' }] };
  if (raw.version !== PLAN_VERSION) return { problems: [{ key: 'cpl.err.version' }] };
  if (typeof raw.month !== 'string' || !MONTH_RE.test(raw.month)) return { problems: [{ key: 'cpl.err.month', path: 'month' }] };
  if (!validInstant(raw.generatedAt)) return { problems: [{ key: 'cpl.err.date', path: 'generatedAt' }] };
  if (raw.closesOn != null && (!validDay(raw.closesOn) || raw.closesOn < `${raw.month}-01`)) return { problems: [{ key: 'cpl.err.closesOn', path: 'closesOn' }] };
  if (raw.lockRule != null && text(raw.lockRule, 200) == null) return { problems: [{ key: 'cpl.err.label', path: 'lockRule' }] };
  if (!Array.isArray(raw.items) || raw.items.length > PLAN_LIMITS.items) return { problems: [{ key: 'cpl.err.items', path: 'items', params: { max: PLAN_LIMITS.items } }] };
  const problems = [];
  const items = [];
  for (const [i, it] of raw.items.entries()) {
    const item = itemOf(it, i, problems);
    if (item) items.push(item);
    if (problems.length >= 10) break;
  }
  // One item per line to receive: two approved for the same line could not both fill it in; but people's shares of one
  // line may be (1.76.1), and a line's own item beside them (what is carried over): the review adds them up per line.
  const seen = new Map();
  const refs = new Set();
  for (const [i, it] of items.entries()) {
    if (refs.has(it.ref)) problems.push({ key: 'cpl.err.duplicateRef', path: `items[${i}].ref` });
    refs.add(it.ref);
    if (it.status !== 'approved') continue;
    const key = `${it.company}|${it.poNumber}|${it.lineId}`;
    const before = seen.get(key);
    if (before && !isShare(before) && !isShare(it)) problems.push({ key: 'cpl.err.duplicateLine', path: `items[${i}]`, params: { po: it.poNumber } });
    if (!before || isShare(before)) seen.set(key, it);
  }
  if (problems.length) return { problems: problems.slice(0, 10) };
  const closesOn = raw.closesOn ?? null;
  const endsOn = planEndOf(raw.month, closesOn, settings);
  const month = String(today || '').slice(0, 7);
  const over = !!closedPeriod && raw.month === month;
  if (raw.month < month || (String(today) > endsOn && !over)) return { problems: [{ key: 'cpl.err.over', params: { month: raw.month } }] };
  if (raw.month > month) return { problems: [{ key: 'cpl.err.later', params: { month: raw.month } }] };
  const plan = { month: raw.month, generatedAt: raw.generatedAt, closesOn, endsOn, importedAt: now, name: text(name, 120) || '', items };
  return { plan: over ? withClosedPeriod(plan, closedPeriod) : plan };
}

// A plan of a month its service says is closed, received anyway (1.90, the user's "Continue anyway"): until the month's
// last day, its close date kept to warn with (`override`). Never kept in this browser (ui/service-actions.js).
export function withClosedPeriod(plan, { closedOn }) {
  if (!plan || !validDay(closedOn)) return plan;
  return { ...plan, endsOn: monthEnd(plan.month), override: { closedPeriod: true, closedOn } };
}

// The plan kept in this browser, while it is in use on `today`: its month, until its end (planEndOf); else null (and it
// is then deleted: compactPlan).
export function activePlan(stored, today) {
  if (!isMap(stored) || !MONTH_RE.test(String(stored.month || '')) || !validDay(stored.endsOn) || !Array.isArray(stored.items)) return null;
  const day = String(today || '');
  if (day.slice(0, 7) !== stored.month || day > stored.endsOn) return null;
  return stored;
}
export const compactPlan = (stored, today) => (stored == null || activePlan(stored, today) ? stored : null);

// The latest day a receipt of the plan may be dated: its month's last, or its closing day if earlier.
// A closed month received anyway (1.90): its last day.
export const planLastDay = (plan) => (!plan.override?.closedPeriod && plan.closesOn && plan.closesOn < monthEnd(plan.month) ? plan.closesOn : monthEnd(plan.month));
// Whether a receipt dated `iso` belongs to the plan's month: within it, never after its closing day.
export const inPlanMonth = (plan, iso) => !!plan && String(iso).slice(0, 7) === plan.month && String(iso) <= planLastDay(plan);

// The items of `order` (company and number).
export function planItemsOf(plan, order) {
  if (!plan || !order?.number) return [];
  const key = poKey(order.company, order.number);
  return plan.items.filter((it) => poKey(it.company, it.poNumber) === key);
}

// A receipt entered by hand on `order` (1.82, ui/receipt.js: `taken`, each line's quantity), as the plan's results to
// acknowledge: each line received by quantity with the plan's approved items on it, dated in the plan's month. One item:
// the quantity entered. People's shares of one line: only when what was entered is exactly what they add up to (each its
// own); otherwise that line is left out (never split by a guess). Results in the review's shape (lib/service-state.js
// acksOf): { outcome: 'received', row: { item, order, byAmount: false }, value }.
export function manualResultsOf(plan, order, { taken = [], date = '' } = {}) {
  if (!plan || !inPlanMonth(plan, date)) return [];
  const items = planItemsOf(plan, order).filter((it) => it.status === 'approved' && it.lineId != null);
  const out = [];
  for (const line of taken) {
    const qty = Number(line?.qty);
    if (line?.byAmount || !(qty > 0)) continue;
    const on = items.filter((it) => String(it.lineId) === String(line.lineId));
    if (!on.length) continue;
    if (on.length === 1) {
      out.push({ outcome: 'received', row: { item: on[0], order, byAmount: false }, value: qty });
      continue;
    }
    if (on.some((it) => it.quantity == null)) continue;
    const sum = Math.round(on.reduce((s, it) => s + Number(it.quantity), 0) * 1000) / 1000;
    if (Math.abs(sum - qty) > 0.0005) continue;
    for (const it of on) if (Number(it.quantity) > 0) out.push({ outcome: 'received', row: { item: it, order, byAmount: false }, value: Number(it.quantity) });
  }
  return out;
}

// The items whose PO Talentia's lists, as read (`orders`), do not hold: said, never filled in.
export function planNotFound(plan, orders) {
  if (!plan) return [];
  const known = new Set((orders || []).map((o) => poKey(o.company, o.number)));
  return plan.items.filter((it) => !known.has(poKey(it.company, it.poNumber)));
}

// Why each PO of `items` (planNotFound) is not in Talentia's lists (1.82), as plainly as PO Boost can tell, grouped by
// reason: [{ reason, company?, items }]. `listed`: the companies the lists cover; `offered`: those Talentia lets the user
// list (null: not known); `closedRead`: whether the full list (received in full, closed) was read for them.
// 'noAccess' (Talentia does not offer that company), 'company' (not chosen), 'maybeClosed' (only the open POs read),
// 'notYours' (neither open nor closed for this user: someone else's, or not approved yet).
export const NOT_FOUND_REASONS = Object.freeze(['noAccess', 'company', 'maybeClosed', 'notYours']);
export function notFoundReasons(items, { listed = [], offered = null, closedRead = false } = {}) {
  const groups = new Map();
  const cover = new Set((listed || []).map(String));
  const can = Array.isArray(offered) && offered.length ? new Set(offered.map(String)) : null;
  for (const it of items || []) {
    const company = String(it.company);
    const reason = !cover.has(company) ? (can && !can.has(company) ? 'noAccess' : 'company') : closedRead ? 'notYours' : 'maybeClosed';
    const key = reason === 'noAccess' || reason === 'company' ? `${reason}|${company}` : reason;
    if (!groups.has(key)) groups.set(key, { reason, ...(key.includes('|') ? { company } : {}), items: [] });
    groups.get(key).items.push(it);
  }
  return [...groups.values()].sort((a, b) => NOT_FOUND_REASONS.indexOf(a.reason) - NOT_FOUND_REASONS.indexOf(b.reason));
}

// Whether `item`'s unit is the line's: days on a day line (unit J, or a day rate without a unit), months on a month line
// (M), one deliverable on a lump-sum line (a quantity of 1, no unit), the line's remainder (no quantity) on a line received
// by amount, or on a lump-sum line.
export function unitMatches(item, line) {
  const basis = lineBasis(line);
  if (item.unit === 'day') return isDayBasis(basis);
  if (item.unit === 'month') return basis === 'month';
  if (item.quantity === 1) return basis === 'lump_sum';
  return basis === 'amount_only' || basis === 'lump_sum';
}

// What an item does to a receipt being entered (`lines`: the PO's lines just read from Talentia, lineOfRow; `index`: their
// order). { status: 'ready' (fills line `index` with `value`, a quantity, or an amount when `byAmount`), 'zero' (nothing
// to receive), 'confirmed' / 'attention' (shown, never filled in), 'check_failed' with `reason` }.
// Checks, in order: the month (today within the plan's, never after its end), the line, its unit, what was received on
// it since the plan was made (stale), what is left on it.
export function checkPlanItem(item, { plan, lines, today }) {
  if (item.status === 'confirmed') return { status: 'confirmed' };
  if (item.status === 'needs_attention') return { status: 'attention' };
  const failed = (reason, params = {}) => ({ status: 'check_failed', reason, params });
  if (!plan || !inPlanMonth(plan, today) || String(today) > plan.endsOn) return failed('month');
  const index = (lines || []).findIndex((l) => String(l.id) === String(item.lineId));
  if (index < 0) return failed('lineNotFound');
  const line = lines[index];
  if (!unitMatches(item, line)) return failed('unit');
  const byAmount = receivedFromAmount(line) == null;
  if (item.unit !== 'deliverable' || item.lineReceivedAtPlan != null) {
    if (item.lineReceivedAtPlan == null) return failed('noBaseline');
    const now = byAmount ? null : receivedFromAmount(line);
    if (now == null || Math.abs(now - item.lineReceivedAtPlan) > STALE_TOLERANCE) return failed('stale', { now: now ?? 0, then: item.lineReceivedAtPlan });
  }
  const { left, amount } = lineRemainder(line);
  if (item.quantity === 0) return { status: 'zero', index };
  if (item.quantity == null) {
    // The line's remainder, worked out here.
    if (!(left > 0)) return failed('nothingLeft');
    return { status: 'ready', index, value: left, byAmount: amount };
  }
  if (item.quantity > left + 1e-6) return failed('over', { left });
  return { status: 'ready', index, value: item.quantity, byAmount: false };
}
