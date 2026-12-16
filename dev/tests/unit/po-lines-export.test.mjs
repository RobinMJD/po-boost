// Purchase orders exported with their lines (1.69, lib/po-lines-export.js): each line's cells, its budget line IDs as the
// organization's settings say (1.80.1: no code shape assumed), the table of lines (a PO without lines keeps a row saying why), its CSV guarded against formulas, the lines PO
// Boost knows reused and the others read one at a time, stopped when asked. Made-up data.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { budgetCodes, lineCells, linesTable, lineColumns, collectOrderLines, minutesLeft, linesToRead, MANY_LINE_READS } from '../../../extension/lib/po-lines-export.js';
import { buildCsv } from '../../../extension/lib/csv.js';
import { TalentiaError, ErrorKind } from '../../../extension/lib/talentia/http.js';
import { lineRefOf } from '../../../extension/lib/budget-ledger.js';

const t = (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key);
const ref = lineRefOf({ budgets: { lineRef: { pattern: '^BL-\\d{5}$', searchLabels: true } } });
const line = (over = {}) => ({
  id: '501', item: 'HONO_IT', reference: '', description: 'BL-00094 - Data engineer', quantity: 20, unit: 'J', unitPrice: 800, amount: 16000,
  receivedQuantity: 9, receivedAmount: 4000, realizationDate: '2027-03-31T00:00:00', ...over,
});

