// The review of a receipt plan (1.74, docs/companion.md), without UI: every item of the plan checked against Talentia's
// lines read now, grouped by PO then by line, each `ready` (every check passed: ticked, the plan's quantity), `check` (a
// soft warning the user may accept: shown unticked) or `blocked` (never ticked: why, and what to do); the items not to
// receive now (waiting for approval in the service, needing attention, not in the user's Talentia lists). Quantities may be
// lowered (by quarter days, half months), never raised above the plan; a lowered line says why. What is ticked becomes one
// receipt per PO, entered as any other (lib/talentia/receipt.js receive()). The results the user and Talentia confirmed
// wait in this browser (days only) until the service's tab can take them (1.75).
import { autoReceived } from './auto-receipt.js';
import { t, tn } from './i18n.js';
import { poKey } from './po-key.js';
import { parseUserNumber, displayNumber } from './format.js';
import { checkPlanItem, planNotFound, planLastDay } from './companion-plan.js';
import { lineBasis, receivedFromAmount, lineRemainder, poDays, round4 } from './companion-days.js';
import { receiptPlan, checkReceipt } from './receipt-plan.js';
import { whoseKind } from './cover.js';

// What a lowered quantity's reason may be (sent back with the result, 1.75).
export const LOWER_REASONS = Object.freeze(['partial', 'correction', 'advance']);
export const DEFAULT_LOWER_REASON = 'partial';
// Quantities are typed by these steps: quarter days, half months.
export const STEPS = Object.freeze({ day: 0.25, month: 0.5 });
const EPS = 1e-9;
const isStep = (v, step) => Math.abs(v / step - Math.round(v / step)) < 1e-6;
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const yes = (v) => v === true || v === 'true';

// Whether a PO from Talentia's lists takes a receipt: approved, still to receive, not closed.
const receivable = (o) => o?.source === 'reception' && String(o.status) === '2' && !yes(o.raw?.isSolde);

// The review of `plan` on `today`.
//   orders: Talentia's lists as read (the usual ones, and the full list's: a PO received in full or closed is said so);
//   reads: poKey → { lines (lib/talentia/service.js lineOfRow), error, locked (Talentia said it is locked), pending (a
//          receipt sent from PO Boost not confirmed yet), thisMonth ({ day, by, days }: a receipt already this month) };
//   names: the people may be named (the service allows `peopleNames`);
//   scope, covering, marks, explicit: whose POs are offered (1.86, scopePlan).
// Returns { month, lastDay, groups: [{ key, company, number, order, whose, ordered, received, rows }], waiting, attention,
// notFound, others (the items left out: other people's POs under Mine), counts }. Each row: { ref, item, index, line, unit, basis, byAmount, plan, value, max, received, ordered,
// people, state: 'ready' | 'check' | 'blocked', reasons: [{ key, params }], fixed }.
export function buildReview(plan, { orders = [], reads = new Map(), today, names = false, scope = 'all', covering = [], marks = null, explicit = false } = {}) {
  const { byKey, whose, others } = scopePlan(plan, { orders, scope, covering, marks, explicit });
  const left = new Set(others.map((it) => it.ref));
  const notFound = planNotFound(plan, [...byKey.values()]);
  const missing = new Set(notFound.map((it) => it.ref));
  const waiting = [];
  const attention = [];
  const groups = new Map();
  for (const item of plan.items) {
    if (missing.has(item.ref) || left.has(item.ref)) continue;
    if (item.status === 'confirmed') { waiting.push(item); continue; }
    if (item.status === 'needs_attention') { attention.push(item); continue; }
    const key = poKey(item.company, item.poNumber);
    const order = byKey.get(key);
    const read = reads.get(key) || {};
    if (!groups.has(key)) {
      const days = read.lines ? poDays(read.lines) : null;
      groups.set(key, {
        key, company: item.company, number: item.poNumber, order, whose: whose.get(key) || null, error: read.error || null,
        ordered: days?.basis === 'day' ? days.ordered : null,
        received: days?.basis === 'day' ? days.toDays(num(order?.received)).days : null,
        rows: [],
      });
    }
    groups.get(key).rows.push(rowOf(item, { plan, order, read, today, names }));
  }
  const list = [...groups.values()];
  const rows = list.flatMap((g) => g.rows);
  const ready = rows.filter((r) => r.state === 'ready');
  return {
    month: plan.month, lastDay: planLastDay(plan), groups: list, waiting, attention, notFound, others,
    counts: {
      others: others.length, othersPos: new Set(others.map((it) => poKey(it.company, it.poNumber))).size,
      notMine: list.filter((g) => g.whose && g.whose.kind !== 'own').length,
      ready: ready.length, readyDays: round4(ready.filter((r) => r.unit === 'day').reduce((s, r) => s + num(r.value), 0)),
      check: rows.filter((r) => r.state === 'check').length, blocked: rows.filter((r) => r.state === 'blocked').length,
      waiting: waiting.length, attention: attention.length, notFound: notFound.length,
    },
  };
}

