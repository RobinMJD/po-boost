// Linked POs in Talentia (1.70, lib/talentia/links.js) against the local mock: a link written on both POs as signed texts
// and read back; one side waiting in this browser while its PO is in approval, then written once approved; removed from
// both; Talentia refusing the text (no right) kept waiting; the owner text left alone.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { TalentiaService } from '../../../extension/lib/talentia/service.js';
import { createLinks } from '../../../extension/lib/talentia/links.js';
import { LINKS_TITLE, linkGraph, linkState } from '../../../extension/lib/po-links.js';

const KEYS = { linkCache: 'poLinkCache', linkPending: 'poLinkPending' };
function memoryStore() {
  const data = new Map();
  return {
    KEYS, data,
    async get(key, fallback) { return data.has(key) ? structuredClone(data.get(key)) : fallback; },
    async update(key, fn, fallback) {
      const next = fn(data.has(key) ? structuredClone(data.get(key)) : fallback);
      data.set(key, structuredClone(next));
      return next;
    },
  };
}
const approved = (n, fields = {}) => ({ numeroEngagement: n, statusEngagement: '2', montantReception: 0, montantEngage: 19440, lines: [{ quantite: 27, prixUnitaire: 720, montantHT: 19440 }], ...fields });

async function connected(t, orders, scenario = {}, events = null) {
  const mock = await startMockTalentia({ autoSignedIn: true, orders, ...scenario });
  t.after(() => mock.close());
  const service = new TalentiaService({ baseUrl: mock.url });
  assert.equal((await service.connect()).status, 'connected');
  await service.receptionLoad;
  await service.closedLoad;
  const store = memoryStore();
  const links = createLinks({ service, store, events, me: () => ({ login: 'jdoe', name: 'John DOE' }) });
  await links.load();
  return { mock, service, links, store };
}
const textsOf = (mock, po) => mock.state.orders.find((o) => o.raw.numeroEngagement === po).texts || [];
const linkText = (mock, po) => textsOf(mock, po).find((x) => x.name === LINKS_TITLE)?.textAttachment || null;
const ref = (number) => ({ company: '999001', number });

