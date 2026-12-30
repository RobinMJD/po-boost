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
import { createReceiptLedger, LEDGER_KEY, PAGE_LOCK } from '../../../extension/lib/receipt-ledger.js';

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

describe('a closed tab\'s receipt page still open in Talentia (R24)', () => {
  const MARK = 'a'.repeat(32);
  // Ada's tab opened a receipt page and died; `tab(owner)`: another of her tabs, connected.
  // `opened(dead)`: what happens as Talentia answers with the receipt page, before any of the tab's code sees it.
  // `open`: how the tab opens it; `gone`: the tab is not waited for.
  async function left(t, { held = async () => [], die = () => {}, opened = null, scenario = {}, open = (tab, po) => tab.openReceipt(po), gone = false } = {}) {
    data = {};
    await store.adoptGeneration();
    const mock = await startMockTalentia({ autoSignedIn: true, orders: [ORDER], ...scenario });
    t.after(() => mock.close());
    const kept = new Map();
    const storage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
    const tab = async (owner, gate = requestGate()) => {
      const service = new TalentiaService({ baseUrl: mock.url, fetchImpl: gate.fetch });
      Object.assign(service, { sessionMark: async () => MARK, whileOurs: store.whileOurs });
      service.receiptLedger = createReceiptLedger({ storage, owner, held, data: store.adoptedGeneration });
      assert.equal((await service.connect()).status, 'connected');
      await service.receptionLoad;
      return service;
    };
    let dead = null;
    const gate = requestGate(async (url, init) => {
      const answer = await fetch(url, init);
      if (String(url).includes('FROM_MENU_RECEPTION_PARTIELLE')) await opened?.(dead);
      return answer;
    });
    dead = await tab('dead', gate);
    const opening = open(dead, dead.orders.find((o) => o.number === '90100')).catch(() => {});
    if (gone) while (!mock.state.locks.size) await new Promise((r) => setTimeout(r, 5));
    else await opening;
    assert.equal(mock.state.locks.size, 1);
    await die(dead, gate);
    const records = () => JSON.parse(storage.getItem(LEDGER_KEY) || '[]');
    return { mock, tab, dead, storage, records, count: () => records().length };
  }

  it('the data is locked while the open tabs, or the session, are looked up: nothing leaves, its record stays for the owner', async (t) => {
    let during = null;
    const w = await left(t, { held: async () => { if (during === 'tabs') data = { ...data, ...LOCK }; return []; } });
    const next = await w.tab('next');
    during = 'tabs';
    assert.deepEqual(await next.recoverReceipts(), { left: [], stuck: [] });
    assert.deepEqual([w.count(), w.mock.state.receiptAbandons ?? 0, w.mock.state.locks.size], [1, 0, 1]);
    // Another person signed in: another digest, which is no reason to forget the owner's record.
    during = null;
    data = {};
    next.sessionMark = async () => { data = { ...data, ...LOCK }; return 'b'.repeat(32); };
    assert.deepEqual(await next.recoverReceipts(), { left: [], stuck: [] });
    assert.equal(w.count(), 1);
    // The owner back, in the same session.
    data = {};
    const again = await w.tab('again');
    assert.deepEqual(await again.recoverReceipts(), { left: ['90100'], stuck: [] });
    assert.deepEqual([w.count(), w.mock.state.receiptAbandons, w.mock.state.locks.size], [0, 1, 0]);
  });

  // A tab that closes runs nothing more: what it was waiting for never comes.
  for (const [how, scenario, open] of [
    ['a receipt', {}, (tab, po) => tab.openReceipt(po)],
    ['its lines read there', {}, (tab, po) => tab.receiptPageLines(po)],
    ['whether it is locked', {}, (tab, po) => tab.checkReceiptLock(po)],
    ['another receipt form than the PO\'s, to be left at once', { receiptPage: 'otherWindow' }, (tab, po) => tab.openReceipt(po)],
  ]) {
    it(`its tab closes right after Talentia's answer, the data's lock held elsewhere: recorded already, left by the next page (R31: ${how})`, async (t) => {
      let release;
      let elsewhere;
      const w = await left(t, { scenario, open, gone: true, opened: async (dead) => {
        t.after(() => release());
        await new Promise((holding) => { elsewhere = store.alone(() => { holding(); return new Promise((r) => { release = r; }); }); });
        Object.assign(dead, { checkOwner: async () => true, sessionMark: () => new Promise(() => {}) });
      } });
      for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 5));
      assert.deepEqual([w.count(), w.mock.state.receiptAbandons ?? 0], [1, 0]);
      release();
      await elsewhere;
      assert.deepEqual(await (await w.tab('next')).recoverReceipts(), { left: ['90100'], stuck: [] });
      assert.deepEqual([w.count(), w.mock.state.locks.size], [0, 0]);
    });
  }

  it('the data is locked as Talentia answers: recorded, left by its owner\'s next page (R28)', async (t) => {
    const w = await left(t, { opened: () => { data = { ...data, ...LOCK }; } });
    assert.equal(w.count(), 1);
    data = {};
    assert.deepEqual(await (await w.tab('next')).recoverReceipts(), { left: ['90100'], stuck: [] });
    assert.equal(w.count(), 0);
  });

  it('the data is deleted as Talentia answers: nothing said nor left from the next person\'s page, which removes the record; the old page removes nothing of theirs (R28)', async (t) => {
    const w = await left(t, { held: async () => [{ name: `${PAGE_LOCK}ben` }], opened: () => { data = { dataGeneration: 'ben' }; } });
    createReceiptLedger({ storage: w.storage, owner: 'ben', data: () => 'ben' }).add({ sid: '9.1', po: '90200', company: '999001' });
    await w.dead.recoverReceipts();
    assert.deepEqual(w.records().filter((e) => e.owner === 'ben').length, 1);
    await store.adoptGeneration();
    assert.deepEqual(await (await w.tab('next')).recoverReceipts(), { left: [], stuck: [] });
    assert.deepEqual([w.records().map((e) => e.po), w.mock.state.receiptAbandons ?? 0], [['90200'], 0]);
  });

  it('a record of an earlier version, which does not say of which data: left as before', async (t) => {
    const w = await left(t);
    w.storage.setItem(LEDGER_KEY, JSON.stringify(w.records().map(({ data: _, ...e }) => e)));
    data = { dataGeneration: 'since' };
    await store.adoptGeneration();
    assert.deepEqual(await (await w.tab('next')).recoverReceipts(), { left: ['90100'], stuck: [] });
    assert.equal(w.count(), 0);
  });

  it('its tab closes on the way to the locked page: nothing leaves, its record stays for the owner', async (t) => {
    const w = await left(t, { die: (dead, gate) => { gate.shut(); return dead.releaseReceipts({ keepalive: true, shut: gate.isShut }); } });
    assert.deepEqual([w.count(), w.mock.state.receiptAbandons ?? 0], [1, 0]);
    assert.deepEqual(await (await w.tab('next')).recoverReceipts(), { left: ['90100'], stuck: [] });
  });

  it('two tabs at once: left once, said by one', async (t) => {
    const w = await left(t);
    const [b, c] = [await w.tab('b'), await w.tab('c')];
    const said = await Promise.all([b.recoverReceipts(), c.recoverReceipts()]);
    assert.deepEqual(said.map((s) => s.left.length + s.stuck.length).sort(), [0, 1]);
    assert.deepEqual([said.flatMap((s) => s.left), w.mock.state.receiptAbandons, w.count()], [['90100'], 1, 0]);
  });
});
