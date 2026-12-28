// Attributes of POs (1.97, lib/attribute-defs.js): one spelling per value and per period, the settings section's checks,
// the user's own attributes, and the values suggested from titles.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  attributesOf, attributesForFile, ownAttribute, ownAttributesOf, allAttributes, periodText, periodRangeOf, valueFor, readValue, writtenValue,
  shownValue, sortValue, suggestedValue,
} from '../../../extension/lib/attribute-defs.js';

const LIST = {
  list: [
    { key: 'purchase-type', name: { en: 'Type of purchase', fr: 'Type d’achat' }, kind: 'list', values: [{ value: 'Licences', words: ['licence', 'subscription'] }, { value: 'Consulting', fr: 'Conseil' }] },
    { key: 'project', name: 'Project', kind: 'list', multiple: true, allowOther: true, values: ['North', 'South'] },
    { key: 'period', name: 'Period', kind: 'period' },
    { key: 'contract', name: 'Contract', kind: 'text', suggest: { pattern: '\\bCT-\\d{4}\\b' } },
  ],
};
const defs = () => {
  const problems = [];
  const section = attributesOf(LIST, problems);
  assert.deepEqual(problems, []);
  return section;
};
const def = (key) => defs().list.find((d) => d.key === key);

describe('periods', () => {
  // from, to, the one spelling
  const PERIODS = [
    ['2027-01', '2027-12', '2027'], ['2027-01', '2029-12', '2027-2029'], ['2026-10', '2026-12', 'Q4 2026'], ['2027-01', '2027-06', 'H1 2027'],
    ['2027-07', '2027-12', 'H2 2027'], ['2026-04', '2026-09', 'Q2-Q3 2026'], ['2026-01', '2026-09', 'Q1-Q3 2026'], ['2026-10', '2027-03', 'Q4 2026-Q1 2027'],
    ['2026-09', '2026-09', 'Sep 2026'], ['2026-02', '2026-03', 'Feb-Mar 2026'], ['2026-09', '2027-03', 'Sep 2026-Mar 2027'],
  ];
  it('writes each one way, and reads it back', () => {
    for (const [from, to, text] of PERIODS) {
      assert.equal(periodText(from, to), text);
      assert.deepEqual(periodRangeOf(text), { from, to }, text);
    }
    assert.equal(periodText('2027-03', '2027-01'), null);
  });
  it('reads other spellings, in English and French, into the same one', () => {
    const typed = (s) => valueFor({ kind: 'period' }, s).value;
    assert.equal(typed('T4 2026'), 'Q4 2026');
    assert.equal(typed('2026-09 - 2027-03'), 'Sep 2026-Mar 2027');
    assert.equal(typed('2026-10 → 2026-12'), 'Q4 2026');
    assert.equal(typed('Jan 2027 - Dec 2027'), '2027');
    assert.deepEqual(valueFor({ kind: 'period' }, 'next year'), { problem: 'period' });
  });
  it('sorts by date, not by letter', () => {
    const sorted = ['2027', 'Q4 2026', 'Apr 2026', 'Q4 2026-Q1 2027'].sort((a, b) => (sortValue('period', a) < sortValue('period', b) ? -1 : 1));
    assert.deepEqual(sorted, ['Apr 2026', 'Q4 2026', 'Q4 2026-Q1 2027', '2027']);
  });
});

describe('values', () => {
  it('keeps one spelling: a list’s own, a plain number, an ISO date', () => {
    assert.deepEqual(valueFor(def('purchase-type'), ' conseil '), { value: 'Consulting' });
    assert.deepEqual(valueFor(def('purchase-type'), 'Other'), { problem: 'notInList', params: { value: 'Other' } });
    assert.deepEqual(valueFor(def('purchase-type'), 'Licences; Conseil'), { problem: 'one' });
    assert.deepEqual(valueFor(def('project'), 'west; south ; North'), { value: 'North; South; west' });
    assert.deepEqual(valueFor({ kind: 'number' }, '1 234,5'), { value: '1234.5' });
    assert.deepEqual(valueFor({ kind: 'number' }, '1,234'), { problem: 'number' }, 'one thousand, or one and a bit');
    assert.deepEqual(valueFor({ kind: 'date' }, '31/12/2026'), { value: '2026-12-31' });
    assert.deepEqual(valueFor({ kind: 'date' }, '31/02/2026'), { problem: 'date' });
    assert.deepEqual(valueFor({ kind: 'yesno' }, 'Oui'), { value: 'yes' });
    assert.equal(readValue('yesno', writtenValue('yesno', 'no')), 'no');
    assert.equal(shownValue(def('purchase-type'), 'Consulting', 'fr'), 'Conseil');
  });
});

