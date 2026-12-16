import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  recordVdocBudgets, vdocBudgetsOf, compactVdocBudgets, budgetLineOf, budgetLinesOf, withBudgetLine, lineYear, budgetUse, budgetAlerts,
  budgetImpact, budgetLinesForFile, readBudgetLines, planBudgetLines, BUDGET_LIMITS, projection, budgetForecast, departmentForecast,
} from '../../../extension/lib/budgets.js';
import { factsOf } from '../../../extension/lib/insights.js';
import { planImport, applyImport, buildBackup, toJsonText, ImportError } from '../../../extension/lib/backup.js';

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
  fact(6, { amount: 5000, costCenter: 'CC-TEST-99', supplierCode: 'F2' }), // another cost centre and supplier
  fact(7, { amount: 4000, date: '2025-12-31' }), // the year before
];
const line = (extra = {}) => budgetLineOf({ id: 'b_digital', name: 'Digital 2026', fy: 2026, amount: 10000, dim: 'costCenter', values: ['CC-TEST'], pending: false, ...extra });
const options = { fyStart: 1, today: TODAY, alertPct: 90 };

describe('budgets: VDoc\'s figures', () => {
  const doc = (po, used = 62.5, { date = '20/11/2026', company = '999001 - ACME DIGITAL', budget = 120000 } = {}) => ({
    poNumber: po,
    details: { date, company },
    budget: {
      global: [{ name: 'CC-TEST - TEST ENTITY SERVICES', budget, committed: 75000, usedPct: used, available: 45000 }],
      categories: [{ name: 'Honoraires', budget: 50000, committed: 48000, usedPct: 96, available: 2000 }, { name: '', budget: 1 }, { name: 'No figure', budget: null }],
    },
  });

  it('keeps the latest figures VDoc showed per budget; the same again the same day writes nothing', () => {
    const first = recordVdocBudgets(null, doc('90100'), NOW);
    assert.deepEqual(Object.keys(first.rows), ['999001|2026|global|CC-TEST - TEST ENTITY SERVICES', '999001|2026|category|Honoraires'], 'a row with no name or no budget is left out');
    assert.deepEqual([first.rows['999001|2026|category|Honoraires'].company, first.rows['999001|2026|category|Honoraires'].companyName], ['999001', 'ACME DIGITAL']);
    assert.equal(recordVdocBudgets(first, doc('90100'), NOW + 3600e3), null);
    const later = recordVdocBudgets(first, doc('96001', 70), NOW + 3600e3);
    assert.deepEqual([later.rows['999001|2026|global|CC-TEST - TEST ENTITY SERVICES'].usedPct, later.rows['999001|2026|global|CC-TEST - TEST ENTITY SERVICES'].po], [70, '96001']);
    assert.equal(recordVdocBudgets(first, doc('90100'), NOW + 2 * DAY).rows['999001|2026|category|Honoraires'].at, NOW + 2 * DAY, 'seen again a day later: its date moves');
    assert.equal(recordVdocBudgets(null, { poNumber: '1', details: { date: '20/11/2026' }, budget: { global: [], categories: [] } }, NOW), null);
    assert.deepEqual(vdocBudgetsOf(later).map((r) => r.name), ['Honoraires', 'CC-TEST - TEST ENTITY SERVICES'], 'most used first');
  });

  it('a PO\'s page shows its company\'s budget for the year of its date: each year and company kept apart, the latest year first', () => {
    // Observed: the same cost centre's budget differs on POs of 2024, 2025 and 2026, and between companies.
    let stored = recordVdocBudgets(null, doc('96101', 94), NOW);
    stored = recordVdocBudgets(stored, doc('91509', 67, { date: '01/05/2025', budget: 150000 }), NOW);
    stored = recordVdocBudgets(stored, doc('91221', 0, { date: '01/11/2024', company: '999000 - ACME SAS', budget: 130000 }), NOW);
    const globals = vdocBudgetsOf(stored).filter((r) => r.kind === 'global').map((r) => [r.year, r.company, r.usedPct, r.po]);
    assert.deepEqual(globals, [[2026, '999001', 94, '96101'], [2025, '999001', 67, '91509'], [2024, '999000', 0, '91221']], 'an older PO read last leaves 2026 as it was');
    assert.equal(recordVdocBudgets(null, doc('9480', 50, { date: '' }), NOW), null, 'no date on the page: its year would be a guess');
    const before = { v: 1, rows: { 'global|CC-TEST - TEST ENTITY SERVICES': { kind: 'global', name: 'CC-TEST - TEST ENTITY SERVICES', budget: 1, committed: 0, at: NOW } } };
    assert.deepEqual(vdocBudgetsOf(before), [], 'kept by an earlier version without its year: left out');
    assert.deepEqual(compactVdocBudgets(before, NOW), { v: 2, rows: {} });
    assert.deepEqual(Object.keys(recordVdocBudgets(before, doc('96101'), NOW).rows).length, 2, 'not mixed with them');
  });

  it('forgets a budget not seen for over a year', () => {
    const stored = recordVdocBudgets(null, doc('90100'), NOW - 401 * DAY);
    const kept = compactVdocBudgets(recordVdocBudgets(stored, { poNumber: '2', details: { date: '01/02/2026', company: '999001 - X' }, budget: { global: [{ name: 'PRJ-TEST', budget: 10 }] } }, NOW), NOW);
    assert.deepEqual(Object.keys(kept.rows), ['999001|2026|global|PRJ-TEST']);
    assert.equal(compactVdocBudgets(kept, NOW), kept, 'nothing to forget: the same object');
  });
});

