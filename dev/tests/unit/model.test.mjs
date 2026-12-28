// extension/lib/model.js (draft validation, duplicate detection) and extension/lib/format.js (Talentia formats).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateDraft, blockingIssues, fingerprint, findPossibleDuplicates, draftTotal, draftSignature, isEmptyDraft, cloneAsNewDraft, newDraft, settleDraftDate, settleDraftDates, newLine, LIMITS,
  lineReference, referenceToSend, withBudgetYears, currentYear,
} from '../../../extension/lib/model.js';
import { formatTalentiaNumber, fmtMoney, fmtQty, parseUserNumber, isoToFr, frToIso, isoToDash, isValidIso, lineTotal } from '../../../extension/lib/format.js';
import { normalizeOrderRow } from '../../../extension/lib/talentia/engde.js';
import { parseTsweJson, tsweListRows } from '../../../extension/lib/talentia/parse.js';
import { loadFixture, loadJsonFixture } from '../helpers/fixtures.mjs';

const TODAY = '2026-11-20';

const draft = (patch = {}, line = {}) => ({
  id: 'd_test', company: '999001', supplier: { code: 'SUP-TEST-1', label: 'NORTHWIND IT' }, description: 'TEST-001 - Data Engineer - A. MARTIN',
  department: { code: 'TEST-ENTITY', label: 'TEST ENTITY SERVICES' }, nature: { code: 'AUTRE', label: 'AUTRE' }, realizationDate: TODAY,
  headerNote: 'Mock test',
  lines: [{
    category: { code: 'HONORAIRE' }, subcategory: { code: 'HONO_IT' }, item: { code: 'TEST-CATEGORY' },
    description: 'TEST-001 - Data Engineer A. MARTIN', quantity: 27, unit: { code: 'J' }, unitPrice: 720, ...line,
  }],
  ...patch,
});

const issues = (d) => validateDraft(d, { today: TODAY }).map(({ field, code, params, severity }) => ({ field, code, ...(params ? { params } : {}), ...(severity === 'warning' ? { severity } : {}) }));

// PO #90100 as the extension reads it from the sample list (dev/fixtures/list-one.tswe).
const capturedOrder = () => tsweListRows(parseTsweJson(loadFixture('list-one.tswe'))).map(normalizeOrderRow)[0];

describe('format.js', () => {
  it('formats numbers like the Talentia grid (decimal comma, U+00A0 thousands)', () => {
    assert.equal(fmtMoney(19440), '19\u00a0440,00');
    assert.equal(fmtQty(27), '27,000');
    assert.equal(fmtMoney(1234567.891), '1\u00a0234\u00a0567,89');
    assert.equal(fmtMoney(-1500.5), '-1\u00a0500,50');
    assert.equal(formatTalentiaNumber(5, 0), '5');
  });

  it('produces the values of the captured final line update', () => {
    const params = loadJsonFixture('updates-submit.req.json').operations[0].params;
    assert.deepEqual([fmtQty(27), fmtMoney(720), fmtMoney(19440), fmtMoney(0), fmtQty(0)],
      [params.quantite, params.prixUnitaire, params.montantHT, params.montantReceptionne, params.quantiteReceptionne]);
  });

  it('parses numbers typed by users in French or English notation', () => {
    assert.equal(parseUserNumber('1 234,5'), 1234.5);
    assert.equal(parseUserNumber('19\u00a0440,00'), 19440);
    assert.equal(parseUserNumber('1\u202f234,5'), 1234.5);
    assert.equal(parseUserNumber('1.234,56'), 1234.56);
    assert.equal(parseUserNumber('1,234.50'), 1234.5);
    assert.equal(parseUserNumber('1234.5'), 1234.5);
    assert.equal(parseUserNumber('-27'), -27);
    assert.equal(parseUserNumber(720), 720);
  });

  it('rejects text that is not a number', () => {
    for (const text of ['', '   ', 'abc', '12abc', '1,2,3', null, undefined]) assert.ok(Number.isNaN(parseUserNumber(text)), String(text));
  });

  it('converts between ISO dates and the Talentia date formats', () => {
    assert.equal(isoToFr('2026-11-20'), '20/11/2026');
    assert.equal(frToIso('20/11/2026'), '2026-11-20');
    assert.equal(isoToDash('2026-11-20'), '20-11-2026');
    assert.equal(isoToFr('20/11/2026'), '');
    assert.equal(isValidIso('2026-02-29'), false);
    assert.equal(isValidIso('2028-02-29'), true);
  });

  it('rounds quantity × price half-up on the exact decimal product, like Talentia', () => {
    assert.equal(lineTotal(0.5, 300.03), 150.02);
    assert.equal(lineTotal(1.5, 341.71), 512.57);
    assert.equal(lineTotal(0.25, 16.74), 4.19);
    // Each factor at its own decimals: a price of 4 decimals, a quantity of 1, negatives, whole numbers.
    assert.equal(lineTotal(3, 0.0125), 0.04);
    assert.equal(lineTotal(0.125, 10.0004), 1.25);
    assert.equal(lineTotal(-0.5, 300.03), -150.02);
    assert.equal(lineTotal(2, 3), 6);
    assert.equal(lineTotal(0.1 + 0.2, 10), 3);
  });
});

