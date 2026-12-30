// What leaves this browser or is shown outside its page (1.100): another person signed in to Talentia while it was
// prepared, nothing of the owner's goes out. One case per shared function; every caller goes through them.
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const LOCK = { generation: 'g1', locked: true, name: 'SAMPLE Ben', at: 1 };
let data = {};
let out = [];
let permission = Promise.resolve(true);
const element = () => ({ append() {}, setAttribute() {}, addEventListener() {}, remove() {}, style: {}, dataset: {}, click() { out.push('download'); } });
globalThis.Node ??= class {};
globalThis.document = { visibilityState: 'hidden', body: element(), createElement: element, createTextNode: () => ({}), addEventListener() {}, documentElement: element() };
globalThis.navigator.clipboard = { writeText: async () => { out.push('clipboard'); } };
globalThis.chrome = {
  storage: { local: { get: async (keys) => structuredClone(Object.fromEntries([keys].flat().filter((k) => k in data).map((k) => [k, data[k]]))), set: async (values) => { Object.assign(data, values); } } },
  tabs: { create: async () => { out.push('tab'); return { id: 1 }; } },
  permissions: { contains: () => permission, remove: async () => { out.push('permission'); return true; } },
  notifications: { create: async () => { out.push('notification'); } },
  runtime: { getURL: (path) => path },
};
globalThis.localStorage = { getItem: () => null, setItem: () => { out.push('choice'); }, removeItem() {} };
URL.createObjectURL = () => 'blob:sample';
URL.revokeObjectURL = () => {};
const store = await import('../../../extension/lib/store.js');
const { downloadBlob } = await import('../../../extension/ui/exports.js');
const { showInTab } = await import('../../../extension/ui/attachments.js');
const { openExternal } = await import('../../../extension/ui/open.js');
const { toClipboard } = await import('../../../extension/ui/components.js');
const { notifyAway, letNotifyGo, turnNotifyOn } = await import('../../../extension/ui/notify.js');
const { keepPage, keepPace } = await import('../../../extension/ui/page-choices.js');

beforeEach(async () => {
  data = {};
  out = [];
  permission = Promise.resolve(true);
  await store.adoptGeneration();
});

let count = 0; // another value each time: the same one is not written again
describe('what leaves PO Boost once another person is signed in', () => {
  // `refused`: whether its caller is told, not to say that it is done.
  for (const [what, run, refused] of [
    ['download', () => downloadBlob('sample.csv', new Blob(['x'])), true],
    ['tab', () => showInTab(new Blob(['x']), 'sample.pdf'), true],
    ['tab', () => openExternal('https://vdoc.example.com/sample'), false],
    ['clipboard', () => toClipboard((clip) => clip.writeText('x')), true],
    ['notification', () => notifyAway('sample', 'x'), false],
    ['choice', () => keepPage(null, { choices: { 'orders.period': `sample ${count += 1}` } }), true],
    ['choice', () => keepPace('sample.pace', count += 1), true],
  ]) {
    it(`${what}: ${String(run).match(/=> (\w+)/)[1]}`, async (test) => {
      test.mock.timers.enable({ apis: ['setTimeout'] });
      await run();
      assert.deepEqual(out, [what], 'as usual');
      out = [];
      // Locked while it waits: for the lock's own write, for the browser's permission.
      let allow;
      permission = new Promise((resolve) => { allow = resolve; });
      let going;
      await store.alone(async (area) => {
        going = run().then(() => 'done', (err) => err);
        await area.set({ [store.KEYS.dataLock]: LOCK });
      });
      allow(true);
      const end = await going;
      assert.equal(end instanceof store.StaleDataError, refused);
      assert.deepEqual(out, []);
      // Unlocked for its owner: what this page prepared before is still not sent by it.
      data[store.KEYS.dataLock] = { ...LOCK, locked: false };
      await run().catch(() => {});
      assert.deepEqual(out, []);
    });
  }
});

it('the permission to notify is let go with the reminder off, never once another person turned theirs on', async () => {
  await letNotifyGo();
  assert.deepEqual(out, ['permission']);
  out = [];
  let going;
  await store.alone(async (area) => {
    going = letNotifyGo();
    await area.set({ dataGeneration: 'theirs', settings: { receiptReminder: { on: true } } });
  });
  assert.equal(await going, false);
  assert.deepEqual(out, []);
});

it('a reminder turned on while another tab lets the permission go keeps it (R32)', async () => {
  let granted = true;
  const { contains, request, remove } = chrome.permissions;
  Object.assign(chrome.permissions, {
    contains: async () => granted,
    request: async () => { granted = true; return true; },
    remove: async () => { granted = false; return true; },
  });
  const get = chrome.storage.local.get;
  let read;
  const reading = new Promise((resolve) => { read = resolve; });
  let finish;
  const held = new Promise((resolve) => { finish = resolve; });
  chrome.storage.local.get = async (keys) => {
    const copy = await get(keys);
    if (keys === 'settings') { read(); await held; }
    return copy;
  };
  try {
    data.settings = { receiptReminder: { on: false } };
    const going = letNotifyGo();
    await reading;
    const on = turnNotifyOn(async () => { data.settings = { receiptReminder: { on: true } }; });
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    finish();
    await going;
    assert.equal(await on, true);
    assert.deepEqual({ on: data.settings.receiptReminder.on, granted }, { on: true, granted: true });
  } finally {
    chrome.storage.local.get = get;
    Object.assign(chrome.permissions, { contains, request, remove });
  }
});