describe('budgets: lines', () => {
  it('reads a line strictly: a name, a fiscal year, an amount above zero, and the codes it covers', () => {
    assert.deepEqual(line(), { id: 'b_digital', name: 'Digital 2026', fy: 2026, amount: 10000, dim: 'costCenter', values: ['CC-TEST'], pending: false, at: 0 });
    assert.equal(budgetLineOf({ name: '  ', fy: 2026, amount: 1 }), null);
    assert.equal(budgetLineOf({ name: 'x', fy: 26, amount: 1 }), null);
    assert.equal(budgetLineOf({ name: 'x', fy: 2026, amount: 0 }), null);
    assert.equal(budgetLineOf({ name: 'x', fy: 2026, amount: 1, dim: 'supplier', values: [] }), null, 'a kind of PO with none of it chosen');
    const odd = budgetLineOf({ id: '<b>', name: ' Two   spaces ', fy: '2026', amount: '1200.555', dim: 'bogus', values: ['x'] });
    assert.deepEqual([odd.name, odd.amount, odd.dim, odd.values, /^b_[0-9a-f]{16}$/.test(odd.id)], ['Two spaces', 1200.56, 'all', [], true]);
  });

  it('adds, changes and removes a line by its id', () => {
    let stored = withBudgetLine(null, line(), { now: NOW });
    stored = withBudgetLine(stored, { name: 'Projects', fy: 2026, amount: 5000, dim: 'project', values: ['PRJ-TEST', 'PRJ-TEST'] }, { now: NOW });
    assert.deepEqual(budgetLinesOf(stored).map((l) => [l.name, l.values, l.at]), [['Digital 2026', ['CC-TEST'], NOW], ['Projects', ['PRJ-TEST'], NOW]]);
    stored = withBudgetLine(stored, { ...line(), amount: 12000 }, { now: NOW + 1 });
    assert.deepEqual(budgetLinesOf(stored).map((l) => [l.name, l.amount]), [['Projects', 5000], ['Digital 2026', 12000]]);
    stored = withBudgetLine(stored, null, { id: 'b_digital' });
    assert.deepEqual(budgetLinesOf(stored).map((l) => l.name), ['Projects']);
  });

  it('a line uses what approved POs of its fiscal year commit, and those awaiting approval when it says so', () => {
    const use = budgetUse(line(), facts, options);
    assert.deepEqual([use.ordered, use.pending, use.used, use.remaining, use.count, use.level], [8000, 1500, 8000, 2000, 2, 'ok']);
    assert.deepEqual([use.year.from, use.year.to], ['2026-01-01', '2026-12-31']);
    const withPending = budgetUse(line({ pending: true }), facts, options);
    assert.deepEqual([withPending.used, withPending.count, withPending.level], [9500, 3, 'alert']);
    assert.equal(budgetUse(line({ pending: true, amount: 9000 }), facts, options).level, 'over');
    assert.equal(budgetUse(line({ amount: 8000 }), facts, options).level, 'alert', 'exactly 100 %: not over yet');
    assert.equal(budgetUse(line(), facts, { ...options, alertPct: 80 }).level, 'alert', 'the alert level is the user\'s');
    assert.equal(budgetUse(line({ dim: 'all' }), facts, options).ordered, 13000, 'every PO of the year');
    assert.equal(budgetUse(line({ dim: 'supplier', values: ['F2'] }), facts, options).ordered, 5000, 'a supplier by its code');
    assert.equal(budgetUse(line({ fy: 2025 }), facts, options).ordered, 4000);
    // Exactly at the alert level (1.64.1): 570 of 1,000 is 57 %, though 570 / 1000 * 100 is 56.99999999999999.
    const exact = { ...options, alertPct: 57 };
    assert.equal(budgetUse(line({ dim: 'all', fy: 2024, amount: 1000 }), [fact(9, { amount: 570, date: '2024-05-01' })], exact).level, 'alert');
    assert.equal(budgetUse(line({ dim: 'all', fy: 2024, amount: 1000 }), [fact(9, { amount: 569.99, date: '2024-05-01' })], exact).level, 'ok');
    const po = { supplier: 'F1', amount: 570, date: '2024-05-01' };
    assert.equal(budgetImpact([line({ dim: 'all', fy: 2024, amount: 1000 })], [], po, exact)[0]?.level, 'alert', 'a PO about to be sent too');
  });

  it('a fiscal year starting in April runs to March, and says how much of it is gone', () => {
    const use = budgetUse(line({ dim: 'all' }), facts, { ...options, fyStart: 4 });
    assert.deepEqual([use.year.from, use.year.to, use.ordered], ['2026-04-01', '2027-03-31', 2000], 'March 2026 belongs to the year before');
    assert.ok(Math.abs(lineYear(line(), 1, '2026-07-02').timeShare - 0.5) < 0.01);
    assert.deepEqual([lineYear(line(), 1, '2025-06-01').timeShare, lineYear(line(), 1, '2027-06-01').timeShare], [0, 1]);
  });

  it('alerts on the lines at the alert level or over, most used first', () => {
    const lines = [line(), line({ id: 'b_2', name: 'Tight', amount: 8200 }), line({ id: 'b_3', name: 'Over', amount: 7000 })];
    assert.deepEqual(budgetAlerts(lines, facts, options).map((u) => [u.line.name, u.level]), [['Over', 'over'], ['Tight', 'alert']]);
  });

  it('says which lines a PO about to be sent takes to the alert level or over, and none it does not cover', () => {
    const po = { supplier: 'F1', department: 'TEST-ENTITY', costCenter: 'CC-TEST', project: 'PRJ-TEST', nature: 'AUTRE', amount: 1000, date: TODAY };
    const [hit] = budgetImpact([line()], facts, po, options);
    assert.deepEqual([hit.after, hit.level, hit.before.used], [9000, 'alert', 8000]);
    assert.equal(budgetImpact([line({ pending: true })], facts, po, options)[0].level, 'over', 'with the POs awaiting approval');
    assert.deepEqual(budgetImpact([line()], facts, { ...po, amount: 500 }, options), [], 'still under the alert level');
    assert.deepEqual(budgetImpact([line()], facts, { ...po, costCenter: 'CC-TEST-99' }, options), [], 'another cost centre');
    assert.deepEqual(budgetImpact([line({ fy: 2025 })], facts, po, options), [], 'another fiscal year');
  });
});

