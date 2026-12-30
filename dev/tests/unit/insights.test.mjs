import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { recordOrders, compactLedger, ledgerOf, fullListAt, fullListCut, LEDGER_RETENTION } from '../../../extension/lib/ledger.js';
import {
  insights, factsOf, fiscalYear, periodRange, groupBy, topOf, pivot, fiscalQuarter, financeOf, compareRange, changeOf, leadTimes, monthsBetween, dormantList,
  periodOf, isPeriod, quarterRange, PERIODS,
} from '../../../extension/lib/insights.js';

const DAY = 864e5;
const NOW = Date.parse('2026-11-27T12:00:00');
const TODAY = '2026-11-27';
// A PO as TalentiaService lists it (lib/talentia/engde.js normalizeOrderRow, `mine` from mergeOrderLists).
const po = (number, extra = {}, raw = {}) => ({
  id: `id${number}`, number: String(number), company: '999001', description: `PO ${number}`, date: '2026-06-15', realizationDate: '',
  supplierCode: 'F1', supplierName: 'NORTHWIND IT', department: 'TEST-ENTITY', nature: 'AUTRE', requester: 'jdoe', createdBy: 'JDOE', mine: true,
  amount: 1000, received: 0, invoiced: 0, status: '2',
  raw: { fkAxe0: 'CC-TEST', fkAxe1: 'PRJ-TEST', dateValidation: '', isSolde: 'false', isBloque: 'false', dateReception: '', receptionBy: '', ...raw },
  ...extra,
});
// `after` (recordOrders) writes no PO of `before` again: at most when the lists were read (1.100).
const noneWritten = (before, after) => !after || (Object.keys(after.pos).length === Object.keys(before.pos).length
  && Object.entries(after.pos).every(([key, e]) => before.pos[key] === e));
const factsByNumber = (stored) => Object.fromEntries(Object.values(ledgerOf(stored)).map((e) => [e.number, factsOf(e)]));

