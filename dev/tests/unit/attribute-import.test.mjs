// Attributes of existing POs from a table (1.97, lib/attribute-import.js): the template, which column is which, and what the
// rows say, each left-out one with its reason. Made-up data.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { attributesOf } from '../../../extension/lib/attribute-defs.js';
import { attributeTemplateCsv, attributeTemplateXlsx, guessAttributeMapping, planAttributes } from '../../../extension/lib/attribute-import.js';
import { t, setLanguage } from '../../../extension/lib/i18n.js';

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
    assert.deepEqual(out.rows.map((r) => [r.order.number, r.key, r.value]), [['90001', 'team', 'Support'], ['90001', 'period', 'Q4 2026']]);
    assert.deepEqual([out.pos, out.blank, out.skipped], [1, 1, []], 'an empty cell removes nothing');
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
