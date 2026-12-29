// POs' attributes in Talentia (1.97, lib/talentia/attributes.js) against the local mock: written as signed texts and read
// back, over several texts when needed; two people changing the same PO; an answer that is not known, never sent again; a PO
// in approval, written once approved; no right to change texts; many POs read.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { TalentiaService } from '../../../extension/lib/talentia/service.js';
import { createAttributes } from '../../../extension/lib/talentia/attributes.js';
import { ATTRIBUTES_TITLE, valuesOf } from '../../../extension/lib/po-attributes.js';

const KEYS = { attributeCache: 'cache', attributeWaiting: 'waiting', attributeDefs: 'defs' };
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
const PO = '97601';
const KEY = `999001|${PO}`;
const approved = (n, fields = {}) => ({ numeroEngagement: n, statusEngagement: '2', montantReception: 0, montantEngage: 19440, lines: [{ quantite: 27, prixUnitaire: 720, montantHT: 19440 }], ...fields });
const name = (key) => ({ en: key.toUpperCase(), fr: key.toUpperCase() });
const ch = (values, kind = 'text') => Object.fromEntries(Object.entries(values).map(([k, value]) => [k, { kind, name: name(k), value }]));
const LONG = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`a${i}`, `${'x'.repeat(195)}${i}`]));

async function person(mock, login) {
  const service = new TalentiaService({ baseUrl: mock.url });
  assert.equal((await service.connect()).status, 'connected');
  await service.receptionLoad;
  await service.closedLoad;
  const store = memoryStore();
  const attributes = createAttributes({ service, store, me: () => ({ login, name: login.toUpperCase() }) });
  await attributes.load();
  const order = (po = PO) => attributes.listed(`999001|${po}`);
  return { service, attributes, store, order };
}
async function mockWith(t, orders = [approved(PO)], scenario = {}) {
  const mock = await startMockTalentia({ autoSignedIn: true, orders, ...scenario });
  t.after(() => mock.close());
  return mock;
}
const raw = (mock, po = PO) => mock.state.orders.find((o) => o.raw.numeroEngagement === po);
const texts = (mock, po = PO) => (raw(mock, po).texts || []).filter((x) => x.name.startsWith(ATTRIBUTES_TITLE));
const code = (c) => (err) => { assert.equal(err.code, c, `${err.code || err.message}`); return true; };

