// Closing a PO ("Solder", 1.72, lib/talentia/service.js closeCheck / closeOrder, lib/close-po.js): read in the PO
// management list's "Tous" of the PO's company, offered only when Talentia's row menu offers it, refused by PO Boost while
// more is received than invoiced, one GET recorded before and after, never retried, checked by reading the list again.
// Against the local Talentia mock; made-up POs.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { TalentiaService } from '../../../extension/lib/talentia/service.js';

const approved = (fields) => ({ statusEngagement: '2', montantEngage: 10000, montantReception: 0, montantFacture: 0, ...fields });
const solderRequests = (mock) => mock.state.requests.filter((r) => r.path.includes('solder.action'));
const orderOf = (mock, n) => mock.state.orders.find((o) => o.raw.numeroEngagement === n);
function memoryJournal() {
  const entries = [];
  return { entries, start: async (e) => { entries.push({ ...e }); }, finish: async (e) => { entries.push({ ...e }); } };
}

async function connected(t, scenario) {
  const mock = await startMockTalentia({ autoSignedIn: true, ...scenario });
  t.after(() => mock.close());
  const service = new TalentiaService({ baseUrl: mock.url });
  assert.equal((await service.connect()).status, 'connected');
  await service.receptionLoad;
  await service.closedLoad;
  return { mock, service };
}
const listed = (service, n) => [...service.orders, ...(service.closedOrders?.orders || [])].find((o) => o.number === n);