describe('PO ledger', () => {
  it('keeps what the lists say of each PO; the same list again writes nothing', () => {
    const first = recordOrders(null, [po(1, { amount: 1200 }), po(2, { status: '8' })], { company: '999001', now: NOW });
    const e = ledgerOf(first)['999001|1'];
    assert.deepEqual([e.amount, e.costCenter, e.project, e.supplierName, e.mine, e.firstSeen, e.lastSeen, e.goneAt], [1200, 'CC-TEST', 'PRJ-TEST', 'NORTHWIND IT', true, NOW, NOW, null]);
    const same = recordOrders(first, [po(1, { amount: 1200 }), po(2, { status: '8' })], { company: '999001', now: NOW + 3600e3 });
    assert.ok(noneWritten(first, same), 'unchanged: no PO to write');
    assert.deepEqual(same.read, { 999001: { entry: NOW + 3600e3, reception: NOW + 3600e3 } }, 'only when the lists were read');
    assert.equal(recordOrders(same, [po(1, { amount: 1200 }), po(2, { status: '8' })], { company: '999001', now: NOW + 7200e3, at: NOW + 3600e3 }), null, 'drawn again: nothing');
    const later = recordOrders(first, [po(1, { amount: 1200, received: 300 })], { company: '999001', now: NOW + 3600e3 });
    const again = ledgerOf(later)['999001|1'];
    assert.deepEqual([again.received, again.firstSeen, again.lastSeen], [300, NOW, NOW + 3600e3]);
    assert.equal(ledgerOf(later)['999001|2'].goneAt, null, 'a read not complete says nothing of the POs it did not list');
  });

  it('an older read never writes over a newer one, nor brings back a PO gone since (1.100)', () => {
    const newer = recordOrders(null, [po(1, { received: 400 })], { company: '999001', now: NOW });
    // Another tab's older list, written later.
    const older = { company: '999001', complete: true, now: NOW + 2000, readAt: () => NOW - 1000, listedAt: () => NOW - 1000 };
    assert.equal(recordOrders(newer, [po(1, { received: 100 })], older), null);
    assert.equal(recordOrders(newer, [], older), null, 'nor says it gone');
    const gone = recordOrders(newer, [], { company: '999001', complete: true, now: NOW + DAY });
    assert.equal(recordOrders(gone, [po(1, { received: 400 })], { company: '999001', now: NOW + 2 * DAY, at: NOW + 3600e3 }), null, 'gone since: not back');
    // A company not read says nothing of its POs.
    assert.equal(recordOrders(newer, [], { company: '999001,999002', complete: true, now: NOW + DAY, listedAt: () => 0 }), null);
    // A row written as read, not as written.
    assert.equal(ledgerOf(recordOrders(null, [po(2)], { company: '999001', now: NOW + DAY, readAt: () => NOW }))['999001|2'].lastSeen, NOW);
  });

  it('the same figures seen later protect a PO from a read begun in between, without being written again (1.100)', () => {
    const at = (stored, n = '1') => ledgerOf(stored)[`999001|${n}`];
    const first = recordOrders(null, [po(1, { received: 400 }), po(2, { status: '8', amount: 500 })], { company: '999001', now: NOW + 2000 });
    const again = recordOrders(first, [po(1, { received: 400 }), po(2, { status: '8', amount: 500 })], { company: '999001', now: NOW + 3000 });
    assert.ok(noneWritten(first, again));
    const old = { company: '999001', now: NOW + 4000, at: NOW + 2500 };
    assert.equal(recordOrders(again, [po(1, { received: 100 }), po(2, { status: '8', amount: 50 })], old), null);
    assert.equal(recordOrders(again, [], { ...old, complete: true }), null, 'nor says it gone');
    // A real later decrease.
    assert.equal(at(recordOrders(again, [po(1, { received: 100 })], { company: '999001', now: NOW + 5000 })).received, 100);
    // Another company's time protects none of these.
    const other = recordOrders(first, [], { company: '999002', now: NOW + 3000 });
    assert.equal(at(recordOrders(other, [po(1, { received: 100 })], old)).received, 100);
    // Each list its own: the approved POs not read, only those in entry or approval are protected.
    const entry = recordOrders(first, [po(2, { status: '8', amount: 500 })], { company: '999001', now: NOW + 3000, listedAt: (c, kind) => (kind === 'entry' ? NOW + 3000 : 0) });
    const mixed = recordOrders(entry, [po(1, { received: 100 }), po(2, { status: '8', amount: 50 })], old);
    assert.deepEqual([at(mixed).received, at(mixed, '2').amount], [100, 500]);
  });

  it('a read in part protects only the POs it showed (1.100)', () => {
    const at = (stored) => ledgerOf(stored)['999001|1'];
    const first = recordOrders(null, [po(1, { received: 100 }), po(2)], { company: '999001', now: NOW });
    const part = recordOrders(first, [po(2)], { company: '999001', now: NOW + 3000 });
    // Another tab's read, begun before that one and written after it.
    const known = recordOrders(part, [po(1, { received: 400 }), po(2)], { company: '999001', now: NOW + 4000, at: NOW + 2000 });
    assert.deepEqual([at(known).received, at(known).lastSeen], [400, NOW + 2000]);
    assert.equal(recordOrders(known, [po(1, { received: 100 })], { company: '999001', now: NOW + 5000, at: NOW + 1000 }), null);
    // Shown again: written once, then protected as the others.
    const shown = recordOrders(known, [po(1, { received: 400 }), po(2)], { company: '999001', now: NOW + 6000 });
    assert.deepEqual([at(shown).lastSeen, at(shown).missed], [NOW + 6000, undefined]);
    assert.ok(noneWritten(shown, recordOrders(shown, [po(1, { received: 400 }), po(2)], { company: '999001', now: NOW + 7000 })));
    assert.ok(noneWritten(part, recordOrders(part, [po(2)], { company: '999001', now: NOW + 5000 })), 'not shown again: written once');
    // One PO read alone says nothing of when its list was read.
    const alone = recordOrders(first, [po(3, { source: 'closed' }, { isSolde: 'true' })], { company: '999001', lists: 'closed', now: NOW + 3000, listedAt: () => 0 });
    assert.equal(alone.read['999001'].closed, undefined);
  });

  it('an older full list of several companies leaves what a newer read of one said (1.100)', () => {
    const closed = (stored, orders, company, at, complete = true) => recordOrders(stored, orders, { company, complete, lists: 'closed', now: NOW + DAY, at }) || stored;
    const start = { v: 1, rule: 2, pos: {}, cut: ['999001', '999002'] };
    // 999002 read since, in part: still to read in full.
    const part = closed(start, [], '999002', NOW + 1000, false);
    const both = closed(part, [], '999001,999002', NOW);
    assert.deepEqual([both.full, both.cut], [{ 999001: NOW }, ['999002']]);
  });

  it('the full list\'s time is each company\'s own: one due does not move the others (1.100)', () => {
    const closed = (stored, company, now, at = now) => recordOrders(stored, [], { company, complete: true, lists: 'closed', now, at }) || stored;
    let stored = closed(closed(null, '999002', NOW - 2 * DAY), '999001', NOW);
    stored = closed(stored, '999001,999002', NOW + 1000, NOW - DAY);
    assert.deepEqual([fullListAt(stored, '999001'), fullListAt(stored, '999002')], [NOW, NOW - DAY]);
  });

  it('a PO that complete lists no longer show has left them; listed again, it is back', () => {
    let stored = recordOrders(null, [po(1), po(2, { company: '999002' })], { company: '999001', now: NOW });
    stored = recordOrders(stored, [], { company: '999001', complete: true, now: NOW + DAY });
    assert.equal(ledgerOf(stored)['999001|1'].goneAt, NOW + DAY);
    assert.equal(ledgerOf(stored)['999002|2'].goneAt, null, 'another company\'s PO stays');
    assert.ok(noneWritten(stored, recordOrders(stored, [], { company: '999001', complete: true, now: NOW + 2 * DAY })), 'it leaves once');
    stored = recordOrders(stored, [po(1, { received: 500 })], { company: '999001', complete: true, now: NOW + 3 * DAY });
    assert.deepEqual([ledgerOf(stored)['999001|1'].goneAt, ledgerOf(stored)['999001|1'].received], [null, 500]);
  });

  it('keeps what Talentia\'s lists of POs received in full and closed POs say (1.65): only those lists say one left them', () => {
    const inFull = (n, extra = {}) => po(n, { status: '3', received: 1000, source: 'received', ...extra });
    const shut = (n) => po(n, { received: 600, source: 'closed' }, { isSolde: 'true', dateSolde: '2026-11-20' });
    const closed = (stored, orders, now, company = '999001') => recordOrders(stored, orders, { company, complete: true, now, lists: 'closed' });
    let stored = recordOrders(null, [po(1, { received: 300 })], { company: '999001', now: NOW });
    stored = closed(stored, [inFull(1), inFull(2), shut(3)], NOW);
    const e = ledgerOf(stored);
    assert.deepEqual([e['999001|1'].listedAs, e['999001|1'].status, e['999001|3'].listedAs, e['999001|3'].closedOn, e['999001|3'].goneAt], ['received', '3', 'closed', '2026-11-20', null]);
    assert.equal(fullListAt(stored, '999001'), NOW);
    // The usual lists, read in full, do not show them, by design: they stay as their lists say.
    const open = recordOrders(stored, [po(4)], { company: '999001', complete: true, now: NOW + 1000 });
    assert.deepEqual(['1', '2', '3'].map((n) => ledgerOf(open)[`999001|${n}`].goneAt), [null, null, null]);
    assert.equal(fullListAt(open, '999001'), NOW, 'kept by every write');
    // Read again within 12 hours, unchanged: nothing written; a day later, when they were last read in full too.
    const soon = closed(open, [inFull(1), inFull(2), shut(3)], NOW + 3600e3);
    assert.ok(noneWritten(open, soon));
    assert.equal(fullListAt(soon, '999001'), NOW);
    const later = closed(open, [inFull(1), inFull(2), shut(3)], NOW + DAY);
    assert.equal(fullListAt(later, '999001'), NOW + DAY);
    // No longer in those lists, read in full: it left them; the POs of the usual lists are not theirs to say.
    const left = closed(later, [inFull(1), shut(3)], NOW + 2 * DAY);
    assert.deepEqual([ledgerOf(left)['999001|2'].goneAt, ledgerOf(left)['999001|4'].goneAt], [NOW + 2 * DAY, null]);
    // In the usual lists again (its latest receipt canceled): to receive.
    const back = recordOrders(left, [po(1, { received: 800 }), po(4)], { company: '999001', complete: true, now: NOW + 3 * DAY });
    assert.deepEqual([ledgerOf(back)['999001|1'].listedAs, ledgerOf(back)['999001|1'].status, ledgerOf(back)['999001|3'].goneAt], ['', '2', null]);
    const two = closed(back, [], NOW + 4 * DAY, '999002');
    assert.deepEqual([fullListAt(two, '999001'), fullListAt(two, '999002'), fullListAt(two), fullListAt(null)], [NOW + 2 * DAY, NOW + 4 * DAY, NOW + 4 * DAY, null]);
    const old = { number: 'old', lastSeen: NOW - (LEDGER_RETENTION.days + 1) * DAY };
    assert.deepEqual(compactLedger({ ...two, pos: { ...two.pos, 'c|old': old } }, NOW + 4 * DAY).full, two.full, 'the retention keeps it');
  });

  it('keeps the first receipt it saw of a PO (1.66): the earliest of its last receipts, none once nothing is received', () => {
    const at = (stored, n = '1') => ledgerOf(stored)[`999001|${n}`];
    let stored = recordOrders(null, [po(1, { received: 300 }, { dateReception: '2026-06-10' })], { company: '999001', now: NOW });
    assert.equal(at(stored).firstReceipt, '2026-06-10');
    stored = recordOrders(stored, [po(1, { received: 600 }, { dateReception: '2026-07-15' })], { company: '999001', now: NOW + 1000 });
    assert.deepEqual([at(stored).firstReceipt, at(stored).lastReceipt], ['2026-06-10', '2026-07-15']);
    assert.ok(noneWritten(stored, recordOrders(stored, [po(1, { received: 600 }, { dateReception: '2026-07-15' })], { company: '999001', now: NOW + 2000 })), 'unchanged: no PO written');
    // Kept before 1.66, without it: the last receipt stands for it, written once.
    const older = { v: 1, pos: { '999001|1': { ...at(stored), firstReceipt: undefined, lastSeen: NOW + 2000 } } };
    const filled = recordOrders(older, [po(1, { received: 600 }, { dateReception: '2026-07-15' })], { company: '999001', now: NOW + 3000 });
    assert.equal(at(filled).firstReceipt, '2026-07-15');
    assert.equal(factsOf({ ...at(older), firstReceipt: undefined }).firstReceipt, '2026-07-15', 'not known: the last one');
    // Its receipts canceled: none.
    assert.equal(at(recordOrders(stored, [po(1, { received: 0 })], { company: '999001', now: NOW + 4000 })).firstReceipt, '');
    // First seen in Talentia's full list: only its last receipt is known.
    const closed = recordOrders(null, [po(2, { status: '3', received: 1000, source: 'received' }, { dateReception: '2026-03-01' })], { company: '999001', now: NOW, lists: 'closed' });
    assert.equal(at(closed, '2').firstReceipt, '2026-03-01');
  });

  it('forgets a PO 3 years after it was last listed; past its size, only POs that left Talentia\'s lists', () => {
    const pos = { 'c|old': { number: 'old', lastSeen: NOW - (LEDGER_RETENTION.days + 1) * DAY } };
    // Listed longest ago, yet still listed: never dropped.
    for (let i = 0; i < 10; i += 1) pos[`c|listed${i}`] = { number: `l${i}`, lastSeen: NOW - 500 * DAY };
    for (let i = 0; i < LEDGER_RETENTION.max; i += 1) pos[`c|${i}`] = { number: String(i), lastSeen: NOW - i * 1000, goneAt: NOW };
    const out = compactLedger({ v: 1, rule: 2, pos }, NOW);
    assert.equal(Object.keys(out.pos).length, LEDGER_RETENTION.max);
    assert.ok(!out.pos['c|old'] && out.pos['c|0']);
    assert.equal(Object.keys(out.pos).filter((k) => k.startsWith('c|listed')).length, 10);
    assert.ok(out.pos[`c|${LEDGER_RETENTION.max - 11}`] && !out.pos[`c|${LEDGER_RETENTION.max - 10}`], 'those gone longest ago dropped');
    const small = { v: 1, pos: { 'c|1': { lastSeen: NOW } } };
    assert.equal(compactLedger(small, NOW), small, 'nothing to forget: the same object, nothing written');
  });

  it('drops no listed PO, however many: 15,000 stay 15,000, their full list still said read', () => {
    const listed = Array.from({ length: 15000 }, (_, i) => po(100000 + i));
    const stored = recordOrders(recordOrders(null, listed.slice(0, 10000), { company: '999001', complete: true, now: NOW }),
      listed.slice(10000).map((o) => ({ ...o, source: 'closed' })), { company: '999001', complete: true, lists: 'closed', now: NOW });
    const out = compactLedger(stored, NOW + 1000);
    assert.equal(Object.keys(out.pos).length, 15000);
    assert.deepEqual([fullListAt(out, '999001'), fullListCut(out, '999001')], [NOW, false]);
  });

  it('a ledger an earlier version may have cut never says its full list was read, until it is again', () => {
    const pos = Object.fromEntries(Array.from({ length: 12000 }, (_, i) => [`999001|${100000 + i}`, { number: String(100000 + i), company: i % 2 ? '999001' : '999002', firstSeen: NOW, lastSeen: NOW }]));
    const old = { v: 1, pos, full: { 999001: NOW, 999002: NOW } };
    // Read before the compaction of the start too.
    assert.deepEqual([fullListAt(old, '999001'), fullListAt(old, ''), fullListCut(old, '999001,999002'), fullListCut(old, '999003')], [null, null, true, false]);
    assert.equal(insights(old, { today: '2026-07-15', scope: 'all', period: 'all', company: '999001' }).coverage.full, null);
    const out = compactLedger(old, NOW + 1000);
    assert.deepEqual([Object.keys(out.pos).length, out.full, out.cut.sort()], [12000, undefined, ['999001', '999002']]);
    assert.equal(compactLedger(out, NOW + 2000), out, 'said once');
    // One company's full list read again: it is whole, the other still not.
    const read = recordOrders(out, [po(1, { source: 'closed' })], { company: '999001', complete: true, lists: 'closed', now: NOW + 3000 });
    assert.deepEqual([fullListAt(read, '999001'), fullListCut(read, '999001'), fullListAt(read, '999002'), read.cut], [NOW + 3000, false, null, ['999002']]);
    const both = recordOrders(read, [], { company: '999001,999002', complete: true, lists: 'closed', now: NOW + 4000 });
    assert.deepEqual([fullListAt(both, '999001,999002'), 'cut' in both], [NOW + 4000, false]);
    // A smaller one lost nothing.
    const small = { v: 1, pos: Object.fromEntries(Object.entries(pos).slice(0, 11999)), full: { 999001: NOW } };
    assert.deepEqual([fullListAt(small, '999001'), fullListCut(small, '999001'), compactLedger(small, NOW)], [NOW, false, small]);
  });
});