describe('attributes in Talentia', () => {
  it('read again unchanged: nothing written, said same, the read time shown still the latest', async (t) => {
    const mock = await mockWith(t);
    const { service, store } = await person(mock, 'jdoe');
    const writes = [];
    const counting = { ...store, async update(key, fn, fallback) {
      const current = store.data.has(key) ? structuredClone(store.data.get(key)) : fallback;
      const next = fn(current);
      if (next !== current) { writes.push(key); store.data.set(key, structuredClone(next)); }
      return next;
    } };
    const events = new EventTarget();
    const said = [];
    events.addEventListener('change', (e) => said.push(e.detail.same));
    const attributes = createAttributes({ service, store: counting, events, me: () => ({ login: 'jdoe', name: 'JDOE' }) });
    await attributes.load();
    const order = () => attributes.listed(KEY);
    await attributes.read(order(), []);
    assert.equal(said.at(-1), false, 'not read, then none');
    const first = attributes.cache[KEY].readAt;
    writes.length = 0;
    await new Promise((r) => setTimeout(r, 5));
    await attributes.read(order(), []);
    await attributes.read(order(), [], { partial: true });
    assert.deepEqual([writes, said.slice(-2)], [[], [true, true]]);
    assert.ok(attributes.cache[KEY].readAt > first);
    const before = said.length;
    await attributes.change(order(), ch({ team: 'Alpha' }));
    assert.ok(said.slice(before).includes(false) && attributes.cache[KEY].state === 'ok', 'a value that changes is said');
  });

  it('are written, changed in the same text, and removed', async (t) => {
    const mock = await mockWith(t);
    const { attributes, order } = await person(mock, 'jdoe');
    assert.equal(attributes.of(order()).state, 'unread');
    assert.equal((await attributes.change(order(), ch({ team: 'Alpha', ref: 'R1' }))).state, 'saved');
    assert.equal(texts(mock).length, 1);
    const { id } = texts(mock)[0];
    await attributes.change(order(), ch({ team: 'Beta' }), { base: { team: 'Alpha', ref: 'R1' } });
    assert.deepEqual([texts(mock).length, texts(mock)[0].id], [1, id]);
    assert.match(texts(mock)[0].textAttachment, /^TEAM \[team, text\] : Beta\r\nREF \[ref, text\] : R1\r\n/);
    assert.equal((await attributes.change(order(), ch({ team: 'Beta' }), { base: { team: 'Beta', ref: 'R1' } })).state, 'unchanged');
    await attributes.change(order(), ch({ team: '', ref: '' }), { base: { team: 'Beta', ref: 'R1' } });
    assert.equal(texts(mock).length, 0);
    assert.equal(attributes.of(order()).state, 'none');
  });

  it('take several texts when one is not enough, and come back to one; other texts left alone', async (t) => {
    const mock = await mockWith(t);
    const { attributes, order, service } = await person(mock, 'jdoe');
    await service.saveSharedNote(order(), { note: null, title: 'Note', text: 'Hello' });
    await attributes.change(order(), ch({ first: 'one' }));
    const out = await attributes.change(order(), ch(LONG), { base: { first: 'one' } });
    assert.ok(texts(mock).length >= 3);
    assert.deepEqual([out.left, valuesOf(out.found.entries)], [0, { first: 'one', ...LONG }]);
    await attributes.change(order(), ch(Object.fromEntries(Object.keys(LONG).map((k) => [k, '']))), { base: { first: 'one', ...LONG } });
    assert.equal(texts(mock).length, 1);
    assert.deepEqual(valuesOf(attributes.of(order()).entries), { first: 'one' });
    assert.equal(raw(mock).texts.filter((x) => x.name === 'Note').length, 1);
  });

  it('with a part missing are said incomplete, and never saved over without asking', async (t) => {
    const mock = await mockWith(t);
    const { attributes, order } = await person(mock, 'jdoe');
    await attributes.change(order(), ch(LONG));
    raw(mock).texts = raw(mock).texts.filter((x) => !x.name.includes('(2/'));
    await assert.rejects(attributes.change(order(), ch({ b: 'two' }), { base: LONG }), code('unsure'));
    assert.deepEqual([attributes.of(order()).state, attributes.of(order()).missing], ['incomplete', [2]]);
    assert.equal((await attributes.change(order(), ch({ b: 'two' }), { base: LONG, accept: true })).state, 'saved');
    assert.equal(attributes.of(order()).state, 'ok');
  });

  it('with a line someone added are never saved over without asking, wherever it is (1.98)', async (t) => {
    const mock = await mockWith(t);
    const { attributes, order } = await person(mock, 'jdoe');
    await attributes.change(order(), ch({ team: 'Alpha' }));
    texts(mock)[0].textAttachment += '\r\nMind the gap';
    await assert.rejects(attributes.change(order(), ch({ team: 'Beta' }), { base: { team: 'Alpha' } }), code('unsure'));
    const hand = attributes.byHand(order());
    assert.deepEqual(hand.lines, ['Mind the gap']);
    // Changed again since it was shown: asked again.
    texts(mock)[0].textAttachment += '\r\nReally';
    await assert.rejects(attributes.change(order(), ch({ team: 'Beta' }), { base: { team: 'Alpha' }, accept: hand.texts }), code('unsure'));
    assert.match(texts(mock)[0].textAttachment, /Alpha[^]*Mind the gap\r\nReally$/);
    assert.equal((await attributes.change(order(), ch({ team: 'Beta' }), { base: { team: 'Alpha' }, accept: attributes.byHand(order()).texts })).state, 'saved');
    assert.deepEqual([texts(mock).length, attributes.of(order()).state], [1, 'ok']);
  });

  it('refused half way: what was there stays, the new texts taken back', async (t) => {
    const mock = await mockWith(t);
    const { attributes, order, service } = await person(mock, 'jdoe');
    await attributes.change(order(), ch({ first: 'one' }));
    const save = service.saveSharedNote.bind(service);
    let n = 0;
    service.saveSharedNote = (...a) => { n += 1; if (n === 2) mock.state.scenario.textSave = 'denied'; return save(...a); };
    await assert.rejects(attributes.change(order(), ch(LONG), { base: { first: 'one' } }), (err) => err.outcome === 'refused');
    assert.equal(texts(mock).length, 1);
    assert.deepEqual(valuesOf(attributes.of(order()).entries), { first: 'one' });
  });
});

