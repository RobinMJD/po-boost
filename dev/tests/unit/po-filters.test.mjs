// Purchase orders' advanced filters (1.92, lib/po-filters.js): each kind of filter, together, on empty values, by stage, and
// as kept (checked, one per field, never too long for the settings' sync).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STAGE_COLUMNS, showBudgetColumn, showAttributeColumns } from '../../../extension/lib/stages.js';
import { FIELD_KINDS, FILTER_LIMITS, opsOf, filterFields, stagesOfField, cleanFilter, cleanFilters, filterTest, tooLong, valuesOf } from '../../../extension/lib/po-filters.js';
import { viewState, sameViewState } from '../../../extension/lib/saved-views.js';
import { t } from '../../../extension/lib/i18n.js';

const rows = [
  { id: 'a', number: '5000001', description: 'Cloud hosting', department: 'IT-01', amount: 1200, date: '2026-01-15', requester: 'jdoe', manualReceipt: 'yes', approver: ['asmith', 'jdoe'] },
  { id: 'b', number: '5000002', description: 'Cleaning', department: 'it-01', amount: 99.995, date: '2026-02-01', requester: 'ASMITH', manualReceipt: 'no', approver: [] },
  { id: 'c', number: '5000013', description: '', department: 'HR-02', amount: 0, date: '', requester: '', manualReceipt: '', approver: ['bnew'] },
  { id: 'd', number: '5000014', description: 'Licences cloud', department: '', amount: null, date: '2026-02-28', requester: 'jdoe', manualReceipt: 'yes', approver: [] },
];
const NAMES = { jdoe: 'Jane Doe', asmith: 'Alex Smith' };
const read = (field, r) => ({ v: r[field], words: field === 'requester' ? NAMES[String(r[field]).toLowerCase()] : field === 'approver' ? r.approver.map((x) => NAMES[x] || x).join(' ') : undefined });
const kept = (filters, stage = 'all') => {
  const test = filterTest(cleanFilters(filters), stage, read);
  return rows.filter((r) => !test || test(r)).map((r) => r.id).join('');
};

test('every column of the list can be filtered on, on the tabs that have it', () => {
  assert.ok(!filterFields('all').includes('budgetLine'), 'without a budget line: not offered');
  showBudgetColumn(true);
  for (const [stage, columns] of Object.entries(STAGE_COLUMNS)) assert.deepEqual(filterFields(stage), columns.filter((id) => id in FIELD_KINDS), stage);
  assert.deepEqual([...new Set(Object.values(STAGE_COLUMNS).flat())].filter((id) => !FIELD_KINDS[id]), []);
  for (const id of Object.keys(FIELD_KINDS)) assert.ok(stagesOfField(id).length && opsOf(id).length, id);
  for (const op of new Set(Object.keys(FIELD_KINDS).flatMap(opsOf))) assert.notEqual(t(`af.op.${op}`), `af.op.${op}`);
  showBudgetColumn(false);
});

test('text: contains or not, whatever the case; several PO numbers at once', () => {
  assert.equal(kept([{ field: 'description', op: 'has', text: ' CLOUD ' }]), 'ad');
  assert.equal(kept([{ field: 'description', op: 'hasNot', text: 'cloud' }]), 'bc');
  assert.equal(kept([{ field: 'number', op: 'has', text: '5000001, 5000014' }]), 'ad');
  assert.equal(kept([{ field: 'number', op: 'hasNot', text: '5000001 5000014' }]), 'bc');
});

test('values: any of, none of (an empty one is none of them), whatever the case', () => {
  assert.equal(kept([{ field: 'department', op: 'in', values: ['IT-01'] }]), 'ab');
  assert.equal(kept([{ field: 'department', op: 'in', values: ['IT-01', 'HR-02'] }]), 'abc');
  assert.equal(kept([{ field: 'department', op: 'notIn', values: ['IT-01'] }]), 'cd');
  assert.equal(kept([{ field: 'manualReceipt', op: 'in', values: ['yes'] }]), 'ad');
});

