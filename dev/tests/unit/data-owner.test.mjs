// Whose data this browser keeps (1.100, lib/data-owner.js), its lock in lib/store.js, and starting afresh
// (lib/start-fresh.js), against an in-memory chrome.storage.local.
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

let data = {};
const area = {
  async get(keys) { return structuredClone(keys == null ? data : Object.fromEntries([keys].flat().filter((k) => k in data).map((k) => [k, data[k]]))); },
  async set(values) { data = { ...data, ...structuredClone(values) }; },
  async remove(keys) { for (const k of [keys].flat()) delete data[k]; },
};
let sessionData = {};
globalThis.chrome = { storage: { local: area, session: { clear: async () => { sessionData = {}; }, remove: async () => {} } } };
const store = await import('../../../extension/lib/store.js');
const { checkOwner, askOwner, readDecision, confirmVdocName, isLocked, followGeneration, requestGate } = await import('../../../extension/lib/data-owner.js');
const { hasSavedData } = await import('../../../extension/lib/personal-data.js');
const { newDraft } = await import('../../../extension/lib/model.js');
const { todayIso } = await import('../../../extension/lib/format.js');
const { startFresh, UnknownSendsError } = await import('../../../extension/lib/start-fresh.js');
const { saveLeft, createDraftKeeper } = await import('../../../extension/lib/draft-keeper.js');
const { ORG_KEY } = await import('../../../extension/lib/org-config.js');

const { KEYS } = store;
const ORIGIN = 'https://talentia.example.com';
const ADA = { origin: ORIGIN, userId: 'ada', name: 'SAMPLE Ada', at: 1 };
const LIST = { [KEYS.people]: { ada: { first: 'Ada', last: 'SAMPLE' } } };
const locked = (more = {}) => ({ generation: 'g1', locked: true, name: 'SAMPLE Ben', at: 1, ...more });
const told = (userId, allowed, name = 'SAMPLE Any', more = {}) => checkOwner({ userId, name, allowed }, { origin: ORIGIN, ...more });
// The same from the locked page, the only one that unlocks.
const toldThere = (userId, allowed, more = {}) => told(userId, allowed, 'SAMPLE Any', { unlocks: true, ...more });
const typed = (id) => ({ [id]: { ...newDraft(), id, description: 'Office chairs' } });

beforeEach(async () => {
  data = {};
  await store.adoptGeneration();
});

