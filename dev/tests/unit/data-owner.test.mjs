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
const { checkOwner, confirmVdocName, isLocked, followGeneration } = await import('../../../extension/lib/data-owner.js');
const { startFresh, UnknownSendsError } = await import('../../../extension/lib/start-fresh.js');
const { saveLeft } = await import('../../../extension/lib/draft-keeper.js');
const { ORG_KEY } = await import('../../../extension/lib/org-config.js');

const { KEYS } = store;
const ORIGIN = 'https://talentia.example.com';
const ADA = { origin: ORIGIN, userId: 'ada', name: 'SAMPLE Ada', at: 1 };
const LIST = { [KEYS.people]: { ada: { first: 'Ada', last: 'SAMPLE' } } };
const locked = (more = {}) => ({ generation: 'g1', locked: true, name: 'SAMPLE Ben', at: 1, ...more });
const told = (userId, allowed, name = 'SAMPLE Any') => checkOwner({ userId, name, allowed }, { origin: ORIGIN });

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
    ['none', 'ben', 'ok ben', 'ok -', 'ok -'],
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
    for (const [who, allowed] of [['ben', true], ['ben', false], ['', true]]) assert.equal(await told(who, allowed), false);
    assert.equal(await told('ada', false), true);
    assert.deepEqual([data[KEYS.dataLock].locked, data[KEYS.dataLock].generation, data[KEYS.dataLock].name], [false, 'g1', undefined]);

    data = { ...LIST, [KEYS.dataLock]: locked({ ownerless: true }) };
    assert.equal(await told('ada', false), false);
    assert.equal(await told('ada', true), true);
    assert.equal(data[KEYS.dataOwner].userId, 'ada');
    assert.equal(data[KEYS.dataLock].locked, false);
  });

  it('a draft typed, or VDoc read, before the access was given locks nobody out', async () => {
    data = { [KEYS.drafts]: { d_1: { id: 'd_1' } }, [KEYS.vdocInvoiceRows]: { v: 1, rows: [1] }, [KEYS.vdocDocs]: { 90001: {} } };
    assert.equal(await told('ada', false), true);
  });

  it('the name VDoc gives is kept once, replaced only when the user says so, and never without its owner', async () => {
    const said = (name, more) => confirmVdocName(name, { origin: ORIGIN, ...more });
    data = { [KEYS.dataOwner]: ADA };
    assert.equal((await said('Ada SAMPLE')).vdocName, 'Ada SAMPLE');
    assert.equal((await said('Ada OTHER')).vdocName, 'Ada SAMPLE');
    assert.equal((await said('')).vdocName, 'Ada SAMPLE');
    assert.equal((await said('Ada OTHER', { said: true })).vdocName, 'Ada OTHER');
    assert.deepEqual(data[KEYS.dataOwner], { ...ADA, vdocName: 'Ada OTHER' });
    await told('ada', true, 'SAMPLE Ada');
    assert.equal(data[KEYS.dataOwner].vdocName, 'Ada OTHER', 'kept as Talentia names them again');
    for (const without of [{}, { [KEYS.dataOwner]: { ...ADA, origin: 'https://other.example.com' } }, { [KEYS.dataOwner]: ADA, [KEYS.dataLock]: locked() }]) {
      data = structuredClone(without);
      await said('Ben SAMPLE', { said: true });
      assert.deepEqual(data, without);
    }
  });
});

describe('a tab whose data was locked', () => {
  it('writes only what became of what it had sent, and its draft, even once unlocked', async () => {
    data = { [KEYS.dataOwner]: ADA };
    await store.adoptGeneration();
    await told('ben', true);
    for (const unlocked of [false, true]) {
      if (unlocked) await told('ada', true);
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
    assert.equal(await startFresh(), 'done');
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
      await assert.rejects(startFresh(), UnknownSendsError, key);
      assert.deepEqual(data, before, key);
    }
    data = { ...full(), [KEYS.dataLock]: locked({ locked: false }) };
    const before = structuredClone(data);
    assert.equal(await startFresh(), 'gone');
    assert.deepEqual(data, before);
  });

  it('what a tab remembers for itself goes with the data, but what it is told to keep', () => {
    const kept = new Map([['orders.filter', 'x'], ['said', 'y']]);
    const page = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), clear: () => kept.clear() };
    followGeneration('g0', { page });
    followGeneration('g0', { page });
    assert.equal(kept.get('orders.filter'), 'x');
    followGeneration('g1', { page, keep: ['said'] });
    assert.deepEqual([kept.get('orders.filter'), kept.get('said')], [undefined, 'y']);
  });
});
