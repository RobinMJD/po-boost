// Attributes of existing POs from a table (1.97, lib/attribute-import.js): the template, which column is which, and what the
// rows say, each left-out one with its reason. Made-up data.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { attributesOf } from '../../../extension/lib/attribute-defs.js';
import { attributeTemplateCsv, attributeTemplateXlsx, guessAttributeMapping, planAttributes } from '../../../extension/lib/attribute-import.js';
import { buildCsv } from '../../../extension/lib/csv.js';
import { buildXlsx } from '../../../extension/lib/xlsx.js';
import { readXlsxRows } from '../../../extension/lib/xlsx-read.js';
import { t, setLanguage } from '../../../extension/lib/i18n.js';
import { syncAttributes, attributeExport } from '../../../extension/ui/attributes-state.js';

globalThis.document ??= { documentElement: {} };
const translate = (lang, key) => { setLanguage(lang); return t(key); };
const DEFS = attributesOf({ list: [
  { key: 'team', name: { en: 'Team', fr: 'Équipe' }, kind: 'list', values: ['Team Alpha', { value: 'Support', fr: 'Assistance' }] },
  { key: 'period', name: { en: 'Period covered', fr: 'Période couverte' }, kind: 'period' },
  { key: 'contract', name: { en: 'Contract reference', fr: 'Référence du contrat' }, kind: 'text' },
] }, []).list;
const ORDERS = [{ company: '999001', number: '90001' }, { company: '999001', number: '90002' }, { company: '999001', number: '90003' }, { company: '999002', number: '90003' }];
const find = (po, company) => ORDERS.filter((o) => o.number === po && (!company || o.company === company));
const table = (headers, ...rows) => ({ headers, rows: rows.map((cells, i) => ({ n: i + 2, cells })) });
const plan = (tbl) => planAttributes(tbl, guessAttributeMapping(tbl, DEFS), DEFS, { find });

