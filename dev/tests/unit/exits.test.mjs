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
  permissions: { contains: () => permission },
  notifications: { create: async () => { out.push('notification'); } },
  runtime: { getURL: (path) => path },
};
URL.createObjectURL = () => 'blob:sample';
URL.revokeObjectURL = () => {};
const store = await import('../../../extension/lib/store.js');
const { downloadBlob } = await import('../../../extension/ui/exports.js');
const { showInTab } = await import('../../../extension/ui/attachments.js');
const { openExternal } = await import('../../../extension/ui/open.js');
const { toClipboard } = await import('../../../extension/ui/components.js');
const { notifyAway } = await import('../../../extension/ui/notify.js');

beforeEach(async () => {
  data = {};
  out = [];
  permission = Promise.resolve(true);
  await store.adoptGeneration();
});

describe('what leaves PO Boost once another person is signed in', () => {
  // `refused`: whether its caller is told, not to say that it is done.
  for (const [what, run, refused] of [
    ['download', () => downloadBlob('sample.csv', new Blob(['x'])), true],
    ['tab', () => showInTab(new Blob(['x']), 'sample.pdf'), true],
    ['tab', () => openExternal('https://vdoc.example.com/sample'), false],
    ['clipboard', () => toClipboard((clip) => clip.writeText('x')), true],
    ['notification', () => notifyAway('sample', 'x'), false],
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