describe('budgets: backups', () => {
  const fail = (where) => { throw new ImportError('damaged', where); };

  it('carry the lines without ids; a line of the same name and year already here is kept as it is', () => {
    const stored = withBudgetLine(withBudgetLine(null, line(), { now: NOW }), { name: 'Projects', fy: 2026, amount: 5000 }, { now: NOW });
    const file = budgetLinesForFile(stored);
    assert.deepEqual(file[0], { name: 'Digital 2026', fy: 2026, amount: 10000, dim: 'costCenter', values: ['CC-TEST'], pending: false });
    const read = readBudgetLines(JSON.parse(JSON.stringify(file)), { fail });
    const here = withBudgetLine(null, { name: 'DIGITAL 2026', fy: 2026, amount: 1 }, { now: NOW });
    const plan = planBudgetLines(read, here);
    assert.deepEqual([plan.add.map((l) => l.name), plan.present, plan.full], [['Projects'], 1, 0]);
    const crowded = { v: 1, lines: Array.from({ length: BUDGET_LIMITS.lines - 1 }, (_, i) => ({ id: `b${i}`, name: `L${i}`, fy: 2026, amount: 1 })) };
    assert.deepEqual(Object.values(planBudgetLines(read, crowded)).map((v) => (Array.isArray(v) ? v.length : v)), [1, 0, 1], 'no room past 100');
    assert.deepEqual(readBudgetLines(undefined, { fail }), []);
    assert.throws(() => readBudgetLines([{ name: 'x', fy: 2026, amount: -1 }], { fail }), ImportError);
    assert.throws(() => readBudgetLines({ name: 'x' }, { fail }), ImportError);
  });

  it('come back from a backup with new ids, after this browser\'s own', () => {
    const stored = { budgetLines: withBudgetLine(null, line(), { now: NOW }) };
    const file = JSON.parse(toJsonText(buildBackup(stored, { appVersion: '1.22.0', now: NOW }).file));
    const current = { budgetLines: withBudgetLine(null, { name: 'Mine', fy: 2026, amount: 3000 }, { now: NOW }) };
    const plan = planImport(file, current, { language: 'en', now: NOW, unlocked: true });
    assert.deepEqual([plan.inFile.budgets, plan.budgets.add.length], [1, 1]);
    const { updates, added } = applyImport(plan, { templates: new Set(), budgets: true }, current, { now: NOW + 1 });
    const lines = budgetLinesOf(updates.budgetLines);
    assert.deepEqual(lines.map((l) => [l.name, l.at]), [['Mine', NOW], ['Digital 2026', NOW + 1]]);
    assert.notEqual(lines[1].id, 'b_digital');
    assert.equal(added.budgets, 1);
    assert.equal(applyImport(plan, { templates: new Set() }, current, { now: NOW }).updates.budgetLines, undefined, 'not ticked: not imported');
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

  it('a line\'s forecast against its amount, at risk from the alert level; each department\'s against the lines naming it alone', () => {
    const { timeShare } = lineYear(line(), 1, TODAY);
    const plain = budgetForecast(line(), facts, options);
    assert.deepEqual([plain.used, plain.received, plain.pace, plain.projection, plain.risk, plain.share], [8000, 4500, Math.round((4500 / timeShare) * 100) / 100, 8000, 'ok', 0.8],
      'its use kept as budgetUse says it');
    assert.deepEqual(plain.approved.map((f) => f.number), ['1', '2']);
    assert.equal(budgetForecast(line({ pending: true, amount: 9000 }), facts, options).risk, 'over');
    assert.equal(budgetForecast(line({ pending: true, amount: 10500 }), facts, options).risk, 'alert', '9,500 of 10,500: past 90 %');
    const runs = budgetForecast(line({ dim: 'all', amount: 20000 }), [fact(10, { amount: 3000, received: 3000 }), fact(11, { amount: 4000, received: 4000, date: '2026-09-01' })], options);
    assert.equal(runs.projection, Math.round((7000 / timeShare) * 100) / 100, 'received as fast as committed: the pace');
    const dept = budgetLineOf({ name: 'Digital', fy: 2026, amount: 15000, dim: 'department', values: ['TEST-ENTITY'] });
    const both = budgetLineOf({ name: 'Two', fy: 2026, amount: 1, dim: 'department', values: ['TEST-ENTITY', 'IT_INFRA'] });
    const [d] = departmentForecast(facts, { fyStart: 1, today: TODAY, lines: [dept, both], alertPct: 90 });
    assert.deepEqual([d.key, d.committed, d.received, d.projection, d.budget, d.risk, d.facts.length], ['TEST-ENTITY', 14500, 4500, 14500, 15000, 'alert', 4],
      'approved and awaiting approval this fiscal year; a line naming two departments is neither\'s');
    assert.equal(departmentForecast(facts, { fyStart: 1, today: TODAY })[0].risk, null, 'no budget: no risk said');
  });
});
