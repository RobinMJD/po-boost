import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  bookOf, bookLineOf, withBookLine, withoutBookLines, yearsInBook, partsOf, linksOf, withLinks, relinked, knownIdsIn, idKey, bookEngine, allocate, partsFor, bookView,
  bookAlerts, bookImpact, linesToRead, linesFromOld, convertedBook, bookForFile, linksForFile, readBook, readLinks, addMissingLines, addMissingLinks, BOOK_LIMITS, referenceWithLine, ruleAmounts,
} from '../../../extension/lib/budget-book.js';
import { lineRefOf } from '../../../extension/lib/budget-ledger.js';
import { factsOf } from '../../../extension/lib/insights.js';

const TODAY = '2026-11-27';
const NOW = Date.parse(`${TODAY}T12:00:00`);
const fact = (number, extra = {}) => factsOf({
  company: '999001', number: String(number), date: '2026-03-10', status: '2', amount: 1000, received: 0,
  supplierCode: 'SUP-TEST-1', supplierName: 'NORTHWIND IT', department: 'TEST-ENTITY', costCenter: 'CC-TEST', project: 'PRJ-TEST', nature: 'AUTRE', ...extra,
});
const k = (n) => `999001|${n}`;
const book = (...lines) => ({ v: 1, lines });
const L = (id, budget, forecast, extra = {}) => ({ id, years: { 2026: { budget, forecast } }, ...extra });
const read = (...lines) => ({ at: NOW, lines: lines.map(([reference, amount, received = 0, date = '']) => ({ reference, label: '', amount, received, date })), missing: null });
const engineOf = (lines, { links = {}, poLines = {}, ...more } = {}) => bookEngine({ book: book(...lines), links: { v: 1, pos: Object.fromEntries(Object.entries(links).map(([key, parts]) => [key, { parts, at: 1 }])) }, poLines, ...more });
const shares = (engine, f) => allocate(engine, f).entries.map((e) => [e.line?.id ?? (e.id || null), e.fy, e.how, e.ordered, e.received]);

describe('budget lines: the book', () => {
  it('needs an ID only; one line per ID, whatever its case and dashes', () => {
    assert.deepEqual(bookLineOf({ id: ' BL-1 ' }), { id: 'BL-1', name: '', costCenter: '', years: {}, rule: null, pending: true, at: 0 });
    assert.equal(bookLineOf({ name: 'no ID' }), null);
    let b = withBookLine(null, { id: 'BL-1', years: { 2026: { budget: '1000.555' }, 1890: { budget: 1 } } }, { now: 5 });
    assert.deepEqual(b.lines[0].years, { 2026: { budget: 1000.56, forecast: null } });
    assert.throws(() => withBookLine(b, { id: 'bl_1' }), { code: 'exists' });
    assert.throws(() => withBookLine(b, { id: '' }), { code: 'noId' });
    b = withBookLine(b, { ...b.lines[0], id: 'BL_1', name: 'Run' }, { was: 'BL-1' });
    assert.deepEqual(b.lines.map((l) => [l.id, l.name]), [['BL_1', 'Run']], 'renamed in place');
    assert.deepEqual(yearsInBook(b), ['2026']);
    assert.deepEqual(withoutBookLines(b, ['bl-1']).lines, []);
    assert.throws(() => withBookLine(book(...Array.from({ length: BOOK_LIMITS.lines }, (_, i) => ({ id: `L${i}` }))), { id: 'more' }), { code: 'full' });
  });

  it('links by hand: shares above 100 % brought back, a renamed line followed, a removed one left to the automatic link', () => {
    assert.deepEqual(partsOf([{ id: 'A1', share: 1 }, { id: 'B1', share: 1 }, { id: '', share: 1 }, { id: 'C', share: 0 }]).map((p) => p.share), [0.5, 0.5]);
    let links = withLinks(null, [[k(1), [{ id: 'A1', share: 0.5 }, { id: 'B1', share: 0.5, fy: 2027 }]], [k(2), [{ id: 'A1', share: 1 }]], ['bad key', [{ id: 'A1', share: 1 }]]], 7);
    assert.deepEqual(Object.keys(links.pos), [k(1), k(2)]);
    links = relinked(links, 'a1', 'A2');
    assert.deepEqual(links.pos[k(1)].parts.map((p) => p.id), ['A2', 'B1']);
    links = relinked(links, 'A2', null);
    assert.deepEqual([Object.keys(links.pos), links.pos[k(1)].parts], [[k(1)], [{ id: 'B1', share: 0.5, fy: 2027 }]]);
    assert.deepEqual(withLinks(links, [[k(1), null]]).pos, {});
  });
});

