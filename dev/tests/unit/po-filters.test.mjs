// Purchase orders' advanced filters (1.92; by kind of value and patterns, 1.97; lib/po-filters.js): each kind of filter,
// together, on empty values, by stage, relative to a day, and as kept (checked, one per field, never too long for the
// settings' sync, what is not known kept and said).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STAGE_COLUMNS, showBudgetColumn, showAttributeColumns } from '../../../extension/lib/stages.js';
import {
  FIELD_KINDS, FILTER_LIMITS, PATTERN_LIMITS, opsOf, filterFields, stagesOfField, cleanFilter, cleanFilters, filterTest, tooLong, valuesOf, choicesOf, choiceOf, filterAs, daysOn, periodOn, problemOf,
} from '../../../extension/lib/po-filters.js';
import { viewState, sameViewState } from '../../../extension/lib/saved-views.js';
import { choiceLabel, filterSentence } from '../../../extension/ui/filter-words.js';
import { setLanguage } from '../../../extension/lib/i18n.js';

// The page's language is set on its document.
globalThis.document ??= { documentElement: {} };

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
  for (const f of [null, 'x', { op: 'has', text: 'x' }, { field: 'nope' }, { field: 'description', op: 'has', text: ' ' },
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
  assert.equal(left({ field: 'attr:period', op: 'touch', values: ['2027 Feb'] }), 'a', 'a month in between is enough');
  assert.equal(left({ field: 'attr:period', op: 'touch', values: ['2026'] }), 'ab');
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
  const kept = cleanFilters([{ field: 'attr:period', op: 'after', values: ['Q4 2026'] }]);
  assert.deepEqual(kept, [{ field: 'attr:period', kind: 'period', op: 'after', values: ['2026 Q4'] }]);
  showAttributeColumns([]);
  assert.deepEqual(cleanFilters(kept), kept);
  assert.equal(filterTest(kept, 'all', readAttribute), null, 'and hides nothing there');
  assert.ok(!filterFields('all').includes('attr:team'));
});

// ---------------------------------------------------------------- by kind of value (1.97)

// The keys of `values` a filter keeps, on day `today`.
const left = (values, f, { today = '2026-11-18', fyStart = 1, isMe } = {}) => {
  const filters = cleanFilters([f]);
  assert.equal(filters.length, 1, JSON.stringify(f));
  const test = filterTest(filters, 'all', (_, r) => values[r], { today, fyStart, isMe });
  return Object.keys(values).filter((k) => !test || test(k)).join(' ');
};
const withAttributes = (fn) => {
  showAttributeColumns([{ key: 'period', kind: 'period' }, { key: 'team', kind: 'list' }, { key: 'ref', kind: 'text' }, { key: 'lead', kind: 'person' }, { key: 'ok', kind: 'yesno' }]);
  try { fn(); } finally { showAttributeColumns([]); }
};
const PERIODS = {
  y26: { v: '2026' }, y27: { v: '2027' }, y2729: { v: '2027 - 2029' }, q4: { v: '2026 Q4' }, q4q1: { v: '2026 Q4 - 2027 Q1' }, h1: { v: '2027 H1' }, nov: { v: 'Nov 2026' }, none: { v: '' }, unread: { v: '', unread: true },
};

test('periods: touches, covers, within, starts, ends, before and after, across the end of a year', () => withAttributes(() => {
  const by = (op, values, env) => left(PERIODS, { field: 'attr:period', op, ...(values ? { values } : {}) }, env);
  assert.equal(by('touch', ['2027 Q1']), 'y27 y2729 q4q1 h1');
  assert.equal(by('notTouch', ['2027 Q1']), 'y26 q4 nov none', 'one with no period does not touch it either; one not read is not said');
  assert.equal(by('cover', ['2026 Q4']), 'y26 q4 q4q1');
  assert.equal(by('cover', ['2026 Dec - 2027 Jan']), 'q4q1');
  assert.equal(by('within', ['2026 Q4']), 'q4 nov');
  assert.equal(by('within', ['2026 Q4', '2027 Q1']), 'q4 q4q1 nov', 'periods that follow each other are one');
  assert.equal(by('within', ['2026 Q4', '2027 Q2']), 'q4 nov', 'not with a gap');
  assert.equal(by('starts', ['2026 Q4']), 'q4 q4q1 nov');
  assert.equal(by('ends', ['2027']), 'y27 q4q1 h1');
  assert.equal(by('ends', ['2026 Dec']), 'y26 q4');
  assert.equal(by('in', ['Q4 2026', '2027']), 'y27 q4');
  assert.equal(by('before', ['2027']), 'y26 q4 nov');
  assert.equal(by('after', ['2026 Q4']), 'y27 y2729 h1');
  assert.equal(by('single'), 'y26 y27 q4 h1 nov');
  assert.equal(by('several'), 'y2729 q4q1');
}));