describe('whose data this browser keeps', () => {
  // Who Talentia names x their access (null: not asked) x what is saved -> used by them, locked, and the owner after.
  const SAVED = {
    owned: { [KEYS.dataOwner]: ADA, ...LIST },
    ownerless: { ...LIST },
    'of another Talentia': { [KEYS.dataOwner]: { ...ADA, origin: 'https://other.example.com' }, ...LIST },
    none: {},
  };
  const TABLE = [
    // saved, who, access: true, null, false
    ['owned', ' ADA ', 'ok ada', 'ok ada', 'ok ada'],
    ['owned', 'ben', 'locked ada', 'locked ada', 'locked ada'],
    ['owned', '', 'ok ada', 'ok ada', 'ok ada'],
    ['ownerless', 'ben', 'ok ben', 'ok -', 'locked -'],
    ['ownerless', '', 'ok -', 'ok -', 'ok -'],
    ['of another Talentia', 'ben', 'ok ben', 'ok ada', 'ok ada'],
    ['none', 'ben', 'ok ben', 'ok ben', 'ok ben'],
    ['none', '', 'ok -', 'ok -', 'ok -'],
  ];
  for (const [saved, who, ...expected] of TABLE) {
    it(`${saved}: ${who || 'nobody named'}`, async () => {
      for (const [i, allowed] of [true, null, false].entries()) {
        data = structuredClone(SAVED[saved]);
        const theirs = await told(who, allowed);
        assert.equal(theirs, !isLocked(data[KEYS.dataLock]));
        assert.equal(`${theirs ? 'ok' : 'locked'} ${data[KEYS.dataOwner]?.userId || '-'}`, expected[i], `access ${allowed}`);
        assert.deepEqual(data[KEYS.people], SAVED[saved][KEYS.people], 'nothing lost');
      }
    });
  }

  it('only the owner unlocks, whatever their access; data nobody can be told to own, the first person with access', async () => {
    data = { [KEYS.dataOwner]: ADA, [KEYS.dataLock]: locked() };
    for (const [who, allowed] of [['ben', true], ['ben', false], ['', true]]) assert.equal(await toldThere(who, allowed), false);
    assert.equal(await told('ada', true), false, 'an ordinary page never unlocks');
    assert.equal(data[KEYS.dataLock].locked, true);
    assert.equal(await toldThere('ada', false), true);
    assert.deepEqual([data[KEYS.dataLock].locked, data[KEYS.dataLock].generation, data[KEYS.dataLock].name], [false, 'g1', undefined]);

    data = { ...LIST, [KEYS.dataLock]: locked({ ownerless: true }) };
    assert.equal(await toldThere('ada', false), false);
    assert.equal(await told('ada', true), false, 'an ordinary page never names an owner under the lock');
    assert.equal(data[KEYS.dataOwner], undefined);
    assert.equal(await toldThere('ada', true), true);
    assert.equal(data[KEYS.dataOwner].userId, 'ada');
    assert.equal(data[KEYS.dataLock].locked, false);
  });

  // What PO Boost writes in a new profile before anybody signs in.
  const BY_ITSELF = () => ({ [KEYS.drafts]: { d_0: newDraft() }, [KEYS.activeDraft]: 'd_0', orgNoticeSeen: ['vdoc'], orgPrompts: { at: 1 }, [KEYS.settings]: { lang: 'fr', view: 'advanced', role: 'create' }, profileSync: { v: 2, on: true, deviceId: 'd1' } });
  it('nothing personal saved: theirs from the first sign-in, even without access, so that a draft typed then is', async () => {
    data = { ...BY_ITSELF(), [ORG_KEY]: { talentia: { url: ORIGIN } } };
    assert.equal(hasSavedData(data), false);
    assert.equal(await told('ada', false), true);
    data[KEYS.drafts] = typed('d_1');
    assert.equal(await told('ada', false), true);
    assert.equal(await told('ben', true), false, 'somebody else');
    assert.ok(data[KEYS.drafts].d_1);
  });

  it('a draft with anything the user set is somebody\'s, a date alone included; one PO Boost opened is not', async () => {
    const draft = newDraft({ company: '61' });
    const { dateOwn, ...old } = draft;
    const line = draft.lines[0];
    for (const untouched of [draft, { ...draft, updatedAt: draft.createdAt + 5 }, { ...old, realizationDate: todayIso(new Date(old.createdAt)) }, { ...draft, lines: [] }]) {
      assert.equal(hasSavedData({ [KEYS.drafts]: { [draft.id]: untouched } }), false, JSON.stringify(untouched));
    }
    for (const set of [{ realizationDate: '2027-01-15' }, { headerNote: 'x' }, { linesSplit: 'year' }, { copiedFrom: { po: '1' } }, { lines: [line, line] }, { lines: [{ ...line, budgetYear: '2027' }] }, { lines: [{ ...line, quantity: 0 }] }]) {
      data = { [KEYS.drafts]: { [draft.id]: { ...draft, ...set } } };
      assert.equal(hasSavedData(data), true, JSON.stringify(set));
      assert.equal(await told('ben', false), false, 'nobody known to own it');
      assert.equal(data[KEYS.dataLock].ownerless, true);
    }
  });

  it('an owner with nothing saved keeps their place: another person is locked out, and what was just typed is still saved', async () => {
    for (const savedFirst of [true, false]) {
      data = { ...BY_ITSELF(), [KEYS.dataOwner]: ADA };
      await store.adoptGeneration();
      let draft = data[KEYS.drafts].d_0;
      const keeper = createDraftKeeper({ store, current: () => draft, replace: (d) => { draft = d; } });
      keeper.opened(draft);
      draft = { ...draft, realizationDate: '2027-01-15', updatedAt: draft.updatedAt + 1 };
      keeper.changed();
      if (savedFirst) await keeper.write();
      assert.equal(await told('ben', true), false);
      assert.deepEqual([data[KEYS.dataOwner].userId, data[KEYS.dataLock].locked], ['ada', true]);
      if (!savedFirst) await keeper.write();
      assert.equal(data[KEYS.drafts][draft.id].realizationDate, '2027-01-15');
      assert.equal(await toldThere('ada', true), true);
    }
  });

  it('an answer that comes after another decision changes nothing: Talentia is asked again', async () => {
    // Ada's tab asked before Ben signed in elsewhere and locked.
    data = { [KEYS.dataOwner]: ADA, ...LIST };
    let since = await readDecision();
    assert.equal(await told('ben', true, 'SAMPLE Ben', { since }), false);
    const lock = structuredClone(data[KEYS.dataLock]);
    assert.equal(await told('ada', true, 'SAMPLE Ada', { since }), false);
    assert.deepEqual(data[KEYS.dataLock], lock);
    // The locked page asked at an earlier lock.
    assert.equal(await toldThere('ada', null, { since }), 'again');
    assert.deepEqual(data[KEYS.dataLock], lock);
    // Ben's old answer, once Ada is back.
    since = await readDecision();
    assert.equal(await toldThere('ada', null, { since }), true);
    assert.equal(await told('ben', true, 'SAMPLE Ben', { since }), 'again');
    assert.equal(data[KEYS.dataLock].locked, false);
    // Asked again until nothing was decided meanwhile.
    data = { ...LIST };
    let asked = 0;
    assert.equal(await askOwner(async () => {
      if (++asked === 1) data[store.GENERATION] = 'g9';
      return { userId: 'ada', allowed: true };
    }, { origin: ORIGIN }), true);
    assert.equal(asked, 2);
  });

  it('the name VDoc gives is kept once, replaced only when the user says so, and never without its owner', async () => {
    data = { [KEYS.dataOwner]: ADA };
    const said = (name, more) => confirmVdocName(name, { origin: ORIGIN, owner: 'ada', from: { data: null, lock: null }, ...more });
    assert.equal((await said('Ada SAMPLE')).vdocName, 'Ada SAMPLE');
    assert.equal((await said('Ada OTHER')).vdocName, 'Ada SAMPLE');
    assert.equal((await said('')).vdocName, 'Ada SAMPLE');
    assert.equal((await said('Ada OTHER', { said: true })).vdocName, 'Ada OTHER');
    assert.deepEqual(data[KEYS.dataOwner], { ...ADA, vdocName: 'Ada OTHER' });
    await told('ada', true, 'SAMPLE Ada');
    assert.equal(data[KEYS.dataOwner].vdocName, 'Ada OTHER', 'kept as Talentia names them again');
    for (const without of [{}, { [KEYS.dataOwner]: { ...ADA, origin: 'https://other.example.com' } }, { [KEYS.dataOwner]: ADA, [KEYS.dataLock]: locked() }]) {
      data = structuredClone(without);
      assert.equal(await said('Ben SAMPLE', { said: true }), null);
      assert.deepEqual(data, without);
    }
  });

  it('a VDoc name that comes late, from a page of the last person, never names the next one', async () => {
    for (const said of [false, true]) {
      data = { [KEYS.dataOwner]: ADA, ...LIST };
      await store.adoptGeneration();
      const from = store.adoptedMark();
      const late = (more) => confirmVdocName('Ada VDOC', { origin: ORIGIN, owner: 'ada', from, said, ...more });
      await told('ben', true);
      await startFresh(data[KEYS.dataLock].generation);
      assert.equal(await toldThere('ben', true), true);
      const ben = structuredClone(data[KEYS.dataOwner]);
      assert.equal(await late(), null);
      // Not even for a page whose owner is unchanged but whose data is not, or the other way round.
      assert.equal(await late({ owner: 'ben' }), null);
      assert.equal(await late({ from: await store.readMark() }), null);
      assert.deepEqual(data[KEYS.dataOwner], ben);
      assert.equal((await late({ owner: 'ben', from: await store.readMark() })).vdocName, 'Ada VDOC', 'the next person\'s own');
    }
  });
});