describe('importing attributes', () => {
  it('gives a template in each language whose headings map by themselves, the ticked POs already in it', async () => {
    for (const lang of ['en', 'fr']) {
      setLanguage(lang);
      const text = await new Blob([attributeTemplateCsv(DEFS, t, lang, { separator: ';', decimal: ',' }, [ORDERS[0]])]).text();
      const lines = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/).map((l) => l.split(';').map((c) => c.replace(/^"|"$/g, '')));
      assert.deepEqual(guessAttributeMapping(table(lines[0]), DEFS), { company: 0, po: 1, team: 2, period: 3, contract: 4 }, lang);
      assert.deepEqual(lines[1].slice(0, 3), ['999001', '90001', '']);
      assert.ok(attributeTemplateXlsx(DEFS, t, lang));
    }
  });

  it('finds columns by name in either language or key, and the PO by what its column holds', () => {
    assert.deepEqual(guessAttributeMapping(table(['Équipe', 'N° de commande', 'contract', 'Other']), DEFS), { po: 1, company: null, team: 0, period: null, contract: 2 });
    assert.equal(guessAttributeMapping(table(['Team', 'Ref'], ['Support', '90001'], ['Support', '']), DEFS).po, 1);
    assert.equal(guessAttributeMapping(table(['Team', 'Ref'], ['Support', 'A-1']), DEFS).po, null);
  });

  it('reads values as PO Boost writes them, whatever the language of the file', () => {
    const out = plan(table(['PO', 'Team', 'Period covered'], ['90001', 'assistance', 'Oct 2026 - Dec 2026'], ['90002', '', '']));
    assert.deepEqual(out.rows.map((r) => [r.order.number, r.key, r.value]), [['90001', 'team', 'Support'], ['90001', 'period', '2026 Q4']]);
    assert.deepEqual([out.pos, out.blank, out.skipped], [1, 1, []], 'an empty cell removes nothing');
  });

  it('gives back the periods and the dates of its own files, a month never made a date', async () => {
    const PERIODS = ['2027', '2027 - 2029', '2026 Nov', '2026 Q4 - 2027 Q1', '2026 Sep - 2027 Mar', '2027 H1'];
    const defs = attributesOf({ list: [{ key: 'period', name: 'Period', kind: 'period' }, { key: 'end', name: 'End', kind: 'date' }] }, []).list;
    const orders = PERIODS.map((_, i) => ({ company: '999001', number: String(90001 + i) }));
    const file = { name: 'x', columns: [{ header: 'PO', type: 'text' }, { header: 'Period', type: 'period' }, { header: 'End', type: 'date' }], rows: PERIODS.map((p, i) => [orders[i].number, p, `2026-11-0${i + 1}`]) };
    const back = (tbl) => planAttributes(tbl, guessAttributeMapping(tbl, defs), defs, { find: (po) => orders.filter((o) => o.number === po) });
    const wanted = PERIODS.flatMap((p, i) => [['period', p], ['end', `2026-11-0${i + 1}`]]);
    const csv = (await new Blob([buildCsv(file, { separator: ';', decimal: ',' })]).text()).replace(/^\uFEFF/, '');
    assert.match(csv, /90003;2026\u00a0Nov;/, 'one Excel would make a date');
    const lines = csv.trim().split(/\r?\n/).map((l) => l.split(';'));
    const sheet = await readXlsxRows(new Uint8Array(await new Blob([await buildXlsx([file])]).arrayBuffer()));
    for (const [head, ...rows] of [lines, sheet]) {
      const out = back(table(head, ...rows));
      assert.deepEqual([out.rows.map((r) => [r.key, r.value]), out.skipped], [wanted, []]);
    }
    // A month typed in Excel in a cell of its own: that month's first day, as a number.
    const typed = back(table(['PO', 'Period'], ['90001', '46327'], ['90002', '46328']));
    assert.deepEqual([typed.rows.map((r) => r.value), typed.skipped.map((s) => s.reason)], [['2026 Nov'], ['value']]);
  });

  it('takes back its own export of each kind with nothing changed', async () => {
    const defs = attributesOf({ list: [
      { key: 'team', name: { en: 'Team', fr: 'Équipe' }, kind: 'list', values: ['Team Alpha', { value: 'Support', fr: 'Assistance' }], multiple: true },
      { key: 'owner', name: { en: 'Owner', fr: 'Responsable' }, kind: 'person' },
      { key: 'seats', name: { en: 'Seats', fr: 'Places' }, kind: 'number' },
      { key: 'signed', name: { en: 'Signed', fr: 'Signé' }, kind: 'yesno' },
      { key: 'renewal', name: { en: 'Renewal', fr: 'Renouvellement' }, kind: 'period' },
      { key: 'due', name: { en: 'Due', fr: 'Échéance' }, kind: 'date' },
    ] }, []).list;
    const values = { team: 'Team Alpha; Support', owner: 'Jane EXAMPLE (jexample)', seats: '1234.5', signed: 'yes', renewal: '2026 Q4', due: '2027-01-31' };
    syncAttributes({ settings: {}, attributes: { defs, of: () => ({ state: 'ok', entries: Object.entries(values).map(([key, value]) => ({ key, value })) }) } });
    for (const lang of ['en', 'fr']) {
      setLanguage(lang);
      const cells = ['90001', ...defs.map((d) => String(attributeExport(ORDERS[0], d.key)))];
      const tbl = table(['PO', ...defs.map((d) => d.name[lang])], cells);
      const out = planAttributes(tbl, guessAttributeMapping(tbl, defs), defs, { find });
      assert.deepEqual(out.skipped, [], lang);
      assert.deepEqual(Object.fromEntries(out.rows.map((r) => [r.key, r.value])), values, lang);
    }
    setLanguage('en');
  });

  it('never takes "not read yet" or "not verified" of its own export for a value', () => {
    const said = ['en', 'fr'].flatMap((lang) => ['at.state.unread', 'at.state.unverified'].map((k) => translate(lang, k)));
    const out = plan(table(['PO', 'Contract reference'], ...said.map((s) => ['90001', s])));
    assert.deepEqual([out.rows, out.skipped, out.blank], [[], [], 4]);
  });

  it('leaves out what it cannot place, with the row and the reason', () => {
    const out = plan(table(['Company', 'PO', 'Team'],
      ['', 'none', 'Support'], ['', '99999', 'Support'], ['', '90003', 'Support'], ['999002', '90003', 'Support'], ['', '90001', 'Team Zeta'],
      ['', '90002', 'Support'], ['', '90002', 'Support'], ['', '90002', 'Team Alpha']));
    assert.deepEqual(out.skipped.map((s) => [s.n, s.reason]), [[2, 'noPo'], [3, 'noOrder'], [4, 'manyCompanies'], [6, 'value'], [9, 'twice']]);
    assert.equal(out.skipped[2].companies, '999001, 999002');
    assert.deepEqual(out.rows.map((r) => [r.order.company, r.order.number, r.value]), [['999002', '90003', 'Support'], ['999001', '90002', 'Support']], 'the first value said stays');
  });
});
