// lib/po-rates.js: a day rate the user enters for a PO whose lines have no number of days, to count it in estimated days.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { withPoRate, rateOf, ratesMapOf, prunePoRates, compactPoRates, estimatedUnits, validRate, unitsOfPo, unitsText, ownUnitsText, unitName, MAX_RATES, MAX_RATE } from '../../../extension/lib/po-rates.js';

const po = (number, company = '999001') => ({ number, company });

describe('day rates', () => {
  it('keeps a valid rate per PO, in cents; removes it; ignores what cannot be one', () => {
    const map = withPoRate({}, po('95588'), 950.004, 1);
    assert.deepEqual(map, { '999001|95588': { r: 950, at: 1 } });
    assert.equal(rateOf(ratesMapOf(map), po('95588')), 950);
    assert.equal(rateOf(ratesMapOf(map), po('95588', '002')), null, 'per company');
    assert.equal(withPoRate(map, po('95588'), 950, 2), map, 'unchanged: nothing to write');
    assert.equal(withPoRate(map, po('95588'), 1100, 3)['999001|95588'].r, 1100);
    assert.deepEqual(withPoRate(map, po('95588'), null, 4), {}, 'removed');
    const none = {};
    assert.equal(withPoRate(none, po('95588'), null, 4), none, 'nothing to remove');
    for (const bad of [0, -5, NaN, 'x', MAX_RATE + 1, 0.001]) assert.equal(withPoRate(map, po('95588'), bad, 5), map, `refused: ${bad}`);
    assert.equal(withPoRate(map, po('abc'), 900, 5), map, 'not a PO number');
    assert.equal(validRate('1250.5'), 1250.5);
  });

  it('counts a PO in estimated days, two decimals at most, never rounded before shown', () => {
    const e = estimatedUnits(55000, 950);
    assert.equal(e.unit, 'J');
    assert.equal(e.estimated, true);
    assert.equal(unitsText(e, e.ordered, 'en'), '≈ 57.89 days');
    assert.equal(unitsText(e, e.of(19000), 'en'), '≈ 20 days', 'no padding');
    assert.equal(unitsText(e, e.of(36000), 'en'), '≈ 37.89 days');
    // Days counted in quarters, at 1,000 a day.
    const q = estimatedUnits(55000, 1000);
    const days = (amounts, lang) => amounts.map((a) => unitsText(q, q.of(a), lang));
    assert.deepEqual(days([15750, 53250, 1750, 250, 18500], 'en'), ['≈ 15.75 days', '≈ 53.25 days', '≈ 1.75 days', '≈ 0.25 days', '≈ 18.5 days']);
    assert.deepEqual(days([15750, 53250, 1750], 'fr'), ['≈ 15,75 J', '≈ 53,25 J', '≈ 1,75 J']);
    // Half a hundredth, up: rounding the number first (1.005 × 100 = 100.4999…) would lose it.
    assert.deepEqual(days([1005, 1015], 'en'), ['≈ 1.01 days', '≈ 1.02 days']);
    assert.equal(estimatedUnits(55000, null), null);
    assert.equal(estimatedUnits(55000, 0), null);
  });

  it('keeps every decimal of a quantity of the lines\' units, two at most for one worked out from an amount', () => {
    const own = unitsOfPo([{ quantity: 10, unit: 'J', unitPrice: 720, amount: 7200 }], { amount: 7200 }, null);
    assert.equal(ownUnitsText(own, 0.125, 'en'), '0.125 days');
    assert.equal(unitsText(own, own.of(90), 'en'), '0.13 days');
    const est = estimatedUnits(7200, 1000);
    assert.equal(ownUnitsText(est, est.of(125), 'fr'), '≈ 0,13 J', 'an estimate is always worked out');
  });

  it('says Talentia\'s J as days in English, one or several as shown; as it is in French, and any other unit', () => {
    assert.deepEqual([1, 1.004, 0.5, 2, 0].map((n) => unitName('J', n, 'en')), ['day', 'day', 'days', 'days', 'days']);
    assert.deepEqual([unitName('J', 2, 'fr'), unitName('U', 2, 'en'), unitName(null, 1, 'en')], ['J', 'U', '']);
  });

  it('forgets POs Talentia\'s lists no longer show, keeps the latest set, and reads strictly', () => {
    const map = { ...withPoRate({}, po('1'), 500, 1), ...withPoRate({}, po('2'), 600, 2) };
    assert.deepEqual(Object.keys(prunePoRates(map, [po('2')])), ['999001|2']);
    assert.equal(prunePoRates(map, [po('1'), po('2')]), map);
    // Another company's lists read in full (1.64.1): this company's rates stay.
    const two = { ...map, ...withPoRate({}, po('9', '999002'), 700, 3) };
    assert.deepEqual(prunePoRates(two, [po('8', '999002')]), prunePoRates(two, [po('8', '999002')], '999002'), 'the company: the rows\' own');
    assert.deepEqual(Object.keys(prunePoRates(two, [po('8', '999002')])), ['999001|1', '999001|2']);
    assert.deepEqual(Object.keys(prunePoRates(two, [], '999002')), ['999001|1', '999001|2'], 'a company without POs left');
    const many = Object.fromEntries(Array.from({ length: MAX_RATES + 3 }, (_, i) => [`999001|${i + 1}`, { r: 100, at: i }]));
    const kept = compactPoRates(many);
    assert.equal(Object.keys(kept).length, MAX_RATES);
    assert.ok(!('999001|1' in kept), 'the oldest set goes first');
    assert.deepEqual(ratesMapOf({ x: { r: 1, at: 1 }, '999001|3': { r: -1 }, '999001|4': { r: '5' }, '999001|5': { r: 700, at: 9 }, '999001|6': null }),
      { '999001|5': { r: 700, at: 9 } });
  });

  it('counts a PO in its lines\' units first, else in days at the rate entered, and says it', () => {
    const own = unitsOfPo([{ quantity: 10, unit: 'J', unitPrice: 720, amount: 7200 }], { amount: 7200 }, 950);
    assert.deepEqual([own.estimated, own.price, unitsText(own, own.of(1440), 'en')], [undefined, 720, '2 days'], 'its own days win over a rate');
    const est = unitsOfPo([{ quantity: 0, amount: 55000 }], { amount: 55000 }, 950);
    assert.deepEqual([est.estimated, unitsText(est, est.of(2470), 'en'), unitsText(est, est.of(2470), 'fr')], [true, '≈ 2.6 days', '≈ 2,6 J']);
    assert.equal(unitsOfPo([{ quantity: 0, amount: 55000 }], { amount: 55000 }, null), null, 'no rate: no units');
  });
});
