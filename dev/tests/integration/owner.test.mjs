// PO owners in Talentia (1.66, lib/talentia/owners.js) against the local mock: an owner set writes one text of the PO
// through PO Boost's shared notes' own paths and is read back verified; changed, that text is changed; cleared, deleted;
// Talentia refusing it (no right) or holding no texts for the PO (in approval) offers keeping it in this browser only;
// the background scan reads the owners of the POs whose row says they have texts, in a window of its own.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { TalentiaService } from '../../../extension/lib/talentia/service.js';
import { createOwnership, ownerFallback } from '../../../extension/lib/talentia/owners.js';
import { ownerText, OWNER_TITLE, ownerOf, mineOf } from '../../../extension/lib/owner.js';

const approved = (fields) => ({ statusEngagement: '2', montantReception: 0, montantEngage: 19440, lines: [{ quantite: 27, prixUnitaire: 720, montantHT: 19440 }], ...fields });
const KEYS = { owners: 'poOwners', ownerCache: 'poOwnerCache' };

// lib/store.js as the ownership uses it, in memory.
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

async function connected(t, scenario = {}, scan = {}) {
  const mock = await startMockTalentia({ autoSignedIn: true, ...scenario });
  t.after(() => mock.close());
  const service = new TalentiaService({ baseUrl: mock.url });
  assert.equal((await service.connect()).status, 'connected');
  await service.receptionLoad;
  await service.closedLoad;
  const events = new EventTarget();
  const changes = [];
  events.addEventListener('change', (e) => changes.push(e.detail));
  const ctx = { owners: {} };
  const store = memoryStore();
  const ownership = createOwnership({ service, store, events, onOwners: (o) => { ctx.owners = o; }, scan: { startMs: 1, gapMs: 1, ...scan } });
  t.after(() => ownership.stop());
  await ownership.load();
  return { mock, service, ownership, ctx, store, changes };
}
const textsOf = (mock, po) => mock.state.orders.find((o) => o.raw.numeroEngagement === po).texts;
const writes = (mock) => mock.state.requests.filter((r) => /saveTextAttachment|deleteTextAttachment/.test(r.path)).map((r) => r.path.split('?')[0].split('/').pop());

// The background scan run until it ends.
async function scanned(ownership) {
  ownership.scan(1);
  await new Promise((resolve) => setTimeout(resolve, 20));
  while (ownership.scanning.running) await new Promise((resolve) => setTimeout(resolve, 20));
}