describe('a tab whose data was locked', () => {
  it('writes only what became of what it had sent, and its draft, even once unlocked', async () => {
    data = { [KEYS.dataOwner]: ADA, [KEYS.poNotes]: { '999001|90001': { text: 'x', at: 1 } } };
    await store.adoptGeneration();
    await told('ben', true);
    for (const unlocked of [false, true]) {
      if (unlocked) await toldThere('ada', true);
      await assert.rejects(store.set(KEYS.people, { ben: {} }), store.StaleDataError);
      await assert.rejects(store.updateMany([KEYS.drafts, KEYS.people], () => ({ [KEYS.people]: {} })), store.StaleDataError);
      await store.set(KEYS.receipts, [{ id: 'r1', outcome: 'done' }]);
      await store.update(KEYS.drafts, (all) => ({ ...all, d_1: { id: 'd_1' } }), {});
      assert.equal(store.isLock({ [KEYS.dataLock]: { newValue: data[KEYS.dataLock] } }), true);
    }
    assert.equal(data[KEYS.people], undefined);
    assert.deepEqual([data[KEYS.receipts].length, Object.keys(data[KEYS.drafts])], [1, ['d_1']]);
    // The same tab opened again.
    await store.adoptGeneration();
    await store.set(KEYS.people, { ada: {} });
    assert.equal(store.isLock({ [KEYS.dataLock]: { newValue: data[KEYS.dataLock] } }), false);
  });
});

