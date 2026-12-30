// VdocService against the mock's VDoc (pages rendered from the synthetic templates): read-only; signed out, VDoc answers
// its sign-in page (HTTP 200).
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { createCookieFetch } from '../helpers/cookie-fetch.mjs';
import { VdocService, pruneKnown, sharedNumbers } from '../../../extension/lib/vdoc/service.js';
import { TalentiaService } from '../../../extension/lib/talentia/service.js';
import { accountKey } from '../../../extension/lib/people.js';
import { VDOC_STATES, MAIL_STEP, VDOC_USER, renderVdocList, renderVdocAnswer } from '../../mock-talentia/vdoc.mjs';
import { VDOC_INVOICES } from '../../../extension/lib/demo/vdoc.js';
import { createPayments } from '../../../extension/ui/payments.js';
import { setVdocSettings, vdocListPath, vdocListBlock, vdocTasksBlock } from '../../../extension/lib/vdoc/settings.js';
import { parseVdocOrderList } from '../../../extension/lib/vdoc/parse.js';
import { mockOrganization } from '../../mock-talentia/organization.mjs';

let mock;

function memoryKnown(initial = {}) {
  let data = { ...initial };
  return { get: async () => ({ ...data }), merge: async (updates) => { data = pruneKnown({ ...data, ...updates }); }, peek: () => data };
}