// Whose POs a receipt plan's review offers (1.86): the plan is made for every PO of the service's scope, whoever raised
// it (1.76.2), so what is offered follows the Purchase orders' view. `scope`: 'mine' (the user's own POs, those the user
// manages and those of the colleagues covered for: lib/cover.js) or 'all'; `explicit`: the plan was asked for someone
// else's POs (the service's own scope, a person's POs), offered whatever the view. Returns { byKey (poKey → the PO of
// the lists to receive), whose (poKey → lib/cover.js whoseKind), shown, others }: `others`, the items on other people's
// POs left out under Mine; an item whose PO is not in the lists is shown (said not found).
export function scopePlan(plan, { orders = [], scope = 'all', covering = [], marks = null, explicit = false } = {}) {
  const byKey = new Map();
  for (const o of orders || []) {
    const key = poKey(o.company, o.number);
    // The usual lists first: a PO they hold is the one to receive.
    if (!byKey.has(key) || (receivable(o) && !receivable(byKey.get(key)))) byKey.set(key, o);
  }
  const whose = new Map();
  for (const [key, o] of byKey) whose.set(key, whoseKind(o, covering, marks));
  const hide = scope === 'mine' && !explicit;
  const shown = [];
  const others = [];
  for (const item of plan?.items || []) {
    const w = whose.get(poKey(item.company, item.poNumber));
    (hide && w?.kind === 'other' ? others : shown).push(item);
  }
  return { byKey, whose, shown, others };
}

// Whether a plan was asked for someone or for a PO (1.76: its scope, a person, a PO, a PO line): its POs are offered
// whatever Purchase orders' view, each said whose it is (1.86).
export const planExplicit = (plan) => !!plan?.scope && ['personId', 'po', 'line'].some((k) => plan.scope[k] != null && plan.scope[k] !== '');

function rowOf(item, { plan, order, read, today, names }) {
  const lines = read.lines || [];
  const index = lines.findIndex((l) => String(l.id) === String(item.lineId));
  const line = index >= 0 ? lines[index] : null;
  const people = names ? item.people.map((p) => p.name).filter(Boolean) : [];
  const row = {
    ref: item.ref, item, index, line, unit: item.unit, basis: line ? lineBasis(line) : null, byAmount: false, plan: item.quantity, value: item.quantity, max: item.quantity,
    received: line ? receivedFromAmount(line) : null, receivedAmount: line ? num(line.receivedAmount) : null, ordered: line ? num(line.quantity) : null,
    people, state: 'blocked', reasons: [], fixed: item.unit === 'deliverable',
  };
  const block = (key, params = {}) => Object.assign(row, { state: 'blocked', reasons: [{ key: `rpr.b.${key}`, params }], value: null });
  if (!order) return block('closed');
  // Received automatically by Talentia when invoiced (1.78): nothing to receive by hand.
  if (autoReceived(order)) return block('auto');
  if (!receivable(order)) return block(yes(order.raw?.isSolde) || order.source === 'closed' ? 'closed' : 'notToReceive');
  if (yes(order.raw?.isBloque)) return block('blockedPo');
  if (read.error) return block('readFailed', { error: read.errorText || '' });
  if (read.pending) return block('pending', { date: read.pending.date || '' });
  if (read.locked) return block('locked');
  const check = checkPlanItem(item, { plan, lines, today });
  if (check.status === 'zero') return block('zero');
  if (check.status === 'check_failed') {
    const p = check.params || {};
    return block(check.reason, { now: p.now != null ? p.now : '', then: p.then != null ? p.then : '', left: p.left != null ? p.left : '' });
  }
  // A line Talentia says has nothing left takes nothing.
  const rplan = receiptPlan(order, lines);
  if (rplan.lines[check.index] && !rplan.lines[check.index].open) return block('nothingLeft');
  Object.assign(row, { value: check.value, max: check.value, byAmount: !!check.byAmount, fixed: row.fixed || !!check.byAmount || item.quantity == null, state: 'ready' });
  if (read.thisMonth) row.reasons.push({ key: 'rpr.c.already', params: { ...read.thisMonth } });
  if (item.unit === 'day' && item.quantity != null && !isStep(item.quantity, STEPS.day)) row.reasons.push({ key: 'rpr.c.quarter', params: { qty: item.quantity } });
  if (row.reasons.length) row.state = 'check';
  return row;
}