describe('closing a PO (Solder, 1.72)', () => {
  it('checks it in the list of all POs: offered, its figures; blocked while more is received than invoiced, nothing sent', async (t) => {
    const { mock, service } = await connected(t, { orders: [
      approved({ numeroEngagement: '97601', statusEngagement: '3', montantEngage: 20000, montantReception: 18000, montantFacture: 16000, nombreFacture: '1' }),
      approved({ numeroEngagement: '97602', statusEngagement: '3', montantEngage: 20000, montantReception: 18000, montantFacture: 18000 }),
    ] });
    const blocked = await service.closeCheck(listed(service, '97601'));
    assert.equal(blocked.offered, true);
    assert.deepEqual([blocked.verdict.kind, blocked.verdict.notInvoiced, blocked.verdict.released], ['blocked', 2000, 2000]);
    assert.deepEqual([blocked.facts.ordered, blocked.facts.received, blocked.facts.invoiced], [20000, 18000, 16000]);
    await assert.rejects(service.closeOrder(listed(service, '97601'), { expected: blocked.facts }), (err) => err.code === 'notInvoiced');
    assert.equal(solderRequests(mock).length, 0, 'never sent');
    const ok = await service.closeCheck(listed(service, '97602'));
    assert.equal(ok.verdict.kind, 'ok');
    // ENGDE's "Tous", in the PO's company.
    assert.ok(mock.state.requests.some((r) => r.path.includes('criteresENGDE.action') && /method=allAction/.test(r.query || r.url || r.path)));
  });

  it('closes it with one GET, recorded before and after, then read again: closed, its day; the lists follow', async (t) => {
    const { mock, service } = await connected(t, { orders: [approved({ numeroEngagement: '97603', statusEngagement: '3', montantEngage: 20000, montantReception: 18000, montantFacture: 18000 })] });
    const order = listed(service, '97603');
    const check = await service.closeCheck(order);
    const journal = memoryJournal();
    const result = await service.closeOrder(order, { expected: check.facts, journal });
    assert.equal(result.outcome, 'closed');
    assert.match(result.closedOn, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(solderRequests(mock).length, 1);
    assert.equal(orderOf(mock, '97603').raw.isSolde, 'true');
    assert.deepEqual(journal.entries.map((e) => e.outcome), ['sending', 'closed']);
    await service.loadClosedOrders();
    assert.equal(service.closedOrders.orders.find((o) => o.number === '97603').source, 'closed');
  });

  it('says it closed even when its record cannot be completed (1.98)', async (t) => {
    const { mock, service } = await connected(t, { orders: [approved({ numeroEngagement: '97612', statusEngagement: '3', montantReception: 10000, montantFacture: 10000 })] });
    const order = listed(service, '97612');
    const check = await service.closeCheck(order);
    const result = await service.closeOrder(order, { expected: check.facts, journal: { start: async () => {}, finish: async () => { throw new Error('storage full'); } } });
    assert.equal(result.outcome, 'closed');
    assert.equal(solderRequests(mock).length, 1);
  });

  it('closes anyway what is received and not invoiced only for the amount the user confirmed (1.77), recorded so', async (t) => {
    const { mock, service } = await connected(t, { orders: [
      approved({ numeroEngagement: '97611', montantEngage: 42900, montantReception: 38500, montantFacture: 33000, nombreFacture: '2' }),
    ] });
    const order = listed(service, '97611');
    const check = await service.closeCheck(order);
    assert.deepEqual([check.offered, check.verdict.kind, check.verdict.notInvoiced], [true, 'blocked', 5500]);
    // Another amount than the one confirmed, or no figures confirmed: nothing sent.
    await assert.rejects(service.closeOrder(order, { expected: check.facts, force: { notInvoiced: 5000 } }), (err) => err.code === 'notInvoiced');
    await assert.rejects(service.closeOrder(order, { force: { notInvoiced: 5500 } }), (err) => err.code === 'notInvoiced');
    assert.equal(solderRequests(mock).length, 0);
    const journal = memoryJournal();
    const result = await service.closeOrder(order, { expected: check.facts, force: { notInvoiced: 5500 }, journal });
    assert.deepEqual([result.outcome, result.forced, result.notInvoiced], ['closed', true, 5500]);
    assert.equal(solderRequests(mock).length, 1, 'one GET');
    assert.deepEqual(journal.entries.map((e) => [e.outcome, e.forced, e.notInvoiced]), [['sending', true, 5500], ['closed', true, 5500]]);
  });

  it('changed since shown, or not offered by Talentia: nothing sent', async (t) => {
    const { mock, service } = await connected(t, { orders: [approved({ numeroEngagement: '97604', montantReception: 5000, montantFacture: 5000 })] });
    const order = listed(service, '97604');
    const check = await service.closeCheck(order);
    orderOf(mock, '97604').raw.montantReception = 6000;
    orderOf(mock, '97604').raw.montantFacture = 6000;
    await assert.rejects(service.closeOrder(order, { expected: check.facts }), (err) => err.code === 'changed');
    mock.setScenario({ solderHidden: true });
    assert.equal((await service.closeCheck(order)).offered, false);
    await assert.rejects(service.closeOrder(order, { expected: { ordered: 10000, received: 6000, invoiced: 6000 } }), (err) => err.code === 'notOffered');
    assert.equal(solderRequests(mock).length, 0);
  });

  it('no clean answer: never retried; read again to say closed or not known', async (t) => {
    const { mock, service } = await connected(t, { orders: [
      approved({ numeroEngagement: '97605' }), approved({ numeroEngagement: '97606' }), approved({ numeroEngagement: '97607' }),
    ] });
    // Closed, then HTTP 500: the list says it is.
    mock.setScenario({ solder: 'lost' });
    let check = await service.closeCheck(listed(service, '97605'));
    assert.equal(check.verdict.kind, 'unused');
    assert.equal((await service.closeOrder(listed(service, '97605'), { expected: check.facts })).outcome, 'closed');
    // HTTP 500 and nothing closed: not known (Talentia may still do it), one request only.
    mock.setScenario({ solder: 'fail' });
    check = await service.closeCheck(listed(service, '97606'));
    const before = solderRequests(mock).length;
    const journal = memoryJournal();
    const unknown = await service.closeOrder(listed(service, '97606'), { expected: check.facts, journal });
    assert.equal(unknown.outcome, 'unknown');
    assert.ok(unknown.failure);
    assert.equal(solderRequests(mock).length - before, 1, 'never retried');
    assert.deepEqual(journal.entries.map((e) => e.outcome), ['sending', 'unknown']);
    // Answered, nothing closed: said not closed.
    mock.setScenario({ solder: 'ignore' });
    check = await service.closeCheck(listed(service, '97607'));
    assert.equal((await service.closeOrder(listed(service, '97607'), { expected: check.facts })).outcome, 'notClosed');
  });

  it('a PO of another company listed is read in its own company\'s list', async (t) => {
    const { mock, service } = await connected(t, { companyChoices: ['999001', '999002'], orders: [approved({ numeroEngagement: '97608', fkSociete: '999002', montantReception: 100, montantFacture: 100 })] });
    const order = listed(service, '97608');
    const check = await service.closeCheck(order);
    assert.equal(check.offered, true);
    assert.equal((await service.closeOrder(order, { expected: check.facts })).outcome, 'closed');
    const posts = mock.state.requests.filter((r) => r.path.includes('criteresENGDE.action') && r.method === 'POST').map((r) => new URLSearchParams(r.body)).filter((f) => f.get('validate'));
    assert.ok(posts.some((f) => f.get('fkSociete1') === '999002' && !f.get('fkSociete2')), 'its company alone');
  });
});
