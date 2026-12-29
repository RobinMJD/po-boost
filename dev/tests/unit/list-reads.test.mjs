// Talentia's lists read in full however large (1.79, lib/talentia/engde.js readListPages / listCompanies, lib/list-reads.js,
// lib/list-snapshot.js): pages until Talentia's total (no more 50 pages of 200, 10,000 rows, which cut a wide access's
// full list in silence), a larger page with a fallback, the full list one company at a time (one failing does not cut the
// others), a list read in part said (its reason, its counts) and never taken as read, and what is kept sized for tens of
// thousands of POs. Made-up rows.
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { EngdeSession, LIST_PAGE_SIZE, LIST_PAGE_FALLBACK, resetListPageSize } from '../../../extension/lib/talentia/engde.js';
import { TalentiaError, ErrorKind } from '../../../extension/lib/talentia/http.js';
import { partOf, readsOf, partialOf, diagnosticsText } from '../../../extension/lib/list-reads.js';
import { withClosed, snapshotOf, fullListDue, MAX_ORDERS, keptOrder, packSnapshot, packOrder, unpackOrder } from '../../../extension/lib/list-snapshot.js';

const FIELDS = ['id', 'numeroEngagement', 'fkSociete', 'statusEngagement', 'dateEngagement', 'libelle'];
const rowsOf = (company, n, from = 1) => Array.from({ length: n }, (_, i) => [String(from + i), String(from + i), company, '3', '2022-03-01', `PO ${from + i}`]);
// A Talentia answering list pages from `rows()` (the company chosen now), at most `cap` rows a page when given.
function fakeTalentia({ rows, cap = 0, fail = () => false }) {
  const asked = [];
  const http = {
    request: async (path, { json } = {}) => {
      const list = rows();
      if (fail()) return { status: 500, text: '<html>JBoss</html>', url: '' };
      const take = Number(json?.take) || 50;
      asked.push(take);
      const size = cap ? Math.min(cap, take) : take;
      const page = list.slice(Number(json?.skip) || 0, (Number(json?.skip) || 0) + size);
      return { status: 200, url: '', text: JSON.stringify({ total: list.length, additionalData: [], aggregates: {}, data: { fields: FIELDS, rows: page } }) };
    },
  };
  return { session: new EngdeSession({ http }, { sid: '3.1', csrf: 'x' }, 'ENRDE'), asked };
}

