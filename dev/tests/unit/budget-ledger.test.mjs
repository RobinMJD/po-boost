import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { amountOf, dayOf, lineRefOf, lineCodes, withPoLines, poLinesOf, budgetFileOf, storedBudgetFile, readBudgetFileBackup } from '../../../extension/lib/budget-ledger.js';
import { parseOrgSettings, exportOrgSettings } from '../../../extension/lib/org-config.js';
import { parseOrgAddition, mergeOrgRaw } from '../../../extension/lib/org-merge.js';

describe('budget line IDs on PO lines', () => {
  const ref = lineRefOf({ budgets: { lineRef: { pattern: '^BL-\\d{5}$', searchLabels: true } } });

  it('recognises a budget line ID in the external reference, else in the labels when the organization says so', () => {
    assert.deepEqual(lineCodes({ reference: 'BL-00006', label: 'x' }, '', ref), ['BL-00006']);
    assert.deepEqual(lineCodes({ reference: 'see BL-00007 Q4', label: 'x' }, '', ref), ['BL-00007']);
    assert.deepEqual(lineCodes({ reference: 'Consulting', label: 'Analyst BL-00002 days' }, '', ref), ['BL-00002']);
    assert.deepEqual(lineCodes({ reference: '', label: 'Analyst' }, 'PO for BL-00011', ref), ['BL-00011']);
    assert.deepEqual(lineCodes({ reference: 'Consulting', label: 'Analyst BL-00002' }, '', lineRefOf({ budgets: { lineRef: { pattern: '^BL-\\d{5}$' } } })), [], 'labels not searched');
    // Without a pattern: the reference as it is.
    assert.deepEqual(lineCodes({ reference: 'ANY-REF', label: '' }, '', lineRefOf(null)), ['ANY-REF']);
    // Without a pattern, labels are never searched: no code shape is assumed (1.80.1).
    assert.deepEqual(lineCodes({ reference: '', label: 'ABC-GR-00094 run' }, '', lineRefOf({ budgets: { lineRef: { searchLabels: true } } })), []);
    assert.equal(lineRefOf({ budgets: { lineRef: { pattern: '(' } } }).pattern, null, 'a pattern that is not one: none');
  });

  it('takes the ID out of a reference that holds more than it, unless the pattern matches the reference whole (1.90.1)', () => {
    const lookaround = '(?<![A-Za-z0-9])[A-Z]{2,4}[-_](GR|HQ)[-_]\\d{5}(?!\\d)';
    const words = '\\b[A-Z]{2,4}[-_](GR|HQ)[-_]\\d{5}\\b';
    const { settings } = parseOrgSettings({ format: 'po-boost-organization', version: 2, talentia: { url: 'https://finance.example.test', signInName: 'acme' }, budgets: { lineRef: { pattern: lookaround } } });
    const around = lineRefOf(settings);
    assert.equal(around.source, lookaround, 'a lookbehind pattern accepted by the organization settings');
    const codes = (reference, r = around, label = '') => lineCodes({ reference, label }, '', r);
    assert.deepEqual(codes('XX-GR-99901 Some text'), ['XX-GR-99901']);
    assert.deepEqual(codes('XX_GR_99901_Some text'), ['XX_GR_99901']);
    assert.deepEqual(codes('TEST_HQ_99902'), ['TEST_HQ_99902'], 'the whole reference: as it is');
    assert.deepEqual(codes('XX-GR-99901 / TEST_HQ_99902'), ['XX-GR-99901', 'TEST_HQ_99902']);
    assert.deepEqual(codes('XX-GR-999011'), [], 'never part of a longer number');
    assert.deepEqual(codes('XX-GR-999011 Some text'), []);
    const w = lineRefOf({ budgets: { lineRef: { pattern: words } } });
    assert.deepEqual(codes('XX-GR-99901 Some text', w), ['XX-GR-99901']);
    assert.deepEqual(codes('Re: TEST-HQ-99902, Q4', w), ['TEST-HQ-99902']);
    assert.deepEqual(codes('XX-GR-999011', w), []);
    const anchored = lineRefOf({ budgets: { lineRef: { pattern: '^XX-GR-\\d{5}$' } } });
    assert.deepEqual(codes('XX-GR-99901', anchored), ['XX-GR-99901']);
    assert.deepEqual(codes('XX-GR-99901_Some text', anchored), ['XX-GR-99901']);
    assert.deepEqual(codes('XX-GR-999011', anchored), []);
  });

  it('keeps each PO\'s lines read (references, labels, amounts, dates only), a failed read keeping what it had', () => {
    const got = new Map([['999001|1', { lines: [{ reference: 'BL-00006', description: 'Days', amount: 100, receivedAmount: 40, realizationDate: '30/11/2026', person: 'DOE' }], missing: null }], ['999001|2', { lines: null, missing: 'failed' }]]);
    let kept = withPoLines(null, got, { now: 10, labels: new Map([['999001|1', 'Audit']]) });
    assert.deepEqual(poLinesOf(kept)['999001|1'], { at: 10, label: 'Audit', lines: [{ reference: 'BL-00006', label: 'Days', amount: 100, received: 40, date: '2026-11-30' }], missing: null });
    kept = withPoLines(kept, new Map([['999001|1', { lines: null, missing: 'failed' }]]), { now: 20 });
    assert.deepEqual([kept.pos['999001|1'].at, kept.pos['999001|1'].lines.length, kept.pos['999001|1'].missing, kept.pos['999001|2'].missing], [10, 1, 'failed', 'failed']);
  });

  it('reads amounts and days as files write them', () => {
    assert.deepEqual(['2 718 090,00', '2,718,090.00', '-17835.5', '(1 234 €)', '17835-', 'n/a', '-', ''].map(amountOf), [2718090, 2718090, -17835.5, -1234, -17835, null, null, null]);
    assert.deepEqual(['2026-11-30T00:00:00', '30/11/2026', 'soon'].map(dayOf), ['2026-11-30', '2026-11-30', '']);
  });

  it('still reads the budget file earlier versions kept, and their backups', () => {
    const file = budgetFileOf({ name: 'budget.csv', year: '2026', lines: [{ id: 'BL-1', label: 'Run', amount: '1 000,50' }, { id: '', amount: 3 }], at: 5 });
    assert.deepEqual(file, { v: 1, name: 'budget.csv', year: '2026', at: 5, lines: [{ id: 'BL-1', label: 'Run', amount: 1000.5 }] });
    assert.deepEqual(storedBudgetFile(file), file);
    const fail = () => { throw new Error('damaged'); };
    assert.equal(readBudgetFileBackup(file, { fail }).lines.length, 1);
    assert.throws(() => readBudgetFileBackup({ ...file, lines: [{ id: 'BL-1' }] }, { fail }));
  });
});

