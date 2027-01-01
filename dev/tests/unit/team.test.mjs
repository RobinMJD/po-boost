// extension/lib/team.js: the Team page's figures (1.66) — the month-end board with Home's rules, the month being closed,
// approvals by approver, the receipt calendar's cells.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { poLifecycle, showOf } from '../../../extension/lib/lifecycle.js';
import { boardOf, boardKind, closingOf, approvalsOf, monthCell, calendarOf, progressOf } from '../../../extension/lib/team.js';
import { setVdocSettings } from '../../../extension/lib/vdoc/settings.js';
import { mockOrganization } from '../../mock-talentia/organization.mjs';

before(() => setVdocSettings(mockOrganization('https://vdoc.example.test').vdoc));
after(() => setVdocSettings(null));

// Made-up POs: approved on `approved`, `received` so far, the last receipt on `last`.
const po = (number, { status = '2', amount = 1000, received = 0, last = '', approved = '2026-09-15', requester = 'asmith', department = 'TEST-ENTITY', desc = 'Made-up services' } = {}) => ({
  number, company: '999001', status, amount, received, description: desc, department, requester, mine: requester === 'jdoe',
  raw: { dateValidation: status === '2' ? approved : '', dateReception: last, receptionBy: last ? requester : '' }, date: approved,
});
const lifeOf = (order, today, { period = null, months = null } = {}) => poLifecycle({ order, today, period: period || false, months, vdoc: 'disabled' });
const owner = (o) => ({ login: o.requester, name: o.requester });
const entry = (o, today, extra) => ({ order: o, life: lifeOf(o, today, extra), owner: owner(o) });

describe('Team: the month-end board', () => {
  const today = '2026-12-09';
  const entries = [
    entry(po('95001', { amount: 1200 }), today),
    entry(po('95002', { amount: 900, received: 300, last: '2026-12-03' }), today),
    entry(po('95003', { amount: 500, received: 100, last: '2026-09-20' }), today, { period: { start: '2026-01-01', end: '2026-10-31' } }),
    entry(po('95004', { requester: 'bdurand', amount: 700 }), today, { months: { nr: { '2026-12': 1 }, got: {}, none: [] } }),
    entry(po('95005', { requester: 'bdurand', status: '8' }), today),
    entry(po('95006', { requester: 'bdurand', amount: 400, department: 'FINANCE' }), today),
    entry(po('95007', { requester: 'cleroy', amount: 2000 }), today, { period: { start: '2027-02-01', end: '2027-06-30' } }),
  ];

  it('counts each person\'s receipts as Home does: to do (due, late, missing), done, not required; the most to do first', () => {
    const board = boardOf(entries);
    const home = entries.filter((e) => showOf(e.life).has('due')).length;
    assert.equal(board.totals.todo, home, 'receipts to do: Home\'s rule');
    assert.deepEqual(board.people.map((p) => [p.key, p.due, p.late, p.missing, p.done, p.notRequired, p.notStarted, p.todo, p.toReceive]), [
      ['asmith', 1, 1, 0, 1, 0, 0, 2, 1600],
      ['bdurand', 1, 0, 0, 0, 1, 0, 1, 400],
      ['cleroy', 0, 0, 0, 0, 0, 1, 0, 0],
    ]);
    assert.equal(board.people[0].progress, 1 / 3);
    assert.equal(board.people[2].progress, null, 'nothing asked this month');
    assert.deepEqual(board.people[1].departments, ['FINANCE', 'TEST-ENTITY']);
    assert.equal(boardKind(entries[4].life), null, 'a PO in approval is not on the board');
    assert.deepEqual(board.departments.map((d) => [d.code, d.people, d.todo, d.done, d.notRequired]), [['TEST-ENTITY', 3, 2, 1, 1], ['FINANCE', 1, 1, 0, 0]]);
    assert.deepEqual({ ...board.totals, progress: Math.round(board.totals.progress * 100) },
      { pos: 6, due: 2, late: 1, missing: 0, done: 1, notRequired: 1, notStarted: 1, blocked: 0, todo: 3, toReceive: 2000, progress: 40 });
    assert.equal(progressOf({ done: 0, notRequired: 0, todo: 0 }), null);
  });

  it('counts last month\'s missing receipts until finance validates it', () => {
    const day = '2026-12-01';
    const missing = entry(po('95010', { approved: '2026-10-10' }), day);
    assert.equal(missing.life.month, 'missing');
    const board = boardOf([missing]);
    assert.equal(board.totals.missing, 1);
    assert.equal(board.totals.todo, 1);
    assert.equal(boardOf([entry(po('95010', { approved: '2026-10-10' }), '2026-12-02')]).totals.missing, 0, 'finance validated it');
  });

  it('keeps one row for a person whose code Talentia cut to 10 characters on some POs (1.93.1)', () => {
    const day = '2026-11-20';
    const cut = entry(po('95011', { requester: 'CHRISTOPHE' }), day);
    const whole = { ...entry(po('95012'), day), owner: { login: 'christophe.martin', name: 'Christophe MARTIN' } };
    const { people, departments } = boardOf([cut, whole]);
    assert.deepEqual(people.map((p) => [p.login, p.name, p.pos]), [['christophe.martin', 'Christophe MARTIN', 2]]);
    assert.equal(departments[0].people, 1);
    // Two whole codes it could be: left as it is.
    const other = { ...entry(po('95013'), day), owner: { login: 'christophe.durand', name: 'Christophe DURAND' } };
    assert.equal(boardOf([cut, whole, other]).people.length, 3);
  });

  it('says the month being closed: its deadline (the fiscal year\'s earlier day in its last month), the days left, last month while it is open', () => {
    assert.deepEqual(closingOf('2026-11-20'), { month: '2026-11', dueBy: '2026-11-30', daysLeft: 11, prev: null });
    assert.equal(closingOf('2026-12-09').dueBy, '2026-12-15', 'December closes on the 15th (fiscal year from January)');
    assert.equal(closingOf('2026-12-09', { receiptDue: { fyStart: 4, yearEndDay: 15 } }).dueBy, '2026-12-31');
    assert.equal(closingOf('2026-12-16').daysLeft, 0, 'past: overdue');
    assert.deepEqual(closingOf('2026-12-01', { validationDay: 1 }).prev, { month: '2026-11', until: '2026-12-01', safe: '2026-11-30', dueBy: '2026-11-30' });
    assert.equal(closingOf('2026-12-02', { validationDay: 1 }).prev, null);
  });
});

