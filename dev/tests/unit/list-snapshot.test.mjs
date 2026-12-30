// The lists as last read (1.66, lib/list-snapshot.js): kept by company for Talentia's address, 7 days at most, and the
// rule that reads Talentia's full list as PO Boost connects.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { snapshotOf, listsOf, withLists, withClosed, compactSnapshot, compactSnapshots, splitSnapshot, joinSnapshot, packSnapshot, fullListDue, SNAPSHOT_COMPANIES, FULL_LIST_MAX_AGE } from '../../../extension/lib/list-snapshot.js';
import { recordOrders } from '../../../extension/lib/ledger.js';
import { shownLists, fullListReadAt, fullListRecent, noteLeft, installLastLists } from '../../../extension/ui/last-lists.js';
import { readFullList } from '../../../extension/ui/full-list.js';
import { unpackOrder } from '../../../extension/lib/list-snapshot.js';

const snapshotOrder = (o) => unpackOrder(o).number;

const NOW = Date.parse('2026-12-08T09:12:00Z');
const HOUR = 3600e3;
const DAY = 24 * HOUR;
const ORIGIN = 'https://finance.example.test';
const po = (number, extra = {}) => ({ id: `1${number}`, number, company: '999001', source: 'entry', mine: true, raw: {}, ...extra });