test('periods, on the day: running, finished, not started; this and next quarter, year and fiscal year', () => withAttributes(() => {
  const by = (op, values, env) => left(PERIODS, { field: 'attr:period', op, ...(values ? { values } : {}) }, env);
  assert.equal(by('running', null, { today: '2026-11-30' }), 'y26 q4 q4q1 nov');
  assert.equal(by('running', null, { today: '2026-12-31' }), 'y26 q4 q4q1');
  assert.equal(by('over', null, { today: '2027-01-01' }), 'y26 q4 nov');
  assert.equal(by('coming', null, { today: '2026-12-31' }), 'y27 y2729 h1');
  assert.deepEqual(['@year', '@year+1', '@quarter', '@quarter+1', '@fy', '@fy+1'].map((v) => periodOn(v, { today: '2026-12-31', fyStart: 4 })), ['2026', '2027', '2026 Q4', '2027 Q1', '2026 Q2 - 2027 Q1', '2027 Q2 - 2028 Q1']);
  assert.equal(periodOn('@fy', { today: '2027-03-31', fyStart: 4 }), '2026 Q2 - 2027 Q1');
  assert.equal(periodOn('@quarter', { today: '2027-01-01' }), '2027 Q1');
  assert.equal(by('in', ['@quarter'], { today: '2026-10-01' }), 'q4');
  assert.equal(by('touch', ['@quarter+1'], { today: '2026-12-31' }), 'y27 y2729 q4q1 h1');
  // Kept as said: the same view, a quarter later.
  assert.deepEqual(cleanFilter({ field: 'attr:period', op: 'touch', values: ['@quarter'] }).values, ['@quarter']);
}));

test('dates relative to the day: weeks, months and years at their ends, the last and next days, the fiscal year', () => {
  const on = (today, when, days, fyStart = 1) => { const { from, to } = daysOn({ when, days }, { today, fyStart }); return `${from}/${to}`; };
  assert.equal(on('2026-11-01', 'week'), '2026-10-26/2026-11-01', 'a Sunday ends its week');
  assert.equal(on('2026-12-31', 'week'), '2026-12-28/2027-01-03');
  assert.equal(on('2028-02-29', 'month'), '2028-02-01/2028-02-29');
  assert.equal(on('2026-12-31', 'month'), '2026-12-01/2026-12-31');
  assert.equal(on('2026-12-31', 'quarter'), '2026-10-01/2026-12-31');
  assert.equal(on('2027-01-01', 'quarter'), '2027-01-01/2027-03-31');
  assert.equal(on('2026-12-31', 'year'), '2026-01-01/2026-12-31');
  assert.equal(on('2027-03-31', 'fy', null, 4), '2026-04-01/2027-03-31');
  assert.equal(on('2027-01-02', 'last', 7), '2026-12-27/2027-01-02', 'today is one of them');
  assert.equal(on('2026-12-31', 'next', 1), '2026-12-31/2026-12-31');
  assert.equal(on('2027-01-01', 'past'), 'null/2026-12-31');
  assert.equal(on('2026-12-31', 'future'), '2027-01-01/null');
  const values = { a: { v: '2026-11-17' }, b: { v: '2026-11-18' }, c: { v: '2026-11-19' }, none: { v: '' } };
  assert.equal(left(values, { field: 'date', op: 'rel', when: 'past' }), 'a');
  assert.equal(left(values, { field: 'date', op: 'rel', when: 'next', days: 2 }), 'b c');
  for (const days of [0, 1.5, 3661, '7']) assert.equal(cleanFilter({ field: 'date', op: 'rel', when: 'last', days }), null);
});