// What is left on a row's line once `value` is received (in its unit; an amount on a line by amount), or null.
export function leftAfter(row, value = row.value) {
  if (!row.line) return null;
  const { left } = lineRemainder(row.line);
  return round4(Math.max(0, left - num(value)));
}

// A quantity typed for a row (`text`: as typed, in `lang`): { value } or { error } (an i18n key): never above the plan,
// by quarter days or half months (the plan's own quantity always), never 0 (untick the line instead).
export function checkQuantity(row, text, lang = 'en') {
  const v = typeof text === 'number' ? text : parseUserNumber(String(text ?? ''), lang);
  if (!Number.isFinite(v) || v < 0) return { error: 'rpr.q.invalid' };
  if (v === 0) return { error: 'rpr.q.zero' };
  if (v > num(row.max) + EPS) return { error: 'rpr.q.above', params: { max: row.max } };
  const step = STEPS[row.unit];
  if (step && Math.abs(v - num(row.max)) > EPS && !isStep(v, step)) return { error: row.unit === 'month' ? 'rpr.q.half' : 'rpr.q.quarter' };
  return { value: round4(v) };
}

// Whether a row's quantity is lowered (then it says why).
export const lowered = (row, value) => Number.isFinite(value) && value < num(row.max) - EPS;

// The next quantity by the arrow keys (`dir` +1 or -1): one step from `value`, between one step and the plan.
export function stepped(row, value, dir) {
  const step = STEPS[row.unit];
  if (!step || row.fixed) return value;
  const max = num(row.max);
  const v = Number.isFinite(value) ? value : max;
  const next = dir > 0 ? Math.floor(v / step + 1e-6) * step + step : Math.ceil(v / step - 1e-6) * step - step;
  return round4(Math.min(max, Math.max(step, next)));
}

// What is selected: [{ row, value, reason }] → { pos, lines, days, months, deliverables }.
export function totalsOf(selected) {
  const pos = new Set(selected.map((s) => poKey(s.row.item.company, s.row.item.poNumber)));
  const sum = (unit) => round4(selected.filter((s) => s.row.unit === unit && !s.row.byAmount).reduce((x, s) => x + num(s.value), 0));
  return { pos: pos.size, lines: selected.length, days: sum('day'), months: sum('month'), deliverables: selected.filter((s) => s.row.unit === 'deliverable').length };
}

// Rows sharing one Talentia line (people's shares, 1.76.1) whose quantities ticked together are more than the line has
// left: [{ rows, sum, left }] (none when each line is taken once, or within what it has left).
export function lineOverflows(selected) {
  const byLine = new Map();
  for (const s of selected) {
    if (!s.row.line || s.row.index < 0 || s.row.byAmount || !Number.isFinite(s.value)) continue;
    const key = `${poKey(s.row.item.company, s.row.item.poNumber)}|${s.row.index}`;
    const e = byLine.get(key) || { rows: [], sum: 0, left: leftAfter(s.row, 0) };
    e.rows.push(s.row);
    e.sum = round4(e.sum + num(s.value));
    byLine.set(key, e);
  }
  return [...byLine.values()].filter((e) => e.rows.length > 1 && e.left != null && e.sum > e.left + EPS);
}

// The receipts to enter: one per PO, its lines ticked with their quantities (or amounts on lines by amount), checked as any
// receipt is (lib/receipt-plan.js checkReceipt). [{ group, order, lines, plan, values, amount, ready, selected, taken, final }].
// `finals` (1.77): the groups received with a final receipt (Talentia's "Réception avec blocage").
export function receiptsOf(review, selected, reads, finals = new Set()) {
  const out = [];
  for (const group of review.groups) {
    const mine = selected.filter((s) => group.rows.includes(s.row));
    if (!mine.length) continue;
    const lines = reads.get(group.key)?.lines || [];
    const plan = receiptPlan(group.order, lines);
    // One Talentia line, one quantity: people's shares of a line (1.76.1) added up, each still acknowledged as its own item.
    const sums = new Map();
    for (const s of mine) sums.set(s.row.index, round4((sums.get(s.row.index) || 0) + num(s.value)));
    const entries = new Map([...sums].map(([index, v]) => [index, String(v)]));
    const res = checkReceipt(plan, entries, 'en');
    out.push({ group, order: group.order, lines, plan, values: res.values, amount: res.amount, ready: res.ready, selected: mine, taken: res.lines, final: finals.has(group) });
  }
  return out;
}