describe('two people editing', () => {
  it('keep both changes to different attributes, and are asked about the same one', async (t) => {
    const mock = await mockWith(t);
    const a = await person(mock, 'jdoe');
    const b = await person(mock, 'asmith');
    await a.attributes.change(a.order(), ch({ team: 'Alpha', ref: 'R1' }));
    const base = { team: 'Alpha', ref: 'R1' };
    await b.attributes.change(b.order(), ch({ ref: 'R2' }), { base });
    await a.attributes.change(a.order(), ch({ team: 'Beta' }), { base });
    assert.deepEqual(valuesOf(a.attributes.of(a.order()).entries), { team: 'Beta', ref: 'R2' });
    // The same one: nothing written over it, the other change of the same save kept, both values told.
    await assert.rejects(b.attributes.change(b.order(), ch({ team: 'Gamma', extra: 'E' }), { base: { ...base, ref: 'R2' } }), (err) => {
      code('conflict')(err);
      assert.deepEqual(err.conflicts.map((c) => [c.key, c.base, c.mine, c.theirs]), [['team', 'Alpha', 'Gamma', 'Beta']]);
      return true;
    });
    assert.deepEqual(valuesOf(b.attributes.of(b.order()).entries), { team: 'Beta', ref: 'R2', extra: 'E' });
    // Mine chosen, over the value shown.
    await b.attributes.change(b.order(), ch({ team: 'Gamma' }), { base: { team: 'Beta' }, chosen: true });
    assert.equal(valuesOf(b.attributes.of(b.order()).entries).team, 'Gamma');
  });

  // Someone writes at the worst moment: `at(n)` runs before this user's nth write.
  async function racing(t, first, mine, theirs, when = 1) {
    const mock = await mockWith(t);
    const a = await person(mock, 'jdoe');
    const b = await person(mock, 'asmith');
    await a.attributes.change(a.order(), ch(first));
    const save = a.service.saveSharedNote.bind(a.service);
    let n = 0;
    a.service.saveSharedNote = async (...args) => {
      n += 1;
      if (n === when) await b.attributes.change(b.order(), ch(theirs), { base: first });
      return save(...args);
    };
    const out = await a.attributes.change(a.order(), ch(mine), { base: first }).catch((err) => err);
    a.service.saveSharedNote = save;
    const read = await a.service.sharedNotes(a.order());
    const found = await a.attributes.read(a.order(), read.notes);
    return { out, values: valuesOf(found.entries), found, mock };
  }
  it('between the read and the write: read again and merged', async (t) => {
    const { values, mock } = await racing(t, { a: '1', b: '1' }, { a: '2' }, { b: '2' });
    assert.deepEqual(values, { a: '2', b: '2' });
    assert.equal(texts(mock).length, 1);
  });
  it('while several texts are written: both kept, no text left behind', async (t) => {
    const { values, found } = await racing(t, { a: '1', b: '1' }, LONG, { b: '2' }, 2);
    assert.deepEqual(values, { a: '1', b: '2', ...LONG });
    assert.deepEqual([found.state, found.others.length], ['ok', 0]);
  });
  it('between the read and the write, on the same attribute: asked, theirs left', async (t) => {
    const { out, values } = await racing(t, { a: '1' }, { a: 'mine' }, { a: 'theirs' });
    assert.equal(out.code, 'conflict');
    assert.deepEqual([out.conflicts[0].theirs, values.a], ['theirs', 'theirs']);
  });
});