test('text, numbers, lists of values, the user, yes or no', () => withAttributes(() => {
  const texts = { a: { v: 'REF-1  Cloud' }, b: { v: 'ref-1 cloud x' }, none: { v: '' } };
  assert.equal(left(texts, { field: 'attr:ref', op: 'is', text: 'Ref-1 cloud' }), 'a');
  assert.equal(left(texts, { field: 'attr:ref', op: 'starts', text: 'ref-1' }), 'a b');
  const numbers = { a: { v: 100.004 }, b: { v: 0 }, none: { v: null } };
  assert.equal(left(numbers, { field: 'amount', op: 'ne', value: 100 }), 'b none', 'to the cent, as shown');
  const teams = { ab: { v: ['Team Alpha', 'Team Beta'] }, a: { v: ['team alpha'] }, none: { v: [] }, unread: { v: '', unread: true }, hand: { v: '', unread: 'unverified' } };
  assert.equal(left(teams, { field: 'attr:team', op: 'all', values: ['Team Alpha', 'Team Beta'] }), 'ab');
  const people = { me: { v: 'J. Smith (jsmith)', words: ['J. Smith', 'jsmith'] }, other: { v: 'A. Jones (ajones)', words: ['A. Jones', 'ajones'] }, none: { v: '' } };
  const isMe = (v) => /jsmith/.test(v);
  assert.equal(left(people, { field: 'attr:lead', op: 'in', values: ['@me'] }, { isMe }), 'me');
  assert.equal(left(people, { field: 'attr:lead', op: 'notIn', values: ['@me'] }, { isMe }), 'other none');
  assert.equal(left({ y: { v: 'yes' }, n: { v: 'no' }, none: { v: '' } }, filterAs('no', { field: 'attr:ok', kind: 'yesno' })), 'n');
}));

test('patterns: the value, its code or its name; empty ones with "does not match"; never one not read', () => withAttributes(() => {
  const by = (values, field, op, text, more) => left(values, { field, op, text, ...more });
  const depts = { a: { v: 'CC-TEST-1', words: 'Cloud team' }, b: { v: 'IT-01', words: 'Licences 2027' }, none: { v: '' } };
  assert.equal(by(depts, 'department', 're', '^cc-test'), 'a');
  assert.equal(by(depts, 'department', 're', '\\b2027\\b'), 'b');
  assert.equal(by(depts, 'department', 'notRe', '^CC-TEST'), 'b none', 'as "does not contain"');
  assert.equal(by(depts, 'department', 'hasNot', 'CC-TEST'), 'b none');
  assert.equal(by(depts, 'department', 're', '^cloud'), 'a');
  assert.equal(by(depts, 'department', 're', 'cloud', { matchCase: true }), '');
  const teams = { ab: { v: ['Team Alpha', 'Team Beta'], words: ['Team Alpha', 'Team Beta'] }, none: { v: [] }, unread: { v: '', unread: true }, hand: { v: '', unread: 'unverified' } };
  assert.equal(by(teams, 'attr:team', 're', '^team beta$'), 'ab', 'one of several is enough, each on its own');
  assert.equal(by(teams, 'attr:team', 'notRe', '^team beta$'), 'none');
  for (const field of ['amount', 'date', 'manualReceipt', 'attr:period', 'attr:ok', 'month']) assert.ok(!choicesOf(field).some((c) => c.id === 're'), field);
  for (const field of ['number', 'description', 'supplier', 'supplierCode', 'department', 'requester', 'attr:ref', 'attr:team', 'attr:lead']) assert.ok(choicesOf(field).some((c) => c.id === 'notRe'), field);
}));

test('a refused pattern, or a filter of a newer version: kept as it is, said, and hides nothing', () => {
  const bad = [
    [{ field: 'description', op: 're', text: '(' }, 'group'], [{ field: 'description', op: 'notRe', text: 'x'.repeat(PATTERN_LIMITS.source + 1) }, 'long'], [{ field: 'department', op: 're', text: '(a)\\1' }, 'reference'],
    [{ field: 'nope', op: 'has', text: 'x' }, 'unknown'], [{ field: 'constructor', op: 'has', text: 'x' }, 'unknown'], [{ field: 'amount', op: 'has', text: 'x' }, 'unknown'],
    [{ field: 'date', op: 'rel', when: 'fortnight' }, 'unknown'], [{ field: 'attr:p', kind: 'period', op: 'touch', values: ['2026', '@decade'] }, 'unknown'], [{ field: 'attr:z', kind: 'colour', op: 'in', values: ['red'] }, 'unknown'],
  ];
  for (const [f, why] of bad) {
    const [kept, ...rest] = cleanFilters(JSON.parse(JSON.stringify([f])));
    assert.deepEqual([kept, rest], [f, []], JSON.stringify(f));
    assert.equal(problemOf(kept), why, JSON.stringify(f));
    assert.equal(filterTest([kept], 'all', read), null);
    // Through a saved view, as the sync and a backup carry it.
    const view = viewState({ stage: 'active', advanced: [f] });
    assert.deepEqual(viewState(JSON.parse(JSON.stringify(view))).advanced, [f]);
  }
  const rowsLeft = filterTest(cleanFilters([bad[0][0], { field: 'department', op: 'in', values: ['IT-01'] }]), 'all', read);
  assert.equal(rows.filter(rowsLeft).map((r) => r.id).join(''), 'ab', 'the others still apply');
  assert.equal(cleanFilter({ field: 'nope', op: 'x', text: 'y'.repeat(FILTER_LIMITS.chars) }), null, 'the size limit holds');
});

