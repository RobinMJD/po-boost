// Home by role and data freshness (1.66): the role kept and read (lib/roles.js), Home's monitoring figures (lib/home.js)
// and how old the data shown is (lib/freshness.js).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { connectNeed } from '../../../extension/lib/connect-need.js';
import { poLifecycle } from '../../../extension/lib/lifecycle.js';
import { recordOrders } from '../../../extension/lib/ledger.js';
import { ownerOf } from '../../../extension/lib/owner.js';
import { setVdocSettings } from '../../../extension/lib/vdoc/settings.js';
import { ROLES, DEFAULT_ROLE, roleOf, roleSetting, monitors, monitorFirst } from '../../../extension/lib/roles.js';
import { monitorFigures, dormantOf } from '../../../extension/lib/home.js';
import { ageOf, freshnessOf } from '../../../extension/lib/freshness.js';
import { mockOrganization } from '../../mock-talentia/organization.mjs';

before(() => setVdocSettings(mockOrganization('https://vdoc.example.test').vdoc));
after(() => setVdocSettings(null));

const DAY = 864e5;

describe('role', () => {
  it('one of three, "I create and receive" by default (Home as before); what Home shows first', () => {
    assert.deepEqual(ROLES, ['create', 'monitor', 'both']);
    assert.equal(DEFAULT_ROLE, 'create');
    assert.deepEqual([roleOf({}), roleOf(null), roleOf({ role: 'monitor' }), roleOf({ role: 'both' }), roleOf({ role: 'boss' }), roleOf({ role: ['monitor'] })],
      ['create', 'create', 'monitor', 'both', 'create', 'create']);
    assert.deepEqual([roleSetting('both'), roleSetting(''), roleSetting(undefined)], ['both', null, null], 'null until chosen');
    assert.deepEqual(ROLES.map((r) => [monitors(r), monitorFirst(r)]), [[false, false], [true, true], [true, false]]);
  });
});

describe('Home for a user who monitors', () => {
  // On 1 December, until finance validates November (its day: the 1st): November's missing receipts still count.
  const today = '2026-12-01';
  const now = new Date(2026, 11, 1, 12, 0).getTime();
  const approved = (number, requester, extra = {}, raw = {}) => ({
    number, company: '999001', status: '2', statusLabel: 'Validé', description: `PRJ-0${number} - Made-up service`, date: '2026-10-10', amount: 1000, received: 0,
    mine: requester === 'jdoe', requester, createdBy: requester.toUpperCase(), ...extra, raw: { dateValidation: '2026-10-15', dateReception: '', receptionBy: '', ...raw },
  });
  const novReceipt = { received: 300 };
  const nov = { dateReception: '2026-11-20' };
  const inApproval = (number, extra = {}) => ({ number, company: '999001', status: '8', statusLabel: 'Workflow externe', description: `PRJ-0${number}`, amount: 2000, received: 0,
    mine: false, requester: 'asmith', date: '2026-11-01', raw: {}, ...extra });
  const request = (at) => ({ decision: 'Demande de validation', by: 'System Administrator', at, as: 'Utilisateur' });
  const waitingFor = (names) => ({ state: 'Attente Validation Direct Report', step: 'Validation Niveau 1', waitingFor: names, approvers: names.map((name, i) => ({ level: i + 1, name })) });
  const rows = [
    [approved('1', 'jdoe', novReceipt, nov)],
    [approved('2', 'jdoe', novReceipt, { dateReception: today })],
    [approved('3', 'asmith', novReceipt, nov)],
    [approved('4', 'asmith', novReceipt, nov)],
    [approved('5', 'bdurand')],
    [approved('6', '', novReceipt, nov)],
    [approved('7', 'bdurand', novReceipt, { dateReception: today })],
    [inApproval('8'), waitingFor(['Jane ROE']), [request('20/11/2026 09:00')]],
    [inApproval('9')],
    [inApproval('10'), waitingFor(['Jane ROE', 'Max POE']), [request('25/11/2026 10:00')]],
  ];
  const entries = rows.map(([order, approval = null, history = null]) => ({
    order, approval, owner: ownerOf(order, {}), life: poLifecycle({ order, today, approval, history, vdoc: approval ? 'ok' : 'disabled' }),
  }));

  it('the month\'s receipts across people: done of all, the days left, those with receipts late first, then the most to do', () => {
    const f = monitorFigures(entries, { today, now });
    assert.deepEqual(entries.slice(0, 7).map((e) => e.life.month), ['due', 'received', 'due', 'due', 'missing', 'due', 'received']);
    assert.deepEqual(f.totals, { done: 2, todo: 5, all: 7, late: 1, progress: 2 / 7 });
    assert.deepEqual([f.month.month, f.month.dueBy, f.month.daysLeft, f.month.prev?.month], ['2026-12', '2026-12-15', 15, '2026-11'], 'December closes on the 15th (the fiscal year\'s last month)');
    assert.deepEqual(f.behind.map((p) => [p.key, p.todo, p.late]), [['bdurand', 1, 1], ['asmith', 2, 0], ['jdoe', 1, 0], ['', 1, 0]], 'a PO whose owner is not known last');
    assert.deepEqual(monitorFigures(entries, { today, now, people: 2 }).behind.map((p) => p.key), ['bdurand', 'asmith']);
    // The fiscal year ending in March: December is due by its last day.
    assert.equal(monitorFigures(entries, { today, now, receiptDue: { fyStart: 4 } }).month.dueBy, '2026-12-31');
  });

  it('the POs in approval waiting longest, each once, with who they wait for when VDoc says it', () => {
    const f = monitorFigures(entries, { today, now });
    assert.equal(f.waiting, 3);
    assert.deepEqual(f.waits.map((w) => [w.order.number, w.approver, w.days, w.approx]), [
      ['9', '', 30, true], ['8', 'Jane ROE', 11, false], ['10', 'Jane ROE', 6, false],
    ], 'without VDoc, since the PO was created; a PO waiting for two people listed once');
    assert.deepEqual(monitorFigures(entries, { today, now, waits: 1 }).waits.map((w) => w.order.number), ['9']);
    const none = monitorFigures([], { today, now });
    assert.deepEqual([none.totals, none.behind, none.waits, none.waiting], [{ done: 0, todo: 0, all: 0, late: 0, progress: null }, [], [], 0]);
  });

  it('dormant commitments: everyone\'s, of the company connected to, after the months set in Finance', () => {
    const po = (number, extra = {}, raw = {}) => ({
      id: `id${number}`, number: String(number), company: '999001', description: `PO ${number}`, date: '2026-06-15', supplierCode: 'F1', supplierName: 'NORTHWIND IT',
      department: 'TEST-ENTITY', nature: 'AUTRE', requester: 'jdoe', createdBy: 'JDOE', mine: true, amount: 1000, received: 0, invoiced: 0, status: '2',
      raw: { fkAxe0: 'CC-TEST', fkAxe1: 'PRJ-TEST', dateValidation: '', isSolde: 'false', isBloque: 'false', dateReception: '', receptionBy: '', ...raw }, ...extra,
    });
    let stored = recordOrders(null, [
      po(1, { received: 300 }, { dateValidation: '2026-06-01', dateReception: '2026-08-27' }),
      po(2, { received: 300 }, { dateValidation: '2026-06-01', dateReception: '2026-10-28' }),
      po(3, { amount: 5000 }, { dateValidation: '2026-05-02' }),
      po(4, { mine: false, amount: 800 }, { dateValidation: '2026-01-02' }),
      po(5, { status: '8', date: '2026-01-02' }),
    ], { company: '999001', now: Date.parse('2026-11-27T12:00:00') });
    stored = recordOrders(stored, [po(6, { company: '999002' }, { dateValidation: '2026-01-02' })], { company: '999002', now: Date.parse('2026-11-27T12:00:00') });
    assert.deepEqual(dormantOf(stored, { company: '999001', today: '2026-11-27' }), { count: 3, amount: 6500, months: 3 }, 'a colleague\'s too; not one in approval');
    assert.deepEqual(dormantOf(stored, { company: '999001', today: '2026-11-27', months: 6 }), { count: 2, amount: 5800, months: 6 });
    assert.equal(dormantOf(stored, { today: '2026-11-27' }).count, 4, 'every company');
    assert.deepEqual(dormantOf(null, { today: '2026-11-27' }), { count: 0, amount: 0, months: 3 });
  });
});