describe('a list read until Talentia\'s total (1.79)', () => {
  beforeEach(() => resetListPageSize());

  it('reads beyond 10,000 rows, LIST_PAGE_SIZE at a time', async () => {
    const all = rowsOf('999001', 25000);
    const { session, asked } = fakeTalentia({ rows: () => all });
    const got = await session.listAllOrders();
    assert.deepEqual([got.orders.length, got.total, got.complete, got.reason, got.pageSize], [25000, 25000, true, null, LIST_PAGE_SIZE]);
    assert.equal(asked.length, 25, '25 pages of 1,000');
    assert.equal(new Set(got.orders.map((o) => o.number)).size, 25000);
  });

  it('Talentia capping the page: read again from its start 200 at a time, and that size kept for the next reads', async () => {
    const all = rowsOf('999001', 1500);
    const { session, asked } = fakeTalentia({ rows: () => all, cap: 200 });
    const got = await session.listAllOrders();
    assert.deepEqual([got.orders.length, got.complete, got.pageSize], [1500, true, LIST_PAGE_FALLBACK]);
    assert.deepEqual(asked.slice(0, 2), [1000, 200], 'one page at 1,000, then from the start at 200');
    asked.length = 0;
    await session.listAllOrders();
    assert.ok(asked.every((n) => n === 200), 'the size learned');
    // Talentia sending everything at once, whatever was asked: taken.
    resetListPageSize();
    const { session: s2 } = fakeTalentia({ rows: () => all, cap: 5000 });
    assert.equal((await s2.listAllOrders({ pageSize: 10 })).orders.length, 1500);
  });

  it('at the safety cap: said read in part (cap), never taken for the whole list', async () => {
    const all = rowsOf('999001', 3000);
    const { session } = fakeTalentia({ rows: () => all });
    const got = await session.listAllOrders({ maxRows: 2500 });
    assert.deepEqual([got.orders.length, got.total, got.complete, got.reason], [2500, 3000, false, 'cap']);
    // A keep-alive reads one row only.
    assert.equal((await session.listAllOrders({ pageSize: 1, maxRows: 1, verify: false })).orders.length, 1);
  });

  it('the full list one company at a time, each until its total; one failing (tried twice) does not cut the others', async () => {
    const lists = { 999001: rowsOf('999001', 4000), 999002: rowsOf('999002', 12000, 10001), 999003: rowsOf('999003', 300, 30001) };
    let current = null;
    let broken = new Set();
    const { session } = fakeTalentia({ rows: () => lists[current] || [], fail: () => broken.has(current) });
    const chosen = [];
    session.selectCompany = async (batch) => { current = batch[0]; chosen.push(batch.join()); };
    let got = await session.listCompanies(['999001', '999002', '999003'], null, { perCompany: true });
    assert.deepEqual(chosen, ['999001', '999002', '999003'], 'one company per selection');
    assert.deepEqual([got.orders.length, got.complete], [16300, true]);
    assert.deepEqual(got.parts.map((p) => [p.companies.join(), p.total, p.read, p.complete]), [['999001', 4000, 4000, true], ['999002', 12000, 12000, true], ['999003', 300, 300, true]]);
    // The second company failing: tried once more, then said; the third still read.
    broken = new Set(['999002']);
    chosen.length = 0;
    got = await session.listCompanies(['999001', '999002', '999003'], null, { perCompany: true });
    assert.deepEqual(chosen, ['999001', '999002', '999002', '999003']);
    assert.deepEqual([got.orders.length, got.complete, got.failed], [4300, false, ['999002']]);
    assert.deepEqual(got.parts.map((p) => [p.companies.join(), p.complete, p.reason]), [['999001', true, null], ['999002', false, 'failed'], ['999003', true, null]]);
    // Every one failing: its error thrown. A sign-out always is.
    broken = new Set(['999001', '999002', '999003']);
    await assert.rejects(session.listCompanies(['999001', '999002', '999003'], null, { perCompany: true }));
    broken = new Set();
    session.selectCompany = async () => { throw new TalentiaError(ErrorKind.SIGNED_OUT, 'signed out'); };
    await assert.rejects(session.listCompanies(['999001'], null, { perCompany: true }), (err) => err.kind === ErrorKind.SIGNED_OUT);
  });
});