describe('linked POs in Talentia', () => {
  it('writes a link on both POs, read back verified; a second one on the same text; removed from both', async (t) => {
    const { mock, links } = await connected(t, [approved('97401'), approved('97402'), approved('97403')]);
    await links.link(ref('97401'), ref('97402'));
    await links.flush();
    assert.match(linkText(mock, '97401'), /^Précédente\(s\) \/ Previous : —\r\nSuivante\(s\) \/ Next : 97402\r\nDéfini par \/ Set by : John DOE \(jdoe\), \d{4}-\d{2}-\d{2}\r\n.+\r\n\[PO Boost links v1 · [\w-]{24}\]$/);
    assert.match(linkText(mock, '97402'), /^Précédente\(s\) \/ Previous : 97401\r\nSuivante\(s\) \/ Next : —\r\n/);
    assert.deepEqual(links.pending, {}, 'nothing left waiting');
    assert.deepEqual(linkState(links.graph.get('999001|97401>999001|97402')), { state: 'both' });
    // Split: 97401 followed by 97403 too, on the same text of 97401.
    await links.link(ref('97401'), ref('97403'));
    await links.flush();
    assert.equal(textsOf(mock, '97401').filter((x) => x.name === LINKS_TITLE).length, 1);
    assert.match(linkText(mock, '97401'), /Next : 97402, 97403\r\n/);
    // Removed: from both texts; a text left with no link deleted.
    await links.unlink(ref('97401'), ref('97402'));
    await links.flush();
    assert.match(linkText(mock, '97401'), /Next : 97403\r\n/);
    assert.equal(linkText(mock, '97402'), null);
    assert.equal(links.graph.has('999001|97401>999001|97402'), false);
    // A loop is refused.
    await assert.rejects(links.link(ref('97403'), ref('97401')), (e) => e.code === 'loop');
  });

  it('says when texts read again changed no link (the lists are not drawn again then), and each change made', async (t) => {
    const events = new EventTarget();
    const same = [];
    events.addEventListener('change', (e) => same.push(e.detail.same));
    const { service, links } = await connected(t, [approved('97406'), approved('97407'), approved('97408')], {}, events);
    assert.deepEqual(same, [false], 'the first one, what was kept loaded');
    const reread = async (po) => {
      same.length = 0;
      const order = service.orders.find((o) => o.number === po);
      await links.read(order, (await service.sharedNotes(order)).notes);
      return same;
    };
    assert.deepEqual(await reread('97408'), [true], 'no link in it');
    same.length = 0;
    await links.link(ref('97406'), ref('97407'));
    assert.equal(same[0], false, 'a link waiting');
    await links.flush();
    assert.deepEqual(await reread('97406'), [true], 'read again');
    same.length = 0;
    await links.unlink(ref('97406'), ref('97407'));
    assert.equal(same[0], false, 'its removal waiting');
    await links.flush();
    assert.deepEqual(await reread('97406'), [true]);
    // Changed in another tab.
    same.length = 0;
    const read = (next) => ({ '999001|97406': { record: { previous: [], next, by: null, on: '2026-12-01', noteId: '1', verified: true }, readAt: Date.now() } });
    links.follow({ [KEYS.linkCache]: { newValue: read([ref('97407')]) } });
    links.follow({ [KEYS.linkCache]: { newValue: read([ref('97407')]) } });
    links.follow({ [KEYS.linkCache]: { newValue: read([]) } });
    assert.deepEqual(same, [false, true, false]);
  });

  it('keeps the side of a PO in approval waiting, then writes it once Talentia lists it approved', async (t) => {
    const { mock, service, links } = await connected(t, [approved('97411'), approved('97412', { statusEngagement: '8' })]);
    await links.link(ref('97411'), ref('97412'));
    await links.flush();
    assert.match(linkText(mock, '97411'), /Next : 97412\r\n/);
    assert.equal(linkText(mock, '97412'), null, 'in approval: no texts yet');
    assert.deepEqual(Object.keys(links.pending), ['999001|97412']);
    assert.equal(linkState(links.graph.get('999001|97411>999001|97412')).state, 'pending');
    // Approved: listed among the POs to receive, written then.
    mock.state.orders.find((o) => o.raw.numeroEngagement === '97412').raw.statusEngagement = '2';
    await service.refreshOrders();
    await links.flush();
    assert.match(linkText(mock, '97412'), /Previous : 97411\r\n/);
    assert.deepEqual(links.pending, {});
    assert.deepEqual(linkState(links.graph.get('999001|97411>999001|97412')), { state: 'both' });
  });

  it('never replaces a links text someone added a line to without asking (1.98)', async (t) => {
    const { mock, links } = await connected(t, [approved('97431'), approved('97432'), approved('97433')]);
    await links.link(ref('97431'), ref('97432'));
    await links.flush();
    const kept = textsOf(mock, '97431').find((x) => x.name === LINKS_TITLE);
    kept.textAttachment += '\r\nAsk Jane';
    await links.link(ref('97431'), ref('97433'));
    await links.flush();
    assert.match(linkText(mock, '97431'), /Next : 97432\r\n[^]*Ask Jane$/);
    assert.equal(links.waiting(ref('97431')).error, 'byHand');
    const hand = links.byHand(ref('97431'));
    assert.deepEqual(hand.lines, ['Ask Jane']);
    assert.equal(await links.writeNow(ref('97431'), { accept: hand.text }), 'written');
    assert.match(linkText(mock, '97431'), /Next : 97432, 97433\r\n/);
    assert.deepEqual([links.pending, links.byHand(ref('97431'))], [{}, null]);
  });

  it('a write whose answer was lost is read again, never sent again by itself (1.98)', async (t) => {
    const { mock, links, service } = await connected(t, [approved('97441'), approved('97442')]);
    const save = service.saveSharedNote.bind(service);
    const sent = [];
    let lands = true;
    service.saveSharedNote = async (order, note) => {
      sent.push(order.number);
      if (lands) await save(order, note);
      throw Object.assign(new Error('no answer'), { outcome: 'unknown' });
    };
    lands = false;
    await links.link(ref('97441'), ref('97442'));
    await links.flush();
    await links.flush([ref('97441'), ref('97442')]);
    await links.flush();
    assert.deepEqual(sent, ['97441', '97442'], 'each sent once');
    assert.ok(links.waiting(ref('97441')).unknownAt > 0);
    assert.equal(linkText(mock, '97441'), null);
    // It had arrived after all: the next read says so, nothing sent.
    lands = true;
    assert.equal(await links.writeNow(ref('97441')), 'unknown');
    await links.flush([ref('97441')]);
    assert.deepEqual([links.waiting(ref('97441')), sent.length], [null, 3]);
    // The user asks for the other one.
    service.saveSharedNote = save;
    assert.equal(await links.writeNow(ref('97442')), 'written');
    assert.deepEqual(links.pending, {});
  });

  it('waiting for another Talentia, or made by someone else, are never written by themselves (1.98)', async (t) => {
    const { mock, service, store } = await connected(t, [approved('97431'), approved('97432'), approved('97433'), approved('97434')]);
    const item = (origin, login, at = 200) => ({ add: { previous: [ref('97401')], next: [] }, remove: { previous: [], next: [] }, by: { login, name: login }, at, ...(origin ? { origin } : {}) });
    store.data.set(KEYS.linkPending, {
      '999001|97431': item('https://other.example.test', 'jdoe'), '999001|97432': item(mock.url, 'asmith'), '999001|97433': item('', 'jdoe', 50), '999001|97434': item('', 'jdoe'),
    });
    const links = createLinks({ service, store, me: () => ({ login: 'jdoe', name: 'John DOE' }) });
    await links.load({ since: async () => 100 });
    assert.equal(links.waiting(ref('97431')), null, 'not shown on the PO with the same number here');
    await links.flush();
    await links.flush([ref('97431'), ref('97432'), ref('97433')]);
    assert.deepEqual(['97431', '97432', '97433'].map((n) => linkText(mock, n)), [null, null, null]);
    assert.match(linkText(mock, '97434'), /Previous : 97401\r\n/, 'from 1.97, made in this Talentia: written');
    assert.deepEqual(Object.keys(store.data.get(KEYS.linkPending)).sort(), ['999001|97431', '999001|97432', '999001|97433']);
    assert.equal(links.waitingFor(ref('97432')).login, 'asmith');
    assert.equal(links.waitingFor(ref('97433')), null);
  });

  it('keeps a side Talentia refuses waiting, says why, and leaves other texts alone', async (t) => {
    const { mock, links } = await connected(t, [approved('97421', { texts: [{ name: 'Delivery', text: 'Monday' }] }), approved('97422')], { textSave: 'denied' });
    await links.link(ref('97421'), ref('97422'));
    await links.flush();
    assert.equal(linkText(mock, '97421'), null);
    const waiting = links.waiting(ref('97421'));
    assert.ok(waiting.refusedAt > 0 && waiting.error, JSON.stringify(waiting));
    assert.deepEqual(textsOf(mock, '97421').map((x) => x.name), ['Delivery']);
    assert.equal(linkGraph({ cache: links.cache, pending: links.pending }).size, 1);
  });
});
