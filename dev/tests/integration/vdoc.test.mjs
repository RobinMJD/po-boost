// VdocService against the mock's VDoc (pages rendered from the synthetic templates): read-only; signed out, VDoc answers
// its sign-in page (HTTP 200).
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { createCookieFetch } from '../helpers/cookie-fetch.mjs';
import { VdocService, pruneKnown, sharedNumbers } from '../../../extension/lib/vdoc/service.js';
import { VDOC_STATES, MAIL_STEP, VDOC_USER, renderVdocList, renderVdocAnswer } from '../../mock-talentia/vdoc.mjs';
import { VDOC_INVOICES } from '../../../extension/lib/demo/vdoc.js';
import { createPayments } from '../../../extension/ui/payments.js';
import { setVdocSettings, vdocListPath, vdocListBlock, vdocTasksBlock } from '../../../extension/lib/vdoc/settings.js';
import { parseVdocOrderList } from '../../../extension/lib/vdoc/parse.js';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import * as store from '../../../extension/lib/store.js';
import { keepCopy, keptCopy } from '../../../extension/lib/session-copy.js';
import { startFresh } from '../../../extension/lib/start-fresh.js';

let mock;

function memoryKnown(initial = {}) {
  let data = { ...initial };
  return { get: async () => ({ ...data }), merge: async (updates, still = () => true) => { if (still()) data = pruneKnown({ ...data, ...updates }); }, peek: () => data };
}

// Whose data this PO Boost keeps: the mock's own user, in VDoc too.
const ME = { known: true, names: ['DOE John'], vdocName: '' };
const owner = () => ME;

function makeService(known = memoryKnown()) {
  return { known, vdoc: new VdocService({ baseUrl: mock.url, owner, fetchImpl: createCookieFetch().fetch, known }) };
}

const vdocRequests = (from = 0) => mock.state.requests.slice(from).filter((r) => r.path.startsWith('/vdoc/'));
const listReads = (from) => vdocRequests(from).filter((r) => r.path.includes('/index?block=OrdersList')).length;
const taskReads = (from) => vdocRequests(from).filter((r) => r.path.includes('/index?block=MyTasks')).length;
const docReads = (from) => vdocRequests(from).filter((r) => r.path.includes('/edit-document/')).length;
const sqlReads = (from) => vdocRequests(from).filter((r) => r.path.startsWith('/vdoc/navigation/sql')).length;
const find = (po) => mock.state.orders.find((o) => o.raw.numeroEngagement === po);