describe('changes that wait', () => {
  it('an answer not known: kept as such, never sent again by itself; forgotten once a read shows it', async (t) => {
    const mock = await mockWith(t);
    const { attributes, order, service } = await person(mock, 'jdoe');
    const save = service.saveSharedNote.bind(service);
    let sent = 0;
    service.saveSharedNote = async (...args) => {
      sent += 1;
      await save(...args);
      throw Object.assign(new Error('no answer'), { outcome: 'unknown' });
    };
    await assert.rejects(attributes.change(order(), ch({ team: 'Alpha' })), (err) => err.outcome === 'unknown');
    assert.equal(attributes.waiting[KEY].state, 'unknown');
    await attributes.flush();
    assert.equal(sent, 1);
    assert.deepEqual(valuesOf(attributes.of(order()).entries), { team: 'Alpha' });
    await attributes.read(order(), (await service.sharedNotes(order())).notes);
    assert.deepEqual(attributes.waiting, {});
  });

  it('a PO in approval: kept here, written once approved, asked if someone set it meanwhile', async (t) => {
    const mock = await mockWith(t, [approved(PO), approved('97602', { statusEngagement: '8' })]);
    const a = await person(mock, 'jdoe');
    const awaiting = a.service.orders.find((o) => o.number === '97602');
    assert.equal(a.attributes.of(awaiting).state, 'approval');
    assert.equal((await a.attributes.change(awaiting, ch({ team: 'Alpha' }))).state, 'waiting');
    await a.attributes.flush();
    assert.equal(texts(mock, '97602').length, 0);
    assert.deepEqual([a.attributes.waiting['999001|97602'].state, valuesOf(a.attributes.of(awaiting).entries)], ['approval', { team: 'Alpha' }]);
    raw(mock, '97602').raw.statusEngagement = '2';
    const b = await person(mock, 'asmith');
    await b.attributes.change(b.order('97602'), ch({ ref: 'R9' }));
    const later = await person(mock, 'jdoe');
    later.store.data.set('waiting', a.store.data.get('waiting'));
    await later.attributes.load();
    await later.attributes.flush();
    assert.deepEqual(later.attributes.waiting, {});
    assert.deepEqual(valuesOf(later.attributes.of(later.order('97602')).entries), { ref: 'R9', team: 'Alpha' });
    // Set by someone else first: waits for the user, not written over.
    await later.attributes.wait(later.order('97602'), ch({ ref: 'mine' }), { state: 'approval' });
    await later.attributes.flush();
    assert.equal(later.attributes.waiting['999001|97602'].state, 'conflict');
    assert.match(texts(mock, '97602')[0].textAttachment, /REF \[ref, text\] : R9/);
  });

  it('waiting for another Talentia, or made by someone else: never written by itself (1.98)', async (t) => {
    const mock = await mockWith(t, ['97611', '97612', '97613'].map((n) => approved(n)));
    const { service, store } = await person(mock, 'jdoe');
    const item = (origin, login) => ({ changes: ch({ team: 'Alpha' }), base: {}, by: { login, name: login }, at: 200, state: 'later', origin });
    store.data.set(KEYS.attributeWaiting, { '999001|97611': item('https://other.example.test', 'jdoe'), '999001|97612': item(mock.url, 'asmith'), '999001|97613': item('', 'jdoe') });
    const attributes = createAttributes({ service, store, me: () => ({ login: 'jdoe', name: 'JDOE' }) });
    await attributes.load({ since: async () => 100 });
    assert.deepEqual(Object.keys(attributes.waiting).sort(), ['999001|97612', '999001|97613']);
    await attributes.flush();
    assert.deepEqual(['97611', '97612', '97613'].map((n) => texts(mock, n).length), [0, 0, 1]);
    assert.equal(attributes.waitingFor('999001|97612').login, 'asmith');
    // Saved again by the user connected: theirs from then on.
    await attributes.change(attributes.listed('999001|97612'), ch({ team: 'Alpha' }));
    assert.match(texts(mock, '97612')[0].textAttachment, /jdoe/);
    assert.deepEqual(Object.keys(store.data.get(KEYS.attributeWaiting)), ['999001|97611']);
  });

  it('no right to change texts: refused and said so, nothing changed', async (t) => {
    const mock = await mockWith(t, [approved(PO)], { textSave: 'denied' });
    const { attributes, order } = await person(mock, 'jdoe');
    await assert.rejects(attributes.change(order(), ch({ team: 'Alpha' })), (err) => err.outcome === 'refused');
    assert.equal(attributes.of(order()).state, 'none');
  });
});

describe('many POs read', () => {
  it('one after another, all their texts, and stops when asked', async (t) => {
    const mock = await mockWith(t, [approved(PO), approved('97603'), approved('97604')]);
    const a = await person(mock, 'jdoe');
    await a.attributes.change(a.order(), ch({ team: 'Alpha' }));
    const b = await person(mock, 'asmith');
    const orders = [PO, '97603', '97604'].map((n) => b.order(n));
    let n = 0;
    const half = await b.attributes.readMany(orders, { stopped: () => n >= 2, onRead: () => { n += 1; } });
    assert.deepEqual([half.read, half.stopped], [2, true]);
    assert.deepEqual(orders.map((o) => b.attributes.of(o).state), ['ok', 'none', 'unread']);
    assert.equal((await b.attributes.readMany([orders[2]])).read, 1);
    assert.equal(b.attributes.of(orders[2]).state, 'none');
  });
});
