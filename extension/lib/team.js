// Monitoring (1.66): the Team page's figures, for people who follow others' POs rather than (or as well as) their own.
//   boardOf      the month being closed, person by person (each PO under its owner, lib/owner.js) and department by
//                department: receipts to do (due this month, late, last month's missing: Home's rule, lib/lifecycle.js
//                showOf 'due'), done this month, marked not required; how far along, and the amount still to receive
//   closingOf    the month being closed: its deadline (lib/receipt-months.js receiptDueDay), the days left, and last
//                month while finance has not validated it yet
//   approvalsOf  the POs in approval by the approver VDoc says they wait for, the oldest wait first
//   calendarOf   each active PO's receipt months, from its period's start (or its approval) to this month
// Pure: the POs with their lifecycle (lib/lifecycle.js poLifecycle) and owner in, figures out. Texts are the UI's.
import { addMonths, monthStatus, ymOf, receiptDueDay, missingDueDay, daysLeftUntil, validationDate, inValidationWindow, dayBefore } from './receipt-months.js';
import { isoDay } from './days.js';
import { stageOf } from './stages.js';
import { userKey } from './cover.js';
import { sameUser } from './owner.js';

export const TEAM_TABS = Object.freeze(['month', 'approvals', 'calendar']);
// Months the calendar shows at most (lib/receipt-months.js keeps as many).
export const CALENDAR_MONTHS = 24;
const DAY_MS = 864e5;
const TODO = new Set(['due', 'late', 'missing']);
const cents = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const leftOf = (order) => Math.max(0, cents((Number(order?.amount) || 0) - (Number(order?.received) || 0)));

// A person as the board keys them: their code (lower case), '' for nobody known.
export const personKey = (owner) => userKey(owner?.login);

// The same keys for `owners` (1.93.1): a code Talentia cut to 10 characters is the one whole code it begins, when there
// is one (lib/owner.js sameUser).
export function personKeys(owners) {
  const keys = [...new Set(owners.map(personKey).filter(Boolean))];
  const whole = new Map();
  for (const short of keys) {
    const longer = keys.filter((k) => k !== short && k.startsWith(short) && sameUser(k, short));
    if (longer.length === 1) whole.set(short, longer[0]);
  }
  return (owner) => whole.get(personKey(owner)) || personKey(owner);
}

const blankCounts = () => ({ pos: 0, due: 0, late: 0, missing: 0, done: 0, notRequired: 0, notStarted: 0, blocked: 0, todo: 0, toReceive: 0 });

// Where an approved PO stands for the month being closed, as the board counts it: 'due' (nothing received yet this
// month), 'late' (its period over, something left), 'missing' (last month's, while it can still be entered), 'done'
// (received this month), 'notRequired', 'notStarted', 'blocked'; null when the board leaves it out (not approved yet,
// complete, the supplier e-mail still to send).
export function boardKind(life) {
  if (!life?.month || stageOf(life) !== 'active') return null;
  if (life.month === 'received') return 'done';
  return ['due', 'late', 'missing', 'notRequired', 'notStarted', 'blocked'].includes(life.month) ? life.month : null;
}

function add(counts, kind, order) {
  counts.pos += 1;
  counts[kind] += 1;
  if (TODO.has(kind)) {
    counts.todo += 1;
    counts.toReceive = cents(counts.toReceive + leftOf(order));
  }
}

// What is done of what the month asks: received or marked not required, against those plus the receipts to do; null
// when the month asks nothing.
export const progressOf = (c) => (c.done + c.notRequired + c.todo ? (c.done + c.notRequired) / (c.done + c.notRequired + c.todo) : null);

