import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { nextPeriod, renewText, renewDraft, renewalOf, renewedBy, purchaseStem, samePurchase, renewHiddenOf, withRenewHidden, renewHiddenMapOf, remindOn } from '../../../extension/lib/renew.js';
import { copiedFromOrder, keptHeader, keptEnough } from '../../../extension/lib/model.js';

const Q4 = { start: '2026-10-01', end: '2026-12-31', source: 'description' };
const again = (text, p, opts = {}) => renewText(text, nextPeriod(p).shift, { year: 2026, within: p, ...opts }).text;

describe('the next period', () => {
  test('moves whole months by their number (a month\'s last day stays its last day), else by days', () => {
    assert.deepEqual(nextPeriod(Q4), { start: '2027-01-01', end: '2027-03-31', shift: { months: 3 } });
    assert.deepEqual(nextPeriod({ start: '2026-07-01', end: '2026-09-30' }), { start: '2026-10-01', end: '2026-12-31', shift: { months: 3 } });
    assert.deepEqual(nextPeriod({ start: '2027-01-01', end: '2027-02-28' }), { start: '2027-03-01', end: '2027-04-30', shift: { months: 2 } });
    assert.deepEqual(nextPeriod({ start: '2026-10-15', end: '2027-01-14' }), { start: '2027-01-15', end: '2027-04-16', shift: { days: 92 } });
  });
});

describe('a description renewed', () => {
  test('says the next period as the old one was written', () => {
    assert.equal(again('Run Q4 2026 - Cloud licences', Q4), 'Run Q1 2027 - Cloud licences');
    assert.equal(again('Maintenance T4 2026', Q4), 'Maintenance T1 2027');
    assert.equal(again("Support Q4'26", Q4), "Support Q1'27");
    assert.equal(again('Run 2026-Q4', Q4), 'Run 2027-Q1');
    assert.equal(again('Licences S2 2026', { start: '2026-07-01', end: '2026-12-31' }), 'Licences S1 2027');
    assert.equal(again('Office 365 licenses 2026', { start: '2026-01-01', end: '2026-12-31' }), 'Office 365 licenses 2027');
    assert.equal(again('Run 01/10/2026 - 31/12/2026', Q4), 'Run 01/01/2027 - 31/03/2027');
    assert.equal(again('Run 10/2026 - 12/2026', Q4), 'Run 01/2027 - 03/2027');
    assert.equal(again('Run 4e trimestre 2026', Q4), 'Run 1er trimestre 2027');
  });

  test('keeps months\' names in their language, form and case', () => {
    assert.equal(again('Run Oct-Dec 2026', Q4, { lang: 'fr' }), 'Run Jan-Mar 2027', '"Dec" without its accent is English');
    assert.equal(again('Run 1er octobre au 31 décembre 2026', Q4), 'Run 1er janvier au 31 mars 2027');
    assert.equal(again('Run 1st Oct to 31st Dec 2026', Q4), 'Run 1st Jan to 31st Mar 2027');
    assert.equal(again('Data Engineer NOV 2026', { start: '2026-11-01', end: '2026-11-30' }), 'Data Engineer DEC 2026');
    assert.equal(again('Data Engineer Novembre 2026', { start: '2026-11-01', end: '2026-11-30' }), 'Data Engineer Décembre 2026');
  });

  test('keeps a list it cannot write anew; "Sept" is English too (1.93.1)', () => {
    const list = renewText('Run Q1, Q2 2026', nextPeriod({ start: '2026-01-01', end: '2026-06-30' }).shift, { year: 2026 });
    assert.deepEqual(list, { text: 'Run Q1, Q2 2026', named: true, changed: false });
    assert.equal(again('Run Q1+Q2+Q3+Q4 2026', { start: '2026-01-01', end: '2026-12-31' }), 'Run Q1+Q2+Q3+Q4 2027', 'a whole year: only the year moves');
    assert.equal(again('Run Sept-Dec 2026', { start: '2026-09-01', end: '2026-12-31' }, { lang: 'fr' }), 'Run Jan-Apr 2027');
  });

  test('is left as it was when the new period cannot be written alike, or none is named', () => {
    assert.equal(again('Support 2026 Q4', Q4), 'Support 2027 Q1');
    assert.equal(again('Support 2026 Oct - 2026 Dec', Q4), 'Support 2027 Jan - 2027 Mar', 'the year first');
    const mixed = renewText('Q4 2026 + Jan 2027', nextPeriod({ start: '2026-10-01', end: '2027-01-31' }).shift, { year: 2026 });
    assert.deepEqual(mixed, { text: 'Q4 2026 + Jan 2027', named: true, changed: false }, 'a quarter moved by four months is no quarter');
    assert.deepEqual(renewText('PRJ-01001 - Data Engineer', { months: 3 }, { year: 2026 }), { text: 'PRJ-01001 - Data Engineer', named: false, changed: false });
    assert.equal(again('Q3 2026 then Q4 2026', Q4), 'Q3 2026 then Q1 2027', 'only what the renewed period covers moves');
  });
});

