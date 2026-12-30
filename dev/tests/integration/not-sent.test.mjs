// A write refused before it leaves (1.100): the data was locked, or Talentia's session became another person's, while it
// was being prepared. The tab was not told of the lock yet (no `shut`). Nothing leaves, and it is recorded as not done,
// never as not known. Against the local mock, through the page's own gate (lib/data-owner.js requestGate).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { TalentiaService, submitPurchaseOrder, Phase } from '../../../extension/lib/talentia/service.js';
import { PATHS } from '../../../extension/lib/talentia/engde.js';
import { todayIso } from '../../../extension/lib/format.js';
import { receiptPlan } from '../../../extension/lib/receipt-plan.js';

let data = {};
globalThis.chrome = { storage: { local: {
  async get(keys) { return structuredClone(Object.fromEntries([keys].flat().filter((k) => k in data).map((k) => [k, data[k]]))); },
  async set(values) { data = { ...data, ...structuredClone(values) }; },
  async remove(keys) { for (const k of [keys].flat()) delete data[k]; },
} } };
const store = await import('../../../extension/lib/store.js');
const { requestGate } = await import('../../../extension/lib/data-owner.js');

const LOCK = { [store.KEYS.dataLock]: { generation: 'g1', locked: true, name: 'SAMPLE Ben', at: 1 } };
const LINES = [{ quantite: 27, prixUnitaire: 720, montantHT: 19440 }];
const ORDER = { numeroEngagement: '90100', statusEngagement: '2', montantEngage: 19440, montantReception: 0, montantFacture: 0, lines: LINES };
const RECEIVED = { ...ORDER, montantReception: 7200, dateReception: '2026-11-30', receptionBy: 'jdoe', lines: [{ ...LINES[0], montantReceptionne: 7200, quantiteReceptionne: 10 }] };

// `lockAt(path)`: the lock is saved as the request to `path` is about to leave.
async function connected(t, orders) {
  data = {};
  await store.adoptGeneration();
  const mock = await startMockTalentia({ autoSignedIn: true, orders });
  t.after(() => mock.close());
  const gate = requestGate();
  let at = null;
  const asked = [];
  const service = new TalentiaService({ baseUrl: mock.url, fetchImpl: (url, init) => {
    asked.push(String(url));
    if (at && String(url).includes(at)) data = { ...data, ...LOCK };
    return gate.fetch(url, init);
  } });
  assert.equal((await service.connect()).status, 'connected');
  await service.receptionLoad;
  await service.closedLoad;
  const records = [];
  return {
    mock, service, records, order: service.orders.find((o) => o.number === '90100'),
    lockAt: (path) => { at = path; },
    journal: { start: async (e) => { records.push(e.outcome); }, finish: async (e) => { records.push(e.outcome); } },
    asked: (path) => asked.filter((url) => url.includes(path)).length,
    got: (path) => mock.state.requests.filter((r) => r.path.includes(path)).length,
  };
}
const refused = (err) => err.notSent === true && err.outcome !== 'unknown' && err.i18n?.key === 'err.staleData';

