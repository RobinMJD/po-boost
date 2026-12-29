// Receiving everything left on a PO ("Réception totale") and a final receipt ("Réception avec blocage"), 1.77, against the
// local mock: read first, nothing sent unless Talentia's figures and form are the ones confirmed, the form posted once in
// Talentia's order, the PO then out of the receipts list and read back; a final receipt entered as a partial one, through
// its own menu entry.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { TalentiaService } from '../../../extension/lib/talentia/service.js';
import { todayIso } from '../../../extension/lib/format.js';
import { receiptPlan } from '../../../extension/lib/receipt-plan.js';
import { TOTAL_FIELDS } from '../../../extension/lib/total-receipt.js';

const approved = (fields) => ({ statusEngagement: '2', ...fields });
// 95 days at 850: 56.5 received, 38.5 left (made-up figures).
const ORDERS = [
  approved({ numeroEngagement: '97801', montantEngage: 80750, montantReception: 48025, montantFacture: 48025, dateReception: '2026-11-30', receptionBy: 'jdoe',
    lines: [{ quantite: 95, prixUnitaire: 850, montantHT: 80750, montantReceptionne: 48025, quantiteReceptionne: 56.5 }] }),
  approved({ numeroEngagement: '97802', montantEngage: 19440, montantReception: 0, lines: [{ quantite: 27, prixUnitaire: 720, montantHT: 19440 }] }),
];

async function connected(t, scenario = {}) {
  const mock = await startMockTalentia({ autoSignedIn: true, orders: ORDERS, ...scenario });
  t.after(() => mock.close());
  const service = new TalentiaService({ baseUrl: mock.url });
  assert.equal((await service.connect()).status, 'connected');
  await service.receptionLoad;
  await service.closedLoad;
  return { mock, service, order: (po) => service.orders.find((o) => o.number === po) };
}
const requests = (mock, fragment) => mock.state.requests.filter((r) => r.path.includes(fragment));
const raw = (mock, po) => mock.state.orders.find((o) => o.raw.numeroEngagement === po).raw;
const journal = () => {
  const entries = [];
  return { entries, start: (e) => entries.push(e), finish: (e) => entries.push(e) };
};
const expected = { ordered: 80750, received: 48025, left: 32725 };

describe('receiving everything left on a PO ("Réception totale", 1.77)', () => {
  it('reads first, then posts the form once, in Talentia\'s order; the PO leaves the receipts list, received in full', async (t) => {
    const { mock, service, order } = await connected(t);
    const po = order('97801');
    const lines = await service.orderLines(po);
    assert.deepEqual([lines.totalOffered, lines.finalOffered], [true, true], 'offered by Talentia\'s own menu, read with its lines');
    const check = await service.totalReceiptCheck(po);
    assert.deepEqual([check.offered, check.facts.left, check.facts.pct, check.facts.lastBy], [true, 32725, 41, 'jdoe']);
    assert.equal(requests(mock, 'enrdeReceptionTotale').length + requests(mock, 'FROM_MENU_RECEPTION_TOTALE').length, 0, 'nothing opened to check');
    const j = journal();
    const result = await service.receiveAll(po, { expected, date: todayIso(), note: 'BL-42', journal: j });
    assert.deepEqual([result.outcome, result.amount, result.before, result.after, result.receivedOn], ['received', 32725, 48025, 80750, todayIso()]);
    assert.equal(requests(mock, 'enrdeReceptionTotale').length, 1, 'one write');
    assert.deepEqual(mock.state.totalPosts, [TOTAL_FIELDS]);
    const sent = new URLSearchParams(requests(mock, 'enrdeReceptionTotale')[0].body);
    assert.deepEqual([sent.get('montantReceptionne'), sent.get('numeroEngagement'), sent.get('bonLivraison'), sent.get('fkCodeBlocage')], ['32\u00a0725,00', '97801', 'BL-42', '']);
    assert.deepEqual(j.entries.map((e) => [e.kind, e.outcome, e.amount]), [['total', 'sending', 32725], ['total', 'left', 32725]]);
    assert.deepEqual([raw(mock, '97801').montantReception, raw(mock, '97801').statusEngagement], [80750, '3']);
    await service.refreshOrders();
    assert.equal(order('97801'), undefined, 'out of the receipts list');
    assert.equal(requests(mock, 'receptionAnnulation').length, 0);
  });

  it('sends nothing when the PO changed, its date does not fit, Talentia no longer offers it, or its form says another amount', async (t) => {
    const { mock, service, order } = await connected(t);
    const po = order('97801');
    const fails = async (options, key) => assert.rejects(service.receiveAll(po, { expected, date: todayIso(), ...options }), (err) => err.i18n?.key === key);
    await fails({ expected: { ...expected, left: 32000 } }, 'err.totalChanged');
    await fails({ date: '2099-01-01' }, 'err.totalDate.future');
    await fails({ expected: null }, 'err.totalChanged');
    mock.setScenario({ totalHidden: true });
    assert.equal((await service.totalReceiptCheck(po)).offered, false);
    await fails({}, 'err.totalNotOffered');
    mock.setScenario({ totalHidden: false, totalReceipt: 'amount' });
    const changed = await service.receiveAll(po, { expected, date: todayIso() });
    assert.deepEqual([changed.outcome, changed.reason, changed.formLeft], ['changed', 'amount', 32825]);
    assert.equal(requests(mock, 'FROM_MENU_RECEPTION_TOTALE').length, 1, 'the form opened once');
    assert.equal(requests(mock, 'enrdeReceptionTotale').length, 0, 'never posted');
    assert.equal(raw(mock, '97801').montantReception, 48025);
  });

  it('says Talentia\'s refusal, and an answer that tells nothing; never sends it again', async (t) => {
    const { mock, service, order } = await connected(t, { totalReceipt: 'refused' });
    const refused = await service.receiveAll(order('97801'), { expected, date: todayIso() });
    assert.deepEqual([refused.outcome, refused.message], ['refused', 'Réception impossible.']);
    mock.setScenario({ totalReceipt: 'fail' });
    const j = journal();
    const failed = await service.receiveAll(order('97801'), { expected, date: todayIso(), journal: j });
    assert.equal(failed.outcome, 'unknown');
    assert.equal(j.entries.at(-1).outcome, 'unknown');
    mock.setScenario({ totalReceipt: 'lost' });
    assert.equal((await service.receiveAll(order('97801'), { expected, date: todayIso() })).outcome, 'received', 'booked, then an error page: the list says it');
    assert.equal(requests(mock, 'enrdeReceptionTotale').length, 3, 'one post each time');
  });
});