describe('multi-line drafts', () => {
  const two = () => {
    const d = draft({ linesSplit: 'year' });
    d.lines.push({ ...d.lines[0], description: 'Second', quantity: 1, unitPrice: 100 });
    d.lines = withBudgetYears(d.lines, '2026');
    return d;
  };

  it('totals, validates and signs every line', () => {
    const d = two();
    assert.equal(draftTotal(d), 19540);
    assert.deepEqual(issues(d), []);
    const changed = two();
    changed.lines[1].unitPrice = 101;
    assert.notEqual(draftSignature(changed), draftSignature(d));
    d.lines[1].unit = null;
    assert.deepEqual(issues(d), [{ field: 'lines.1.unit', code: 'v.pickFromList' }]);
  });

  it('keeps every line when copied, up to the line limit', () => {
    const d = two();
    assert.deepEqual(cloneAsNewDraft(d).lines.map((l) => l.description), ['TEST-001 - Data Engineer A. MARTIN', 'Second']);
    d.lines = Array.from({ length: LIMITS.maxLines + 3 }, () => ({ ...d.lines[0] }));
    assert.equal(cloneAsNewDraft(d).lines.length, LIMITS.maxLines);
    assert.deepEqual(issues(d).filter((i) => i.field === 'lines'), [{ field: 'lines', code: 'v.tooManyLines', params: { max: LIMITS.maxLines } }]);
  });

  it('is empty only when every line is empty', () => {
    const d = newDraft({ company: '999001' });
    d.lines.push(newLine());
    assert.equal(isEmptyDraft(d), true);
    d.lines[1].description = 'x';
    assert.equal(isEmptyDraft(d), false);
    const unitOnly = newDraft({ company: '999001' });
    unitOnly.lines[0].unit = { code: 'J', label: 'Jour' };
    assert.equal(isEmptyDraft(unitOnly), false, 'whatever the user picked counts');
  });
});

