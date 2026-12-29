import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { carriedFields, carriedLines, carriedDetails, tickedDetails, leftOutNeed, applyCarry, CARRY_FIELDS, CARRY_DETAILS } from '../../../extension/lib/carry.js';
import { newLine } from '../../../extension/lib/model.js';

const line = (o) => ({ ...newLine(), ...o });
const draft = () => ({
  company: '999001',
  supplier: { code: 'SUP-TEST-1', name: 'ACME' },
  description: 'Licences Q1',
  department: { code: 'TEST-ENTITY' },
  nature: { code: 'AUTRE' },
  headerNote: '',
  lines: [
    line({ category: { code: 'CAT' }, description: 'Seats', quantity: 3, unit: { code: 'U' }, unitPrice: 10, reference: 'Seats' }),
    line({ description: 'Support', quantity: 1, unitPrice: 50 }),
  ],
  linesSplit: 'resource',
  copiedFrom: { kind: 'talentia', label: 'PO 97704' },
});
const all = (d) => ({ fields: new Set(carriedFields(d)), lines: new Set(carriedLines(d)), details: new Set(carriedDetails(d)) });

describe('what a copy carries over', () => {
  test('only fields, lines and details with a value are offered', () => {
    const d = draft();
    assert.deepEqual(carriedFields(d), ['company', 'supplier', 'description', 'department', 'nature', 'linesSplit']);
    assert.ok(!carriedFields({ ...d, lines: d.lines.slice(0, 1) }).includes('linesSplit'), 'one line has no reason');
    assert.deepEqual(carriedLines({ ...d, lines: [...d.lines, newLine()] }), [0, 1]);
    assert.deepEqual(carriedDetails(d), ['item', 'reference', 'description', 'quantity', 'unit', 'unitPrice']);
  });

  test('a copy or a renewal starts with line descriptions unticked, everything else ticked', () => {
    const d = draft();
    assert.ok(!tickedDetails(d).includes('description'));
    assert.deepEqual(tickedDetails(d), carriedDetails(d).filter((x) => x !== 'description'));
    const out = applyCarry(d, { ...all(d), details: new Set(tickedDetails(d)) });
    assert.deepEqual(out.lines.map((l) => l.description), ['', '']);
    assert.equal(out.lines[0].reference, 'Seats', 'the reference has its own box');
    const renewal = { ...d, copiedFrom: { kind: 'renewal', label: 'PO 97704' } };
    assert.deepEqual(tickedDetails(renewal), tickedDetails(d));
  });

  test('everything kept is the draft, marked as chosen', () => {
    const d = draft();
    const out = applyCarry(d, all(d));
    assert.deepEqual(out, { ...d, copiedFrom: { ...d.copiedFrom, chosen: true } });
  });

  test('what is left out is empty, never the old value, and takes what depends on it', () => {
    const d = draft();
    const chosen = all(d);
    chosen.fields.delete('department');
    chosen.fields.delete('description');
    assert.equal(leftOutNeed(d, 'nature', chosen.fields), 'department');
    assert.equal(leftOutNeed(d, 'item', chosen.fields), 'department');
    const out = applyCarry(d, chosen);
    assert.deepEqual([out.description, out.department, out.nature, out.supplier.code], ['', null, null, 'SUP-TEST-1']);
    assert.deepEqual([out.lines[0].category, out.lines[0].unit, out.lines[0].quantity, out.lines[0].unitPrice], [null, null, 3, 10]);
    assert.equal(d.department.code, 'TEST-ENTITY', 'the source draft untouched');
  });

  test('why several lines is chosen like a field, and "one per budget year" goes only with the years', () => {
    const d = { ...draft(), linesSplit: 'year' };
    d.lines = d.lines.map((l, i) => ({ ...l, budgetYear: String(2030 + i) }));
    assert.equal(applyCarry(d, all(d)).linesSplit, 'year');
    const unticked = all(d);
    unticked.fields.delete('linesSplit');
    assert.equal(applyCarry(d, unticked).linesSplit, null);
    const noYears = all(d);
    noYears.details.delete('budgetYear');
    const out = applyCarry(d, noYears);
    assert.deepEqual([out.linesSplit, out.lines.map((l) => l.budgetYear)], [null, [null, null]]);
    const resource = { ...d, linesSplit: 'resource' };
    assert.equal(applyCarry(resource, noYears).linesSplit, 'resource');
  });

  test('lines and line details left out', () => {
    const d = draft();
    const out = applyCarry(d, { ...all(d), lines: new Set([1]), details: new Set(['description', 'quantity']) });
    assert.equal(out.lines.length, 1);
    assert.equal(out.linesSplit, null);
    assert.deepEqual([out.lines[0].description, out.lines[0].quantity, out.lines[0].unitPrice], ['Support', 1, null]);
    const none = applyCarry(d, { fields: new Set(), lines: new Set(), details: new Set(CARRY_DETAILS) });
    assert.deepEqual(none.lines, [newLine()], 'the form keeps one empty line');
    assert.equal(CARRY_FIELDS.filter((f) => (f === 'description' || f === 'headerNote' || f === 'company' ? none[f] : none[f] !== null)).length, 0);
  });
});