describe('Finance insights', () => {
  it('what each PO counts for: what was ordered is received, still to receive, or left by a closed PO', () => {
    const listed = [
      po(1, { status: '0' }), po(2, { status: '8', amount: 2000 }), po(3, { received: 400 }), po(4, { received: 1000 }),
      po(5, { received: 600 }, { isSolde: 'true' }),
    ];
    let stored = recordOrders(null, [...listed, po(6, { received: 250 }), po(7, { status: '8' })], { company: '999001', now: NOW });
    // 6 (approved, partly received) and 7 (awaiting approval) leave the lists.
    stored = recordOrders(stored, listed, { company: '999001', complete: true, now: NOW + DAY });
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
    let stored = recordOrders(null, [po(1, { received: 300 }), po(2, { status: '8' }), po(6, { received: 250 })], { company: '999001', now: NOW });
    // 6 leaves the usual lists partly received: received in full or closed, which they do not say.
    stored = recordOrders(stored, [po(1, { received: 300 }), po(2, { status: '8' })], { company: '999001', complete: true, now: NOW + DAY });
    stored = recordOrders(stored, [
      po(3, { status: '3', received: 950, source: 'received' }),
      po(4, { received: 600, source: 'closed' }, { isSolde: 'true', dateSolde: '2026-11-20' }),
      po(5, { status: '3', received: 1000, source: 'closed' }, { isSolde: 'true' }),
    ], { company: '999001', complete: true, now: NOW + DAY, lists: 'closed' });
    const f = factsByNumber(stored);
    assert.deepEqual(['3', '4', '5', '6'].map((n) => [f[n].state, f[n].received, f[n].released, f[n].assumed]),
      [['completed', 950, 50, false], ['completed', 600, 400, false], ['completed', 1000, 0, false], ['completed', 1000, 0, true]]);
    assert.deepEqual([f[4].listedAs, f[4].closed, f[4].closedOn], ['closed', true, '2026-11-20']);
    const base = { company: '999001', number: '7', amount: 1000, received: 900 };
    assert.deepEqual([factsOf({ ...base, status: '3' }).state, factsOf({ ...base, status: '3', goneAt: NOW }).state, factsOf({ ...base, status: '3', goneAt: NOW }).assumed],
      ['completed', 'completed', false], 'status 3 (Réceptionné): received in full, gone or not');
    assert.equal(factsOf({ ...base, status: '2', goneAt: NOW, listedAs: 'received' }).assumed, false, 'its list said how it ended');
    const all = insights(stored, { today: TODAY, scope: 'all' });
    assert.deepEqual(all.totals.count, { all: 6, entry: 0, approval: 1, open: 1, completed: 4, assumed: 1 });
    assert.deepEqual(insights(stored, { today: TODAY, scope: 'all', state: 'completed' }).facts.map((x) => x.number).sort(), ['3', '4', '5', '6']);
    assert.deepEqual(insights(stored, { today: TODAY, scope: 'all', state: 'open' }).facts.map((x) => x.number), ['1']);
    assert.equal(insights(stored, { today: TODAY, scope: 'all', state: 'bogus' }).facts.length, 6, 'all');
    // 'mine' with other POs counted as the user's (1.67: a covered colleague's), never with 'all'.
    const mine = insights(stored, { today: TODAY, scope: 'mine' }).facts.length;
    const first = Object.values(ledgerOf(stored)).find((e) => !e.mine);
    const also = (e) => e === first;
    if (first) {
      assert.equal(insights(stored, { today: TODAY, scope: 'mine', also }).facts.length, mine + 1);
      assert.equal(insights(stored, { today: TODAY, scope: 'all', also }).facts.length, 6);
    }
    assert.deepEqual([all.coverage.full, insights(stored, { today: TODAY, company: '999002' }).coverage.full], [NOW + DAY, null]);
  });

  it('received, not invoiced: POs received in full count too, not closed ones nor those Talentia no longer lists', () => {
    let stored = recordOrders(null, [po(1, { received: 600, invoiced: 100 }), po(2, { received: 250 })], { company: '999001', now: NOW });
    // 2 leaves the usual lists partly received (assumed received in full): its invoiced amount is old.
    stored = recordOrders(stored, [po(1, { received: 600, invoiced: 100 })], { company: '999001', complete: true, now: NOW + DAY });
    const received = { dateReception: '2026-10-01' };
    const full = [po(3, { status: '3', received: 1000, source: 'received' }, received), po(4, { received: 700, invoiced: 500, source: 'closed' }, { isSolde: 'true', ...received }),
      po(5, { status: '3', received: 1000, invoiced: 1000, source: 'received' }, received), po(6, { status: '3', received: 1000, source: 'received' }, received)];
    stored = recordOrders(stored, full, { company: '999001', complete: true, now: NOW + DAY, lists: 'closed' });
    // 6 leaves those lists: old too.
    stored = recordOrders(stored, full.slice(0, 3), { company: '999001', complete: true, now: NOW + 2 * DAY, lists: 'closed' });
    const f = factsByNumber(stored);
    assert.deepEqual(['1', '2', '3', '4', '5', '6'].map((n) => f[n].notInvoiced), [500, 0, 1000, 0, 0, 0], '4 closed: nothing more can be invoiced on it');
    const data = insights(stored, { today: TODAY, scope: 'all' });
    assert.equal(data.totals.notInvoiced, 1500);
    assert.deepEqual(data.watch.find((w) => w.kind === 'invoice').items.map((i) => i.fact.number), ['3']);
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
    ], { company: '999001', now: NOW });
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
    ], { company: '999001', now: NOW });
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
      ['TEST-ENTITY', 400, { '2026-Q1': 400, '2026-Q2': 0, '2026-Q3': 0, '2026-Q4': 0 }],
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
    ], { company: '999001', now: NOW });
    const watch = insights(stored, { today: TODAY }).watch;
    assert.deepEqual(Object.fromEntries(watch.map((w) => [w.kind, w.items.map((i) => i.fact.number)])),
      { blocked: ['1'], late: ['2'], stale: ['3'], due: ['4'], approval: ['6'], invoice: ['2'] }, 'nothing is expected before a period starts (8)');
    assert.deepEqual(watch.find((w) => w.kind === 'stale').items[0].days, 73, 'approved 73 days ago');
    assert.deepEqual(watch.find((w) => w.kind === 'invoice').items.map((i) => [i.amount, i.days]), [[100, 58]], 'received on 30 Sept, no invoice since');
  });
});

