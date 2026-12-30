// The ledger in buckets (1.66, lib/store.js): the whole value in and out as before, only the buckets a change touches
// written, an earlier version's single key moved without loss, changes told as the ledger's, retention through the same
// path. Against an in-memory chrome.storage.local that counts what each write holds.
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const writes = [];
const removals = [];
const listeners = new Set();
let failRemove = 0;
function memoryArea() {
  let data = {};
  const pick = (keys) => (keys == null ? Object.keys(data) : Array.isArray(keys) ? keys : [keys]).filter((k) => k in data);
  const tell = (changes) => { if (Object.keys(changes).length) for (const fn of listeners) fn(changes, 'local'); };
  return {
    async get(keys) { return Object.fromEntries(pick(keys).map((k) => [k, structuredClone(data[k])])); },
    async set(values) {
      writes.push({ keys: Object.keys(values), bytes: JSON.stringify(values).length });
      tell(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { oldValue: data[k], newValue: v }])));
      data = { ...data, ...structuredClone(values) };
    },
    async clear() { data = {}; },
    async remove(keys) {
      if (failRemove > 0) {
        failRemove -= 1;
        throw new Error('interrupted');
      }
      const gone = [keys].flat().filter((k) => k in data);
      removals.push(gone);
      tell(Object.fromEntries(gone.map((k) => [k, { oldValue: data[k] }])));
      for (const k of gone) delete data[k];
    },
  };
}
const area = memoryArea();
globalThis.chrome = { storage: { local: area, onChanged: { addListener: (fn) => listeners.add(fn), removeListener: (fn) => listeners.delete(fn) } } };
const store = await import('../../../extension/lib/store.js');
const { recordOrders, ledgerOf, LEDGER_RETENTION } = await import('../../../extension/lib/ledger.js');
const { buildBackup } = await import('../../../extension/lib/backup.js');

const { KEYS, LEDGER_META, LEDGER_BUCKETS, ledgerBucketKey, ledgerBucketOf, splitLedger, joinLedger } = store;
const DAY = 864e5;
const NOW = Date.parse('2026-11-27T12:00:00');
const po = (n, extra = {}) => ({
  number: String(n), company: '999001', description: `Made-up PO ${n} - consulting days`, date: '2026-06-15', supplierCode: 'SUP-TEST-1', supplierName: 'NORTHWIND IT',
  department: 'TEST-ENTITY', nature: 'AUTRE', requester: 'jdoe', createdBy: 'JDOE', mine: true, amount: 1000 + n, received: 0, invoiced: 0, status: '2',
  raw: { fkAxe0: 'CC-TEST', fkAxe1: 'PRJ-TEST', dateValidation: '2026-06-16', isSolde: 'false', isBloque: 'false', dateReception: '', receptionBy: '' }, ...extra,
});
const ledgerOfSize = (n, now = NOW) => recordOrders(null, Array.from({ length: n }, (_, i) => po(90000 + i)), { company: '999001', now });
const stored = async () => area.get(null);

beforeEach(async () => {
  await area.clear();
  writes.length = 0;
  removals.length = 0;
  failRemove = 0;
});

