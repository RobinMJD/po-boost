import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { recordOrders, compactLedger, ledgerOf, fullListAt, LEDGER_RETENTION } from '../../../extension/lib/ledger.js';
import { insights, factsOf, fiscalYear, periodRange, groupBy, topOf, pivot, fiscalQuarter } from '../../../extension/lib/insights.js';

const DAY = 864e5;
const NOW = Date.parse('2026-11-27T12:00:00');
const TODAY = '2026-11-27';
// A PO as TalentiaService lists it (lib/talentia/engde.js normalizeOrderRow, `mine` from mergeOrderLists).
const po = (number, extra = {}, raw = {}) => ({
  id: `id${number}`, number: String(number), company: '100001', description: `PO ${number}`, date: '2026-06-15', realizationDate: '',
  supplierCode: 'F1', supplierName: 'NORTHWIND IT', department: 'IT_DIGITAL', nature: 'AUTRE', requester: 'jdoe', createdBy: 'JDOE', mine: true,
  amount: 1000, received: 0, invoiced: 0, status: '2',
  raw: { fkAxe0: 'C90010', fkAxe1: 'P90000', dateValidation: '', isSolde: 'false', isBloque: 'false', dateReception: '', receptionBy: '', ...raw },
  ...extra,
});
const factsByNumber = (stored) => Object.fromEntries(Object.values(ledgerOf(stored)).map((e) => [e.number, factsOf(e)]));

describe('PO ledger', () => {
  it('keeps what the lists say of each PO; the same list again writes nothing', () => {
    const first = recordOrders(null, [po(1, { amount: 1200 }), po(2, { status: '8' })], { company: '100001', now: NOW });
    const e = ledgerOf(first)['100001|1'];
    assert.deepEqual([e.amount, e.costCenter, e.project, e.supplierName, e.mine, e.firstSeen, e.lastSeen, e.goneAt], [1200, 'C90010', 'P90000', 'NORTHWIND IT', true, NOW, NOW, null]);
    assert.equal(recordOrders(first, [po(1, { amount: 1200 }), po(2, { status: '8' })], { company: '100001', now: NOW + 3600e3 }), null, 'unchanged: nothing to write');
    const later = recordOrders(first, [po(1, { amount: 1200, received: 300 })], { company: '100001', now: NOW + 3600e3 });
    const again = ledgerOf(later)['100001|1'];
    assert.deepEqual([again.received, again.firstSeen, again.lastSeen], [300, NOW, NOW + 3600e3]);
    assert.equal(ledgerOf(later)['100001|2'].goneAt, null, 'a read not complete says nothing of the POs it did not list');
  });

  it('a PO that complete lists no longer show has left them; listed again, it is back', () => {
    let stored = recordOrders(null, [po(1), po(2, { company: '100002' })], { company: '100001', now: NOW });
    stored = recordOrders(stored, [], { company: '100001', complete: true, now: NOW + DAY });
    assert.equal(ledgerOf(stored)['100001|1'].goneAt, NOW + DAY);
    assert.equal(ledgerOf(stored)['100002|2'].goneAt, null, 'another company\'s PO stays');
    assert.equal(recordOrders(stored, [], { company: '100001', complete: true, now: NOW + 2 * DAY }), null, 'it leaves once');
    stored = recordOrders(stored, [po(1, { received: 500 })], { company: '100001', complete: true, now: NOW + 3 * DAY });
    assert.deepEqual([ledgerOf(stored)['100001|1'].goneAt, ledgerOf(stored)['100001|1'].received], [null, 500]);
  });

  it('keeps what Talentia\'s lists of POs received in full and closed POs say (1.65): only those lists say one left them', () => {
    const inFull = (n, extra = {}) => po(n, { status: '3', received: 1000, source: 'received', ...extra });
    const shut = (n) => po(n, { received: 600, source: 'closed' }, { isSolde: 'true', dateSolde: '2026-11-20' });
    const closed = (stored, orders, now, company = '100001') => recordOrders(stored, orders, { company, complete: true, now, lists: 'closed' });
    let stored = recordOrders(null, [po(1, { received: 300 })], { company: '100001', now: NOW });
    stored = closed(stored, [inFull(1), inFull(2), shut(3)], NOW);
    const e = ledgerOf(stored);
    assert.deepEqual([e['100001|1'].listedAs, e['100001|1'].status, e['100001|3'].listedAs, e['100001|3'].closedOn, e['100001|3'].goneAt], ['received', '3', 'closed', '2026-11-20', null]);
    assert.equal(fullListAt(stored, '100001'), NOW);
    // The usual lists, read in full, do not show them, by design: they stay as their lists say.
    const open = recordOrders(stored, [po(4)], { company: '100001', complete: true, now: NOW + 1000 });
    assert.deepEqual(['1', '2', '3'].map((n) => ledgerOf(open)[`100001|${n}`].goneAt), [null, null, null]);
    assert.equal(fullListAt(open, '100001'), NOW, 'kept by every write');
    // Read again within 12 hours, unchanged: nothing written; a day later, when they were last read in full too.
    assert.equal(closed(open, [inFull(1), inFull(2), shut(3)], NOW + 3600e3), null);
    const later = closed(open, [inFull(1), inFull(2), shut(3)], NOW + DAY);
    assert.equal(fullListAt(later, '100001'), NOW + DAY);
    // No longer in those lists, read in full: it left them; the POs of the usual lists are not theirs to say.
    const left = closed(later, [inFull(1), shut(3)], NOW + 2 * DAY);
    assert.deepEqual([ledgerOf(left)['100001|2'].goneAt, ledgerOf(left)['100001|4'].goneAt], [NOW + 2 * DAY, null]);
    // In the usual lists again (its latest receipt cancelled): to receive.
    const back = recordOrders(left, [po(1, { received: 800 }), po(4)], { company: '100001', complete: true, now: NOW + 3 * DAY });
    assert.deepEqual([ledgerOf(back)['100001|1'].listedAs, ledgerOf(back)['100001|1'].status, ledgerOf(back)['100001|3'].goneAt], ['', '2', null]);
    const two = closed(back, [], NOW + 4 * DAY, '100002');
    assert.deepEqual([fullListAt(two, '100001'), fullListAt(two, '100002'), fullListAt(two), fullListAt(null)], [NOW + 2 * DAY, NOW + 4 * DAY, NOW + 4 * DAY, null]);
    const old = { number: 'old', lastSeen: NOW - (LEDGER_RETENTION.days + 1) * DAY };
    assert.deepEqual(compactLedger({ ...two, pos: { ...two.pos, 'c|old': old } }, NOW + 4 * DAY).full, two.full, 'the retention keeps it');
  });

  it('forgets a PO 3 years after it was last listed, and keeps the 5,000 listed last', () => {
    const pos = { 'c|old': { number: 'old', lastSeen: NOW - (LEDGER_RETENTION.days + 1) * DAY } };
    for (let i = 0; i < LEDGER_RETENTION.max + 2; i += 1) pos[`c|${i}`] = { number: String(i), lastSeen: NOW - i * 1000 };
    const out = compactLedger({ v: 1, pos }, NOW);
    assert.equal(Object.keys(out.pos).length, LEDGER_RETENTION.max);
    assert.ok(out.pos['c|0'] && !out.pos['c|old'] && !out.pos[`c|${LEDGER_RETENTION.max}`]);
    const small = { v: 1, pos: { 'c|1': { lastSeen: NOW } } };
    assert.equal(compactLedger(small, NOW), small, 'nothing to forget: the same object, nothing written');
  });
});

