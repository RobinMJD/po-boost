// The e-mail to the supplier, sent from VDoc's own e-mail step (mock): whatever happens to the post, one confirmation
// posts it at most once, and only VDoc's order page says it went.
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { createCookieFetch } from '../helpers/cookie-fetch.mjs';
import { VdocService, pruneKnown } from '../../../extension/lib/vdoc/service.js';
import { VdocMail, RECHECK_MS } from '../../../extension/lib/vdoc/mail.js';
import { unescapeHtml } from '../../../extension/lib/vdoc/mail-parse.js';
import { escapeHtml } from '../../../extension/lib/demo/fixtures.js';
import { inTurn } from '../../../extension/lib/vdoc/queue.js';
import { VDOC_STATES, MAIL_STEP } from '../../mock-talentia/vdoc.mjs';
import { setVdocSettings, vdocDocumentPath, vdocListPath } from '../../../extension/lib/vdoc/settings.js';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { demoOrders } from '../../../extension/lib/demo/scenario.js';

// The storage the page's own gate reads (lib/data-owner.js requestGate): requests go through it, as in the page.
let stored = {};
globalThis.chrome = { storage: { local: {
  async get(keys) { return structuredClone(Object.fromEntries([keys].flat().filter((k) => k in stored).map((k) => [k, stored[k]]))); },
  async set(values) { stored = { ...stored, ...structuredClone(values) }; },
} } };
const store = await import('../../../extension/lib/store.js');
const { requestGate } = await import('../../../extension/lib/data-owner.js');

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
// Told of each request before it leaves; `rewrite` changes what an answer says, as a VDoc page out of the ordinary.
let onFetch;
// The same, before it waits for its turn to leave.
let onAsk;
let rewrite;
// What PO Boost keeps is no longer the same once this changes (data reset, locked, another person's).
let generation;
const SEND_ENTRY = { decision: 'Envoyer le mail', by: 'John DOE', at: '30/12/2026 10:00', as: 'Utilisateur' };

function memoryKnown() {
  let data = {};
  return { get: async () => ({ ...data }), merge: async (updates, still = () => true) => { if (still()) data = pruneKnown({ ...data, ...updates }); } };
}

// Marks shared by the instances of one test, as by two tabs of one computer.
function memoryMarks() {
  const kept = new Map();
  return { kept, onSet: null, get: async (id) => kept.get(id) || null, async set(id, mark) { if (mark) kept.set(id, mark); else kept.delete(id); await this.onSet?.(mark); } };
}

