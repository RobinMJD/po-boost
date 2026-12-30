// lib/store.js against an in-memory chrome.storage.local: writes after a reset in another tab, and what is kept.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

function memoryArea() {
  let data = {};
  const pick = (keys) => (keys == null ? Object.keys(data) : Array.isArray(keys) ? keys : [keys]).filter((k) => k in data);
  return {
    async get(keys) { return Object.fromEntries(pick(keys).map((k) => [k, structuredClone(data[k])])); },
    async set(values) { data = { ...data, ...structuredClone(values) }; },
    async clear() { data = {}; },
    async remove(keys) { for (const k of [keys].flat()) delete data[k]; },
  };
}
const area = memoryArea();
globalThis.chrome = { storage: { local: area } };
const store = await import('../../../extension/lib/store.js');
const { PREFS_KEY, usePrefsStorage } = await import('../../../extension/lib/prefs-memory.js');

const DAY = 24 * 3600 * 1000;
const NOW = Date.parse('2026-11-27T12:00:00Z');

describe('store', () => {
  it('refuses every write from a tab whose data was reset, in another tab or its own, until it reads the data again', async () => {
    await store.adoptGeneration();
    await store.set(store.KEYS.settings, { lang: 'fr' });
    await area.set({ dataGeneration: 'another-tab' });
    assert.equal(store.isReset({ dataGeneration: { newValue: 'another-tab' } }), true);
    for (const write of [
      () => store.set(store.KEYS.settings, { lang: 'en' }),
      () => store.update(store.KEYS.drafts, (all) => ({ ...all, d_1: { id: 'd_1' } }), {}),
      () => store.updateMany([store.KEYS.history], () => ({ [store.KEYS.history]: [] })),
      () => store.journalFor('d_1').update({ phase: 'preparing' }),
    ]) await assert.rejects(write(), (err) => err instanceof store.StaleDataError && err.i18n.key === 'err.staleData');
    assert.deepEqual(await area.get(null), { settings: { lang: 'fr' }, dataGeneration: 'another-tab' }, 'nothing written');

    await assert.rejects(store.resetAll(), store.StaleDataError, 'not what this tab shows');
    assert.deepEqual(await area.get(null), { settings: { lang: 'fr' }, dataGeneration: 'another-tab' }, 'nothing deleted');

    await store.adoptGeneration();
    await store.resetAll();
    const { dataGeneration } = await area.get('dataGeneration');
    assert.deepEqual(Object.keys(await area.get(null)), ['dataGeneration']);
    assert.notEqual(dataGeneration, 'another-tab');
    assert.equal(store.isReset({ dataGeneration: { newValue: dataGeneration } }), false, 'its own reset');
    await assert.rejects(store.set(store.KEYS.settings, { lang: 'en' }), store.StaleDataError, 'what it had begun before');
    await store.adoptGeneration();
    await store.set(store.KEYS.settings, { lang: 'en' });
    assert.deepEqual((await area.get('settings')).settings, { lang: 'en' });
  });

  it('a page opened while "Delete all data" is under way is told of it; the one that asked is not', async () => {
    await store.adoptGeneration();
    const told = [];
    const set = area.set;
    area.set = async (values) => { await set(values); told.push(values.dataGeneration); };
    try {
      await store.resetAll();
    } finally {
      area.set = set;
    }
    assert.equal(new Set(told).size, 2);
    const between = await import('../../../extension/lib/store.js?opened-during-a-reset');
    await area.set({ dataGeneration: told[0] });
    await between.adoptGeneration();
    const event = (generation) => ({ dataGeneration: { newValue: generation } });
    assert.deepEqual(told.map((generation) => [store.isReset(event(generation)), between.isReset(event(generation))]), [[false, false], [false, true]]);
    await area.set({ dataGeneration: told[1] });
    await assert.rejects(between.set(store.KEYS.settings, { lang: 'fr' }), between.StaleDataError);
  });

  it('forgets what is kept for the browser session too, a demo\'s included (1.64.4)', async () => {
    const session = memoryArea();
    await session.set({ 'demo.settings': { lang: 'fr', view: 'simple' }, 'demo.other': 1, unrelated: true });
    globalThis.chrome.storage.session = session;
    try {
      await store.adoptGeneration();
      await store.resetAll();
      assert.deepEqual(await session.get(null), {}, 'and everything else kept for it (1.100)');
    } finally {
      delete globalThis.chrome.storage.session;
    }
  });

  it('never resets while a purchase order or files are being sent, in any tab', async () => {
    await store.adoptGeneration();
    for (const name of ['po-boost-send', 'po-boost-attachments:999001:90000134']) {
      await navigator.locks.request(name, async () => {
        await assert.rejects(store.resetAll(), (err) => err.busy === true && err.i18n.key === 'err.resetBusy', name);
      });
    }
    await store.set(store.KEYS.settings, { lang: 'en' });
    assert.deepEqual((await area.get('settings')).settings, { lang: 'en' }, 'nothing reset');
  });

  it('keeps a send not confirmed whole; a confirmed one keeps only its proof after 30 days and goes after a year', () => {
    const at = (days) => NOW - days * DAY;
    const journals = {
      open: { draftId: 'open', phase: 'needs_attention', updatedAt: at(400), draft: { id: 'open' }, history: [] },
      fresh: { draftId: 'fresh', phase: 'done', updatedAt: at(5), poNumber: '95962', draft: { id: 'fresh' }, history: [] },
      old: { draftId: 'old', phase: 'done', updatedAt: at(40), poNumber: '90100', fingerprint: 'f', company: '999001', draft: { id: 'old' }, history: [], error: null },
      ancient: { draftId: 'ancient', phase: 'done', updatedAt: at(400), poNumber: '95000' },
      refused: { draftId: 'refused', phase: 'rejected', updatedAt: at(31), draft: { id: 'refused' } },
      flight: { draftId: 'flight', phase: 'header_sending', updatedAt: at(90), draft: { id: 'flight' } },
    };
    const out = store.compactJournals(journals, NOW);
    assert.deepEqual(Object.keys(out), ['open', 'fresh', 'old', 'flight']);
    assert.equal(out.open, journals.open);
    assert.equal(out.flight, journals.flight);
    assert.deepEqual(out.old, { draftId: 'old', phase: 'done', updatedAt: at(40), poNumber: '90100', fingerprint: 'f', company: '999001', compactedAt: NOW });
    assert.equal(store.compactJournals(out, NOW + 1000).old, out.old, 'compacted once');
    assert.equal(store.compactJournals({ fresh: journals.fresh }, NOW).fresh, journals.fresh);
  });

  it('keeps the periods set last and the files to check of the POs sent to last, for 30 days', () => {
    const periods = Object.fromEntries(Array.from({ length: store.RETENTION.periods + 2 }, (_, i) => [`999001|${90000 + i}`, { start: '2026-01-01', end: '2026-12-31', at: i }]));
    const kept = store.compactPeriods(periods);
    assert.equal(Object.keys(kept).length, store.RETENTION.periods);
    assert.ok(!('999001|90000' in kept) && !('999001|90001' in kept), 'the two set first go');
    const entry = (days) => ({ id: `x${days}`, name: 'Quote.pdf', size: 1, sentAt: NOW - days * DAY });
    const checks = { 'a:1': [entry(1), entry(31)], 'a:2': [entry(40)] };
    assert.deepEqual(store.compactChecks(checks, NOW), { 'a:1': [entry(1)] });
    const many = Object.fromEntries(Array.from({ length: store.RETENTION.attachmentPos + 1 }, (_, i) => [`a:${i}`, [{ ...entry(1), sentAt: NOW - i }]]));
    assert.deepEqual(Object.keys(store.compactChecks(many, NOW)).length, store.RETENTION.attachmentPos);
    assert.ok(!(`a:${store.RETENTION.attachmentPos}` in store.compactChecks(many, NOW)), 'the PO sent to first goes');
  });

  it('keeps the line lists read last, for a year (1.64.1)', () => {
    const list = (days) => ({ at: new Date(NOW - days * DAY).toISOString(), items: [{ code: 'A', label: 'A' }] });
    const lists = { a: list(1), b: list(400), c: { items: 'x' } };
    assert.deepEqual(store.compactLineLists(lists, NOW), { a: list(1) });
    const kept = { a: list(1), d: list(300) };
    assert.equal(store.compactLineLists(kept, NOW), kept, 'nothing to forget: nothing written');
    const many = Object.fromEntries(Array.from({ length: store.RETENTION.lineLists + 2 }, (_, i) => [`k${i}`, list(i)]));
    const out = store.compactLineLists(many, NOW);
    assert.equal(Object.keys(out).length, store.RETENTION.lineLists);
    assert.ok(!(`k${store.RETENTION.lineLists + 1}` in out), 'the one read longest ago goes');
  });
});

