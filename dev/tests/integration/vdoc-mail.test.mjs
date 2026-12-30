// The e-mail to the supplier, sent from VDoc's own e-mail step (mock): whatever happens to the post, one confirmation
// posts it at most once, and only VDoc's order page says it went.
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { createCookieFetch } from '../helpers/cookie-fetch.mjs';
import { VdocService, pruneKnown } from '../../../extension/lib/vdoc/service.js';
import { VdocMail, UNSURE_MS, RECHECK_MS } from '../../../extension/lib/vdoc/mail.js';
import { inTurn } from '../../../extension/lib/vdoc/queue.js';
import { VDOC_STATES, MAIL_STEP } from '../../mock-talentia/vdoc.mjs';
import { setVdocSettings, vdocDocumentPath, vdocListPath } from '../../../extension/lib/vdoc/settings.js';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { demoOrders } from '../../../extension/lib/demo/scenario.js';

const PO = '96001';
const atMailStep = { state: VDOC_STATES.mail, step: MAIL_STEP, waitingFor: ['John DOE'] };
let mock;
let jar;
let vdoc;
let mail;
let marks;
let time;
let owner;
let company;
let waits;
let onPause;
// Requests to this path fail, as offline.
let offline;

function memoryKnown() {
  let data = {};
  return { get: async () => ({ ...data }), merge: async (updates, still = () => true) => { if (still()) data = pruneKnown({ ...data, ...updates }); } };
}

// Marks shared by the instances of one test, as by two tabs of one computer.
function memoryMarks() {
  const kept = new Map();
  return { kept, onSet: null, get: async (id) => kept.get(id) || null, async set(id, mark) { if (mark) kept.set(id, mark); else kept.delete(id); await this.onSet?.(mark); } };
}

const order = () => mock.state.orders[0];
const posts = (kind) => mock.state.requests.filter((r) => r.method === 'POST' && r.path === '/vdoc/navigation' && r.body.includes(`WID=WID_${kind}_`)).length;
const sendPosts = () => posts('S');
const allPosts = () => mock.state.requests.filter((r) => r.method === 'POST' && r.path === '/vdoc/navigation').length;
// The waits before VDoc's page is read again are not waited for: each is noted, and VDoc's turn must be free during it
// (this one would never come otherwise).
const pause = async (ms) => {
  waits.push(ms);
  await inTurn(() => {});
  onPause?.();
};
const newMail = () => new VdocMail({ vdoc, marks, now: () => time, pause });
const load = (options = {}) => mail.load(PO, { company, ...options });
// What the dialog sends: what load() gave, the contact and the texts as confirmed.
const draftOf = (ready, over = {}) => ({ ...ready, contact: ready.contacts[0], base: { subject: ready.subject, message: ready.message }, ...over });
const mailStep = (mode) => mock.setScenario({ vdocMail: mode });