describe('a write refused before it leaves: recorded as not done', () => {
  it('a receipt; Talentia\'s page is still to be left', async (t) => {
    const w = await connected(t, [ORDER]);
    const { lines } = await w.service.orderLines(w.order, { receiptPage: true });
    const plan = receiptPlan(w.order, lines);
    w.lockAt(PATHS.receiptTable);
    await assert.rejects(w.service.receive(w.order, { plan, values: new Map([[0, 5]]), amount: 3600, date: todayIso(), journal: w.journal }), refused);
    assert.deepEqual(w.records, ['sending', 'notBooked']);
    assert.equal(w.got(PATHS.receiptTable), 0);
    // Refused too: its record stays, for the owner's next session to leave it (recoverReceipts).
    assert.equal(w.asked(PATHS.receiptAbandon), 1);
  });

  it('everything left on a PO', async (t) => {
    const w = await connected(t, [RECEIVED]);
    w.lockAt(PATHS.totalReceipt);
    await assert.rejects(w.service.receiveAll(w.order, { expected: { ordered: 19440, received: 7200, left: 12240 }, date: todayIso(), journal: w.journal }), refused);
    assert.deepEqual([w.records, w.got(PATHS.totalReceipt)], [['sending', 'notBooked'], 0]);
  });

  it('the latest receipt canceled', async (t) => {
    const w = await connected(t, [RECEIVED]);
    w.lockAt('receptionAnnulation');
    const cancel = w.service.cancelReceipt(w.order, { shown: { day: '2026-11-30', by: 'jdoe', total: 7200 }, target: { day: '2026-11-30', by: 'jdoe', amount: 7200 }, journal: w.journal });
    await assert.rejects(cancel, refused);
    assert.deepEqual([w.records, w.got('receptionAnnulation')], [['sending', 'notCancelled'], 0]);
  });

  it('a PO closed', async (t) => {
    const w = await connected(t, [{ ...RECEIVED, montantFacture: 7200 }]);
    const { facts } = await w.service.closeCheck(w.order);
    w.lockAt(PATHS.solder);
    await assert.rejects(w.service.closeOrder(w.order, { expected: facts, journal: w.journal }), refused);
    assert.deepEqual([w.records, w.got(PATHS.solder)], [['sending', 'notClosed'], 0]);
  });

  it('a PO closed in a session that became another person\'s after its record was written', async (t) => {
    const w = await connected(t, [{ ...RECEIVED, montantFacture: 7200 }]);
    const { facts } = await w.service.closeCheck(w.order);
    let mark = 'session-1';
    w.service.sessionMark = async () => mark;
    w.service.checkOwner = async (who) => who.userId.toLowerCase() === 'jdoe';
    await w.service.refreshOrders();
    const { start } = w.journal;
    w.journal.start = async (e) => {
      await start(e);
      mark = 'session-2';
      w.mock.setScenario({ person: { id: 'BSAMPLE', name: 'SAMPLE Ben' } });
    };
    await assert.rejects(w.service.closeOrder(w.order, { expected: facts, journal: w.journal }), (err) => err.otherPerson === true && err.notSent === true);
    assert.deepEqual([w.records, w.got(PATHS.solder)], [['sending', 'notClosed'], 0]);
  });

  it('files: none sent, none left to check', async (t) => {
    const w = await connected(t, [{ ...ORDER, statusEngagement: '8' }]);
    const marks = [];
    const files = ['a', 'b'].map((n) => new File([n.repeat(900)], `${n}.pdf`, { type: 'application/pdf' }));
    w.lockAt(PATHS.attachmentUpload);
    const { results, stopped } = await w.service.addAttachments(w.order, files, { journal: { pending: async () => [], start: async () => { marks.push('start'); }, finish: async (rows) => { marks.push(...rows.map((r) => r.state)); } } });
    assert.deepEqual([results.map((r) => [r.state, r.sentAt]), marks], [[['skipped', null], ['skipped', null]], ['start', 'skipped', 'skipped']]);
    assert.ok(refused(stopped));
    assert.equal(w.got(PATHS.attachmentUpload), 0);
  });

  it('a shared note added, and one deleted', async (t) => {
    const w = await connected(t, [ORDER]);
    const { note } = await w.service.saveSharedNote(w.order, { title: 'Kept', text: 'One' });
    const sent = w.got(PATHS.textSave);
    w.lockAt(PATHS.textDelete);
    await assert.rejects(w.service.deleteSharedNote(w.order, note), refused);
    data = {};
    w.lockAt(PATHS.textSave);
    await assert.rejects(w.service.saveSharedNote(w.order, { title: 'New', text: 'Two' }), refused);
    assert.deepEqual([w.got(PATHS.textDelete), w.got(PATHS.textSave)], [0, sent]);
  });

  it('a new PO: nothing was created, the draft can be sent again', async (t) => {
    const w = await connected(t, [ORDER]);
    let record = {};
    w.lockAt(PATHS.createHeader);
    const draft = {
      id: 'd_test', company: '999001', supplier: { code: 'SUP-TEST-1', label: 'NORTHWIND IT' }, description: 'Office chairs', headerNote: '',
      department: { code: 'TEST-ENTITY', label: 'TEST ENTITY SERVICES' }, nature: { code: 'AUTRE', label: 'AUTRE' }, realizationDate: todayIso(),
      lines: [{ category: { code: 'HONORAIRE' }, subcategory: { code: 'HONO_IT' }, item: { code: 'TEST-CATEGORY' }, description: 'Chairs', quantity: 2, unit: { code: 'J' }, unitPrice: 720 }],
    };
    const phases = [];
    const journal = { update: async (patch) => { record = { ...record, ...patch }; phases.push(record.phase); } };
    await assert.rejects(submitPurchaseOrder({ service: w.service, draft, journal, onStep: () => {} }), refused);
    assert.ok(phases.includes(Phase.HEADER_SENDING));
    assert.deepEqual([record.phase, record.headerSentAt, record.reason, w.got(PATHS.createHeader)], [Phase.PREPARING, null, undefined, 0]);
  });
});
