// Home's monitoring cards (1.66, lib/roles.js): what a user who follows everyone's purchase orders sees first, from what
// Home already has (Talentia's lists as last read, VDoc as asked, the ledger): nothing more is read for it.
//   monitorFigures  the month being closed across people (lib/team.js boardOf, closingOf: Home's rule for a receipt to do)
//                   and the POs in approval waiting longest (lib/team.js approvalsOf)
//   dormantOf       the dormant commitments (lib/insights.js dormantList), everyone's
// Pure.
import { boardOf, closingOf, approvalsOf } from './team.js';
import { ledgerOf } from './ledger.js';
import { inScope } from './companies.js';
import { factsOf, dormantList, FINANCE_DEFAULTS } from './insights.js';

export const HOME_PEOPLE = 5;
export const HOME_WAITS = 5;

// What the cards say of `entries` [{ order, life, owner, approval }] (every PO Talentia's lists show, with its lifecycle,
// its owner, lib/owner.js, and what VDoc said of it) on `today`:
//   month    the month being closed (closingOf): { month, dueBy, daysLeft, prev }
//   totals   its receipts: `done` (received this month or marked not required), `todo` (due, late, last month's
//            missing), `all` (both), `late` (late or missing), `progress` (done of all; null when the month asks none)
//   behind   the people most behind, `people` at most: those with receipts late first, then the most to do; POs whose
//            owner is not known last ({ key, login, name, todo, late })
//   waits    the POs in approval waiting longest, `waits` at most ({ order, approver ('' when VDoc did not say), days,
//            approx: counted from the PO's creation }); `waiting`: how many are in approval
export function monitorFigures(entries, { today, now = Date.now(), receiptDue = {}, validationDay = 1, people = HOME_PEOPLE, waits = HOME_WAITS } = {}) {
  const board = boardOf(entries);
  const c = board.totals;
  const done = c.done + c.notRequired;
  const behind = board.people.filter((p) => p.todo > 0)
    .map((p) => ({ key: p.key, login: p.login, name: p.name, todo: p.todo, late: p.late + p.missing }))
    .sort((a, b) => b.late - a.late || b.todo - a.todo || (!a.key) - (!b.key) || (a.name || a.key).localeCompare(b.name || b.key))
    .slice(0, people);
  // A PO waiting for two people is in both groups: listed once, under the first.
  const seen = new Set();
  const all = [];
  for (const g of approvalsOf(entries, { now })) {
    for (const p of g.pos) {
      if (seen.has(p.order)) continue;
      seen.add(p.order);
      all.push({ order: p.order, approver: g.name, days: p.days, approx: p.approx, since: p.since });
    }
  }
  all.sort((a, b) => (a.since ?? Infinity) - (b.since ?? Infinity) || String(a.order?.number).localeCompare(String(b.order?.number), 'en', { numeric: true }));
  return {
    month: closingOf(today, { receiptDue, validationDay }),
    totals: { done, todo: c.todo, all: done + c.todo, late: c.late + c.missing, progress: c.progress },
    behind,
    waits: all.slice(0, waits),
    waiting: all.length,
  };
}

// The dormant commitments of `company` ('' = all) in the ledger (lib/ledger.js), everyone's, on `today`: approved POs with
// money left and nothing received for `months` months or more. { count, amount, months }.
export function dormantOf(ledger, { company = '', today, months = FINANCE_DEFAULTS.dormantMonths } = {}) {
  const facts = Object.values(ledgerOf(ledger)).filter((e) => e && typeof e === 'object' && inScope(company, e.company)).map(factsOf)
    .filter((f) => f.state !== 'gone' && f.state !== 'other');
  const d = dormantList(facts, { today, months });
  return { count: d.count, amount: d.amount, months: d.months };
}
