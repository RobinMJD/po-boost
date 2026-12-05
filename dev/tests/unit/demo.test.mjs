// The demo (1.64) reads every fixture of its copy of Talentia from the package before it starts (lib/demo/engine.js),
// by the names lib/demo/fixtures.js lists: the list must be the folder's.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { FIXTURE_NAMES } from '../../../extension/lib/demo/fixtures.js';
import { demoOrders, DEMO_TEMPLATES } from '../../../extension/lib/demo/scenario.js';

describe('demo', () => {
  it('lists every fixture of its copy of Talentia, and only those', () => {
    assert.deepEqual([...FIXTURE_NAMES], readdirSync(new URL('../../../extension/lib/demo/fixtures/', import.meta.url)).sort());
  });

  it('starts with purchase orders in every stage and templates, dated from today', () => {
    const orders = demoOrders(new Date(2027, 2, 15));
    assert.deepEqual([...new Set(orders.map((o) => o.statusEngagement))].sort(), ['2', '8']);
    assert.ok(orders.some((o) => o.vdoc), 'one with its approvals');
    assert.ok(orders.some((o) => o.texts?.length), 'one with a shared note');
    assert.ok(DEMO_TEMPLATES.length >= 2);
  });
});