describe('budgets: the organization\'s settings', () => {
  const base = { format: 'po-boost-organization', version: 2, talentia: { url: 'https://finance.example.org', signInName: 'acme' } };
  it('reads budgets.lineRef and budgets.vdoc strictly, exports them, and merges them field by field', () => {
    const { settings } = parseOrgSettings({ ...base, budgets: { lineRef: { pattern: '^BL-\\d{5}$', searchLabels: true }, vdoc: { scope: 'uril://vdoc/workflowContainer/Org/WF/Budget:0/Budget', ledger: 'Tableau Budget' }, other: 1 } });
    assert.deepEqual(settings.budgets, { lineRef: { pattern: '^BL-\\d{5}$', searchLabels: true }, vdoc: { scope: 'uril://vdoc/workflowContainer/Org/WF/Budget:0/Budget', ledger: 'Tableau Budget' } });
    assert.deepEqual(exportOrgSettings(settings).budgets, settings.budgets);
    assert.equal(lineRefOf(settings).pattern.test('BL-00006'), true);
    const problem = (budgets, version = 2) => parseOrgSettings({ ...base, version, budgets }).problems?.[0]?.key;
    assert.equal(problem({ lineRef: { pattern: '(' } }), 'org.err.budgetsPattern');
    assert.equal(problem({ lineRef: { pattern: 'x'.repeat(201) } }), 'org.err.budgetsPattern');
    assert.equal(problem({ lineRef: { searchLabels: 'yes' } }), 'org.err.budgets');
    assert.equal(problem({ vdoc: { scope: 'https://elsewhere' } }), 'org.err.budgetsScope');
    assert.equal(problem([]), 'org.err.budgets');
    assert.equal(problem({ lineRef: {} }, 1), 'org.err.budgetsVersion');
    assert.equal(parseOrgSettings({ ...base, budgets: {} }).settings.budgets, undefined, 'empty: none');
    const added = parseOrgAddition({ version: 2, budgets: { lineRef: { pattern: '^X-\\d+$' } } });
    const merged = mergeOrgRaw(exportOrgSettings(settings), added.raw, { who: 'add-1' });
    assert.deepEqual(merged.raw.budgets, { lineRef: { pattern: '^X-\\d+$' }, vdoc: settings.budgets.vdoc });
    assert.equal(merged.sources['budgets.lineRef'], 'add-1');
    assert.equal(parseOrgAddition({ version: 1, budgets: {} }).problems[0].key, 'org.err.budgetsVersion');
  });
  it('reads budgets.vdoc.app (1.87): a VDoc application name, never the purchase order application; kept, exported and merged', () => {
    const vdoc = { url: 'https://vdoc.example.org', ordersApp: 'orders-app-1', process: 'OrderProcess', listBlock: 'OrderList', listTitle: 'My orders', sentState: 'Order mail sent' };
    const { settings } = parseOrgSettings({ ...base, vdoc, budgets: { vdoc: { app: ' budget-follow-up-0 ' } } });
    assert.deepEqual(settings.budgets, { vdoc: { app: 'budget-follow-up-0' } });
    assert.equal(settings.version, 2);
    assert.deepEqual(exportOrgSettings(settings).budgets, settings.budgets);
    const problem = (app) => parseOrgSettings({ ...base, vdoc, budgets: { vdoc: { app } } }).problems?.[0];
    for (const bad of ['orders-app-1', '..', 'a/b', 'x'.repeat(81), 12, 'app?x=1']) assert.deepEqual(problem(bad), { key: 'org.err.budgetsApp', path: 'budgets.vdoc.app' }, String(bad));
    assert.equal(parseOrgSettings({ ...base, vdoc, budgets: { vdoc: { app: '' } } }).settings.budgets, undefined, 'empty: none');
    const added = parseOrgAddition({ version: 2, budgets: { vdoc: { app: 'budget-app-2' } } });
    const merged = mergeOrgRaw(exportOrgSettings(settings), added.raw, { who: 'add-1' });
    assert.deepEqual(merged.raw.budgets.vdoc, { app: 'budget-app-2' });
    const clash = mergeOrgRaw(exportOrgSettings(settings), parseOrgAddition({ version: 2, budgets: { vdoc: { app: 'orders-app-1' } } }).raw, { who: 'add-2' });
    assert.equal(parseOrgSettings(clash.raw).problems?.[0]?.key, 'org.err.budgetsApp', 'the merge is checked as a whole');
  });
});