describe('a write whose record cannot be completed (1.98)', () => {
  it('still tells what Talentia did: received, then cancelled', async (t) => {
    const { service, order } = await connected(t);
    const failing = { start: async () => {}, finish: async () => { throw new Error('storage full'); } };
    assert.equal((await service.receiveAll(order('97801'), { expected, date: todayIso(), journal: failing })).outcome, 'received');
    const done = (await service.readModeList('received', '999001')).orders.find((o) => o.number === '97801');
    const shown = { day: done.raw.dateReception, by: done.raw.receptionBy, total: done.received };
    assert.equal((await service.cancelReceipt(done, { shown, target: { day: todayIso(), by: 'jdoe', amount: 32725 }, journal: failing })).outcome, 'cancelled');
  });
});

describe('cancelling after a total or a final receipt (1.77.1, observed 2026-12-15)', () => {
  const received = async (service, po) => (await service.readModeList('received', '999001')).orders.find((o) => o.number === po);
  const shownOf = (o) => ({ day: o.raw.dateReception, by: o.raw.receptionBy, total: o.received });
  it('a receipt of everything left is cancelled as any latest receipt (Réception Annulation, from the POs received), then received again', async (t) => {
    const { mock, service, order } = await connected(t);
    const first = await service.receiveAll(order('97801'), { expected, date: todayIso(), journal: journal() });
    assert.equal(first.outcome, 'received');
    let done = await received(service, '97801');
    assert.deepEqual([done.status, done.raw.isBloque, done.received], ['3', 'false', 80750]);
    assert.equal((await service.orderLines(done)).cancelOffered, true, 'offered by Talentia\'s menu');
    const j = journal();
    const cancelled = await service.cancelReceipt(done, { shown: shownOf(done), target: { day: todayIso(), by: 'jdoe', amount: 32725 }, journal: j });
    assert.deepEqual([cancelled.outcome, cancelled.amount, cancelled.after], ['cancelled', 32725, 48025]);
    assert.equal(requests(mock, 'receptionAnnulation').length, 1);
    assert.deepEqual([raw(mock, '97801').statusEngagement, raw(mock, '97801').montantReception], ['2', 48025], 'to receive again, its earlier receipt the latest');
    await service.refreshOrders();
    const again = order('97801');
    assert.deepEqual([again.received, again.raw.dateReception], [48025, '2026-11-30']);
    assert.equal((await service.receiveAll(again, { expected, date: todayIso(), journal: journal() })).outcome, 'received');
    assert.deepEqual([raw(mock, '97801').statusEngagement, raw(mock, '97801').montantReception], ['3', 80750]);
  });

  it('after a final receipt, Talentia offers no cancellation: receiving closed (isBloque), nothing sent', async (t) => {
    const { mock, service, order } = await connected(t);
    const po = order('97801');
    const { lines } = await service.orderLines(po, { receiptPage: true });
    const result = await service.receiveFinal(po, { plan: receiptPlan(po, lines), values: new Map([[0, 16]]), amount: 13600, date: todayIso(), journal: journal() });
    assert.equal(result.outcome, 'booked');
    const done = await received(service, '97801');
    assert.deepEqual([done.status, done.raw.isBloque], ['3', 'true']);
    const read = await service.orderLines(done);
    assert.deepEqual([read.cancelOffered, read.totalOffered, read.finalOffered], [false, false, false], 'no receipt nor cancellation in its menu');
    await assert.rejects(service.cancelReceipt(done, { shown: shownOf(done), target: { day: todayIso(), by: 'jdoe', amount: 13600 }, journal: journal() }),
      (err) => err.i18n?.key === 'err.cancelNotOffered');
    assert.equal(requests(mock, 'receptionAnnulation').length, 0);
  });
});