describe('Team: approvals by approver', () => {
  const now = Date.parse('2026-12-09T12:00:00');
  const inApproval = (number, who, created, extra = {}) => ({
    order: { number, company: '999001', status: '8', amount: 1000, createdAt: `${created} 10:00:00`, raw: {}, mine: false },
    life: { phase: 'approval', who, byId: { approval: { level: 1, of: 2, since: null, ...extra } } },
    owner: { login: 'asmith', name: 'asmith' },
  });

  it('groups the POs by the approver they wait for, the oldest wait first; one waiting for two people is under each', () => {
    const groups = approvalsOf([
      inApproval('95101', ['Jane ROE'], '2026-12-01'),
      inApproval('95102', ['Jane ROE', 'Max POE'], '2026-11-20'),
      inApproval('95103', ['ROE Jane'], '2026-12-08', { since: { ts: Date.parse('2026-11-01T09:00:00') } }),
      inApproval('95104', [], '2026-12-05'),
      { order: { number: '95105', status: '2' }, life: { phase: 'receipt' } },
    ], { now });
    assert.deepEqual(groups.map((g) => [g.name, g.pos.map((e) => e.order.number), g.oldest]), [
      ['Jane ROE', ['95103', '95102', '95101'], 38],
      ['Max POE', ['95102'], 19],
      ['', ['95104'], 4],
    ]);
    assert.equal(groups[0].amount, 3000);
    assert.deepEqual([groups[0].pos[0].approx, groups[0].pos[1].approx], [false, true], 'VDoc\'s history, else since the PO was created');
    assert.deepEqual([groups[0].pos[0].level, groups[0].pos[0].of], [1, 2]);
  });
});

describe('Team: the receipt calendar', () => {
  const today = '2026-12-09';

  it('says each month: received, not required, missing (open until finance validates), not started, after the period, unknown, this month', () => {
    const order = po('95201', { approved: '2026-06-10', received: 400, last: '2026-10-14' });
    const months = { nr: { '2026-08': 1 }, got: { '2026-07': { day: '2026-07-21', by: 'asmith' }, '2026-10': { day: '2026-10-14', by: 'asmith' } }, none: ['2026-11'] };
    const life = lifeOf(order, today, { period: { start: '2026-06-01', end: '2027-05-31' }, months });
    const cell = (ym, at = today) => monthCell({ order, entry: months, life, ym, today: at });
    assert.deepEqual(cell('2026-05'), { ym: '2026-05', kind: 'notStarted' });
    assert.deepEqual(cell('2026-06'), { ym: '2026-06', kind: 'unknown' }, 'before the latest receipt, never seen');
    assert.deepEqual(cell('2026-07'), { ym: '2026-07', kind: 'received', day: '2026-07-21' });
    assert.deepEqual(cell('2026-08'), { ym: '2026-08', kind: 'notRequired' });
    assert.deepEqual(cell('2026-10'), { ym: '2026-10', kind: 'received', day: '2026-10-14' });
    assert.deepEqual(cell('2026-11'), { ym: '2026-11', kind: 'missing' });
    assert.deepEqual(cell('2026-11', '2026-12-01'), { ym: '2026-11', kind: 'missing', open: true }, 'still open on finance\'s day');
    assert.deepEqual(cell('2026-12'), { ym: '2026-12', kind: 'current' });
    const ended = lifeOf(order, today, { period: { start: '2026-06-01', end: '2026-10-31' }, months });
    assert.deepEqual(monthCell({ order, entry: months, life: ended, ym: '2026-11', today }), { ym: '2026-11', kind: 'after' });
  });

  it('lines the POs up on common months, from the earliest start to this month (24 at most), blank before each one\'s start', () => {
    const a = po('95301', { approved: '2026-09-02' });
    const b = po('95302', { approved: '2026-11-05', requester: 'bdurand' });
    const old = po('95303', { approved: '2023-01-10', requester: 'cleroy' });
    const cal = calendarOf([entry(b, today), entry(a, today), { ...entry(po('95304', { status: '8' }), today) }], { today });
    assert.deepEqual(cal.months, ['2026-09', '2026-10', '2026-11', '2026-12']);
    assert.deepEqual(cal.rows.map((r) => [r.order.number, r.cells.map((c) => c?.kind || null)]), [
      ['95301', ['missing', 'missing', 'missing', 'current']],
      ['95302', [null, null, 'missing', 'current']],
    ], 'by person; a PO in approval left out');
    assert.equal(cal.counts.missing, 4);
    const long = calendarOf([entry(old, today)], { today });
    assert.equal(long.months.length, 24);
    assert.equal(long.months[0], '2025-01');
  });
});