describe('PO owners in Talentia', () => {
  it('writes one owner text, reads it back verified; changes that text; deletes it once cleared', async (t) => {
    const { mock, service, ownership, ctx, changes } = await connected(t, { orders: [approved({ numeroEngagement: '96201' })] });
    const order = service.orders.find((o) => o.number === '96201');
    assert.equal(ownerOf(order, ctx.owners).source, 'requester');
    assert.equal(mineOf(order, { owners: ctx.owners, me: service.state.requester }), true);
    await ownership.setTalentia(order, { login: 'asmith', name: 'Alice SMITH' });
    const [text] = textsOf(mock, '96201');
    assert.equal(text.name, OWNER_TITLE);
    assert.match(text.textAttachment, /^Responsable \/ Owner : Alice SMITH \(asmith\)\r\nDéfini par \/ Set by : .+\(jdoe\), \d{2}\/\d{2}\/\d{4}\r\n.+\r\n\[PO Boost owner v1 · [\w-]{24}\]$/);
    // Who set it: "First LAST" (Talentia names the user "DOE John").
    assert.deepEqual(ownerOf(order, ctx.owners), { login: 'asmith', name: 'Alice SMITH', source: 'talentia', verified: true, by: { login: 'jdoe', name: 'John DOE' }, on: ownerOf(order, ctx.owners).on });
    assert.equal(mineOf(order, { owners: ctx.owners, me: service.state.requester }), false, 'the user\'s PO, now Alice\'s');
    assert.ok(changes.length >= 1);
    // Changed: the same text, changed.
    await ownership.setTalentia(order, { login: 'jdoe', name: '' });
    assert.equal(textsOf(mock, '96201').length, 1);
    assert.equal(textsOf(mock, '96201')[0].id, text.id);
    assert.match(textsOf(mock, '96201')[0].textAttachment, /^Responsable \/ Owner : jdoe\r\n/);
    assert.equal(ownerOf(order, ctx.owners).login, 'jdoe');
    // The same again: nothing sent.
    const before = writes(mock).length;
    assert.equal((await ownership.setTalentia(order, { login: 'jdoe', name: '' })).unchanged, true);
    assert.equal(writes(mock).length, before);
    // Cleared: deleted, the requester's again.
    await ownership.setTalentia(order, null);
    assert.deepEqual(textsOf(mock, '96201'), []);
    assert.equal(ownerOf(order, ctx.owners).source, 'requester');
    assert.deepEqual(writes(mock), ['saveTextAttachment.action', 'saveTextAttachment.action', 'deleteTextAttachment.action']);
  });

  it('Talentia refusing the text (no right), or holding no texts (in approval): said, and kept in this browser instead', async (t) => {
    const { mock, service, ownership, ctx } = await connected(t, { orders: [approved({ numeroEngagement: '96202' }), { numeroEngagement: '96203', statusEngagement: '8', montantEngage: 500 }] });
    const order = service.orders.find((o) => o.number === '96202');
    mock.state.scenario.textSave = 'denied';
    const refused = await ownership.setTalentia(order, { login: 'asmith', name: '' }).catch((err) => err);
    assert.equal(refused.outcome, 'refused');
    assert.match(refused.message, /pas les droits/);
    assert.equal(ownerFallback(refused), true);
    assert.deepEqual(textsOf(mock, '96202'), [], 'nothing kept');
    await ownership.setLocal(order, { login: 'asmith', name: '' });
    assert.deepEqual([ownerOf(order, ctx.owners).login, ownerOf(order, ctx.owners).source], ['asmith', 'local']);
    // In approval: never asked.
    const waiting = service.orders.find((o) => o.number === '96203');
    const reads = mock.state.textReads || 0;
    const none = await ownership.setTalentia(waiting, { login: 'asmith', name: '' }).catch((err) => err);
    assert.equal(none.code, 'notApproved');
    assert.equal(ownerFallback(none), true);
    assert.equal(mock.state.textReads || 0, reads);
    // Not known (its answer lost), or another tab saving it: never offered.
    assert.equal(ownerFallback({ outcome: 'unknown' }), false);
    assert.equal(ownerFallback({ busy: true }), false);
    // Once Talentia keeps it, the owner kept in this browser goes.
    mock.state.scenario.textSave = null;
    await ownership.setTalentia(order, { login: 'bdurand', name: '' });
    assert.deepEqual([ownerOf(order, ctx.owners).login, ownerOf(order, ctx.owners).source], ['bdurand', 'talentia']);
  });

  it('two owner texts written at once: the newest verified counts, the other cleaned up when asked; one edited by hand is not taken', async (t) => {
    const order0 = { company: '100001', number: '96204' };
    const first = await ownerText(order0, { login: 'asmith', name: '', by: { login: 'jdoe', name: '' }, on: '2026-12-01' });
    const second = await ownerText(order0, { login: 'bdurand', name: '', by: { login: 'mpoe', name: '' }, on: '2026-12-02' });
    const { mock, service, ownership, ctx } = await connected(t, { orders: [approved({ numeroEngagement: '96204', texts: [
      { name: first.title, text: first.text, at: Date.UTC(2026, 11, 1) }, { name: second.title, text: second.text, at: Date.UTC(2026, 11, 2) },
      { name: OWNER_TITLE, text: second.text.replace('bdurand', 'mpoe'), at: Date.UTC(2026, 11, 3) },
    ] })] });
    const order = service.orders.find((o) => o.number === '96204');
    const read = await ownership.read(order, (await service.sharedNotes(order)).notes);
    assert.equal(ownerOf(order, ctx.owners).login, 'bdurand', 'the newest verified one; the one edited by hand (newer) is not');
    assert.deepEqual(read.texts.map((x) => x.verified), [false, true, true]);
    assert.equal(await ownership.cleanUp(order), 2);
    assert.equal(textsOf(mock, '96204').length, 1);
    assert.equal(ownerOf(order, ctx.owners).login, 'bdurand');
    assert.equal(ownership.lastRead(order).others.length, 0);
  });

  it('reads in the background the owners of POs whose row says they have texts, one at a time in a window of its own; forgets them once they have none', async (t) => {
    const owned = await ownerText({ company: '100001', number: '96211' }, { login: 'asmith', name: 'Alice SMITH', by: { login: 'jdoe', name: '' }, on: '2026-12-01' });
    const { mock, service, ownership, ctx } = await connected(t, { orders: [
      approved({ numeroEngagement: '96211', texts: [{ name: owned.title, text: owned.text }] }),
      approved({ numeroEngagement: '96212', texts: [{ name: 'Contact', text: 'Ask Jane' }] }),
      approved({ numeroEngagement: '96213' }),
      { numeroEngagement: '96214', statusEngagement: '8', montantEngage: 500, texts: [] },
    ] });
    assert.deepEqual(service.orders.filter((o) => o.raw.hasTexte === true || o.raw.hasTexte === 'true').map((o) => o.number).sort(), ['96211', '96212'], 'Talentia\'s rows say which have texts');
    const reads = mock.state.textReads || 0;
    const seen = mock.state.requests.length;
    await scanned(ownership);
    const order = service.orders.find((o) => o.number === '96211');
    assert.deepEqual([ownerOf(order, ctx.owners).login, ownerOf(order, ctx.owners).source], ['asmith', 'talentia']);
    assert.equal(ownership.scanning.scanned, 2, 'the two POs with texts, nothing else');
    // Each read: the PO's own texts only (the receipts list's row action); never its view, which would move its texts to
    // its working copy (README §7.8), nor a receipt page.
    assert.equal((mock.state.textReads || 0) - reads, 2);
    const during = mock.state.requests.slice(seen).map((r) => r.path);
    assert.deepEqual(during.filter((p) => /initSaisie|FROM_MENU_RECEPTION/.test(p)), [], 'no view, no receipt page');
    assert.deepEqual([...textsOf(mock, '96211'), ...textsOf(mock, '96212')].map((x) => x.entityType), ['EngEngagementEntete', 'EngEngagementEntete'], 'their texts moved nowhere');
    assert.equal(mock.state.requests.filter((r) => /saveTextAttachment|deleteTextAttachment/.test(r.path)).length, 0, 'reads only');
    // Read again: not before a day.
    ownership.scan(1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    while (ownership.scanning.running) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(ownership.scanning.scanned, 2);
    // Its texts deleted in Talentia: the next list says so, its owner is forgotten.
    textsOf(mock, '96211').length = 0;
    await service.refreshOrders();
    ownership.scan(1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    while (ownership.scanning.running) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(ownerOf(service.orders.find((o) => o.number === '96211'), ctx.owners).source, 'requester');
  });

  it('the scan opens a PO\'s view only when its texts are on its working copy already; texts found on the PO itself without an owner text leave the owner known as it is', async (t) => {
    const owned = (number) => ownerText({ company: '100001', number }, { login: 'asmith', name: 'Alice SMITH', by: { login: 'jdoe', name: '' }, on: '2026-12-01' });
    const [copied, mixed] = await Promise.all([owned('96221'), owned('96222')]);
    const COPY = 'EngEngagementEnteteTravail';
    const { mock, service, ownership, ctx, store } = await connected(t, { orders: [
      // Someone opened its view: every text moved to its working copy.
      approved({ numeroEngagement: '96221', texts: [{ name: copied.title, text: copied.text, entityType: COPY }] }),
      // Its owner text on its working copy, a note added on the PO itself since.
      approved({ numeroEngagement: '96222', texts: [{ name: mixed.title, text: mixed.text, entityType: COPY }, { name: 'Contact', text: 'Ask Jane' }] }),
    ] });
    // 96222's owner known already (read on its page two days ago).
    const known = service.orders.find((o) => o.number === '96222');
    store.data.set('poOwnerCache', { '100001|96222': { record: { login: 'asmith', name: 'Alice SMITH', by: null, on: '2026-12-01', at: 1, noteId: '1' }, readAt: Date.now() - 2 * 864e5 } });
    await ownership.load();
    assert.equal(ownerOf(known, ctx.owners).login, 'asmith');
    const views = () => mock.state.requests.filter((r) => /initSaisie/.test(r.path)).map((r) => new URL(r.path, mock.url).searchParams.get('id'));
    const before = views().length;
    await scanned(ownership);
    const copiedPo = service.orders.find((o) => o.number === '96221');
    assert.deepEqual([ownerOf(copiedPo, ctx.owners).login, ownerOf(copiedPo, ctx.owners).source], ['asmith', 'talentia'], 'read on its working copy');
    assert.deepEqual(views().slice(before), [copiedPo.id], 'its view only: nothing was left on the PO itself to move');
    assert.equal(service.viewedOnce(copiedPo), false, 'opened by the scan, not the user: reads ahead never open it again');
    assert.equal(ownerOf(known, ctx.owners).login, 'asmith', 'a note on the PO itself proves nothing of its working copy: the owner stays');
    assert.equal(store.data.get('poOwnerCache')['100001|96222'].readAt > Date.now() - 60e3, true, 'read again in a day, not at once');
    assert.equal(mock.state.requests.filter((r) => /FROM_MENU_RECEPTION/.test(r.path)).length, 0, 'never a receipt page');
  });
});
