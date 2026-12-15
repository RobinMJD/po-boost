// What a PO's page's Refresh reads besides Talentia (1.83, extension/lib/po-refresh.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { poRefreshHooks } from '../../../extension/lib/po-refresh.js';

const order = { company: 'CC-TEST', number: '999001' };

test('none added: nothing done, nothing failed', async () => {
  assert.deepEqual(await poRefreshHooks().run(order), []);
});

test('each hook asked to read live; those that failed said, the others not held back', async () => {
  const hooks = poRefreshHooks();
  const asked = [];
  hooks.add((o, options) => { asked.push([o.number, options]); });
  const off = hooks.add(async () => { throw new Error('TEST - plan not read'); });
  hooks.add(() => { throw new Error('TEST - thrown at once'); });
  const failed = await hooks.run(order);
  assert.deepEqual(asked, [['999001', { fresh: true }]]);
  assert.deepEqual(failed.map((e) => e.message).sort(), ['TEST - plan not read', 'TEST - thrown at once']);
  off();
  assert.equal(hooks.size, 2);
  assert.equal(hooks.add('not a function')(), undefined);
  assert.equal(hooks.size, 2);
});