describe('the lists as last read', () => {
  it('keeps each company\'s lists and full list, for Talentia\'s address only, 7 days at most', () => {
    let kept = withLists(null, { origin: ORIGIN, company: '999001', orders: [po('90100'), po('90101', { source: 'reception' })], complete: true, receptionOk: true, now: NOW });
    kept = withClosed(kept, { origin: ORIGIN, company: '999001', closed: { ok: true, at: NOW, orders: [po('95521', { source: 'received' })], complete: true, via: 'all' }, now: NOW });
    const lists = listsOf(kept, '999001', { origin: ORIGIN, now: NOW });
    assert.deepEqual([lists.at, lists.orders.map((o) => o.number), lists.complete, lists.receptionOk, lists.closed.orders.map((o) => o.number)], [NOW, ['90100', '90101'], true, true, ['95521']]);
    assert.equal(listsOf(kept, '999001', { origin: 'https://other.example.test', now: NOW }), null, 'another organization: none');
    assert.equal(listsOf(kept, '999001', { origin: ORIGIN, now: NOW + 8 * DAY }), null, 'older than 7 days: none');
    // A read that failed is not kept: what was read before stays.
    assert.equal(withClosed(kept, { origin: ORIGIN, company: '999001', closed: { ok: false, orders: [] }, now: NOW }), kept);
    // Lists read again keep the full list read before.
    const again = withLists(kept, { origin: ORIGIN, company: '999001', orders: [po('90100')], complete: true, receptionOk: true, now: NOW + HOUR });
    assert.deepEqual([listsOf(again, '999001', { origin: ORIGIN, now: NOW + HOUR }).closed.at, listsOf(again, '999001', { origin: ORIGIN, now: NOW + HOUR }).at], [NOW, NOW + HOUR]);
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
    const company = '999001';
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
    // The lists read before the full list, written after it: what they no longer show left before that read.
    const read = NOW + 3 * HOUR;
    const written = recordOrders(ledger, [], { company, complete: true, at: read - 1000, now: read + 25 });
    const full = listsOf(withClosed(null, { origin: ORIGIN, company, closed: { ok: true, at: read, orders: [], complete: true }, now: read }), company, { origin: ORIGIN, now: read });
    assert.equal(fullListDue({ company, ledger: written, kept: full, live: [], now: read + HOUR }), null, 'read once, not again');
  });

  it('reads the full list once more when a PO left the usual lists in the millisecond that list was read (1.100)', () => {
    const company = '999001';
    const at = NOW - HOUR;
    const list = (ledger, orders, when, lists) => recordOrders(ledger, orders, { company, complete: true, lists, at: when, now: when });
    const both = list(list(list(null, [po('90100')], at - 1000), [], at, 'closed'), [], at);
    const kept = (when, complete = true) => ({ complete: true, orders: [], closed: { at: when, complete } });
    const due = (ledger, from) => fullListDue({ company, ledger, kept: from, live: [], complete: true, now: NOW });
    const recent = (ledger, when) => fullListRecent({ service: {}, keptLists: { companies: { [company]: { closed: { at: when, complete: true, orders: [] } } } } }, company, { ledger });
    const now = Date.now;
    Date.now = () => NOW;
    try {
      assert.deepEqual([due(both, kept(at)), recent(both, at)], ['left', false], 'as PO Boost connects, and as a page opens');
      // Read again in full a minute later, the PO found or in no list: not asked for again, by the ledger's time alone too.
      for (const orders of [[po('90100', { source: 'received' })], []]) {
        const again = list(both, orders, at + 60e3, 'closed');
        assert.deepEqual([due(again, kept(at + 60e3)), due(again, null), recent(again, at + 60e3)], [null, null, true]);
      }
      // Nothing left: the time alone is not written again within 12 hours.
      const none = list(list(null, [po('90100')], at), [], at, 'closed');
      assert.equal(list(none, [], at + 60e3, 'closed').full[company], at);
      assert.equal(due(none, kept(at)), null);
    } finally { Date.now = now; }
  });

  it('a full list read again in part or in vain for a PO that left is not read again by itself for 10 minutes (1.100)', async () => {
    const company = '999001';
    const left = Date.now() - 60e3;
    for (const answer of [{ ok: false, complete: false }, { ok: true, complete: false }]) {
      let reads = 0;
      const service = { scope: company, state: { status: 'connected' }, closedOrders: { company, at: left, ok: true, complete: true, orders: [] },
        loadClosedOrders: async () => { reads += 1; service.closedOrders = { company, at: Date.now(), orders: [], ...answer }; } };
      const here = { service, leftAt: { [company]: left } };
      await readFullList(here);
      assert.equal(readFullList(here), null);
      assert.equal(reads, 1);
    }
  });

  it('shows what is kept until the lists are read live: all of it before connecting, the approved POs while their list is read (ui/last-lists.js)', () => {
    let keptLists = withLists(null, { origin: ORIGIN, company: '999001', orders: [po('90100'), po('90101', { source: 'reception' }), po('90102', { source: 'reception' })], complete: true, receptionOk: true, now: NOW });
    keptLists = withClosed(keptLists, { origin: ORIGIN, company: '999001', closed: { ok: true, at: NOW, orders: [po('95521', { source: 'received' })] }, now: NOW });
    const service = { company: '', state: { status: 'connecting' }, orders: [], receptionLoading: false, closedOrders: null };
    const ctx = { service, keptLists, settings: {} };
    let shown = shownLists(ctx);
    assert.deepEqual([shown.company, shown.orders.map((o) => o.number), shown.keptAt, shown.stale.size, shown.closed.kept], ['999001', ['90100', '90101', '90102'], NOW, 3, true]);
    // Connected, the approved POs on their way: the entry list read live, the approved POs as kept (one listed live already).
    Object.assign(service, { company: '999001', state: { status: 'connected' }, receptionLoading: true, orders: [po('90100'), po('90102', { source: 'reception' })] });
    shown = shownLists(ctx);
    assert.deepEqual([shown.orders.map((o) => o.number), shown.keptAt, [...shown.stale].map((o) => o.number)], [['90100', '90102', '90101'], NOW, ['90101']]);
    // Read live: nothing kept shown; the full list read in this page replaces the kept one.
    Object.assign(service, { receptionLoading: false, closedOrders: { company: '999001', at: NOW + 1, ok: true, orders: [] } });
    shown = shownLists(ctx);
    assert.deepEqual([shown.orders.length, shown.keptAt, shown.stale.size, shown.closed], [2, null, 0, { orders: [], at: NOW + 1, kept: false, ok: true }]);
  });

  it('counts a full list read in the last 6 hours as recent as a page opens: read here, kept, or the ledger\'s', () => {
    const now = Date.now();
    const service = { closedOrders: null };
    // Read in part (1.79): never counted as read, whatever its time.
    const partial = { service, keptLists: withClosed(null, { origin: ORIGIN, company: '999001', closed: { ok: true, complete: false, at: now - 60e3, orders: [] }, now }) };
    assert.deepEqual([fullListReadAt(partial, '999001'), fullListRecent(partial, '999001')], [null, false], 'kept, read in part a minute ago');
    service.closedOrders = { company: '999001', at: now - 60e3, ok: true, complete: false, orders: [] };
    assert.equal(fullListRecent({ service }, '999001'), false, 'read here in part');
    service.closedOrders = null;
    const ctx = { service, keptLists: withClosed(null, { origin: ORIGIN, company: '999001', closed: { ok: true, complete: true, at: now - 7 * HOUR, orders: [] }, now }) };
    assert.deepEqual([fullListReadAt(ctx, '999001'), fullListRecent(ctx, '999001')], [now - 7 * HOUR, false], 'kept, 7 hours old');
    assert.equal(fullListRecent(ctx, 'OTHER'), false, 'never read');
    service.closedOrders = { company: '999001', at: now - 60e3, ok: false, orders: [] };
    assert.equal(fullListRecent(ctx, '999001'), false, 'a read that failed does not count');
    service.closedOrders = { company: '999001', at: now - 60e3, ok: true, complete: true, orders: [] };
    assert.equal(fullListRecent(ctx, '999001'), true, 'read here a minute ago');
    service.closedOrders = null;
    const ledger = recordOrders(null, [po('95521', { source: 'received' })], { company: '999001', complete: true, lists: 'closed', now: now - 2 * HOUR });
    assert.deepEqual([fullListReadAt(ctx, '999001', { ledger }), fullListRecent(ctx, '999001', { ledger })], [now - 2 * HOUR, true], 'the ledger\'s');
    ctx.ledgerFullAt = { 999001: now - 5 * HOUR };
    assert.equal(fullListRecent(ctx, '999001'), true, 'as seen when PO Boost connected');
  });

  it('counts it as due everywhere once a PO left the usual lists since it was read (1.95)', async () => {
    const now = Date.now();
    const company = '999001';
    const recorded = (ledger, orders, at, lists) => recordOrders(ledger, orders, { company, complete: true, lists, now: at });
    const listed = recorded(null, [po('90100'), po('90101', { source: 'reception' })], now - 5 * HOUR);
    const gone = recorded(listed, [po('90100')], now - HOUR);
    const keptAt = (at) => ({ service: { closedOrders: null }, keptLists: withClosed(null, { origin: ORIGIN, company, closed: { ok: true, complete: true, at, orders: [] }, now }) });
    assert.equal(fullListRecent(keptAt(now - 2 * HOUR), company, { ledger: gone }), false, 'read before 90101 left');
    assert.equal(fullListRecent(keptAt(now - 60e3), company, { ledger: gone }), true, 'read since');
    assert.equal(fullListRecent(keptAt(now - 2 * HOUR), company, { ledger: listed }), true, 'none left');
    // Told by the lists read in this page, for a page without the ledger.
    const ctx = keptAt(now - 2 * HOUR);
    noteLeft(ctx, company, gone);
    assert.equal(fullListRecent(ctx, company), false);
    // The full list read in this page minutes ago does not hold it back either; one Talentia did not show still waits.
    let reads = 0;
    const service = { scope: company, state: { status: 'connected' }, closedOrders: { company, at: now - 2 * 60e3, ok: true, complete: true, orders: [] },
      loadClosedOrders: async () => { reads += 1; } };
    const here = { service, leftAt: { [company]: now - 60e3 } };
    await readFullList(here);
    assert.equal(reads, 1);
    service.closedOrders = { ...service.closedOrders, ok: false };
    assert.equal(readFullList(here), null, 'not again for 10 minutes after a failure');
    // Read since it left, held by it or not: no loop.
    service.closedOrders = { company, at: now, ok: true, complete: true, orders: [] };
    assert.equal(readFullList(here), null);
  });

  it('reads the full list again when an earlier version cut the ledger (1.92), however recent the lists kept', () => {
    const now = Date.now();
    const keptLists = withClosed(null, { origin: ORIGIN, company: '999001', closed: { ok: true, complete: true, at: now - 60e3, orders: [] }, now });
    const cut = { v: 1, pos: Object.fromEntries(Array.from({ length: 12000 }, (_, i) => [`999001|${i + 1}`, { number: String(i + 1), company: '999001', lastSeen: now }])), full: { 999001: now - 60e3 } };
    assert.equal(fullListDue({ company: '999001', kept: listsOf(keptLists, '999001', { origin: ORIGIN, now }), ledger: cut, now }), 'cut');
    const ctx = { service: { closedOrders: null }, keptLists };
    assert.deepEqual([fullListRecent(ctx, '999001', { ledger: cut }), fullListRecent({ ...ctx, ledgerCut: { 999001: true } }, '999001'), fullListRecent(ctx, '999001')], [false, false, true]);
    ctx.service.closedOrders = { company: '999001', at: now, ok: true, complete: true, orders: [] };
    assert.equal(fullListRecent(ctx, '999001', { ledger: cut }), true, 'read here: not again while the ledger keeps it');
  });
});