test('a hostile pattern on many long texts: answered at once', () => {
  const long = Array.from({ length: 200 }, (_, i) => ({ id: i, description: `${'a'.repeat(PATTERN_LIMITS.text - 10)}${i}` }));
  for (const text of ['a*a*a*a*a*a*b', '(a+)+$', '(a|a){30}b', '(.*)*x', '^(a|aa)+$']) {
    const test = filterTest(cleanFilters([{ field: 'description', op: 're', text }]), 'all', read);
    const at = performance.now();
    long.filter((r) => test(r));
    assert.ok(performance.now() - at < 4000, text);
  }
});

test('every choice: a name, a filter that opens as the same choice, a sentence, in both languages', () => withAttributes(() => {
  const d = { one: 5, min: 1, max: 9, from: '2026-01-01', to: '2026-02-01', days: 7, text: 'abc', matchCase: false };
  for (const lang of ['en', 'fr']) {
    setLanguage(lang);
    const ctx = { settings: {}, service: { state: { requester: 'jdoe' } } };
    for (const field of [...Object.keys(FIELD_KINDS).filter((x) => FIELD_KINDS[x] !== 'state'), 'attr:period', 'attr:team', 'attr:ref', 'attr:lead', 'attr:ok']) {
      const date = FIELD_KINDS[field] === 'date';
      for (const { id } of choicesOf(field, null, { fyStart: 4 })) {
        const f = filterAs(id, { ...d, field, one: date ? '2026-01-05' : 5, values: [field === 'attr:period' ? '@quarter' : 'x'] });
        assert.ok(f && !problemOf(f), `${field} ${id}`);
        assert.equal(choiceOf(f), id, `${field} ${id}`);
        const said = [choiceLabel(field, null, id), filterSentence(ctx, f, { env: { today: '2026-11-18', fyStart: 4 } })].join(' | ');
        assert.ok(!/af\.|\{\w+\}|undefined|null|NaN/.test(said), said);
      }
    }
  }
  setLanguage('en');
  const ctx = { settings: {}, service: { state: {} } };
  const say = (f) => filterSentence(ctx, cleanFilter(f), { env: { today: '2026-11-18', fyStart: 1 } }).replace(/\u00a0/g, ' ');
  assert.equal(say({ field: 'department', op: 'in', values: ['IT-01', 'IT-02'] }), 'Department is IT-01 or IT-02');
  assert.equal(say({ field: 'attr:period', op: 'touch', values: ['@quarter', '2027 Q1'] }).toLowerCase().includes('this quarter (2026 q4)'), true);
  // A period's sentence starts with the words of its choice, which never repeat its field's name ("Period covered covers").
  for (const [lang, verbs] of [['en', { touch: /^includes/, cover: /^includes all of/, notTouch: /^does not include/ }], ['fr', { touch: /^comprend/, cover: /^comprend en entier/, notTouch: /^ne comprend/ }]]) {
    setLanguage(lang);
    for (const [op, verb] of Object.entries(verbs)) {
      assert.match(choiceLabel('attr:period', null, op), verb);
      assert.match(filterSentence(ctx, cleanFilter({ field: 'attr:period', op, values: ['2027'] }), { label: '', env: { today: '2026-11-18', fyStart: 1 } }).trim(), verb);
    }
  }
  setLanguage('en');
}));

test('kept before 1.97: the same filters, the same rows', () => {
  const old = [
    { field: 'department', op: 'in', values: ['IT-01'] }, { field: 'amount', op: 'between', min: 1200, max: 1200 }, { field: 'date', op: 'between', from: '2026-01-15' },
    { field: 'manualReceipt', op: 'in', values: ['yes'] }, { field: 'requester', op: 'has', text: 'jane' },
  ];
  const kept = cleanFilters(old);
  assert.deepEqual(new Set(kept.map((f) => JSON.stringify(f))), new Set(old.map((f) => JSON.stringify(f))));
  assert.deepEqual(kept.map(choiceOf).sort(), ['eq', 'has', 'in', 'since', 'yes']);
  assert.equal(rows.filter(filterTest(kept, 'all', read)).map((r) => r.id).join(''), 'a');
  assert.equal(choiceOf(cleanFilter({ field: 'manualReceipt', op: 'in', values: ['yes', 'no'] })), 'notEmpty');
});
