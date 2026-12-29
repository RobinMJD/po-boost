// Choices pages remember across sessions (1.66, lib/prefs-memory.js), pauses while PO Boost's tab is hidden (1.66,
// lib/visibility.js), and a PO read ahead under the pointer (1.66, ui/po-preload.js).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { recall, remember, forget, forgetPrefix, remembers, forgetAllPrefs, usePrefsStorage, PREFS_KEY } from '../../../extension/lib/prefs-memory.js';
import { whenShown, everyWhileShown, onShown, tabHidden, heldCount } from '../../../extension/lib/visibility.js';
import { createPreloader, PRELOAD_PER_MINUTE } from '../../../extension/ui/po-preload.js';

const pageStorage = () => {
  const items = new Map();
  return { items, getItem: (k) => (items.has(k) ? items.get(k) : null), setItem: (k, v) => items.set(k, String(v)), removeItem: (k) => items.delete(k) };
};

describe('choices remembered', () => {
  after(() => usePrefsStorage(null));

  it('remembers, recalls and forgets a page\'s choices, in one entry of the storage given', () => {
    const page = pageStorage();
    usePrefsStorage(page);
    assert.equal(recall('orders.scope', 'mine'), 'mine');
    remember('orders.scope', 'all');
    remember('orders.period', 'fy');
    remember('orders.marks', { favorites: true, tags: ['t1'] });
    assert.deepEqual(JSON.parse(page.items.get(PREFS_KEY)), { 'orders.scope': 'all', 'orders.period': 'fy', 'orders.marks': { favorites: true, tags: ['t1'] } });
    const marks = recall('orders.marks');
    marks.tags.push('changed');
    assert.deepEqual(recall('orders.marks').tags, ['t1'], 'a copy: what is kept changes only through remember');
    assert.equal(remembers('orders.scope', 'x'), true);
    forget('orders.scope');
    assert.deepEqual([recall('orders.scope'), remembers('orders.scope')], [null, false]);
    remember('overview.period', '12m');
    forgetPrefix('orders.');
    assert.deepEqual(JSON.parse(page.items.get(PREFS_KEY)), { 'overview.period': '12m' });
    remember('big', 'x'.repeat(5000));
    assert.equal(recall('big'), null, 'too big: not kept');
    remember('overview.period', null);
    assert.equal(recall('overview.period', 'fy'), 'fy', 'null forgets it');
    remember('a', 1);
    forgetAllPrefs();
    assert.deepEqual([page.items.has(PREFS_KEY), recall('a')], [false, null]);
    // Another storage (the demo's page): its own choices.
    const other = pageStorage();
    other.setItem(PREFS_KEY, JSON.stringify({ 'orders.scope': 'all' }));
    usePrefsStorage(other);
    assert.equal(recall('orders.scope'), 'all');
    other.setItem(PREFS_KEY, '{broken');
    usePrefsStorage(other);
    assert.equal(recall('orders.scope', 'mine'), 'mine', 'unreadable: as if none');
  });
});

