// lib/po-rates.js: a day rate the user enters for a PO whose lines have no number of days, to count it in estimated days.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { withPoRate, rateOf, ratesMapOf, prunePoRates, compactPoRates, estimatedUnits, validRate, unitsOfPo, unitsText, MAX_RATES, MAX_RATE } from '../../../extension/lib/po-rates.js';

const po = (number, company = '100001') => ({ number, company });

describe('day rates', () => {
  it('keeps a valid rate per PO, in cents; removes it; ignores what cannot be one', () => {
    const map = withPoRate({}, po('95588'), 950.004, 1);
    assert.deepEqual(map, { '100001|95588': { r: 950, at: 1 } });
    assert.equal(rateOf(ratesMapOf(map), po('95588')), 950);
    assert.equal(rateOf(ratesMapOf(map), po('95588', '002')), null, 'per company');
    assert.equal(withPoRate(map, po('95588'), 950, 2), map, 'unchanged: nothing to write');
    assert.equal(withPoRate(map, po('95588'), 1100, 3)['100001|95588'].r, 1100);
    assert.deepEqual(withPoRate(map, po('95588'), null, 4), {}, 'removed');
    const none = {};
    assert.equal(withPoRate(none, po('95588'), null, 4), none, 'nothing to remove');
    for (const bad of [0, -5, NaN, 'x', MAX_RATE + 1, 0.001]) assert.equal(withPoRate(map, po('95588'), bad, 5), map, `refused: ${bad}`);
    assert.equal(withPoRate(map, po('abc'), 900, 5), map, 'not a PO number');
    assert.equal(validRate('1250.5'), 1250.5);
  });

  it('counts a PO in estimated days, one decimal', () => {
    const e = estimatedUnits(55000, 950);
    assert.equal(e.unit, 'J');
    assert.equal(e.estimated, true);
    assert.equal(e.ordered, 57.9);
    assert.equal(e.of(19000), 20);
    assert.equal(e.of(36000), 37.9);
    assert.equal(estimatedUnits(55000, null), null);
    assert.equal(estimatedUnits(55000, 0), null);
  });

  it('forgets POs Talentia\'s lists no longer show, keeps the latest set, and reads strictly', () => {
    const map = { ...withPoRate({}, po('1'), 500, 1), ...withPoRate({}, po('2'), 600, 2) };
    assert.deepEqual(Object.keys(prunePoRates(map, [po('2')])), ['100001|2']);
    assert.equal(prunePoRates(map, [po('1'), po('2')]), map);
    // Another company's lists read in full (1.64.1): this company's rates stay.
    const two = { ...map, ...withPoRate({}, po('9', '100002'), 700, 3) };
    assert.deepEqual(prunePoRates(two, [po('8', '100002')]), prunePoRates(two, [po('8', '100002')], '100002'), 'the company: the rows\' own');
    assert.deepEqual(Object.keys(prunePoRates(two, [po('8', '100002')])), ['100001|1', '100001|2']);
    assert.deepEqual(Object.keys(prunePoRates(two, [], '100002')), ['100001|1', '100001|2'], 'a company without POs left');
    const many = Object.fromEntries(Array.from({ length: MAX_RATES + 3 }, (_, i) => [`100001|${i + 1}`, { r: 100, at: i }]));
    const kept = compactPoRates(many);
    assert.equal(Object.keys(kept).length, MAX_RATES);
    assert.ok(!('100001|1' in kept), 'the oldest set goes first');
    assert.deepEqual(ratesMapOf({ x: { r: 1, at: 1 }, '100001|3': { r: -1 }, '100001|4': { r: '5' }, '100001|5': { r: 700, at: 9 }, '100001|6': null }),
      { '100001|5': { r: 700, at: 9 } });
  });

  it('counts a PO in its lines\' units first, else in days at the rate entered, and says it', () => {
    const own = unitsOfPo([{ quantity: 10, unit: 'J', unitPrice: 720, amount: 7200 }], { amount: 7200 }, 950);
    assert.deepEqual([own.estimated, own.price, unitsText(own, own.of(1440), 'en')], [undefined, 720, '2 J'], 'its own days win over a rate');
    const est = unitsOfPo([{ quantity: 0, amount: 55000 }], { amount: 55000 }, 950);
    assert.deepEqual([est.estimated, unitsText(est, est.of(2470), 'en'), unitsText(est, est.of(2470), 'fr')], [true, '≈ 2.6 J', '≈ 2,6 J']);
    assert.equal(unitsOfPo([{ quantity: 0, amount: 55000 }], { amount: 55000 }, null), null, 'no rate: no units');
  });
});