describe('a list read in part, said and never taken as read (1.79)', () => {
  it('its parts checked, its partial reads by list, and diagnostics of counts only', () => {
    assert.deepEqual(partOf({ list: 'all', companies: ['999003', '<b>'], total: 12000, read: 10000, complete: false, reason: 'cap', error: 'x' }),
      { list: 'all', companies: ['999003'], total: 12000, read: 10000, complete: false, reason: 'cap' });
    assert.equal(partOf({ list: 'other' }), null);
    assert.equal(partOf({ list: 'all', total: 5, read: 3, complete: true }).complete, false, 'fewer read than its total: never complete');
    const closed = { at: 1, parts: [{ list: 'all', companies: ['999001'], total: 900, read: 900, complete: true }, { list: 'all', companies: ['999003'], total: 12000, read: 10000, complete: false, reason: 'cap' }] };
    const listReads = { entry: { at: 2, company: 'x', parts: [{ list: 'entry', companies: ['999001', '999003'], total: 40, read: 40, complete: true }] } };
    const reads = readsOf({ listReads, closed });
    const partial = partialOf(reads);
    assert.deepEqual(partial.map((p) => [p.list, p.company, p.read, p.total, p.full]), [['all', '999003', 10000, 12000, true]]);
    const text = diagnosticsText({ version: '1.79.0', reads, kept: { 'full list POs': 10900 }, now: Date.UTC(2026, 11, 15, 20) });
    assert.match(text, /all · 999003 · Talentia total 12000 · read 10000 · PARTIAL \(cap\)/);
    assert.match(text, /entry · 999001\+999003 · Talentia total 40 · read 40 · complete/);
    // Kept, before connecting: as read then.
    assert.equal(partialOf(readsOf({ kept: { at: 3, diag: [], closed: { at: 4, diag: closed.parts } } })).length, 1);
  });

  it('what is kept: tens of thousands of POs, the older ones received in full or closed compact; read in part, read again', () => {
    const now = Date.UTC(2026, 11, 15);
    assert.ok(MAX_ORDERS >= 100000);
    const full = (i, date) => ({ id: String(i), number: String(i), company: '999003', date, status: '3', amount: 1000, received: 1000, raw: { id: String(i), numeroEngagement: String(i), statusEngagement: '3', isSolde: 'false', adresse1Tiers: '1 rue X', codeAdresse: '', lastModifiedBy: 'X' } });
    const orders = Array.from({ length: 60000 }, (_, i) => full(i + 1, i < 50000 ? '2023-06-01' : '2026-06-01'));
    const kept = withClosed(null, { origin: 'https://t', company: '999003', closed: { ok: true, complete: false, at: now, orders, parts: [{ list: 'all', companies: ['999003'], total: 61000, read: 60000, complete: false, reason: 'cap' }] }, now });
    const c = snapshotOf(kept, { origin: 'https://t', now }).companies['999003'].closed;
    assert.equal(c.orders.length, 60000, 'none dropped');
    assert.equal(c.orders.filter((o) => o.compact).length, 50000, 'the older ones compact');
    const old = c.orders[0];
    assert.deepEqual([old.raw.statusEngagement, old.raw.isSolde, 'adresse1Tiers' in old.raw, 'lastModifiedBy' in old.raw], ['3', 'false', false, false]);
    assert.ok(!c.orders[59999].compact && c.orders[59999].raw.adresse1Tiers, 'recent: whole');
    assert.equal(keptOrder(old, '2025-01-01'), old, 'once');
    assert.deepEqual(c.diag.map((p) => [p.read, p.total, p.reason]), [[60000, 61000, 'cap']]);
    // Written packed: the compact ones as arrays, read back the same.
    const packed = packSnapshot(kept);
    const back = snapshotOf(JSON.parse(JSON.stringify(packed)), { origin: 'https://t', now }).companies['999003'].closed.orders;
    assert.equal(back.length, 60000);
    assert.deepEqual([back[0].number, back[0].status, back[0].raw.statusEngagement, back[0].raw.isSolde, back[0].raw.numeroEngagement, back[0].compact], ['1', '3', '3', 'false', '1', true]);
    assert.deepEqual(unpackOrder(packOrder(old)), { ...old, level: '', hasAttachments: null, createdAt: '', createdBy: '', description: '', realizationDate: '', supplierCode: '', supplierName: '', department: '', nature: '', statusLabel: '', requester: '', invoiced: null, source: null, mine: null,
      raw: unpackOrder(packOrder(old)).raw });
    // Read in part: due again as PO Boost connects, whatever its time.
    assert.equal(fullListDue({ company: '999003', kept: snapshotOf(kept, { origin: 'https://t', now }).companies['999003'], now: now + 60e3 }), 'partial');
    const whole = withClosed(null, { origin: 'https://t', company: '999003', closed: { ok: true, complete: true, at: now, orders: orders.slice(0, 10) }, now });
    assert.equal(fullListDue({ company: '999003', kept: snapshotOf(whole, { origin: 'https://t', now }).companies['999003'], now: now + 60e3 }), null);
  });
});
