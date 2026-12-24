// extension/lib/entities.js (1.66): a supplier's POs across years, the department scorecards, and their exports.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  entityFacts, supplierStats, suppliersOf, departmentsOf, departmentScorecards, departmentDetail, scorecardTable, supplierTables,
} from '../../../extension/lib/entities.js';

const TODAY = '2026-11-27';
// A ledger entry (lib/ledger.js ledgerValues) of company 999001.
const entry = (number, extra = {}) => ({
  company: '999001', number: String(number), description: `Support ${number}`, supplierCode: 'F1', supplierName: 'NORTHWIND IT', department: 'TEST-ENTITY',
  nature: 'AUTRE', costCenter: '', project: '', requester: 'jdoe', createdBy: 'JDOE', mine: true, date: '2026-03-01', realizationDate: '', approvedOn: '',
  amount: 1000, received: 0, invoiced: 0, status: '2', closed: false, blocked: false, lastReceipt: '', firstReceipt: '', lastReceiptBy: '', listedAs: '', closedOn: '',
  firstSeen: 1, lastSeen: 1, goneAt: null, ...extra,
});
const ledger = (...list) => ({ v: 1, pos: Object.fromEntries(list.map((e) => [`${e.company}|${e.number}`, e])) });
const STORED = ledger(
  entry(1, { approvedOn: '2026-03-05', amount: 1200, received: 600, firstReceipt: '2026-04-05', lastReceipt: '2026-10-20' }),
  entry(2, { date: '2026-06-01', approvedOn: '2026-06-03', received: 500, firstReceipt: '2026-08-01', lastReceipt: '2026-11-02', mine: false }),
  // Received in full last year, as Talentia's full list says it.
  entry(3, { date: '2025-04-10', approvedOn: '2025-04-12', amount: 800, received: 800, status: '3', listedAs: 'received', firstReceipt: '2025-05-12', lastReceipt: '2025-05-12', department: 'FINANCE' }),
  entry(4, { date: '2026-11-07', status: '8', amount: 400, supplierCode: 'F2', supplierName: 'CONTOSO SECURITY' }),
  entry(5, { date: '2026-02-01', approvedOn: '2026-02-03', amount: 900, supplierCode: 'F3', supplierName: 'FABRIKAM', department: 'FINANCE', mine: false }),
  // Closed in 2023 with 200 never received; nothing in 2024.
  entry(6, { date: '2023-02-01', approvedOn: '2023-02-10', amount: 500, received: 300, closed: true, listedAs: 'closed', closedOn: '2023-06-30', lastReceipt: '2023-03-10', department: 'FINANCE' }),
  entry(7, { date: '2024-05-01', approvedOn: '2024-05-02', amount: 100, received: 100, status: '3', listedAs: 'received', supplierCode: 'F4', supplierName: 'ADATUM CONSULTING', department: 'LEGAL' }),
  // Refused before approval: not counted.
  entry(8, { status: '8', goneAt: 5 }),
);
const PERIODS = { '999001|1': { start: '2026-01-01', end: '2026-12-31', at: 1 }, '999001|2': { start: '2026-07-01', end: '2027-06-30', at: 1 } };

describe('supplier page', () => {
  it('counts a supplier\'s POs per fiscal year, every year from its first, closed ones of past years included', () => {
    const s = supplierStats(entityFacts(STORED, { company: '999001' }), { code: 'F1', today: TODAY, fyStart: 1 });
    assert.equal(s.name, 'NORTHWIND IT');
    assert.equal(s.count, 4);
    assert.deepEqual(s.years.map((y) => [y.first, y.count, y.ordered, y.released, y.current]),
      [[2023, 1, 500, 200, false], [2024, 0, 0, 0, false], [2025, 1, 800, 0, false], [2026, 2, 2200, 0, true]]);
    assert.deepEqual([s.totals.ordered, s.fy.totals.ordered, s.totals.toReceive, s.first, s.last], [3500, 2200, 1100, '2023-02-01', '2026-06-01']);
    assert.deepEqual([s.open.map((f) => f.number), s.ended.map((f) => f.number)], [['2', '1'], ['3', '6']]);
    assert.deepEqual([s.lead.approval.median, s.lead.approval.count, s.lead.receipt.count], [3, 4, 4]);
    assert.deepEqual(s.departments.map((g) => [g.key, g.total]), [['TEST-ENTITY', 2200], ['FINANCE', 1300]]);
  });

  it('keeps to the user\'s POs in the Mine scope; a supplier without PO has nothing; a fiscal year starting in July names its rows', () => {
    const mine = supplierStats(entityFacts(STORED, { company: '999001', scope: 'mine' }), { code: 'F1', today: TODAY });
    assert.equal(mine.count, 3);
    const none = supplierStats(entityFacts(STORED), { code: 'F9', today: TODAY });
    assert.deepEqual([none.count, none.years, none.name], [0, [], 'F9']);
    const july = supplierStats(entityFacts(STORED), { code: 'F1', today: TODAY, fyStart: 7 });
    assert.deepEqual(july.years.map((y) => [y.first, y.count]), [[2022, 1], [2023, 0], [2024, 1], [2025, 2], [2026, 0]]);
    const [years, pos] = supplierTables(july, { yearName: (y) => `FY${y.first}` });
    assert.deepEqual(years.rows[0].slice(0, 3), ['FY2022', 1, 500]);
    assert.deepEqual([years.total[1], years.total[2], pos.rows.length], [4, 3500, 4]);
  });

  it('lists the suppliers and departments quick search finds, most POs first', () => {
    const facts = entityFacts(STORED);
    assert.deepEqual(suppliersOf(facts).map((s) => [s.code, s.name, s.count]), [['F1', 'NORTHWIND IT', 4], ['F4', 'ADATUM CONSULTING', 1], ['F2', 'CONTOSO SECURITY', 1], ['F3', 'FABRIKAM', 1]]);
    assert.deepEqual(departmentsOf(facts).map((d) => [d.code, d.count]), [['FINANCE', 3], ['TEST-ENTITY', 3], ['LEGAL', 1]]);
    const two = entityFacts(ledger(entry(1), entry(2, { company: '999002' })));
    assert.deepEqual([suppliersOf(two)[0].count, [...suppliersOf(two)[0].companies].sort()], [2, ['999001', '999002']], 'the page opens on every company counted (1.93.1)');
  });
});

