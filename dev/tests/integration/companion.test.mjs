// The companion's snapshot and receipt plan (1.69, lib/companion-snapshot.js, lib/companion-plan.js) against the local
// mock: each PO of the scope read one at a time through a PO page's reads (its view's lines, its "Révision"), nothing
// written; days from amounts, receipts split by line; a plan item refused once its line received something since.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { TalentiaService } from '../../../extension/lib/talentia/service.js';
import { collectSnapshot, snapshotProblems, exportOrders } from '../../../extension/lib/companion-snapshot.js';
import { withExportReads } from '../../../extension/lib/export-cache.js';
import { parsePlan, checkPlanItem } from '../../../extension/lib/companion-plan.js';
import { todayIso } from '../../../extension/lib/format.js';

const approved = (fields) => ({ statusEngagement: '2', fkFournisseur: 'SUP-TEST-1', ...fields });
const ORDERS = [
  // One day line: 20 days at 800, 5 received (Talentia's line says 9: received by amount).
  approved({
    numeroEngagement: '97001', montantEngage: 16000, montantReception: 4000, dateReception: '2026-11-30', receptionBy: 'jdoe',
    lines: [{ quantite: 20, prixUnitaire: 800, fkUniteOeuvre: 'J', montantReceptionne: 4000, quantiteReceptionne: 9 }],
    receipts: [{ amount: 2400, date: '2026-10-31', by: 'jdoe' }, { amount: 1600, date: '2026-11-30', by: 'jdoe' }],
    invoices: [{ number: 'INV-0001', date: '2026-11-05', amount: 2400, receipt: 1 }],
  }),
  // Two day lines at 700 and 1,000: 2 + 1 days, then 1 + 2 days (one split alone fits).
  approved({
    numeroEngagement: '97002', montantEngage: 17000, montantReception: 5100, dateReception: '2026-11-28', receptionBy: 'jdoe',
    lines: [{ quantite: 10, prixUnitaire: 700, fkUniteOeuvre: 'J', montantReceptionne: 2100, quantiteReceptionne: 3 },
      { quantite: 10, prixUnitaire: 1000, fkUniteOeuvre: 'J', montantReceptionne: 3000, quantiteReceptionne: 3 }],
    receipts: [{ amount: 2400, date: '2026-10-30' }, { amount: 2700, date: '2026-11-28' }],
  }),
  // Another supplier: outside the scope.
  approved({ numeroEngagement: '97003', fkFournisseur: 'SUP-TEST-2', montantEngage: 5000, lines: [{ quantite: 5, prixUnitaire: 1000 }] }),
];
const COMPANION = { name: 'Example tracker', scope: { companies: ['999001'], suppliers: ['SUP-TEST-1'] }, features: { fileExchange: true, invoicesInSnapshot: true } };

async function connected(t) {
  const mock = await startMockTalentia({ autoSignedIn: true, orders: ORDERS });
  t.after(() => mock.close());
  const service = new TalentiaService({ baseUrl: mock.url });
  assert.equal((await service.connect()).status, 'connected');
  await service.receptionLoad;
  await service.closedLoad;
  return { mock, service, orders: () => [...service.orders, ...(service.closedOrders?.orders || [])] };
}
const requests = (mock, fragment) => mock.state.requests.filter((r) => r.path.includes(fragment));