describe('Finance insights', () => {
  it('what each PO counts for: what was ordered is received, still to receive, or left by a closed PO', () => {
    const listed = [
      po(1, { status: '0' }), po(2, { status: '8', amount: 2000 }), po(3, { received: 400 }), po(4, { received: 1000 }),
      po(5, { received: 600 }, { isSolde: 'true' }),
    ];
    let stored = recordOrders(null, [...listed, po(6, { received: 250 }), po(7, { status: '8' })], { company: '100001', now: NOW });
    // 6 (approved, partly received) and 7 (awaiting approval) leave the lists.
    stored = recordOrders(stored, listed, { company: '100001', complete: true, now: NOW + DAY });
    const f = factsByNumber(stored);
    assert.deepEqual(Object.fromEntries(Object.entries(f).map(([n, x]) => [n, x.state])),
      { 1: 'entry', 2: 'approval', 3: 'open', 4: 'completed', 5: 'completed', 6: 'completed', 7: 'gone' });
    assert.deepEqual([f[3].ordered, f[3].received, f[3].toReceive, f[3].released], [1000, 400, 600, 0]);
    assert.deepEqual([f[5].received, f[5].released], [600, 400], 'closed in Talentia: what it did not receive is released');
    assert.deepEqual([f[6].received, f[6].assumed, f[6].assumedAmount], [1000, true, 750], 'left the receipts list: counted as received in full');
    const t = insights(stored, { today: TODAY, scope: 'all' }).totals;
    assert.equal(t.ordered, t.received + t.toReceive + t.released);
    assert.deepEqual([t.ordered, t.received, t.toReceive, t.released, t.approval, t.entry, t.count.all, t.count.assumed, t.assumedAmount],
      [4000, 3000, 600, 400, 2000, 1000, 6, 1, 750], 'a PO that left before approval is not counted');
  });

  it('POs received in full and closed POs as Talentia\'s lists of them say (1.65), and the POs of one state', () => {
    let stored = recordOrders(null, [po(1, { received: 300 }), po(2, { status: '8' }), po(6, { received: 250 })], { company: '100001', now: NOW });
    // 6 leaves the usual lists partly received: received in full or closed, which they do not say.
    stored = recordOrders(stored, [po(1, { received: 300 }), po(2, { status: '8' })], { company: '100001', complete: true, now: NOW + DAY });
    stored = recordOrders(stored, [
      po(3, { status: '3', received: 950, source: 'received' }),
      po(4, { received: 600, source: 'closed' }, { isSolde: 'true', dateSolde: '2026-11-20' }),
      po(5, { status: '3', received: 1000, source: 'closed' }, { isSolde: 'true' }),
    ], { company: '100001', complete: true, now: NOW + DAY, lists: 'closed' });
    const f = factsByNumber(stored);
    assert.deepEqual(['3', '4', '5', '6'].map((n) => [f[n].state, f[n].received, f[n].released, f[n].assumed]),
      [['completed', 950, 50, false], ['completed', 600, 400, false], ['completed', 1000, 0, false], ['completed', 1000, 0, true]]);
    assert.deepEqual([f[4].listedAs, f[4].closed, f[4].closedOn], ['closed', true, '2026-11-20']);
    const base = { company: '100001', number: '7', amount: 1000, received: 900 };
    assert.deepEqual([factsOf({ ...base, status: '3' }).state, factsOf({ ...base, status: '3', goneAt: NOW }).state, factsOf({ ...base, status: '3', goneAt: NOW }).assumed],
      ['completed', 'completed', false], 'status 3 (Réceptionné): received in full, gone or not');
    assert.equal(factsOf({ ...base, status: '2', goneAt: NOW, listedAs: 'received' }).assumed, false, 'its list said how it ended');
    const all = insights(stored, { today: TODAY, scope: 'all' });
    assert.deepEqual(all.totals.count, { all: 6, entry: 0, approval: 1, open: 1, completed: 4, assumed: 1 });
    assert.deepEqual(insights(stored, { today: TODAY, scope: 'all', state: 'completed' }).facts.map((x) => x.number).sort(), ['3', '4', '5', '6']);
    assert.deepEqual(insights(stored, { today: TODAY, scope: 'all', state: 'open' }).facts.map((x) => x.number), ['1']);
    assert.equal(insights(stored, { today: TODAY, scope: 'all', state: 'bogus' }).facts.length, 6, 'all');
    assert.deepEqual([all.coverage.full, insights(stored, { today: TODAY, company: '100002' }).coverage.full], [NOW + DAY, null]);
  });

  it('fiscal years starting in any month, the previous one, and the last 12 months', () => {
    assert.deepEqual(fiscalYear('2026-11-27', 1), { from: '2026-01-01', to: '2026-12-31', first: 2026, last: 2026 });
    assert.deepEqual(fiscalYear('2026-11-27', 4), { from: '2026-04-01', to: '2027-03-31', first: 2026, last: 2027 });
    assert.deepEqual(fiscalYear('2026-02-10', 4), { from: '2025-04-01', to: '2026-03-31', first: 2025, last: 2026 });
    assert.deepEqual(periodRange('lastFy', '2026-11-27', 4), { period: 'lastFy', from: '2025-04-01', to: '2026-03-31', first: 2025, last: 2026 });
    assert.deepEqual(periodRange('12m', '2026-11-27', 4), { period: '12m', from: '2025-12-01', to: '2026-11-30' });
    assert.deepEqual(periodRange('all', '2026-11-27'), { period: 'all', from: '', to: '' });
  });

  it('the user\'s POs or everyone\'s, by period, by month and by supplier', () => {
    const stored = recordOrders(null, [
      po(1, { date: '2026-01-05', amount: 500 }), po(2, { date: '2026-03-20', mine: false, supplierCode: 'F2', supplierName: 'CONTOSO' }),
      po(3, { date: '2025-12-31' }), po(4, { date: '2026-03-02', status: '8', amount: 250 }),
      po(5, { date: '2026-02-01', mine: false, supplierCode: 'F3', supplierName: 'FABRIKAM', amount: 100 }),
    ], { company: '100001', now: NOW });
    const mine = insights(stored, { today: TODAY });
    assert.deepEqual(mine.facts.map((f) => f.number).sort(), ['1', '4'], 'the user\'s, dated this fiscal year');
    assert.equal(mine.months.length, 12);
    assert.deepEqual(mine.months.filter((m) => m.count).map((m) => [m.month, m.ordered, m.approval]), [['2026-01', 500, 0], ['2026-03', 0, 250]]);
    const team = insights(stored, { today: TODAY, scope: 'all', period: 'all' });
    assert.equal(team.facts.length, 5);
    assert.equal(team.months[0].month, '2025-12', 'from the oldest PO');
    assert.deepEqual([team.coverage.pos, team.coverage.since], [5, NOW]);
    const bySupplier = groupBy(team.facts, 'supplier');
    assert.deepEqual(bySupplier.map((g) => [g.label, g.count, g.total]), [['NORTHWIND IT', 3, 1750], ['CONTOSO', 1, 1000], ['FABRIKAM', 1, 100]]);
    assert.deepEqual(topOf(bySupplier, 2).map((g) => [g.label, g.others ?? 0, g.total]), [['NORTHWIND IT', 0, 1750], ['', 2, 1100]]);
  });

  it('spend analysis: groups split by what they are made of, or by fiscal quarter for one amount', () => {
    const stored = recordOrders(null, [
      po(1, { date: '2026-04-10', received: 400 }), po(2, { date: '2026-07-01', supplierCode: 'F2', supplierName: 'CONTOSO', department: 'IT_INFRA', received: 1000 }),
      po(3, { date: '2026-12-15', status: '8', amount: 500 }), po(4, { date: '2027-02-20', department: 'IT_INFRA', received: 250, amount: 300 }),
    ], { company: '100001', now: NOW });
    assert.deepEqual(['2026-04-01', '2026-06-30', '2026-12-15', '2027-03-31'].map((d) => fiscalQuarter(d, 4)), ['2026-Q1', '2026-Q1', '2026-Q3', '2026-Q4']);
    const { facts, months } = insights(stored, { today: TODAY, fyStart: 4 });
    assert.equal(months.length, 12);
    const bySupplier = pivot(facts, { by: 'supplier', split: 'parts' });
    assert.deepEqual(bySupplier.rows.map((r) => [r.label, r.count, r.total, r.cells.received, r.cells.toReceive, r.cells.approval]),
      [['NORTHWIND IT', 3, 1800, 650, 650, 500], ['CONTOSO', 1, 1000, 1000, 0, 0]]);
    assert.deepEqual([bySupplier.totals.count, bySupplier.totals.total], [4, 2800]);
    const received = pivot(facts, { by: 'department', split: 'quarter', measure: 'received', fyStart: 4, months: months.map((m) => m.month) });
    assert.deepEqual(received.columns, ['2026-Q1', '2026-Q2', '2026-Q3', '2026-Q4']);
    assert.deepEqual(received.rows.map((r) => [r.key, r.total, r.cells]), [
      ['IT_INFRA', 1250, { '2026-Q1': 0, '2026-Q2': 1000, '2026-Q3': 0, '2026-Q4': 250 }],
      ['IT_DIGITAL', 400, { '2026-Q1': 400, '2026-Q2': 0, '2026-Q3': 0, '2026-Q4': 0 }],
    ], 'a group with nothing received is left out');
    assert.equal(pivot(facts, { by: 'state', split: 'none', measure: 'approval' }).rows.map((r) => r.key).join(), 'approval');
  });

  it('POs worth a look: blocked, period over, approved long ago with nothing received, due this month, long approvals, invoices awaited', () => {
    const stored = recordOrders(null, [
      po(1, {}, { isBloque: 'true' }),
      po(2, { description: 'Run Q3 2026 - Cloud licences', received: 100 }, { dateReception: '2026-09-30' }),
      po(3, { date: '2026-09-01' }, { dateValidation: '2026-09-15' }),
      po(4, { date: '2026-11-02' }),
      po(5, { received: 200 }, { dateReception: '2026-11-20' }),
      po(6, { status: '8', date: '2026-11-10' }),
      po(7, { status: '8', date: '2026-11-25' }),
      po(8, { description: 'Run Q1 2027 - Service desk', date: '2026-09-01' }, { dateValidation: '2026-09-15' }),
    ], { company: '100001', now: NOW });
    const watch = insights(stored, { today: TODAY }).watch;
    assert.deepEqual(Object.fromEntries(watch.map((w) => [w.kind, w.items.map((i) => i.fact.number)])),
      { blocked: ['1'], late: ['2'], stale: ['3'], due: ['4'], approval: ['6'], invoice: ['2'] }, 'nothing is expected before a period starts (8)');
    assert.deepEqual(watch.find((w) => w.kind === 'stale').items[0].days, 73, 'approved 73 days ago');
    assert.deepEqual(watch.find((w) => w.kind === 'invoice').items.map((i) => [i.amount, i.days]), [[100, 58]], 'received on 30 Sept, no invoice since');
  });
});