// `change` applied to VDoc's page, or to the markup its answer to a post holds.
const onPage = (change) => (text) => (text.includes('<ajax-html')
  ? text.replace(/(<ajax-html\b[^<>]*>)([\s\S]*)(<\/ajax-html>)/, (all, open, inner, close) => `${open}${escapeHtml(change(unescapeHtml(inner)))}${close}`) : change(text));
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
const newMail = () => new VdocMail({ vdoc, marks, data: () => generation, now: () => time, pause });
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
    onFetch = null;
    onAsk = null;
    stored = {};
    rewrite = null;
    generation = '';
    const fetchImpl = async (url, init) => {
      if (offline && String(url).includes(offline)) throw new TypeError('offline');
      onFetch?.(String(url), init);
      const res = await jar.fetch(url, init);
      if (!rewrite) return res;
      const text = await res.text();
      return new Response([204, 304].includes(res.status) ? null : rewrite(text, String(url), init), { status: res.status, headers: res.headers });
    };
    const gate = requestGate(fetchImpl, (kept) => { if (kept) owner = { ...owner, vdocName: kept.vdocName }; });
    const ask = (url, init) => { onAsk?.(String(url), init); return gate.fetch(url, init); };
    vdoc = new VdocService({ baseUrl: mock.url, owner: () => owner, fetchImpl: ask, known: memoryKnown() });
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

  for (const mode of ['not_sent', 'dropped']) {
    it(`${mode === 'dropped' ? 'no answer' : 'an answer'} and nothing shown sent: can’t tell, never posted again, settled once VDoc shows the send`, async () => {
      const ready = await load();
      mailStep(mode);
      let checked = 0;
      assert.equal((await mail.send(draftOf(ready), { onCheck: () => { checked += 1; } })).status, 'unknown');
      assert.deepEqual(waits, [...RECHECK_MS]);
      assert.equal(checked, RECHECK_MS.length);
      mailStep(null);
      time += 24 * 3600 * 1000;
      // The task still listed and the page still waiting prove nothing, however long after.
      assert.equal((await mail.send(draftOf(ready))).status, 'unknown');
      assert.equal((await newMail().send(draftOf(ready))).status, 'unknown', 'another tab');
      assert.equal((await mail.check(PO, { company, docId: ready.docId })).status, 'unknown');
      assert.equal((await load()).status, 'unknown');
      assert.equal(marks.kept.size, 1);
      assert.equal(sendPosts(), 1);
      // A send in the history is proof, even while the page still shows the PO waiting.
      order().vdoc = { ...order().vdoc, history: [SEND_ENTRY] };
      assert.equal((await mail.check(PO, { company, docId: ready.docId })).status, 'sent');
      assert.equal(marks.kept.size, 0);
      assert.equal((await load()).status, 'already_sent');
      assert.equal(sendPosts(), 1);
    });
  }

  it('a send already in the history of a PO still waiting: said, not offered, nothing posted', async () => {
    order().vdoc = { ...atMailStep, history: [SEND_ENTRY] };
    assert.equal((await load()).status, 'already_sent');
    assert.equal(allPosts(), 0);
    order().vdoc = atMailStep;
    const ready = await load();
    order().vdoc = { ...order().vdoc, history: [SEND_ENTRY] };
    const posted = allPosts();
    assert.equal((await mail.send(draftOf(ready))).status, 'already_sent');
    assert.equal(allPosts(), posted);
    assert.equal(marks.kept.size, 0);
  });

  it('only the exact action of the history is a send: a decision that merely holds its words is not', async () => {
    const other = { ...SEND_ENTRY, decision: 'Ne pas envoyer le mail' };
    order().vdoc = { ...atMailStep, history: [other] };
    const ready = await load();
    assert.equal(ready.status, 'ready', 'it does not stop a send');
    assert.equal((await mail.viewSent(PO, { company })).status, 'not_sent_yet');
    mailStep('not_sent');
    const result = await mail.send(draftOf(ready));
    assert.deepEqual([result.status, 'sent' in result], ['unknown', false], 'nor prove one');
    assert.equal((await mail.check(PO, { company, docId: ready.docId })).status, 'unknown');
    assert.equal(marks.kept.size, 1);
    order().vdoc = { ...order().vdoc, history: [other, { ...SEND_ENTRY, decision: ' ENVOYER  le mail ' }] };
    assert.equal((await mail.check(PO, { company, docId: ready.docId })).status, 'sent', 'case and spaces aside');
    assert.equal(marks.kept.size, 0);
    assert.equal(sendPosts(), 1);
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

  it('the page late past every wait: unknown, kept, and sent once it catches up', async () => {
    const ready = await load();
    mock.setScenario({ vdocMailLate: 4 });
    assert.equal((await mail.send(draftOf(ready))).status, 'unknown');
    assert.equal(marks.kept.size, 1);
    assert.equal((await mail.send(draftOf(ready))).status, 'unknown');
    assert.equal((await load()).status, 'sent', 'the page caught up');
    assert.equal(marks.kept.size, 0);
    assert.equal(sendPosts(), 1);
  });

  it('a page that cannot be read after the waits: unknown, kept', async () => {
    const ready = await load();
    mock.setScenario({ vdocMailLate: 1 });
    onPause = () => { offline = vdocDocumentPath(ready.docId); };
    assert.equal((await mail.send(draftOf(ready))).status, 'unknown');
    assert.equal(marks.kept.size, 1);
    offline = '';
    onPause = null;
    assert.equal((await mail.check(PO, { company, docId: ready.docId })).status, 'sent');
    assert.equal(sendPosts(), 1);
  });

  it('who or what is kept changing while the send is read again: can’t tell, the marker left to the sender', async () => {
    const ready = await load();
    mock.setScenario({ vdocMailLate: 1 });
    onPause = () => { generation = 'reset'; };
    const result = await mail.send(draftOf(ready));
    assert.deepEqual([result.status, result.changed, 'sent' in result], ['unknown', true, false]);
    assert.equal(marks.kept.size, 1);
    onPause = null;
    // Another account never settles it, however often it asks, and gets nothing of the e-mail.
    mock.setScenario({ vdocUser: 'Jane ROE' });
    for (const ask of ['check', 'check', 'viewSent', 'load']) {
      const got = await mail[ask](PO, { company, docId: ready.docId });
      assert.notEqual(got.status, 'sent', ask);
      assert.equal(got.sent, undefined, ask);
      assert.equal(marks.kept.size, 1, ask);
    }
    // The sender's: the read that finds them back says nothing, the next one settles it.
    mock.setScenario({ vdocUser: undefined });
    assert.equal((await mail.check(PO, { company, docId: ready.docId })).changed, true);
    const settled = await mail.check(PO, { company, docId: ready.docId });
    assert.equal(settled.status, 'sent');
    assert.equal(mail.isOwn(settled.who), true);
    assert.equal(marks.kept.size, 0);
    assert.equal(sendPosts(), 1);
  });

  it('a send kept for another owner or VDoc user is not settled or shown, even in the owner’s own session', async () => {
    owner = { ...owner, id: 'owner-1' };
    const ready = await load();
    assert.equal((await mail.send(draftOf(ready))).status, 'sent');
    for (const over of [{ owner: 'somebody-else' }, { user: 'Jane ROE' }, { owner: '' }, { user: '' }]) {
      marks.kept.set(ready.docId, { at: 1, owner: owner.id, user: 'DOE John', ...over });
      for (const ask of ['check', 'check', 'viewSent', 'load']) {
        const got = await mail[ask](PO, { company, docId: ready.docId });
        assert.deepEqual([got.status, got.sent], ['unknown', undefined], `${ask} ${JSON.stringify(over)}`);
      }
      assert.equal(marks.kept.size, 1);
    }
    marks.kept.set(ready.docId, { at: 1, owner: owner.id, user: 'DOE John' });
    assert.equal((await mail.viewSent(PO, { company, docId: ready.docId })).status, 'sent');
    assert.equal(marks.kept.size, 0);
  });

  it('a sent e-mail is given only to a session known to be the owner’s', async () => {
    const ready = await load();
    assert.equal((await mail.send(draftOf(ready))).status, 'sent');
    const mine = owner;
    // Whose data this browser keeps is not known: neither is whose session it is.
    owner = { ...mine, known: false, names: [] };
    for (const [ask, status] of [['check', 'unknown'], ['viewSent', 'unknown_user'], ['load', 'unknown_user']]) {
      const got = await mail[ask](PO, { company, docId: ready.docId });
      assert.deepEqual([got.status, got.sent], [status, undefined], ask);
    }
    owner = mine;
    assert.ok((await mail.viewSent(PO, { company, docId: ready.docId })).sent.message);
    mock.setScenario({ vdocUser: 'Jane ROE' });
    for (let i = 0; i < 2; i += 1) {
      const got = await mail.viewSent(PO, { company, docId: ready.docId });
      assert.notEqual(got.status, 'sent');
      assert.equal(got.sent, undefined);
    }
  });

  // Another tab's "This is me" gives the owner another name in VDoc: this tab's session is then somebody else's.
  describe('VDoc’s session no longer the owner’s', () => {
    const renamed = () => { owner = { ...owner, vdocName: 'Jane ROE' }; };
    // Written alone, as confirmVdocName does, while the request waits: this tab told of it already, or not yet.
    const whileWaiting = (told) => store.alone(async (area) => {
      await new Promise((resolve) => { setTimeout(resolve, 5); });
      if (told) renamed();
      else await area.set({ [store.KEYS.dataOwner]: { vdocName: 'Jane ROE' } });
    });
    const isPost = (init) => init?.method === 'POST';

    it('while the send is marked, or waits to leave: nothing posted, no marker, and why', async () => {
      const mine = owner;
      const ready = await load();
      for (const [what, change] of [['marked', renamed], ['waits, told', () => { whileWaiting(true); }], ['waits, not told yet', () => { whileWaiting(false); }]]) {
        marks.onSet = (mark) => { if (mark) change(); };
        const res = await mail.send(draftOf(ready));
        assert.deepEqual([res.status, res.otherUser?.user], ['other_user', 'John DOE'], what);
        assert.equal(sendPosts(), 0, what);
        assert.equal(marks.kept.size, 0, what);
        owner = mine;
        stored = {};
      }
      marks.onSet = (mark) => { if (mark) owner = { ...mine, known: false, names: [] }; };
      assert.equal((await mail.send(draftOf(ready))).status, 'unknown_user');
      assert.deepEqual([sendPosts(), marks.kept.size], [0, 0]);
      marks.onSet = null;
      owner = mine;
      assert.equal((await mail.send(draftOf(ready))).status, 'sent');
      assert.equal(sendPosts(), 1);
    });

    it('before the send is marked: refused then already', async () => {
      const ready = await load();
      onFetch = (url) => { if (url.includes(vdocListPath())) renamed(); };
      const posted = allPosts();
      let marked = 0;
      marks.onSet = () => { marked += 1; };
      assert.equal((await mail.send(draftOf(ready))).status, 'other_user');
      assert.deepEqual([allPosts(), marked], [posted, 0]);
    });

    it('as the step is opened, or a contact chosen: that post does not leave either', async () => {
      const mine = owner;
      for (const [nth, told] of [[1, true], [1, false], [2, true], [2, false]]) {
        owner = mine;
        stored = {};
        order().vdoc = { ...atMailStep };
        order().vdocMail = undefined;
        let asked = 0;
        const before = allPosts();
        onAsk = (url, init) => { if (isPost(init) && (asked += 1) === nth) whileWaiting(told); };
        const res = await load();
        assert.deepEqual([res.status, res.contacts], ['other_user', undefined], `${nth} ${told}`);
        assert.equal(allPosts() - before, nth - 1, `${nth} ${told}`);
      }
    });
  });

  it('who or what is kept changing before the post, or while the step is read: nothing posted or shown', async () => {
    const ready = await load();
    marks.onSet = (mark) => { if (mark) generation = 'reset'; };
    assert.equal((await mail.send(draftOf(ready))).status, 'who_changed');
    assert.equal(sendPosts(), 0);
    assert.equal(marks.kept.size, 0);
    marks.onSet = null;
    const posted = allPosts();
    assert.equal((await mail.send(draftOf(ready))).status, 'who_changed', 'what was shown belongs to who it was shown to');
    assert.equal(allPosts(), posted);
    onFetch = (url) => { if (url.includes(vdocDocumentPath(ready.docId)) && url.includes('activity=')) generation = 'locked'; };
    const res = await load();
    assert.equal(res.status, 'who_changed');
    assert.equal(res.contacts, undefined);
  });

  it('the task read again before posting: two for this order or another one stop the send', async () => {
    const ready = await load();
    const posted = allPosts();
    assert.equal((await mail.send(draftOf(ready, { activity: '1' }))).what, 'task');
    rewrite = (text, url) => (url.includes(vdocListPath()) ? text.replace(/<tr id="" class="">[\s\S]*?<\/tr>/, (row) => row + row.replace(/activity=\d+/g, 'activity=1')) : text);
    assert.equal((await mail.send(draftOf(ready))).status, 'unexpected');
    assert.equal(allPosts(), posted);
  });

  it('a page or screen that is not surely this PO’s stops the send', async () => {
    const ready = await load();
    assert.equal((await mail.send(draftOf(ready, { company: '999' }))).status, 'unexpected', 'another company');
    order().vdocMail = { subject: 'Order', message: 'Hello' };
    assert.equal((await mail.send(draftOf(ready))).status, 'unexpected', 'no PO number in VDoc’s own text');
    order().vdocMail = undefined;
    const forms = (text) => text.replace(/<form\b[^<>]*\bname\s*=\s*"FRM_[\s\S]*?<\/form>/i, '$&$&');
    rewrite = (text, url) => (url.includes(vdocDocumentPath(ready.docId)) && url.includes('activity=') ? forms(text) : text);
    assert.equal((await mail.send(draftOf(ready))).status, 'unexpected', 'two forms');
    assert.equal(sendPosts(), 0);
    assert.equal(marks.kept.size, 0);
  });

  it('attachments VDoc does not show readably: not offered from here, never said to be none', async () => {
    order().vdocMail = { quotes: null };
    assert.equal((await load()).status, 'files_unreadable');
    order().vdocMail = { quotes: [{ fileName: `${'a'.repeat(260)}-1.pdf`, size: 100 }] };
    const ready = await load();
    assert.equal(ready.status, 'ready');
    order().vdocMail = { quotes: [{ fileName: `${'a'.repeat(260)}-2.pdf`, size: 100 }] };
    assert.equal((await mail.send(draftOf(ready))).what, 'files', 'the full name counts');
    order().vdocMail = { quotes: [{ fileName: `${'a'.repeat(260)}-1.pdf`, size: 101 }] };
    assert.equal((await mail.send(draftOf(ready))).what, 'files', 'the size counts');
    assert.equal(sendPosts(), 0);
  });

  it('a contact entry is split on its one " / " only, and shown whole when it cannot be read for sure', async () => {
    const entries = {
      1: ['A/B Sales / sales/eu@supplier.example.com', 'A/B Sales', ['sales/eu@supplier.example.com'], 1],
      2: ['Ann; Bob / ann@supplier.example.com;bob/2@supplier.example.com', 'Ann; Bob', ['ann@supplier.example.com', 'bob/2@supplier.example.com'], 2],
      // Read as a whole: which part is the address, or whom it goes to, is not sure.
      3: ['North / South / desk@supplier.example.com', null, [], 1],
      4: ['Desk/desk@supplier.example.com', null, [], 1],
      5: ['Desk / not an address', null, [], 1],
      6: ['Desk / one@supplier.example.com two@supplier.example.com', null, [], 2],
      7: ['Desk / one@supplier.example.com, two@supplier.example.com', null, [], 2],
      8: ['R&amp;D / rd@supplier.example.com', null, [], 1],
      9: ['desk@supplier.example.com', null, [], 1],
    };
    order().vdocMail = { contacts: Object.fromEntries(Object.entries(entries).map(([key, [raw]]) => [key, raw])) };
    const ready = await load();
    assert.equal(ready.contacts.length, Object.keys(entries).length);
    for (const c of ready.contacts) {
      const [raw, name, emails, people] = entries[c.key];
      assert.deepEqual([c.raw, c.name, c.emails, c.people], [raw, name ?? raw, emails, people]);
    }
    const contact = ready.contacts[1];
    assert.equal((await mail.send(draftOf(ready, { contact }))).status, 'sent');
    const { body } = mock.state.requests.findLast((r) => r.body.includes('WID=WID_S_'));
    assert.equal(new URLSearchParams(body).get('VDP10_text'), contact.raw, 'posted as shown');
  });

  it('a contact VDoc now writes otherwise, or lists under another key once chosen, is not sent to', async () => {
    const ready = await load();
    order().vdocMail = { contacts: { 1: 'Sales team / SALES@supplier.example.com' } };
    const other = await mail.send(draftOf(ready));
    assert.deepEqual([other.status, other.what], ['changed', 'contact']);
    order().vdocMail = undefined;
    onFetch = (url, init) => {
      if (String(init?.body || '').includes('VDP10_key=1')) order().vdocMail = { contacts: { 1: 'Somebody else / else@supplier.example.com', 2: 'Sales team / sales@supplier.example.com' } };
    };
    // The answer keeps the key, which now stands for somebody else.
    const answer = onPage((text) => text.replace('name="VDP10_key" value=""', 'name="VDP10_key" value="1"').replace(/(name="VDP12"[^>]*>\n)(?=<)/, `$1Order ${PO}`));
    rewrite = (text) => (text.includes('<ajax-html') ? answer(text) : text);
    const moved = await mail.send(draftOf(ready));
    assert.deepEqual([moved.status, moved.what], ['changed', 'contact']);
    assert.equal(sendPosts(), 0);
    assert.equal(marks.kept.size, 0);
  });

  it('every attachment widget of the form counts, wherever it is; what the page only shows never does', async () => {
    const ready = await load();
    const names = (r) => r.files.map((f) => [f.label, f.names]);
    assert.deepEqual(names(ready), [['Commande', [`CDE_${PO}.pdf`]], ['Devis retenus', ['Quote.pdf']]], 'not the documents only shown');
    // The quotes' widget, with its label, before the contact.
    const moved = (text) => {
      const [widget] = /<label for="VDP14">[\s\S]*?<\/div>/.exec(text) || [];
      return widget ? text.replace(widget, '').replace('<div data-vdp-sysname="CONTACT_FOU"', (at) => `${widget}${at}`) : text;
    };
    rewrite = onPage(moved);
    const early = await load();
    assert.deepEqual(names(early), [['Devis retenus', ['Quote.pdf']], ['Commande', [`CDE_${PO}.pdf`]]]);
    order().vdocMail = { quotes: [{ fileName: 'Another.pdf', size: 8192 }] };
    const changed = await mail.send(draftOf(early));
    assert.deepEqual([changed.status, changed.what], ['changed', 'files']);
    order().vdocMail = { quotes: null };
    assert.equal((await load()).status, 'files_unreadable');
    order().vdocMail = { quotes: [] };
    assert.deepEqual(names(await load()), [['Devis retenus', []], ['Commande', [`CDE_${PO}.pdf`]]], 'one may be empty');
    assert.equal(sendPosts(), 0);
  });

  it('attachments that are not all accounted for: not offered from here, and not sent', async () => {
    const ready = await load();
    const extra = (conf) => (text) => text.replace('new FileInputComponent(', (at) => `new FileInputComponent(${conf});${at}`);
    const cases = {
      'no widget at all': (text) => text.replaceAll('widget vui-file-upload"', 'widget"'),
      'no widget, and nothing set up': (text) => text.replaceAll('widget vui-file-upload"', 'widget"').replace(/new FileInputComponent\([^;]*\);/g, ''),
      'a list of no widget of the form': extra('{"widgetId":"VDP99","files":[]}'),
      'a list that names no widget': extra('{"files":[]}'),
      'a list that cannot be read': extra("{widgetId:'VDP99',files:[]}"),
      'a list given otherwise': extra('conf'),
      'a widget without an id': (text) => text.replace(' id="VDP14"', ''),
      'the same widget set up twice': extra('{"widgetId":"VDP14","files":[]}'),
    };
    for (const [name, change] of Object.entries(cases)) {
      rewrite = onPage(change);
      assert.equal((await load()).status, 'files_unreadable', name);
      assert.equal((await mail.send(draftOf(ready))).status, 'files_unreadable', name);
    }
    assert.equal(sendPosts(), 0);
    assert.equal(marks.kept.size, 0);
  });

  it('VDoc’s text for another contact is read when asked, and is what that send is compared with', async () => {
    order().vdocMail = { messages: { 1: `Hello sales, PO ${PO}`, 5: `Hello desk, PO ${PO}` } };
    const ready = await load();
    assert.deepEqual([ready.textFor, ready.message], ['1', `Hello sales, PO ${PO}`]);
    const contact = ready.contacts[2];
    const text = await mail.contactText(ready, contact);
    assert.deepEqual([text.status, text.message], ['ready', `Hello desk, PO ${PO}`]);
    const result = await mail.send(draftOf(ready, { contact, base: { subject: text.subject, message: text.message }, message: `Hi desk, PO ${PO}` }));
    assert.equal(result.status, 'sent');
    assert.equal(result.sent.message, `Hi desk, PO ${PO}`);
    assert.equal(sendPosts(), 1);
  });

  it('the e-mail’s fields are not proof of a send, and a proved send without them says it is sent', async () => {
    order().vdoc = { ...atMailStep, state: VDOC_STATES.sent, step: 'Terminé', waitingFor: [] };
    rewrite = (text) => text.replaceAll(VDOC_STATES.sent, VDOC_STATES.mail).replaceAll('Envoyer le mail', 'Relire');
    const unproved = await mail.viewSent(PO, { company });
    assert.deepEqual([unproved.status, unproved.sent], ['not_sent_yet', null]);
    rewrite = null;
    order().vdoc = { ...atMailStep, history: [SEND_ENTRY] };
    const proved = await mail.viewSent(PO, { company });
    assert.deepEqual([proved.status, proved.sent], ['sent', null]);
  });

  it('no answer after VDoc sent it: its page says sent, one post', async () => {
    const ready = await load();
    mailStep('lost');
    assert.equal((await mail.send(draftOf(ready))).status, 'sent');
    assert.equal(sendPosts(), 1);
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

  it('a screen opened elsewhere before the post (stale transaction): can’t tell, one post', async () => {
    const ready = await load();
    marks.onSet = async (mark) => {
      if (mark) await jar.fetch(`${mock.url}${vdocDocumentPath(ready.docId)}?activity=${ready.activity}`);
    };
    assert.equal((await mail.send(draftOf(ready))).status, 'unknown');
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