describe('budget lines: which PO is on which', () => {
  it('a PO without a date is of the year of the day it was first seen here, not that day in UTC', (t) => {
    const was = process.env.TZ;
    t.after(() => { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; });
    const yearAt = (tz, at) => {
      process.env.TZ = tz;
      return allocate(engineOf([L('A1', 10, 10)]), { ...fact(1, { date: '' }), firstSeen: Date.parse(at) }).entries.map((e) => e.fy);
    };
    assert.deepEqual(yearAt('Asia/Tokyo', '2026-12-31T20:00:00Z'), [2027]);
    assert.deepEqual(yearAt('America/New_York', '2027-01-01T02:00:00Z'), [2026]);
  });

  it('finds the known IDs in a reference: whole, or among other text, never part of a longer code', () => {
    const byKey = new Map(['BL-100', 'BL-100-2', 'XX-GR-99901', '4711', 'OPS'].map((id) => [idKey(id), id]));
    const ids = (s) => knownIdsIn(s, byKey);
    assert.deepEqual(ids('bl_100'), ['BL-100']);
    assert.deepEqual(ids('OPS'), ['OPS'], 'a whole reference, whatever it looks like');
    assert.deepEqual(ids('ops run'), [], 'no digit: not looked for inside a text');
    assert.deepEqual(ids('XX_GR_99901_Some text'), ['XX-GR-99901']);
    assert.deepEqual(ids('BL-100-2'), ['BL-100-2']);
    assert.deepEqual(ids('BL-100-3'), []);
    assert.deepEqual(ids('BL-1001'), []);
    assert.deepEqual(ids('BL-100 / XX-GR-99901'), ['BL-100', 'XX-GR-99901']);
    assert.deepEqual(ids('no 4711.'), ['4711']);
    assert.deepEqual(ids(''), []);
  });

  it('puts a line\'s ID in a reference, in place of the one it holds, and takes it out', () => {
    const byKey = new Map(['BL-100', 'BL-200'].map((id) => [idKey(id), { id }]));
    const put = (s, id) => referenceWithLine(s, byKey, id ? { id } : null);
    assert.equal(put('', 'BL-100'), 'BL-100');
    assert.equal(put('Laptops', 'BL-100'), 'BL-100 - Laptops');
    assert.equal(put('bl_100 - Laptops', 'BL-200'), 'BL-200 - Laptops');
    assert.equal(put('2026 - BL-100 - Laptops', 'BL-200'), '2026 - BL-200 - Laptops');
    assert.equal(put('2026 - BL-100 - Laptops', null), '2026 - Laptops');
    assert.equal(put('BL-100', null), '');
    assert.equal(put('Laptops', null), 'Laptops');
  });

  it('a year PO Boost wrote first in a reference ("2027 - …") is the budget year of that line', () => {
    const e = engineOf([L('BL-1', 5000)], { poLines: { [k(1)]: read(['2027 - BL-1', 1000, 0, '2026-12-01'], ['2027-BL-1', 1000, 0, '2026-12-01']) } });
    assert.deepEqual(shares(e, fact(1, { amount: 2000 })).map((x) => x[1]).sort(), [2026, 2027]);
  });

  it('a link by hand wins over the reference, which wins over a rule; what is on none is to link', () => {
    const lines = [L('BL-1', 5000), L('BL-2', 5000), L('RULE', 5000, null, { rule: { dim: 'supplier', values: ['SUP-TEST-1'] } })];
    const f = fact(1, { received: 200 });
    assert.deepEqual(shares(engineOf(lines), f), [['RULE', 2026, 'rule', 1000, 200]]);
    assert.deepEqual(shares(engineOf(lines, { poLines: { [k(1)]: read(['bl_1', 1000]) } }), f), [['BL-1', 2026, 'ref', 1000, 200]]);
    assert.deepEqual(shares(engineOf(lines, { poLines: { [k(1)]: read(['bl_1', 1000]) }, links: { [k(1)]: [{ id: 'BL-2', share: 1, fy: null }] } }), f), [['BL-2', 2026, 'hand', 1000, 200]]);
    assert.deepEqual(shares(engineOf(lines.slice(0, 2)), f), [[null, 2026, 'none', 1000, 200]]);
    const later = fact(2, { date: '2025-05-01' });
    assert.deepEqual(shares(engineOf(lines), later), [[null, 2025, 'none', 1000, 0]], 'a rule only counts in the years its line has amounts for');
  });

  it('several lines\' references share the PO out by their amounts; each PO line in the year of its own date', () => {
    const lines = [L('BL-1', 5000), L('BL-2', 5000)];
    const f = fact(1, { amount: 4000, received: 1000, date: '2026-12-01' });
    const e = engineOf(lines, { poLines: { [k(1)]: read(['BL-1', 1000, 1000, '2026-12-15'], ['BL-2', 1000, 0, '2027-01-15'], ['', 2000, 0, '2027-02-15']) } });
    assert.deepEqual(shares(e, f), [['BL-1', 2026, 'ref', 1000, 1000], ['BL-2', 2027, 'ref', 1000, 0], [null, 2027, 'none', 2000, 0]]);
    assert.deepEqual([allocate(e, f).split, allocate(e, f).how], [true, 'ref']);
    // More received than its lines said when read: the oldest line not received yet.
    assert.deepEqual(shares(e, fact(1, { amount: 4000, received: 1500, date: '2026-12-01' })).map((x) => x[4]), [1000, 500, 0]);
    const april = engineOf(lines, { fyStart: 4, poLines: { [k(1)]: read(['BL-1', 4000, 0, '2027-02-15']) } });
    assert.equal(allocate(april, f).entries[0].fy, 2026, 'the fiscal year, not the calendar one');
  });

  it('a split by hand, with years set by hand: received fills the oldest year first; the rest of an incomplete split is to link', () => {
    const lines = [L('BL-1', 5000), L('BL-2', 5000)];
    const f = fact(1, { amount: 1000, received: 600 });
    assert.deepEqual(shares(engineOf(lines, { links: { [k(1)]: [{ id: 'BL-1', share: 0.5, fy: 2027 }, { id: 'BL-1', share: 0.5, fy: 2026 }] } }), f), [['BL-1', 2026, 'hand', 500, 500], ['BL-1', 2027, 'hand', 500, 100]]);
    assert.deepEqual(shares(engineOf(lines, { links: { [k(1)]: [{ id: 'BL-1', share: 0.6 }] } }), f), [['BL-1', 2026, 'hand', 600, 360], [null, 2026, 'none', 400, 240]]);
    const gone = allocate(engineOf(lines, { links: { [k(1)]: [{ id: 'BL-9', share: 1 }] } }), f);
    assert.deepEqual([gone.entries[0].line, gone.ids, gone.unknown], [null, [], ['BL-9']], 'an ID no line has: to link, and said');
  });

  it('a PO closed early commits what was received; the editor starts from what is linked automatically', () => {
    const lines = [L('BL-1', 5000), L('BL-2', 5000)];
    const e = engineOf(lines, { poLines: { [k(1)]: read(['BL-1', 750], ['BL-2', 250]) } });
    const closed = fact(1, { status: '3', received: 400 });
    assert.equal(allocate(e, closed).entries.reduce((n, x) => n + x.ordered, 0), 400);
    assert.deepEqual(partsFor(e, fact(1)), [{ id: 'BL-1', share: 0.75, fy: null }, { id: 'BL-2', share: 0.25, fy: null }]);
  });

  it('a negative received amount (a credit) with no line saying any is shared by the lines\' amounts', () => {
    const lines = [L('BL-1', 5000), L('BL-2', 5000)];
    assert.deepEqual(shares(engineOf(lines, { poLines: { [k(1)]: read(['BL-1', 750], ['BL-2', 250]) } }), fact(1, { received: -100 })).map((x) => x[4]), [-75, -25]);
  });

  it('names the IDs no line has, by the organization\'s pattern only', () => {
    const poLines = { [k(1)]: read(['BL-00007 run', 1000]) };
    assert.deepEqual(allocate(engineOf([L('BL-00001', 1)], { poLines }), fact(1)).unknown, []);
    const ref = lineRefOf({ budgets: { lineRef: { pattern: '^BL-\\d{5}$' } } });
    assert.deepEqual(allocate(engineOf([L('BL-00001', 1)], { poLines, ref }), fact(1)).unknown, ['BL-00007']);
  });
});