describe('external reference of a line', () => {
  const item = { code: 'TEST-CATEGORY', label: 'Prestations informatiques' };
  const two = () => {
    const d = draft();
    d.lines.push({ ...d.lines[0], description: 'Second' });
    return d;
  };

  it('is the item\'s name; with one line per budget year, after the line\'s year; never over 50 characters', () => {
    const one = { lines: [{ item }] };
    assert.equal(lineReference(one.lines[0], one), 'Prestations informatiques');
    const years = { linesSplit: 'year', lines: withBudgetYears([{ item }, { item }, { item, budgetYear: '2030' }], '2026') };
    assert.deepEqual(years.lines.map((l) => lineReference(l, years)), ['2026 - Prestations informatiques', '2027 - Prestations informatiques', '2030 - Prestations informatiques']);
    const people = { linesSplit: 'resource', lines: [{ item, budgetYear: '2026' }, { item, reference: '  Data Engineer - A. MARTIN ' }] };
    assert.deepEqual(people.lines.map((l) => lineReference(l, people)), ['Prestations informatiques', 'Data Engineer - A. MARTIN'], 'several resources: no year');
    const undecided = { linesSplit: null, lines: [{ item, budgetYear: '2026' }, { item }] };
    assert.equal(lineReference(undecided.lines[0], undecided), 'Prestations informatiques', 'no year until the reason is given');
    const long = { linesSplit: 'year', lines: [{ item: { label: 'Prestations de conseil en cybersécurité et architecture' }, budgetYear: '2026' }, { item }] };
    assert.equal(lineReference(long.lines[0], long), '2026 - Prestations de conseil en cybersécurité et', 'cut at 50, without the space left at the end');
    assert.equal(lineReference({ item: { label: '😀'.repeat(30) } }, one).length, 50, 'never half a character');
  });

  it('asks why a PO has several lines, then guides naming them: told apart, the year never twice, the name within its room', () => {
    const d = two();
    assert.deepEqual(issues(d), [{ field: 'linesSplit', code: 'v.chooseSplit' }]);
    d.linesSplit = 'resource';
    assert.deepEqual(issues(d), [{ field: 'lines.1.reference', code: 'v.sameReference', params: { n: 1 }, severity: 'warning' }]);
    assert.equal(validateDraft(d, { today: TODAY })[0].always, true, 'shown at once, before the field is touched');
    d.lines[1].reference = 'Data Engineer - A. MARTIN';
    assert.deepEqual(issues(d), []);
    d.linesSplit = 'year';
    d.lines = withBudgetYears(d.lines, '2026');
    d.lines[1].reference = null;
    assert.deepEqual(issues(d), [], '2026 - … and 2027 - …');
    d.lines[1].reference = '2027 - Data Engineer';
    assert.deepEqual(issues(d), [{ field: 'lines.1.reference', code: 'v.yearTwice', severity: 'warning' }]);
    d.lines[1].reference = 'x'.repeat(44);
    assert.deepEqual(issues(d), [{ field: 'lines.1.reference', code: 'v.tooLong', params: { max: 43 } }], '"2027 - " takes 7 of the 50');
    d.lines[1] = { ...d.lines[1], reference: null, budgetYear: null };
    assert.deepEqual(issues(d), [{ field: 'lines.1.budgetYear', code: 'v.pickFromList' }]);
  });

  it('sends the line\'s budget year before the name Talentia itself put in, or the user\'s own', () => {
    const d = { linesSplit: 'year', lines: [{ item, budgetYear: '2026' }, { item, budgetYear: '2027', reference: 'Licences SAP' }] };
    assert.equal(referenceToSend(d.lines[0], d, 'Prestations info (IT)'), '2026 - Prestations info (IT)');
    assert.equal(referenceToSend(d.lines[1], d, 'Prestations info (IT)'), '2027 - Licences SAP');
    assert.equal(referenceToSend({ item }, { lines: [{}] }, ' Prestations informatiques '), 'Prestations informatiques');
    assert.equal(referenceToSend({ item }, { linesSplit: 'resource', lines: [{}, {}] }, ''), 'Prestations informatiques', 'none from Talentia: the item\'s name');
  });

  it('copied into a new PO: the reason and the names stay; budget years keep their spread, from this year at the earliest', () => {
    const year = Number(currentYear());
    const src = two();
    Object.assign(src, { linesSplit: 'year' });
    Object.assign(src.lines[0], { budgetYear: String(year - 2), reference: 'Data Engineer' });
    Object.assign(src.lines[1], { budgetYear: String(year - 1) });
    const copy = cloneAsNewDraft(src);
    assert.deepEqual([copy.linesSplit, copy.lines.map((l) => l.budgetYear), copy.lines.map((l) => l.reference)], ['year', [String(year), String(year + 1)], ['Data Engineer', null]]);
    Object.assign(src.lines[0], { budgetYear: String(year + 1) });
    Object.assign(src.lines[1], { budgetYear: String(year + 2) });
    assert.deepEqual(cloneAsNewDraft(src).lines.map((l) => l.budgetYear), [String(year + 1), String(year + 2)], 'future years stay');
  });

  it('counts in what the user chose, without changing what earlier versions signed', () => {
    const before = draftSignature(draft());
    assert.equal(draftSignature({ ...draft(), linesSplit: 'year' }), before, 'one line: no reason');
    assert.notEqual(draftSignature(draft({}, { reference: 'Licences' })), before);
    const years = () => { const d = two(); d.linesSplit = 'year'; d.lines = withBudgetYears(d.lines, '2026'); return d; };
    const later = years();
    later.lines[1].budgetYear = '2028';
    assert.notEqual(draftSignature(later), draftSignature(years()));
    const d = newDraft({ company: '999001' });
    d.lines[0].reference = 'Licences';
    assert.equal(isEmptyDraft(d), false);
  });
});

