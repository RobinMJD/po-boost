import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { settledCancel, SETTLE_AFTER_MS } from '../../../extension/ui/receipt-history.js';

// A cancellation PO Boost could not confirm (1.64.4): settled only by what Talentia's history and list say afterwards.
describe('receipts: a cancellation not confirmed, settled by a later read (1.64.4)', () => {
  const at = Date.UTC(2026, 11, 7, 9);
  const entry = {
    id: 'c_1', kind: 'cancel', company: '100001', poId: '7', po: '97301', at, checkedAt: at + 2000, outcome: 'unknown', before: 2880, after: null, amount: null,
    target: { day: '2026-12-07', by: 'jdoe', amount: 1440, entryId: 'r_1' },
  };
  const receipts = (...list) => list.map(([day, amount], i) => ({ n: i + 1, day, amount, invoiced: 0, invoices: [] }));
  const historyOf = (list) => ({ receipts: list, received: list.reduce((s, r) => s + r.amount, 0), consistent: true });
  const order = (day, by) => ({ raw: { dateReception: day, receptionBy: by } });
  const kept = historyOf(receipts(['2026-11-20', 1440], ['2026-12-07', 1440]));
  const gone = historyOf(receipts(['2026-11-20', 1440]));

  it('cancelled when what Talentia keeps went down by exactly the receipt\'s amount', () => {
    const done = settledCancel(entry, { history: gone, order: order('2026-11-20', 'adam'), readAt: at + 10000 });
    assert.deepEqual([done.outcome, done.after, done.amount, done.checkedAt, done.id], ['cancelled', 1440, 1440, at + 10000, 'c_1']);
  });

  it('not cancelled only when read long enough after, the receipt still Talentia\'s latest and nothing else changed', () => {
    const now = order('2026-12-07', 'jdoe');
    assert.equal(settledCancel(entry, { history: kept, order: now, readAt: at + 60000 }), null, 'Talentia may still be taking it back');
    const done = settledCancel(entry, { history: kept, order: now, readAt: at + 2000 + SETTLE_AFTER_MS });
    assert.deepEqual([done.outcome, done.after, done.amount], ['notCancelled', 2880, null]);
    assert.equal(settledCancel({ ...entry, outcome: 'sending', checkedAt: undefined }, { history: kept, order: now, readAt: at + SETTLE_AFTER_MS })?.outcome, 'notCancelled',
      'one a closed tab left being sent');
  });

  it('stays not confirmed whenever it cannot be told', () => {
    const late = at + 2000 + SETTLE_AFTER_MS;
    const none = (e, history, o, readAt = late) => assert.equal(settledCancel(e, { history, order: o, readAt }), null);
    none(entry, historyOf(receipts(['2026-11-20', 1440], ['2026-12-07', 1440], ['2026-12-08', 500])), order('2026-12-08', 'adam'));
    none(entry, { ...gone, consistent: false }, order('2026-12-07', 'jdoe'), at + 10000);
    none(entry, kept, order('2026-12-07', 'adam'));
    none(entry, gone, order('2026-11-20', 'adam'), at + 1000);
    none({ ...entry, target: { ...entry.target, amount: null } }, gone, order('2026-11-20', 'adam'));
    none({ ...entry, outcome: 'cancelled' }, gone, order('2026-11-20', 'adam'));
    none({ ...entry, outcome: 'notCancelled', message: 'Annulation impossible' }, kept, order('2026-12-07', 'jdoe'));
    none({ ...entry, kind: undefined }, gone, order('2026-11-20', 'adam'));
    none(entry, null, order('2026-11-20', 'adam'));
  });
});