describe('starting afresh', () => {
  const NOW = Date.now();
  const full = () => ({
    ...LIST, [KEYS.dataOwner]: { ...ADA, vdocName: 'Ada SAMPLE' }, [KEYS.dataLock]: locked(), [KEYS.settings]: { lang: 'fr', view: 'simple' }, [KEYS.drafts]: { d_1: { id: 'd_1' } },
    [KEYS.templates]: [{ id: 't' }], [KEYS.vdocInvoiceRows]: { rows: [1] }, [ORG_KEY]: { talentia: { url: ORIGIN } }, profileSync: { v: 2, on: true, deviceId: 'd1' },
    'poLedger:61': { '999001|90001': {} }, dataGeneration: 'g0', unknownKeyOfALaterVersion: 1,
  });

  it('keeps the organization\'s settings and the language, nothing else, with sync paused; a draft left by an older tab goes', async () => {
    data = full();
    sessionData = { vdocInvoicesKept: 1 };
    assert.equal(await startFresh('g1'), 'done');
    const { dataGeneration, dataLock, ...rest } = data;
    assert.deepEqual(rest, { [ORG_KEY]: { talentia: { url: ORIGIN } }, [KEYS.settings]: { lang: 'fr' }, profileSync: { v: 2, on: false, paused: true } });
    assert.deepEqual([dataLock.locked, dataLock.generation, dataLock.name], [false, 'g1', undefined]);
    assert.notEqual(dataGeneration, 'g0');
    assert.deepEqual(sessionData, {});
    await store.adoptGeneration();
    const left = { draft: { id: 'd_1', description: 'Ada\'s', updatedAt: 1 }, seen: null, typed: true, spare: 'd_2' };
    await saveLeft(store, left, 'g0');
    assert.equal(data[KEYS.drafts], undefined);
    await saveLeft(store, left, dataGeneration);
    assert.ok(data[KEYS.drafts].d_1);
    assert.equal(await told('ben', true), true);
    assert.equal(data[KEYS.dataOwner].userId, 'ben');
    assert.equal(data[KEYS.dataOwner].vdocName, undefined);
  });

  it('the draft a closed tab left, waiting behind another tab\'s write while the data goes, is not written back; only locked, it is', async () => {
    for (const [what, meanwhile, saved] of [
      ['start fresh', async () => { await told('ben', true); await startFresh((await store.readMark()).lock); }, false],
      ['"Delete all data"', () => store.resetAll(), false],
      ['the lock alone', () => told('ben', true), true],
    ]) {
      data = { ...LIST, [KEYS.dataOwner]: ADA, dataGeneration: 'g0' };
      await store.adoptGeneration();
      let release;
      let other;
      await new Promise((held) => {
        other = navigator.locks.request(`po-boost-store-${KEYS.activeDraft}`, () => { held(); return new Promise((resolve) => { release = resolve; }); });
      });
      const left = { draft: { id: 'd_1', description: 'Ada\'s', updatedAt: 1 }, seen: null, typed: true, spare: 'd_2' };
      // The background's worker, which adopted nothing.
      const worker = await import('../../../extension/lib/store.js?worker');
      const saving = saveLeft(worker, left, 'g0');
      await new Promise((resolve) => { setTimeout(resolve, 10); });
      await meanwhile();
      release();
      await Promise.all([other, saving]);
      assert.equal(!!data[KEYS.drafts]?.d_1, saved, what);
      assert.equal('dataGeneration' in data, true);
    }
  });

  it('refused, nothing deleted, while something sent has no known outcome, or once the owner is back', async () => {
    const UNKNOWN = {
      [KEYS.journals]: { d_1: { phase: 'header_sending' } },
      [KEYS.receipts]: [{ id: 'r1', outcome: 'unknown', at: NOW }],
      [KEYS.closeJournal]: [{ id: 'c1', outcome: 'sending', at: NOW }],
      [KEYS.attachmentChecks]: { '999001|90001': [{ name: 'a.pdf', state: 'unconfirmed', sentAt: NOW }] },
    };
    for (const [key, value] of Object.entries(UNKNOWN)) {
      data = { ...full(), [key]: value };
      const before = structuredClone(data);
      await assert.rejects(startFresh('g1'), UnknownSendsError, key);
      assert.deepEqual(data, before, key);
    }
    data = { ...full(), [KEYS.dataLock]: locked({ locked: false }) };
    const before = structuredClone(data);
    assert.equal(await startFresh('g1'), 'gone');
    assert.deepEqual(data, before);
    // Locked anew since the page asked: another moment, another person maybe.
    data[KEYS.dataLock] = locked({ generation: 'g2' });
    assert.equal(await startFresh('g1'), 'gone');
    assert.ok(data[KEYS.drafts].d_1);
  });

  it('what a tab remembers for itself goes with the data, but what it is told to keep', () => {
    const kept = new Map([['orders.filter', 'x'], ['said', 'y']]);
    const page = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), clear: () => kept.clear() };
    assert.deepEqual([followGeneration('g0', { page }), followGeneration('g0', { page })], [false, false]);
    assert.equal(kept.get('orders.filter'), 'x');
    assert.equal(followGeneration('g1', { page, keep: ['said'] }), true);
    assert.deepEqual([kept.get('orders.filter'), kept.get('said')], [undefined, 'y']);
  });
});

