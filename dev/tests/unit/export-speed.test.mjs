// The export for a companion, faster (1.82): its two kinds of Talentia steps kept apart, the reads kept for the next
// export, several POs read at once with reads retried, what it covers said, and its sync metadata.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createLane } from '../../../extension/lib/talentia/lane.js';
import { exportSig, exportCacheOf, reusableRead, withExportReads, compactExportCache, EXPORT_CACHE } from '../../../extension/lib/export-cache.js';
import {
  collectSnapshot, keptReadOf, exportBreakdown, exportCompaniesFrom, exportSummary, snapshotDocument, snapshotOfPo, snapshotProblems, scopedPick, READ_RETRY_MS, FRESH_DETAIL_MS,
} from '../../../extension/lib/companion-snapshot.js';
import { TalentiaError, ErrorKind } from '../../../extension/lib/talentia/http.js';
import { KEYS, compact } from '../../../extension/lib/store.js';

const DAY = 864e5;
const tick = () => new Promise((r) => setTimeout(r, 0));
const po = (number, extra = {}) => ({ company: 'ACME', number, id: `id-${number}`, supplierCode: 'SUP-TEST-1', source: 'reception', status: 'approved', amount: 1000, received: 0, invoiced: 0, raw: {}, ...extra });
const COMPANION = { scope: { companies: ['ACME'], suppliers: ['SUP-TEST-1'] }, features: {} };

// A Talentia service of its own: each PO's lines and history after `ms`; `fail(order, n)` says whether its n-th read fails.
function fakeService({ ms = 5, fail = () => false } = {}) {
  const calls = [];
  let reading = 0;
  const svc = {
    state: { status: 'connected', requester: 'tester' }, calls, most: 0,
    async orderLines(order) {
      const n = calls.filter((c) => c === order.number).length;
      calls.push(order.number);
      reading += 1;
      svc.most = Math.max(svc.most, reading);
      try {
        await new Promise((r) => setTimeout(r, ms));
        if (fail(order, n)) throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia answered an error');
        return { lines: [{ id: `l-${order.number}`, quantite: 1, prixUnitaire: 1000, fkUniteOeuvre: 'J' }] };
      } finally { reading -= 1; }
    },
    async orderHistory() { return []; },
    cachedDetailAt: () => null,
  };
  return svc;
}

describe('the export\'s Talentia steps kept apart (lane)', () => {
  it('runs steps of one kind together, never an opening during a list read, first come first served', async () => {
    const lane = createLane();
    const log = [];
    const step = (kind, name, gate) => lane[kind](async () => { log.push(`+${name}`); await gate; log.push(`-${name}`); });
    let openA; let openB; let listA;
    const a = step('open', 'oA', new Promise((r) => { openA = r; }));
    const b = step('open', 'oB', new Promise((r) => { openB = r; }));
    const c = step('list', 'lA', new Promise((r) => { listA = r; }));
    const d = step('open', 'oC', Promise.resolve());
    await tick();
    assert.deepEqual(log, ['+oA', '+oB'], 'both openings at once, the list waits');
    assert.deepEqual(lane.state, { active: 'open', running: 2, waiting: 2 });
    openA();
    await tick();
    assert.ok(!log.includes('+lA'), 'not while a window still opens');
    openB();
    await tick();
    await tick();
    assert.ok(log.includes('+lA') && !log.includes('+oC'), 'the list, then the later opening after it');
    listA();
    await Promise.all([a, b, c, d]);
    assert.deepEqual(log.slice(-2), ['+oC', '-oC']);
    assert.deepEqual(lane.state, { active: null, running: 0, waiting: 0 });
  });

  it('a step that fails frees the lane', async () => {
    const lane = createLane();
    await assert.rejects(lane.list(() => { throw new Error('boom'); }), /boom/);
    assert.equal(await lane.open(() => 'ok'), 'ok');
  });
});