describe('a final receipt ("Réception avec blocage", 1.77)', () => {
  it('is entered as a partial receipt, field for field, through its own menu entry; the PO then leaves the receipts list', async (t) => {
    const { mock, service, order } = await connected(t);
    const po = order('97801');
    const { lines } = await service.orderLines(po, { receiptPage: true });
    const plan = receiptPlan(po, lines);
    const j = journal();
    const result = await service.receiveFinal(po, { plan, values: new Map([[0, 16]]), amount: 13600, date: todayIso(), journal: j });
    assert.deepEqual([result.outcome, result.amount, result.after, result.listed], ['booked', 13600, 61625, false]);
    assert.deepEqual([requests(mock, 'FROM_MENU_RECEPTION_BLOCAGE').length, requests(mock, 'FROM_MENU_RECEPTION_PARTIELLE').length], [1, 0]);
    // The captured sequence: the line's change, then the row and "Réceptionner", then tableENRDE.action.
    const updates = requests(mock, 'ligneEng/updates').map((r) => JSON.parse(r.body).operations.map((op) => op.type));
    assert.deepEqual(updates, [['change', 'update'], ['update', 'submit']]);
    assert.match(requests(mock, 'tableENRDE.action')[0].body, /receptEng=R%C3%A9ceptionner$/);
    assert.deepEqual(j.entries.map((e) => [e.kind, e.outcome]), [['final', 'sending'], ['final', 'booked']]);
    assert.equal(mock.state.locks.size, 0);
    await service.refreshOrders();
    assert.equal(order('97801'), undefined, 'out of the receipts list, 22.5 days never received');
    assert.equal(raw(mock, '97801').montantReception, 61625);
  });

  it('opens nothing Talentia does not offer, and enters nothing once the PO changed', async (t) => {
    const { mock, service, order } = await connected(t, { finalHidden: true });
    const po = order('97802');
    const { lines, finalOffered } = await service.orderLines(po, { receiptPage: true });
    assert.equal(finalOffered, false);
    const plan = receiptPlan(po, lines);
    await assert.rejects(service.receiveFinal(po, { plan, values: new Map([[0, 2]]), amount: 1440 }), (err) => err.i18n?.key === 'err.finalNotOffered');
    mock.setScenario({ finalHidden: false });
    raw(mock, '97802').montantEngage = 20160;
    const changed = await service.receiveFinal(po, { plan, values: new Map([[0, 2]]), amount: 1440 });
    assert.deepEqual([changed.outcome, changed.reason], ['changed', 'received']);
    assert.deepEqual([requests(mock, 'tableENRDE.action').length, mock.state.locks.size], [0, 0], 'nothing written, its page left');
  });
});

describe('a PO read again after a write from its page (1.77, rereadOrder)', () => {
  it('takes the row the write read back, else Talentia\'s lists; the lists held follow; null when Talentia cannot be read', async (t) => {
    const { mock, service, order } = await connected(t);
    const po = order('97801');
    let changes = 0;
    service.addEventListener('orders', () => { changes += 1; });
    // The write's own read: no request.
    const before = mock.state.requests.length;
    const row = { ...po, received: 49725 };
    const now = await service.rereadOrder(po, { row });
    assert.equal(now.received, 49725);
    assert.equal(mock.state.requests.length, before, 'nothing read');
    assert.equal(order('97801').received, 49725, 'the list held follows');
    assert.ok(changes >= 1);
    // Without it: Talentia's receipts list.
    raw(mock, '97801').montantReception = 50575;
    assert.equal((await service.rereadOrder(po)).received, 50575);
    assert.equal(order('97801').received, 50575);
    // Received in full meanwhile: out of the receipts list, found in Talentia's list of all POs.
    raw(mock, '97801').statusEngagement = '3';
    raw(mock, '97801').montantReception = 80750;
    const full = await service.rereadOrder(po);
    assert.equal(full.received, 80750);
    assert.notEqual(full.source, 'reception');
    // Neither list read: null, never the old figures.
    await mock.setScenario({ listFailures: { ENRDE: 50, ENGDE: 50 } });
    assert.equal(await service.rereadOrder(order('97802')), null);
  });

  it('keeps a PO still awaiting approval in the lists held', async (t) => {
    const waiting = approved({ numeroEngagement: '97803', statusEngagement: '8', montantEngage: 1200, montantReception: 0, lines: [{ quantite: 1, prixUnitaire: 1200, montantHT: 1200 }] });
    const { service, order } = await connected(t, { orders: [...ORDERS, waiting] });
    assert.equal(order('97803').source, 'entry');
    const now = await service.rereadOrder(order('97803'));
    assert.equal(now.source, 'entry');
    assert.equal(order('97803')?.status, '8', 'still listed');
  });
});