describe('what this tab asks Talentia and VDoc (requestGate)', () => {
  const gated = () => {
    const sent = [];
    const gate = requestGate((url, init) => { sent.push([url, init?.method || 'GET']); return Promise.resolve('answer'); });
    return { sent, gate };
  };
  const stale = (promise) => assert.rejects(promise, (err) => err.code === 'stale');

  it('a lock saved, its event not delivered yet: neither the read nor the write that follows leaves', async () => {
    const { sent, gate } = gated();
    assert.equal(await gate.fetch('/list'), 'answer');
    data[KEYS.dataLock] = locked();
    await stale(gate.fetch('/list'));
    await stale(gate.fetch('/write', { method: 'POST' }));
    // Lifted since, or the data started afresh: still not this tab's.
    data[KEYS.dataLock] = { ...locked(), locked: false };
    await stale(gate.fetch('/list'));
    data = { [store.GENERATION]: 'g9' };
    await stale(gate.fetch('/write', { method: 'POST' }));
    assert.deepEqual(sent, [['/list', 'GET']]);
  });

  it('a request that waited behind the lock being saved is refused once it is', async () => {
    const { sent, gate } = gated();
    let asked;
    await store.alone(async (area) => {
      asked = gate.fetch('/write', { method: 'POST' });
      asked.catch(() => {});
      await new Promise((r) => { setTimeout(r, 5); });
      await area.set({ [KEYS.dataLock]: locked() });
    });
    await stale(asked);
    assert.deepEqual(sent, []);
  });

  it('a long answer holds nothing up: the data can be locked meanwhile, and the answer is still read', async () => {
    let answer;
    const gate = requestGate(() => new Promise((resolve) => { answer = resolve; }));
    const asked = gate.fetch('/write', { method: 'POST' });
    while (!answer) await new Promise((r) => { setTimeout(r, 1); });
    await store.alone((area) => area.set({ [KEYS.dataLock]: locked() }));
    gate.shut();
    answer('booked');
    assert.equal(await asked, 'booked');
  });

  it('what leaves as the page closes goes at once, unless this tab knows of the lock', async () => {
    const { sent, gate } = gated();
    gate.fetch('/abandon', { keepalive: true });
    assert.equal(sent.length, 1, 'before anything is waited for');
    gate.shut();
    await stale(gate.fetch('/abandon', { keepalive: true }));
    await stale(gate.fetch('/list'));
    assert.equal(sent.length, 1);
  });
});