describe('the reads kept for the next export (export cache)', () => {
  const now = Date.UTC(2026, 11, 20);
  it('takes a read again only for an approved PO its list says the same of, 7 days at most', () => {
    const order = po('999001');
    const cache = withExportReads(null, { 'ACME|999001': { sig: exportSig(order), at: now - DAY, lines: [{ id: 1 }], history: [] } }, { now });
    assert.deepEqual(reusableRead(cache, order, now).lines, [{ id: 1 }]);
    assert.equal(reusableRead(cache, { ...order, received: 1 }, now), null, 'received since');
    assert.equal(reusableRead(cache, { ...order, raw: { isSolde: 'true' } }, now), null, 'closed since');
    assert.equal(reusableRead(cache, { ...order, source: 'entry' }, now), null, 'being entered: always read');
    assert.equal(reusableRead(cache, order, now + (EXPORT_CACHE.reuseDays + 1) * DAY), null, 'too old');
    assert.equal(reusableRead(exportCacheOf({ v: 2, items: cache.items }), order, now), null, 'another version: nothing');
  });

  it('forgets what was neither read nor used for 60 days, keeps the last summary; compacted with the store', async () => {
    const cache = withExportReads(null, { 'ACME|1': { sig: 's', at: now - 61 * DAY }, 'ACME|2': { sig: 's', at: now } }, { now: now - 61 * DAY, last: { at: now, pos: 2 } });
    const out = compactExportCache(cache, now);
    assert.deepEqual(Object.keys(out.items), ['ACME|2']);
    assert.deepEqual(out.last, { at: now, pos: 2 });
    assert.equal(KEYS.exportCache, 'companionExportCache');
    const data = { [KEYS.exportCache]: cache };
    const area = { get: async (k) => Object.fromEntries([k].flat().filter((x) => x in data).map((x) => [x, data[x]])), set: async (v) => Object.assign(data, v) };
    globalThis.chrome = { storage: { local: area } };
    try {
      await compact(now);
      assert.deepEqual(Object.keys(data[KEYS.exportCache].items), ['ACME|2']);
    } finally {
      delete globalThis.chrome;
    }
  });

  it('a PO\'s page read in the last 10 minutes is taken as it is, else the export\'s kept read', () => {
    const order = po('999001');
    const at = now - 60e3;
    const service = { cachedDetailAt: (kind) => (kind === 'lines' ? { value: { lines: [{ id: 'page' }] }, at } : { value: [{ h: 1 }], at }) };
    assert.deepEqual(keptReadOf(order, { service, now }), { lines: [{ id: 'page' }], history: [{ h: 1 }], at, from: 'page' });
    assert.equal(keptReadOf(order, { service, now: at + FRESH_DETAIL_MS + 1 }), null);
    const previous = withExportReads(null, { 'ACME|999001': { sig: exportSig(order), at: now - DAY, lines: [{ id: 'export' }], history: [] } }, { now });
    assert.equal(keptReadOf(order, { service, previous, now: at + FRESH_DETAIL_MS + 1 }).from, 'export');
  });
});

describe('several POs read at once (collectSnapshot)', () => {
  const orders = Array.from({ length: 10 }, (_, i) => po(String(999001 + i)));
  it('reads 4 at a time, says how far it is with a time left, keeps every read', async () => {
    const service = fakeService();
    const progress = [];
    let reads = null;
    const doc = await collectSnapshot({ service, orders, companion: COMPANION, today: '2026-12-20', onProgress: (p) => progress.push(p), onReads: (r) => { reads = r; } });
    assert.equal(service.most, 4);
    assert.equal(doc.pos.length, 10);
    assert.deepEqual(doc.pos.map((p) => p.poNumber), orders.map((o) => o.number), 'in the lists\' order');
    assert.equal(Object.keys(reads).length, 10);
    assert.deepEqual(progress.at(-1), { done: 10, total: 10, read: 10, reused: 0, toRead: 10, order: null, etaMs: 0 });
    const mid = progress.find((p) => p.read === 5 && !p.order);
    assert.ok(mid.etaMs > 0, 'a time left from the pace measured');
  });

  it('a read Talentia answers with an error: waited, read again, then one at a time; never a sign-out', async () => {
    const slept = [];
    const service = fakeService({ fail: (o, n) => o.number === '999003' && n === 0 });
    const doc = await collectSnapshot({ service, orders, companion: COMPANION, today: '2026-12-20', sleep: async (ms) => { slept.push(ms); } });
    assert.equal(doc.pos.length, 10);
    assert.deepEqual(slept.filter((ms) => READ_RETRY_MS.includes(ms)), [READ_RETRY_MS[0]]);
    assert.equal(service.calls.filter((n) => n === '999003').length, 2);
    // Still failing: the export fails, saying which PO; what was read is kept.
    let kept = null;
    const bad = fakeService({ fail: (o) => o.number === '999002' });
    await assert.rejects(collectSnapshot({ service: bad, orders, companion: COMPANION, today: '2026-12-20', sleep: async () => {}, onReads: (r) => { kept = r; } }),
      (err) => err.order?.number === '999002');
    assert.equal(bad.calls.filter((n) => n === '999002').length, 1 + READ_RETRY_MS.length);
    assert.ok(kept && !kept['ACME|999002'] && Object.keys(kept).length >= 1);
    // Signed out: never read again.
    const out = fakeService();
    out.orderLines = async () => { throw new TalentiaError(ErrorKind.SIGNED_OUT, 'Signed out'); };
    let calls = 0;
    await assert.rejects(collectSnapshot({ service: out, orders: orders.slice(0, 1), companion: COMPANION, today: '2026-12-20', sleep: async () => { calls += 1; } }),
      (err) => err.kind === ErrorKind.SIGNED_OUT);
    assert.equal(calls, 0);
  });
});

