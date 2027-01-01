import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { poLifecycle, showOf } from '../../../extension/lib/lifecycle.js';
import {
  receiptMonthsOf, observe, setNotRequired, monthsOfOrder, monthStatus, compactReceiptMonths, monthsForFile, readMonthsData,
  mergeMonths, validationDate, validationDayOf, VALIDATION_DAY, dayTimeLeft, dayBefore, daysLeftUntil, alertDaysOf, ALERT_DAYS, receiptDueDay, yearEndDayOf, fyLastMonth,
} from '../../../extension/lib/receipt-months.js';
import { exportMarks, readMarksSection, mergeMarks, marksOf, resolvePending } from '../../../extension/lib/marks.js';

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const NOW = Date.parse('2026-12-03T10:00:00');
// An approved PO as Talentia lists it, approved on 15 Oct.
const po = (extra = {}, raw = {}) => ({
  number: '96301', company: '999001', status: '2', statusLabel: 'Validé', description: 'PRJ-01001 - Data Engineer - A. MARTIN', date: '2026-10-10',
  amount: 19440, received: 0, mine: true, ...extra, raw: { dateValidation: '2026-10-15', dateReception: '', receptionBy: '', ...raw },
});
const life = (o, today, months = null, validationDay = VALIDATION_DAY) => poLifecycle({ order: o, today, months, validationDay });
const state = (l) => [l.month, l.tone, l.title.key];