describe('the ledger in buckets', () => {
  it('splits a ledger by a stable hash of each PO\'s key, and joins it back whole', () => {
    assert.deepEqual(['999001|90000', '999001|90001', '200002|12345'].map(ledgerBucketOf), [42, 61, 2], 'the same in every version');
    const ledger = { ...ledgerOfSize(300), full: { 999001: NOW } };
    const { meta, buckets } = splitLedger(ledger);
    assert.deepEqual(Object.keys(meta), ['v', 'rule', 'read', 'full', 'buckets']);
    assert.ok(meta.buckets.length > LEDGER_BUCKETS / 2 && meta.buckets.length <= LEDGER_BUCKETS);
    assert.equal(Object.values(buckets).reduce((n, b) => n + Object.keys(b).length, 0), 300);
    const joined = joinLedger(meta, Object.fromEntries(Object.entries(buckets).map(([n, b]) => [ledgerBucketKey(n), b])));
    assert.deepEqual(joined, ledger);
    assert.deepEqual(Object.keys(joined), ['v', 'pos', 'rule', 'read', 'full']);
  });

  it('keeps the contract: the whole value out of get, update and getAll; nothing but buckets and meta stored', async () => {
    const value = await store.update(KEYS.ledger, (v) => recordOrders(v, [po(1), po(2)], { company: '999001', now: NOW }) || v, null);
    const keys = Object.keys(await stored());
    assert.ok(keys.includes(LEDGER_META) && !keys.includes(KEYS.ledger), keys.join());
    assert.ok(keys.every((k) => k === LEDGER_META || /^poLedger:\d+$/.test(k)));
    assert.deepEqual(await store.get(KEYS.ledger, null), value);
    assert.deepEqual((await store.getAll())[KEYS.ledger], value);
    assert.deepEqual(Object.keys(await store.getAll()), [KEYS.ledger], 'its buckets left out');
    // Returning the value as given writes nothing.
    writes.length = 0;
    const again = await store.update(KEYS.ledger, (v) => recordOrders(v, [po(1), po(2)], { company: '999001', now: NOW + 1000, at: NOW }) || v, null);
    assert.deepEqual([again, writes.length], [value, 0]);
    // Read again, unchanged (1.100): only when it was, in meta; not told as a change, so no page draws again.
    const told = [];
    const stop = store.onChange((changes) => told.push(changes));
    await store.update(KEYS.ledger, (v) => recordOrders(v, [po(1), po(2)], { company: '999001', now: NOW + 1000 }) || v, null);
    stop();
    assert.deepEqual(writes.map((w) => w.keys), [[LEDGER_META]]);
    assert.ok(told.length && told.every((c) => !c[KEYS.ledger]));
    // Nothing kept: the fallback.
    await store.forgetLedger();
    assert.deepEqual(Object.keys(await stored()), []);
    assert.equal(await store.get(KEYS.ledger, 'none'), 'none');
  });

  it('writes only the buckets a change touches, meta when it changed, in one call; a bucket emptied is removed', async () => {
    await store.set(KEYS.ledger, ledgerOfSize(5000));
    const total = writes[0].bytes;
    writes.length = 0;
    // One PO received: its bucket only, about 1/64 of the bytes.
    const update = (v) => recordOrders(v, [po(90123, { received: 400 }, { dateReception: '2026-11-20' })], { company: '999001', now: NOW + 1000, listedAt: () => 0 });
    await store.update(KEYS.ledger, update, null);
    assert.equal(writes.length, 1, 'one storage call');
    assert.deepEqual(writes[0].keys, [ledgerBucketKey(ledgerBucketOf('999001|90123'))]);
    assert.ok(writes[0].bytes < (total / LEDGER_BUCKETS) * 1.5, `${writes[0].bytes} bytes of ${total}`);
    assert.equal(ledgerOf(await store.get(KEYS.ledger, null))['999001|90123'].received, 400);
    // When Talentia's full list was last read: meta alone.
    writes.length = 0;
    await store.update(KEYS.ledger, (v) => ({ ...v, full: { 999001: NOW } }), null);
    assert.deepEqual(writes.map((w) => w.keys), [[LEDGER_META]]);
    // The POs of one bucket gone: that key removed, meta without it.
    const bucket = ledgerBucketOf('999001|90000');
    writes.length = 0;
    await store.update(KEYS.ledger, (v) => ({ ...v, pos: Object.fromEntries(Object.entries(v.pos).filter(([k]) => ledgerBucketOf(k) !== bucket)) }), null);
    assert.deepEqual(writes.map((w) => w.keys), [[LEDGER_META]]);
    assert.deepEqual(removals.at(-1), [ledgerBucketKey(bucket)]);
    assert.ok(!(await stored())[LEDGER_META].buckets.includes(bucket));
    assert.equal(Object.keys(ledgerOf(await store.get(KEYS.ledger, null))).length, 5000 - Object.keys(splitLedger(ledgerOfSize(5000)).buckets[bucket]).length);
  });

  it('moves an earlier version\'s single key at the first write: buckets and meta first, then that key; the value unchanged', async () => {
    const old = ledgerOfSize(200);
    await area.set({ [KEYS.ledger]: old });
    assert.deepEqual(await store.get(KEYS.ledger, null), old, 'read as it is until moved');
    writes.length = 0;
    await store.compact(NOW);
    const after = await stored();
    assert.equal(after[KEYS.ledger], undefined);
    assert.equal(after[LEDGER_META].moving, undefined);
    assert.deepEqual(await store.get(KEYS.ledger, null), old);
    const first = writes[0].keys.filter((k) => k.startsWith('poLedger'));
    assert.deepEqual([first.includes(LEDGER_META), first.length], [true, splitLedger(old).meta.buckets.length + 1], 'every bucket and meta in one call, with the other keys compacted');
  });

  it('loses nothing when a move is interrupted: reading prefers the buckets, the next write finishes it', async () => {
    const old = ledgerOfSize(200);
    await area.set({ [KEYS.ledger]: old });
    failRemove = 1;
    await assert.rejects(store.update(KEYS.ledger, (v) => v, null), /interrupted/);
    const half = await stored();
    assert.deepEqual([half[KEYS.ledger] !== undefined, half[LEDGER_META].moving], [true, true], 'the single key still there, meta marked');
    assert.deepEqual(await store.get(KEYS.ledger, null), old, 'read from the buckets');
    // The single key changed by nobody since: the next write finishes the move, keeping the buckets' value.
    const changed = await store.update(KEYS.ledger, (v) => recordOrders(v, [po(90001, { received: 50 }, { dateReception: '2026-11-21' })], { company: '999001', now: NOW + 1000 }) || v, null);
    const done = await stored();
    assert.deepEqual([done[KEYS.ledger], done[LEDGER_META].moving], [undefined, undefined]);
    assert.deepEqual(await store.get(KEYS.ledger, null), changed);
    assert.equal(ledgerOf(changed)['999001|90001'].received, 50);
  });

  it('tells a change of a bucket or meta as one of the ledger, for pages to read it again', async () => {
    const seen = [];
    const stop = store.onChange((changes) => seen.push(changes));
    await store.update(KEYS.ledger, (v) => recordOrders(v, [po(1)], { company: '999001', now: NOW }) || v, null);
    stop();
    assert.ok(seen.length && seen.every((c) => c[KEYS.ledger]), 'KEYS.ledger in each change');
    assert.deepEqual(store.withLedgerChange({ settings: {} }), { settings: {} }, 'others as they are');
  });

  it('applies the ledger\'s retention through the buckets, and removes those an interrupted write left', async () => {
    const recent = ledgerOfSize(20, NOW);
    const oldOnes = recordOrders(null, [po(1), po(2)], { company: '999002', now: NOW - (LEDGER_RETENTION.days + 5) * DAY });
    await store.set(KEYS.ledger, { ...recent, pos: { ...recent.pos, ...oldOnes.pos } });
    const meta = (await stored())[LEDGER_META];
    const unused = Array.from({ length: LEDGER_BUCKETS }, (_, n) => n).find((n) => !meta.buckets.includes(n));
    await area.set({ [ledgerBucketKey(unused)]: { 'x|1': { number: '1' } } });
    await store.compact(NOW);
    const pos = ledgerOf(await store.get(KEYS.ledger, null));
    assert.deepEqual([Object.keys(pos).length, pos['999002|1']], [20, undefined], 'forgotten 3 years after it was last listed');
    assert.equal((await stored())[ledgerBucketKey(unused)], undefined, 'a stray bucket removed');
  });

  it('keeps the attributes read at start: only old ones forgotten, nothing written when nothing changes', async () => {
    const read = (state, days, entries = []) => ({ state, entries, by: null, on: '', set: '', missing: [], readAt: NOW - days * DAY });
    const value = [{ key: 'team', kind: 'text', name: { en: 'Team' }, value: 'Blue' }];
    await store.set(KEYS.attributeCache, { '999001|1': read('ok', 1, value), '999001|2': read('none', 1), '999001|3': read('none', 3 * 365 + 10) });
    await store.compact(NOW);
    const kept = (await stored())[KEYS.attributeCache];
    assert.deepEqual(Object.keys(kept).sort(), ['999001|1', '999001|2']);
    writes.length = 0;
    await store.compact(NOW);
    assert.ok(writes.every((w) => !w.keys.includes(KEYS.attributeCache)), 'unchanged: not written');
    assert.deepEqual((await stored())[KEYS.attributeCache], kept);
    await area.remove(KEYS.attributeCache);
    await store.compact(NOW);
    assert.equal(KEYS.attributeCache in (await stored()), false, 'absent stays absent');
  });

  it('writes nothing at start when there is nothing to clean: keys never set stay absent, none told as changed', async () => {
    await store.set(KEYS.poNotes, { '999001|1': { text: 'Ask the owner', at: NOW } });
    const before = Object.keys(await stored()).sort();
    writes.length = 0;
    const seen = [];
    const stop = store.onChange((changes) => seen.push(...Object.keys(changes)));
    await store.compact(NOW);
    stop();
    assert.deepEqual([seen, writes, Object.keys(await stored()).sort()], [[], [], before]);
  });

  it('never goes into a backup; "Delete all data" and forgetLedger() remove every key', async () => {
    await store.set(KEYS.ledger, ledgerOfSize(30));
    await store.set(KEYS.settings, { lang: 'en' });
    const { file } = buildBackup(await store.getAll(), { now: NOW });
    assert.doesNotMatch(JSON.stringify(file), /9000\d|poLedger|NORTHWIND/);
    await store.forgetLedger();
    assert.deepEqual(Object.keys(await stored()), [KEYS.settings]);
    await store.set(KEYS.ledger, ledgerOfSize(30));
    await store.adoptGeneration();
    await store.resetAll();
    assert.deepEqual(Object.keys(await stored()), ['dataGeneration']);
  });
});