function makeService(known = memoryKnown()) {
  return { known, vdoc: new VdocService({ baseUrl: mock.url, fetchImpl: createCookieFetch().fetch, known }) };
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
    const other = new VdocService({ baseUrl: mock.url, fetchImpl: createCookieFetch().fetch, known });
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
      vdoc.state.user = VDOC_USER;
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
    const service = () => new VdocService({ baseUrl: mock.url, fetchImpl: createCookieFetch().fetch, known: memoryKnown(), kept });
    try {
      setVdocSettings(mockOrganization(mock.url, { invoices: true }).vdoc);
      let from = mock.state.requests.length;
      const first = service();
      const both = await Promise.all([first.poPdf('96002'), first.poPdf('96003')]);
      assert.deepEqual(both.map((r) => r.status), ['ok', 'not_found']);
      assert.equal(sqlReads(from), 1);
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
    const service = () => new VdocService({ baseUrl: mock.url, fetchImpl: createCookieFetch().fetch, known: memoryKnown(), ledger });
    try {
      assert.equal((await service().readPayments()).status, 'disabled', 'without the settings');
      assert.equal(await service().savedPayments(), null);
      const org = mockOrganization(mock.url, { invoices: true }).vdoc;
      setVdocSettings(org);
      const vdoc = service();
      vdoc.state.user = 'Ada Example';
      const from = mock.state.requests.length;
      const [read, window] = await Promise.all([vdoc.readPayments(), vdoc.details('96002')]);
      assert.equal(window.found, true);
      assert.equal(sqlReads(from), 1, 'the PO window and the payments share one read');
      const mine = read.rows.find((r) => r.po === '96002');
      assert.deepEqual([read.status, mine.number, mine.amount, mine.stale], ['ok', 'INV-TEST-1', 100, false]);
      assert.equal(vdoc.invoiceUrl(mine.path), `${mock.url}${mine.path}`);
      assert.equal(vdoc.invoiceUrl('//evil.example.test/x'), null);
      const offline = service();
      offline.owner = () => ({ key: '', name: 'Ada Example' });
      const before = mock.state.requests.length;
      assert.equal((await offline.savedPayments()).rows.length, read.rows.length);
      assert.equal(mock.state.requests.length, before, 'kept rows: no request');
      // A new fiscal year: the table no longer lists this PO's invoices, but those read before still lead to its page.
      const inner = createCookieFetch().fetch;
      const emptied = new VdocService({ baseUrl: mock.url, known: memoryKnown(), ledger, fetchImpl: async (url, init) => {
        const res = await inner(url, init);
        if (!String(url).includes('/vdoc/navigation/sql')) return res;
        return new Response(JSON.stringify({ ...await res.json(), rows: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      } });
      assert.equal((await emptied.details('96002')).found, true);
      // A shared browser profile: another account does not get these.
      const other = service();
      other.state.user = 'Bob Example';
      assert.equal(await other.savedPayments(), null);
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
      const vdoc = new VdocService({ baseUrl: mock.url, fetchImpl, known: memoryKnown(), kept });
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
      assert.equal((await service(links.fetchImpl).invoiceTable()).get('96002').length, 2);
      assert.equal(links.seen.sql, 2);
    } finally {
      setVdocSettings(mockOrganization(mock.url).vdoc);
    }
  });

  const ADA = { key: 'https://finance.example.test|ada', name: 'EXAMPLE Ada' };

  it('drops the invoices kept for the browser session when another VDoc user is known (1.100)', async () => {
    find('96002').invoices = [{ number: 'INV-TEST-1', piece: '600001', amount: 100 }];
    let stored;
    const kept = { get: async () => structuredClone(stored), set: async (value) => { stored = structuredClone(value); } };
    const service = (user, owner = ADA) => {
      const vdoc = new VdocService({ baseUrl: mock.url, fetchImpl: createCookieFetch().fetch, known: memoryKnown(), kept, owner: () => owner });
      vdoc.state.user = user;
      return vdoc;
    };
    try {
      setVdocSettings(mockOrganization(mock.url, { invoices: true }).vdoc);
      const vdoc = service('Ada Example');
      let from = mock.state.requests.length;
      await vdoc.readPayments();
      await service('').readPayments();
      await service('Ada Example').readPayments();
      assert.equal(sqlReads(from), 1, 'the same user, or VDoc’s not known yet in Talentia’s same account: the kept copy');
      from = mock.state.requests.length;
      await service('', { key: 'https://finance.example.test|cyd', name: 'Cyd Example' }).readPayments();
      assert.equal(sqlReads(from), 1, 'another Talentia account: read again');
      from = mock.state.requests.length;
      await service('Bob Example').readPayments();
      assert.equal(sqlReads(from), 1, 'another account: read again');
      from = mock.state.requests.length;
      vdoc.state.user = 'Bob Example';
      await vdoc.readPayments();
      assert.equal(sqlReads(from), 0, 'the copy read for Bob');
      vdoc.state.user = 'Cyd Example';
      await vdoc.readPayments();
      assert.equal(sqlReads(from), 1);
    } finally {
      setVdocSettings(mockOrganization(mock.url).vdoc);
    }
  });

  // A kept-rows store, as chrome.storage.local.
  function memoryLedger(start) {
    const kept = { saved: start };
    return { kept, get: async () => structuredClone(kept.saved), update: async (change) => { kept.saved = structuredClone(change(structuredClone(kept.saved))); } };
  }

  it('never gives or saves to another account the invoices read while it changed (1.100)', async () => {
    find('96002').invoices = [{ number: 'INV-TEST-1', piece: '600001', amount: 100 }];
    const inner = createCookieFetch().fetch;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    let sql = 0;
    const fetchImpl = async (url, init) => {
      const res = await inner(url, init);
      if (!String(url).includes('/vdoc/navigation/sql')) return res;
      sql += 1;
      // Ada's answer, held back until Bob is known; Bob's table is another.
      if (sql > 1) return res;
      const body = await res.json();
      await gate;
      return new Response(JSON.stringify({ ...body, rows: body.rows.map((r) => ({ ...r, [VDOC_INVOICES.payments.amountColumn]: '999' })) }),
        { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const ledger = memoryLedger();
    try {
      setVdocSettings(mockOrganization(mock.url, { invoices: true }).vdoc);
      const vdoc = new VdocService({ baseUrl: mock.url, fetchImpl, known: memoryKnown(), ledger });
      vdoc.state.user = 'Ada Example';
      const first = vdoc.readPayments();
      while (!sql) await new Promise((resolve) => setTimeout(resolve, 5));
      vdoc.state.user = 'Bob Example';
      const second = vdoc.readPayments();
      release();
      for (const read of await Promise.all([first, second])) assert.equal(read.rows.find((r) => r.po === '96002').amount, 100);
      assert.equal(ledger.kept.saved.user, 'Bob Example');
      assert.ok(Object.values(ledger.kept.saved.years).flatMap((y) => y.rows).every((r) => r.amount !== 999));
    } finally {
      setVdocSettings(mockOrganization(mock.url).vdoc);
    }
  });

  it('shows the invoices saved on this device only to the person they were read for (1.100)', async () => {
    find('96002').invoices = [{ number: 'INV-TEST-1', piece: '600001', amount: 100 }];
    try {
      const org = mockOrganization(mock.url, { invoices: true }).vdoc;
      setVdocSettings(org);
      const ledger = memoryLedger();
      const service = (owner = ADA, user = '') => {
        const vdoc = new VdocService({ baseUrl: mock.url, fetchImpl: createCookieFetch().fetch, known: memoryKnown(), ledger, owner: () => owner });
        vdoc.state.user = user;
        return vdoc;
      };
      const bob = { key: 'https://finance.example.test|bob', name: 'EXAMPLE Bob' };
      const nobody = { key: '', name: '' };
      await service().readPayments();
      assert.equal(ledger.kept.saved.owner, ADA.key);
      assert.ok(await service().savedPayments());
      assert.equal(await service(bob).savedPayments(), null, 'another Talentia account, VDoc’s not known yet');
      assert.equal(await service(nobody).savedPayments(), null, 'nobody known yet');
      await service(ADA, 'Ada Example').readPayments();
      assert.ok(await service(nobody, 'Ada Example').savedPayments(), 'VDoc’s own name');
      // Saved by 1.98: VDoc's name only, or none. An older year, which VDoc's table no longer gives.
      const years = { 2001: { at: 1, rows: [{ po: '96001', number: 'OLD-TEST-1', amount: 5, currency: 'EUR', fy: '2001' }] } };
      const older = (user) => ({ table: ledger.kept.saved.table, readAt: 1, years, ...(user ? { user } : {}) });
      ledger.kept.saved = older('Ada Example');
      assert.ok(await service().savedPayments(), 'the name Talentia knows them by');
      assert.equal(await service(bob).savedPayments(), null);
      const mixed = await service(bob).readPayments();
      assert.equal(mixed.rows.some((r) => r.number === 'OLD-TEST-1'), false);
      assert.deepEqual(ledger.kept.saved, older('Ada Example'), 'not told apart yet: left as it was');
      assert.ok((await service(ADA).readPayments()).rows.some((r) => r.number === 'OLD-TEST-1'), 'kept after the upgrade');
      ledger.kept.saved = older('');
      assert.equal(await service().savedPayments(), null);
      assert.ok((await service().readPayments()).rows.some((r) => r.number === 'OLD-TEST-1'), 'kept after the upgrade');
      assert.equal(ledger.kept.saved.owner, ADA.key);
    } finally {
      setVdocSettings(mockOrganization(mock.url).vdoc);
    }
  });

  // Ada's invoices, then Bob's, of one table: what the read number `n` gives, a different amount each.
  const invoiceOf = (amount) => ({ po: '96002', number: 'INV-TEST-1', amount, currency: 'EUR', fy: '2026', due: '2026-12-31', path: '' });
  const readOf = (amount) => ({ pages: new Map(), rows: [invoiceOf(amount)], partial: null });
  const amounts = (rows) => rows.map((r) => r.amount);
  const BOB = { key: 'https://finance.example.test|bob', name: 'EXAMPLE Bob' };
  const deferred = () => {
    let finish;
    const wait = new Promise((resolve) => { finish = resolve; });
    return { wait, finish };
  };

  it('checks who is there again when the invoices read are saved, and when they are given (1.100)', async () => {
    setVdocSettings(mockOrganization(mock.url, { invoices: true }).vdoc);
    try {
      const changes = {
        'another VDoc user': (vdoc) => { vdoc.state.user = 'Bob Example'; },
        'another Talentia account': (vdoc) => { vdoc.owner = () => BOB; },
        'signed out': (vdoc) => assert.rejects(vdoc.answer('/vdoc/navigation', {}, 'Mock VDoc page')),
      };
      for (const at of ['kept.set', 'ledger.update', 'ledger.get']) {
        for (const [name, change] of Object.entries(changes)) {
          const ledger = memoryLedger();
          const [reached, gate] = [deferred(), deferred()];
          let held = false;
          // The first time only: the read after it is not held back.
          const hold = async (where) => {
            if (where !== at || held) return;
            held = true;
            reached.finish();
            await gate.wait;
          };
          const vdoc = new VdocService({
            baseUrl: mock.url, known: memoryKnown(), owner: () => ADA, fetchImpl: async () => signInPage(),
            kept: { get: async () => null, set: () => hold('kept.set') },
            ledger: { get: async () => { await hold('ledger.get'); return ledger.get(); }, update: async (fn) => { await hold('ledger.update'); return ledger.update(fn); } },
          });
          vdoc.state.user = 'Ada Example';
          let reads = 0;
          vdoc.readInvoices = async () => {
            reads += 1;
            if (reads > 1 && name === 'signed out') return vdoc.answer('/vdoc/navigation/sql', {}, 'VDoc invoices');
            return readOf(reads * 100);
          };
          const pending = vdoc.readPayments();
          await reached.wait;
          await change(vdoc);
          gate.finish();
          const read = await pending;
          const saved = ledger.kept.saved ? amounts(ledger.kept.saved.years['2026'].rows) : null;
          const adas = at === 'ledger.get' ? [100] : null;
          if (name === 'signed out') assert.deepEqual([read.status, read.rows, saved], ['signed_out', undefined, adas], `${name}, ${at}`);
          else assert.deepEqual([read.status, amounts(read.rows), saved], ['ok', [200], [200]], `${name}, ${at}`);
        }
      }
    } finally {
      setVdocSettings(mockOrganization(mock.url).vdoc);
    }
  });

  it('gives the invoices read before anyone was known to the page that asked only, and keeps them for nobody (1.100)', async () => {
    setVdocSettings(mockOrganization(mock.url, { invoices: true }).vdoc);
    try {
      for (const known of [(vdoc) => { vdoc.owner = () => BOB; }, (vdoc) => { vdoc.state.user = 'Bob Example'; }]) {
        const ledger = memoryLedger();
        let stored;
        const kept = { get: async () => structuredClone(stored), set: async (value) => { stored = structuredClone(value); } };
        const vdoc = new VdocService({ baseUrl: mock.url, known: memoryKnown(), kept, ledger });
        const network = [];
        vdoc.readInvoices = () => {
          network.push(deferred());
          return network.at(-1).wait;
        };
        const first = vdoc.readPayments();
        await new Promise((resolve) => { setTimeout(resolve, 5); });
        known(vdoc);
        network[0].finish(readOf(100));
        const read = await first;
        assert.deepEqual([read.status, read.known, amounts(read.rows)], ['ok', false, [100]]);
        assert.deepEqual([stored.user, stored.owner, ledger.kept.saved], ['', '', undefined]);
        const second = vdoc.readPayments();
        await new Promise((resolve) => { setTimeout(resolve, 5); });
        assert.equal(network.length, 2, 'read again for the person now known');
        network[1].finish(readOf(200));
        assert.deepEqual([amounts((await second).rows), amounts(ledger.kept.saved.years['2026'].rows)], [[200], [200]]);
      }
    } finally {
      setVdocSettings(mockOrganization(mock.url).vdoc);
    }
  });

  it('Talentia\'s account says whose the saved invoices are, whatever VDoc\'s name; that name is forgotten with its session (1.100)', async () => {
    setVdocSettings(mockOrganization(mock.url, { invoices: true }).vdoc);
    try {
      const ledger = memoryLedger();
      let owner = ADA;
      const vdoc = new VdocService({ baseUrl: mock.url, known: memoryKnown(), ledger, owner: () => owner, fetchImpl: async () => signInPage() });
      vdoc.readInvoices = async () => readOf(100);
      vdoc.state.user = 'Ada Example';
      await vdoc.readPayments();
      owner = BOB;
      vdoc.changed({ user: 'Ada Example' });
      assert.equal(await vdoc.savedPayments(), null, 'VDoc still names Ada, Talentia Bob');
      assert.equal(vdoc.isMe('Ada Example'), false, 'the name known under the other account');
      owner = ADA;
      vdoc.state.user = 'Ada Example';
      assert.ok(await vdoc.savedPayments());
      // Her session ended: her name goes, and what was saved for her account stays shown with the sign-in.
      vdoc.readInvoices = () => vdoc.answer('/vdoc/navigation/sql', {}, 'VDoc invoices');
      assert.equal((await vdoc.readPayments({ force: true })).status, 'signed_out');
      assert.deepEqual([vdoc.state.user, amounts((await vdoc.savedPayments()).rows)], ['', [100]]);
    } finally {
      setVdocSettings(mockOrganization(mock.url).vdoc);
    }
  });

  it('two tabs reading the invoices, the first to begin ending last: the later read stays (1.100)', async () => {
    setVdocSettings(mockOrganization(mock.url, { invoices: true }).vdoc);
    try {
      const ledger = memoryLedger();
      const tab = () => new VdocService({ baseUrl: mock.url, known: memoryKnown(), ledger, owner: () => ADA });
      const [one, two] = [tab(), tab()];
      const gate = deferred();
      one.readInvoices = () => gate.wait;
      two.readInvoices = async () => readOf(200);
      const slow = one.readPayments();
      await new Promise((resolve) => { setTimeout(resolve, 5); });
      await two.readPayments();
      gate.finish(readOf(100));
      assert.deepEqual([amounts((await slow).rows), amounts(ledger.kept.saved.years['2026'].rows)], [[200], [200]]);
    } finally {
      setVdocSettings(mockOrganization(mock.url).vdoc);
    }
  });

  it('a page shown before Talentia names the person reads the invoices again for them (1.100)', async () => {
    setVdocSettings(mockOrganization(mock.url, { invoices: true }).vdoc);
    try {
      const ledger = memoryLedger();
      const talentia = Object.assign(new EventTarget(), { state: { status: 'connecting' } });
      const vdoc = new VdocService({ baseUrl: mock.url, known: memoryKnown(), ledger, owner: () => (talentia.state.requester ? ADA : { key: '', name: '' }) });
      let reads = 0;
      vdoc.readInvoices = async () => readOf(++reads * 100);
      const shown = [];
      const page = createPayments({ vdoc, service: talentia }, (state) => shown.push([state.status, state.rows && amounts(state.rows)]));
      const loaded = page.load();
      while (shown.length < 2) await new Promise((resolve) => { setTimeout(resolve, 1); });
      talentia.state = { status: 'connected', requester: 'ADA' };
      talentia.dispatchEvent(new Event('state'));
      await loaded;
      assert.deepEqual(shown, [['reading', null], ['ok', [100]], ['ok', [200]]]);
      assert.deepEqual([ledger.kept.saved.owner, amounts(ledger.kept.saved.years['2026'].rows)], [ADA.key, [200]]);
    } finally {
      setVdocSettings(mockOrganization(mock.url).vdoc);
    }
  });

  // Talentia, VDoc and one invoices page, together as the app has them: Ada connected, her invoices of 2025 and of this
  // year saved. `signIn(login, { access })`: who Talentia then names; `at`: what it waits for once it has named them.
  async function sharedProfile({ vdocSignedIn = true } = {}) {
    const ledger = memoryLedger();
    const inner = createCookieFetch().fetch;
    let session;
    const talentia = new TalentiaService({
      baseUrl: mock.url,
      // The new-PO form names whoever is signed in.
      fetchImpl: async (url, init) => {
        const res = await inner(url, init);
        const text = await res.clone().text();
        if (!/fkDemandeur/.test(text)) return res;
        return Object.defineProperty(new Response(text.replaceAll('jdoe', session.login), { status: res.status, headers: res.headers }), 'url', { value: res.url });
      },
    });
    const newClient = talentia.newClient.bind(talentia);
    talentia.newClient = () => {
      const client = newClient();
      const opened = client.checkAccess.bind(client);
      return Object.assign(client, {
        context: async () => ({ userId: session.id, userName: session.login, company: '999001' }),
        checkAccess: async (fn) => {
          if (fn === 'ENRDE') await session.at;
          return session.access ? opened(fn) : { allowed: false };
        },
      });
    };
    const signIn = (login, { access = true, id = login, at } = {}) => {
      session = { login, access, id, at };
      return talentia.connect();
    };
    const vdoc = new VdocService({
      baseUrl: mock.url, known: memoryKnown(), ledger, fetchImpl: async () => signInPage(),
      owner: () => ({ key: accountKey(mock.url, talentia.state.requester), name: talentia.state.requesterLabel || '', person: talentia.persons }),
    });
    const live = { signedIn: true, amount: 100, reads: 0 };
    vdoc.readInvoices = async () => {
      live.reads += 1;
      if (!live.signedIn) return vdoc.answer('/vdoc/navigation/sql', {}, 'VDoc invoices');
      return { ...readOf(live.amount), rows: [invoiceOf(live.amount)] };
    };
    assert.deepEqual([(await signIn('ada')).status, talentia.state.requester, talentia.state.message], ['connected', 'ada', '']);
    vdoc.changed({ user: 'Ada Example' });
    vdoc.readInvoices = ((read) => async () => {
      vdoc.readInvoices = read;
      return { pages: new Map(), rows: [{ ...invoiceOf(25), fy: '2025' }], partial: null };
    })(vdoc.readInvoices);
    await vdoc.readPayments({ force: true });
    await vdoc.readPayments({ force: true });
    const shown = [];
    const page = createPayments({ vdoc, service: talentia }, ({ status, rows }) => shown.push([status, rows && amounts(rows).sort((a, b) => a - b)]));
    live.signedIn = vdocSignedIn;
    await page.load({ force: true });
    assert.deepEqual(shown.at(-1), [vdocSignedIn ? 'ok' : 'signed_out', [25, 100]], 'Ada\'s');
    shown.length = 0;
    live.reads = 0;
    const until = async (test) => {
      for (let i = 0; !test() && i < 500; i++) await new Promise((resolve) => { setTimeout(resolve, 2); });
      // And whatever was still to come.
      await new Promise((resolve) => { setTimeout(resolve, 20); });
    };
    return { ledger, saved: () => ledger.kept.saved, talentia, vdoc, live, page, shown, signIn, until };
  }

  it('another person without access to POs: the invoices of the one before are no longer shown nor completed (1.100)', async () => {
    setVdocSettings(mockOrganization(mock.url, { invoices: true }).vdoc);
    try {
      // VDoc signed out: nothing of Ada's, and the page she left open asks to sign in.
      const out = await sharedProfile({ vdocSignedIn: false });
      const adas = structuredClone(out.saved());
      assert.equal((await out.signIn('bob', { access: false })).status, 'no_access');
      assert.equal(await out.vdoc.savedPayments(), null);
      await out.until(() => out.shown.at(-1)?.[0] === 'signed_out');
      assert.deepEqual([out.shown, out.live.reads], [[['reading', null], ['reading', null], ['signed_out', null]], 1]);
      // What Talentia and VDoc go on telling reads nothing again.
      out.talentia.setState({ message: '' });
      out.vdoc.changed();
      await out.until(() => true);
      assert.deepEqual([out.shown.length, out.live.reads], [3, 1]);
      // VDoc's session is still Ada's: Talentia said it is not her.
      out.vdoc.changed({ user: 'Ada Example' });
      assert.equal(await out.vdoc.savedPayments(), null);
      assert.deepEqual(out.saved(), adas);

      // VDoc answering: this person's own only, kept under their name once VDoc gives it, never under Ada's.
      const live = await sharedProfile();
      const before = structuredClone(live.saved());
      live.live.amount = 200;
      await live.signIn('bob', { access: false });
      await live.until(() => live.shown.at(-1)?.[0] === 'ok');
      assert.deepEqual(live.shown, [['reading', null], ['reading', null], ['ok', [200]]]);
      assert.deepEqual(live.saved(), before);
      live.shown.length = 0;
      live.vdoc.changed({ user: 'Bob Example' });
      await live.until(() => live.shown.at(-1)?.[0] === 'ok');
      assert.deepEqual(live.shown.at(-1), ['ok', [200]]);
      assert.ok(live.shown.every(([, rows]) => !rows || rows.join() === '200'), JSON.stringify(live.shown));
      assert.deepEqual([live.saved().user, live.saved().owner, Object.keys(live.saved().years)], ['Bob Example', undefined, ['2026']]);
      // Closed: it follows nobody any more.
      live.page.stop();
      live.shown.length = 0;
      await live.signIn('ada');
      await live.until(() => true);
      assert.deepEqual(live.shown, []);
    } finally {
      setVdocSettings(mockOrganization(mock.url).vdoc);
    }
  });

  it('another person connecting: nothing of the one before from the moment Talentia names them (1.100)', async () => {
    setVdocSettings(mockOrganization(mock.url, { invoices: true }).vdoc);
    try {
      const { talentia, vdoc, live, shown, signIn, saved, until } = await sharedProfile({ vdocSignedIn: false });
      const form = deferred();
      // A read of VDoc's list begun for Ada, ending once Bob is named: it does not bring her name back.
      const list = deferred();
      vdoc.readList = () => list.wait;
      vdoc.readTasks = async () => [];
      const reading = vdoc.read();
      const connecting = signIn('bob', { at: form.wait });
      await until(() => talentia.persons === 1);
      assert.deepEqual([talentia.state.status, talentia.state.requester], ['connecting', '']);
      assert.equal(await vdoc.savedPayments(), null);
      list.finish({ ok: true, rows: [], categories: [], user: 'Ada Example' });
      await reading;
      assert.equal(vdoc.state.user, '');
      form.finish();
      const state = await connecting;
      assert.deepEqual([state.status, state.requester, state.message], ['connected', 'bob', '']);
      await until(() => shown.at(-1)?.[0] === 'signed_out');
      assert.ok(shown.length && shown.every(([, rows]) => rows === null), JSON.stringify(shown));
      Object.assign(live, { signedIn: true, amount: 200 });
      assert.deepEqual(amounts((await vdoc.readPayments({ force: true })).rows), [200]);
      assert.deepEqual([saved().owner, Object.keys(saved().years)], [accountKey(mock.url, 'bob'), ['2026']]);
    } finally {
      setVdocSettings(mockOrganization(mock.url).vdoc);
    }
  });

  it('the same person signing in again, or losing access, keeps their saved invoices shown, VDoc signed out too (1.100)', async () => {
    setVdocSettings(mockOrganization(mock.url, { invoices: true }).vdoc);
    try {
      const { talentia, vdoc, live, shown, signIn } = await sharedProfile({ vdocSignedIn: false });
      const still = async (why) => assert.deepEqual(amounts((await vdoc.savedPayments())?.rows ?? []).sort((a, b) => a - b), [25, 100], why);
      talentia.setState({ status: 'expired' });
      await still('expired');
      await signIn('ada', { access: false });
      await still('no access');
      // An ID Talentia does not give says nothing.
      await signIn('ada', { access: false, id: '' });
      await still('no ID');
      await signIn('ada', { id: 'ADA' });
      await still('connected again');
      assert.deepEqual([talentia.persons, shown, live.reads], [0, [], 0]);
      // Named again after a read without an ID: another one is still told apart.
      await signIn('ada', { access: false, id: '' });
      await signIn('bob', { access: false });
      assert.equal(await vdoc.savedPayments(), null);
    } finally {
      setVdocSettings(mockOrganization(mock.url).vdoc);
    }
  });

  it('a page shown before the person is known says so when the read made for them fails, with only their saved invoices (1.100)', async () => {
    setVdocSettings(mockOrganization(mock.url, { invoices: true }).vdoc);
    try {
      const signedInElsewhere = memoryLedger();
      await Object.assign(new VdocService({ baseUrl: mock.url, known: memoryKnown(), ledger: signedInElsewhere, owner: () => ADA }), { readInvoices: async () => readOf(70) }).readPayments();
      for (const [ledger, left] of [[memoryLedger(), null], [signedInElsewhere, [70]]]) {
        const talentia = Object.assign(new EventTarget(), { state: { status: 'connecting' } });
        const vdoc = new VdocService({
          baseUrl: mock.url, known: memoryKnown(), ledger, fetchImpl: async () => signInPage(), owner: () => (talentia.state.requester ? ADA : { key: '', name: '' }),
        });
        let reads = 0;
        vdoc.readInvoices = async () => (++reads === 1 ? readOf(100) : vdoc.answer('/vdoc/navigation/sql', {}, 'VDoc invoices'));
        const shown = [];
        const page = createPayments({ vdoc, service: talentia }, (state) => shown.push([state.status, state.rows && amounts(state.rows)]));
        const loaded = page.load();
        while (shown.length < 2) await new Promise((resolve) => { setTimeout(resolve, 1); });
        talentia.state = { status: 'connected', requester: 'ADA' };
        talentia.dispatchEvent(new Event('state'));
        await loaded;
        assert.deepEqual(shown, [['reading', null], ['ok', [100]], ['signed_out', left]]);
      }
    } finally {
      setVdocSettings(mockOrganization(mock.url).vdoc);
    }
  });

  // One invoices page over a VDoc that answers `res`, waiting for a Talentia that has not said who is there.
  function waitingPage(res, more = {}) {
    const talentia = Object.assign(new EventTarget(), { state: { status: 'connecting' } });
    const live = { listeners: 0, reads: 0 };
    for (const [method, n] of [['addEventListener', 1], ['removeEventListener', -1]]) {
      const own = talentia[method].bind(talentia);
      talentia[method] = (...args) => {
        live.listeners += n;
        own(...args);
      };
    }
    const vdoc = Object.assign(new EventTarget(), {
      personChanges: 0, someoneKnown: false, savedPayments: async () => null,
      readPayments: async () => {
        live.reads += 1;
        return res;
      },
    });
    const shown = [];
    const page = createPayments({ vdoc, service: talentia, ...more }, ({ status }) => shown.push(status));
    const settle = () => new Promise((resolve) => { setTimeout(resolve, 5); });
    return { talentia, vdoc, live, page, shown, settle };
  }

  it('closing an invoices page, or reading it again, ends the wait for Talentia of the load before (1.100)', async () => {
    for (const res of [{ status: 'ok', rows: [], known: false }, { status: 'signed_out' }]) {
      const { talentia, vdoc, live, page, shown, settle } = waitingPage(res);
      const usual = live.listeners;
      const first = page.load();
      await settle();
      assert.equal(live.listeners, usual + 1);
      const second = page.load();
      await settle();
      assert.equal(live.listeners, usual + 1, 'only the newer load waits');
      page.stop();
      assert.equal(live.listeners, 0);
      await Promise.all([first, second]);
      const before = [shown.length, live.reads];
      vdoc.someoneKnown = true;
      talentia.state = { status: 'connected', requester: 'ADA' };
      talentia.dispatchEvent(new Event('state'));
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
    const vdoc = new VdocService({ baseUrl: mock.url, fetchImpl, known });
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
    const vdoc = new VdocService({ baseUrl: mock.url, fetchImpl: list.fetchImpl, known: memoryKnown() });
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
    const vdoc = new VdocService({ baseUrl: mock.url, fetchImpl: tasks.fetchImpl, known: memoryKnown() });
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
    const vdoc = new VdocService({ baseUrl: mock.url, fetchImpl: filtered.fetchImpl, known: memoryKnown() });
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
    await new VdocService({ baseUrl: mock.url, fetchImpl: open.fetchImpl, known }).refresh({ poNumbers: Object.keys(followed()) });
    assert.equal(open.seen.pages, 1);
    assert.equal(open.seen.asked.filter((u) => u.includes('/edit-document/')).length, 8);
    const out = slowFetch(async (url) => (url.includes('/edit-document/') ? signInPage() : null));
    const vdoc = new VdocService({ baseUrl: mock.url, fetchImpl: out.fetchImpl, known: memoryKnown(followed()) });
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
      const other = new VdocService({ baseUrl: mock.url, fetchImpl: slow.fetchImpl, known: memoryKnown(followed()) });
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
    const serviceWith = (watch) => new VdocService({ baseUrl: mock.url, fetchImpl: watch.fetchImpl, known: memoryKnown() });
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
        const vdoc = new VdocService({ baseUrl: mock.url, fetchImpl, known: memoryKnown() });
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