describe('budget lines: what is left', () => {
  const lines = [L('BL-1', 1000, 1500), L('BL-2', 1000), { id: 'BL-3' }, { id: 'OLD', years: { 2024: { budget: 1, forecast: null } } }];
  const links = Object.fromEntries([[1, 'BL-1'], [2, 'BL-2'], [3, 'BL-2'], [4, 'BL-3'], [5, 'BL-1'], [6, 'BL-1'], [8, 'BL-1']].map(([n, id]) => [k(n), [{ id, share: 1 }]]));
  const facts = [
    fact(1, { amount: 1200, received: 600 }), fact(2, { amount: 950, received: 950 }), fact(3, { status: '8', amount: 100 }), fact(4, { amount: 300, received: 100 }),
    fact(5, { status: '0', amount: 9000 }), fact(6, { date: '2025-06-01', amount: 700, received: 700 }), fact(7, { amount: 400, received: 50 }), fact(8, { status: '8', amount: 5000, goneAt: NOW }),
  ];
  const view = bookView(engineOf(lines, { links }), facts, { fy: 2026, today: TODAY, alertPct: 90 });
  const of = (id) => view.lines.find((u) => u.line.id === id);

  it('the forecast, else the budget, less what is received; ordered said next to it', () => {
    assert.deepEqual([of('BL-1').base, of('BL-1').kind, of('BL-1').ordered, of('BL-1').received, of('BL-1').left, of('BL-1').level], [1500, 'forecast', 1200, 600, 900, 'ok']);
    assert.deepEqual([of('BL-2').kind, of('BL-2').left, of('BL-2').level, of('BL-2').orderedOver], ['budget', 50, 'alert', 50], 'ordered and awaiting: 1,050 of 1,000');
    assert.deepEqual([of('BL-3').left, of('BL-3').level, of('BL-3').received], [null, 'none', 100]);
    assert.deepEqual([view.lines.length, view.others], [3, 1], 'a line of another year only, without a PO');
    assert.equal(of('BL-1').count, 1, 'neither a PO being entered, one refused, nor last year\'s');
  });

  it('totals, POs to link and alerts', () => {
    assert.deepEqual([view.totals.base, view.totals.left, view.totals.received, view.totals.ordered, view.totals.awaiting], [2500, 950, 1650, 2450, 100]);
    assert.deepEqual(view.toLink.map((x) => x.fact.number), ['7']);
    assert.deepEqual([view.totals.unlinked, view.totals.unlinkedReceived], [400, 50]);
    assert.deepEqual(bookAlerts(view).map((u) => u.line.id), ['BL-2']);
  });

  it('a PO taken by two lines\' rules is counted once in the totals', () => {
    const rule = { dim: 'all', values: [] };
    const two = bookView(engineOf([L('A1', 10, null, { rule }), L('B1', 10, null, { rule })]), [fact(1, { received: 1000 })], { fy: 2026, today: TODAY });
    assert.deepEqual([two.lines.map((u) => u.received), two.totals.received], [[1000, 1000], 1000]);
  });

  it('a PO about to be sent is set against what is ORDERED: nothing of it is received yet', () => {
    const e = engineOf(lines, { links });
    const impact = bookImpact(e, facts, { po: { ...fact(0), date: TODAY }, parts: [{ reference: 'BL-1', amount: 400, date: '' }, { reference: 'other', amount: 50 }], today: TODAY });
    assert.equal(impact.unlinked, 50);
    assert.deepEqual(impact.lines.map((x) => [x.line.id, x.amount, x.after, x.base, x.over, x.level, x.before.left]), [['BL-1', 400, 1600, 1500, 100, 'over', 900]]);
  });

  it('reads the PO lines not read yet, those on no line first; says how many are left', () => {
    const poLines = { [k(1)]: { at: NOW, lines: [{ reference: '', label: '', amount: 1, received: 0 }] }, [k(2)]: read(['x', 1]) };
    const got = linesToRead(engineOf(lines, { links, poLines }), facts, { fy: 2026, now: NOW, freshMs: 1000, max: 2 });
    assert.deepEqual(got, { keys: [k(7), k(4)], left: 2 });
    assert.deepEqual(linesToRead(engineOf(lines, { links, poLines }), facts, { fy: 2026, now: NOW, freshMs: 1000, max: 9 }).keys.at(-1), k(1), 'kept without dates: last');
  });
});

