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
    const answer = { data: [{ ukCode: '100001', libelleSociete: 'SOCIETE  100001 ' }, { ukCode: '100002', libelleSociete: 'TEST 100002' }, { ukCode: '100001' },
      { ukCode: 'bad code!' }, { libelleSociete: 'no code' }, null] };
    assert.deepEqual(companyChoicesOf(answer), [{ code: '100001', name: 'SOCIETE 100001' }, { code: '100002', name: 'TEST 100002' }]);
    assert.deepEqual(companyChoicesOf([{ ukCode: '100003', libelleSociete: '' }]), [{ code: '100003', name: '' }]);
    assert.deepEqual(companyChoicesOf('nothing'), []);
    assert.equal(companyLabel({ code: '100001', name: 'SOCIETE 100001' }), '100001 - SOCIETE 100001');
    assert.equal(companyLabel({ code: '100003', name: '' }), '100003');
  });

  it('lists every company offered by default, the one connected to first; those chosen otherwise; at least one', () => {
    const available = ['100002', '100001', '100003'];
    assert.deepEqual(chosenCompanies({ available, main: '100001' }), ['100001', '100002', '100003']);
    assert.deepEqual(chosenCompanies({ chosen: ['100003', '100002'], available, main: '100001' }), ['100002', '100003']);
    // None of those chosen offered any more: all of them.
    assert.deepEqual(chosenCompanies({ chosen: ['999999'], available, main: '100001' }), ['100001', '100002', '100003']);
    // Talentia not saying which: the company connected to; connected to one it did not offer: listed too.
    assert.deepEqual(chosenCompanies({ chosen: ['100002'], available: [], main: '100001' }), ['100001']);
    assert.deepEqual(chosenCompanies({ available: ['100001'], main: '100002' }), ['100002', '100001']);
    assert.equal(companiesSetting([]), null);
    assert.deepEqual(companiesSetting(['100001', '100001', 'x y', 7]), ['100001']);
  });

  it('a scope key per set of companies (one company\'s is its code), read five companies at a time', () => {
    assert.equal(scopeKey(['100002', '100001', '100002']), '100001,100002');
    assert.equal(scopeKey('100001'), '100001');
    assert.deepEqual(scopeCompanies('100001,100002'), ['100001', '100002']);
    assert.ok(inScope('100001,100002', '100002') && !inScope('100001,100002', '100003') && inScope('', '100009') && inScope('100001', '100001'));
    assert.ok(!inScope('100001', '10000'), 'a code, not a part of one');
    const seven = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C1'];
    assert.equal(COMPANIES_PER_READ, 5);
    assert.deepEqual(companyBatches(seven), [['C1', 'C2', 'C3', 'C4', 'C5'], ['C6', 'C7']]);
    assert.deepEqual(companyBatches(['100001']), [['100001']]);
  });

  it('keys every PO by its company and number: the same number in two companies is two POs', () => {
    const merged = mergeOrderLists([po('100001', 90001, { id: '' }), po('100002', 90001, { id: '' })], [po('100001', 90001, { id: '' })], 'jdoe');
    assert.deepEqual(merged.map((o) => `${o.company}|${o.number}`), ['100001|90001', '100002|90001']);
    const kept = stillListed([po('100001', 1)], '100001,100002');
    assert.ok(kept('100001|1') && !kept('100002|7') && kept('100003|7'), 'gone only from the companies read');
  });

  it('the ledger: a PO gone from the companies read only; their full list read when every one of them was', () => {
    let ledger = recordOrders(null, [po('100001', 1), po('100002', 2), po('100003', 3)], { company: '100001,100002,100003', complete: true, now: NOW - 1000 });
    ledger = recordOrders(ledger, [po('100001', 1)], { company: '100001,100002', complete: true, now: NOW });
    const gone = (n) => Object.values(ledgerOf(ledger)).find((e) => e.number === String(n)).goneAt;
    assert.equal(gone(1), null);
    assert.equal(gone(2), NOW);
    assert.equal(gone(3), null, 'another company\'s PO is never said gone');
    let full = recordOrders(null, [po('100001', 1, { source: 'closed' })], { company: '100001,100002', complete: true, lists: 'closed', now: NOW });
    assert.equal(fullListAt(full, '100001,100002'), NOW);
    assert.equal(fullListAt(full, '100002'), NOW);
    assert.equal(fullListAt(full, '100001,100003'), null, 'one of them never read in full');
    full = recordOrders(full, [], { company: '100003', complete: true, lists: 'closed', now: NOW + 5000 });
    assert.equal(fullListAt(full, '100001,100003'), NOW, 'the oldest of theirs');
    assert.equal(fullListDue({ company: '100001,100003', ledger: full, now: NOW + 6000 }), null);
    assert.equal(fullListDue({ company: '100001,100004', ledger: full, now: NOW + 6000 }), 'never');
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
    assert.deepEqual(interfaceOf({ companies: ['100002', 'x y'] }).companies, ['100002']);
    assert.deepEqual(withInterface({}, { ...interfaceOf({}), companies: ['100003'] }).companies, ['100003']);
    assert.equal('companies' in withInterface({ companies: ['100001'] }, { ...interfaceOf({}), companies: null }), true, 'not chosen in the file: kept');
  });
});
