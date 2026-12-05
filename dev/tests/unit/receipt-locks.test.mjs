// lib/receipt-locks.js: the POs Talentia said were locked, kept a day from when it first said so.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { locksOf, withLock, lockOf, lockKey, dueForCheck, dueAmong, LOCK_MS, LOCK_RECHECK_MS } from '../../../extension/lib/receipt-locks.js';

const NOW = Date.UTC(2026, 10, 30, 9, 34);

describe('receipt locks', () => {
  it('keeps when Talentia first said a PO was locked, for a day; forgets it once its receipt page opens', () => {
    let locks = withLock({}, '100001', '95588', true, NOW);
    assert.deepEqual(locks, { '100001|95588': { since: NOW, seen: NOW } });
    locks = withLock(locks, '100001', '95588', true, NOW + 3600e3);
    assert.deepEqual(locks[lockKey('100001', '95588')], { since: NOW, seen: NOW + 3600e3 }, 'still locked: first seen kept');
    assert.deepEqual(lockOf(locks, { number: '95588' }, '100001', NOW + 7200e3), { since: NOW, seen: NOW + 3600e3, until: NOW + LOCK_MS }, 'the company of the session when the row has none');
    assert.equal(lockOf(locks, { number: '95588', company: '009999' }, '100001', NOW), null, 'another company');
    assert.equal(lockOf(locks, { number: '95588' }, '100001', NOW + LOCK_MS), null, 'a day later: released by Talentia');
    assert.deepEqual(locksOf(locks, NOW + LOCK_MS), {}, 'and no longer kept');
    assert.deepEqual(withLock(locks, '100001', '95588', false, NOW + 60e3), {}, 'opened since');
  });

  it('checks a lock again by itself once Talentia has not said so for a while: the POs to receive in the list, the longest unchecked first', () => {
    let locks = withLock({}, '100001', '95600', true, NOW - 3600e3);
    locks = withLock(locks, '100001', '95588', true, NOW);
    locks = withLock(locks, '100001', '95601', true, NOW);
    const lock = lockOf(locks, { number: '95588' }, '100001', NOW);
    assert.equal(dueForCheck(lock, NOW + LOCK_RECHECK_MS - 1), false, 'said locked just now');
    assert.equal(dueForCheck(lock, NOW + LOCK_RECHECK_MS), true);
    assert.equal(dueForCheck(null, NOW), false);
    const orders = [
      { number: '95588', source: 'reception' }, { number: '95600', source: 'reception' }, { number: '95601', source: 'entry' }, { number: '95700', source: 'reception' },
    ];
    assert.deepEqual(dueAmong(locks, orders, '100001', NOW + LOCK_RECHECK_MS).map((x) => x.order.number), ['95600', '95588'],
      'not one awaiting approval, nor one not locked');
    assert.deepEqual(dueAmong(locks, orders, '100001', NOW + 60e3).map((x) => x.order.number), ['95600']);
    assert.deepEqual(dueAmong(locks, null, '100001', NOW), []);
  });

  it('keeps only what it understands', () => {
    assert.deepEqual(locksOf({ '100001|1': { since: NOW }, 'x': { since: NOW }, '100001|2': { since: 'soon' }, '100001|3': { since: NOW + 3600e3 }, '100001|4': null }, NOW),
      { '100001|1': { since: NOW, seen: NOW } });
    assert.deepEqual(locksOf([], NOW), {});
    assert.deepEqual(locksOf(null, NOW), {});
  });
});