describe('Finance 1.66: year over year, lead times, dormant commitments', () => {
  it('compares a period with the same span a year before: to date while it runs, whole once over, none for all', () => {
    assert.deepEqual(compareRange('fy', TODAY, 4), {
      period: 'fy', kind: 'preset', toDate: true, whole: { from: '2025-04-01', to: '2026-03-31', first: 2025, last: 2026 },
      current: { from: '2026-04-01', to: '2026-11-27' }, previous: { from: '2025-04-01', to: '2025-11-27' },
    });
    assert.deepEqual(compareRange('lastFy', TODAY, 4), {
      period: 'lastFy', kind: 'preset', toDate: false, whole: { from: '2024-04-01', to: '2025-03-31', first: 2024, last: 2025 },
      current: { from: '2025-04-01', to: '2026-03-31' }, previous: { from: '2024-04-01', to: '2025-03-31' },
    });
    assert.deepEqual([compareRange('12m', TODAY).current, compareRange('12m', TODAY).previous, compareRange('12m', TODAY).whole],
      [{ from: '2025-12-01', to: '2026-11-27' }, { from: '2024-12-01', to: '2025-11-27' }, { from: '2024-12-01', to: '2025-11-30' }]);
    assert.deepEqual(compareRange('fy', '2028-02-29', 3).previous, { from: '2026-03-01', to: '2027-02-28' }, '29 February: the 28th a year before');
    assert.equal(compareRange('fy', '2028-02-29', 3).toDate, false, 'its last day: the whole year');
    assert.deepEqual(compareRange('fy', '2028-02-28', 3).whole, { from: '2026-03-01', to: '2027-02-28', first: 2026, last: 2027 });
    assert.equal(compareRange('all', TODAY), null);
    assert.deepEqual([changeOf(1120, 1000), changeOf(920, 1000), changeOf(500, 0), changeOf(0, 0)], [0.12, -0.08, null, null]);
  });

  it('year over year: totals to the same day, last year\'s months aligned with this one\'s, each supplier on both sides', () => {
    const stored = recordOrders(null, [
      po(1, { date: '2026-05-10', amount: 3000 }),
      po(2, { date: '2026-11-02', amount: 1000, supplierCode: 'F2', supplierName: 'CONTOSO SECURITY', status: '8' }),
      po(3, { date: '2025-05-12', amount: 2000 }),
      po(4, { date: '2025-11-27', amount: 500, supplierCode: 'F3', supplierName: 'FABRIKAM' }),
      // After the same day last year: in last year's months, not in its totals; before last fiscal year: in neither.
      po(5, { date: '2025-12-15', amount: 700 }),
      po(6, { date: '2025-03-31', amount: 900 }),
      po(7, { date: '2025-06-01', amount: 400, mine: false }),
    ], { company: '999001', now: NOW });
    const data = insights(stored, { today: TODAY, fyStart: 4, compare: true });
    const c = data.compare;
    assert.deepEqual([c.now.ordered, c.now.approval, c.before.ordered, c.before.count.all], [3000, 1000, 2500, 2], 'mine, to 27 November of each year');
    assert.equal(c.months.length, data.months.length);
    assert.deepEqual([c.months[0].month, c.months[11].month], ['2025-04', '2026-03'], 'last fiscal year, month by month');
    assert.deepEqual(c.months.filter((m) => m.total).map((m) => [m.month, m.total]), [['2025-05', 2000], ['2025-11', 500], ['2025-12', 700]]);
    assert.deepEqual(c.suppliers.map((x) => [x.label, x.now.total, x.before.total, x.now.ordered]),
      [['NORTHWIND IT', 3000, 2000, 3000], ['CONTOSO SECURITY', 1000, 0, 0], ['FABRIKAM', 0, 500, 0]]);
    assert.equal(insights(stored, { today: TODAY, fyStart: 4 }).compare, null, 'only when asked');
    assert.equal(insights(stored, { today: TODAY, period: 'all', compare: true }).compare, null, 'none for all');
    assert.deepEqual(insights(stored, { today: TODAY, scope: 'all', fyStart: 4, compare: true }).compare.before.ordered, 2900, 'everyone\'s');
  });

  it('lead times: median, average and count of each span, by department, supplier or requester; spans without both days, negative or absurd left out', () => {
    let stored = recordOrders(null, [
      // 5 days to approval, 30 to its first receipt, received in full then (its end).
      po(1, { date: '2026-01-10', status: '3', received: 1000, source: 'received' }, { dateValidation: '2026-01-15', dateReception: '2026-02-14' }),
      // 2 days, its first receipt 30 days after; still open.
      po(2, { date: '2026-02-01', received: 200, supplierCode: 'F2', supplierName: 'CONTOSO SECURITY', requester: 'asmith' },
        { dateValidation: '2026-02-03', dateReception: '2026-03-05' }),
      // 10 days, 21 to its first receipt, closed 90 days after its approval.
      po(3, { date: '2026-03-01', received: 400, source: 'closed', department: 'IT_INFRA' }, { dateValidation: '2026-03-11', dateReception: '2026-04-01', isSolde: 'true', dateSolde: '2026-06-09' }),
      po(4, { date: '2026-03-02', status: '8' }, { dateValidation: '2026-03-05' }),
      // Approved before its date (typed wrong), a receipt 5 years after: left out.
      po(5, { date: '2026-04-10', received: 100 }, { dateValidation: '2021-04-01', dateReception: '2026-04-20' }),
      po(6, { date: '2026-04-11' }),
    ], { company: '999001', now: NOW });
    // PO 2's next receipt: its first stays.
    stored = recordOrders(stored, [po(2, { date: '2026-02-01', received: 500, supplierCode: 'F2', supplierName: 'CONTOSO SECURITY', requester: 'asmith' },
      { dateValidation: '2026-02-03', dateReception: '2026-05-20' })], { company: '999001', now: NOW + 1000 });
    const { facts } = insights(stored, { today: TODAY, scope: 'all' });
    const lt = leadTimes(facts);
    assert.deepEqual(lt.all, {
      approval: { count: 3, median: 5, average: 5.7 }, receipt: { count: 3, median: 30, average: 27 }, end: { count: 2, median: 60, average: 60 },
    });
    assert.deepEqual(lt.pos.map((p) => [p.fact.number, p.approval, p.receipt, p.end]), [['1', 5, 30, 30], ['2', 2, 30, null], ['3', 10, 21, 90]]);
    assert.deepEqual(lt.groups.map((g) => [g.key, g.count, g.approval.median, g.end.median]), [['TEST-ENTITY', 2, 3.5, 30], ['IT_INFRA', 1, 10, 90]], 'the most POs first');
    assert.deepEqual(leadTimes(facts, { by: 'supplier' }).groups.map((g) => [g.label, g.count]), [['NORTHWIND IT', 2], ['CONTOSO SECURITY', 1]]);
    assert.deepEqual(leadTimes(facts, { by: 'requester' }).groups.map((g) => g.key), ['jdoe', 'asmith']);
    assert.equal(leadTimes([]).all.approval.median, null);
  });

  it('dormant commitments: approved, money left, nothing received for N months or more, whatever their date; the longest first', () => {
    assert.deepEqual([monthsBetween('2026-08-27', TODAY), monthsBetween('2026-08-28', TODAY), monthsBetween('2026-08-31', '2026-11-30'), monthsBetween('2026-08-31', '2026-11-29')],
      [3, 2, 3, 2], 'a month\'s last day stands for any later one');
    const stored = recordOrders(null, [
      po(1, { received: 300 }, { dateValidation: '2026-06-01', dateReception: '2026-08-27' }),
      po(2, { received: 300 }, { dateValidation: '2026-06-01', dateReception: '2026-08-28' }),
      po(3, { amount: 5000 }, { dateValidation: '2026-05-02', isBloque: 'true' }),
      po(4, { date: '2025-06-01', amount: 800 }),
      po(5, { received: 400, source: 'closed' }, { dateValidation: '2026-01-02', isSolde: 'true' }),
      po(6, { received: 1000 }, { dateValidation: '2026-01-02', dateReception: '2026-02-01' }),
      po(7, { status: '8', date: '2026-01-02' }),
      po(8, { mine: false }, { dateValidation: '2026-01-02' }),
    ], { company: '999001', now: NOW });
    const data = insights(stored, { today: TODAY });
    assert.ok(!data.facts.some((f) => f.number === '4'), 'dated last fiscal year');
    const d = data.dormant;
    assert.deepEqual(d.items.map((i) => [i.fact.number, i.from, i.months, i.amount, i.blocked]),
      [['4', 'date', 17, 800, false], ['3', 'approval', 6, 5000, true], ['1', 'receipt', 3, 700, false]]);
    assert.deepEqual([d.months, d.count, d.amount], [3, 3, 6500]);
    assert.deepEqual(insights(stored, { today: TODAY, dormantMonths: 6 }).dormant.items.map((i) => i.fact.number), ['4', '3']);
    assert.deepEqual(insights(stored, { today: TODAY, scope: 'all' }).dormant.items.map((i) => i.fact.number), ['4', '8', '3', '1'], 'everyone\'s');
    assert.equal(insights(stored, { today: TODAY, state: 'completed' }).dormant.count, 0, 'the status filter holds');
    assert.equal(dormantList(data.facts, { today: TODAY, months: 12 }).count, 0);
    assert.deepEqual([financeOf({}).dormantMonths, financeOf({ finance: { dormantMonths: 12 } }).dormantMonths, financeOf({ finance: { dormantMonths: 1 } }).dormantMonths,
      financeOf({ finance: { dormantMonths: '6' } }).dormantMonths], [3, 12, 3, 3], 'from 2 to 12 months, 3 by default');
  });
});