describe('receipt months: this month, last month', () => {
  it('a receipt still due is green at first, then yellow, orange and red as the month ends, saying the days left and what to do', () => {
    assert.deepEqual([daysLeftUntil('2026-11-01', '2026-11-30'), daysLeftUntil('2026-11-16', '2026-11-30'), daysLeftUntil('2026-11-30', '2026-11-30'),
      daysLeftUntil('2028-02-29', '2028-02-29'), daysLeftUntil('2026-12-16', '2026-12-15')], [30, 15, 1, 1, 0]);
    const at = (today, alertDays) => poLifecycle({ order: po(), today, alertDays });
    // November: 15 days left on the 16th, 14 on the 17th, 10 on the 21st, 9 on the 22nd, 5 on the 26th, 4 on the 27th.
    assert.deepEqual(['2026-11-16', '2026-11-17', '2026-11-21', '2026-11-22', '2026-11-26', '2026-11-27'].map((d) => {
      const l = at(d);
      return [l.level, l.tone, l.title.key, l.title.count ?? null, l.advice?.key ?? null];
    }), [
      ['calm', 'ok', 'lc.month.due', null, null],
      ['prepare', 'caution', 'lc.month.dueSoon', 14, 'lc.advice.prepare'],
      ['prepare', 'caution', 'lc.month.dueSoon', 10, 'lc.advice.prepare'],
      ['soon', 'warn', 'lc.month.dueSoon', 9, 'lc.advice.soon'],
      ['soon', 'warn', 'lc.month.dueSoon', 5, 'lc.advice.soon'],
      ['urgent', 'bad', 'lc.month.dueSoon', 4, 'lc.advice.urgent'],
    ]);
    assert.deepEqual([at('2026-11-27').advice.params.dueBy, at('2026-11-27').advice.params.until], ['2026-11-30', '2026-12-01']);
    assert.ok(showOf(at('2026-11-16')).has('due'), 'green, still among the receipts to do');
    assert.equal(life(po({ received: 7200 }, { dateReception: '2026-11-03' }), '2026-11-27').level, null, 'received: no level');
    // The user's own days (Settings & help).
    const mine = { prepare: 20, soon: 8, urgent: 2 };
    assert.deepEqual(['2026-11-11', '2026-11-12', '2026-11-23', '2026-11-24', '2026-11-29', '2026-11-30'].map((d) => at(d, mine).level),
      ['calm', 'prepare', 'prepare', 'soon', 'soon', 'urgent']);
  });

  it('in the fiscal year\'s last month, receipts are due by its 15th: counted to it, overdue (red) after it; the day and the year are the user\'s', () => {
    assert.deepEqual([fyLastMonth(1), fyLastMonth(7), fyLastMonth(4)], [12, 6, 3]);
    assert.deepEqual([receiptDueDay('2026-12'), receiptDueDay('2026-11'), receiptDueDay('2027-06', { fyStart: 7 }), receiptDueDay('2026-12', { fyStart: 7 }),
      receiptDueDay('2026-12', { yearEndDay: 0 }), receiptDueDay('2026-12', { yearEndDay: 10 })],
    ['2026-12-15', '2026-11-30', '2027-06-15', '2026-12-31', '2026-12-31', '2026-12-10']);
    assert.deepEqual([yearEndDayOf({}), yearEndDayOf({ receiptYearEndDay: 0 }), yearEndDayOf({ receiptYearEndDay: 20 }), yearEndDayOf({ receiptYearEndDay: 29 }),
      yearEndDayOf({ receiptYearEndDay: '10' })], [15, 0, 20, 15, 15]);
    // Received in November: December's receipt is what is due.
    const at = (today, receiptDue) => poLifecycle({ order: po({ received: 1000 }, { dateReception: '2026-11-20' }), today, receiptDue, now: Date.parse(`${today}T09:00:00Z`) });
    const seen = (l) => [l.level, l.tone, l.title.key, l.title.count ?? null, l.hint.key, l.advice?.key ?? null];
    assert.deepEqual(seen(at('2026-12-01')), ['calm', 'ok', 'lc.month.due', null, 'lc.hint.dueYearEnd', null], '15 days left');
    assert.deepEqual(seen(at('2026-12-02')), ['prepare', 'caution', 'lc.month.dueSoon', 14, 'lc.hint.dueYearEnd', 'lc.advice.prepare']);
    assert.deepEqual(seen(at('2026-12-12')), ['urgent', 'bad', 'lc.month.dueSoon', 4, 'lc.hint.dueYearEnd', 'lc.advice.urgentYearEnd']);
    assert.deepEqual([at('2026-12-15').title.key, at('2026-12-15').hint.params.dueBy, at('2026-12-15').hint.params.yearEnd], ['lc.month.dueSoonHours', '2026-12-15', true], 'its last hours');
    const late = at('2026-12-16');
    assert.deepEqual(seen(late), ['overdue', 'bad', 'lc.month.overdue', null, 'lc.hint.overdue', 'lc.advice.overdue']);
    assert.ok(showOf(late).has('due'), 'still among the receipts to do');
    assert.deepEqual(seen(at('2026-12-16', { fyStart: 1, yearEndDay: 0 })), ['calm', 'ok', 'lc.month.due', null, 'lc.hint.due', null], 'no earlier day: as any month');
    assert.equal(at('2026-12-16', { fyStart: 7, yearEndDay: 15 }).hint.key, 'lc.hint.due', 'a fiscal year from July ends in June');
    assert.equal(life(po({ received: 7200 }, { dateReception: '2026-12-18' }), '2026-12-20').month, 'received', 'received after the 15th: received');
  });

  it('takes the user\'s days when they make sense: each from 2 to 31, yellow above orange above red; else 15, 10 and 5', () => {
    assert.deepEqual(ALERT_DAYS, { prepare: 15, soon: 10, urgent: 5 });
    assert.deepEqual(alertDaysOf({}), ALERT_DAYS);
    assert.deepEqual(alertDaysOf({ receiptAlertDays: { prepare: 20, soon: 8, urgent: 2 } }), { prepare: 20, soon: 8, urgent: 2 });
    for (const bad of [{ prepare: 10, soon: 10, urgent: 5 }, { prepare: 15, soon: 10, urgent: 1 }, { prepare: 32, soon: 10, urgent: 5 },
      { prepare: 15.5, soon: 10, urgent: 5 }, { prepare: 15, soon: 4, urgent: 5 }, { prepare: 'x' }, null, 'x']) {
      assert.deepEqual(alertDaysOf({ receiptAlertDays: bad }), ALERT_DAYS, JSON.stringify(bad));
    }
  });

  it('on the month\'s last day, says the hours left until midnight Paris time, then the minutes (1.54)', () => {
    // 30 Nov ends at 23:00 UTC (Paris, UTC+1); 31 March at 22:00 UTC (summer time).
    assert.deepEqual(dayTimeLeft('2026-11-30', Date.parse('2026-11-30T18:41:00Z')), { unit: 'hours', n: 4 }, 'rounded down');
    assert.deepEqual(dayTimeLeft('2026-11-30', Date.parse('2026-11-30T22:20:00Z')), { unit: 'minutes', n: 40 });
    assert.deepEqual(dayTimeLeft('2026-11-30', Date.parse('2026-11-30T22:59:40Z')), { unit: 'minutes', n: 1 }, 'never 0');
    assert.deepEqual(dayTimeLeft('2026-03-31', Date.parse('2026-03-31T21:30:00Z')), { unit: 'minutes', n: 30 });
    assert.deepEqual(dayTimeLeft('2026-12-15', Date.parse('2026-12-15T20:00:00Z')), { unit: 'hours', n: 3 }, 'any day, the 15th too');
    assert.equal(dayTimeLeft('2026-11-30', Date.parse('2026-11-29T22:59:00Z')), null, 'a day or more: days');
    assert.equal(dayTimeLeft('2026-11-30', Date.parse('2026-11-30T23:00:00Z')), null, 'the day is over');
    const at = (now) => poLifecycle({ order: po(), today: '2026-11-30', now: Date.parse(now) });
    const hours = at('2026-11-30T18:41:00Z');
    assert.deepEqual([hours.title.key, hours.title.count, hours.title.unit, hours.tone], ['lc.month.dueSoonHours', 4, 'hours', 'bad']);
    const minutes = at('2026-11-30T22:20:00Z');
    assert.deepEqual([minutes.title.key, minutes.title.count, minutes.title.unit], ['lc.month.dueSoonMinutes', 40, 'minutes']);
    const days = poLifecycle({ order: po(), today: '2026-11-27', now: Date.parse('2026-11-30T18:41:00Z') });
    assert.deepEqual([days.title.key, days.title.count, days.title.unit], ['lc.month.dueSoon', 4, 'days'], 'another day than the last: days');
  });

  it('a month marked not required is gray, out of the receipts to do; a receipt dated that month wins', () => {
    const marks = { nr: { '2026-11': Date.parse('2026-11-20T09:00:00') }, got: {}, none: [] };
    const marked = life(po(), '2026-11-27', marks);
    assert.deepEqual(state(marked), ['notRequired', 'muted', 'lc.month.notRequired']);
    assert.deepEqual([marked.hint.key, marked.hint.params.marked, marked.hint.params.from], ['lc.hint.notRequired', '2026-11-20', '2026-12-01']);
    assert.ok(!showOf(marked).has('due'));
    const received = life(po({ received: 7200 }, { dateReception: '2026-11-26', receptionBy: 'jdoe' }), '2026-11-27', marks);
    assert.equal(received.month, 'received');
    assert.equal(received.hint.params.until, '2026-12-01', 'it can be canceled in Talentia until finance books November (the 1st)');
  });

  it('last month\'s receipt missing shows from the 1st to the validation day, before this month\'s, and only when it was expected', () => {
    const lastOct = po({ received: 7200 }, { dateReception: '2026-10-30', receptionBy: 'jdoe' });
    const missing = life(lastOct, '2026-12-01');
    // Finance books November around the 1st: its receipt was due by the end of 30 November, so on the 1st it is overdue
    // (1.61: never "until 1 Dec", which could be read as the whole day); the hover keeps finance's day.
    assert.deepEqual(state(missing), ['missing', 'bad', 'lc.month.missingLate']);
    assert.deepEqual([missing.hint.params.prev, missing.hint.params.until, missing.hint.params.safe, missing.hint.params.late], ['2026-11', '2026-12-01', '2026-11-30', true]);
    const early = life(lastOct, '2026-12-03', null, 5);
    assert.deepEqual([early.title.key, early.title.params.safe, early.title.params.late], ['lc.month.missing', '2026-12-04', false], 'finance on the 5th: until the 4th');
    assert.deepEqual([dayBefore('2026-12-01'), dayBefore('2027-01-01'), dayBefore('2028-03-01')], ['2026-11-30', '2026-12-31', '2028-02-29']);
    assert.ok(showOf(missing).has('due'), 'counted among the receipts to do');
    assert.equal(life(lastOct, '2026-12-02').month, 'due', 'once finance booked November (the 1st, its accruals), it is history');
    assert.equal(life(lastOct, '2026-12-03', null, 5).month, 'missing', 'the validation day is a setting');
    assert.equal(life(lastOct, '2026-12-01', { nr: { '2026-11': NOW }, got: {}, none: [] }).month, 'due', 'November marked not required');
    assert.equal(life(lastOct, '2026-12-01', { nr: {}, got: { '2026-11': { day: '2026-11-12', by: 'x' } }, none: [] }).month, 'due', 'received in November');
    assert.equal(life(po({}, { dateValidation: '2026-12-01' }), '2026-12-01').month, 'due', 'approved after November');
    assert.equal(life(po({ description: 'Run Q3 2026 - Cloud' }), '2026-12-01').month, 'late', 'its period ended before November');
    assert.equal(life(po({ received: 100 }, { dateReception: '2026-12-02' }), '2026-12-03').month, 'received', 'received this month first');
    assert.equal(validationDayOf({ receiptValidationDay: 31 }), 1, 'a day every month has (the 1st by default)');
    assert.equal(validationDate('2026-12', 5), '2027-01-05');
    // The fiscal year's last month was due earlier: said so, not "the day before finance's".
    const december = life(po({ received: 7200 }, { dateReception: '2026-11-30', receptionBy: 'jdoe' }), '2027-01-01');
    assert.deepEqual([december.title.key, december.title.params.safe], ['lc.month.missingLate', '2026-12-15']);
  });
});