// The receipts entered one PO at a time, as any receipt (TalentiaService.receive(): Talentia's receipt page opened once
// confirmed, each line checked by Talentia, "Réceptionner" sent once and checked on Talentia's list), one PO at a time
// across PO Boost's tabs (a Web Lock per PO: another tab receiving it, `busy`). The first not confirmed stops the others
// (`notSent`); nothing is sent again. `onStep({ rec, state })` as each one goes: 'entering', then 'booked', 'notBooked'
// (Talentia answered otherwise: `result`), 'unknown' (sent, its answer lost: it may be booked), 'failed' (`error`), 'busy' or 'notSent' (`stoppedAt`: the PO it stopped at).
// A final receipt (1.77, `rec.final`) goes through TalentiaService.receiveFinal: Talentia's "Réception avec blocage",
// never the partial receipt in its place (its menu no longer offering it: 'failed', nothing entered).
export async function enterReceipts(service, receipts, { date, journal = null, onStep = () => {}, locks = globalThis.navigator?.locks } = {}) {
  const out = [];
  let stoppedAt = null;
  for (const rec of receipts) {
    if (stoppedAt) {
      const step = { rec, state: 'notSent', stoppedAt };
      out.push(step);
      onStep(step);
      continue;
    }
    onStep({ rec, state: 'entering' });
    const run = async (lock) => {
      if (!lock) return { state: 'busy' };
      try {
        const options = { plan: rec.plan, values: rec.values, amount: rec.amount, date, journal };
        const result = rec.final ? await service.receiveFinal(rec.order, options) : await service.receive(rec.order, options);
        const state = result.outcome === 'booked' || result.outcome === 'left' ? 'booked' : ['refused', 'changed', 'notBooked'].includes(result.outcome) ? 'notBooked' : 'unknown';
        return { state, result };
      } catch (err) {
        return { state: 'failed', error: err };
      }
    };
    const name = `po-boost-receipt:${rec.order.company || service.company}:${rec.order.id}`;
    const res = locks ? await locks.request(name, { ifAvailable: true }, run) : await run({ name });
    const step = { rec, ...res };
    out.push(step);
    onStep(step);
    if (res.state !== 'booked') stoppedAt = rec.order.number;
  }
  return out;
}

// A quantity as said, with its unit: "16.75 days", "1 month", "the deliverable".
export function quantityText(unit, value, lang = 'en') {
  if (value == null) return '—';
  if (unit === 'deliverable') return t('rpr.unit.deliverable');
  return tn(`rpr.unit.${unit}`, value, { qty: displayNumber(value, lang) });
}

// The results as plain text (Copy summary): its title, the counts, then one line per row; days as numbers, dates as
// yyyy-MM-dd. `results`: [{ row, outcome: 'received' | 'skipped' | 'blocked' | 'notEntered' | 'unknown', value, detail }].
export function summaryText(results, { month, date, service = '', lang = 'en' } = {}) {
  const count = (o) => results.filter((r) => r.outcome === o).length;
  const days = round4(results.filter((r) => r.outcome === 'received' && r.row.unit === 'day').reduce((s, r) => s + num(r.value), 0));
  const head = [
    t('rpr.sum.title', { month, date, service }),
    summaryCounts({ received: count('received'), days, skipped: count('skipped'), blocked: count('blocked'), notEntered: count('notEntered'), unknown: count('unknown') }, lang),
  ];
  const lines = results.map((r) => {
    const it = r.row.item;
    const what = r.row.line?.description || it.lineLabel || t('rpr.lineId', { id: it.lineId || '—' });
    const qty = r.outcome === 'received' || r.outcome === 'unknown' ? (r.row.byAmount ? t('rpr.unit.rest') : quantityText(r.row.unit, r.value, lang)) : '—';
    return `PO ${it.poNumber} (${it.company}) · ${what} · ${qty} · ${t(`rpr.out.${r.outcome}`)}${r.detail ? `: ${r.detail}` : ''}`;
  });
  return [...head, '', ...lines].join('\n');
}

// "2 received · 54.75 days · 1 skipped · 1 blocked" (the counts that are not 0, received and days always).
export function summaryCounts({ received = 0, days = 0, skipped = 0, blocked = 0, notEntered = 0, unknown = 0 }, lang = 'en') {
  return [
    tn('rpr.n.received', received), tn('rpr.unit.day', days, { qty: displayNumber(days, lang) }),
    skipped ? tn('rpr.n.skipped', skipped) : null, blocked ? tn('rpr.n.blocked', blocked) : null, notEntered ? tn('rpr.n.notEntered', notEntered) : null,
    unknown ? tn('rpr.n.unknown', unknown) : null,
  ].filter(Boolean).join(' · ');
}

// The results waiting to send to the service: lib/service-state.js (1.75: one acknowledgment per receipt).