describe('a renewal draft', () => {
  const source = {
    company: '999001', supplier: { code: 'F1', label: 'FABRIKAM CLOUD' }, description: 'Run Q4 2026 - Cloud licences',
    department: { code: 'D1', label: 'IT' }, nature: { code: 'N1', label: 'Licences' }, headerNote: 'Licences Q4 2026', linesSplit: 'year',
    lines: [{ item: { code: 'I1', label: 'Licence' }, budgetYear: '2026', reference: 'Q4 2026 seats', description: '', quantity: 10, unit: { code: 'U' }, unitPrice: 300 },
      { item: { code: 'I1', label: 'Licence' }, budgetYear: '2027', reference: null, description: '', quantity: 2, unit: { code: 'U' }, unitPrice: 300 }],
  };
  const order = { number: '96304', company: '999001', date: '2026-09-20', realizationDate: '2026-12-31' };

  test('keeps the purchase and moves its texts and budget years to the next period, its expected delivery date left to choose', () => {
    const { draft, next, text } = renewDraft(source, { order, period: Q4 });
    assert.deepEqual(next, { start: '2027-01-01', end: '2027-03-31', shift: { months: 3 } });
    assert.equal(text, 'updated');
    const { basis, from, ...copied } = draft.copiedFrom;
    assert.deepEqual(copied, { kind: 'renewal', label: 'PO 96304', next: { start: '2027-01-01', end: '2027-03-31' }, text: 'updated' });
    assert.equal(from.number, '96304', 'linked to the PO renewed once sent (1.70)');
    assert.ok(basis);
    assert.equal(draft.description, 'Run Q1 2027 - Cloud licences');
    assert.equal(draft.headerNote, 'Licences Q1 2027');
    assert.deepEqual(draft.lines.map((l) => [l.budgetYear, l.reference, l.quantity, l.unitPrice]), [['2027', 'Q1 2027 seats', 10, 300], ['2028', null, 2, 300]]);
    assert.equal(draft.realizationDate, '');
    assert.equal(draft.supplier.code, 'F1');
  });

  test('a PO Talentia no longer lists is renewed from its header, never linked', () => {
    const listed = { number: '96305', company: '999001', supplierCode: 'F1', supplierName: 'FABRIKAM CLOUD', description: 'Run Q4 2026 - Cloud licences', department: 'D1', nature: 'N1', date: '2026-09-20', id: '', ledger: {} };
    assert.equal(keptEnough(listed), true);
    assert.equal(keptEnough({ ...listed, supplierCode: '' }), false);
    const { draft } = renewDraft(keptHeader(listed), { order: listed, period: Q4, copiedFrom: { headerOnly: true, asRead: true } });
    assert.equal(draft.description, 'Run Q1 2027 - Cloud licences');
    assert.deepEqual([draft.supplier, draft.department, draft.lines.length], [{ code: 'F1', label: 'FABRIKAM CLOUD' }, { code: 'D1', label: 'D1' }, 1]);
    assert.equal(draft.copiedFrom.from, undefined, 'Talentia could not link to it');
    assert.equal(draft.copiedFrom.asRead, true);
    const from = copiedFromOrder(listed, keptHeader(listed));
    assert.deepEqual(from, { kind: 'talentia', label: 'PO 96305', headerOnly: true, asRead: true });
    assert.equal(copiedFromOrder({ ...listed, id: '42' }, { headerOnly: true }).from.number, '96305', 'still listed among the closed POs: linked');
  });

  test('says when its description still needs the new period', () => {
    const { draft, text } = renewDraft({ ...source, description: 'Q4 2026 + Jan 2027' }, { order, period: { start: '2026-10-01', end: '2027-01-31' } });
    assert.equal(text, 'kept');
    assert.equal(draft.description, 'Q4 2026 + Jan 2027');
    assert.equal(draft.realizationDate, '');
  });
});

