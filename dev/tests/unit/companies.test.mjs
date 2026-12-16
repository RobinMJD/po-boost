import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  companyChoicesOf, companyLabel, companiesSetting, chosenCompanies, scopeKey, scopeCompanies, inScope, companyBatches, COMPANIES_PER_READ,
} from '../../../extension/lib/companies.js';
import { recordOrders, fullListAt, ledgerOf } from '../../../extension/lib/ledger.js';
import { fullListDue } from '../../../extension/lib/list-snapshot.js';
import { stillListed } from '../../../extension/lib/po-key.js';
import { columnsOf, showCompanyColumn } from '../../../extension/lib/stages.js';
import { mergeOrderLists } from '../../../extension/lib/talentia/service.js';
import { interfaceOf, withInterface } from '../../../extension/lib/features.js';

const NOW = Date.parse('2026-12-11T12:00:00');
const po = (company, number, extra = {}) => ({ id: `${company}-${number}`, company, number: String(number), description: `PO ${number}`, status: '2', amount: 100, raw: {}, ...extra });

describe('the companies a user may list (1.71)', () => {
  it('reads Talentia\'s company field: each code once, with its name, odd rows left out', () => {
    const answer = { data: [{ ukCode: '999001', libelleSociete: 'SOCIETE  999001 ' }, { ukCode: '999002', libelleSociete: 'TEST 999002' }, { ukCode: '999001' },
      { ukCode: 'bad code!' }, { libelleSociete: 'no code' }, null] };
    assert.deepEqual(companyChoicesOf(answer), [{ code: '999001', name: 'SOCIETE 999001' }, { code: '999002', name: 'TEST 999002' }]);
    assert.deepEqual(companyChoicesOf([{ ukCode: '999003', libelleSociete: '' }]), [{ code: '999003', name: '' }]);
    assert.deepEqual(companyChoicesOf('nothing'), []);
    assert.equal(companyLabel({ code: '999001', name: 'SOCIETE 999001' }), '999001 - SOCIETE 999001');
    assert.equal(companyLabel({ code: '999003', name: '' }), '999003');
  });

  it('lists every company offered by default, the one connected to first; those chosen otherwise; at least one', () => {
    const available = ['999002', '999001', '999003'];
    assert.deepEqual(chosenCompanies({ available, main: '999001' }), ['999001', '999002', '999003']);
    assert.deepEqual(chosenCompanies({ chosen: ['999003', '999002'], available, main: '999001' }), ['999002', '999003']);
    // None of those chosen offered any more: all of them.
    assert.deepEqual(chosenCompanies({ chosen: ['999999'], available, main: '999001' }), ['999001', '999002', '999003']);
    // Talentia not saying which: the company connected to; connected to one it did not offer: listed too.
    assert.deepEqual(chosenCompanies({ chosen: ['999002'], available: [], main: '999001' }), ['999001']);
    assert.deepEqual(chosenCompanies({ available: ['999001'], main: '999002' }), ['999002', '999001']);
    assert.equal(companiesSetting([]), null);
    assert.deepEqual(companiesSetting(['999001', '999001', 'x y', 7]), ['999001']);
  });

  it('a scope key per set of companies (one company\'s is its code), read five companies at a time', () => {
    assert.equal(scopeKey(['999002', '999001', '999002']), '999001,999002');
    assert.equal(scopeKey('999001'), '999001');
    assert.deepEqual(scopeCompanies('999001,999002'), ['999001', '999002']);
    assert.ok(inScope('999001,999002', '999002') && !inScope('999001,999002', '999003') && inScope('', '999009') && inScope('999001', '999001'));
    assert.ok(!inScope('999001', '10000'), 'a code, not a part of one');
    const seven = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C1'];
    assert.equal(COMPANIES_PER_READ, 5);
    assert.deepEqual(companyBatches(seven), [['C1', 'C2', 'C3', 'C4', 'C5'], ['C6', 'C7']]);
    assert.deepEqual(companyBatches(['999001']), [['999001']]);
  });

  it('keys every PO by its company and number: the same number in two companies is two POs', () => {
    const merged = mergeOrderLists([po('999001', 90001, { id: '' }), po('999002', 90001, { id: '' })], [po('999001', 90001, { id: '' })], 'jdoe');
    assert.deepEqual(merged.map((o) => `${o.company}|${o.number}`), ['999001|90001', '999002|90001']);
    const kept = stillListed([po('999001', 1)], '999001,999002');
    assert.ok(kept('999001|1') && !kept('999002|7') && kept('999003|7'), 'gone only from the companies read');
  });

  it('the ledger: a PO gone from the companies read only; their full list read when every one of them was', () => {
    let ledger = recordOrders(null, [po('999001', 1), po('999002', 2), po('999003', 3)], { company: '999001,999002,999003', complete: true, now: NOW - 1000 });
    ledger = recordOrders(ledger, [po('999001', 1)], { company: '999001,999002', complete: true, now: NOW });
    const gone = (n) => Object.values(ledgerOf(ledger)).find((e) => e.number === String(n)).goneAt;
    assert.equal(gone(1), null);
    assert.equal(gone(2), NOW);
    assert.equal(gone(3), null, 'another company\'s PO is never said gone');
    let full = recordOrders(null, [po('999001', 1, { source: 'closed' })], { company: '999001,999002', complete: true, lists: 'closed', now: NOW });
    assert.equal(fullListAt(full, '999001,999002'), NOW);
    assert.equal(fullListAt(full, '999002'), NOW);
    assert.equal(fullListAt(full, '999001,999003'), null, 'one of them never read in full');
    full = recordOrders(full, [], { company: '999003', complete: true, lists: 'closed', now: NOW + 5000 });
    assert.equal(fullListAt(full, '999001,999003'), NOW, 'the oldest of theirs');
    assert.equal(fullListDue({ company: '999001,999003', ledger: full, now: NOW + 6000 }), null);
    assert.equal(fullListDue({ company: '999001,999004', ledger: full, now: NOW + 6000 }), 'never');
  });

  it('the lists show each PO\'s company while several are listed, unless the columns were chosen', () => {
    try {
      assert.ok(!columnsOf({}, 'active').includes('company'));
      showCompanyColumn(true);
      assert.deepEqual(columnsOf({}, 'active').slice(0, 3), ['number', 'description', 'company']);
      assert.ok(!columnsOf({ columns: { active: ['number', 'description', 'supplier'] } }, 'active').includes('company'));
      assert.ok(columnsOf({ columns: { active: ['number', 'description', 'company'] } }, 'active').includes('company'));
    } finally {
      showCompanyColumn(false);
    }
  });

  it('the companies chosen are part of the interface a backup carries (null until chosen)', () => {
    assert.equal(interfaceOf({}).companies, null);
    assert.deepEqual(interfaceOf({ companies: ['999002', 'x y'] }).companies, ['999002']);
    assert.deepEqual(withInterface({}, { ...interfaceOf({}), companies: ['999003'] }).companies, ['999003']);
    assert.equal('companies' in withInterface({ companies: ['999001'] }, { ...interfaceOf({}), companies: null }), true, 'not chosen in the file: kept');
  });
});
