// Unit tests of the tabs' order (1.83, extension/lib/tab-order.js): one order on a PO's page whatever its stage, each
// stage leaving out the tabs it does not use but never moving one; Settings' tabs in their new order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PO_TAB_ORDER, PO_STAGE_TABS, poTabsOf, SETTINGS_TAB_ORDER, OLD_SETTINGS_TABS } from '../../../extension/lib/tab-order.js';

const STAGES = ['approval', 'active', 'closed', 'record'];
// Whether `ids` keep PO_TAB_ORDER's relative order.
const inOrder = (ids) => ids.every((id, i) => i === 0 || PO_TAB_ORDER.indexOf(ids[i - 1]) < PO_TAB_ORDER.indexOf(id));

test('a PO\'s tabs: one order, the one asked for', () => {
  assert.deepEqual(PO_TAB_ORDER, ['overview', 'details', 'files', 'notes', 'lines', 'receipts', 'followup', 'attributes', 'links']);
});

test('every stage keeps the same relative order, its tabs all known, Overview first', () => {
  for (const stage of STAGES) {
    const ids = poTabsOf(stage);
    assert.ok(ids.every((id) => PO_TAB_ORDER.includes(id)), stage);
    assert.ok(inOrder(ids), `${stage}: ${ids.join(', ')}`);
    assert.equal(ids[0], 'overview', stage);
    // Its list as declared is in that order too (none moved there).
    assert.ok(inOrder(PO_STAGE_TABS[stage]), stage);
  }
  // Two stages' common tabs, in the same order: a tab is never found in another place.
  for (const a of STAGES) {
    for (const b of STAGES) {
      const shared = poTabsOf(a).filter((id) => poTabsOf(b).includes(id));
      assert.deepEqual(shared, poTabsOf(b).filter((id) => shared.includes(id)), `${a} / ${b}`);
    }
  }
});

test('each stage leaves out what it does not use; those with nothing to show are left out too, the others kept in place', () => {
  assert.deepEqual(poTabsOf('approval'), ['overview', 'details', 'files', 'notes', 'lines', 'followup', 'attributes', 'links']);
  assert.deepEqual(poTabsOf('active'), PO_TAB_ORDER);
  assert.deepEqual(poTabsOf('closed'), ['overview', 'details', 'files', 'notes', 'lines', 'receipts', 'attributes', 'links']);
  assert.deepEqual(poTabsOf('record'), ['overview', 'details', 'notes', 'lines', 'attributes', 'links']);
  // No files to show, no linked POs (no number): left out, nothing moved.
  assert.deepEqual(poTabsOf('active', (id) => !['files', 'attributes', 'links'].includes(id)), ['overview', 'details', 'notes', 'lines', 'receipts', 'followup']);
  // An unknown stage: what is kept of a PO no longer listed.
  assert.deepEqual(poTabsOf('other'), poTabsOf('record'));
});

test('Settings: You, Orders, Receipts, Finance, Features, Organization, Data, Help; the tabs of before 1.74 still known', () => {
  assert.deepEqual(SETTINGS_TAB_ORDER, ['you', 'orders', 'receipts', 'finance', 'features', 'org', 'data', 'help']);
  for (const now of Object.values(OLD_SETTINGS_TABS)) assert.ok(SETTINGS_TAB_ORDER.includes(now));
  assert.deepEqual(OLD_SETTINGS_TABS, { general: 'you', lists: 'orders' });
});