describe('data freshness', () => {
  it('how old a read is: just now, then minutes, hours, days', () => {
    const at = Date.parse('2026-12-08T10:00:00');
    assert.deepEqual([0, 59e3, 60e3, 59 * 60e3 + 59e3, 3600e3, 23.9 * 3600e3, DAY, 3.5 * DAY].map((ms) => ageOf(at, at + ms)),
      [{ unit: 'now', n: 0 }, { unit: 'now', n: 0 }, { unit: 'min', n: 1 }, { unit: 'min', n: 59 }, { unit: 'h', n: 1 }, { unit: 'h', n: 23 }, { unit: 'day', n: 1 }, { unit: 'day', n: 3 }]);
    assert.deepEqual([ageOf(null), ageOf(0), ageOf(at, at - 5000)], [null, null, { unit: 'now', n: 0 }], 'none read; a clock set back');
  });

  it('the chip says the oldest read of the sources used, or that one is being read; nothing before any read', () => {
    const lists = { id: 'lists', on: true, at: 3000, reading: false };
    const full = { id: 'full', on: true, at: 1000, reading: false };
    const vdoc = { id: 'vdoc', on: false, at: 500, reading: true };
    assert.deepEqual(freshnessOf([lists, full, vdoc]), { reading: false, at: 1000, shown: true }, 'VDoc not used: left out');
    assert.deepEqual(freshnessOf([lists, { ...full, at: null }]), { reading: false, at: 3000, shown: true }, 'a source not read yet: the others');
    assert.deepEqual(freshnessOf([lists, { ...full, reading: true }]), { reading: true, at: 1000, shown: true });
    assert.deepEqual(freshnessOf([{ ...lists, at: null }, { ...full, at: null }]), { reading: false, at: null, shown: false });
    assert.deepEqual(freshnessOf([]), { reading: false, at: null, shown: false });
  });
});

describe('what a page needs from the session', () => {
  it('asks to sign in only when signed out: Talentia not answering is tried again', () => {
    assert.deepEqual(connectNeed('error'), { state: 'unreachable', button: 'retry' });
    assert.deepEqual(connectNeed('no_access'), { state: 'no-access', button: 'retry' });
    for (const status of ['idle', 'expired', 'signed_out']) assert.deepEqual(connectNeed(status), { state: 'signed-out', button: 'signin' }, status);
    assert.equal(connectNeed('signed_out', true).button, null, 'the sign-in is under way');
    assert.deepEqual([connectNeed('connected'), connectNeed('connecting')].map((n) => n.button), [null, null]);
  });
});
