import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  readBudgetRows, parseCsvRows, headerIndexOf, tableFrom, amountIn, guessLineMapping, guessLinkMapping, valuesIn, planLines, planLinks, poNumberIn, linesTable, linksTable,
} from '../../../extension/lib/budget-import.js';
import { withLinks } from '../../../extension/lib/budget-book.js';
import { lineRefOf } from '../../../extension/lib/budget-ledger.js';
import { buildXlsx } from '../../../extension/lib/xlsx.js';
import { IMPORT_COLUMNS, templateColumns, templateCsv, templateXlsx } from '../../../extension/lib/budget-templates.js';
import { csvFormatOf } from '../../../extension/lib/csv.js';
import { _dictionaries } from '../../../extension/lib/i18n.js';

const bytes = (s) => new TextEncoder().encode(s);
const tableOf = (csv) => tableFrom(parseCsvRows(csv).rows);
const book = (...lines) => ({ v: 1, lines });
const t = (key) => key;

// A yearly budget file: a title row, headings on row 2, 61 columns, budget and forecast apart, a row without an ID.
const WIDE = Array.from({ length: 52 }, (_, i) => `Extra ${i + 1}`);
const wideRow = (...cells) => [...cells, ...WIDE.map(() => '')].join(';');
const YEARLY = [
  wideRow('Test budget, made up', '', '', '', '', '', '', '', ''),
  ['Entity', 'Budget ID', 'Description', 'Cost center', 'Supplier', 'FY26 Budget', 'FY26 Forecast', 'Owner', 'Comment', ...WIDE].join(';'),
  wideRow('ACME', 'BL-10001', 'Run', 'CC-TEST-1', 'NORTHWIND', '12 000,00', '13 500,00', '', ''),
  wideRow('ACME', '', 'No ID yet', 'CC-TEST-1', '', '500', '', '', ''),
  '',
  wideRow('ACME', 'BL-10002', 'Build', 'CC-TEST-2', '', '2 000', '-', '', ''),
  wideRow('ACME', 'BL-10003', 'Audit', 'CC-TEST-1', '', '#REF!', '', '', ''),
  wideRow('ACME', 'BL-10001', 'Run', 'CC-TEST-1', '', '1000', '', '', ''),
].join('\r\n');

describe('budget files: reading', () => {
  it('finds the headings under a title, keeps each row\'s number, and guesses the columns', async () => {
    const file = await readBudgetRows(bytes(YEARLY));
    assert.equal(headerIndexOf(file.rows), 1);
    const table = tableFrom(file.rows);
    assert.deepEqual([table.headers.length, table.rows.map((r) => r.n)], [61, [3, 4, 6, 7, 8]]);
    assert.deepEqual(guessLineMapping(table), { id: 1, name: 2, costCenter: 3, budget: 5, forecast: 6, year: null });
  });

  it('reads any sheet of a workbook, its rows by their own number', async () => {
    const xlsx = buildXlsx([
      { name: 'Notes', columns: [{ header: 'Note', type: 'text' }], rows: [['x']] },
      { name: 'Lines', columns: [{ header: 'Budget line', type: 'text' }, { header: 'Budget', type: 'money' }], rows: [['BL-1', 1200.5], ['BL-2', 3]] },
    ]);
    const data = xlsx instanceof Uint8Array ? xlsx : new Uint8Array(await (await xlsx).arrayBuffer?.() ?? await xlsx);
    const first = await readBudgetRows(data);
    assert.deepEqual([first.sheets, first.sheet], [['Notes', 'Lines'], 0]);
    const second = await readBudgetRows(data, { sheet: 1 });
    assert.deepEqual(tableFrom(second.rows).rows.map((r) => [r.n, r.cells]), [[2, ['BL-1', '1200.5']], [3, ['BL-2', '3']]]);
    await assert.rejects(readBudgetRows(new Uint8Array([0, 0, 1])), { code: 'unreadable' });
  });

  it('reads quoted cells over several lines, tabs and commas; amounts as files write them', () => {
    assert.deepEqual(parseCsvRows('A,B\n"x, ""y""\nz",2\n\n3,4').rows, [{ n: 1, cells: ['A', 'B'] }, { n: 2, cells: ['x, "y"\nz', '2'] }, { n: 4, cells: ['3', '4'] }]);
    assert.deepEqual(['1.2E3', '\u22125', '', ' - ', '#REF!', '\u20ac 1,234.50'].map(amountIn), [{ value: 1200 }, { value: -5 }, { empty: true }, { empty: true }, { bad: true }, { value: 1234.5 }]);
    assert.deepEqual(['90001', '90001.0', 'PO 90001', '999001|90001', 'BL-90001', ''].map(poNumberIn), ['90001', '90001', '90001', '90001', null, null]);
  });
});