describe('the lists as last read, written in two keys (1.81)', () => {
  const both = () => {
    const kept = withLists(null, { origin: ORIGIN, company: '999001', orders: [po('90100')], complete: true, receptionOk: true, now: NOW });
    return withClosed(kept, { origin: ORIGIN, company: '999001', closed: { ok: true, at: NOW, orders: [po('95521', { source: 'received', date: '2020-01-02', raw: { numeroEngagement: '95521' } })], complete: true, via: 'all' }, now: NOW });
  };

  it('splits the usual lists from the full lists (packed), and joins them back for the same address only', () => {
    const { lists, full } = splitSnapshot(both());
    assert.equal('closed' in lists.companies['999001'], false, 'the usual lists without the full list');
    assert.deepEqual([full.origin, Array.isArray(full.companies['999001'].orders[0])], [ORIGIN, true], 'the full list packed, for its address');
    assert.equal(splitSnapshot(both(), { full: false }).full, undefined, 'not made when not asked');
    const back = listsOf(joinSnapshot(lists, full), '999001', { origin: ORIGIN, now: NOW });
    assert.deepEqual([back.orders.map((o) => o.number), back.closed.orders.map((o) => o.number), back.closed.orders[0].compact], [['90100'], ['95521'], true]);
    assert.equal(joinSnapshot(lists, { ...full, origin: 'https://other.example.test' }), lists, 'another address\'s full lists: not joined');
    const legacy = packSnapshot(both());
    assert.deepEqual(joinSnapshot(legacy, full), legacy, 'a snapshot of earlier versions: as it is');
    assert.deepEqual(splitSnapshot(null), { lists: null, full: null });
  });

  it('keeps what did not change the same object, so that nothing is unpacked, copied or written again', () => {
    const snap = snapshotOf(both(), { origin: ORIGIN, now: NOW });
    const again = snapshotOf(snap, { origin: ORIGIN, now: NOW + HOUR });
    assert.equal(again.companies['999001'], snap.companies['999001']);
    assert.equal(again.companies['999001'].closed, snap.companies['999001'].closed);
    const read = withLists(snap, { origin: ORIGIN, company: '999001', orders: [po('90101')], now: NOW + HOUR });
    assert.equal(read.companies['999001'].closed, snap.companies['999001'].closed, 'the usual lists read again: the full list untouched');
    assert.equal(snapshotOf(snap, { origin: ORIGIN, now: NOW + 8 * DAY }).companies['999001'], undefined, 'still forgotten once too old');
  });

  it('at start: leaves both keys as they are when nothing goes, moves a one-key snapshot to two, drops a full list left alone', () => {
    const { lists, full } = splitSnapshot(both());
    const same = compactSnapshots(lists, full, NOW + HOUR);
    assert.equal(same.lists, lists);
    assert.equal(same.full, full);
    const moved = compactSnapshots(packSnapshot(both()), undefined, NOW + HOUR);
    assert.equal('closed' in moved.lists.companies['999001'], false);
    assert.deepEqual(Object.keys(moved.full.companies), ['999001']);
    assert.deepEqual(compactSnapshots(null, full, NOW), { lists: null, full: null }, 'a full list without its usual lists: dropped');
    assert.deepEqual(compactSnapshots(lists, full, NOW + 8 * DAY), { lists: null, full: null }, 'all too old: none left');
  });
});