test('people: by login, or by a part of their name; one of several approvers is enough', () => {
  assert.equal(kept([{ field: 'requester', op: 'in', values: ['asmith'] }]), 'b');
  assert.equal(kept([{ field: 'requester', op: 'has', text: 'jane' }]), 'ad');
  assert.equal(kept([{ field: 'approver', op: 'in', values: ['jdoe'] }], 'approval'), 'a');
  assert.equal(kept([{ field: 'approver', op: 'notIn', values: ['jdoe'] }], 'approval'), 'bcd');
  assert.equal(kept([{ field: 'approver', op: 'empty' }], 'approval'), 'bd');
});

test('amounts and dates: both ends included, one end alone; an unknown value is in no range', () => {
  assert.equal(kept([{ field: 'amount', op: 'between', min: 100, max: 1200 }]), 'ab');
  assert.equal(kept([{ field: 'amount', op: 'between', max: 0 }]), 'c');
  assert.equal(kept([{ field: 'amount', op: 'empty' }]), 'd');
  assert.equal(kept([{ field: 'date', op: 'between', from: '2026-02-01', to: '2026-02-28' }]), 'bd');
  assert.equal(kept([{ field: 'date', op: 'between', to: '2026-02-01' }]), 'ab');
  assert.equal(kept([{ field: 'date', op: 'notEmpty' }]), 'abd');
});

test('several filters: all of them; one on a field the tab does not have hides nothing there', () => {
  const both = [{ field: 'department', op: 'in', values: ['IT-01'] }, { field: 'amount', op: 'between', min: 1000 }];
  assert.equal(kept(both), 'a');
  assert.ok(!STAGE_COLUMNS.closed.includes('approver') && STAGE_COLUMNS.approval.includes('approver'));
  assert.equal(filterTest(cleanFilters([{ field: 'approver', op: 'in', values: ['bnew'] }]), 'closed', read), null);
  assert.equal(kept([{ field: 'approver', op: 'in', values: ['bnew'] }], 'approval'), 'c');
});

test('the values a list offers, each with its POs, and how many have none', () => {
  assert.deepEqual(valuesOf(rows, 'department', read), { values: [{ value: 'IT-01', words: '', n: 2 }, { value: 'HR-02', words: '', n: 1 }], none: 1, unread: 0, unverified: 0 });
  assert.deepEqual(valuesOf(rows, 'approver', read).values.map((x) => [x.value, x.n]), [['asmith', 1], ['jdoe', 1], ['bnew', 1]]);
});

test('as kept: what says nothing or is not known is left out, one filter per field, ends in order', () => {
  for (const f of [null, 'x', { field: 'nope', op: 'has', text: 'x' }, { field: 'constructor', op: 'has', text: 'x' }, { field: 'amount', op: 'has', text: 'x' }, { field: 'description', op: 'has', text: ' ' },
    { field: 'department', op: 'in', values: [] }, { field: 'department', op: 'in', values: [3, null] }, { field: 'amount', op: 'between', min: 'x' }, { field: 'date', op: 'between', from: '01/02/2026' }]) assert.equal(cleanFilter(f), null, JSON.stringify(f));
  assert.deepEqual(cleanFilter({ field: 'amount', op: 'between', min: 10, max: 5, extra: 1 }), { field: 'amount', op: 'between', min: 5, max: 10 });
  assert.deepEqual(cleanFilters([{ field: 'amount', op: 'empty' }, { field: 'number', op: 'has', text: '5' }, { field: 'amount', op: 'notEmpty' }]), [{ field: 'number', op: 'has', text: '5' }, { field: 'amount', op: 'empty' }]);
  const many = [{ field: 'supplier', op: 'in', values: Array.from({ length: 200 }, (_, i) => `ACME supplier ${i}`) }];
  assert.equal(tooLong(many), true);
  assert.deepEqual(cleanFilters(many), []);
  assert.ok(20 * FILTER_LIMITS.chars < 90000 / 2);
});