describe('when renewing is offered', () => {
  const order = { number: '96304', company: '999001', supplierCode: 'F1', description: 'Run Q4 2026 - Cloud licences', date: '2026-09-20', amount: 100, received: 20 };

  test('from 45 days before its period ends to 62 days after, or once 90% is received', () => {
    assert.equal(renewalOf({ order, period: Q4, today: '2026-11-15' }), null, 'ends in 46 days');
    assert.equal(renewalOf({ order, period: Q4, today: '2026-11-16' }).reason, 'ending');
    assert.equal(renewalOf({ order, period: Q4, today: '2027-01-05' }).reason, 'ended');
    assert.equal(renewalOf({ order, period: Q4, today: '2027-03-04' }), null, 'long over');
    assert.equal(renewalOf({ order: { ...order, received: 90 }, period: { start: '2026-10-01', end: '2027-06-30', source: 'description' }, today: '2026-11-15' }).reason, 'used');
    assert.equal(renewalOf({ order, period: null, today: '2026-12-01' }), null);
    assert.equal(renewalOf({ order, period: { ...Q4, source: 'dates' }, today: '2026-12-01' }), null, 'a period guessed from its dates says no purchase recurs');
    assert.equal(renewalOf({ order, period: { ...Q4, source: 'saved' }, today: '2026-12-01' }).reason, 'ending');
  });

  test('stops once a renewal draft or send exists, or a PO for the same purchase covers the next period', () => {
    const next = nextPeriod(Q4);
    const renewal = { company: '999001', copiedFrom: { kind: 'renewal', label: 'PO 96304' } };
    assert.ok(renewedBy(order, next, { drafts: [renewal] }).draft);
    assert.ok(renewedBy(order, next, { history: [{ draft: renewal }] }).sent);
    assert.equal(renewedBy(order, next, { drafts: [{ ...renewal, company: '999999' }] }), null, 'another company');
    const later = { number: '96400', company: '999001', supplierCode: 'F1', description: 'Run Q1 2027 - Cloud licences', date: '2026-12-10' };
    assert.equal(renewedBy(order, next, { others: [{ order: later, period: { start: '2027-01-01', end: '2027-03-31' } }] }).order, later);
    const other = { ...later, description: 'Run Q1 2027 - Backup' };
    assert.equal(renewedBy(order, next, { others: [{ order: other, period: { start: '2027-01-01', end: '2027-03-31' } }] }), null, 'another purchase');
    const stem = (text) => purchaseStem(text, { year: 2026 });
    assert.equal(stem('Run Q4 2026 - Cloud licences'), stem('RUN Q1 2027 – cloud licences'));
    assert.ok(samePurchase(stem('Run 2026 - SOC monitoring'), stem('SOC monitoring 2027')), 'worded a little differently');
    assert.ok(!samePurchase(stem('PRJ-01001 - Data Engineer - A. MARTIN'), stem('PRJ-01002 - Data Engineer - B. DURAND')), 'another consultant');
  });
});

describe('a renewal hidden or postponed (1.63)', () => {
  const po = { company: '999001', number: '96101' };
  const Q4 = { start: '2026-10-01', end: '2026-12-31', source: 'description' };
  test('hidden for its period only: suggested again once its period changes', () => {
    const map = withRenewHidden({}, po, { end: Q4.end, until: null }, 1, '2026-12-03');
    assert.deepEqual(renewHiddenOf(map, po, Q4, '2026-12-03'), { hidden: true });
    assert.equal(renewHiddenOf(map, po, { ...Q4, end: '2027-01-31' }, '2026-12-03'), null, 'another period');
    assert.equal(renewHiddenOf(map, { ...po, number: '16002' }, Q4, '2026-12-03'), null, 'another PO');
    assert.deepEqual(withRenewHidden(map, po, null, 2, '2026-12-03'), {}, 'suggested again');
  });
  test('postponed until a day: suggested again that day, and forgotten then', () => {
    const map = withRenewHidden({}, po, { end: Q4.end, until: '2026-12-10' }, 1, '2026-12-03');
    assert.deepEqual(renewHiddenOf(map, po, Q4, '2026-12-09'), { until: '2026-12-10' });
    assert.equal(renewHiddenOf(map, po, Q4, '2026-12-10'), null);
    assert.deepEqual(renewHiddenMapOf(map, '2026-12-10'), {});
    assert.deepEqual(renewHiddenMapOf({ 'x|y': { end: '2026-12-31' }, '999001|1': { end: 'soon' }, __proto__: null }, '2026-12-03'), {}, 'read strictly');
  });
  test('reminded tomorrow, next week, next month (its last day when shorter), or on a day within a year', () => {
    assert.equal(remindOn('tomorrow', '2026-12-31'), '2027-01-01');
    assert.equal(remindOn('week', '2026-12-28'), '2027-01-04');
    assert.equal(remindOn('month', '2026-01-31'), '2026-02-28');
    assert.equal(remindOn('month', '2026-12-15'), '2027-01-15');
    assert.equal(remindOn('date', '2026-12-03', '2027-06-30'), '2027-06-30');
    for (const day of ['2026-12-03', '2026-12-02', '2028-01-01', '2026-02-30', 'soon', '']) assert.equal(remindOn('date', '2026-12-03', day), null, day);
  });
});
