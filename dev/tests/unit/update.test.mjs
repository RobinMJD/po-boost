// The update popup's decisions (lib/update.js): which version to offer and when, a waiting version already reached, how
// often to look, and whether an asked reload installed it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UPDATE_KEYS as K, SNOOZE_MS, CHECK_OPEN_MS, CHECK_EVERY_MS, isNewer, dueVersion, staleKeys, checkDue, applyOutcome } from '../../../extension/lib/update.js';

const NOW = Date.parse('2027-02-01T10:00:00Z');

test('versions compare as numbers, part by part', () => {
  assert.equal(isNewer('1.10.0', '1.9.9'), true);
  assert.equal(isNewer('1.94.0', '1.94'), false);
  assert.equal(isNewer('1.94.0.1', '1.94.0'), true);
  assert.equal(isNewer('1.93.9', '1.94.0'), false);
  for (const bad of [undefined, '', '2.x', 'latest']) assert.equal(isNewer(bad, '1.0.0'), false, String(bad));
});

test('a downloaded newer version is due, except for 10 minutes after Ask me again, and never twice once not installed', () => {
  assert.equal(SNOOZE_MS, 10 * 60 * 1000);
  const kept = { [K.waiting]: '1.95.0' };
  assert.equal(dueVersion(kept, '1.94.0', NOW), '1.95.0');
  const snoozed = { ...kept, [K.snoozeUntil]: NOW + SNOOZE_MS };
  assert.equal(dueVersion(snoozed, '1.94.0', NOW + SNOOZE_MS - 1), null);
  assert.equal(dueVersion(snoozed, '1.94.0', NOW + SNOOZE_MS), '1.95.0');
  // Said once it did not install: only a newer one is offered again.
  assert.equal(dueVersion({ ...kept, [K.failed]: '1.95.0' }, '1.94.0', NOW), null);
  assert.equal(dueVersion({ [K.waiting]: '1.96.0', [K.failed]: '1.95.0' }, '1.94.0', NOW), '1.96.0');
  assert.equal(dueVersion({}, '1.94.0', NOW), null);
});

test('a kept version the running one reached is dropped', () => {
  assert.equal(dueVersion({ [K.waiting]: '1.94.0' }, '1.94.0', NOW), null);
  assert.deepEqual(staleKeys({ [K.waiting]: '1.94.0', [K.failed]: '1.93.0' }, '1.94.0'), [K.waiting, K.failed]);
  assert.deepEqual(staleKeys({ [K.waiting]: '1.95.0' }, '1.94.0'), []);
  assert.deepEqual(staleKeys({}, '1.94.0'), []);
});

test('a look at the store when a page opens, then at most hourly; a clock set back does not stop them', () => {
  assert.equal(checkDue(undefined, NOW, CHECK_OPEN_MS), true);
  assert.equal(checkDue(NOW - CHECK_OPEN_MS + 1, NOW, CHECK_OPEN_MS), false);
  assert.equal(checkDue(NOW - CHECK_OPEN_MS, NOW, CHECK_OPEN_MS), true);
  assert.equal(checkDue(NOW - CHECK_OPEN_MS, NOW, CHECK_EVERY_MS), false);
  assert.equal(checkDue(NOW + 60e3, NOW, CHECK_EVERY_MS), true);
});

test('after a reload asked for a version: installed, or said not installed', () => {
  assert.equal(applyOutcome({ to: '1.95.0' }, '1.95.0'), 'done');
  assert.equal(applyOutcome({ to: '1.95.0' }, '1.96.0'), 'done');
  assert.equal(applyOutcome({ to: '1.95.0' }, '1.94.0'), 'failed');
});
