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

async function connected(t, orders, scenario = {}) {
  const mock = await startMockTalentia({ autoSignedIn: true, orders, ...scenario });
  t.after(() => mock.close());
  const service = new TalentiaService({ baseUrl: mock.url });
  assert.equal((await service.connect()).status, 'connected');
  await service.receptionLoad;
  await service.closedLoad;
  const store = memoryStore();
  const links = createLinks({ service, store, me: () => ({ login: 'jdoe', name: 'John DOE' }) });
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
