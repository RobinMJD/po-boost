import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { paletteScore, searchPalette } from '../../../extension/lib/palette.js';

const items = [
  { kind: 'action', key: 'new', label: 'New purchase order', text: 'create start', idle: true },
  { kind: 'action', key: 'due', label: '3 receipts to do this month', text: 'receive receipts', idle: true },
  { kind: 'po', key: 'o:96301', number: '96301', label: 'PO 96301 · PRJ-01001 - Data Engineer - A. MARTIN', text: 'NORTHWIND IT SUP-TEST-1 jdoe', idle: true },
  { kind: 'po', key: 'o:96304', number: '96304', label: 'PO 96304 · Run Q3 2026 - Cloud licences', text: 'FABRIKAM CLOUD SUP-TEST-702' },
  { kind: 'po', key: 'o:95962', number: '95962', label: 'PO 95962 · Réseau - équipement', text: 'CONTOSO' },
  { kind: 'draft', key: 'd:1', label: 'Laptops - finance team', text: 'SUP-TEST-810 draft' },
  { kind: 'page', key: 'p:budgets', label: 'Budgets', idle: true },
  { kind: 'page', key: 'p:reports', label: 'Reports', idle: true },
  { kind: 'page', key: 's:closed', label: 'Purchase orders · Closed' },
];
const keys = (groups) => groups.map((g) => [g.kind, g.items.map((i) => i.key)]);

describe('quick search', () => {
  test('before anything is typed: what is offered (actions, POs needing the user, pages), in groups', () => {
    assert.deepEqual(keys(searchPalette(items, '  ')), [['action', ['new', 'due']], ['po', ['o:96301']], ['page', ['p:budgets', 'p:reports']]]);
  });

  test('a number finds the PO first: exact, then those starting so', () => {
    assert.deepEqual(keys(searchPalette(items, '96304')), [['po', ['o:96304']]]);
    assert.deepEqual(keys(searchPalette(items, '963'))[0], ['po', ['o:96301', 'o:96304']]);
    assert.equal(paletteScore(items[2], '96301'), 100);
    assert.ok(paletteScore(items[2], '963') > paletteScore(items[3], 'cloud'));
  });

  test('finds by any word, whatever the accents and case: a supplier, a description, a page, a draft', () => {
    assert.deepEqual(keys(searchPalette(items, 'fabrikam')), [['po', ['o:96304']]]);
    assert.deepEqual(keys(searchPalette(items, 'reseau EQUIP')), [['po', ['o:95962']]]);
    assert.deepEqual(keys(searchPalette(items, 'budg')), [['page', ['p:budgets']]]);
    assert.deepEqual(keys(searchPalette(items, 'laptops')), [['draft', ['d:1']]]);
    assert.deepEqual(searchPalette(items, 'nothing like it'), []);
  });

  test('the group of the best match comes first; a name starting with what is typed before a word inside one', () => {
    assert.deepEqual(keys(searchPalette(items, 're')), [['page', ['p:reports']], ['action', ['due', 'new']], ['po', ['o:95962']]],
      '"Reports" starts with it; "3 receipts…" and "Réseau" have a word that does; "create" only holds it');
    assert.deepEqual(keys(searchPalette(items, 'purchase')), [['page', ['s:closed']], ['action', ['new']]]);
  });

  test('finds “œ” and “ß” typed “oe” and “ss”, as every list does; a number still first', () => {
    const more = [{ kind: 'po', key: 'o:97001', number: '97001', label: 'PO 97001 · Œuvres d’art', text: 'ACME Straße' }, ...items];
    for (const q of ['oeuvre', 'strasse', "d'art"]) assert.deepEqual(keys(searchPalette(more, q)), [['po', ['o:97001']]], q);
    assert.equal(paletteScore(more[0], '97001'), 100);
  });

  test('keeps to each group\'s limit', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ kind: 'po', key: `o:${i}`, number: String(97000 + i), label: `PO ${97000 + i} · Item` }));
    assert.equal(searchPalette(many, 'item')[0].items.length, 8);
  });
});