test('a saved view keeps them; one saved before 1.92 reads as it was', () => {
  const old = { stage: 'active', filter: null, period: 'all', scope: 'mine', marks: { favorites: false, managed: false, tags: [], covered: [] }, search: '', columns: null, sort: null };
  assert.ok(!('advanced' in viewState(old)));
  assert.equal(sameViewState(viewState(old), viewState({ ...old, advanced: [] })), true);
  const set = viewState({ ...old, advanced: [{ field: 'department', op: 'in', values: ['IT-02', 'IT-01'] }] });
  assert.deepEqual(set.advanced, [{ field: 'department', op: 'in', values: ['IT-01', 'IT-02'] }]);
  assert.deepEqual(viewState(JSON.parse(JSON.stringify(set))), set);
  assert.equal(sameViewState(set, viewState(old)), false);
});

test('a PO\'s attributes (1.97): filtered as their kind asks; not read yet is neither empty nor a value', () => {
  showAttributeColumns([{ key: 'period', kind: 'period' }, { key: 'team', kind: 'list' }, { key: 'x-ok', kind: 'yesno' }]);
  const of = {
    a: { 'attr:period': { v: 'Q4 2026-Q1 2027' }, 'attr:team': { v: ['Team Alpha', 'Team Beta'] } },
    b: { 'attr:period': { v: '2026' }, 'attr:team': { v: ['Team Beta'] } },
    c: { 'attr:period': { v: '' }, 'attr:team': { v: '' } },
    d: { 'attr:period': { v: '', unread: 'unverified' }, 'attr:team': { v: '', unread: true } },
  };
  const readAttribute = (field, r) => of[r.id][field] || { v: '' };
  const left = (f) => {
    const test = filterTest(cleanFilters([f]), 'all', readAttribute);
    return rows.filter((r) => !test || test(r)).map((r) => r.id).join('');
  };
  assert.ok(filterFields('all').includes('attr:team'));
  assert.equal(left({ field: 'attr:period', op: 'between', from: '2027-02-15' }), 'a', 'a month in between is enough');
  assert.equal(left({ field: 'attr:period', op: 'between', from: '2026-01-01', to: '2026-12-31' }), 'ab');
  for (const said of ['Q4 2026-Q1 2027', '2026 Q4 - 2027 Q1']) assert.equal(left({ field: 'attr:period', op: 'in', values: [said] }), 'a', 'one period, whichever way it is written');
  assert.deepEqual(cleanFilters([{ field: 'attr:period', op: 'in', values: ['Q4 2026', '2026 Q4'] }])[0].values, ['2026 Q4']);
  assert.equal(left({ field: 'attr:team', op: 'in', values: ['Team Alpha'] }), 'a');
  assert.equal(left({ field: 'attr:team', op: 'notIn', values: ['Team Alpha'] }), 'bc');
  assert.equal(left({ field: 'attr:team', op: 'empty' }), 'c');
  assert.equal(left({ field: 'attr:team', op: 'unread' }), 'd');
  assert.deepEqual([left({ field: 'attr:period', op: 'unverified' }), left({ field: 'attr:period', op: 'unread' })], ['d', ''], 'changed by hand is not the same as not read');
  assert.deepEqual(opsOf('attr:x-ok'), ['in', 'empty', 'notEmpty', 'unread', 'unverified']);
  assert.equal(valuesOf(rows, 'attr:team', readAttribute).unread, 1);
  // A view opened where the attribute is not known keeps its filter, as its own kind.
  const kept = cleanFilters([{ field: 'attr:period', op: 'between', from: '2027-01-01' }]);
  assert.deepEqual(kept, [{ field: 'attr:period', kind: 'period', op: 'between', from: '2027-01-01' }]);
  showAttributeColumns([]);
  assert.deepEqual(cleanFilters(kept), kept);
  assert.equal(filterTest(kept, 'all', readAttribute), null, 'and hides nothing there');
  assert.ok(!filterFields('all').includes('attr:team'));
});