describe('while PO Boost\'s tab is hidden', () => {
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const show = (state) => {
    doc.visibilityState = state;
    doc.dispatchEvent(new Event('visibilitychange'));
  };
  before(() => { globalThis.document = doc; });
  after(() => { delete globalThis.document; });

  it('holds what starts by itself, then runs it once as the tab shows again (the last asked of each)', () => {
    const ran = [];
    whenShown('locks', () => ran.push('locks now'));
    assert.deepEqual(ran, ['locks now'], 'shown: at once');
    show('hidden');
    assert.equal(tabHidden(), true);
    whenShown('locks', () => ran.push('locks 1'));
    whenShown('locks', () => ran.push('locks 2'));
    whenShown('owners', () => ran.push('owners'));
    const shownAgain = [];
    const stop = onShown(() => shownAgain.push(1));
    assert.deepEqual([ran.length, heldCount()], [1, 2]);
    show('visible');
    assert.deepEqual(ran, ['locks now', 'locks 2', 'owners']);
    assert.deepEqual([heldCount(), shownAgain.length], [0, 1]);
    stop();
    show('hidden');
    show('visible');
    assert.equal(shownAgain.length, 1, 'stopped');
  });

  it('skips a timer\'s turns while hidden, and runs it once as the tab shows', async () => {
    let runs = 0;
    const stop = everyWhileShown(() => { runs += 1; }, 5);
    try {
      // A busy machine runs timers late: two turns are waited for, not timed.
      for (let i = 0; i < 400 && runs < 2; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
      const shownRuns = runs;
      assert.ok(shownRuns >= 2, `${shownRuns} turns`);
      show('hidden');
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.equal(runs, shownRuns, 'none while hidden');
      show('visible');
      assert.equal(runs, shownRuns + 1, 'once as it shows');
    } finally {
      stop();
    }
  });
});

describe('a PO read ahead under the pointer', () => {
  const order = (n, source = 'reception') => ({ id: `1${n}`, number: String(n), company: '999001', source });
  function setup({ held = [], viewed = [] } = {}) {
    const cache = new Map();
    const reads = [];
    let time = 0;
    const service = {
      state: { status: 'connected' },
      cachedDetail: (kind, o) => cache.get(`${kind}:${o.number}`),
      viewedOnce: (o) => viewed.includes(o.number),
      orderLines: async (o) => { reads.push(`view and lines ${o.number}`); cache.set(`lines:${o.number}`, { lines: [] }); },
      orderHistory: async (o) => { reads.push(`history ${o.number}`); cache.set(`history:${o.number}`, null); },
    };
    const ctx = { service, sending: false, attaching: 0 };
    const p = createPreloader(ctx, { now: () => time, held: async () => held });
    return { ctx, p, reads, cache, tick: (ms) => { time += ms; } };
  }

  it('reads an approved PO\'s receipts, never a view this page has not opened; once, one PO at a time, a few a minute, never while writing', async () => {
    const { ctx, p, reads, tick } = setup({ viewed: ['2'] });
    assert.equal(await p.preload(order(1)), true);
    assert.deepEqual(reads, ['history 1'], 'its view not opened yet: its receipts only (its lines and files need its view)');
    assert.equal(await p.preload(order(1)), false, 'kept already');
    assert.equal(await p.preload(order(9, 'entry')), false, 'in approval, its view not opened: nothing to read ahead');
    assert.equal(await p.preload(order(2, 'entry')), true);
    assert.deepEqual(reads.slice(1), ['view and lines 2'], 'its view opened already in this page: its lines too');
    const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
    const together = await Promise.all([p.preload(order(3)), p.preload(order(4))]);
    assert.deepEqual(together, [true, false], 'one at a time');
    await settle();
    assert.deepEqual(reads.slice(2), ['history 3', 'history 4'], 'the one asked meanwhile, next');
    for (let n = 5; n < 5 + PRELOAD_PER_MINUTE; n++) await p.preload(order(n));
    await settle();
    assert.ok(reads.length <= PRELOAD_PER_MINUTE, 'a few a minute');
    tick(61e3);
    assert.equal(await p.preload(order(40)), true, 'a minute later: again');
    ctx.sending = true;
    assert.equal(await p.preload(order(41)), false, 'a PO being sent: not now');
    ctx.sending = false;
    ctx.service.state.status = 'signed_out';
    assert.equal(await p.preload(order(42)), false);
    assert.ok(!reads.some((r) => /view/.test(r) && !r.endsWith(' 2')), JSON.stringify(reads));
    const busy = setup({ held: [{ name: 'po-boost-receipt:999001:143' }] });
    assert.equal(await busy.p.preload(order(43)), false, 'a receipt being entered: not now');
    assert.deepEqual(busy.reads, []);
  });
});