describe('VdocService', () => {
  before(async () => {
    mock = await startMockTalentia({ autoSignedIn: true });
    setVdocSettings(mockOrganization(mock.url).vdoc);
  });
  after(() => {
    setVdocSettings(null);
    return mock.close();
  });
  beforeEach(() => {
    mock.reset();
    mock.setScenario({ orders: [
      { numeroEngagement: '96001', statusEngagement: '8', montantEngage: 21850 },
      { numeroEngagement: '96004', statusEngagement: '8', montantEngage: 500 },
      { numeroEngagement: '96002', statusEngagement: '2' },
      { numeroEngagement: '96003', statusEngagement: '0' },
    ] });
  });

  it('reads who each PO waits for from the order list, of every group, with GETs and the group link only on VDoc', async () => {
    const { vdoc, known } = makeService();
    const st = await vdoc.refresh({ poNumbers: ['96001', '96004', '96002'] });
    assert.equal(st.status, 'ok');
    assert.equal(st.user, 'John DOE');
    assert.equal(st.partial, false, 'every group read (1.100)');
    assert.deepEqual(vdoc.approval('96001').waitingFor, ['Jane ROE']);
    assert.equal(vdoc.approval('96001').docId, find('96001').docId);
    assert.equal(vdoc.approval('96002').source, 'list', 'in a group VDoc did not show');
    assert.equal(vdoc.approval('96003'), null);
    assert.deepEqual(Object.keys(known.peek()).sort(), ['96001', '96002', '96004']);
    const reqs = vdocRequests();
    assert.ok(reqs.every((r) => (r.method === 'GET' && r.path.startsWith('/vdoc/easysite/workplace/applications/')) || (r.method === 'POST' && r.path === '/vdoc/navigation')), JSON.stringify(reqs.map((r) => r.path)));
    assert.equal(reqs.filter((r) => r.method === 'POST').length, 2, 'to all, and back');
    assert.equal(vdoc.isMe('DOE John'), true);
  });

  it('one PO number in two companies: each its own approval, and none when VDoc does not say whose it is (1.98)', async () => {
    mock.setScenario({ orders: [
      { numeroEngagement: '96001', fkSociete: '999001', statusEngagement: '8' }, { numeroEngagement: '96001', fkSociete: '999002', statusEngagement: '8' },
      { numeroEngagement: '96004', fkSociete: '999001', statusEngagement: '8' },
    ] });
    const [one, two] = ['999001', '999002'].map((c) => mock.state.orders.find((o) => o.raw.numeroEngagement === '96001' && o.raw.fkSociete === c));
    one.vdoc = { waitingFor: ['Jane ROE'] };
    two.vdoc = { waitingFor: ['Max POE'] };
    const { vdoc, known } = makeService();
    await vdoc.refresh({ poNumbers: ['96001', '96004'] });
    const seen = (v) => ['999001', '999002', '999003', ''].map((c) => v.approval('96001', c)?.waitingFor[0] ?? null);
    assert.deepEqual(seen(vdoc), ['Jane ROE', 'Max POE', null, null]);
    assert.notEqual(one.docId, two.docId);
    for (const [c, o] of [['999001', one], ['999002', two], ['999001', one]]) {
      const got = await vdoc.details('96001', { company: c });
      assert.deepEqual([got.found, got.docId], [true, o.docId], c);
      assert.deepEqual(seen(vdoc), ['Jane ROE', 'Max POE', null, null]);
    }
    assert.equal(vdoc.approval('96004', '999002'), null, 'another company\'s');
    // Remembered without its company, as before 1.98: shown unless the number is known in several companies.
    const old = memoryKnown({ 97001: { docId: '5', state: 'Mail Commande envoyé', at: Date.now() } });
    const before = makeService(old).vdoc;
    await before.refresh({ poNumbers: ['97001'] });
    assert.equal(before.approval('97001', '999001')?.state, 'Mail Commande envoyé');
    const shared = sharedNumbers([{ number: '97001', company: '999001' }, { number: '97001', company: '999002' }, { number: '5', company: '999001' }, { number: '5', company: '999001' }]);
    assert.deepEqual([...shared], ['97001']);
    before.isShared = (po) => shared.has(po);
    assert.equal(before.approval('97001', '999001'), null);
    assert.equal(known.peek()['96001'].company, '999001');
  });

  it('follows a PO VDoc no longer lists through its own page, and does not read a sent one again', async () => {
    mock.setScenario({ vdocSwitch: 'off' });
    const { vdoc } = makeService();
    await vdoc.refresh({ poNumbers: ['96001', '96004'] });
    // 96001 is sent to its supplier; 96004 waits for level 2: both leave the first category.
    find('96001').vdoc = { state: 'Mail Commande envoyé', step: 'Mail Commande envoyé', waitingFor: [] };
    find('96004').vdoc = { state: 'Validation Niveau 2 en attente', step: 'Validation Niveau 2', circuit: ['Jane ROE', 'Max POE'], waitingFor: ['Max POE'] };
    find('96002').vdoc = null;
    let from = mock.state.requests.length;
    await vdoc.refresh({ poNumbers: ['96001', '96004'], force: true });
    assert.equal(vdoc.state.status, 'ok');
    assert.equal(vdoc.approval('96001').state, 'Mail Commande envoyé');
    assert.equal(vdoc.approval('96001').source, 'list', 'now the first category');
    assert.deepEqual([vdoc.approval('96004').source, vdoc.approval('96004').waitingFor], ['document', ['Max POE']]);
    assert.equal(docReads(from), 1);
    // Another PO Boost that only remembers 96001 as sent: VDoc no longer lists it, and its page is not read again.
    mock.setScenario({ orders: [] });
    from = mock.state.requests.length;
    const fresh = makeService();
    await fresh.known.merge({ 96001: { docId: '99999', state: 'Mail Commande envoyé', at: Date.now() } });
    await fresh.vdoc.refresh({ poNumbers: ['96001'] });
    assert.equal(docReads(from), 0, 'a PO sent to its supplier is not read again');
    assert.deepEqual([fresh.vdoc.approval('96001').state, fresh.vdoc.approval('96001').source], ['Mail Commande envoyé', 'known']);
  });

  it('reads the unlisted POs in turn and keeps what it read before (1.93.1)', async () => {
    const pos = Array.from({ length: 15 }, (_, i) => String(95101 + i));
    // 95100 alone is in VDoc's first category, the one its list shows.
    mock.setScenario({ vdocSwitch: 'off', orders: ['95100', ...pos].map((po) => ({ numeroEngagement: po, statusEngagement: '8' })) });
    for (const po of pos) find(po).vdoc = { state: 'Validation Niveau 2 en attente', step: 'Validation Niveau 2', circuit: ['Jane ROE', 'Max POE'], waitingFor: ['Max POE'] };
    const { vdoc } = makeService(memoryKnown(Object.fromEntries(pos.map((po) => [po, { docId: find(po).docId, state: '', at: Date.now() }]))));
    const known = () => pos.filter((po) => vdoc.approval(po)).length;
    await vdoc.refresh({ poNumbers: pos });
    assert.equal(known(), 12);
    const from = mock.state.requests.length;
    await vdoc.refresh({ poNumbers: pos, force: true });
    assert.equal(docReads(from), 12);
    assert.equal(known(), 15);
  });

  it('reads again only for new POs, an old read or Refresh; concurrent asks share one read', async () => {
    const { vdoc } = makeService();
    let from = mock.state.requests.length;
    await Promise.all([vdoc.refresh({ poNumbers: ['96001'] }), vdoc.refresh({ poNumbers: ['96001'] })]);
    assert.equal(listReads(from), 1);
    await vdoc.refresh({ poNumbers: ['96001'] });
    assert.equal(listReads(from), 1, 'fresh');
    await vdoc.refresh({ poNumbers: ['96004'] });
    assert.equal(listReads(from), 2, 'a PO never asked');
    await vdoc.refresh({ poNumbers: ['96001'], maxAgeMs: 0 });
    assert.equal(listReads(from), 3, 'too old');
    await vdoc.refresh({ poNumbers: ['96001'], force: true });
    assert.equal(listReads(from), 4, 'Refresh');
    // A PO asked during a read is read right after it; one asked before the read started is part of it.
    from = mock.state.requests.length;
    const first = vdoc.refresh({ poNumbers: ['96001'], force: true });
    const joined = vdoc.refresh({ poNumbers: ['96003'] });
    await Promise.resolve();
    const second = vdoc.refresh({ poNumbers: ['96002'] });
    assert.ok(first === joined && first === second, 'one read in progress');
    await second;
    assert.equal(listReads(from), 2);
  });

  it('knows each waiting PO\'s approval circuit, reading its page once per change of its row', async () => {
    const { vdoc, known } = makeService();
    find('96001').vdoc = { circuit: ['Jane ROE', 'Max POE'] };
    let from = mock.state.requests.length;
    await vdoc.refresh({ poNumbers: ['96001', '96004'] });
    assert.equal(docReads(from), 2, 'both listed POs wait for approval: their pages give step and circuit');
    assert.deepEqual([vdoc.approval('96001').step, vdoc.approval('96001').approvers], ['Validation Niveau 1', [{ level: 1, name: 'Jane ROE' }, { level: 2, name: 'Max POE' }]]);
    assert.equal(known.peek()['96001'].rowKey, 'Attente Validation Direct Report|Jane ROE');
    from = mock.state.requests.length;
    await vdoc.refresh({ poNumbers: ['96001', '96004'], force: true });
    assert.equal(docReads(from), 0, 'same rows: nothing to read again');
    assert.equal(vdoc.approval('96001').step, 'Validation Niveau 1', 'remembered');
    // Level 1 approved: VDoc now waits for level 2 (same state name, another person).
    find('96001').vdoc = { circuit: ['Jane ROE', 'Max POE'], step: 'Validation Niveau 2', waitingFor: ['Max POE'] };
    from = mock.state.requests.length;
    await vdoc.refresh({ poNumbers: ['96001', '96004'], force: true });
    assert.equal(docReads(from), 1, 'only the PO whose row changed');
    assert.deepEqual([vdoc.approval('96001').step, vdoc.approval('96001').waitingFor], ['Validation Niveau 2', ['Max POE']]);
    // A fresh PO Boost (another tab) starts from what was remembered.
    const other = new VdocService({ baseUrl: mock.url, owner, fetchImpl: createCookieFetch().fetch, known });
    from = mock.state.requests.length;
    await other.refresh({ poNumbers: ['96001', '96004'] });
    assert.equal(docReads(from), 0);
    assert.equal(other.approval('96001').approvers.length, 2);
  });

  it('signed out of VDoc: its sign-in page (HTTP 200) is the answer; a read never starts a sign-in', async () => {
    const { vdoc } = makeService();
    await vdoc.refresh({ poNumbers: ['96001'] });
    mock.expire('vdoc');
    const from = mock.state.requests.length;
    const st = await vdoc.refresh({ poNumbers: ['96001'], force: true });
    assert.equal(st.status, 'signed_out');
    // The list alone: nothing after its answer (the tasks are asked after it, 1.99).
    assert.deepEqual(vdocRequests(from).map((r) => [r.status, r.path.split('?')[0]]), [[200, '/vdoc/easysite/workplace/applications/purchase-orders-1/index']]);
    assert.deepEqual([listReads(from), taskReads(from), docReads(from)], [1, 0, 0]);
    assert.deepEqual(vdoc.approval('96001').waitingFor, ['Jane ROE'], 'the last read stays until VDoc answers again');
    const details = await vdoc.details('96001');
    assert.deepEqual([details.status, details.found], ['signed_out', false]);
    assert.ok(!mock.state.requests.slice(from).some((r) => r.path.includes('openid-connect')), 'never VDoc\'s sign-in');
  });

  it('VDoc\'s own sign-in (Microsoft) ends on the order list, signed in', async () => {
    const { vdoc } = makeService();
    await vdoc.refresh({ poNumbers: ['96001'] });
    mock.expire('vdoc');
    assert.equal((await vdoc.refresh({ poNumbers: ['96001'], force: true })).status, 'signed_out');
    const url = vdoc.signInUrl();
    assert.equal(url, `${mock.url}/vdoc/navigation/openid-connect-auth?url=${encodeURIComponent(`${mock.url}/vdoc/easysite/workplace/applications/purchase-orders-1/index?block=OrdersList`)}`);
    const { fetch } = createCookieFetch();
    const res = await fetch(url);
    assert.equal(new URL(res.url).pathname, '/vdoc/easysite/workplace/applications/purchase-orders-1/index');
    assert.match(await res.text(), /Liste des Commandes où je suis intervenu/);
    assert.equal((await vdoc.refresh({ force: true })).status, 'ok');
  });

  it('a PO waiting for the user carries their task, opened directly; others not', async () => {
    const { vdoc } = makeService();
    await vdoc.refresh({ poNumbers: ['96001', '96004'] });
    // 96001 is approved: its e-mail is the creator's task (out of the group VDoc shows); 96004 gets a task for the user.
    find('96001').vdoc = { state: VDOC_STATES.mail, step: MAIL_STEP, waitingFor: ['John DOE'] };
    find('96004').vdoc = { task: { activityId: '812345' } };
    const from = mock.state.requests.length;
    await vdoc.refresh({ poNumbers: ['96001', '96004'], force: true });
    assert.equal(taskReads(from), 1, 'one GET of "Mes tâches à traiter" per read');
    const mine = vdoc.approval('96001');
    assert.equal(mine.task.activityId, String(700000 + Number(find('96001').docId)));
    assert.equal(vdoc.taskUrl(mine.task, mine.docId), `${mock.url}/vdoc/easysite/workplace/plugin:sys.process/edit-document/${find('96001').docId}?activity=${mine.task.activityId}`);
    // A task on a PO the list says waits for someone else: the user is waiting too.
    assert.deepEqual(vdoc.approval('96004').waitingFor, ['Jane ROE', 'John DOE']);
    const details = await vdoc.details('96004');
    assert.equal(details.taskUrl, `${mock.url}/vdoc/easysite/workplace/plugin:sys.process/edit-document/${find('96004').docId}?activity=812345`);
    assert.equal(vdoc.taskUrl({ activityId: '1 OR 1' }, '5'), null, 'only numbers make a link');
  });

  it('a new PO Boost finds an approved PO through its task when VDoc shows another group', async () => {
    // 96001 approved (its creator's e-mail task); VDoc's list shows the first group, where 96004 waits: not 96001.
    mock.setScenario({ vdocSwitch: 'off' });
    find('96001').vdoc = { state: VDOC_STATES.mail, step: MAIL_STEP, waitingFor: ['John DOE'] };
    const { vdoc } = makeService();
    const from = mock.state.requests.length;
    await vdoc.refresh({ poNumbers: ['96001'] });
    const a = vdoc.approval('96001');
    assert.deepEqual([a.source, a.state, a.step, a.waitingFor, a.task.activityId], ['document', 'Commande validée', 'Commande', ['John DOE'], String(700000 + Number(find('96001').docId))]);
    assert.equal(docReads(from), 1, 'its page, through the task\'s document');
  });

  it('VDoc down or showing another page: unavailable, never an empty list', async () => {
    const { vdoc } = makeService();
    mock.setScenario({ vdoc: 'down' });
    let st = await vdoc.refresh({ poNumbers: ['96001'] });
    assert.equal(st.status, 'unavailable');
    assert.match(st.message, /HTTP 503/);
    mock.setScenario({ vdoc: 'other_page' });
    st = await vdoc.refresh({ poNumbers: ['96001'], force: true });
    assert.equal(st.status, 'unavailable');
    assert.match(st.message, /Mes tâches à traiter/);
    assert.equal(vdoc.approval('96001'), null);
    const unreachable = new VdocService({ baseUrl: 'http://127.0.0.1:9', known: memoryKnown() });
    assert.equal((await unreachable.refresh({ poNumbers: ['96001'] })).status, 'error');
  });

  it('a Refresh asked while a read fails still reads after it (VDoc may just have signed in)', async () => {
    const { vdoc } = makeService();
    mock.expire('vdoc');
    mock.setScenario({ latencyMs: 150 });
    const first = vdoc.refresh({ poNumbers: ['96001'] });
    await new Promise((resolve) => setTimeout(resolve, 30));
    for (const s of mock.state.sessions.values()) s.vdoc = true;
    const st = await vdoc.refresh({ poNumbers: ['96001'], force: true });
    mock.setScenario({ latencyMs: 0 });
    await first;
    assert.equal(st.status, 'ok');
  });

  it('details: who it waits for comes from VDoc\'s list when the list shows the PO, else from the step', async () => {
    const { vdoc } = makeService();
    find('96001').vdoc = { state: VDOC_STATES.mail, step: MAIL_STEP, waitingFor: ['John DOE'] };
    await vdoc.refresh({ poNumbers: ['96001'] });
    let res = await vdoc.details('96001');
    assert.deepEqual(res.waitingFor, ['John DOE'], 'approved: the creator sends the e-mail');
    res = await vdoc.details('96001');
    assert.deepEqual(res.waitingFor, ['John DOE'], 'the same when the details are opened again');
    assert.equal(vdoc.isMe(res.waitingFor[0]), true);
    find('96001').vdoc = { state: 'Attente Validation N2', step: 'Validation Niveau 2', circuit: ['Jane ROE', 'Max POE'], waitingFor: ['Max POE'] };
    res = await vdoc.details('96001');
    assert.deepEqual(res.waitingFor, ['Max POE'], 'another state: the list said something else, the step says who');
  });

  it('details: a PO never asked is looked for by a read of its own, even right after another read (1.64.1)', async () => {
    // 96001 approved: VDoc's list shows another group; its page is found through the user's task.
    mock.setScenario({ vdocSwitch: 'off' });
    find('96001').vdoc = { state: VDOC_STATES.mail, step: MAIL_STEP, waitingFor: ['John DOE'] };
    const { vdoc } = makeService();
    await vdoc.refresh({ poNumbers: ['96004'] });
    const from = mock.state.requests.length;
    const res = await vdoc.details('96001');
    assert.deepEqual([res.status, res.found, res.doc?.poNumber], ['ok', true, '96001']);
    assert.equal(listReads(from), 1);
    // Asked now: no read of its own again.
    const again = mock.state.requests.length;
    assert.equal((await vdoc.details('96001')).found, true);
    assert.equal(listReads(again), 0);
  });

  it('remembers a listed PO\'s document when it changed, or once a day: not at every read (1.64.1)', async () => {
    const known = memoryKnown();
    const merged = [];
    const merge = known.merge;
    known.merge = async (updates) => { merged.push(Object.keys(updates).sort()); return merge(updates); };
    const { vdoc } = makeService(known);
    await vdoc.refresh({ poNumbers: ['96001', '96004'] });
    assert.ok(merged.length >= 1);
    merged.length = 0;
    await vdoc.refresh({ poNumbers: ['96001', '96004'], force: true });
    assert.deepEqual(merged, [], 'nothing changed');
    find('96004').vdoc = { state: 'Validation Niveau 2 en attente', step: 'Validation Niveau 2', circuit: ['Jane ROE', 'Max POE'], waitingFor: ['Max POE'] };
    const day = Date.now() - 25 * 3600 * 1000;
    await merge({ 96001: { ...known.peek()['96001'], at: day } });
    await vdoc.refresh({ poNumbers: ['96001', '96004'], force: true });
    assert.ok(merged.flat().includes('96001'), 'a day old');
    assert.ok(merged.flat().includes('96004'), 'its state changed');
    assert.ok(known.peek()['96001'].at > day);
  });

  it('details: the whole order page, with links on VDoc only; unknown POs are said so', async () => {
    const { vdoc } = makeService();
    find('96001').vdoc = { comments: { 1: 'Fine' } };
    const res = await vdoc.details('96001');
    assert.equal(res.found, true);
    assert.equal(res.doc.poNumber, '96001');
    assert.deepEqual(res.waitingFor, ['Jane ROE']);
    assert.deepEqual(res.doc.approverComments, [{ level: 1, text: 'Fine' }]);
    assert.equal(res.url, `${mock.url}/vdoc/easysite/workplace/applications/purchase-orders-1/PurchaseProcess/edit-document/${find('96001').docId}`);
    const pdf = await fetch(res.pdfUrl);
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    const none = await vdoc.details('96003');
    assert.deepEqual([none.status, none.found], ['ok', false]);
    assert.equal(vdoc.documentUrl('1/../2'), null);
    assert.equal(vdoc.fileUrl('a b'), null);
    assert.equal(vdoc.fileUrl('1:-x&Controller=Other'), null);
  });

  it('a PO\'s own PDF, shown in the tab: read on click, its number and company checked (1.95)', async () => {
    find('96001').raw.fkSociete = '999100';
    const known = memoryKnown({ 96001: { docId: find('96004').docId, at: Date.now() } });
    const { vdoc } = makeService(known);
    vdoc.enabled = false; // approvals turned off: the PDF is still read when asked
    assert.equal(vdoc.canRead, true);
    // The remembered page is another PO's: forgotten, and this one looked for again.
    const res = await vdoc.poPdf('96001', { company: '999100' });
    assert.deepEqual([res.status, res.name], ['ok', 'CDE_96001.pdf']);
    assert.match(res.url, /&inline=true$/);
    assert.equal((await fetch(res.url)).headers.get('content-type'), 'application/pdf');
    assert.equal(known.peek()['96001'].docId, find('96001').docId);
    // Remembered now: one page read.
    const from = mock.state.requests.length;
    assert.equal((await vdoc.poPdf('96001')).status, 'ok');
    assert.deepEqual([listReads(from), docReads(from)], [0, 1]);
    assert.equal((await vdoc.poPdf('96001', { company: '999200' })).status, 'unavailable', 'another company\'s page');
    assert.equal((await vdoc.poPdf('96003')).status, 'not_found');
    mock.expire('vdoc');
    assert.equal((await vdoc.poPdf('96001')).status, 'signed_out');
  });

  it('a PO the order list does not show is found through its invoice (1.95, optional settings)', async () => {
    // 96002 is sent: not in the state the list shows.
    mock.setScenario({ vdocSwitch: 'off' });
    find('96002').invoices = [{ number: 'INV-TEST-1', piece: '600001' }, { number: 'INV-TEST-2', piece: '600002' }];
    assert.equal((await makeService().vdoc.poPdf('96002')).status, 'not_found', 'without the settings');
    assert.equal((await makeService().vdoc.details('96002')).found, false, 'without the settings');
    const org = mockOrganization(mock.url, { invoices: true }).vdoc;
    try {
      setVdocSettings(org);
      const { vdoc, known } = makeService();
      let from = mock.state.requests.length;
      const details = await vdoc.details('96002');
      assert.deepEqual([details.found, details.docId], [true, find('96002').docId]);
      assert.match(details.pdfUrl, /&inline=true$/);
      assert.equal(sqlReads(from), 1);
      assert.equal(known.peek()['96002'].docId, find('96002').docId, 'remembered');
      from = mock.state.requests.length;
      const res = await vdoc.poPdf('96002');
      assert.deepEqual([res.status, res.name], ['ok', 'CDE_96002.pdf']);
      assert.deepEqual([listReads(from), sqlReads(from), docReads(from)], [0, 0, 1], 'remembered: one page');
      const none = await vdoc.poPdf('96003');
      assert.deepEqual([none.status, none.invoices], ['not_found', true]);
      assert.equal(sqlReads(from), 0, 'one read of the invoice table for every PO');
      const window = await vdoc.details('96003');
      assert.deepEqual([window.status, window.found, window.invoices], ['ok', false, true]);
      setVdocSettings({ ...org, invoices: { ...org.invoices, table: 'Unknown' } });
      const bad = await makeService().vdoc.poPdf('96002');
      assert.deepEqual([bad.status, bad.i18n?.key], ['unavailable', 'err.vdocInvoices'], 'an error answer is not "no invoice"');
    } finally {
      setVdocSettings(mockOrganization(mock.url).vdoc);
    }
  });

  it('keeps the invoice table for the browser session and shares one read of it (1.95)', async () => {
    find('96002').invoices = [{ number: 'INV-TEST-1', piece: '600001' }];
    let stored;
    const kept = { get: async () => structuredClone(stored), set: async (value) => { stored = structuredClone(value); } };
    const service = () => new VdocService({ baseUrl: mock.url, owner, fetchImpl: createCookieFetch().fetch, known: memoryKnown(), kept });
    try {
      setVdocSettings(mockOrganization(mock.url, { invoices: true }).vdoc);
      let from = mock.state.requests.length;
      const first = service();
      const both = await Promise.all([first.poPdf('96002'), first.poPdf('96003')]);
      assert.deepEqual(both.map((r) => r.status), ['ok', 'not_found']);
      assert.equal(sqlReads(from), 1);
      await until(() => stored); // once a page read after it named the owner
      // Another page of PO Boost, the same browser session.
      from = mock.state.requests.length;
      assert.equal((await service().poPdf('96002')).status, 'ok');
      assert.equal(sqlReads(from), 0);
      stored.at -= 31 * 60 * 1000;
      assert.equal((await service().poPdf('96002')).status, 'ok');
      assert.equal(sqlReads(from), 1, 'too old: read again');
    } finally {
      setVdocSettings(mockOrganization(mock.url).vdoc);
    }
  });

  it('reads the invoices with their payment from the same table, keeping them on this device (1.98)', async () => {
    find('96002').invoices = [{ number: 'INV-TEST-1', piece: '600001', amount: 100 }];
    let saved;
    const ledger = { get: async () => structuredClone(saved), update: async (change) => { saved = structuredClone(change(structuredClone(saved))); } };
    const service = () => new VdocService({ baseUrl: mock.url, owner, fetchImpl: createCookieFetch().fetch, known: memoryKnown(), ledger });
    try {
      assert.equal((await service().readPayments()).status, 'disabled', 'without the settings');
      assert.equal(await service().savedPayments(), null);
      const org = mockOrganization(mock.url, { invoices: true }).vdoc;
      setVdocSettings(org);
      const vdoc = service();
      const from = mock.state.requests.length;
      const [read, window] = await Promise.all([vdoc.readPayments(), vdoc.details('96002')]);
      assert.equal(window.found, true);
      assert.equal(sqlReads(from), 1, 'the PO window and the payments share one read');
      const mine = read.rows.find((r) => r.po === '96002');
      assert.deepEqual([read.status, mine.number, mine.amount, mine.stale], ['ok', 'INV-TEST-1', 100, false]);
      assert.equal(vdoc.invoiceUrl(mine.path), `${mock.url}${mine.path}`);
      assert.equal(vdoc.invoiceUrl('//evil.example.test/x'), null);
      const offline = service();
      const before = mock.state.requests.length;
      assert.equal((await offline.savedPayments()).rows.length, read.rows.length);
      assert.equal(mock.state.requests.length, before, 'kept rows: no request');
      // A new fiscal year: the table no longer lists this PO's invoices, but those read before still lead to its page.
      const inner = createCookieFetch().fetch;
      const emptied = new VdocService({ baseUrl: mock.url, owner, known: memoryKnown(), ledger, fetchImpl: async (url, init) => {
        const res = await inner(url, init);
        if (!String(url).includes('/vdoc/navigation/sql')) return res;
        return new Response(JSON.stringify({ ...await res.json(), rows: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      } });
      assert.equal((await emptied.details('96002')).found, true);
      setVdocSettings({ ...org, invoices: { ...org.invoices, table: 'Unknown' } });
      assert.equal((await service().readPayments()).status, 'unavailable');
      assert.equal(await service().savedPayments(), null, 'another table: its rows are not these');
    } finally {
      setVdocSettings(mockOrganization(mock.url).vdoc);
    }
  });

  // VDoc's invoice table giving one row only, though it says it has two, for the first `short` answers.
  function shortTable(short) {
    const inner = createCookieFetch().fetch;
    const seen = { sql: 0 };
    const fetchImpl = async (url, init) => {
      const res = await inner(url, init);
      if (!String(url).includes('/vdoc/navigation/sql')) return res;
      seen.sql += 1;
      if (seen.sql > short) return res;
      const body = await res.json();
      return new Response(JSON.stringify({ ...body, numberOfRows: body.rows.length, rows: body.rows.slice(0, 1) }),
        { status: 200, headers: { 'content-type': 'application/json' } });
    };
    return { fetchImpl, seen };
  }

  it('reads a short invoice table once more, and keeps one still short a minute only (1.100)', async () => {
    find('96002').invoices = [{ number: 'INV-TEST-1', piece: '600001', amount: 100 }, { number: 'INV-TEST-2', piece: '600002', amount: 20 }];
    const org = mockOrganization(mock.url, { invoices: true }).vdoc;
    let stored;
    const kept = { get: async () => structuredClone(stored), set: async (value) => { stored = structuredClone(value); } };
    const service = (fetchImpl) => {
      const vdoc = new VdocService({ baseUrl: mock.url, owner, fetchImpl, known: memoryKnown(), kept });
      vdoc.retryMs = 1;
      return vdoc;
    };
    try {
      setVdocSettings(org);
      const once = shortTable(1);
      const read = await service(once.fetchImpl).readPayments();
      assert.deepEqual([once.seen.sql, read.rows.filter((r) => r.po === '96002').length, read.partial], [2, 2, undefined]);
      stored = undefined;
      const always = shortTable(Infinity);
      const vdoc = service(always.fetchImpl);
      const [first, second] = await Promise.all([vdoc.readPayments(), vdoc.readPayments()]);
      assert.equal(always.seen.sql, 2, 'one more read, shared by the callers');
      assert.ok(first.partial && second.partial);
      await service(always.fetchImpl).readPayments();
      assert.equal(always.seen.sql, 2, 'kept for the moment');
      stored.at -= 2 * 60 * 1000;
      assert.ok((await service(always.fetchImpl).readPayments()).partial);
      assert.equal(always.seen.sql, 4, 'asked again after a minute');
      // Without the payment columns: the invoice pages only.
      setVdocSettings({ ...org, invoices: { ...org.invoices, payments: undefined } });
      stored = undefined;
      const links = shortTable(1);
      assert.equal((await service(links.fetchImpl).invoiceData()).pages.get('96002').length, 2);
      assert.equal(links.seen.sql, 2);
    } finally {
      setVdocSettings(mockOrganization(mock.url).vdoc);
    }
  });

  // A kept-rows store, as chrome.storage.local.
  function memoryLedger(start) {
    const kept = { saved: start };
    return { kept, get: async () => structuredClone(kept.saved), update: async (change) => { kept.saved = structuredClone(change(structuredClone(kept.saved))); } };
  }
  const amounts = (rows) => rows?.filter((r) => ['96002', '96001'].includes(r.po)).map((r) => r.amount).sort((a, b) => a - b) ?? null;
  const savedAmounts = (ledger) => amounts(Object.values(ledger.kept.saved?.years ?? {}).flatMap((y) => y.rows));
  const deferred = () => {
    let finish;
    const wait = new Promise((resolve) => { finish = resolve; });
    return { wait, finish };
  };
  const until = async (test) => {
    for (let i = 0; !test() && i < 500; i++) await new Promise((resolve) => { setTimeout(resolve, 2); });
    assert.ok(test(), String(test));
    // And whatever was still to come.
    await new Promise((resolve) => { setTimeout(resolve, 30); });
  };
  // Who VDoc is signed in as ('': its pages name nobody), with one invoice of `amount`.
  function vdocIs(vdocUser, amount) {
    find('96002').invoices = [{ number: 'INV-TEST-1', piece: '600001', amount }];
    mock.setScenario({ vdocUser });
    for (const session of mock.state.sessions.values()) session.vdoc = true;
  }
  const withInvoices = async (run) => {
    try {
      setVdocSettings(mockOrganization(mock.url, { invoices: true }).vdoc);
      await run();
    } finally {
      setVdocSettings(mockOrganization(mock.url).vdoc);
      mock.setScenario({ vdocUser: VDOC_USER });
    }
  };
  // VdocService as the app has it, over what this browser keeps: `person`, its owner as owner() gives it. `hold(url)`:
  // what an answer of VDoc waits for once it is read.
  function profile({ person = { known: true, names: ['EXAMPLE Ada'], vdocName: '' }, ledger = memoryLedger(), known = memoryKnown(), hold = async () => {}, ...more } = {}) {
    const inner = createCookieFetch().fetch;
    const live = { person: { ...person }, confirms: [] };
    const vdoc = new VdocService({
      baseUrl: mock.url, known, ledger, owner: () => live.person, ...more,
      confirm: async (name, { said = false } = {}) => {
        live.confirms.push(name);
        if (live.person.names.length && (said || !live.person.vdocName)) live.person = { ...live.person, vdocName: name };
      },
      fetchImpl: async (url, init) => {
        const res = await inner(url, init);
        const copy = new Response(await res.text(), { status: res.status, headers: res.headers });
        await hold(String(url));
        return copy;
      },
    });
    vdoc.retryMs = 1;
    return { vdoc, live, ledger, known };
  }
  // An older year's invoice of `user`, saved on this device; VDoc's table no longer gives it.
  const older = (user) => {
    const { scope, table } = mockOrganization(mock.url, { invoices: true }).vdoc.invoices;
    return {
      table: JSON.stringify([new URL(mock.url).origin, scope, table]), readAt: 1, ...(user ? { user } : {}),
      years: { 2001: { at: 1, rows: [{ po: '96001', number: 'OLD-TEST-1', amount: 5, currency: 'EUR', fy: '2001' }] } },
    };
  };

  it('gives and saves VDoc\'s invoices only as the owner\'s: who VDoc names, whose data is kept, what is saved (1.100)', () => withInvoices(async () => {
    const ada = { known: true, names: ['EXAMPLE Ada'], vdocName: '' };
    // VDoc's name, the owner, whom the saved invoices are of (undefined: none) → what is given, what is saved, the name confirmed.
    const mine = (saved, all) => ({ given: ['ok', undefined, all], saved: all, name: saved });
    const alone = (saved) => ({ given: ['ok', true, [100]], saved, name: '' });
    const theirs = (saved) => ({ given: ['other_user', undefined, null], saved, name: '' });
    for (const [user, person, saved, expected] of [
      ['Ada EXAMPLE', ada, undefined, mine('Ada EXAMPLE', [100])],
      ['Ada EXAMPLE', ada, 'Ada EXAMPLE', mine('Ada EXAMPLE', [5, 100])],
      ['Ada EXAMPLE', ada, '', mine('Ada EXAMPLE', [5, 100])],
      // Not as Talentia writes it: the invoices already saved carry it.
      ['Ada Maria SAMPLE', ada, 'Ada Maria SAMPLE', mine('Ada Maria SAMPLE', [5, 100])],
      ['Ada Maria SAMPLE', ada, undefined, theirs(null)],
      ['Bob SAMPLE', ada, 'Ada EXAMPLE', theirs([5])],
      ['Bob SAMPLE', ada, '', theirs([5])],
      ['Bob SAMPLE', { ...ada, vdocName: 'Ada EXAMPLE' }, undefined, { ...theirs(null), name: 'Ada EXAMPLE' }],
      // Another account with the name Talentia gives the owner, or that of the saved invoices: theirs is the confirmed one.
      ['Ada EXAMPLE', { ...ada, vdocName: 'Ada VDOC' }, undefined, { ...theirs(null), name: 'Ada VDOC' }],
      ['Ada EXAMPLE', { ...ada, vdocName: 'Ada VDOC' }, 'Ada EXAMPLE', { ...theirs([5]), name: 'Ada VDOC' }],
      ['Ada VDOC', { ...ada, vdocName: 'Ada VDOC' }, undefined, mine('Ada VDOC', [100])],
      ['', ada, 'Ada EXAMPLE', alone([5])],
      ['', ada, undefined, alone(null)],
      // Talentia has not answered yet, or the person has no access to POs: nobody to save them for.
      ['Bob SAMPLE', { ...ada, known: false }, 'Ada EXAMPLE', alone([5])],
      ['Bob SAMPLE', { known: false, names: [], vdocName: '' }, undefined, alone(null)],
      ['Bob SAMPLE', { known: false, names: [], vdocName: '' }, '', alone([5])],
    ]) {
      const why = JSON.stringify([user, person, saved]);
      vdocIs(user, 100);
      const { vdoc, live, ledger } = profile({ person, ledger: memoryLedger(saved === undefined ? undefined : older(saved)) });
      const read = await vdoc.readPayments();
      assert.deepEqual({ given: [read.status, read.unnamed, amounts(read.rows)], saved: ledger.kept.saved ? savedAmounts(ledger) : null, name: live.person.vdocName }, expected, why);
      if (expected.given[0] === 'other_user') assert.deepEqual(read.i18n, { key: 'vd.otherUser', params: { user } });
      assert.deepEqual(amounts((await vdoc.savedPayments())?.rows), expected.saved, `${why}: the owner's stay`);
      if (expected.given[1] || expected.given[0] === 'other_user') assert.equal(ledger.kept.saved?.user ?? null, saved === undefined ? null : saved || null, why);
    }
  }));

  // Kept as the app keeps them (lib/session-copy.js), against an in-memory browser storage.
  it('keeps the browser session\'s copy for its owner only: none once start fresh began, one of 1.98 not used (1.100)', () => withInvoices(async () => {
    const KEY = store.VDOC_INVOICES_KEPT;
    const holding = (start) => {
      let data = start;
      return {
        get: async (keys) => structuredClone(keys == null ? data : Object.fromEntries([keys].flat().filter((k) => k in data).map((k) => [k, data[k]]))),
        set: async (values) => { data = { ...data, ...structuredClone(values) }; },
        remove: async (keys) => { for (const k of [keys].flat()) delete data[k]; },
        clear: async () => { data = {}; },
        all: () => data,
      };
    };
    const kept = { get: (owner) => keptCopy(KEY, owner), set: (value, owner) => keepCopy(KEY, value, owner) };
    const ada = { known: true, id: 'ada', names: ['EXAMPLE Ada'], vdocName: '' };
    const open = async () => {
      const local = holding({ dataOwner: { origin: mock.url, userId: 'ada', name: 'EXAMPLE Ada' }, poNotes: { x: { text: 'x' } } });
      const session = holding({});
      globalThis.chrome = { storage: { local, session } };
      await store.adoptGeneration();
      return { local, session };
    };
    const LOCKED = { dataLock: { generation: 'g1', locked: true, name: 'SAMPLE Bob', at: 1 } };
    try {
      vdocIs('Ada EXAMPLE', 100);
      const { session } = await open();
      await profile({ person: ada, kept }).vdoc.readPayments();
      await until(() => session.all()[KEY]);
      const mine = structuredClone(session.all()[KEY]);
      assert.equal(mine.owner, 'ada');
      let from = mock.state.requests.length;
      assert.deepEqual(amounts((await profile({ person: ada, kept }).vdoc.readPayments()).rows), [100]);
      assert.equal(sqlReads(from), 0, 'the owner\'s own copy');
      // Somebody else's, or as 1.98 and 1.99 kept it, without a word of whose: not used, read again and replaced.
      for (const [why, copy] of Object.entries({ 'another person': { ...mine, owner: 'bob' }, 'before a reset': { ...mine, data: 'g0' }, 'before a lock': { ...mine, lock: 'g0' }, '1.98': mine.value })) {
        await session.set({ [KEY]: copy });
        from = mock.state.requests.length;
        assert.equal(await keptCopy(KEY, 'ada'), null, why);
        await profile({ person: ada, kept }).vdoc.readPayments();
        assert.equal(sqlReads(from), 1, why);
        await until(() => session.all()[KEY]?.owner === 'ada' && session.all()[KEY].lock === mine.lock && session.all()[KEY].data === mine.data);
      }
      // A valid copy written while one of no use is read: it stays.
      await session.set({ [KEY]: { ...mine, lock: 'g0' } });
      const get = session.get;
      session.get = async (keys) => {
        const read = await get(keys);
        await session.set({ [KEY]: mine });
        return read;
      };
      assert.equal(await keptCopy(KEY, 'ada'), null);
      session.get = get;
      assert.deepEqual(session.all()[KEY], mine);
      // This page still Ada's, the data Bob's since: his copy stays.
      const w = await open();
      const his = { owner: 'bob', data: 'g2', lock: null, value: { rows: [] } };
      await w.local.set({ dataGeneration: 'g2' });
      await w.session.set({ [KEY]: his });
      assert.equal(await keptCopy(KEY, 'ada'), null);
      assert.deepEqual(w.session.all()[KEY], his);
      // Read for Ada, ending while start fresh runs, then after it.
      for (const when of ['during', 'after']) {
        const w = await open();
        const table = deferred();
        const { vdoc } = profile({ person: ada, kept, hold: (url) => (url.includes('/vdoc/navigation/sql') ? table.wait : undefined) });
        const read = vdoc.readPayments().catch(() => null);
        await w.local.set(LOCKED);
        if (when === 'during') {
          const clear = w.session.clear;
          w.session.clear = async () => {
            table.finish();
            await new Promise((resolve) => { setTimeout(resolve, 50); });
            await clear();
          };
        }
        assert.equal(await startFresh((await store.readMark()).lock), 'done');
        table.finish();
        await read;
        await new Promise((resolve) => { setTimeout(resolve, 50); });
        assert.deepEqual(w.session.all(), {}, when);
      }
    } finally {
      delete globalThis.chrome;
    }
  }));

  it('asks VDoc for a name once per table when its last page did not give it, after the table (1.100)', () => withInvoices(async () => {
    vdocIs('', 100);
    const { vdoc } = profile();
    const from = mock.state.requests.length;
    await Promise.all([vdoc.readPayments(), vdoc.readPayments()]);
    await vdoc.readPayments();
    assert.deepEqual([sqlReads(from), listReads(from)], [1, 1]);
    assert.ok(vdocRequests(from)[0].path.startsWith('/vdoc/navigation/sql'), 'the table first');
  }));

  it('somebody else signing in to VDoc\'s own tab: their invoices are nobody\'s, the owner\'s come back with them (1.100)', () => withInvoices(async () => {
    vdocIs('Ada EXAMPLE', 100);
    const { vdoc, ledger, known } = profile({ kept: null });
    await vdoc.refresh({ poNumbers: ['96001'] });
    assert.deepEqual(amounts((await vdoc.readPayments()).rows), [100]);
    const before = structuredClone([ledger.kept.saved, known.peek()]);
    // No page said so before the table came.
    vdocIs('Bob SAMPLE', 999);
    find('96001').vdoc = { waitingFor: ['Max POE'] };
    const read = await vdoc.readPayments({ force: true });
    assert.deepEqual([read.status, read.rows], ['other_user', undefined]);
    assert.deepEqual([vdoc.state.status, vdoc.state.okAt], ['other_user', 0]);
    await vdoc.refresh({ poNumbers: ['96001'], force: true });
    assert.deepEqual([vdoc.state.status, vdoc.approval('96001').waitingFor], ['other_user', ['Jane ROE']]);
    for (const read of [await vdoc.details('96001'), await vdoc.poPdf('96001')]) assert.deepEqual([read.status, read.found], ['other_user', false]);
    assert.deepEqual([ledger.kept.saved, known.peek()], before);
    // Signed out: his name goes, and nothing of his came.
    mock.expire('vdoc');
    assert.equal((await vdoc.readPayments({ force: true })).status, 'signed_out');
    assert.deepEqual([vdoc.state.user, amounts((await vdoc.savedPayments()).rows), ledger.kept.saved], ['', [100], before[0]]);
    vdocIs('Ada EXAMPLE', 120);
    assert.deepEqual(amounts((await vdoc.readPayments({ force: true })).rows), [120]);
  }));

  it('"This is me" keeps the name VDoc gives, and reads VDoc again (1.100)', () => withInvoices(async () => {
    vdocIs('Ada Maria SAMPLE', 100);
    const { vdoc, live, ledger } = profile({ person: { known: true, names: ['EXAMPLE Ada'], vdocName: 'Ada EXAMPLE' } });
    await vdoc.refresh({ poNumbers: ['96001'] });
    assert.deepEqual([vdoc.state.status, vdoc.approval('96001')], ['other_user', null]);
    await vdoc.thatIsMe(shownBy(vdoc));
    assert.equal(live.person.vdocName, 'Ada Maria SAMPLE');
    await until(() => vdoc.state.status === 'ok');
    assert.ok(vdoc.approval('96001'));
    assert.deepEqual([(await vdoc.readPayments()).status, savedAmounts(ledger)], ['ok', [100]]);
  }));

  // What a "This is me" button drawn from VDoc's state confirms (ui/approval.js).
  const shownBy = (vdoc) => vdoc.state.otherUser;

  it('"This is me" keeps nothing once the name or VDoc\'s session changed under it (1.100.2)', () => withInvoices(async () => {
    vdocIs('Bob SAMPLE', 100);
    const { vdoc, live } = profile({ person: { known: true, names: ['EXAMPLE Ada'], vdocName: 'Ada EXAMPLE' } });
    await vdoc.refresh({ poNumbers: ['96001'] });
    const bob = shownBy(vdoc);
    let changes = 0;
    vdoc.addEventListener('change', () => { changes += 1; });
    // Somebody else by the time it is clicked.
    vdocIs('Cy SAMPLE', 100);
    await vdoc.answer(vdocListPath(), {}, 'VDoc user');
    changes = 0;
    assert.equal(await vdoc.thatIsMe(bob), false);
    assert.deepEqual([live.person.vdocName, vdoc.state.status, vdoc.state.i18n.params.user, changes], ['Ada EXAMPLE', 'other_user', 'Cy SAMPLE', 1]);
    assert.equal(await vdoc.thatIsMe(), false);
    // Signed out and in again under the same name: another session.
    const cy = shownBy(vdoc);
    mock.expire('vdoc');
    await assert.rejects(vdoc.answer(vdocListPath(), {}, 'VDoc user'));
    assert.equal(await vdoc.thatIsMe(cy), false);
    vdocIs('Cy SAMPLE', 100);
    await vdoc.refresh({ poNumbers: ['96001'], force: true });
    assert.deepEqual([await vdoc.thatIsMe(cy), live.person.vdocName], [false, 'Ada EXAMPLE']);
    // What is shown now.
    assert.equal(await vdoc.thatIsMe(shownBy(vdoc)), true);
    assert.equal(live.person.vdocName, 'Cy SAMPLE');
  }));

  it('an answer naming somebody else keeps the VDoc session it was read in, and stays confirmable while it is VDoc\'s (1.100.2)', () => withInvoices(async () => {
    vdocIs('Bob SAMPLE', 100);
    const { vdoc, live, ledger } = profile({ person: { known: true, names: ['EXAMPLE Ada'], vdocName: 'Ada EXAMPLE' }, ledger: memoryLedger(older('Ada EXAMPLE')) });
    const { page } = invoicesPage(vdoc);
    await page.load();
    const answers = async () => [await vdoc.details('96001'), await vdoc.readPayments(), page.state, vdoc.state].map((a) => a.otherUser);
    const before = { user: 'Bob SAMPLE', session: vdoc.session };
    const saved = await answers();
    assert.deepEqual(saved, Array(4).fill(before));
    // The page follows no more: its answer is the saved one. Another Bob signs in.
    page.stop();
    mock.expire('vdoc');
    await assert.rejects(vdoc.answer(vdocListPath(), {}, 'VDoc user'));
    vdocIs('Bob SAMPLE', 100);
    await vdoc.refresh({ poNumbers: ['96001'], force: true });
    assert.notEqual(vdoc.session, before.session);
    for (const old of [...saved.slice(0, 3), page.state.otherUser]) assert.equal(await vdoc.thatIsMe(old), false);
    assert.equal(live.person.vdocName, 'Ada EXAMPLE');
    assert.deepEqual([(await vdoc.details('96001')).otherUser, (await vdoc.readPayments()).otherUser], Array(2).fill({ user: 'Bob SAMPLE', session: vdoc.session }));
    // A failure told late says the older session again: refused once, then the state names this one.
    vdoc.changed({ status: 'other_user', otherUser: before });
    assert.equal(await vdoc.thatIsMe(vdoc.state.otherUser), false);
    assert.equal(await vdoc.thatIsMe(vdoc.state.otherUser), true);
    assert.equal(live.person.vdocName, 'Bob SAMPLE');
    assert.ok(!JSON.stringify(ledger.kept).includes('"session"'), 'no session number saved');
  }));

  it('invoices whose VDoc session ended before they were saved are saved for nobody (1.100)', () => withInvoices(async () => {
    for (const [name, change, status] of [
      ['another VDoc user', async (vdoc) => { vdocIs('Bob SAMPLE', 999); await vdoc.answer(vdocListPath(), {}, 'VDoc user'); }, 'other_user'],
      ['signed out', async (vdoc) => { mock.expire('vdoc'); await assert.rejects(vdoc.answer(vdocListPath(), {}, 'VDoc user')); }, 'signed_out'],
    ]) {
      vdocIs('Ada EXAMPLE', 100);
      const [reached, gate] = [deferred(), deferred()];
      const ledger = memoryLedger(older('Ada EXAMPLE'));
      const { vdoc } = profile({ ledger: { ...ledger, update: async (fn) => { reached.finish(); await gate.wait; return ledger.update(fn); } } });
      const reading = vdoc.readPayments();
      await reached.wait;
      await change(vdoc);
      gate.finish();
      assert.deepEqual([(await reading).status, savedAmounts(ledger)], [status, [5]], name);
    }
  }));

  it('a PO page read as VDoc\'s user changes is neither shown nor remembered (1.100)', async () => {
    try {
      vdocIs('Ada EXAMPLE', 100);
      const [reached, gate] = [deferred(), deferred()];
      let held = false;
      const known = memoryKnown({ 96004: { docId: find('96004').docId, state: 'Known', at: Date.now() } });
      const { vdoc } = profile({ known, hold: async (url) => {
        if (held || !url.includes('/edit-document/')) return;
        held = true;
        reached.finish();
        await gate.wait;
      } });
      await vdoc.answer(vdocListPath(), {}, 'VDoc user');
      const reading = vdoc.details('96004');
      await reached.wait;
      vdocIs('Bob SAMPLE', 999);
      await vdoc.answer(vdocListPath(), {}, 'VDoc user');
      gate.finish();
      const read = await reading;
      assert.deepEqual([read.status, read.doc, vdoc.approval('96004'), known.peek()['96004'].state], ['other_user', undefined, null, 'Known']);
    } finally {
      mock.setScenario({ vdocUser: VDOC_USER });
    }
  });

  it('approvals read before VDoc\'s name is known to be the owner\'s last as long as its session, and are not remembered (1.100)', async () => {
    try {
      vdocIs('Bob SAMPLE', 100);
      const { vdoc, live, known } = profile({ person: { known: false, names: ['EXAMPLE Ada'], vdocName: '' } });
      await vdoc.refresh({ poNumbers: ['96001'] });
      assert.ok(vdoc.approval('96001'));
      assert.deepEqual(known.peek(), {});
      // Talentia answers: it is not him.
      live.person.known = true;
      vdoc.look();
      assert.deepEqual([vdoc.approval('96001'), vdoc.state.status], [null, 'other_user']);
    } finally {
      mock.setScenario({ vdocUser: VDOC_USER });
    }
  });

  it('two tabs reading the invoices, the first to begin ending last: the later read stays (1.100)', () => withInvoices(async () => {
    vdocIs('Ada EXAMPLE', 100);
    const [reached, gate, ledger] = [deferred(), deferred(), memoryLedger()];
    const one = profile({ ledger, hold: async (url) => { if (url.includes('/navigation/sql')) { reached.finish(); await gate.wait; } } });
    const slow = one.vdoc.readPayments();
    await reached.wait;
    vdocIs('Ada EXAMPLE', 200);
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    await profile({ ledger }).vdoc.readPayments();
    gate.finish();
    assert.deepEqual([amounts((await slow).rows), savedAmounts(ledger)], [[200], [200]]);
  }));

  // An invoices page over `vdoc`, with what it showed.
  function invoicesPage(vdoc, options) {
    const shown = [];
    const page = createPayments({ vdoc }, ({ status, rows }) => shown.push([status, amounts(rows)]), options);
    return { page, shown };
  }

  it('invoices VDoc names nobody for: on the page that asks for them only, until its session ends (1.100)', () => withInvoices(async () => {
    vdocIs('', 100);
    const { vdoc, ledger } = profile({ ledger: memoryLedger(older('Ada EXAMPLE')) });
    const [open, budget] = [invoicesPage(vdoc, { unnamed: true }), invoicesPage(vdoc)];
    await Promise.all([open.page.load(), budget.page.load()]);
    assert.deepEqual([open.shown, budget.shown], [[['reading', [5]], ['ok', [100]]], [['reading', [5]], ['unnamed', [5]]]]);
    // Signed out, and somebody else there now: gone at once.
    open.shown.length = 0;
    mock.expire('vdoc');
    await vdoc.refresh({ force: true });
    await until(() => open.shown.at(-1)?.[0] === 'signed_out');
    assert.deepEqual(open.shown, [['reading', null], ['reading', [5]], ['signed_out', [5]]]);
    // Named at last, and the owner: both pages follow by themselves.
    vdocIs('Ada EXAMPLE', 100);
    await vdoc.refresh({ force: true });
    await until(() => [open, budget].every(({ shown }) => shown.at(-1)[0] === 'ok'));
    assert.deepEqual([open.shown.at(-1), budget.shown.at(-1), savedAmounts(ledger)], [['ok', [5, 100]], ['ok', [5, 100]], [5, 100]]);
    // Each page read once for it, and reads no more.
    const count = [open.shown.length, budget.shown.length];
    vdoc.changed();
    vdoc.look();
    await until(() => true);
    assert.deepEqual([open.shown.length, budget.shown.length], count);
  }));

  it('an invoices page left open as Talentia says VDoc is somebody else\'s: only the owner\'s saved ones (1.100)', () => withInvoices(async () => {
    vdocIs('Bob SAMPLE', 999);
    const { vdoc, live, ledger } = profile({ person: { known: false, names: ['EXAMPLE Ada'], vdocName: '' }, ledger: memoryLedger(older('Ada EXAMPLE')) });
    const { page, shown } = invoicesPage(vdoc, { unnamed: true });
    await page.load();
    assert.deepEqual(shown.at(-1), ['ok', [999]]);
    live.person.known = true;
    vdoc.look();
    await until(() => shown.at(-1)[0] === 'other_user');
    assert.deepEqual([shown.at(-1), savedAmounts(ledger)], [['other_user', [5]], [5]]);
    page.stop();
    shown.length = 0;
    await vdoc.thatIsMe({ user: 'Bob SAMPLE', session: vdoc.session });
    await until(() => true);
    assert.deepEqual(shown, [], 'closed');
  }));

  // One invoices page over a VDoc that answers `res`, once `wait` is over.
  function waitingPage(res, { wait = null, ...more } = {}) {
    const live = { listeners: 0, reads: 0 };
    const vdoc = Object.assign(new EventTarget(), {
      standKey: '', session: 0, savedPayments: async () => null,
      readPayments: async () => {
        live.reads += 1;
        await wait;
        return res;
      },
    });
    for (const [method, n] of [['addEventListener', 1], ['removeEventListener', -1]]) {
      const own = vdoc[method].bind(vdoc);
      vdoc[method] = (...args) => {
        live.listeners += n;
        own(...args);
      };
    }
    const shown = [];
    const page = createPayments({ vdoc, ...more }, ({ status }) => shown.push(status));
    const settle = () => new Promise((resolve) => { setTimeout(resolve, 5); });
    return { vdoc, live, page, shown, settle };
  }

  it('closing an invoices page, or reading it again, ends the load before (1.100)', async () => {
    for (const res of [{ status: 'ok', rows: [] }, { status: 'signed_out' }]) {
      const gate = deferred();
      const { vdoc, live, page, shown, settle } = waitingPage(res, { wait: gate.wait });
      const loads = [page.load(), page.load()];
      await settle();
      page.stop();
      assert.equal(live.listeners, 0);
      const before = [shown.length, live.reads];
      gate.finish();
      await Promise.all(loads);
      vdoc.standKey = 'mine';
      vdoc.dispatchEvent(new Event('change'));
      await page.load();
      await settle();
      assert.deepEqual([shown.length, live.reads], before);
    }
  });

  it('a sign-in to VDoc that ends after its invoices page was closed reads and shows nothing (1.100)', async () => {
    const signIn = deferred();
    const { live, page, shown } = waitingPage({ status: 'signed_out' }, { vdocConnect: {}, connectVdoc: () => signIn.wait });
    const connecting = page.connect();
    page.stop();
    signIn.finish(true);
    await connecting;
    assert.deepEqual([live.reads, shown], [0, []]);
  });

  // A fetch that answers after a moment (or as `answer` says), noting what was asked at the same time.
  function slowFetch(answer = async () => null) {
    const inner = createCookieFetch().fetch;
    const active = new Set();
    const seen = { pages: 0, asked: [] };
    const fetchImpl = async (url, init) => {
      const request = { url: String(url) };
      active.add(request);
      seen.asked.push(request.url);
      seen.pages = Math.max(seen.pages, [...active].filter((r) => !r.url.includes('/navigation/sql')).length);
      try {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return await answer(request.url) || await inner(url, init);
      } finally {
        active.delete(request);
      }
    };
    return { fetchImpl, seen };
  }

  const followed = () => Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`9700${i}`, { docId: String(7000 + i), state: '' }]));
  const signInPage = () => new Response('<input type="password">', { status: 200, headers: { 'content-type': 'text/html' } });
  const html = (body) => new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });
  // A signed-in page with nothing on it, and a page holding three lists one after the other: what VDoc answered to
  // pages read at the same moment in one session.
  const emptyPage = (page) => `${page.slice(0, page.indexOf('<div class="panel-content">'))}</body></html>`;
  const threeLists = (page) => page
    .replace('<div class="panel-content">\n', '<div class="panel-content">\n<h1>Mes tâches à traiter</h1><div class="view-area"></div>\n')
    .replace('</body>', '<h1>Liste des Commandes annulées</h1><div class="view-area"></div></body>');

  it('reads VDoc\'s pages one at a time: two read together would come back mixed up (1.99)', async () => {
    const inner = createCookieFetch().fetch;
    const active = new Set();
    let mixed = 0;
    const fetchImpl = async (url, init) => {
      const request = { shared: active.size > 0, first: !active.size };
      for (const other of active) other.shared = true;
      active.add(request);
      try {
        const res = await inner(url, init);
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (!request.shared) return res;
        mixed++;
        const page = await res.text();
        return html(request.first ? threeLists(page) : emptyPage(page));
      } finally {
        active.delete(request);
      }
    };
    find('96004').vdoc = { state: 'Validation Niveau 2 en attente', step: 'Validation Niveau 2', circuit: ['Jane ROE', 'Max POE'], waitingFor: ['Max POE'] };
    const known = memoryKnown({ 96004: { docId: find('96004').docId, state: '', at: Date.now() } });
    const vdoc = new VdocService({ baseUrl: mock.url, owner, fetchImpl, known });
    await vdoc.refresh({ poNumbers: ['96001', '96004'] });
    assert.deepEqual([vdoc.state.status, mixed], ['ok', 0]);
    assert.deepEqual(vdoc.approval('96001').waitingFor, ['Jane ROE']);
    assert.deepEqual(vdoc.approval('96004').waitingFor, ['Max POE']);
  });

  it('reads once more a signed-in page that shows nothing, and only once (1.99)', async () => {
    let empty = 1;
    const list = slowFetch(async (url) => {
      if (!url.includes('block=OrdersList') || !empty) return null;
      empty--;
      return html(emptyPage(await (await createCookieFetch().fetch(url)).text()));
    });
    const vdoc = new VdocService({ baseUrl: mock.url, owner, fetchImpl: list.fetchImpl, known: memoryKnown() });
    vdoc.retryMs = 0;
    const lists = () => list.seen.asked.filter((u) => u.includes('block=OrdersList')).length;
    await vdoc.refresh({ poNumbers: ['96001'] });
    assert.deepEqual([vdoc.state.status, lists()], ['ok', 2]);
    empty = Infinity;
    await vdoc.refresh({ poNumbers: ['96001'], force: true });
    assert.deepEqual([vdoc.state.status, vdoc.state.i18n?.key, lists()], ['unavailable', 'err.vdocList', 4]);
    assert.ok(vdoc.approval('96001'), 'what the last good read said stays');
  });

  it('keeps the tasks last read while VDoc does not show the tasks list (1.99)', async () => {
    find('96001').vdoc = { waitingFor: [VDOC_USER] };
    let broken = false;
    const tasks = slowFetch(async (url) => (broken && url.includes('block=MyTasks') ? new Response('', { status: 500 }) : null));
    const vdoc = new VdocService({ baseUrl: mock.url, owner, fetchImpl: tasks.fetchImpl, known: memoryKnown() });
    await vdoc.refresh({ poNumbers: ['96001'] });
    const task = vdoc.approval('96001').task;
    assert.ok(task?.activityId);
    broken = true;
    await vdoc.refresh({ poNumbers: ['96001'], force: true });
    assert.deepEqual([vdoc.state.status, vdoc.approval('96001').task], ['ok', task]);
  });

  it('a filter set in VDoc\'s own list makes it partial, says so, and loses nothing known (1.99)', async () => {
    // "Tous (7)" selected, its counts unfiltered, with `shown` of its rows.
    let filter = null;
    const filtered = slowFetch(async (url) => {
      if (url.includes('/edit-document/') && filter != null) return new Response('', { status: 500 });
      if (!url.includes('block=OrdersList') || filter == null) return null;
      const listed = mock.state.orders.filter((o) => ['96001', '96004'].includes(o.raw.numeroEngagement));
      const page = renderVdocList({ origin: mock.url, orders: listed.slice(0, filter.shown || 1), category: 'Tous' })
        .replace(/Tous \(\d+\)/, `Tous (${filter.count})`);
      return html(filter.shown ? page : page.replace(/<tr[^<>]*>(?:(?!<\/tr>)[\s\S])*?data-vdp-th[\s\S]*?<\/tr>/g, '').replace(/éléments[^<]*/, ''));
    });
    find('96004').vdoc = { waitingFor: ['Max POE'] };
    const vdoc = new VdocService({ baseUrl: mock.url, owner, fetchImpl: filtered.fetchImpl, known: memoryKnown() });
    filter = { shown: 1, count: 1 };
    await vdoc.refresh({ poNumbers: ['96001', '96004'] });
    assert.deepEqual([vdoc.state.status, vdoc.state.partial, vdoc.state.filtered], ['ok', false, false], '"Tous" with every row');
    filter = null;
    await vdoc.refresh({ poNumbers: ['96001', '96004'], force: true });
    const before = vdoc.approval('96004');
    assert.equal(before.source, 'list');
    for (const [shown, count] of [[1, 7], [0, 7]]) {
      filter = { shown, count };
      await vdoc.refresh({ poNumbers: ['96001', '96004'], force: true });
      assert.deepEqual([vdoc.state.partial, vdoc.state.filtered], [true, true], `${shown} of ${count} rows`);
      assert.deepEqual(vdoc.approval('96004')?.waitingFor, before.waitingFor, 'the approval read before stays');
    }
    assert.deepEqual(await vdoc.poPdf('96009'), { status: 'not_found', partial: true, filtered: true, paged: false, invoices: false });
    assert.equal((await vdoc.details('96009')).filtered, true);
  });

  it('reads the list, the tasks and the PO pages one at a time, none after a sign-in answer (1.99)', async () => {
    const known = memoryKnown(followed());
    const open = slowFetch();
    await new VdocService({ baseUrl: mock.url, owner, fetchImpl: open.fetchImpl, known }).refresh({ poNumbers: Object.keys(followed()) });
    assert.equal(open.seen.pages, 1);
    assert.equal(open.seen.asked.filter((u) => u.includes('/edit-document/')).length, 8);
    const out = slowFetch(async (url) => (url.includes('/edit-document/') ? signInPage() : null));
    const vdoc = new VdocService({ baseUrl: mock.url, owner, fetchImpl: out.fetchImpl, known: memoryKnown(followed()) });
    await vdoc.refresh({ poNumbers: Object.keys(followed()) });
    assert.equal(vdoc.state.status, 'signed_out');
    assert.equal(out.seen.asked.filter((u) => u.includes('/edit-document/')).length, 1, 'no more after it');
  });

  it('opening a PO reads its page once, and its invoice\'s pages go before the background ones (1.95, 1.99)', async () => {
    const { vdoc } = makeService();
    let from = mock.state.requests.length;
    assert.equal((await vdoc.details('96001')).found, true);
    assert.equal(docReads(from), 1, 'the page the list read is not read again');
    find('96002').invoices = [{ number: 'INV-TEST-1', piece: '600001' }];
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    const slow = slowFetch(async (url) => {
      if (url.includes('block=OrdersList')) await held;
      // The invoices table answered: its invoice page now waits behind the list.
      if (url.includes('/navigation/sql')) setTimeout(release, 100);
      return null;
    });
    try {
      setVdocSettings(mockOrganization(mock.url, { invoices: true }).vdoc);
      const other = new VdocService({ baseUrl: mock.url, owner, fetchImpl: slow.fetchImpl, known: memoryKnown(followed()) });
      const details = await other.details('96002');
      assert.deepEqual([details.found, slow.seen.asked.filter((u) => /edit-document\/700\d/.test(u)).length], [true, 0]);
      await other.refresh({ poNumbers: ['96002'] });
      assert.equal(other.approval('96002').docId, find('96002').docId, 'kept by the list read that ends after');
      assert.equal(slow.seen.pages, 1);
    } finally {
      release();
      setVdocSettings(mockOrganization(mock.url).vdoc);
    }
  });

  // VDoc's list shows one group (the first: the orders waiting for level 2, 96001 and 96004); 96002 is sent, another one.
  describe('every PO of the list, whatever group VDoc shows (1.100)', () => {
    const PO = ['96001', '96004', '96002'];
    // PO Boost's requests to VDoc, `intercept` answering one in VDoc's place.
    function watched(intercept = async () => null) {
      const inner = createCookieFetch().fetch;
      const sent = [];
      const fetchImpl = async (url, init = {}) => {
        const u = new URL(url);
        const request = { method: init.method || 'GET', path: u.pathname, block: u.searchParams.get('block'), form: init.body ? new URLSearchParams(String(init.body)) : null };
        sent.push(request);
        await new Promise((resolve) => setTimeout(resolve, 5));
        return await intercept(request, sent.filter((r) => r.method === 'POST').length) || inner(url, init);
      };
      return { fetchImpl, inner, sent, posts: () => sent.filter((r) => r.method === 'POST') };
    }
    const shownInVdoc = async (fetch) => {
      const page = await (await fetch(`${mock.url}${vdocListPath()}?block=${vdocListBlock()}`)).text();
      return parseVdocOrderList(page).categories.find((c) => c.selected).label;
    };
    const serviceWith = (watch) => new VdocService({ baseUrl: mock.url, owner, fetchImpl: watch.fetchImpl, known: memoryKnown() });
    const read = async (watch, options = {}) => {
      const vdoc = serviceWith(watch);
      await vdoc.refresh({ poNumbers: PO, ...options });
      return vdoc;
    };
    const failed = () => new Response('', { status: 500 });
    let first;
    beforeEach(async () => {
      const watch = watched();
      first = await shownInVdoc(watch.inner);
      assert.notEqual(first, 'Tous');
    });

    it('switches to all, reads them and puts the group back, with VDoc\'s own link from its latest answer', async () => {
      const watch = watched();
      const vdoc = await read(watch);
      assert.deepEqual([vdoc.state.status, vdoc.state.partial, vdoc.state.filtered, vdoc.state.hidden?.length || 0], ['ok', false, false, 0]);
      assert.equal(vdoc.approval('96002').source, 'list');
      assert.equal(await shownInVdoc(watch.inner), first);
      const posts = watch.posts();
      assert.deepEqual(posts.map((r) => r.path), ['/vdoc/navigation', '/vdoc/navigation']);
      for (const { form } of posts) {
        assert.deepEqual([...form.keys()].sort(), ['DEFAULTWID', 'DEFAULTWVALUE', 'MODIFIED', 'NID', 'SID', 'TID', 'USEAJAX', 'WID', 'WVALUE']);
        assert.deepEqual([form.get('USEAJAX'), form.get('WVALUE'), form.get('MODIFIED'), form.get('SID')], ['true', '1', 'false', 'mock-sid']);
      }
      assert.notEqual(posts[0].form.get('TID'), posts[1].form.get('TID'), 'from the answer\'s own links');
      assert.equal(JSON.stringify([vdoc.state, vdoc.tasks]).includes('mock-sid'), false);
      // No other VDoc page between the three.
      const read1 = vdoc.refresh({ poNumbers: PO, force: true });
      const at = watch.sent.length;
      await Promise.all([read1, vdoc.details('96001')]);
      const after = watch.sent.slice(at).map((r) => `${r.method} ${r.block || r.path.split('/').pop()}`);
      const list = after.findIndex((s) => s === `GET ${vdocListBlock()}`);
      assert.deepEqual(after.slice(list, list + 3), [`GET ${vdocListBlock()}`, 'POST navigation', 'POST navigation']);
    });

    it('posts nothing when VDoc already shows all, or has nothing hidden', async () => {
      mock.setScenario({ vdocCategory: 'Tous' });
      const watch = watched();
      const vdoc = await read(watch);
      assert.deepEqual([vdoc.state.partial, watch.posts().length], [false, 0]);
      mock.setScenario({ vdocCategory: null, orders: [{ numeroEngagement: '96001', statusEngagement: '8' }] });
      await vdoc.refresh({ poNumbers: PO, force: true });
      assert.deepEqual([vdoc.state.partial, watch.posts().length], [false, 0]);
    });

    it('keeps the group shown, partial, when VDoc does not switch', async () => {
      for (const answer of [failed, () => new Response('<?xml version="1.0"?><response/>', { status: 200 })]) {
        const watch = watched(async (r) => (r.method === 'POST' ? answer() : null));
        const vdoc = await read(watch);
        assert.deepEqual([vdoc.state.status, vdoc.state.partial, vdoc.approval('96001').source, vdoc.approval('96002')], ['ok', true, 'list', null]);
        assert.equal(watch.posts().length, 1, 'no switch back: the page shows the group still');
      }
    });

    it('tries once more to put the group back, from a fresh page', async () => {
      const watch = watched(async (r, n) => (r.method === 'POST' && n === 2 ? failed() : null));
      const vdoc = await read(watch);
      assert.deepEqual([vdoc.state.status, vdoc.state.partial], ['ok', false]);
      assert.equal(watch.posts().length, 3);
      assert.equal(await shownInVdoc(watch.inner), first);
      const lists = watch.sent.filter((r) => r.block === vdocListBlock()).length;
      assert.equal(lists, 2);
    });

    it('puts the group back at once only on the same screen, with the answer\'s own form or the first page\'s, else from a fresh page', async () => {
      // The switched answer changed by `change`, the list's page read after it by `fresh`; what was posted, and how many
      // times the list was read.
      const back = async (change, fresh = (page) => page) => {
        const watch = watched(async (r, n) => {
          if (r.block === vdocListBlock() && watch.posts().length === 1) return new Response(fresh(await (await watch.inner(`${mock.url}${r.path}?block=${r.block}`)).text()), { status: 200 });
          if (r.method !== 'POST') return null;
          const body = new URLSearchParams(r.form);
          // The mock knows its own screen only.
          if (body.get('NID') === 'FRESH') body.set('NID', '1001');
          const answer = await (await watch.inner(`${mock.url}${r.path}`, { method: 'POST', body })).text();
          return new Response(n === 1 ? change(answer) : answer, { status: 200 });
        });
        const vdoc = await read(watch);
        assert.deepEqual([vdoc.state.status, vdoc.state.partial], ['ok', false]);
        assert.equal(await shownInVdoc(watch.inner), first);
        return { forms: watch.posts().map((r) => r.form), lists: watch.sent.filter((r) => r.block === vdocListBlock()).length };
      };
      const sameForm = await back((answer) => answer);
      assert.equal(sameForm.forms.length, 2);
      assert.equal(sameForm.forms[0].get('NID'), sameForm.forms[1].get('NID'));
      assert.notEqual(sameForm.forms[0].get('TID'), sameForm.forms[1].get('TID'), 'a new TID is the same form');
      assert.equal(sameForm.lists, 1, 'no page read again');

      const otherForm = await back((answer) => answer.replace(/FRM_[^"'_&]+_/g, 'FRM_OTHER_'));
      assert.deepEqual([otherForm.forms.length, otherForm.lists], [2, 2]);
      assert.ok(otherForm.forms.every((f) => f.get('NID') !== 'OTHER'), 'nothing posted for it');

      const nid = sameForm.forms[0].get('NID');
      const form = (tid, of) => renderVdocAnswer(`<div class="panel-content"><h1><form name="FRM_${of}_${tid}">${Object.entries({ NID: of, TID: tid, SID: 'its-own' })
        .map(([name, value]) => `<input type="hidden" name="${name}" value="${value}">`).join('')}</form></body>`).replace(/^[^]*?<content>&lt;h1&gt;|<\/content>[^]*$/g, '');
      const withForms = (count, of = nid) => (answer) => {
        const tid = /FRM_[^"'_&]+_([^"'&]+)/.exec(answer)[1];
        return answer.replace(/FRM_[^"'_&]+_/g, `FRM_${of}_`).replace(/&lt;h1/, `${form(tid, of).repeat(count)}&lt;h1`);
      };
      const own = await back(withForms(1));
      assert.deepEqual([own.forms.length, own.forms[1].get('SID'), own.forms[1].has('DEFAULTWID')], [2, 'its-own', false], 'the answer\'s own form');
      const twice = await back(withForms(2));
      assert.deepEqual([twice.forms.length, twice.lists, twice.forms[1].get('SID')], [2, 2, 'mock-sid'], 'two forms of that name: the fresh page');
      const elsewhere = await back(withForms(1, 'OTHER'));
      assert.deepEqual([elsewhere.forms.map((f) => f.get('NID')), elsewhere.lists, elsewhere.forms[1].get('SID')], [[nid, nid], 2, 'mock-sid'], 'another screen, its own form there: nothing posted for it');
      const moved = await back(withForms(1, 'OTHER'), (page) => page.replaceAll(`FRM_${nid}_`, 'FRM_FRESH_').replace(`name="NID" value="${nid}"`, 'name="NID" value="FRESH"'));
      assert.deepEqual([moved.forms.map((f) => f.get('NID')), moved.lists], [[nid, 'FRESH'], 2], 'the fresh page\'s own form, whatever its NID');
    });

    it('leaves alone a group the user picked in VDoc meanwhile', async () => {
      const groups = () => parseVdocOrderList(renderVdocList({ origin: mock.url, orders: mock.state.orders })).categories.map((c) => c.label);
      let picked;
      const watch = watched(async (r, n) => {
        if (r.method !== 'POST' || n !== 2) return null;
        picked = groups().find((l) => l !== first && l !== 'Tous');
        mock.setScenario({ vdocCategory: picked });
        return failed();
      });
      const vdoc = await read(watch);
      assert.deepEqual([vdoc.state.status, vdoc.state.partial, watch.posts().length], ['ok', false, 2]);
      assert.equal(await shownInVdoc(watch.inner), picked);
    });

    it('is signed out when VDoc answers the switch with its sign-in page', async () => {
      const watch = watched(async (r) => (r.method === 'POST' ? signInPage() : null));
      const vdoc = await read(watch);
      assert.equal(vdoc.state.status, 'signed_out');
      assert.equal(watch.posts().length, 1);
      assert.equal(watch.sent.filter((r) => r.block === vdocTasksBlock()).length, 0, 'nothing read after');
    });

    it('still says a filter set in VDoc leaves POs out', async () => {
      const watch = watched(async (r, n) => (r.method === 'POST' && n === 1
        ? new Response(renderVdocAnswer(renderVdocList({ origin: mock.url, orders: mock.state.orders, category: 'Tous', tid: '1' }).replace(/Tous \(\d+\)/, 'Tous (40)')), { status: 200 })
        : null));
      const vdoc = await read(watch);
      assert.deepEqual([vdoc.state.status, vdoc.state.partial, vdoc.state.filtered], ['ok', true, true]);
    });

    it('posts only with the single form the link names, else reads the group shown', async () => {
      for (const change of [(page) => page.replace(/name="FRM_/, 'name="OTHER_'), (page) => page.replace(/<form [^<>]*>/, '$&</form>$&')]) {
        const inner = createCookieFetch().fetch;
        const methods = [];
        const fetchImpl = async (url, init = {}) => {
          methods.push(init.method || 'GET');
          const res = await inner(url, init);
          if (new URL(url).searchParams.get('block') !== vdocListBlock()) return res;
          return new Response(change(await res.text()), { status: 200 });
        };
        const vdoc = new VdocService({ baseUrl: mock.url, owner, fetchImpl, known: memoryKnown() });
        await vdoc.refresh({ poNumbers: PO });
        assert.deepEqual([vdoc.state.status, vdoc.state.partial, vdoc.approval('96002')], ['ok', true, null]);
        assert.equal(methods.includes('POST'), false);
      }
    });

    it('reads only the rows the list shows, and says a PO further down may be there', async () => {
      const sent = Array.from({ length: 30 }, (_, i) => String(96100 + i));
      mock.setScenario({ orders: ['96001', ...sent].map((po) => ({ numeroEngagement: po, statusEngagement: po === '96001' ? '8' : '2' })) });
      const vdoc = serviceWith(watched());
      await vdoc.refresh({ poNumbers: ['96001'] });
      assert.deepEqual([vdoc.state.partial, vdoc.state.paged, vdoc.state.filtered], [true, true, false]);
      const details = await vdoc.details(sent[29]);
      assert.deepEqual([details.status, details.found, details.paged], ['ok', false, true]);
      const pdf = await vdoc.poPdf(sent[29]);
      assert.deepEqual([pdf.status, pdf.paged, pdf.filtered], ['not_found', true, false]);
    });

    it('takes only a list shown from its first row to its last for the whole list', async () => {
      const all = mock.state.orders.length;
      const answered = async (from, to, total) => {
        const watch = watched(async (r, n) => (r.method === 'POST' && n === 1
          ? new Response(renderVdocAnswer(renderVdocList({ origin: mock.url, orders: mock.state.orders.slice(Math.max(0, from - 1), to), category: 'Tous', tid: '1' })
            .replace(/Tous \(\d+\)/, `Tous (${total})`).replace(/éléments[^<]*/, '').replace('</table>', `</table><p>éléments ${from} - ${to} / ${total}</p>`)), { status: 200 })
          : null));
        const vdoc = await read(watch);
        assert.deepEqual([vdoc.state.status, vdoc.state.filtered], ['ok', false]);
        return [vdoc.state.paged, vdoc.state.partial, watch.posts().length];
      };
      assert.ok(all >= 3);
      assert.deepEqual(await answered(1, all, all), [false, false, 2]);
      assert.deepEqual(await answered(1, all - 1, all), [true, true, 2], 'the last row is missing');
      assert.deepEqual(await answered(2, all, all), [true, true, 2], 'the first row is missing');
      const empty = renderVdocList({ origin: mock.url, orders: [], tid: '1' }).replace('</table>', '</table><p>éléments 0 - 0 / 0</p>');
      const vdoc = await read(watched(async (r) => (r.block === vdocListBlock() ? new Response(empty, { status: 200 }) : null)));
      assert.deepEqual([vdoc.state.status, vdoc.state.paged, vdoc.state.partial], ['ok', false, false], 'an empty list is whole');
    });

    it('reads no page of the finished POs it now lists', async () => {
      const sent = Array.from({ length: 20 }, (_, i) => String(96100 + i));
      mock.setScenario({ orders: ['96001', ...sent].map((po) => ({ numeroEngagement: po, statusEngagement: po === '96001' ? '8' : '2' })) });
      const watch = watched();
      const vdoc = serviceWith(watch);
      const from = mock.state.requests.length;
      await vdoc.refresh({ poNumbers: ['96001', ...sent] });
      await vdoc.refresh({ poNumbers: ['96001', ...sent], force: true });
      assert.equal(vdoc.approval(sent[19]).source, 'list');
      assert.ok(docReads(from) <= 1, `${docReads(from)} PO pages read`);
    });
  });
});