describe('budget lines: what earlier versions kept, backups', () => {
  const own = (extra) => ({ id: 'b_1', name: 'Digital', fy: 2026, amount: 1000, dim: 'costCenter', values: ['CC-TEST'], pending: true, ...extra });
  it('a PO on one line by a reference and on several by their rules: each part counted once', () => {
    const rule = { dim: 'all', values: [] };
    const f = fact(90001, { received: 1000 });
    const poLines = { [k(90001)]: read(['A1', 500, 500], ['', 500, 500]) };
    const engine = engineOf([L('A1', 10, null, { rule }), L('B1', 10, null, { rule })], { poLines });
    const view = bookView(engine, [f], { fy: 2026, today: TODAY });
    assert.deepEqual([view.totals.ordered, view.totals.received], [1000, 1000]);
    assert.deepEqual(partsFor(engine, f).map((p) => [p.id, p.share]), [['A1', 0.75], ['B1', 0.25]]);
  });

  it('the budget file\'s amount is kept beside an own line of the same ID and year with another one', () => {
    const lines = [{ id: 'x', name: 'BL-1', fy: 2026, amount: 1000, dim: 'all', values: [] }];
    const from = (amount) => linesFromOld({ lines, file: { year: 2026, at: 1, lines: [{ id: 'BL-1', label: 'Run', amount }] }, fy: 2026 }).map((l) => [l.id, l.years[2026].budget, !!l.rule]);
    assert.deepEqual(from(2500), [['BL-1', 1000, true], ['BL-1 (2)', 2500, false]]);
    assert.deepEqual(from(1000), [['BL-1', 1000, true]]);
  });

  it('converts own lines (same POs by the same rule) and the budget file, once; nothing lost', () => {
    const oldLines = { v: 1, lines: [own(), own({ id: 'b_2', fy: 2025, amount: 900 }), own({ id: 'b_3', dim: 'supplier', values: ['SUP-TEST-1'], amount: 5 }), own({ id: 'b_4', name: `${'x'.repeat(70)}1` }), own({ id: 'b_5', name: `${'x'.repeat(70)}2`, dim: 'all', values: [] })] };
    const oldFile = { v: 1, name: 'b.csv', year: '2026', at: 1, lines: [{ id: 'BL-1', label: 'Run', amount: 50 }, { id: 'digital', label: '', amount: 7 }] };
    const b = convertedBook(null, { oldLines, oldFile, fy: 2026, now: NOW });
    assert.deepEqual(b.lines.map((l) => l.id), ['Digital', 'Digital (2)', 'x'.repeat(60), `${'x'.repeat(54)} (2)`, 'BL-1', 'digital (3)']);
    assert.deepEqual([b.lines[0].years, b.lines[0].rule], [{ 2025: { budget: 900, forecast: null }, 2026: { budget: 1000, forecast: null } }, { dim: 'costCenter', values: ['CC-TEST'] }]);
    assert.equal(b.notice, true);
    assert.equal(convertedBook(b, { oldLines, oldFile, fy: 2026 }), null, 'once');
    assert.equal(convertedBook(null, { oldLines: null, oldFile: null, fy: 2026 }), null);
    const view = bookView(bookEngine({ book: b }), [fact(1, { received: 300 })], { fy: 2026, today: TODAY });
    assert.deepEqual(view.lines.find((u) => u.line.id === 'Digital').left, 700);
    assert.equal(linesFromOld({ file: oldFile, fy: 2026 }).length, 2);
  });

  it('a backup holds the lines and the links; restoring adds only what is missing', () => {
    const stored = book(L('BL-1', 5, 6, { name: 'Run', pending: false }), { id: 'BL-2', rule: { dim: 'all' } });
    const links = withLinks(null, [[k(1), [{ id: 'BL-1', share: 1 / 3 }, { id: 'BL-2', share: 2 / 3, fy: 2027 }]]]);
    const fail = () => { throw new Error('damaged'); };
    const back = readBook(JSON.parse(JSON.stringify(bookForFile(stored))), { fail });
    assert.deepEqual(back, bookOf(stored).lines);
    const pos = readLinks(JSON.parse(JSON.stringify(linksForFile(links))), { fail });
    assert.deepEqual(pos[k(1)].parts.map((p) => [p.id, p.fy]), [['BL-1', null], ['BL-2', 2027]]);
    assert.throws(() => readBook([{ name: 'x' }], { fail }));
    assert.throws(() => readLinks([{ company: '999001', number: '1', parts: [] }], { fail }));
    const merged = addMissingLines(book({ id: 'bl_1', name: 'Mine', years: { 2026: { budget: 1 } } }), back);
    assert.deepEqual([merged.added, merged.filled, merged.present], [1, 1, 0]);
    assert.deepEqual([merged.book.lines[0].name, merged.book.lines[0].years[2026]], ['Mine', { budget: 1, forecast: 6 }]);
    const again = addMissingLinks(withLinks(null, [[k(1), [{ id: 'KEPT', share: 1 }]]]), { ...pos, [k(2)]: pos[k(1)] });
    assert.deepEqual([again.added, again.present, linksOf(again.links).pos[k(1)].parts[0].id], [1, 1, 'KEPT']);
  });
});