describe('sending the PO e-mail from VDoc', () => {
  before(async () => {
    mock = await startMockTalentia({ autoSignedIn: true });
    setVdocSettings(mockOrganization(mock.url).vdoc);
  });
  after(() => {
    setVdocSettings(null);
    return mock.close();
  });
  beforeEach(async () => {
    mock.reset();
    mock.setScenario({ orders: [{ numeroEngagement: PO, statusEngagement: '0', vdoc: atMailStep }] });
    company = order().raw.fkSociete;
    jar = createCookieFetch();
    owner = { known: true, names: ['DOE John'], vdocName: '' };
    offline = '';
    const fetchImpl = (url, init) => (offline && String(url).includes(offline) ? Promise.reject(new TypeError('offline')) : jar.fetch(url, init));
    vdoc = new VdocService({ baseUrl: mock.url, owner: () => owner, fetchImpl, known: memoryKnown() });
    await vdoc.refresh({ poNumbers: [PO] });
    marks = memoryMarks();
    time = 1_000_000;
    waits = [];
    onPause = null;
    mail = newMail();
  });

  it('opens the step once, gives the contacts listed once each and the text VDoc writes, and posts nothing to send', async () => {
    const ready = await load();
    assert.equal(ready.status, 'ready');
    assert.deepEqual(ready.contacts.map((c) => [c.key, c.people]), [['1', 1], ['2', 2], ['5', 1]], 'no empty or repeated entry');
    assert.equal(ready.chosen, '', 'no contact chosen for the user');
    assert.match(ready.message, new RegExp(`N° ${PO}`));
    assert.ok(!ready.message.includes('\r'));
    assert.deepEqual(ready.files.map((f) => f.label), ['Commande', 'Devis retenus']);
    assert.equal(order().vdoc.state, "Commande en attente d'envoi par mail", 'VDoc shows it as waiting to be sent');
    assert.equal(posts('P'), 1);

    const again = await load({ prefer: 'Orders desk  /  orders@supplier.example.com' });
    assert.equal(again.chosen, '5');
    assert.equal(again.preferred, true);
    assert.equal(posts('P'), 1, 'resumed, not opened again');
    assert.equal(sendPosts(), 0);
  });

  it('sends once, with CRLF line breaks, the marker set before the post, and says what VDoc’s page shows', async () => {
    const ready = await load();
    let postedWhenMarked = null;
    marks.onSet = (mark) => { if (mark && postedWhenMarked === null) postedWhenMarked = sendPosts(); };
    const result = await mail.send(draftOf(ready, { contact: ready.contacts[2], subject: 'Order 96001', message: 'Hello,\nPO 96001 é\n\nJohn' }));
    assert.equal(result.status, 'sent');
    assert.equal(postedWhenMarked, 0);
    assert.equal(sendPosts(), 1);
    assert.equal(marks.kept.size, 0);
    assert.equal(result.sent.contact, ready.contacts[2].raw);
    assert.equal(result.sent.subject, 'Order 96001');
    assert.equal(result.sent.message, 'Hello,\nPO 96001 é\n\nJohn');
    const body = mock.state.requests.findLast((r) => r.body.includes('WID=WID_S_')).body;
    assert.match(decodeURIComponent(body.replace(/\+/g, ' ')), /Hello,\r\nPO 96001 é\r\n\r\nJohn/);
    const seen = await mail.viewSent(PO, { company });
    assert.equal(seen.status, 'sent');
    assert.equal(seen.sent.message, result.sent.message);
    assert.equal((await load()).status, 'sent', 'a sent PO opens what was sent');
    assert.equal(sendPosts(), 1);
  });

  it('a redirect that did not send: not sent once read again with the task still there, one post, and it can be sent again', async () => {
    const ready = await load();
    mailStep('not_sent');
    let checked = 0;
    assert.equal((await mail.send(draftOf(ready), { onCheck: () => { checked += 1; } })).status, 'not_sent');
    assert.deepEqual(waits, [...RECHECK_MS]);
    assert.equal(checked, 2);
    assert.equal(sendPosts(), 1);
    assert.equal(marks.kept.size, 0);
    mailStep(null);
    assert.equal((await mail.send(draftOf(ready))).status, 'sent');
    assert.equal(sendPosts(), 2);
  });

  for (const late of [1, 2]) {
    it(`VDoc’s page late by ${late} read(s) after the send: sent, one post`, async () => {
      const ready = await load();
      mock.setScenario({ vdocMailLate: late });
      assert.equal((await mail.send(draftOf(ready))).status, 'sent');
      assert.deepEqual(waits, RECHECK_MS.slice(0, late));
      assert.equal(sendPosts(), 1);
      assert.equal(marks.kept.size, 0);
    });
  }

  it('the page still waiting but the task gone: unknown, kept, and read again later', async () => {
    const ready = await load();
    mock.setScenario({ vdocMailLate: 4 });
    assert.equal((await mail.send(draftOf(ready))).status, 'unknown');
    assert.equal(marks.kept.size, 1);
    assert.equal((await mail.send(draftOf(ready))).status, 'unknown');
    assert.equal((await load()).status, 'sent', 'the page caught up');
    assert.equal(marks.kept.size, 0);
    assert.equal(sendPosts(), 1);
  });

  it('a task list that cannot be read after the waits: unknown, kept', async () => {
    const ready = await load();
    mailStep('not_sent');
    onPause = () => { offline = vdocListPath(); };
    assert.equal((await mail.send(draftOf(ready))).status, 'unknown');
    assert.equal(marks.kept.size, 1);
    offline = '';
    onPause = null;
    assert.equal((await mail.check(PO, { company, docId: ready.docId })).status, 'not_sent');
    assert.equal(sendPosts(), 1);
  });

  it('no answer, long ago, the page still waiting but the task gone: still unknown', async () => {
    const ready = await load();
    mailStep('dropped');
    await mail.send(draftOf(ready));
    order().vdoc = { ...order().vdoc, waitingFor: ['Jane ROE'] };
    time += UNSURE_MS;
    assert.equal((await mail.check(PO, { company, docId: ready.docId })).status, 'unknown');
    assert.equal(marks.kept.size, 1);
    assert.deepEqual(waits, []);
    assert.equal(sendPosts(), 1);
  });

  it('no answer after VDoc sent it: its page says sent, one post', async () => {
    const ready = await load();
    mailStep('lost');
    assert.equal((await mail.send(draftOf(ready))).status, 'sent');
    assert.equal(sendPosts(), 1);
  });

  it('no answer and nothing shown sent: unknown, blocked until a read gives the state, never posted again', async () => {
    const ready = await load();
    mailStep('dropped');
    const result = await mail.send(draftOf(ready));
    assert.equal(result.status, 'unknown');
    assert.equal(result.until, time + UNSURE_MS);
    mailStep(null);
    assert.equal((await mail.send(draftOf(ready))).status, 'unknown');
    assert.equal((await newMail().send(draftOf(ready))).status, 'unknown', 'another tab');
    assert.equal((await mail.check(PO, { company, docId: ready.docId })).status, 'unknown');
    assert.equal((await load()).status, 'unknown');
    assert.equal(sendPosts(), 1);
    time += UNSURE_MS;
    assert.equal((await mail.check(PO, { company, docId: ready.docId })).status, 'not_sent');
    assert.equal(marks.kept.size, 0);
    const later = await load();
    assert.equal(later.status, 'ready');
    assert.equal(sendPosts(), 1);
  });

  it('an earlier try VDoc’s page shows unsent is said when the step is loaded again', async () => {
    const ready = await load();
    mailStep('dropped');
    await mail.send(draftOf(ready));
    mailStep(null);
    time += UNSURE_MS;
    const later = await load();
    assert.equal(later.status, 'ready');
    assert.equal(later.lastNotSent, true);
  });

  it('signed out at the send: unknown, then what VDoc’s page says once signed in again', async () => {
    const ready = await load();
    mailStep('expired');
    const result = await mail.send(draftOf(ready));
    assert.equal(result.status, 'unknown');
    assert.equal(sendPosts(), 1);
    assert.equal((await mail.send(draftOf(ready))).status, 'unknown');
    assert.equal(sendPosts(), 1);
  });

  it('signed out before the send: nothing is posted', async () => {
    const ready = await load();
    mock.expire('vdoc');
    const before = allPosts();
    assert.equal((await mail.send(draftOf(ready))).status, 'signed_out');
    assert.equal(allPosts(), before);
    assert.equal(marks.kept.size, 0);
  });

  it('two confirmations at once, in one tab or two, post once', async () => {
    const ready = await load();
    const results = await Promise.all([mail.send(draftOf(ready)), mail.send(draftOf(ready)), newMail().send(draftOf(ready))]);
    assert.deepEqual(results.map((r) => r.status).sort(), ['busy', 'busy', 'sent']);
    assert.equal(sendPosts(), 1);
  });

  it('a screen opened elsewhere before the post (stale transaction): not sent, one post', async () => {
    const ready = await load();
    marks.onSet = async (mark) => {
      if (mark && !mark.answered) await jar.fetch(`${mock.url}${vdocDocumentPath(ready.docId)}?activity=${ready.activity}`);
    };
    assert.equal((await mail.send(draftOf(ready))).status, 'not_sent');
    assert.equal(sendPosts(), 1);
  });

  it('a contact VDoc does not take, or no longer lists, posts no send', async () => {
    mailStep('refused');
    assert.equal((await load()).status, 'no_contact');
    mailStep(null);
    const ready = await load();
    mailStep('refused');
    assert.equal((await mail.send(draftOf(ready))).status, 'no_contact');
    mailStep(null);
    const gone = await mail.send(draftOf(ready, { contact: { key: '9', raw: 'Gone / gone@supplier.example.com' } }));
    assert.deepEqual([gone.status, gone.what], ['changed', 'contact']);
    assert.equal(sendPosts(), 0);
    assert.equal(marks.kept.size, 0);
  });

  it('VDoc’s own text or attachments changed since they were shown: said, nothing posted', async () => {
    const ready = await load();
    const text = await mail.send(draftOf(ready, { base: { subject: ready.subject, message: `${ready.message}x` } }));
    assert.deepEqual([text.status, text.what], ['changed', 'text']);
    const files = await mail.send(draftOf(ready, { files: [] }));
    assert.deepEqual([files.status, files.what], ['changed', 'files']);
    assert.equal(sendPosts(), 0);
    assert.equal(marks.kept.size, 0);
  });

  it('sent from VDoc meanwhile: said, nothing posted', async () => {
    const ready = await load();
    order().vdoc = { ...atMailStep, state: VDOC_STATES.sent, step: 'Terminé', waitingFor: [] };
    assert.equal((await mail.send(draftOf(ready))).status, 'sent_elsewhere');
    assert.equal(sendPosts(), 0);
  });

  it('the demo’s PO at the e-mail step can be read and sent (the demo posts nothing outside its page)', async () => {
    mock.reset();
    mock.setScenario({ orders: demoOrders() });
    const po = mock.state.orders.find((o) => o.raw.numeroEngagement === '95986');
    await vdoc.refresh({ poNumbers: ['95986'] });
    const ready = await mail.load('95986', { company: po.raw.fkSociete });
    assert.equal(ready.status, 'ready');
    assert.deepEqual(ready.contacts.map((c) => c.people), [1, 2]);
    assert.equal((await mail.send(draftOf(ready, { po: '95986' }))).status, 'sent');
    assert.equal(sendPosts(), 1);
  });

  it('only for the person whose turn it is', async () => {
    order().vdoc = { ...atMailStep, waitingFor: ['Jane ROE'] };
    assert.equal((await load()).status, 'no_task');
    order().vdoc = atMailStep;
    owner = { known: true, names: ['ROE Jane'], vdocName: '' };
    assert.equal((await load()).status, 'other_user');
    assert.equal(allPosts(), 0);
  });

  it('a send that finds somebody else posts nothing, and its answer is what “This is me” confirms', async () => {
    const ready = await load();
    owner = { known: true, names: ['ROE Jane'], vdocName: '' };
    const posted = allPosts();
    const res = await mail.send(draftOf(ready));
    assert.equal(res.status, 'other_user');
    assert.equal(allPosts(), posted);
    assert.equal(await vdoc.thatIsMe(res.otherUser), true);
  });
});
