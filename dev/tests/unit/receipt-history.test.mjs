// lib/receipt-history.js: a PO's receipts as PO Boost knows them, and which one it may cancel (Talentia's Réception
// Annulation takes back the latest receipt only, observed 2026-11-30).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { receiptRows, cancellableOf, invoicedBeyond } from '../../../extension/lib/receipt-history.js';

const order = (received, day, by = 'jdoe', extra = {}) => ({ number: '90100', company: '100001', id: '1', source: 'reception', status: '2', received, raw: { dateReception: day, receptionBy: by }, ...extra });
const booked = (id, date, amount, before, at, extra = {}) => ({ id, company: '100001', poId: '1', po: '90100', date, amount, before, after: before + amount, at, outcome: 'booked', lines: [{ n: 0, q: amount / 720 }], ...extra });
const rows = (o, entries, months = null, today = '2026-11-30') => receiptRows({ order: o, entries, months, today, validationDay: 5, me: 'jdoe' });

describe('receipt history', () => {
  it('lists the receipts entered with PO Boost and each month\'s latest seen in the lists, newest first; the latest one stays cancellable past finance\'s day', () => {
    const months = { got: { '2026-10': { day: '2026-10-30', by: 'adam', total: 7200 }, '2026-11': { day: '2026-11-30', by: 'jdoe', total: 11520 } } };
    const entries = [booked('a', '2026-11-27', 3600, 7200, 2), booked('b', '2026-11-30', 720, 10800, 3)];
    const list = rows(order(11520, '2026-11-30'), entries, months);
    assert.deepEqual(list.map((r) => [r.day, r.amount, r.mine, r.latest, r.validated]), [
      ['2026-11-30', 720, true, true, false], ['2026-11-27', 3600, true, false, false], ['2026-10-30', null, false, false, true],
    ], 'November\'s latest seen is the one PO Boost entered: listed once; October was validated on 5 Nov');
    assert.equal(list[2].total, 7200);
    assert.deepEqual(list.map((r) => cancellableOf(r, { order: order(11520, '2026-11-30') }).reason), [null, 'notLatest', 'validated']);
    // In December, after the 5th: November likely booked; finance locks it by an action, so the latest one stays offered.
    const december = rows(order(11520, '2026-11-30'), entries, months, '2026-12-06');
    assert.deepEqual(december.map((r) => [r.validated, cancellableOf(r, { order: order(11520, '2026-11-30') }).reason]), [[true, null], [true, 'validated'], [true, 'validated']]);
    assert.equal(cancellableOf(december[0], { order: order(11520, '2026-11-30') }).mayBeBooked, true);
    assert.equal(cancellableOf(list[0], { order: order(11520, '2026-11-30') }).mayBeBooked, false);
    assert.equal(rows(order(11520, '2026-11-30'), entries, months, '2026-12-05')[0].validated, false, 'until the validation day included');
  });

  it('cancels only what Talentia lets PO Boost cancel: not when locked, not confirmed, or off its list', () => {
    const o = order(3600, '2026-11-27', 'adam');
    const [latest] = rows(o, [], { got: { '2026-11': { day: '2026-11-27', by: 'adam', total: 3600 } } });
    assert.deepEqual([latest.mine, latest.amount, latest.latest, cancellableOf(latest, { order: o }).ok], [false, null, true, true], "someone else's: Talentia cancels it as well");
    assert.equal(cancellableOf(latest, { order: o, locked: true }).reason, 'locked');
    assert.equal(cancellableOf(latest, { order: { ...o, source: 'ledger' } }).reason, 'notListed');
    const [unsure] = rows(order(0, ''), [booked('u', '2026-11-30', 720, 0, 1, { outcome: 'unknown' })]);
    assert.deepEqual([unsure.state, cancellableOf(unsure, { order: order(0, '') }).reason], ['unconfirmed', 'unconfirmed']);
    // Talentia's latest receipt, when no month kept says it.
    assert.deepEqual(rows(order(950, '2026-06-12', 'bdurand'), []).map((r) => [r.day, r.by, r.total]), [['2026-06-12', 'bdurand', 950]]);
  });

  it('keeps a cancelled receipt in the list, said cancelled, and the one before it becomes the latest', () => {
    const cancel = (id, target, outcome = 'cancelled', extra = {}) => ({ id, kind: 'cancel', company: '100001', poId: '1', at: 9, outcome, before: 4320, after: 3600, amount: 720, target, ...extra });
    const entries = [booked('a', '2026-11-27', 3600, 0, 2), booked('b', '2026-11-30', 720, 3600, 3), cancel('c', { day: '2026-11-30', by: 'jdoe', amount: 720, entryId: 'b' })];
    const list = rows(order(3600, '2026-11-27'), entries);
    assert.deepEqual(list.map((r) => [r.day, r.state, r.latest]), [['2026-11-30', 'cancelled', false], ['2026-11-27', 'booked', true]]);
    assert.deepEqual(list.map((r) => cancellableOf(r, { order: order(3600, '2026-11-27') }).reason), ['cancelled', null]);
    // Someone else's receipt cancelled from PO Boost: kept from the cancellation itself.
    const other = rows(order(0, ''), [cancel('d', { day: '2026-11-23', by: 'adam', amount: null, entryId: null }, 'cancelled', { before: 950, after: 0, amount: 950 })]);
    assert.deepEqual(other.map((r) => [r.day, r.by, r.amount, r.state]), [['2026-11-23', 'adam', 950, 'cancelled']]);
    const sent = rows(order(950, '2026-11-23', 'adam'), [cancel('e', { day: '2026-11-23', by: 'adam', amount: null, entryId: null }, 'unknown', { after: null, amount: null })],
      { got: { '2026-11': { day: '2026-11-23', by: 'adam', total: 950 } } });
    assert.deepEqual(sent.map((r) => [r.state, cancellableOf(r, { order: order(950, '2026-11-23', 'adam') }).reason]), [['cancelling', 'cancelling']]);
  });
  it('greys the latest receipt when more of the PO is invoiced than would stay received (Talentia refuses it), with the figures', () => {
    // As observed (2026-12-01): 22 500 invoiced, 33 375 received, the latest 11 250 matched to no invoice.
    const entries = [booked('b', '2026-11-30', 11250, 22125, 3)];
    const o = (invoiced) => order(33375, '2026-11-30', 'jdoe', { invoiced });
    const [latest] = rows(o(22500), entries);
    assert.deepEqual([latest.latest, latest.amount], [true, 11250]);
    assert.deepEqual(cancellableOf(latest, { order: o(22500) }), { ok: false, reason: 'invoiced', invoiced: 22500, amount: 11250, left: 22125 });
    assert.equal(cancellableOf(latest, { order: o(22125) }).ok, true, 'invoiced up to what would stay received: Talentia cancels it');
    assert.equal(cancellableOf({ ...latest, amount: null }, { order: o(22500) }).ok, true, 'its amount not known: offered, Talentia says if it refuses');
    assert.equal(invoicedBeyond({ received: 3800, invoiced: 3800, amount: 2470 }).left, 1330);
    assert.equal(invoicedBeyond({ received: 11400, invoiced: 8930, amount: 2470 }), null, 'as captured: cancelled');
  });

  it('greys the latest receipt once Talentia refused to cancel it, with its words; not for a lock only, nor for another receipt', () => {
    const refusal = (id, target, message) => ({ id, kind: 'cancel', company: '100001', poId: '1', at: 9, checkedAt: Date.UTC(2026, 11, 1, 15), outcome: 'notCancelled', before: 11250, after: 11250, amount: null, target, message });
    const months = { got: { '2026-11': { day: '2026-11-30', by: 'jroe', total: 11250 } } };
    const o = order(11250, '2026-11-30', 'jroe');
    const said = 'La période est clôturée';
    const [refused] = rows(o, [refusal('r', { day: '2026-11-30', by: 'jroe', amount: null, entryId: null }, said)], months, '2026-12-01');
    assert.deepEqual(cancellableOf(refused, { order: o }), { ok: false, reason: 'refused', message: said, at: Date.UTC(2026, 11, 1, 15) });
    const [locked] = rows(o, [refusal('l', { day: '2026-11-30', by: 'jroe', amount: null, entryId: null }, 'Attention, engagement verrouillé par adam')], months, '2026-12-01');
    assert.deepEqual([locked.refused, cancellableOf(locked, { order: o }).ok], [null, true], 'a lock passes');
    const [other] = rows(o, [refusal('o', { day: '2026-11-27', by: 'jroe', amount: null, entryId: null }, said)], months, '2026-12-01');
    assert.equal(cancellableOf(other, { order: o }).ok, true, 'refused for another receipt');
    const [noWords] = rows(o, [refusal('n', { day: '2026-11-30', by: 'jroe', amount: null, entryId: null }, null)], months, '2026-12-01');
    assert.equal(cancellableOf(noWords, { order: o }).ok, true, 'nothing said: not known');
  });

  it('with Talentia\'s history: each receipt it keeps, who entered it when known, its invoices; those PO Boost cancelled stay struck through', () => {
    const inv = { id: '9', number: '0000002366', day: '2026-11-25', amount: 720, piece: '673117', files: true, receipt: 2 };
    const history = { receipts: [{ n: 1, day: '2026-10-30', amount: 3600, invoiced: 0, invoices: [] }, { n: 2, day: '2026-11-27', amount: 720, invoiced: 720, invoices: [inv] }], invoices: [inv], received: 4320, invoiced: 720, consistent: true };
    const cancel = { id: 'c', kind: 'cancel', company: '100001', poId: '1', at: 9, outcome: 'cancelled', before: 5040, after: 4320, amount: 720, target: { day: '2026-11-30', by: 'jdoe', entryId: 'x' } };
    const entries = [booked('b', '2026-11-27', 720, 3600, 2), booked('x', '2026-11-30', 720, 4320, 3), cancel];
    const months = { got: { '2026-10': { day: '2026-10-30', by: 'adam', total: 3600 } } };
    const list = receiptRows({ order: order(4320, '2026-11-27', 'jdoe'), entries, months, today: '2026-11-30', validationDay: 5, me: 'jdoe', history });
    assert.deepEqual(list.map((r) => [r.key, r.day, r.amount, r.by, r.mine, r.state, r.latest]), [
      ['j:x', '2026-11-30', 720, 'jdoe', true, 'cancelled', false],
      ['r:2', '2026-11-27', 720, 'jdoe', true, 'booked', true],
      ['r:1', '2026-10-30', 3600, 'adam', false, 'booked', false],
    ], 'Talentia no longer lists the cancelled one; the one entered with PO Boost is matched by its day and amount; October\'s by the month seen');
    assert.deepEqual(list[1].invoices, [inv]);
    assert.equal(list[1].lines.length, 1, 'its quantities, from PO Boost\'s journal');
    assert.deepEqual(list.map((r) => cancellableOf(r, { order: order(4320, '2026-11-27', 'jdoe') }).reason), ['cancelled', 'invoiced', 'validated'], 'Talentia refuses to cancel an invoiced receipt');
    const notInvoiced = { ...list[1], invoices: [], invoiced: 0 };
    assert.equal(cancellableOf(notInvoiced, { order: order(4320, '2026-11-27', 'jdoe') }).ok, true);
    // A PO received in full (its list of them, status 3): its latest receipt can be cancelled too; a closed one cannot.
    assert.equal(cancellableOf(notInvoiced, { order: order(4320, '2026-11-27', 'jdoe', { source: 'received', status: '3' }) }).ok, true);
    assert.equal(cancellableOf(notInvoiced, { order: order(4320, '2026-11-27', 'jdoe', { source: 'closed', status: '3' }) }).reason, 'notListed');
    // A receipt PO Boost booked that Talentia no longer lists, cancelled elsewhere: not shown; one whose outcome is not known: shown.
    const gone = receiptRows({ order: order(4320, '2026-11-27'), entries: [booked('g', '2026-11-20', 100, 0, 1), booked('u', '2026-11-30', 50, 0, 4, { outcome: 'unknown' })], today: '2026-11-30', validationDay: 5, me: 'jdoe', history });
    assert.deepEqual(gone.map((r) => [r.key, r.state]), [['j:u', 'unconfirmed'], ['r:2', 'booked'], ['r:1', 'booked']]);
    // A cancellation of a colleague's latest receipt, not confirmed: that receipt says so.
    const pending = receiptRows({ order: order(4320, '2026-11-27', 'adam'), entries: [{ ...cancel, outcome: 'unknown', target: { day: '2026-11-27', by: 'adam', entryId: null } }], today: '2026-11-30', validationDay: 5, me: 'jdoe', history });
    assert.deepEqual(pending.map((r) => [r.key, r.state, r.by]), [['r:2', 'cancelling', 'adam'], ['r:1', 'booked', '']]);
  });
});