describe('validateDraft', () => {
  it('accepts a complete draft', () => {
    assert.deepEqual(issues(draft()), []);
  });

  it('requires codes picked from Talentia lists', () => {
    const d = draft({ supplier: { label: 'NORTHWIND' }, department: null, nature: { code: '  ' } }, { item: null, unit: { label: 'Jours' } });
    assert.deepEqual(issues(d), [
      { field: 'supplier', code: 'v.pickFromList' }, { field: 'department', code: 'v.pickFromList' }, { field: 'nature', code: 'v.pickFromList' },
      { field: 'lines.0.item', code: 'v.pickFromList' }, { field: 'lines.0.unit', code: 'v.pickFromList' },
    ]);
  });

  it('enforces the Talentia text lengths', () => {
    assert.deepEqual(issues(draft({ description: 'x'.repeat(50), headerNote: 'n'.repeat(1024) }, { description: 'y'.repeat(50) })), []);
    assert.deepEqual(issues(draft({ description: 'x'.repeat(51), headerNote: 'n'.repeat(1025) }, { description: 'y'.repeat(51) })), [
      { field: 'description', code: 'v.tooLong', params: { max: 50 } }, { field: 'headerNote', code: 'v.tooLong', params: { max: 1024 } },
      { field: 'lines.0.description', code: 'v.tooLong', params: { max: 50 } },
    ]);
  });

  it('requires a description on the draft and on the line', () => {
    assert.deepEqual(issues(draft({ description: '   ' }, { description: '' })),
      [{ field: 'description', code: 'v.required' }, { field: 'lines.0.description', code: 'v.required' }]);
  });

  it('checks quantity and unit price against Talentia precision and limits', () => {
    const lineIssues = (line) => issues(draft({}, line)).map((i) => `${i.field.split('.').pop()}:${i.code}${i.params ? i.params.max : ''}`);
    assert.deepEqual(lineIssues({ quantity: 0, unitPrice: -1 }), ['quantity:v.positive', 'unitPrice:v.positive']);
    assert.deepEqual(lineIssues({ quantity: 1.2345, unitPrice: 10.555 }), ['quantity:v.decimals3', 'unitPrice:v.decimals2']);
    assert.deepEqual(lineIssues({ quantity: 1e7, unitPrice: 1e9 }), ['quantity:v.tooBig', 'unitPrice:v.tooBig']);
    assert.deepEqual(lineIssues({ quantity: null, unitPrice: Number.NaN }), ['quantity:v.number', 'unitPrice:v.number']);
    assert.deepEqual(lineIssues({ quantity: 999999.999, unitPrice: 99999999.99 }), []);
  });

  it('only warns about a realization date in the past', () => {
    const found = validateDraft(draft({ realizationDate: '2026-11-19' }), { today: TODAY });
    assert.deepEqual(found.map((i) => [i.field, i.code, i.severity]), [['realizationDate', 'v.inPast', 'warning']]);
    assert.deepEqual(blockingIssues(found), []);
  });

  it('rejects invalid and far-future realization dates', () => {
    assert.deepEqual(issues(draft({ realizationDate: '2026-02-30' })), [{ field: 'realizationDate', code: 'v.date' }]);
    assert.deepEqual(issues(draft({ realizationDate: '2032-11-20' })), [{ field: 'realizationDate', code: 'v.tooFar' }]);
  });

  it('starts with no realization date, copied or not, and says to choose one (1.97)', () => {
    const fresh = newDraft({ company: '999001' });
    assert.deepEqual([fresh.realizationDate, isEmptyDraft(fresh)], ['', true]);
    assert.equal(cloneAsNewDraft(draft()).realizationDate, '', 'the date of the PO copied is not the new one\'s');
    assert.deepEqual(issues(draft({ realizationDate: '' })), [{ field: 'realizationDate', code: 'v.dateChoose' }]);
  });

  it('takes the old default date out of a draft kept, once (1.97)', () => {
    const createdAt = new Date(2026, 10, 20, 23, 30).getTime();
    const old = { ...draft({ realizationDate: '2026-11-20' }), createdAt };
    const settled = settleDraftDate(old);
    assert.equal(settled.realizationDate, '');
    const chosen = { ...settled, realizationDate: '2026-11-20' };
    assert.equal(settleDraftDate(chosen), chosen, 'that day then picked by the user stays');
    assert.equal(settleDraftDate({ ...old, realizationDate: '2026-11-21' }).realizationDate, '2026-11-21', 'any other date is the user\'s');
    assert.equal(settleDraftDate(old, { sent: true }).realizationDate, '2026-11-20', 'as sent');

    const all = settleDraftDates({ a: old, b: old, c: chosen }, new Set(['b']));
    assert.deepEqual(['a', 'b', 'c'].map((id) => all[id].realizationDate), ['', '2026-11-20', '2026-11-20']);
    assert.equal(settleDraftDates(all), all, 'nothing left to do: nothing written');
  });

  it('requires a company and at least one line', () => {
    assert.deepEqual(issues(draft({ company: '', lines: [] })), [{ field: 'company', code: 'v.required' }, { field: 'lines', code: 'v.oneLine' }]);
  });
});

