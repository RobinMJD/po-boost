import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  readBudgetRows, parseCsvRows, headerIndexOf, tableFrom, amountIn, guessLineMapping, guessLinkMapping, valuesIn, planLines, planLinks, poNumberIn, linesTable, linksTable,
} from '../../../extension/lib/budget-import.js';
import { withLinks } from '../../../extension/lib/budget-book.js';
import { lineRefOf } from '../../../extension/lib/budget-ledger.js';
import { buildXlsx } from '../../../extension/lib/xlsx.js';
import { IMPORT_COLUMNS, templateColumns, templateCsv, templateMapping, templateXlsx } from '../../../extension/lib/budget-templates.js';
import { csvFormatOf } from '../../../extension/lib/csv.js';
import { _dictionaries } from '../../../extension/lib/i18n.js';
import { ENCODINGS, decodeBytes } from '../../../extension/lib/text-encoding.js';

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

  it('an empty cell never erases; a line not in the file stays; only the cost centers kept', () => {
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

  it('a template filled under the old heading "Cost centre" is still read by its headings', () => {
    const old = tableOf('Budget ID;Name;Cost centre;Fiscal year;Budget;Forecast\nBL-1;Run;CC-TEST;2026;10;12');
    assert.deepEqual(templateMapping(old, 'lines'), { id: 0, name: 1, costCenter: 2, year: 3, budget: 4, forecast: 5 });
  });

  it('what it exports, it imports back unchanged', () => {
    const mine = book({ id: 'BL-1', name: 'Run', costCenter: 'CC-TEST', years: { 2025: { budget: 1, forecast: null }, 2026: { budget: 2, forecast: 3 } } }, { id: 'BL-2' });
    const x = linesTable(mine, { t: (key) => ({ 'bb.x.id': 'Budget ID', 'bb.x.name': 'Name', 'bb.x.costCenter': 'Cost center', 'bb.x.year': 'Year', 'bb.x.budget': 'Budget', 'bb.x.forecast': 'Forecast' })[key], name: 'x' });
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

describe('budget files: CSV separators and encodings', () => {
  // The bytes a program writes `text` with: a legacy encoding is the decoder's table read backward.
  function encode(text, encoding) {
    if (encoding === 'utf-8') return bytes(text);
    if (encoding.startsWith('utf-16')) {
      const out = new Uint8Array(Buffer.from(text, 'utf16le'));
      if (encoding === 'utf-16be') Buffer.from(out.buffer).swap16();
      return out;
    }
    const byte = new Map(Array.from({ length: 128 }, (_, i) => [decodeBytes(new Uint8Array([0x80 + i]), encoding), 0x80 + i]));
    return new Uint8Array([...text].map((c) => {
      const b = c.charCodeAt(0) < 0x80 ? c.charCodeAt(0) : byte.get(c);
      assert.notEqual(b, undefined, `${c} is not in ${encoding}`);
      return b;
    }));
  }
  const cellsOf = (file) => file.rows.map((r) => r.cells);

  it('finds the separator, whatever the cells and the first lines hold', () => {
    const cases = [
      [';', 'ID;Budget\nBL-1;1,50\nBL-2;2,75', ['BL-2', '2,75']],
      [',', 'ID,Name,Budget\nBL-1,"Desks; chairs\nand lamps",5', ['BL-1', 'Desks; chairs\nand lamps', '5']],
      ['\t', 'ID\tName\nBL-1\tRun, and build', ['BL-1', 'Run, and build']],
      ['|', 'ID|Name|Budget\nBL-1|Run, build|5', ['BL-1', 'Run, build', '5']],
      ['|', 'Test budget\nID|Name\nBL-1|Run', ['BL-1', 'Run']],
      [';', 'Budget; made up\nID;Name;Budget\nBL-1;Run;5\nBL-2;Build;6', ['BL-2', 'Build', '6']],
      [',', 'PO,Share\n999001|90001,50\n999001|90002,25', ['999001|90002', '25']],
      [';', 'PO\n999001|90001\n999001|90002', ['999001|90002']],
      [';', 'PO\n90001\n90002', ['90002']],
      [',', 'ID,Name,Budget', ['ID', 'Name', 'Budget']],
      [';', 'ID', ['ID']],
    ];
    for (const [separator, text, last] of cases) {
      const got = parseCsvRows(text);
      assert.deepEqual([got.separator, got.unsure, got.rows.at(-1).cells], [separator, false, last], JSON.stringify(text));
    }
    // Amounts alone are one column; two marks that fit as well are said, not guessed in silence.
    assert.equal(parseCsvRows('Amount\n1,50\n2,75').unsure, false);
    for (const text of ['a;b,c\nd;e,f', 'Report\nmade up\nfor a test\ntoday\nID,Name']) assert.equal(parseCsvRows(text).unsure, true, text);
    assert.equal(parseCsvRows('Report\nmade up\nfor a test\ntoday\nID,Name\nBL-1,Run').separator, ',');
  });

  it('follows Excel\'s "sep=" first line, which is not a row, unless the user chooses', () => {
    for (const first of ['sep=|', '"sep=|"', 'SEP=|;;']) {
      assert.deepEqual(parseCsvRows(`${first}\r\nID|Name\r\nBL-1|a;b;c`).rows, [{ n: 1, cells: ['ID', 'Name'] }, { n: 2, cells: ['BL-1', 'a;b;c'] }], first);
    }
    assert.deepEqual(parseCsvRows('sep=;\nID;Name', { separator: ',' }).rows, [{ n: 1, cells: ['ID;Name'] }]);
  });

  const ALL = 'ID;Name\nBL-1;Réseau été\nBL-2;Crédit d’équipe “Nord” – 12 €\nBL-3;Main-d’œuvre';
  const DOS = 'ID;Name\nBL-1;Réseau à côté\nBL-2;Matériel déjà prêt';

  it('reads each encoding without asking: accents, the euro sign, œ and curly quotes', async () => {
    const cases = [
      ['utf-8', ALL], ['utf-8', `\ufeff${ALL}`], ['utf-16le', `\ufeff${ALL}`], ['utf-16be', `\ufeff${ALL}`], ['utf-16le', ALL], ['utf-16be', ALL],
      ['windows-1252', ALL], ['macintosh', ALL], ['cp850', DOS],
      ['windows-1252', 'ID;Name\nBL-1;ÉQUIPE à Genève\nBL-2;Coût'], ['macintosh', 'ID;Name\nBL-1;Équipe\nBL-2;À côté, déjà'],
      ['windows-1252', 'ID;Name;Budget\nBL-1;Run;12 000,00 €'],
    ];
    for (const [encoding, text] of cases) {
      const file = await readBudgetRows(encode(text, encoding));
      assert.deepEqual([file.csv, cellsOf(file)], [{ encoding, separator: ';', bad: false, unsure: null }, cellsOf(parseCsvRows(text))], `${encoding} ${JSON.stringify(text.slice(0, 40))}`);
    }
    assert.equal(decodeBytes(new Uint8Array([0x82, 0x9d, 0xd5]), 'cp850'), 'éØı');
    assert.equal(decodeBytes(new Uint8Array([0x82, 0x9d, 0xe1]), 'cp437'), 'é¥ß');
    // A large file, its accents far from the start.
    const large = `ID;Name\n${'BL-1;Run\n'.repeat(20000)}BL-2;Réseau\nBL-3;Prêt`;
    const file = await readBudgetRows(encode(large, 'macintosh'));
    assert.deepEqual([file.csv.encoding, file.rows.at(-2).cells[1], file.rows.length], ['macintosh', 'Réseau', 20003]);
  });

  it('says when it cannot be sure, and reads as chosen', async () => {
    // One accented character alone: several encodings give a letter.
    const alone = await readBudgetRows(new Uint8Array([...bytes('ID;Name\nBL-1;'), 0x8a]));
    assert.equal(alone.csv.unsure, 'encoding');
    // The two DOS pages apart by one sign only: the likelier one, to be checked.
    const us = await readBudgetRows(encode('ID;Name\nBL-1;Frais généraux\nBL-2;Café ¥ à côté', 'cp437'));
    assert.deepEqual([us.csv.encoding, us.csv.unsure, us.rows[2].cells[1]], ['cp437', 'encoding', 'Café ¥ à côté']);
    // Another alphabet: not readable as Western European.
    const cyrillic = new Uint8Array([...bytes('ID;Name\nBL-1;'), 0xc1, 0xfe, 0xe4, 0xe6, 0xe5, 0xf2]);
    assert.equal((await readBudgetRows(cyrillic)).csv.unsure, 'encoding');
    const chosen = await readBudgetRows(cyrillic, { encoding: 'windows-1251' });
    assert.deepEqual([chosen.csv, chosen.rows[1].cells[1]], [{ encoding: 'windows-1251', separator: ';', bad: false, unsure: null }, 'Бюджет']);
    // A wrong choice shows its unreadable characters.
    const wrong = await readBudgetRows(encode(ALL, 'windows-1252'), { encoding: 'utf-8' });
    assert.deepEqual([wrong.csv.bad, wrong.csv.unsure], [true, 'unreadable']);
    // Text already broken in the file.
    assert.equal((await readBudgetRows(bytes('ID;Name\nBL-1;R\ufffdseau'))).csv.unsure, 'unreadable');
    assert.equal((await readBudgetRows(bytes('a;b\n1;2'), { separator: ',' })).rows.length, 2);
    for (const [encoding] of ENCODINGS) assert.ok(decodeBytes(bytes('ID;Name'), encoding), encoding);
  });

  it('a template filled and saved by Excel, in each of its CSV forms, is read by itself', async () => {
    const tFr = (key) => _dictionaries.fr[key];
    const row = ['BL-00001', 'Réseau « été » – 2 €', 'CC-TEST', '2026', '12000', '12500'];
    const headers = templateColumns('lines', tFr).map((c) => c.header);
    for (const separator of [';', ',']) for (const encoding of ['utf-8', 'windows-1252', 'macintosh']) {
      const text = `${encoding === 'utf-8' ? '\ufeff' : ''}${headers.join(separator)}\r\n${row.join(separator)}\r\n`;
      const file = await readBudgetRows(encode(text, encoding));
      const table = tableFrom(file.rows, headerIndexOf(file.rows));
      const mapping = guessLineMapping(table);
      assert.deepEqual([file.csv.encoding, file.csv.separator, IMPORT_COLUMNS.lines.map((c) => table.rows[0].cells[mapping[c.id]])], [encoding, separator, row], `${encoding} ${separator}`);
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
