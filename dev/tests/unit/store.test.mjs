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
  };
}
const area = memoryArea();
globalThis.chrome = { storage: { local: area } };
const store = await import('../../../extension/lib/store.js');

const DAY = 24 * 3600 * 1000;
const NOW = Date.parse('2026-11-27T12:00:00Z');

describe('store', () => {
  it('refuses every write from a tab whose data was reset in another one, and writes again after its own reset', async () => {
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

    await store.resetAll();
    const { dataGeneration } = await area.get('dataGeneration');
    assert.deepEqual(Object.keys(await area.get(null)), ['dataGeneration']);
    assert.notEqual(dataGeneration, 'another-tab');
    assert.equal(store.isReset({ dataGeneration: { newValue: dataGeneration } }), false, 'its own reset');
    await store.set(store.KEYS.settings, { lang: 'en' });
    assert.deepEqual((await area.get('settings')).settings, { lang: 'en' });
  });

  it('never resets while a purchase order or files are being sent, in any tab', async () => {
    for (const name of ['po-boost-send', 'po-boost-attachments:100001:90000134']) {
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
      old: { draftId: 'old', phase: 'done', updatedAt: at(40), poNumber: '90100', fingerprint: 'f', company: '100001', draft: { id: 'old' }, history: [], error: null },
      ancient: { draftId: 'ancient', phase: 'done', updatedAt: at(400), poNumber: '95000' },
      refused: { draftId: 'refused', phase: 'rejected', updatedAt: at(31), draft: { id: 'refused' } },
      flight: { draftId: 'flight', phase: 'header_sending', updatedAt: at(90), draft: { id: 'flight' } },
    };
    const out = store.compactJournals(journals, NOW);
    assert.deepEqual(Object.keys(out), ['open', 'fresh', 'old', 'flight']);
    assert.equal(out.open, journals.open);
    assert.equal(out.flight, journals.flight);
    assert.deepEqual(out.old, { draftId: 'old', phase: 'done', updatedAt: at(40), poNumber: '90100', fingerprint: 'f', company: '100001', compactedAt: NOW });
    assert.equal(store.compactJournals(out, NOW + 1000).old, out.old, 'compacted once');
    assert.equal(store.compactJournals({ fresh: journals.fresh }, NOW).fresh, journals.fresh);
  });

  it('keeps the periods set last and the files to check of the POs sent to last, for 30 days', () => {
    const periods = Object.fromEntries(Array.from({ length: store.RETENTION.periods + 2 }, (_, i) => [`100001|${90000 + i}`, { start: '2026-01-01', end: '2026-12-31', at: i }]));
    const kept = store.compactPeriods(periods);
    assert.equal(Object.keys(kept).length, store.RETENTION.periods);
    assert.ok(!('100001|90000' in kept) && !('100001|90001' in kept), 'the two set first go');
    const entry = (days) => ({ id: `x${days}`, name: 'Quote.pdf', size: 1, sentAt: NOW - days * DAY });
    const checks = { 'a:1': [entry(1), entry(31)], 'a:2': [entry(40)] };
    assert.deepEqual(store.compactChecks(checks, NOW), { 'a:1': [entry(1)] });
    const many = Object.fromEntries(Array.from({ length: store.RETENTION.attachmentPos + 1 }, (_, i) => [`a:${i}`, [{ ...entry(1), sentAt: NOW - i }]]));
    assert.deepEqual(Object.keys(store.compactChecks(many, NOW)).length, store.RETENTION.attachmentPos);
    assert.ok(!(`a:${store.RETENTION.attachmentPos}` in store.compactChecks(many, NOW)), 'the PO sent to first goes');
  });
});