describe('budget files: what importing lines would change', () => {
  const table = tableOf(YEARLY);
  const mapping = guessLineMapping(table);

  it('new, changed, unchanged and skipped rows, each with its reason; the same ID twice is added up', () => {
    const plan = planLines(table, mapping, { book: null, fy: 2026, now: 1 });
    assert.deepEqual(plan.added.map((x) => [x.n, x.line.id, x.line.costCenter, x.line.years]), [
      [3, 'BL-10001', 'CC-TEST-1', { 2026: { budget: 13000, forecast: 13500 } }], [6, 'BL-10002', 'CC-TEST-2', { 2026: { budget: 2000, forecast: null } }],
    ]);
    assert.deepEqual(plan.skipped.map((x) => [x.n, x.reason, x.value]), [[4, 'noId', 'No ID yet'], [7, 'amount', '#REF!']]);
    assert.deepEqual(plan.merged, [{ id: 'BL-10001', year: 2026, rows: [3, 8] }]);
    const again = planLines(table, mapping, { book: book(...plan.lines), fy: 2026 });
    assert.deepEqual([again.added.length, again.changed.length, again.same.length], [0, 0, 2]);
  });

  it('an empty cell never erases; a line not in the file stays; only the cost centres kept', () => {
    const now = book({ id: 'bl_10002', name: 'Old name', years: { 2026: { budget: 1500, forecast: 1700 }, 2025: { budget: 3, forecast: null } }, rule: { dim: 'all' } }, { id: 'MINE' });
    const plan = planLines(table, mapping, { book: now, fy: 2026, costCenters: new Set(['CC-TEST-2']) });
    assert.deepEqual(plan.changed[0].changes, [{ field: 'name', from: 'Old name', to: 'Build' }, { field: 'costCenter', from: '', to: 'CC-TEST-2' }, { field: 'budget', year: 2026, from: 1500, to: 2000 }]);
    assert.deepEqual([plan.lines[0].id, plan.lines[0].years, plan.lines[0].rule.dim], ['bl_10002', { 2025: { budget: 3, forecast: null }, 2026: { budget: 2000, forecast: 1700 } }, 'all']);
    assert.deepEqual([plan.kept, plan.added.length, plan.skipped.filter((x) => x.reason === 'costCenter').length], [1, 0, 4]);
    assert.deepEqual(valuesIn(table, mapping.costCenter), [{ value: 'CC-TEST-1', count: 4 }, { value: 'CC-TEST-2', count: 1 }]);
  });

  it('a year column says each row\'s year', () => {
    const years = tableOf('Budget line;Year;Budget\nBL-1;2026;10\nBL-1;FY2027;20\nBL-1;soon;5');
    const plan = planLines(years, guessLineMapping(years), { fy: 2025 });
    assert.deepEqual(plan.added[0].line.years, { 2026: { budget: 10, forecast: null }, 2027: { budget: 20, forecast: null } });
    assert.deepEqual(plan.skipped.map((x) => x.reason), ['year']);
  });

  it('what it exports, it imports back unchanged', () => {
    const mine = book({ id: 'BL-1', name: 'Run', costCenter: 'CC-TEST', years: { 2025: { budget: 1, forecast: null }, 2026: { budget: 2, forecast: 3 } } }, { id: 'BL-2' });
    const x = linesTable(mine, { t: (key) => ({ 'bb.x.id': 'Budget ID', 'bb.x.name': 'Name', 'bb.x.costCenter': 'Cost centre', 'bb.x.year': 'Year', 'bb.x.budget': 'Budget', 'bb.x.forecast': 'Forecast' })[key], name: 'x' });
    const csv = tableOf([x.columns.map((c) => c.header).join(';'), ...x.rows.map((r) => r.map((v) => v ?? '').join(';'))].join('\n'));
    const mapping2 = guessLineMapping(csv);
    assert.deepEqual(mapping2, { id: 0, name: 1, costCenter: 2, year: 3, budget: 4, forecast: 5 });
    const plan = planLines(csv, mapping2, { book: mine, fy: 2026 });
    assert.deepEqual([plan.added.length, plan.changed.length, plan.same.length, plan.skipped.length], [0, 0, 2, 0]);
  });
});