// Last: the demo's area stays for the rest of this file.
describe('store: the demo', () => {
  it('deletes its own data only: this browser\'s receipt pages stay (1.64.1); what it kept for the session goes (1.64.4)', async () => {
    const removed = [];
    globalThis.localStorage = { removeItem: (key) => removed.push(key), clear: () => removed.push('all') };
    // This tab's own: its filters, a message still to be said, and which data they were about (boot.js).
    const tab = new Map([['orders.advanced', 'SAMPLE'], [store.SAID_KEY, 'cfg.said.updated'], [store.PAGE_GENERATION_KEY, 'before']]);
    globalThis.sessionStorage = { getItem: (k) => tab.get(k) ?? null, setItem: (k, v) => { tab.set(k, v); }, clear: () => tab.clear() };
    const session = memoryArea();
    globalThis.chrome.storage.session = session;
    try {
      await store.adoptGeneration();
      await store.resetAll();
      assert.deepEqual(removed, [PREFS_KEY, 'all'], 'the user\'s own reset, the choices remembered too (1.66)');
      assert.deepEqual([...tab], [[store.SAID_KEY, 'cfg.said.updated'], [store.PAGE_GENERATION_KEY, 'before']]);
      tab.set('orders.advanced', 'SAMPLE');
      removed.length = 0;
      await session.set({ vdocInvoices: { rows: [] } });
      // The demo's remembered choices are in its page (app.js usePrefsStorage).
      const page = [];
      usePrefsStorage({ getItem: () => null, setItem() {}, removeItem: (key) => page.push(key) });
      await store.useDemoArea({ seed: { settings: { lang: 'fr' } }, kept: ['settings'] });
      assert.equal(store.areaInUse(), 'memory');
      await store.adoptGeneration();
      await store.set(store.KEYS.settings, { lang: 'en', view: 'advanced' });
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(await session.get(null), { vdocInvoices: { rows: [] }, 'demo.settings': { lang: 'en', view: 'advanced' } }, 'kept for the next start of the demo');
      await store.resetAll();
      assert.deepEqual([removed, page], [[], [PREFS_KEY]], 'the demo\'s reset');
      assert.equal(tab.get('orders.advanced'), 'SAMPLE');
      assert.deepEqual(Object.keys(await store.getAll()), ['dataGeneration']);
      assert.deepEqual(await session.get(null), { vdocInvoices: { rows: [] } }, 'its next start starts afresh; the user\'s own stays');
    } finally {
      usePrefsStorage(null);
      delete globalThis.localStorage;
      delete globalThis.sessionStorage;
      delete globalThis.chrome.storage.session;
    }
  });
});

describe('a write under way, for reloading a local copy (1.73)', () => {
  it('is any send, files, receipt, close, shared text or data being written; reading or a page is not', async () => {
    const { isWriting } = await import('../../../extension/lib/store.js');
    const held = (...names) => names.map((name) => ({ name, mode: 'exclusive' }));
    for (const name of ['po-boost-send', 'po-boost-attachments:999001:1', 'po-boost-receipt:999001:2', 'po-boost-close:999001:3', 'po-boost-texts:999001:4', 'po-boost-mail:5', 'po-boost-data', 'po-boost-store-journals']) {
      assert.equal(isWriting(held(name)), true, name);
    }
    assert.equal(isWriting(held('po-boost-page:abc', 'po-boost-badge', 'po-boost-talentia-windows', 'po-boost-reminder')), false);
    assert.equal(isWriting([]), false);
  });
});
