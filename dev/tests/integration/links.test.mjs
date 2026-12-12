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
const ref = (number) => ({ company: '100001', number });

describe('linked POs in Talentia', () => {
  it('writes a link on both POs, read back verified; a second one on the same text; removed from both', async (t) => {
    const { mock, links } = await connected(t, [approved('97401'), approved('97402'), approved('97403')]);
    await links.link(ref('97401'), ref('97402'));
    await links.flush();
    assert.match(linkText(mock, '97401'), /^Précédente\(s\) \/ Previous : —\r\nSuivante\(s\) \/ Next : 97402\r\nDéfini par \/ Set by : John DOE \(jdoe\), \d{4}-\d{2}-\d{2}\r\n.+\r\n\[PO Boost links v1 · [\w-]{24}\]$/);
    assert.match(linkText(mock, '97402'), /^Précédente\(s\) \/ Previous : 97401\r\nSuivante\(s\) \/ Next : —\r\n/);
    assert.deepEqual(links.pending, {}, 'nothing left waiting');
    assert.deepEqual(linkState(links.graph.get('100001|97401>100001|97402')), { state: 'both' });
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
    assert.equal(links.graph.has('100001|97401>100001|97402'), false);
    // A loop is refused.
    await assert.rejects(links.link(ref('97403'), ref('97401')), (e) => e.code === 'loop');
  });

  it('keeps the side of a PO in approval waiting, then writes it once Talentia lists it approved', async (t) => {
    const { mock, service, links } = await connected(t, [approved('97411'), approved('97412', { statusEngagement: '8' })]);
    await links.link(ref('97411'), ref('97412'));
    await links.flush();
    assert.match(linkText(mock, '97411'), /Next : 97412\r\n/);
    assert.equal(linkText(mock, '97412'), null, 'in approval: no texts yet');
    assert.deepEqual(Object.keys(links.pending), ['100001|97412']);
    assert.equal(linkState(links.graph.get('100001|97411>100001|97412')).state, 'pending');
    // Approved: listed among the POs to receive, written then.
    mock.state.orders.find((o) => o.raw.numeroEngagement === '97412').raw.statusEngagement = '2';
    await service.refreshOrders();
    await links.flush();
    assert.match(linkText(mock, '97412'), /Previous : 97411\r\n/);
    assert.deepEqual(links.pending, {});
    assert.deepEqual(linkState(links.graph.get('100001|97411>100001|97412')), { state: 'both' });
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