describe('budget files: the empty templates to start from', () => {
  const tFor = (lang) => (key) => _dictionaries[lang][key];
  const data = {
    lines: { id: 'BL-00001', name: 'Run', costCenter: 'CC-TEST', year: '2026', budget: '12000', forecast: '12500' },
    links: { id: 'BL-00001', company: '999001', po: '90001', share: '50', year: '2026' },
  };
  const guess = { lines: guessLineMapping, links: guessLinkMapping };
  const csvCell = (v, sep) => (v.includes(sep) || v.includes('"') ? `"${v.replace(/"/g, '""')}"` : v);

  // What the user does: opens the template, types their rows under its headings, saves.
  async function filled(kind, lang, ext) {
    const t = tFor(lang);
    const columns = templateColumns(kind, t);
    const row = columns.map((c) => data[kind][c.id]);
    if (ext === 'csv') {
      const format = csvFormatOf(lang);
      return bytes(`${templateCsv(kind, t, format)}${row.map((v) => csvCell(v, format.separator)).join(format.separator)}\r\n`);
    }
    const template = await readBudgetRows(await templateXlsx(kind, t));
    return buildXlsx([{ name: template.sheets[0], columns: template.rows[0].cells.map((header) => ({ header, type: 'text' })), rows: [row] }]);
  }

  it('every column of a filled template is found by itself, in both formats and both languages', async () => {
    for (const kind of ['lines', 'links']) for (const lang of ['en', 'fr']) for (const ext of ['csv', 'xlsx']) {
      const file = await readBudgetRows(await filled(kind, lang, ext));
      const table = tableFrom(file.rows, headerIndexOf(file.rows));
      const mapping = guess[kind](table);
      const read = Object.fromEntries(IMPORT_COLUMNS[kind].map((c) => [c.id, table.rows[0].cells[mapping[c.id]]]));
      assert.deepEqual(read, data[kind], `${kind} ${lang} ${ext}`);
      assert.deepEqual(table.headers, templateColumns(kind, tFor(lang)).map((c) => c.header));
    }
  });

  it('an empty template has no rows, and no example can be imported by accident', async () => {
    for (const kind of ['lines', 'links']) for (const lang of ['en', 'fr']) {
      const t = tFor(lang);
      for (const source of [bytes(templateCsv(kind, t, csvFormatOf(lang))), await templateXlsx(kind, t)]) {
        const file = await readBudgetRows(source);
        assert.deepEqual(tableFrom(file.rows, headerIndexOf(file.rows)).rows, []);
      }
      // "How to fill it", should it be picked in the dialog.
      const how = await readBudgetRows(await templateXlsx(kind, t), { sheet: 1 });
      const mapping = guess[kind](tableFrom(how.rows, headerIndexOf(how.rows)));
      assert.ok(IMPORT_COLUMNS[kind].some((c) => c.required && mapping[c.id] == null), `${kind} ${lang} ${JSON.stringify(mapping)}`);
    }
  });
});

describe('budget files: thousands or decimals', () => {

  const amounts = (...cells) => {
    const plan = planLines(tableOf(['ID;Budget', ...cells.map((c, i) => `BL-${i};${c}`)].join('\n')), { id: 0, name: null, costCenter: null, budget: 1, forecast: null, year: null }, { fy: 2026 });
    return [plan.added.map((x) => x.line.years[2026].budget), plan.unsure?.value ?? null];
  };
  it('the file\'s other amounts say what "800,000" is; unsure when none does', () => {
    assert.deepEqual(amounts('800,000', '1,200,000'), [[800000, 1200000], null]);
    assert.deepEqual(parseCsvRows('My budget\nID;Budget;Forecast\nBL-1;800,000;900,000\nBL-2;1,200,000;1,300,000').rows[3].cells, ['BL-2', '1,200,000', '1,300,000']);
    assert.deepEqual(amounts('800,000', '12.50'), [[800000, 12.5], null]);
    assert.deepEqual(amounts('1,250', '1 234,5'), [[1.25, 1234.5], null]);
    assert.deepEqual(amounts('800.000', '1.200.000,00'), [[800000, 1200000], null]);
    assert.deepEqual(amounts('800,000', '250'), [[800000, 250], '800,000']);
    assert.deepEqual(amounts('800.000'), [[800000], '800.000']);
    assert.deepEqual(amounts('1.234', '5000.5'), [[1.23, 5000.5], null]);
    assert.deepEqual(amounts('-800,000', '(1,200,000)'), [[-800000, -1200000], null]);
  });
});