describe('purchase orders exported with their lines', () => {
  it('reads budget line IDs only as the organization says, no code shape assumed', () => {
    // The organization's pattern: in the reference, else the line's label, else its PO's.
    assert.equal(budgetCodes({ reference: 'BL-00007', description: 'BL-00001' }, '', ref), 'BL-00007');
    assert.equal(budgetCodes({ reference: '', description: 'BL-00094 - Q1' }, 'BL-00123 - PO', ref), 'BL-00094');
    assert.equal(budgetCodes({ reference: '', description: 'Data engineer' }, 'BL-00123 and BL-00124, BL-00123', ref), 'BL-00123, BL-00124');
    // No settings: the external reference as it is, and labels never searched, whatever they look like.
    assert.equal(budgetCodes({ reference: 'ANY-REF-1', description: 'ABC-GR-00094' }, 'XYZ-AB-123'), 'ANY-REF-1');
    assert.equal(budgetCodes({ reference: '', description: 'ABC-GR-00094 - Q1' }, 'XYZ-AB-123 - PO'), '');
    assert.equal(budgetCodes({ reference: '', description: 'ABC-GR-00094' }, '', lineRefOf({ budgets: { lineRef: { searchLabels: true } } })), '');
    assert.equal(budgetCodes({}, ''), '');
  });

  it('gives each line its cells: what is left from amounts, its realisation day, its budget code', () => {
    assert.deepEqual(lineCells(line(), 0, 'PO label', ref),
      [1, '501', 'HONO_IT', 'BL-00094 - Data engineer', 20, 'J', 800, 16000, 9, 4000, 15, 12000, '2027-03-31', 'BL-00094', '']);
    assert.equal(lineCells(line(), 0, 'PO label').at(-2), '', 'no settings: no ID read from a label');
    // A line received by amount (no quantity): what is left as an amount only; the unit as Talentia writes it.
    const byAmount = lineCells(line({ id: '502', description: 'Licences', quantity: 0, unit: '', unitPrice: 0, amount: 3000, receivedQuantity: 0, receivedAmount: 1000, realizationDate: '' }), 1, 'BL-00001 - PO', ref);
    assert.deepEqual(byAmount.slice(0, 1).concat(byAmount.slice(4)), [2, 0, '', 0, 3000, 0, 1000, 0, 2000, '', 'BL-00001', '']);
  });

  it('makes one row per line, the PO repeated, and one row for a PO without lines saying why', () => {
    const rows = [{ key: 'a', o: { description: 'BL-00094 - Two lines' } }, { key: 'b', o: { description: 'Closed' } }, { key: 'c', o: { description: 'Stopped' } }];
    const head = { columns: [{ header: 'PO', type: 'text' }, { header: 'Amount', type: 'money' }], rows: [['97001', 25000], ['97002', 100], ['97003', 50]] };
    const lines = {
      a: { lines: [line({ description: 'Data engineer' }), line({ id: '502', description: 'BL-00002 Architect', quantity: 10, unitPrice: 900, amount: 9000, receivedAmount: 0, receivedQuantity: 0 })], missing: null },
      b: { lines: null, missing: 'notListed' },
    };
    const table = linesTable({ name: 'Lines', head, rows, linesOf: (r) => lines[r.key], t, ref });
    assert.equal(table.columns.length, 2 + lineColumns(t).length);
    assert.deepEqual(table.rows.map((r) => [r[0], r[2], r[5], r.at(-2), r.at(-1)]), [
      ['97001', 1, 'Data engineer', 'BL-00094', ''],
      ['97001', 2, 'BL-00002 Architect', 'BL-00002', ''],
      ['97002', '', '', '', 'xl.missing.notListed'],
      ['97003', '', '', '', 'xl.missing.stopped'],
    ]);
    // A label a spreadsheet would run as a formula is written as text.
    const csv = buildCsv(linesTable({ name: 'x', head: { columns: head.columns, rows: [head.rows[0]] }, rows: [rows[0]], linesOf: () => ({ lines: [line({ description: '=HYPERLINK("x")' })] }), t }));
    assert.match(csv, /,'=HYPERLINK\(""x""\),|,"'=HYPERLINK\(""x""\)",/);
    assert.doesNotMatch(csv, /,=HYPERLINK/);
  });

  it('reuses the lines PO Boost knows, reads the others one at a time, and keeps what was read when stopped', async () => {
    const order = (n, over = {}) => ({ number: n, id: `9${n}`, company: '999001', ...over });
    const kept = new Map([['97001', { lines: [line()] }]]);
    const reads = [];
    let reading = 0;
    let most = 0;
    const ctrl = new AbortController();
    const service = {
      state: { status: 'connected' },
      cachedDetail: (kind, o) => (kind === 'lines' ? kept.get(o.number) : undefined),
      orderLines: async (o) => {
        reading += 1;
        most = Math.max(most, reading);
        reads.push(o.number);
        await new Promise((r) => setTimeout(r, 5));
        reading -= 1;
        if (o.number === '97003') throw new TalentiaError(ErrorKind.SERVER, 'down');
        if (o.number === '97004') return { lines: null };
        if (o.number === '97005') ctrl.abort();
        return { lines: [line({ id: `${o.number}1` })] };
      },
    };
    const items = ['97001', '97002', '97003', '97004', '97005', '97006'].map((n) => ({ key: n, order: order(n), readable: true }));
    items.push({ key: 'r', order: order('97007', { id: '' }), readable: false });
    const steps = [];
    const got = await collectOrderLines({ service, items, signal: ctrl.signal, onProgress: (p) => steps.push([p.done, p.toRead]) });
    assert.equal(most, 1, 'one at a time');
    assert.deepEqual(reads, ['97002', '97003', '97004', '97005']);
    assert.deepEqual([got.stopped, got.read, got.kept], [true, 4, 1]);
    assert.deepEqual([...got.lines].map(([k, v]) => [k, v.missing, v.lines?.length ?? null]), [
      ['97001', null, 1], ['r', 'notListed', null], ['97002', null, 1], ['97003', 'failed', null], ['97004', 'noView', null], ['97005', null, 1], ['97006', 'stopped', null],
    ]);
    assert.deepEqual(steps[0], [0, 5]);
    // Signed out: the rest said so, what was read kept.
    const out = await collectOrderLines({
      service: { ...service, cachedDetail: () => undefined, orderLines: async () => { throw new TalentiaError(ErrorKind.SIGNED_OUT, 'out'); } },
      items: items.slice(1, 3),
    });
    assert.deepEqual([out.stopped, [...out.lines.values()].map((v) => v.missing)], [true, ['signedOut', 'signedOut']]);
    assert.deepEqual([minutesLeft(30), minutesLeft(30, { done: 10, spent: 10000 }), minutesLeft(0)], [2, 1, 0]);
  });

  it('counts the POs Talentia must give the lines of, to say first how long a large export takes (1.81)', () => {
    const kept = new Set(['2']);
    const service = { cachedDetail: (kind, o) => (kind === 'lines' && kept.has(o.number) ? [] : undefined) };
    const items = ['1', '2', '3'].map((number, i) => ({ order: { number }, readable: i !== 2 }));
    assert.equal(linesToRead(service, items), 1, 'not those kept, nor those Talentia does not list');
    assert.ok(minutesLeft(MANY_LINE_READS) >= 60, 'a thousand POs: an hour or more, said before it starts');
  });
});
