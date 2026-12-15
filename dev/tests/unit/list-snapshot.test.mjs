// The lists as last read (1.66, lib/list-snapshot.js): kept by company for Talentia's address, 7 days at most, and the
// rule that reads Talentia's full list as PO Boost connects.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { snapshotOf, listsOf, withLists, withClosed, compactSnapshot, fullListDue, SNAPSHOT_COMPANIES, FULL_LIST_MAX_AGE } from '../../../extension/lib/list-snapshot.js';
import { recordOrders } from '../../../extension/lib/ledger.js';
import { shownLists, fullListReadAt, fullListRecent } from '../../../extension/ui/last-lists.js';

const NOW = Date.parse('2026-12-08T09:12:00Z');
const HOUR = 3600e3;
const DAY = 24 * HOUR;
const ORIGIN = 'https://finance.example.test';
const po = (number, extra = {}) => ({ id: `1${number}`, number, company: '100001', source: 'entry', mine: true, raw: {}, ...extra });

describe('the lists as last read', () => {
  it('keeps each company\'s lists and full list, for Talentia\'s address only, 7 days at most', () => {
    let kept = withLists(null, { origin: ORIGIN, company: '100001', orders: [po('90100'), po('90101', { source: 'reception' })], complete: true, receptionOk: true, now: NOW });
    kept = withClosed(kept, { origin: ORIGIN, company: '100001', closed: { ok: true, at: NOW, orders: [po('95521', { source: 'received' })], complete: true, via: 'all' }, now: NOW });
    const lists = listsOf(kept, '100001', { origin: ORIGIN, now: NOW });
    assert.deepEqual([lists.at, lists.orders.map((o) => o.number), lists.complete, lists.receptionOk, lists.closed.orders.map((o) => o.number)], [NOW, ['90100', '90101'], true, true, ['95521']]);
    assert.equal(listsOf(kept, '100001', { origin: 'https://other.example.test', now: NOW }), null, 'another organization: none');
    assert.equal(listsOf(kept, '100001', { origin: ORIGIN, now: NOW + 8 * DAY }), null, 'older than 7 days: none');
    // A read that failed is not kept: what was read before stays.
    assert.equal(withClosed(kept, { origin: ORIGIN, company: '100001', closed: { ok: false, orders: [] }, now: NOW }), kept);
    // Lists read again keep the full list read before.
    const again = withLists(kept, { origin: ORIGIN, company: '100001', orders: [po('90100')], complete: true, receptionOk: true, now: NOW + HOUR });
    assert.deepEqual([listsOf(again, '100001', { origin: ORIGIN, now: NOW + HOUR }).closed.at, listsOf(again, '100001', { origin: ORIGIN, now: NOW + HOUR }).at], [NOW, NOW + HOUR]);
  });

  it('keeps the companies read last, and forgets what is too old at start', () => {
    let kept = null;
    for (let i = 0; i <= SNAPSHOT_COMPANIES; i++) kept = withLists(kept, { origin: ORIGIN, company: `C${i}`, orders: [po('90100', { company: `C${i}` })], now: NOW + i * 1000 });
    assert.deepEqual(Object.keys(snapshotOf(kept, { origin: ORIGIN, now: NOW + 9000 }).companies).sort(), ['C1', 'C2', 'C3']);
    assert.equal(compactSnapshot(kept, NOW + 9000), kept, 'nothing to forget: nothing written');
    assert.equal(compactSnapshot(kept, NOW + 8 * DAY), null, 'all too old: none left');
    const mixed = withLists(kept, { origin: ORIGIN, company: 'C9', orders: [], now: NOW + 6 * DAY });
    assert.deepEqual(Object.keys(compactSnapshot(mixed, NOW + 7.5 * DAY).companies), ['C9']);
    assert.equal(compactSnapshot(undefined, NOW), undefined);
  });

  it('reads the full list as PO Boost connects only when never read, older than 6 hours, or a PO left the usual lists since', () => {
    const company = '100001';
    const kept = withClosed(withLists(null, { origin: ORIGIN, company, orders: [po('90100'), po('90101', { source: 'reception' })], complete: true, receptionOk: true, now: NOW }),
      { origin: ORIGIN, company, closed: { ok: true, at: NOW, orders: [], complete: true }, now: NOW });
    const before = listsOf(kept, company, { origin: ORIGIN, now: NOW });
    const live = [po('90100'), po('90101', { source: 'reception' })];
    assert.equal(fullListDue({ company, kept: null, live, complete: true, now: NOW }), 'never');
    assert.equal(fullListDue({ company, kept: before, live, complete: true, now: NOW + HOUR }), null, 'read an hour ago, nothing left: not read');
    assert.equal(fullListDue({ company, kept: before, live, complete: true, now: NOW + FULL_LIST_MAX_AGE + 1 }), 'old');
    assert.equal(fullListDue({ company, kept: before, live: [po('90100')], complete: true, now: NOW + HOUR }), 'left', '90101 left the lists');
    assert.equal(fullListDue({ company, kept: before, live: [po('90100')], complete: false, now: NOW + HOUR }), null, 'lists read in part: not told');
    // The ledger says when the full list was last read, and which PO left the usual lists since.
    const ledger = recordOrders(recordOrders(null, [po('95521', { source: 'received' })], { company, complete: true, lists: 'closed', now: NOW }),
      [po('90100')], { company, complete: true, now: NOW + 2 * HOUR });
    const gone = recordOrders(ledger, [], { company, complete: true, now: NOW + 3 * HOUR });
    assert.equal(fullListDue({ company, ledger, live: [po('90100')], complete: true, now: NOW + 4 * HOUR }), null);
    assert.equal(fullListDue({ company, ledger: gone, live: [], complete: true, now: NOW + 4 * HOUR }), 'left', 'the ledger saw 90100 go after the last full read');
    assert.equal(fullListDue({ company: 'OTHER', ledger, live: [], now: NOW }), 'never');
  });

  it('shows what is kept until the lists are read live: all of it before connecting, the approved POs while their list is read (ui/last-lists.js)', () => {
    let keptLists = withLists(null, { origin: ORIGIN, company: '100001', orders: [po('90100'), po('90101', { source: 'reception' }), po('90102', { source: 'reception' })], complete: true, receptionOk: true, now: NOW });
    keptLists = withClosed(keptLists, { origin: ORIGIN, company: '100001', closed: { ok: true, at: NOW, orders: [po('95521', { source: 'received' })] }, now: NOW });
    const service = { company: '', state: { status: 'connecting' }, orders: [], receptionLoading: false, closedOrders: null };
    const ctx = { service, keptLists, settings: {} };
    let shown = shownLists(ctx);
    assert.deepEqual([shown.company, shown.orders.map((o) => o.number), shown.keptAt, shown.stale.size, shown.closed.kept], ['100001', ['90100', '90101', '90102'], NOW, 3, true]);
    // Connected, the approved POs on their way: the entry list read live, the approved POs as kept (one listed live already).
    Object.assign(service, { company: '100001', state: { status: 'connected' }, receptionLoading: true, orders: [po('90100'), po('90102', { source: 'reception' })] });
    shown = shownLists(ctx);
    assert.deepEqual([shown.orders.map((o) => o.number), shown.keptAt, [...shown.stale].map((o) => o.number)], [['90100', '90102', '90101'], NOW, ['90101']]);
    // Read live: nothing kept shown; the full list read in this page replaces the kept one.
    Object.assign(service, { receptionLoading: false, closedOrders: { company: '100001', at: NOW + 1, ok: true, orders: [] } });
    shown = shownLists(ctx);
    assert.deepEqual([shown.orders.length, shown.keptAt, shown.stale.size, shown.closed], [2, null, 0, { orders: [], at: NOW + 1, kept: false, ok: true }]);
  });

  it('counts a full list read in the last 6 hours as recent as a page opens: read here, kept, or the ledger\'s', () => {
    const now = Date.now();
    const service = { closedOrders: null };
    // Read in part (1.79): never counted as read, whatever its time.
    const partial = { service, keptLists: withClosed(null, { origin: ORIGIN, company: '100001', closed: { ok: true, complete: false, at: now - 60e3, orders: [] }, now }) };
    assert.deepEqual([fullListReadAt(partial, '100001'), fullListRecent(partial, '100001')], [null, false], 'kept, read in part a minute ago');
    service.closedOrders = { company: '100001', at: now - 60e3, ok: true, complete: false, orders: [] };
    assert.equal(fullListRecent({ service }, '100001'), false, 'read here in part');
    service.closedOrders = null;
    const ctx = { service, keptLists: withClosed(null, { origin: ORIGIN, company: '100001', closed: { ok: true, complete: true, at: now - 7 * HOUR, orders: [] }, now }) };
    assert.deepEqual([fullListReadAt(ctx, '100001'), fullListRecent(ctx, '100001')], [now - 7 * HOUR, false], 'kept, 7 hours old');
    assert.equal(fullListRecent(ctx, 'OTHER'), false, 'never read');
    service.closedOrders = { company: '100001', at: now - 60e3, ok: false, orders: [] };
    assert.equal(fullListRecent(ctx, '100001'), false, 'a read that failed does not count');
    service.closedOrders = { company: '100001', at: now - 60e3, ok: true, complete: true, orders: [] };
    assert.equal(fullListRecent(ctx, '100001'), true, 'read here a minute ago');
    service.closedOrders = null;
    const ledger = recordOrders(null, [po('95521', { source: 'received' })], { company: '100001', complete: true, lists: 'closed', now: now - 2 * HOUR });
    assert.deepEqual([fullListReadAt(ctx, '100001', { ledger }), fullListRecent(ctx, '100001', { ledger })], [now - 2 * HOUR, true], 'the ledger\'s');
    ctx.ledgerFullAt = { 100001: now - 5 * HOUR };
    assert.equal(fullListRecent(ctx, '100001'), true, 'as seen when PO Boost connected');
  });
});