describe('fingerprint', () => {
  it('identifies the same purchase regardless of case, accents and spacing', () => {
    assert.equal(fingerprint(draft({ description: 'Équipe  Data – Été' })), fingerprint(draft({ description: ' equipe data – ete ' })));
  });

  it('differs when the amount, supplier or department differs', () => {
    const base = fingerprint(draft());
    assert.notEqual(fingerprint(draft({}, { unitPrice: 721 })), base);
    assert.notEqual(fingerprint(draft({ supplier: { code: 'SUP-TEST-005', label: 'ACMS' } })), base);
    assert.notEqual(fingerprint(draft({ department: { code: 'IT_INFRA', label: 'IT INFRASTRUCTURE' } })), base);
  });
});

describe('findPossibleDuplicates', () => {
  it('flags a Talentia PO with the same description', () => {
    const order = capturedOrder();
    const found = findPossibleDuplicates(draft({ description: order.description.toUpperCase() }, { unitPrice: 1 }), { orders: [order], today: TODAY });
    assert.deepEqual(found.map((f) => [f.source, f.number, f.reason, f.amount, f.status]), [['talentia', '90100', 'description', 19440, 'Workflow externe']]);
  });

  it('flags a Talentia PO with the same supplier and amount', () => {
    assert.equal(draftTotal(draft()), 19440);
    const found = findPossibleDuplicates(draft({ description: 'Another purchase' }), { orders: [capturedOrder()], today: TODAY });
    assert.deepEqual(found.map((f) => f.reason), ['supplierAmount']);
  });

  it('names the colleague who created a similar PO', () => {
    const order = { ...capturedOrder(), mine: false, createdBy: 'ASMITH' };
    const d = draft({ description: order.description });
    assert.equal(findPossibleDuplicates(d, { orders: [order], today: TODAY })[0].by, 'ASMITH');
    assert.equal(findPossibleDuplicates(d, { orders: [{ ...order, mine: true }], today: TODAY })[0].by, '');
  });

  it('ignores Talentia POs outside the time window', () => {
    assert.deepEqual(findPossibleDuplicates(draft({ description: 'Another purchase' }), { orders: [capturedOrder()], today: '2027-06-01' }), []);
  });

  it('flags a previous PO Boost send of the same draft unless Talentia already listed that PO', () => {
    const d = draft({ description: 'Another purchase' });
    const sent = { fingerprint: fingerprint(d), poNumber: '90100', sentAt: Date.parse('2026-11-19T09:00:00Z'), amount: 19440, draft: d, phase: 'done' };
    assert.deepEqual(findPossibleDuplicates(d, { history: [sent], today: TODAY }).map((f) => [f.source, f.number, f.reason]), [['po-boost', '90100', 'sameDraft']]);
    assert.deepEqual(findPossibleDuplicates(d, { orders: [capturedOrder()], history: [sent], today: TODAY }).map((f) => f.source), ['talentia']);
    // Sent at 00:30 here: that day, not the day before as UTC has it east of Greenwich (1.64.1).
    const night = { ...sent, sentAt: new Date(2026, 10, 20, 0, 30).getTime() };
    assert.equal(findPossibleDuplicates(d, { history: [night], today: TODAY })[0].date, '2026-11-20');
  });
});

