import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

globalThis.sessionStorage ??= { store: new Map(), getItem(k) { return this.store.get(k) ?? null; }, setItem(k, v) { this.store.set(k, String(v)); }, removeItem(k) { this.store.delete(k); } };
const { createSorter, LONG_LIST } = await import('../../../extension/ui/sort.js');

describe('a list sorted by a column', () => {
  // A long list, with equal and empty values: rows equal on the column keep the list's order.
  const base = Array.from({ length: LONG_LIST + 500 }, (_, i) => ({ i, amount: i % 7 === 0 ? null : (i * 37) % 101, name: `PO ${(i * 13) % 50}` }));
  const columns = { amount: { type: 'number', value: (r) => r.amount }, name: { type: 'text', value: (r) => r.name } };

  it('gives a long list\'s searches the same order as sorting them each time, sorted once per list and order (1.81)', () => {
    sessionStorage.setItem('sort.t.long', JSON.stringify({ by: 'amount', dir: 'desc' }));
    const sorter = createSorter('t.long', columns);
    const plain = createSorter('t.long', columns);
    for (const keep of [(r) => r.i % 3 === 0, (r) => r.name.includes('1'), () => true]) {
      const rows = base.filter(keep);
      assert.deepEqual(sorter.apply(rows, base).map((r) => r.i), plain.apply(rows).map((r) => r.i));
    }
    const all = sorter.apply(base, base);
    assert.notEqual(all, sorter.apply(base, base), 'a new array each time');
    assert.equal(all.at(-1).amount, null, 'empty values last');
    sorter.set({ by: 'name', dir: 'asc' });
    plain.set({ by: 'name', dir: 'asc' });
    const rows = base.filter((r) => r.i % 5 === 0);
    assert.deepEqual(sorter.apply(rows, base).map((r) => r.i), plain.apply(rows).map((r) => r.i), 'another order: sorted again');
    sorter.set(null);
    assert.equal(sorter.apply(rows, base), rows, 'no order chosen: as given');
  });
});