// The board: `entries` [{ order, life, owner: { login, name } }] (the POs in scope). Returns { people, departments,
// totals }: each person { key, login, name, departments (codes), orders (their entries on the board), ...counts,
// progress }, the most to do first; each department { code, people (how many), ...counts, progress }; totals the same
// for everyone. Counts: pos, due, late, missing, done, notRequired, notStarted, blocked, todo (due + late + missing:
// Home's receipts to do), toReceive (what is left to receive of those).
export function boardOf(entries) {
  const people = new Map();
  const departments = new Map();
  const totals = blankCounts();
  const keyOf = personKeys((entries || []).map((e) => e?.owner));
  for (const e of entries || []) {
    const kind = boardKind(e?.life);
    if (!kind) continue;
    const key = keyOf(e.owner);
    const p = people.get(key) || { key, login: String(e.owner?.login || ''), name: String(e.owner?.name || e.owner?.login || ''), departments: new Set(), orders: [], ...blankCounts() };
    // Said with their whole code and name.
    if (personKey(e.owner) === key && p.login.length < String(e.owner?.login || '').length) {
      p.login = String(e.owner.login);
      p.name = String(e.owner.name || e.owner.login);
    }
    const code = String(e.order?.department || '');
    p.departments.add(code);
    p.orders.push({ ...e, kind });
    add(p, kind, e.order);
    people.set(key, p);
    const d = departments.get(code) || { code, people: new Set(), ...blankCounts() };
    d.people.add(key);
    add(d, kind, e.order);
    departments.set(code, d);
    add(totals, kind, e.order);
  }
  const named = (a, b) => (a.name || a.key).localeCompare(b.name || b.key);
  return {
    people: [...people.values()].map((p) => ({ ...p, departments: [...p.departments].filter(Boolean).sort(), progress: progressOf(p) }))
      .sort((a, b) => b.todo - a.todo || b.toReceive - a.toReceive || named(a, b)),
    departments: [...departments.values()].map((d) => ({ ...d, people: d.people.size, progress: progressOf(d) }))
      .sort((a, b) => b.todo - a.todo || a.code.localeCompare(b.code)),
    totals: { ...totals, progress: progressOf(totals) },
  };
}

// The month being closed on `today` (ISO day), as Home says it: this month, due by `dueBy` (its last day, or the fiscal
// year's earlier one: `receiptDue`, lib/receipt-months.js receiptDueDay), `daysLeft` until then (today included: 1 on
// the day, 0 or less once past); and, from the 1st to finance's day (`validationDay`), last month (`prev`: { month,
// until (finance validates), safe (the day before), dueBy (when its receipts were due, missingDueDay) }), whose missing
// receipts can still be entered.
export function closingOf(today, { receiptDue = {}, validationDay = 1 } = {}) {
  const month = String(today).slice(0, 7);
  const dueBy = receiptDueDay(month, receiptDue);
  const prevMonth = addMonths(month, -1);
  const until = validationDate(prevMonth, validationDay);
  return {
    month, dueBy, daysLeft: daysLeftUntil(today, dueBy),
    prev: inValidationWindow(today, validationDay)
      ? { month: prevMonth, until, safe: dayBefore(until), dueBy: missingDueDay(prevMonth, receiptDue, validationDay) } : null,
  };
}