describe('budget files: what importing links would change', () => {
  it('shares above 100 % in all are refused, not scaled down; a row left nothing is said; shares keep their decimals', () => {
    const plan = (rows, more = {}) => planLinks(tableOf(['ID;PO;Company;Share', ...rows].join('\n')), { id: 0, po: 1, company: 2, share: 3, year: null }, { book: book({ id: 'BL-1' }, { id: 'BL-2' }), now: 1, ...more });
    const over = plan(['BL-1;90001;999001;80', 'BL-9;90001;999001;40', 'BL-1;90002;999001;100', 'BL-8;90002;999001;']);
    assert.deepEqual(over.pos, { '999001|90002': [{ id: 'BL-1', share: 1, fy: null }] });
    assert.deepEqual(over.skipped.map((x) => [x.n, x.reason]), [[2, 'over'], [5, 'noShare']]);
    assert.deepEqual([over.created, over.lines.length], [[], 2], 'no line for an ID nothing is linked to');
    assert.deepEqual(plan(['BL-1;90001;999001;0.125', 'BL-2;90001;999001;0.875']).pos['999001|90001'].map((p) => p.share), [0.125, 0.875]);
    const thirds = plan(['BL-1;90001;999001;33.34', 'BL-2;90001;999001;66.67']).pos['999001|90001'];
    assert.ok(Math.abs(thirds[0].share + thirds[1].share - 1) < 1e-9);
  });

  const companiesOf = (n) => ({ 90001: ['999001'], 90002: ['999001', '999002'] })[n] || [];
  it('one PO on several IDs is shared equally unless shares are given; companies found by number', () => {
    const table = tableOf('Budget ID;PO number;Company;Share %\nBL-1;90001;;\nBL-2;90001;;\nBL-1;90002;;\nBL-1;90002;999002;25\nBL-9;90002;999002;75\n;90003;999001;\nBL-1;soon;;\nBL-1;90004;;\nBL-1;90005;999001;');
    const mapping = guessLinkMapping(table);
    assert.deepEqual(mapping, { id: 0, po: 1, company: 2, share: 3, year: null });
    const plan = planLinks(table, mapping, { book: book({ id: 'BL-1' }, { id: 'BL-2' }), links: null, companiesOf, isSeen: (key) => key !== '999001|90005', now: 1 });
    assert.deepEqual(plan.pos, {
      '999001|90001': [{ id: 'BL-1', share: 0.5, fy: null }, { id: 'BL-2', share: 0.5, fy: null }],
      '999002|90002': [{ id: 'BL-1', share: 0.25, fy: null }, { id: 'BL-9', share: 0.75, fy: null }],
      '999001|90005': [{ id: 'BL-1', share: 1, fy: null }],
    });
    assert.deepEqual(plan.skipped.map((x) => [x.n, x.reason]), [[4, 'manyCompanies'], [7, 'noId'], [8, 'noPo'], [9, 'noCompany']]);
    assert.deepEqual([plan.created.map((x) => x.line.id), plan.unseen], [['BL-9'], 1]);
    assert.deepEqual(planLinks(table, mapping, { book: book({ id: 'BL-1' }, { id: 'BL-2' }), companiesOf, create: false }).skipped.filter((x) => x.reason === 'unknownId').map((x) => x.id), ['BL-9']);
  });

  it('says what changes and what is the same; the links it exports, it imports back', () => {
    const links = withLinks(null, [['999001|90001', [{ id: 'BL-1', share: 1 / 3 }, { id: 'BL-2', share: 2 / 3, fy: 2027 }]], ['999001|90007', [{ id: 'BL-1', share: 1 }]]]);
    const mine = book({ id: 'BL-1' }, { id: 'BL-2' });
    const x = linksTable(links, { t: (key) => ({ 'bb.x.id': 'Budget ID', 'bb.x.company': 'Company', 'bb.x.po': 'PO', 'bb.x.share': 'Share %', 'bb.x.year': 'Year' })[key], name: 'x' });
    const table = tableOf([x.columns.map((c) => c.header).join(';'), ...x.rows.map((r) => r.join(';'))].join('\n'));
    const mapping = guessLinkMapping(table);
    assert.deepEqual(mapping, { id: 0, company: 1, po: 2, share: 3, year: 4 });
    assert.deepEqual([planLinks(table, mapping, { book: mine, links }).same.length], [2]);
    const moved = planLinks(tableOf('Budget ID;PO\nBL-2;90001'), { id: 0, po: 1, company: null, share: null, year: null }, { book: mine, links, companiesOf });
    assert.deepEqual([moved.changed.length, moved.changed[0].before.length, moved.changed[0].parts], [1, 2, [{ id: 'BL-2', share: 1, fy: null }]]);
  });

  it('the organization\'s pattern finds the ID column whatever its name', () => {
    const table = tableOf('Key,PO,Note\nBL-00001,90001,BL-00001 run\nBL-00002,90002,x');
    assert.equal(guessLinkMapping(table, lineRefOf({ budgets: { lineRef: { pattern: '^BL-\\d{5}$' } } })).id, 0);
  });
});