describe('Finance 1.66: any period', () => {
  it('reads a month, a fiscal quarter or a range of days besides the presets, which lists keep to', () => {
    assert.deepEqual(PERIODS, ['fy', 'lastFy', '12m', 'all']);
    assert.deepEqual(['fy', 'm:2026-11', 'q:2026-Q4', 'r:2026-10-01..2026-11-30'].map(periodOf),
      [{ kind: 'preset', id: 'fy' }, { kind: 'month', ym: '2026-11' }, { kind: 'quarter', fy: 2026, q: 4 }, { kind: 'range', from: '2026-10-01', to: '2026-11-30' }]);
    assert.deepEqual(['m:2026-13', 'q:2026-Q5', 'r:2026-11-30..2026-10-01', 'r:2026-02-30..2026-03-01', 'r:2016-01-01..2026-02-01', 'm:1999-12', 'month', ''].map(isPeriod),
      [false, false, false, false, false, false, false, false], 'a month 13, a fifth quarter, days the wrong way round or not days, over ten years');
    assert.deepEqual(periodRange('m:2028-02', TODAY), { period: 'm:2028-02', kind: 'month', from: '2028-02-01', to: '2028-02-29' });
    assert.deepEqual(periodRange('q:2026-Q4', TODAY, 4), { period: 'q:2026-Q4', kind: 'quarter', from: '2027-01-01', to: '2027-03-31', fy: 2026, q: 4 },
      'the fiscal year 2026/27\'s last quarter');
    assert.deepEqual([quarterRange(2026, 1), quarterRange(2026, 3, 11)], [{ from: '2026-01-01', to: '2026-03-31' }, { from: '2027-05-01', to: '2027-07-31' }]);
    assert.deepEqual(periodRange('r:2026-10-15..2026-11-02', TODAY), { period: 'r:2026-10-15..2026-11-02', kind: 'range', from: '2026-10-15', to: '2026-11-02' });
    assert.deepEqual(periodRange('fy', TODAY), { period: 'fy', from: '2026-01-01', to: '2026-12-31', first: 2026, last: 2026 }, 'presets as before');
  });

  it('counts the POs of a month, a quarter or some days, month by month; compares them with the same a year before', () => {
    const stored = recordOrders(null, [
      po(1, { date: '2026-10-20', amount: 1000 }), po(2, { date: '2026-11-03', amount: 2000 }), po(3, { date: '2026-11-25', amount: 500 }),
      po(4, { date: '2025-11-10', amount: 4000 }), po(5, { date: '2025-11-28', amount: 300 }), po(6, { date: '2025-10-01', amount: 700 }),
    ], { company: '999001', now: NOW });
    const month = insights(stored, { today: TODAY, period: 'm:2026-11', compare: true });
    assert.deepEqual([month.facts.map((f) => f.number).sort(), month.months.map((m) => m.month)], [['2', '3'], ['2026-11']]);
    assert.deepEqual([month.compare.toDate, month.compare.now.ordered, month.compare.before.ordered, month.compare.whole.period, month.compare.months[0].total],
      [true, 2500, 4000, 'm:2025-11', 4300], 'November to the 27th against November 2025 to the 27th; its month in full beside');
    const quarter = insights(stored, { today: TODAY, period: 'q:2026-Q4', compare: true });
    assert.deepEqual([quarter.facts.length, quarter.months.length, quarter.compare.before.ordered, quarter.compare.whole.period], [3, 3, 4700, 'q:2025-Q4']);
    const days = insights(stored, { today: TODAY, period: 'r:2026-10-15..2026-11-10', compare: true });
    assert.deepEqual([days.facts.map((f) => f.number).sort(), days.months.map((m) => m.month), days.compare.toDate, days.compare.before.ordered],
      [['1', '2'], ['2026-10', '2026-11'], false, 4000]);
    assert.equal(insights(stored, { today: TODAY, period: 'm:2026-13' }).range.period, 'fy', 'not a period: this fiscal year');
  });
});