// Two spellings of one person ("DOE John", "John DOE"): the same key (lib/vdoc/service.js samePerson).
export const nameKey = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[\s.,'-]+/).filter(Boolean).sort().join(' ');

// When a PO in approval started waiting for its approver: VDoc's history (the previous level's decision, read on its
// page), else the user's own task on it, else the PO's date (`approx`: since it was created, not since its turn came).
export function waitingSince(order, life, approval = null) {
  const since = life?.byId?.approval?.since?.ts || null;
  if (since) return { ts: since, approx: false };
  const task = Date.parse(approval?.task?.since || '') || null;
  if (task) return { ts: task, approx: false };
  const day = isoDay(order?.raw?.creationDate) || isoDay(order?.createdAt) || isoDay(order?.date);
  return day ? { ts: new Date(`${day}T00:00:00`).getTime(), approx: true } : { ts: null, approx: true };
}

// The POs in approval (`entries`: [{ order, life, owner, approval? }]) by approver: [{ key, name, pos: [{ ...entry,
// since, approx, days, level, of }], oldest (days), amount }], the longest wait first, then the most POs. A PO waiting for
// two people is under each; one VDoc does not say about is under key '' (name '').
export function approvalsOf(entries, { now = Date.now() } = {}) {
  const groups = new Map();
  for (const e of entries || []) {
    if (e?.life?.phase !== 'approval') continue;
    const step = e.life.byId?.approval || {};
    const { ts, approx } = waitingSince(e.order, e.life, e.approval);
    const item = {
      ...e, since: ts, approx, days: ts ? Math.max(0, Math.floor((now - ts) / DAY_MS)) : null, level: step.level || null, of: step.of || null,
    };
    const names = (e.life.who || []).filter(Boolean);
    for (const name of names.length ? names : ['']) {
      const key = nameKey(name);
      const g = groups.get(key) || { key, name: String(name).trim(), pos: [], amount: 0 };
      if (!g.pos.some((x) => x.order === e.order)) {
        g.pos.push(item);
        g.amount = cents(g.amount + (Number(e.order?.amount) || 0));
      }
      groups.set(key, g);
    }
  }
  const older = (a, b) => (a.since ?? Infinity) - (b.since ?? Infinity) || String(a.order?.number).localeCompare(String(b.order?.number));
  return [...groups.values()].map((g) => {
    const pos = g.pos.sort(older);
    return { ...g, pos, oldest: pos[0]?.days ?? null };
  }).sort((a, b) => (!a.key) - (!b.key) || (b.oldest ?? -1) - (a.oldest ?? -1) || b.pos.length - a.pos.length || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------- the receipt calendar

// Where one PO's month `ym` stands, for the calendar: 'received' (`day`: its last receipt then, when known), 'notRequired',
// 'missing' (no receipt, and one was expected: `open` while it can still be entered), 'notStarted' (before its period or
// its approval), 'after' (after its period), 'unknown' (PO Boost never saw that month), or for this month 'current' (to
// do) unless received or marked not required already. `entry`: its receipt months (lib/receipt-months.js); `life`: its
// lifecycle (the period it used: life.hint.params); `validationDay`: finance's.
export function monthCell({ order, entry = null, life = null, ym, today, validationDay = 1 }) {
  const month = String(today).slice(0, 7);
  const p = life?.hint?.params || {};
  const start = ymOf(p.start);
  const end = ymOf(p.end);
  const approved = ymOf(isoDay(order?.raw?.dateValidation) || isoDay(order?.date));
  const last = isoDay(order?.raw?.dateReception);
  const lastYm = (Number(order?.received) || 0) > 0 ? ymOf(last) : '';
  const status = monthStatus(entry, ym);
  if (lastYm === ym || status === 'received') return { ym, kind: 'received', day: entry?.got?.[ym]?.day || (lastYm === ym ? last : '') };
  if (status === 'notRequired' || (ym === month && life?.month === 'notRequired')) return { ym, kind: 'notRequired' };
  if ((start && ym < start) || (approved && ym < approved)) return { ym, kind: 'notStarted' };
  if (end && ym > end) return { ym, kind: 'after' };
  if (ym === month) return { ym, kind: 'current' };
  if (status === 'none' || (lastYm ? lastYm < ym : !((Number(order?.received) || 0) > 0))) {
    const open = ym === addMonths(month, -1) && inValidationWindow(today, validationDay);
    return { ym, kind: 'missing', ...(open ? { open: true } : {}) };
  }
  return { ym, kind: 'unknown' };
}

// The first month a PO's row shows: its period's start (or its approval), this month at the latest.
export function calendarStart({ order, life, today }) {
  const month = String(today).slice(0, 7);
  const first = ymOf(life?.hint?.params?.start) || ymOf(isoDay(order?.raw?.dateValidation) || isoDay(order?.date)) || month;
  return first < month ? first : month;
}

// A row's person as shown (an owner's name is '' when it is the code itself, lib/owner.js).
const who = (e) => String(e.owner?.name || e.owner?.login || '');

// The calendar of `entries` ([{ order, life, owner, entry (its receipt months) }], the active POs): `months` (columns,
// the oldest first, from the earliest start to this month, CALENDAR_MONTHS at most) and `rows` [{ ...entry, cells }]
// (one cell per column: null before the PO's own start), by person then PO number. `counts`: cells of each kind.
export function calendarOf(entries, { today, validationDay = 1, cap = CALENDAR_MONTHS } = {}) {
  const month = String(today).slice(0, 7);
  const floor = addMonths(month, -(cap - 1));
  // Never a PO received automatically by Talentia when invoiced (1.78): nothing to receive by hand.
  const list = (entries || []).filter((e) => e?.order && stageOf(e.life) === 'active' && !e.life?.auto);
  const starts = list.map((e) => {
    const s = calendarStart({ order: e.order, life: e.life, today });
    return s < floor ? floor : s;
  });
  const first = starts.length ? starts.reduce((a, b) => (a < b ? a : b)) : month;
  const months = [];
  for (let ym = first; ym <= month; ym = addMonths(ym, 1)) months.push(ym);
  const counts = {};
  const rows = list.map((e, i) => {
    const cells = months.map((ym) => {
      if (ym < starts[i]) return null;
      const cell = monthCell({ order: e.order, entry: e.entry || null, life: e.life, ym, today, validationDay });
      counts[cell.kind] = (counts[cell.kind] || 0) + 1;
      return cell;
    });
    return { ...e, cells };
  }).sort((a, b) => who(a).localeCompare(who(b)) || String(a.order.number).localeCompare(String(b.order.number), 'en', { numeric: true }));
  return { months, rows, counts };
}