describe('the settings section', () => {
  it('is read, and exported as it was', () => {
    assert.deepEqual(attributesForFile(defs()), LIST);
    const problems = [];
    assert.deepEqual(attributesOf(structuredClone(defs()), problems), defs(), 'as stored, read again');
    assert.deepEqual(problems, []);
  });
  it('says what is wrong, and where', () => {
    const wrong = (list) => { const p = []; assert.equal(attributesOf({ list }, p), null); return p.map((x) => `${x.key} ${x.path}`); };
    const ok = { key: 'a', name: 'A', kind: 'text' };
    assert.deepEqual(wrong([{ ...ok, key: 'budget' }]), ['org.err.attributeKey attributes.list[0].key']);
    assert.deepEqual(wrong([{ ...ok, key: 'x-a' }]), ['org.err.attributeKey attributes.list[0].key']);
    assert.deepEqual(wrong([ok, { ...ok, name: 'B' }]), ['org.err.attributeTwice attributes.list[1].key']);
    assert.deepEqual(wrong([ok, { ...ok, key: 'b' }]), ['org.err.attributeTwice attributes.list[1].name']);
    assert.deepEqual(wrong([{ ...ok, kind: 'colour' }]), ['org.err.attributeKind attributes.list[0].kind']);
    assert.deepEqual(wrong([{ ...ok, kind: 'list' }]), ['org.err.attributeValues attributes.list[0].values']);
    assert.deepEqual(wrong([{ ...ok, kind: 'list', values: ['a;b'] }]), ['org.err.attributeValue attributes.list[0].values[0]']);
    assert.deepEqual(wrong([{ ...ok, suggest: { pattern: '(a+)+$' } }]), ['org.err.attributeSuggest attributes.list[0].suggest']);
  });
});

describe('attributes a user adds', () => {
  it('get their key from their name, so that two users share it; a name used is refused', () => {
    const { def: mine } = ownAttribute({ name: 'Cost centre', kind: 'text' }, defs().list);
    assert.equal(mine.key, 'x-cost-centre');
    assert.deepEqual(ownAttribute({ name: 'Conseil', kind: 'colour' }), { problem: 'kind' });
    assert.deepEqual(ownAttribute({ name: 'type d’ACHAT', kind: 'text' }, defs().list), { problem: 'twice' });
    // Renamed, its key stays the one POs hold.
    assert.equal(ownAttributesOf([{ ...mine, name: { en: 'Cost center', fr: 'Cost center' } }])[0].key, 'x-cost-centre');
  });
  it('come after the organization’s; those read on POs only come last, without a definition', () => {
    const own = [ownAttribute({ name: 'Mine', kind: 'text' }).def];
    const all = allAttributes({ org: defs(), own, seen: { 'x-theirs': { kind: 'date', name: { en: 'Theirs', fr: 'Leur' } }, 'x-mine': { kind: 'text', name: { en: 'Mine', fr: 'Mine' } } } });
    assert.deepEqual(all.map((d) => [d.key, d.source]).slice(-3), [['contract', 'org'], ['x-mine', 'own'], ['x-theirs', 'seen']]);
  });
});

describe('suggestions from a title', () => {
  it('finds a value by its name, its words or its pattern, and never guesses between two', () => {
    assert.deepEqual(suggestedValue(def('purchase-type'), 'Subscription 2027 - design tools'), { value: 'Licences', because: 'subscription' });
    assert.equal(suggestedValue(def('purchase-type'), 'Licences and consulting'), null);
    assert.equal(suggestedValue(def('purchase-type'), 'Sublicences'), null, 'whole words only');
    assert.equal(suggestedValue(def('project'), 'North and South').value, 'North; South');
    assert.equal(suggestedValue(def('period'), 'Backup service - Q4 2026').value, 'Q4 2026');
    assert.equal(suggestedValue(def('contract'), 'Renewal CT-1234 - ACME').value, 'CT-1234');
    assert.equal(suggestedValue(def('contract'), 'Renewal - ACME'), null);
  });
});