describe('companion: snapshot and receipt plan against the mock', () => {
  it('reads the scope\'s POs several at once (1.82), writes nothing, and makes a snapshot in days; again: only what changed is read', async (t) => {
    const { mock, service, orders } = await connected(t);
    const steps = [];
    let reading = 0;
    let most = 0;
    const lines = service.orderLines.bind(service);
    const history = service.orderHistory.bind(service);
    const track = (fn) => async (...args) => {
      reading += 1;
      most = Math.max(most, reading);
      try { return await fn(...args); } finally { reading -= 1; }
    };
    service.orderLines = track(lines);
    service.orderHistory = track(history);
    const before = mock.state.requests.length;
    let reads = null;
    const doc = await collectSnapshot({
      service, orders: orders(), companion: COMPANION, today: todayIso(), generator: { version: '9.9.9' }, onReads: (r) => { reads = r; },
      onProgress: (p) => steps.push([p.done, p.total, p.order?.number || null]),
    });
    assert.equal(most, 2, 'both POs read at once');
    assert.deepEqual([steps[0], steps.at(-1)], [[0, 2, null], [2, 2, null]]);
    assert.deepEqual(steps.filter((s) => s[2]).map((s) => s[2]).sort(), ['97001', '97002']);
    assert.deepEqual(doc.generator, { name: 'PO Boost', version: '9.9.9' });
    assert.equal(Object.keys(doc)[0], 'generator');
    assert.deepEqual(Object.keys(reads).sort(), ['999001|97001', '999001|97002']);
    assert.deepEqual(snapshotProblems(doc), []);
    assert.deepEqual(doc.pos.map((p) => [p.poNumber, p.dayBasis, p.daysOrdered, p.daysReceived]), [['97001', 'day', 20, 5], ['97002', 'day', 20, null]]);
    assert.deepEqual(doc.lines.map((l) => [l.poNumber, l.quantityReceived, l.receivedFromAmount]), [['97001', 9, 5], ['97002', 3, 3], ['97002', 3, 3]]);
    assert.deepEqual(doc.receipts.map((r) => [r.poNumber, r.receiptNo, r.days, r.daysStatus]),
      [['97001', '1', 3, 'ok'], ['97001', '2', 2, 'ok'], ['97002', '1', null, 'ambiguous_several_unit_prices'], ['97002', '2', null, 'ambiguous_several_unit_prices']]);
    assert.deepEqual(doc.receiptLines.map((r) => [r.poNumber, r.receiptNo, r.days, r.confidence]),
      [['97001', '1', 3, 'exact'], ['97001', '2', 2, 'exact'], ['97002', '1', 2, 'inferred'], ['97002', '1', 1, 'inferred'], ['97002', '2', 1, 'inferred'], ['97002', '2', 2, 'inferred']]);
    assert.deepEqual(doc.invoices.map((i) => [i.poNumber, i.invoiceNo, i.days]), [['97001', 'INV-0001', 3]]);
    assert.equal(JSON.stringify(doc).match(/16000|17000|montant|amount/), null);
    const sent = mock.state.requests.slice(before);
    assert.equal(sent.some((r) => /tableENRDE\.action|receptionAnnulation|FROM_MENU_RECEPTION/.test(r.path)), false, 'nothing written, no receipt page');
    assert.ok(requests(mock, 'revision.action').length >= 2);
  });

  it('one at a time when asked (1.82); a PO unchanged since the last export taken again, one changed read again', async (t) => {
    const { mock, service, orders } = await connected(t);
    let reading = 0;
    let most = 0;
    const lines = service.orderLines.bind(service);
    service.orderLines = async (...args) => {
      reading += 1;
      most = Math.max(most, reading);
      try { return await lines(...args); } finally { reading -= 1; }
    };
    let reads = null;
    const first = await collectSnapshot({ service, orders: orders(), companion: COMPANION, today: todayIso(), concurrency: 1, onReads: (r) => { reads = r; } });
    assert.equal(most, 1, 'one read at a time');
    const previous = withExportReads(null, reads);
    service.details.clear();
    const before = mock.state.requests.length;
    const progress = [];
    const again = await collectSnapshot({ service, orders: orders(), companion: COMPANION, today: todayIso(), previous, onProgress: (p) => progress.push(p) });
    assert.equal(mock.state.requests.length, before, 'nothing read in Talentia');
    assert.deepEqual([progress[0].toRead, progress[0].reused], [0, 2]);
    assert.deepEqual(again.lines, first.lines);
    assert.deepEqual(again.receipts, first.receipts);
    // One PO received since: its list says so, it is read again.
    const changed = orders().map((o) => (o.number === '97001' ? { ...o, received: (o.received || 0) + 1 } : o));
    const third = [];
    await collectSnapshot({ service, orders: changed, companion: COMPANION, today: todayIso(), previous, onProgress: (p) => third.push(p) });
    assert.deepEqual([third[0].toRead, third[0].reused], [1, 1]);
    assert.ok(mock.state.requests.length > before);
  });

  it('stops when asked, before the next PO, making nothing', async (t) => {
    const { service, orders } = await connected(t);
    const ctrl = new AbortController();
    await assert.rejects(collectSnapshot({
      service, orders: orders(), companion: COMPANION, today: todayIso(), signal: ctrl.signal,
      onProgress: (p) => { if (p.done === 1) ctrl.abort(); },
    }), (err) => err.name === 'AbortError');
  });

  it('refuses a plan item once its line received something since the plan was made (read again from Talentia)', async (t) => {
    const { mock, service } = await connected(t);
    const today = todayIso();
    const month = today.slice(0, 7);
    const lineId = mock.state.orders.find((o) => o.raw.numeroEngagement === '97001').lines[0].id;
    const { plan } = parsePlan({
      schema: 'companion.receipt-plan', version: 1, month, generatedAt: `${new Date(Date.now() - 30 * 60e3).toISOString().slice(0, 19)}Z`, closesOn: `${month}-${new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate()}`,
      items: [{ ref: 'rp_1', revision: 1, status: 'approved', company: '999001', poNumber: '97001', lineId, unit: 'day', quantity: 6, lineReceivedAtPlan: 5 }],
    }, { today });
    const order = service.orders.find((o) => o.number === '97001');
    const first = await service.orderLines(order);
    assert.deepEqual(checkPlanItem(plan.items[0], { plan, lines: first.lines, today }), { status: 'ready', index: 0, value: 6, byAmount: false });
    // A receipt typed by hand in Talentia meanwhile: one more day received.
    mock.state.orders.find((o) => o.raw.numeroEngagement === '97001').lines[0].montantReceptionne = 4800;
    const again = await service.orderLines(order);
    const check = checkPlanItem(plan.items[0], { plan, lines: again.lines, today });
    assert.deepEqual([check.status, check.reason, check.params], ['check_failed', 'stale', { now: 6, then: 5 }]);
  });

  it('an export\'s lists (1.76.2): every PO of the scope\'s companies, whoever raised it, received in full or closed too; the pages\' lists left as they are', async (t) => {
    const others = [
      approved({ numeroEngagement: '97010', fkDemandeur: 'someone', montantEngage: 3000, lines: [{ quantite: 3, prixUnitaire: 1000, fkUniteOeuvre: 'J' }] }),
      approved({ numeroEngagement: '97011', fkDemandeur: 'someone', statusEngagement: '3', montantEngage: 2000, montantReception: 2000, lines: [{ quantite: 2, prixUnitaire: 1000, fkUniteOeuvre: 'J', montantReceptionne: 2000 }] }),
      approved({ numeroEngagement: '97012', fkDemandeur: 'someone', isSolde: 'true', montantEngage: 2000, lines: [{ quantite: 2, prixUnitaire: 1000, fkUniteOeuvre: 'J' }] }),
    ];
    const mock = await startMockTalentia({ autoSignedIn: true, orders: [...ORDERS, ...others] });
    t.after(() => mock.close());
    const service = new TalentiaService({ baseUrl: mock.url });
    assert.equal((await service.connect()).status, 'connected');
    await service.receptionLoad;
    await service.closedLoad;
    // As when the full list was read recently: PO Boost holds only the usual lists.
    service.closedOrders = null;
    const held = service.orders;
    const got = await service.exportLists(['999001']);
    assert.deepEqual(got.failed, []);
    const pos = exportOrders({ read: got.orders, failed: got.failed, held, companion: COMPANION });
    assert.deepEqual(pos.map((o) => o.number).sort(), ['97001', '97002', '97010', '97011', '97012']);
    assert.deepEqual(pos.filter((o) => o.requester === 'someone').map((o) => [o.number, o.source]).sort(), [['97010', 'reception'], ['97011', 'received'], ['97012', 'closed']]);
    assert.equal(service.orders, held, 'the pages\' lists as they were');
    assert.equal(service.closedOrders, null);
    // A company whose lists cannot all be read: said, with what was read.
    mock.setScenario({ listFailures: { ENRDE: 20 } });
    const part = await service.exportLists(['999001']);
    assert.deepEqual(part.failed.map((f) => f.company), ['999001']);
    const kept = exportOrders({ read: part.orders, failed: part.failed, held, companion: COMPANION });
    assert.ok(['97001', '97002'].every((n) => kept.some((o) => o.number === n)), 'the POs PO Boost holds for it still go');
  });
});