describe('department scorecards', () => {
  // A budget line of a department (its rule) and one with a PO of it (1.93); one of neither, one without an amount: not said.
  const use = (name, share, extra = {}) => ({ line: { id: name, name, rule: null }, base: 1000, share, level: 'ok', pos: [], ...extra });
  const budgets = [use('Finance PO', 0.4, { pos: [{ fact: { department: 'FINANCE' } }] }), use('Finance 2026', 0.9, { line: { id: 'b1', name: 'Finance 2026', rule: { dim: 'department', values: ['FINANCE'] } }, level: 'alert' }),
    use('Legal', 0.5, { pos: [{ fact: { department: 'LEGAL' } }] }), use('No amount', null, { base: null, pos: [{ fact: { department: 'FINANCE' } }] })];
  const months = new Map([['999001|1', 'due'], ['999001|2', 'received'], ['999001|5', 'missing']]);
  const options = { today: TODAY, fyStart: 1, periods: PERIODS, months, budgets };

  it('scores each department of the period: ordered, received against time, this month\'s receipts, approvals, dormant, budgets', () => {
    const { rows } = departmentScorecards(entityFacts(STORED), options);
    assert.deepEqual(rows.map((r) => r.key), ['TEST-ENTITY', 'FINANCE'], 'largest ordered first; LEGAL has nothing this year');
    const [it, fin] = rows;
    assert.deepEqual([it.count, it.totals.ordered, it.totals.approval], [3, 2200, 400]);
    assert.equal(it.pace.count, 2);
    assert.equal(it.pace.status, 'behind', '50 % received with about 68 % of the time gone');
    assert.ok(Math.abs(it.pace.timeShare - 0.679) < 0.01);
    assert.deepEqual(it.pace.items.map((i) => [i.fact.number, i.pace.status]), [['1', 'behind'], ['2', 'onPace']], 'the furthest behind first');
    assert.deepEqual([it.receipts.known, it.receipts.due, it.receipts.received, it.receipts.missing], [true, 1, 1, 0]);
    assert.deepEqual([it.approvals.count, it.approvals.amount, it.approvals.oldest], [1, 400, 20]);
    assert.equal(it.dormant.count, 0);
    assert.deepEqual([fin.count, fin.totals.ordered, fin.receipts.due, fin.receipts.missing], [1, 900, 1, 1], 'missing is due too');
    assert.deepEqual([fin.dormant.count, fin.dormant.amount], [1, 900]);
    assert.deepEqual(fin.budgets.map((u) => [u.line.name, u.level]), [['Finance 2026', 'alert'], ['Finance PO', 'ok']]);
    assert.deepEqual(it.budgets, []);
    assert.equal(fin.pace.status, 'none', 'no period known for its open PO');
  });

  it('does not know this month\'s receipts signed out, and keeps to the period chosen', () => {
    const { rows } = departmentScorecards(entityFacts(STORED), { ...options, months: null, period: 'all' });
    assert.deepEqual(rows.map((r) => r.key), ['FINANCE', 'TEST-ENTITY', 'LEGAL']);
    assert.equal(rows[0].receipts.known, false);
    const table = scorecardTable(rows, { paceText: (r) => r.pace.status });
    assert.deepEqual(table.rows[1].slice(0, 3), ['TEST-ENTITY', 3, 2200]);
    assert.deepEqual([table.rows[1][7], table.rows[1][8], table.rows[1][12], table.rows[1][13]], ['behind', '', 1, 20]);
    assert.deepEqual([table.total[1], table.total[2], table.total[8]], [7, 4500, ''], 'receipts not known: no total');
  });

  it('details a department: its top suppliers and its people over the period', () => {
    const d = departmentDetail(entityFacts(STORED), 'TEST-ENTITY', { ...options, ownerOf: (f) => (f.number === '2' ? 'asmith' : f.requester) });
    assert.deepEqual(d.suppliers.map((g) => [g.label, g.total]), [['NORTHWIND IT', 2200], ['CONTOSO SECURITY', 400]]);
    assert.deepEqual(d.people.map((p) => [p.label, p.count, p.total]), [['jdoe', 2, 1600], ['asmith', 1, 1000]]);
    const legal = departmentDetail(entityFacts(STORED), 'LEGAL', options);
    assert.deepEqual([legal.count, legal.facts.length, legal.suppliers], [0, 1, []], 'nothing this year, its POs still there');
    assert.equal(departmentDetail(entityFacts(STORED), 'NOPE', options), null);
  });
});