describe('receipt months: the record kept in this browser', () => {
  it('keeps the month of each latest receipt Talentia shows, and the months since without one', () => {
    let rm = observe(receiptMonthsOf(null), [po({ received: 7200 }, { dateReception: '2026-09-30', receptionBy: 'jdoe' })], '2026-11-27', NOW);
    let e = monthsOfOrder(rm, po());
    assert.deepEqual([e.got, e.none], [{ '2026-09': { day: '2026-09-30', by: 'jdoe', total: 7200 } }, ['2026-10']], 'with the total received then (this browser only)');
    assert.equal(observe(rm, [po({ received: 7200 }, { dateReception: '2026-09-30', receptionBy: 'jdoe' })], '2026-11-27', NOW + 1), null, 'nothing new');
    rm = observe(rm, [po({ received: 9000 }, { dateReception: '2026-12-02', receptionBy: 'asmith' })], '2026-12-03', NOW);
    e = monthsOfOrder(rm, po());
    // November was seen without receipt only up to the 27th: one on the 28th to 30th could hide behind December's.
    assert.deepEqual([Object.keys(e.got), e.none], [['2026-09', '2026-12'], ['2026-10']]);
    assert.deepEqual(['2026-09', '2026-10', '2026-11', '2026-12', '2026-08'].map((ym) => monthStatus(e, ym)), ['received', 'none', null, 'received', null]);
    const never = observe(receiptMonthsOf(null), [po()], '2026-12-03', NOW);
    assert.deepEqual(monthsOfOrder(never, po()).none, ['2026-10', '2026-11'], 'from its approval, nothing received');
    assert.equal(observe(receiptMonthsOf(null), [po({ status: '8' })], '2026-12-03', NOW), null, 'only approved POs');
  });

  it('follows a second receipt the same day, and forgets receipts Talentia no longer shows (canceled, 1.49)', () => {
    const at = (received, raw) => po({ received }, { receptionBy: 'jdoe', ...raw });
    let rm = observe(receiptMonthsOf(null), [at(3600, { dateReception: '2026-11-27' })], '2026-11-30', NOW);
    rm = observe(rm, [at(4320, { dateReception: '2026-11-30' })], '2026-11-30', NOW + 1);
    assert.deepEqual(monthsOfOrder(rm, po()).got['2026-11'], { day: '2026-11-30', by: 'jdoe', total: 4320 });
    rm = observe(rm, [at(5040, { dateReception: '2026-11-30' })], '2026-11-30', NOW + 2);
    assert.equal(monthsOfOrder(rm, po()).got['2026-11'].total, 5040, 'the same day, more received');
    // Réception Annulation takes back the latest receipt: the list shows the one before it, then none.
    rm = observe(rm, [at(3600, { dateReception: '2026-11-27' })], '2026-11-30', NOW + 3);
    assert.deepEqual(monthsOfOrder(rm, po()).got, { '2026-11': { day: '2026-11-27', by: 'jdoe', total: 3600 } });
    rm = observe(rm, [at(0, { dateReception: '', receptionBy: '' })], '2026-11-30', NOW + 4);
    assert.deepEqual(monthsOfOrder(rm, po())?.got || {}, {});
  });

  it('marks a month not required, and back; keeps 24 months', () => {
    const rm = setNotRequired(receiptMonthsOf(null), po(), '2026-12', true, NOW);
    assert.equal(monthsOfOrder(rm, po()).nr['2026-12'], NOW);
    assert.equal(setNotRequired(rm, po(), '2026-12', true, NOW + 1), rm, 'already marked');
    assert.equal(monthsOfOrder(setNotRequired(rm, po(), '2026-12', false), po()), null, 'nothing left: forgotten');
    const old = { v: 1, pos: { '999001|96301': { desc: 'x', nr: { '2024-11': 1 }, got: { '2026-11': { day: '2026-11-03', by: '' } }, none: ['2024-10'], at: 1 } } };
    assert.deepEqual(compactReceiptMonths(old, '2026-12-03').pos['999001|96301'], { desc: 'x', nr: {}, got: { '2026-11': { day: '2026-11-03', by: '' } }, none: [], at: 1 });
  });

  it('writes nothing when nothing changes: a PO with nothing to record yet, a record in any order (1.64.1)', () => {
    assert.equal(observe(receiptMonthsOf(null), [po({}, { dateValidation: '2026-12-01' })], '2026-12-03', NOW), null, 'approved this month, nothing received');
    const entry = (at) => ({ desc: 'x', nr: { '2026-11': at }, got: {}, none: [], at });
    const kept = { v: 1, pos: { '999001|96301': entry(1), '999001|96302': entry(2) } };
    assert.equal(compactReceiptMonths(kept, '2026-12-03'), kept, 'the latest changed last: not sorted again');
    const over = { v: 1, pos: { ...kept.pos, bad: entry(3) } };
    assert.deepEqual(Object.keys(compactReceiptMonths(over, '2026-12-03').pos), ['999001|96302', '999001|96301'], 'a change: the latest first, as before');
  });

  it('travels in backups with favorites and tags, as fingerprints, without who entered a receipt', async () => {
    const rm = setNotRequired(observe(receiptMonthsOf(null), [po({ received: 7200 }, { dateReception: '2026-09-30', receptionBy: 'jdoe' })], '2026-11-27', NOW), po(), '2026-11', true, NOW);
    const { section } = await exportMarks({ marks: null, periods: {}, months: rm, orders: [po()] }, { salt: 'abcdefghijklmnop' });
    assert.equal(section.items.length, 1);
    assert.deepEqual(section.items[0].months, { notRequired: { '2026-11': new Date(NOW).toISOString() }, received: { '2026-09': '2026-09-30' }, none: ['2026-10'] });
    assert.ok(!JSON.stringify(section).includes('jdoe') && !JSON.stringify(section).includes('96301'));
    const read = readMarksSection(section, { fail: () => { throw new Error('damaged'); }, readDate: (v) => Date.parse(v) });
    assert.deepEqual(read.items[0].months, { nr: { '2026-11': NOW }, got: { '2026-09': { day: '2026-09-30', by: '' } }, none: ['2026-10'] });
    assert.throws(() => readMonthsData({ received: { '2026-09': '2026-10-01' } }, { fail: () => { throw new Error('damaged'); }, readDate: Date.parse }), /damaged/);
    // Imported in another browser that already knows November was received: what it knows stays.
    const here = observe(receiptMonthsOf(null), [po({ received: 9000 }, { dateReception: '2026-11-20', receptionBy: 'asmith' })], '2026-11-27', NOW);
    const merged = mergeMarks(marksOf(null), {}, [{ key: '999001|96301', desc: po().description, months: read.items[0].months, at: NOW }], here);
    const e = monthsOfOrder(merged.months, po());
    assert.deepEqual([e.got['2026-11'].by, e.got['2026-09'].day, e.nr['2026-11'], merged.changed], ['asmith', '2026-09-30', NOW, 1]);
    assert.equal(mergeMonths(merged.months, '999001|96301', '', read.items[0].months).changed, false, 'twice: nothing new');
    // Waiting for Talentia to show its PO, then found.
    const waiting = { ...marksOf(null), pending: [{ salt: 'abcdefghijklmnop', ref: 'a'.repeat(64), fav: false, tags: [], period: null, months: read.items[0].months, at: NOW }] };
    const found = resolvePending(waiting, {}, [{ salt: 'abcdefghijklmnop', ref: 'a'.repeat(64), key: '999001|96301', desc: po().description }], null);
    assert.deepEqual([found.resolved, found.marks.pending.length, Object.keys(found.months.pos)], [1, 0, ['999001|96301']]);
    assert.deepEqual(monthsForFile(null), null);
  });
});