describe('number entry round-trips in both languages', () => {
  it('reads English thousands groups and decimal points', () => {
    assert.equal(parseUserNumber('1,500', 'en'), 1500);
    assert.equal(parseUserNumber('12,345.5', 'en'), 12345.5);
    assert.equal(parseUserNumber('1,5', 'en'), 1.5);
  });

  it('reads French decimal commas and dotted thousands groups', () => {
    assert.equal(parseUserNumber('1 234,56', 'fr'), 1234.56);
    assert.equal(parseUserNumber('1.500.000', 'fr'), 1500000);
    assert.equal(parseUserNumber('720,5', 'fr'), 720.5);
  });
});


describe('line lookup state', async () => {
  const { createLineLookupState } = await import('../../../extension/lib/line-lookup-state.js');

  it('ignores an answer for a nature that is no longer selected', async () => {
    let releaseA;
    const load = (nature) => (nature === 'A' ? new Promise((resolve) => { releaseA = () => resolve({ session: {} }); }) : Promise.resolve({ session: null }));
    const state = createLineLookupState(load);
    const slowA = state.ensure('A');
    assert.equal(await state.ensure('B'), false);
    assert.deepEqual([state.nature, state.status], ['B', 'unavailable']);
    releaseA();
    assert.equal(await slowA, false);
    assert.deepEqual([state.nature, state.status], ['B', 'unavailable'], 'a late answer for A does not make B look verified');
  });

  it('ignores an answer that was asked before a reset (company switch), even for the same nature', async () => {
    let releaseOld;
    let calls = 0;
    const load = () => (++calls === 1 ? new Promise((resolve) => { releaseOld = () => resolve({ session: {} }); }) : Promise.resolve({ session: null }));
    const state = createLineLookupState(load);
    const old = state.ensure('A');
    state.reset();
    assert.equal(await state.ensure('A'), false);
    releaseOld();
    await old;
    assert.deepEqual([state.nature, state.status], ['A', 'unavailable'], 'the old company\'s answer does not make the lists look verified');
  });

  it('reports live lists for the selected nature and loads them once', async () => {
    let calls = 0;
    const state = createLineLookupState(async () => { calls++; return { session: {} }; });
    assert.equal(await state.ensure('A'), true);
    assert.equal(await state.ensure('A'), true);
    assert.deepEqual([calls, state.status], [1, 'ready']);
  });
});