describe('keeping the lists as they are read', () => {
  const START = Date.now();
  // A storage area that records what is written, and the service a page reads Talentia with.
  const area = () => {
    const data = {};
    const writes = [];
    return {
      data,
      writes,
      async get(keys) { return Object.fromEntries([keys].flat().filter((k) => k in data).map((k) => [k, structuredClone(data[k])])); },
      async set(values) { for (const [k, v] of Object.entries(structuredClone(values))) { data[k] = v; writes.push(k); } },
      async remove(keys) { for (const k of [keys].flat()) delete data[k]; },
    };
  };
  const page = (company = '999001') => {
    const service = Object.assign(new EventTarget(), {
      state: { status: 'connected' }, scope: company, orders: [], ordersAt: 0, ordersComplete: true, receptionListOk: true, closedOrders: null,
    });
    return { service, ctx: { service } };
  };
  const tell = (service, type, detail) => service.dispatchEvent(new CustomEvent(type, { detail }));
  const settle = async (t) => {
    t.mock.timers.tick(1000);
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
  };

  it('writes a list once, with the time it was read, and nothing for an event that read nothing', async (t) => {
    const local = area();
    globalThis.chrome = { storage: { local } };
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { service, ctx } = page();
    await installLastLists(ctx, { origin: ORIGIN });
    Object.assign(service, { orders: [po('90100')], ordersAt: START - 5000 });
    tell(service, 'orders', service.orders);
    service.closedOrders = { ok: true, company: '999001', at: START - 13 * HOUR, orders: [po('95521', { source: 'received' })], complete: true };
    tell(service, 'closed', service.closedOrders);
    await settle(t);
    assert.equal(local.data.listSnapshot.companies['999001'].at, START - 5000, 'as read, not as written');
    assert.equal(local.data.listSnapshotFull.companies['999001'].at, START - 13 * HOUR);
    local.writes.length = 0;
    tell(service, 'orders', service.orders);
    tell(service, 'closed', service.closedOrders);
    await settle(t);
    assert.deepEqual(local.writes, [], 'an owner change: nothing written');
    // A row read alone (a receipt): written at once, the list still as old as when read.
    service.orders = [po('90100', { received: 5 })];
    tell(service, 'orders', service.orders);
    await settle(t);
    assert.deepEqual(local.writes, ['listSnapshot'], 'the full list not rewritten');
    assert.deepEqual([local.data.listSnapshot.companies['999001'].at, local.data.listSnapshot.companies['999001'].orders[0].received], [START - 5000, 5]);
    Object.assign(service, { orders: [po('90101')], ordersAt: START });
    tell(service, 'orders', service.orders);
    await settle(t);
    assert.equal(local.data.listSnapshot.companies['999001'].at, START, 'a real read renews the time');
    delete globalThis.chrome;
  });

  it('keeps another tab\'s company, and never puts an older read over a newer one', async (t) => {
    const local = area();
    globalThis.chrome = { storage: { local } };
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const [a, b, c] = [page('999001'), page('999002'), page('999001')];
    for (const { ctx } of [a, b, c]) await installLastLists(ctx, { origin: ORIGIN });
    const read = ({ service }, number, at, closedNumber) => {
      Object.assign(service, { orders: [po(number)], ordersAt: at });
      tell(service, 'orders', service.orders);
      if (!closedNumber) return;
      service.closedOrders = { ok: true, company: service.scope, at, orders: [po(closedNumber, { source: 'closed' })], complete: true };
      tell(service, 'closed', service.closedOrders);
    };
    read(a, '90100', START - 1000, '95521');
    await settle(t);
    read(b, '90200', START - 2000, '95600');
    await settle(t);
    // A tab whose read of the same company is older: its lists are not written over the newer ones.
    read(c, '90001', START - HOUR, '95001');
    await settle(t);
    const { listSnapshot: lists, listSnapshotFull: full } = local.data;
    assert.deepEqual(Object.keys(lists.companies).sort(), ['999001', '999002'], 'the other company kept');
    assert.deepEqual([lists.companies['999001'].orders[0].number, lists.companies['999002'].orders[0].number], ['90100', '90200']);
    assert.deepEqual(Object.values(full.companies).map((e) => snapshotOrder(e.orders[0])).sort(), ['95521', '95600']);
    delete globalThis.chrome;
  });

  it('records the time of a full list once, when it was read', () => {
    const list = [po('95521', { source: 'received' })];
    const ledger = recordOrders(null, list, { company: '999001', complete: true, lists: 'closed', now: NOW - 13 * HOUR, at: NOW - 13 * HOUR });
    const again = recordOrders(ledger, list, { company: '999001', complete: true, lists: 'closed', now: NOW - HOUR, at: NOW - 13 * HOUR }) || ledger;
    assert.equal(fullListDue({ company: '999001', ledger: again, now: NOW }), 'old', 'a row updated in it does not make it read again');
    // A PO seen by a later read is not gone for an older one.
    const newer = recordOrders(ledger, [...list, po('95522', { source: 'received' })], { company: '999001', complete: true, lists: 'closed', now: NOW });
    const older = recordOrders(newer, list, { company: '999001', complete: true, lists: 'closed', now: NOW + 1000, at: NOW - 13 * HOUR }) || newer;
    assert.equal(older.pos['999001|95522'].goneAt, null);
  });
});
