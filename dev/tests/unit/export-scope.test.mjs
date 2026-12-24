// Why an export says POs may be missing (ui/export-scope.js missingReasons).
import test from 'node:test';
import assert from 'node:assert/strict';
import { missingReasons } from '../../../extension/ui/export-scope.js';

const AT = Date.UTC(2026, 0, 5, 9, 0);
const part = (company, complete) => ({ list: 'all', companies: [company], total: 40, read: complete ? 40 : 10, complete, reason: complete ? null : 'cut' });
const ctx = (service) => ({ service: { state: { status: 'connected' }, scope: '999001', closedOrders: null, closedLoading: null, ...service } });
const closed = (over = {}) => ({ company: '999001', orders: [], ok: true, complete: true, at: AT, parts: [part('999001', true)], ...over });

test('a full list read in part, or failed since, is still said while it is read again; one read in full is not', () => {
  const again = Promise.resolve();
  const inPart = { closedOrders: closed({ complete: false, parts: [part('999001', false)] }) };
  const before = missingReasons(ctx(inPart), { full: AT });
  assert.equal(before.length, 1);
  assert.deepEqual(missingReasons(ctx({ ...inPart, closedLoading: again }), { full: AT }), before, 'read in part, being read again');
  const failed = { closedOrders: closed({ ok: false }) };
  const since = missingReasons(ctx(failed), { full: AT });
  assert.equal(since.length, 1);
  assert.deepEqual(missingReasons(ctx({ ...failed, closedLoading: again }), { full: AT }), since, 'failed, being read again');
  assert.equal(missingReasons(ctx({ ...inPart, closedLoading: again }), { full: null }).length, 1, 'read for the first time: said once');
  assert.equal(missingReasons(ctx(inPart), { full: null }).length, 2, 'never in full, and which company was read in part');
  assert.deepEqual(missingReasons(ctx({ closedOrders: closed(), closedLoading: again }), { full: AT }), []);
  assert.deepEqual(missingReasons(ctx({ ...inPart, closedLoading: again }), { full: AT, needsFull: false }), [], 'none of its POs saved');
});