describe('what an export covers, said before it reads', () => {
  it('by company: listed and in its scope; its POs by where Talentia lists them; the others left out', () => {
    const read = [po('1'), po('2', { source: 'closed' }), po('3', { supplierCode: 'SUP-TEST-2' }), po('4', { company: 'CC-TEST', source: 'entry' }), po('1')];
    const orders = [read[0], read[1], read[3]];
    const b = exportBreakdown({ read, orders, companies: ['ACME', 'CC-TEST', 'ZZ-TEST'] });
    assert.deepEqual(b.companies, [{ company: 'ACME', listed: 3, inScope: 2 }, { company: 'CC-TEST', listed: 1, inScope: 1 }, { company: 'ZZ-TEST', listed: 0, inScope: 0 }]);
    assert.deepEqual(b.sources, { entry: 1, reception: 1, received: 0, closed: 1 });
    assert.equal(b.outside, 1);
    assert.deepEqual(exportSummary({ orders, companies: ['ACME', 'CC-TEST'], at: 1 }), { at: 1, pos: 3, companies: ['ACME', 'CC-TEST'], byCompany: { ACME: 2, 'CC-TEST': 1 } });
  });

  it('where its companies come from: the scope, those Talentia offers, else only the lists\' (said)', () => {
    assert.equal(exportCompaniesFrom(COMPANION, { choices: [], listed: ['ACME'] }), 'scope');
    const all = { scope: { companies: [], suppliers: ['SUP-TEST-1'] } };
    assert.equal(exportCompaniesFrom(all, { choices: [{ code: 'ACME' }], listed: ['ACME'] }), 'offered');
    assert.equal(exportCompaniesFrom(all, { choices: [], listed: ['ACME'] }), 'listed');
  });
});

describe('sync metadata (1.82): generator, readAt, schema 1.4', () => {
  const order = po('999001');
  const at = Date.UTC(2026, 11, 20, 8, 30);
  it('generator first in every schema; readAt and scope.pos only in 1.4, readAt only when the PO was read', () => {
    for (const schema of ['1.2', '1.3']) {
      const doc = snapshotDocument({ parts: [snapshotOfPo({ order, today: '2026-12-20', schema, readAt: at })], scope: { companies: [], suppliers: [] }, schema, generator: { version: '1.2.3' } });
      assert.deepEqual([Object.keys(doc)[0], doc.generator, 'readAt' in doc.pos[0], snapshotProblems(doc)], ['generator', { name: 'PO Boost', version: '1.2.3' }, false, []]);
    }
    const doc = snapshotDocument({
      parts: [snapshotOfPo({ order, today: '2026-12-20', schema: '1.4', readAt: at }), snapshotOfPo({ order: po('999002'), today: '2026-12-20', schema: '1.4' })],
      scope: { companies: ['ACME'], suppliers: ['SUP-TEST-1'] }, schema: '1.4', generator: { version: '1.2.3' }, pos: [{ po: '999001', company: 'ACME' }],
    });
    assert.deepEqual([doc.exportSchema, doc.pos[0].readAt, 'readAt' in doc.pos[1], doc.scope.pos, snapshotProblems(doc)],
      ['1.4', '2026-12-20T08:30:00.000Z', false, [{ po: '999001', company: 'ACME' }], []]);
    assert.deepEqual(snapshotProblems({ ...doc, pos: [{ ...doc.pos[0], readAt: '2026-12-20' }] }), ['pos[0].readAt: not a UTC time']);
    assert.deepEqual(snapshotProblems({ ...doc, exportSchema: '1.3', pos: [] }), ['scope.pos: not allowed']);
    assert.deepEqual(snapshotProblems({ ...doc, generator: { name: 'Other', version: '1' } }), ['generator: not PO Boost\'s']);
  });
});

describe('a scoped snapshot\'s POs (1.82)', () => {
  const read = [po('97001'), po('97002', { supplierCode: 'SUP-OTHER' }), po('97003', { company: 'ACME-2' })];
  const orders = [read[0], read[2]];
  it('takes only the POs asked that are in its scope; the others said with why, never taken', () => {
    const got = scopedPick({
      asked: [{ po: '97001', company: 'ACME' }, { po: '97002', company: 'ACME' }, { po: '97009', company: 'ACME' }, { po: '97004', company: 'OUT-CO' }, { po: '97003' }, { po: '97001', company: 'ACME' }],
      companies: ['ACME', 'ACME-2'], read, orders,
    });
    assert.deepEqual(got.pos, [{ po: '97001', company: 'ACME' }, { po: '97003', company: 'ACME-2' }]);
    assert.deepEqual(got.outside.map((o) => [o.po, o.why]), [['97002', 'scope'], ['97009', 'notListed'], ['97004', 'company']]);
  });
  it('nothing asked, nothing taken: never the whole list instead', () => {
    assert.deepEqual(scopedPick({ asked: [], companies: ['ACME'], read, orders }).take, []);
    assert.deepEqual(scopedPick({ companies: ['ACME'], read, orders }).pos, []);
  });
});
