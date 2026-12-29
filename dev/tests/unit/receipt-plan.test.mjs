// A receipt as PO Boost prepares it before anything opens in Talentia (lib/receipt-plan.js).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuantity, receiptPlan, checkReceipt, unitsOfLines } from '../../../extension/lib/receipt-plan.js';
import { Receipt } from '../../../extension/lib/talentia/receipt.js';

const line = (fields) => ({ description: 'Data Engineer', unit: 'J', quantity: 27, unitPrice: 720, amount: 19440, receivedQuantity: 0, receivedAmount: 0, ...fields });
const entries = (o) => new Map(Object.entries(o).map(([k, v]) => [Number(k), v]));

describe('receipt plan', () => {
  it('reads a quantity as typed, in either language, three decimals at most', () => {
    assert.deepEqual(['', '  ', '19,5', '2.25', '1,2345', '-1', 'abc'].map((s) => parseQuantity(s, 'fr')),
      [{ qty: 0 }, { qty: 0 }, { qty: 19.5 }, { qty: 2.25 }, { error: 'rd.tooPrecise' }, { error: 'rd.invalid' }, { error: 'rd.invalid' }]);
    assert.deepEqual(parseQuantity('19.5', 'en'), { qty: 19.5 });
  });

  it('tells what is still expected: a single line, all that is left on the PO', () => {
    const plan = receiptPlan({ amount: 19440, received: 7200 }, [line({ receivedQuantity: 27, receivedAmount: 7200 })]);
    assert.equal(plan.left, 12240);
    assert.deepEqual([plan.lines[0].expectedQuantity, plan.lines[0].expectedAmount, plan.lines[0].open], [17, 12240, true],
      'not the view\'s received quantity, which may not be what it seems');
  });

  it('tells it line by line on several lines only when the view adds up to the list\'s received amount', () => {
    const lines = [line({ quantity: 10, unitPrice: 100, amount: 1000, receivedQuantity: 4, receivedAmount: 400 }), line({ quantity: 5, unitPrice: 50, amount: 250, receivedQuantity: 5, receivedAmount: 250 })];
    const known = receiptPlan({ amount: 1250, received: 650 }, lines);
    assert.deepEqual(known.lines.map((l) => [l.expectedQuantity, l.expectedAmount, l.open]), [[6, 600, true], [0, 0, false]]);
    const unknown = receiptPlan({ amount: 1250, received: 900 }, lines);
    assert.deepEqual(unknown.lines.map((l) => [l.expectedQuantity, l.expectedAmount, l.open]), [[null, null, true], [null, null, true]]);
    const fromPage = receiptPlan({ amount: 1250, received: 900 }, lines.map((l, i) => ({ ...l, expectedQuantity: [3, 0][i], expectedAmount: [300, 0][i] })));
    assert.deepEqual(fromPage.lines.map((l) => [l.expectedQuantity, l.open]), [[3, true], [0, false]], 'a receipt page says it');
  });

  it('checks the quantities typed: not a number, more than expected on a line or on the PO; ready otherwise', () => {
    const plan = receiptPlan({ amount: 19440, received: 7200 }, [line()]);
    assert.equal(checkReceipt(plan, entries({}), 'en').ready, false, 'nothing typed');
    const ok = checkReceipt(plan, entries({ 0: '17' }), 'en');
    assert.deepEqual([ok.ready, ok.amount, [...ok.values]], [true, 12240, [[0, 17]]]);
    const over = checkReceipt(plan, entries({ 0: '17.5' }), 'en');
    assert.deepEqual([over.ready, over.lines[0].over, over.overTotal], [false, true, true]);
    const bad = checkReceipt(plan, entries({ 0: 'x' }), 'en');
    assert.deepEqual([bad.ready, bad.invalid, bad.lines[0].error], [false, true, 'rd.invalid']);
    const lines = [line({ quantity: 10, unitPrice: 100, amount: 1000 }), line({ quantity: 10, unitPrice: 100, amount: 1000 })];
    const unknown = receiptPlan({ amount: 2000, received: 1500 }, lines);
    const total = checkReceipt(unknown, entries({ 0: '3', 1: '3' }), 'en');
    assert.deepEqual([total.lines.some((l) => l.over), total.overTotal, total.ready], [false, true, false], 'per line unknown, the PO\'s left still counts');
    // Each line's amount as Talentia rounds it (1.64.1): half-up on the exact product, 0.5 × 300.03 = 150.015 → 150.02.
    const half = checkReceipt(receiptPlan({ amount: 300.03, received: 0 }, [line({ quantity: 1, unitPrice: 300.03, amount: 300.03 })]), entries({ 0: '0.5' }), 'en');
    assert.deepEqual([half.lines[0].amount, half.amount], [150.02, 150.02]);
  });

  it('receives a line of quantity 0 by its amount: what is expected of it, an amount typed in €, two decimals, more than expected said', () => {
    // As observed (licenses over 36 months): quantity and unit price 0, received by amount.
    const lines = [
      { description: 'Licences - 2027', quantity: 0, unitPrice: 0, amount: 258640.7, receivedQuantity: 0, receivedAmount: 43106.78 },
      { description: 'Licences - 2028', quantity: 0, unitPrice: 0, amount: 43106.78, receivedQuantity: 0, receivedAmount: 0 },
    ];
    const plan = receiptPlan({ amount: 301747.48, received: 43106.78 }, lines);
    assert.deepEqual(plan.lines.map((l) => [l.byAmount, l.expectedQuantity, l.expectedAmount, l.open]), [[true, null, 215533.92, true], [true, null, 43106.78, true]]);
    const ok = checkReceipt(plan, entries({ 0: '10 000,5', 1: '20000' }), 'fr');
    assert.deepEqual([ok.ready, ok.amount, [...ok.values]], [true, 30000.5, [[0, 10000.5], [1, 20000]]]);
    assert.equal(checkReceipt(plan, entries({ 0: '1,234' }), 'fr').lines[0].error, 'rd.tooPreciseAmount');
    assert.equal(checkReceipt(plan, entries({ 0: 'x' }), 'fr').lines[0].error, 'rd.invalidAmount');
    assert.equal(checkReceipt(plan, entries({ 1: '43106,79' }), 'fr').lines[1].over, true);
    const page = receiptPlan({ amount: 301747.48, received: 43106.78 }, lines.map((l, i) => ({ ...l, expectedAmount: [215533.92, 0][i] })));
    assert.deepEqual(page.lines.map((l) => l.open), [true, false], 'a receipt page says what is still expected');
  });

  it('works out the quantity left from the amount received, and takes a full quantity a rounded price falls short of (1.100)', () => {
    // Talentia's received quantity is not reliable: here it says all 20 were received, for €4,000 of €800 each.
    const plan = receiptPlan({ amount: 20000, received: 4000 }, [
      line({ quantity: 20, unitPrice: 800, amount: 16000, receivedAmount: 4000, receivedQuantity: 20 }), line({ quantity: 5, unitPrice: 800, amount: 4000 }),
    ]);
    assert.deepEqual([plan.lines[0].expectedQuantity, plan.lines[0].open], [15, true]);
    assert.equal(checkReceipt(plan, entries({ 0: '15' }), 'en').ready, true);
    assert.equal(checkReceipt(plan, entries({ 0: '15.001' }), 'en').lines[0].over, true);
    // 333 × €0.041 is €13.65: 13.65 / 0.041 is a little under 333.
    const tiny = receiptPlan({ amount: 13.65, received: 0 }, [line({ quantity: 333, unitPrice: 0.041, amount: 13.65 })]);
    assert.equal(checkReceipt(tiny, entries({ 0: '333' }), 'en').ready, true);
    assert.equal(checkReceipt(tiny, entries({ 0: '340' }), 'en').ready, false);
    // What a receipt page says is expected stays as it is.
    const page = receiptPlan({ amount: 13.65, received: 0 }, [line({ quantity: 333, unitPrice: 0.041, amount: 13.65, expectedQuantity: 100, expectedAmount: 4.1 })]);
    assert.equal(checkReceipt(page, entries({ 0: '100.1' }), 'en').lines[0].over, true);
  });

  it('keeps what Talentia should have computed when its figure differs (1.100)', () => {
    const received = { row: {}, byAmount: true, unitPrice: 0 };
    Receipt.prototype.take(received, { montantReceptionne: '90,00', tsweRowInfo: {} }, 100);
    assert.deepEqual([received.status, received.expected], ['mismatch', 100]);
  });

  it('counts a PO in units when every line has the same unit at the same price; otherwise none (percentages only)', () => {
    const day = (quantity, extra = {}) => ({ quantity, unit: 'J', unitPrice: 950, amount: quantity * 950, ...extra });
    const u = unitsOfLines([day(20), day(3), { quantity: 0, amount: 0 }]);
    assert.deepEqual([u.unit, u.price, u.ordered, u.of(950), u.of(18525)], ['J', 950, 23, 1, 19.5]);
    assert.equal(unitsOfLines([day(20), day(3, { unitPrice: 1000 })]), null, 'two prices');
    assert.equal(unitsOfLines([day(20), day(3, { unit: 'HRS' })]), null, 'two units');
    assert.equal(unitsOfLines([{ quantity: 0, unit: '', unitPrice: 0, amount: 55000 }]), null, 'a line by amount');
    assert.equal(unitsOfLines([]), null);
  });
});
