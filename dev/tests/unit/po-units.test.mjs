// lib/po-units.js: each PO's units, remembered so that its page counts in units at once from the second visit.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { withPoUnits, linesOfUnits, unitsMapOf, prunePoUnits, compactPoUnits, draftUnitsLines, MAX_UNITS } from '../../../extension/lib/po-units.js';
import { unitsOfLines } from '../../../extension/lib/receipt-plan.js';

const po = (number, company = '100001') => ({ number, company });
const line = (quantity, unit = 'J', unitPrice = 950, extra = {}) => ({ quantity, unit, unitPrice, amount: quantity * unitPrice, description: 'secret', item: 'X', account: '6000', ...extra });

describe('remembered units', () => {
  it('keeps only what units need, and gives back lines that count the same', () => {
    const map = withPoUnits({}, po('96101'), [line(20), line(3)], 1);
    assert.deepEqual(map, { '100001|96101': { at: 1, l: [[20, 'J', 950, 19000], [3, 'J', 950, 2850]] } }, 'no description, item or account');
    assert.deepEqual(unitsOfLines(linesOfUnits(map['100001|96101'])).ordered, 23);
    assert.equal(withPoUnits(map, po('96101'), [line(20), line(3)], 2), map, 'unchanged: nothing to write');
    assert.equal(withPoUnits(map, po('96101'), [line(21), line(3)], 3)['100001|96101'].at, 3, 'a revision replaces them');
    // A line by amount stays one: no units for the PO.
    assert.equal(unitsOfLines(linesOfUnits(withPoUnits({}, po('95588'), [{ quantity: 0, unit: '', unitPrice: 0, amount: 55000 }], 1)['100001|95588'])), null);
    assert.equal(linesOfUnits(undefined), null);
  });

  it('forgets POs Talentia\'s lists no longer show, keeps the latest read, and reads strictly', () => {
    const map = { ...withPoUnits({}, po('1'), [line(1)], 1), ...withPoUnits({}, po('2'), [line(2)], 2) };
    assert.deepEqual(Object.keys(prunePoUnits(map, [po('2')])), ['100001|2']);
    assert.equal(prunePoUnits(map, [po('1'), po('2')]), map);
    // Another company's lists read in full (1.64.1): this company's units stay.
    const two = { ...map, ...withPoUnits({}, po('9', '100002'), [line(9)], 3) };
    assert.deepEqual(Object.keys(prunePoUnits(two, [po('8', '100002')])), ['100001|1', '100001|2']);
    assert.deepEqual(Object.keys(prunePoUnits(two, [], '100002')), ['100001|1', '100001|2'], 'a company without POs left');
    assert.deepEqual(Object.keys(prunePoUnits(two, [po('2')], '100001')), ['100001|2', '100002|9']);
    const many = Object.fromEntries(Array.from({ length: MAX_UNITS + 5 }, (_, i) => [`100001|${i + 1}`, { at: i, l: [[1, 'J', 1, 1]] }]));
    const kept = compactPoUnits(many);
    assert.equal(Object.keys(kept).length, MAX_UNITS);
    assert.ok(!('100001|1' in kept), 'the oldest read goes first');
    assert.deepEqual(unitsMapOf({ 'x': { at: 1, l: [[1, 'J', 1, 1]] }, '100001|3': { l: [[1, 2, 3, 4]] }, '100001|4': { at: 1, l: [] }, '100001|5': { at: 1, l: [[1, 'J', 1, 1]] } }),
      { '100001|5': { at: 1, l: [[1, 'J', 1, 1]] } });
  });

  it('starts from the lines of a PO PO Boost sent', () => {
    const draft = { lines: [{ quantity: 10, unit: { code: 'J', label: 'Jour' }, unitPrice: 720 }] };
    assert.deepEqual(draftUnitsLines(draft), [{ quantity: 10, unit: 'J', unitPrice: 720, amount: 7200 }]);
    assert.equal(draftUnitsLines({ lines: [{ quantity: 0.5, unit: { code: 'J' }, unitPrice: 300.03 }] })[0].amount, 150.02, 'rounded as Talentia does');
    assert.equal(draftUnitsLines({ lines: [] }), null);
  });
});
