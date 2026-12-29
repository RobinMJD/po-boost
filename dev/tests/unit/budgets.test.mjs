import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { budgetLineOf, budgetLinesOf, readBudgetLines, projection, departmentForecast } from '../../../extension/lib/budgets.js';
import { factsOf } from '../../../extension/lib/insights.js';
import { drillMeasure } from '../../../extension/ui/po-drill.js';

const DAY = 864e5;
const NOW = Date.parse('2026-11-27T12:00:00');
const TODAY = '2026-11-27';
// A PO as the ledger keeps it (lib/ledger.js), read as lib/insights.js does.
const fact = (number, extra = {}) => factsOf({
  company: '999001', number: String(number), date: '2026-03-10', status: '2', amount: 1000, received: 0,
  supplierCode: 'F1', supplierName: 'NORTHWIND IT', department: 'TEST-ENTITY', costCenter: 'CC-TEST', project: 'PRJ-TEST', nature: 'AUTRE', ...extra,
});
const facts = [
  fact(1, { amount: 6000, received: 2500 }), // approved, partly received
  fact(2, { amount: 2000, received: 2000, date: '2026-05-01' }), // approved, received in full
  fact(3, { amount: 1500, status: '8', date: '2026-11-01' }), // awaiting approval
  fact(4, { amount: 700, status: '0' }), // being entered: never counts
  fact(5, { amount: 900, status: '8', goneAt: NOW - DAY }), // left before approval: never counts
  fact(6, { amount: 5000, costCenter: 'CC-TEST-99', supplierCode: 'F2' }), // another cost center and supplier
  fact(7, { amount: 4000, date: '2025-12-31' }), // the year before
];

describe('budgets: what earlier versions kept', () => {
  it('reads its own lines strictly, and a backup\'s, refusing a damaged one', () => {
    const ok = { id: 'b_1', name: ' Digital  2026 ', fy: 2026, amount: 1000.555, dim: 'costCenter', values: ['CC-TEST', 'CC-TEST'] };
    const [line] = budgetLinesOf({ v: 1, lines: [ok, { ...ok, name: 'twice' }, { id: 'b_2', name: 'no amount', fy: 2026 }] });
    assert.deepEqual([line.name, line.amount, line.values, line.pending], ['Digital 2026', 1000.56, ['CC-TEST'], false]);
    const fail = (where) => { throw new Error(`line ${where.index}`); };
    assert.equal(readBudgetLines([ok], { fail }).length, 1);
    assert.throws(() => readBudgetLines([ok, { name: 'x' }], { fail }), /line 2/);
  });
});

describe('budgets: year-end forecast (1.66)', () => {
  it('projects at the current pace: received ÷ time gone, plus the commitments beyond it; never less than committed', () => {
    assert.deepEqual(projection({ committed: 3000, received: 2400, timeShare: 0.5 }), { projection: 4800, pace: 4800, beyond: 0, paceShare: 0.5 }, 'spending runs ahead');
    assert.deepEqual(projection({ committed: 10000, received: 4000, timeShare: 0.5 }), { projection: 10000, pace: 8000, beyond: 2000, paceShare: 0.5 },
      'a year\'s PO ordered at once: what it commits');
    assert.equal(projection({ committed: 1000, received: 500, timeShare: 0.01 }).projection, 6000, 'the first month counts in full');
    assert.equal(projection({ committed: 7000, received: 6000, timeShare: 1 }).projection, 7000, 'the year over: what is committed');
  });

  it('each department\'s, against the lines naming it alone', () => {
    const dept = budgetLineOf({ name: 'Digital', fy: 2026, amount: 15000, dim: 'department', values: ['TEST-ENTITY'] });
    const both = budgetLineOf({ name: 'Two', fy: 2026, amount: 1, dim: 'department', values: ['TEST-ENTITY', 'IT_INFRA'] });
    const [d] = departmentForecast(facts, { fyStart: 1, today: TODAY, lines: [dept, both], alertPct: 90 });
    assert.deepEqual([d.key, d.committed, d.received, d.projection, d.budget, d.risk, d.facts.length], ['TEST-ENTITY', 14500, 4500, 14500, 15000, 'alert', 4],
      'approved and awaiting approval this fiscal year; a line naming two departments is neither\'s');
    assert.equal(departmentForecast(facts, { fyStart: 1, today: TODAY })[0].risk, null, 'no budget: no risk said');
  });

  it('leaves out what a closed PO released, in the figure as in its drill-down (1.100)', () => {
    const closed = fact(8, { amount: 10000, received: 2000, status: '3' });
    const line = budgetLineOf({ name: 'Digital', fy: 2026, amount: 6000, dim: 'department', values: ['TEST-ENTITY'] });
    const [d] = departmentForecast([closed, fact(9, { amount: 3000 })], { fyStart: 1, today: TODAY, lines: [line], alertPct: 90 });
    assert.deepEqual([closed.released, d.committed, d.risk], [8000, 5000, 'ok']);
    assert.equal(drillMeasure('committed').value(closed), 2000);
  });
});
