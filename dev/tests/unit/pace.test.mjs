// extension/lib/pace.js: the period a PO covers, and what is received against the time gone.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { periodFromText, poPeriod, receivedPace, checkPeriod, pctText, wholePct, isoDay } from '../../../extension/lib/pace.js';

const range = (text, year = 2026) => {
  const p = periodFromText(text, { year });
  return p ? [p.start, p.end] : null;
};
const Q4 = ['2026-10-01', '2026-12-31'];

describe('the period a description names', () => {
  it('reads quarters, halves and months, in English and French, with the words as written', () => {
    assert.deepEqual(periodFromText('PRJ-01006 - V. LAMBERT Q4 2026', { year: 2026 }), { start: Q4[0], end: Q4[1], label: 'Q4 2026' });
    assert.deepEqual(range('Data T1 2027'), ['2027-01-01', '2027-03-31']);
    assert.deepEqual(range('Run 2026-Q3'), ['2026-07-01', '2026-09-30']);
    assert.deepEqual(range('Run Q4\'26 Dupont'), Q4);
    assert.deepEqual(range('Data Engineer Q4 26'), Q4, 'two digits after a space, ending the description');
    assert.deepEqual(range('4e trimestre 2026'), Q4);
    assert.deepEqual([range('4 trimestre 2026'), range('4 e  trimestre 2026'), range('4th quarter of 2026'), range('1er semestre 2026')], [Q4, Q4, Q4, ['2026-01-01', '2026-06-30']]);
    assert.deepEqual(range('Q3-Q4 2026'), ['2026-07-01', '2026-12-31']);
    assert.deepEqual(range('Q4-Q1 2027'), ['2026-10-01', '2027-03-31'], 'a range wrapping into the named year starts the year before');
    assert.deepEqual(range('Support S2 2026'), ['2026-07-01', '2026-12-31']);
    assert.deepEqual(range('Support H1-26'), ['2026-01-01', '2026-06-30']);
    assert.deepEqual(range('2e semestre 2026'), ['2026-07-01', '2026-12-31']);
    assert.deepEqual(range('Prestation octobre 2026'), ['2026-10-01', '2026-10-31']);
    assert.deepEqual(range('Licence Févr. 2028'), ['2028-02-01', '2028-02-29']);
    assert.deepEqual(range('Oct–Dec 2026'), Q4);
    assert.deepEqual(range('novembre à février 2027'), ['2026-11-01', '2027-02-28']);
    assert.deepEqual(range('Oct 2026 - Mar 2027'), ['2026-10-01', '2027-03-31']);
    assert.deepEqual(range('Q3 2026 + Q1 2027'), ['2026-07-01', '2027-03-31']);
    assert.equal(periodFromText('Q3 2026 + Q1 2027', { year: 2026 }).label, 'Q3 2026 + Q1 2027');
  });

  it('reads a list sharing one year whole (1.93.1: its last one or two items were read alone)', () => {
    assert.deepEqual(range('Run Oct, Nov, Dec 2026'), Q4);
    assert.deepEqual(range('Run Oct, Nov and Dec 2026'), Q4);
    assert.deepEqual(range('Jan, Feb, Mar 2026'), ['2026-01-01', '2026-03-31']);
    assert.deepEqual(range('Nov, Dec, Jan 2027'), ['2026-11-01', '2027-01-31']);
    assert.deepEqual(range('Q1, Q2 2026'), ['2026-01-01', '2026-06-30']);
    assert.deepEqual(range('Q1+Q2+Q3 2026'), ['2026-01-01', '2026-09-30']);
    assert.deepEqual(range('Q3, Q1 2026'), ['2026-01-01', '2026-09-30'], 'out of order: all in the year written');
    assert.deepEqual(range('H1, H2 2026'), ['2026-01-01', '2026-12-31']);
    assert.deepEqual(periodFromText('Run Q1, Q2 2026 - Cloud', { year: 2026 }).label, 'Q1, Q2 2026');
  });

  it('reads dates and numbered months; a year alone is the whole year', () => {
    assert.deepEqual(range('du 01/10/2026 au 31/12/2026'), Q4);
    assert.deepEqual(range('01.10.26-31.12.26'), Q4);
    assert.deepEqual(range('2026-10-01 → 2026-12-31'), Q4);
    assert.deepEqual(range('Prestation 10/2026'), ['2026-10-01', '2026-10-31']);
    assert.deepEqual(range('10/2026 - 12/2026'), Q4);
    assert.deepEqual(range('Licences Microsoft 2026'), ['2026-01-01', '2026-12-31']);
    assert.deepEqual(range('du 1er octobre au 31 décembre 2026'), Q4);
    assert.deepEqual(range('15 décembre au 15 janvier 2027'), ['2026-12-15', '2027-01-15']);
    assert.deepEqual(range('1 Oct 2026 - 31 Mar 2027'), ['2026-10-01', '2027-03-31']);
    assert.deepEqual(range('Oct 1 - Dec 31, 2026'), Q4);
  });

  it('reads ranges whole, and never across what another rule read', () => {
    assert.deepEqual(periodFromText('Support 2026-Q1 - 2027-Q4', { year: 2026 }), { start: '2026-01-01', end: '2027-12-31', label: '2026-Q1 - 2027-Q4' });
    assert.deepEqual(range('Q4 2026 - Q1 2027'), ['2026-10-01', '2027-03-31']);
    assert.deepEqual(range('S2 2026 - S1 2027'), ['2026-07-01', '2027-06-30']);
    assert.deepEqual(range('2026-H2 - 2027-H1'), ['2026-07-01', '2027-06-30']);
    assert.deepEqual(range('Maintenance 2026, livraison 15/10/2026'), ['2026-01-01', '2026-12-31'], 'the day is read, then left alone');
  });

  it('reads a period whose year comes first (1.97), months included', () => {
    assert.deepEqual(periodFromText('Support 2026 Sep - 2027 Mar', { year: 2026 }), { start: '2026-09-01', end: '2027-03-31', label: '2026 Sep - 2027 Mar' });
    assert.deepEqual(range('Run 2026 Q4 - 2027 Q1 - Cloud'), ['2026-10-01', '2027-03-31']);
    assert.deepEqual(range('Run 2026 Q1-Q3'), ['2026-01-01', '2026-09-30']);
    assert.deepEqual(range('Run 2026 sept. à déc.'), ['2026-09-01', '2026-12-31']);
    assert.deepEqual(range('Licences 2026 Nov'), ['2026-11-01', '2026-11-30']);
    assert.deepEqual(range('Licences 2026 Nov 2027', 2027), ['2027-11-01', '2027-11-30'], 'the month beside its year');
    assert.deepEqual(range('Licences 2026 - Mars'), ['2026-01-01', '2026-12-31'], 'two things, not a month');
  });

  it('finds none in references, names, days or far years', () => {
    for (const text of ['PRJ-01001 - Data Engineer - A. MARTIN', 'TEST-002 - Data Engineer - A. MARTIN', 'PRJ-2026-001', 'Maintenance serveurs',
      'Livraison 01/10/2026', 'Livraison 15 octobre 2026', 'Delivery Oct 15, 2026', 'Lot 2 mars 2026', 'Q4 FY26', 'Oct 26', 'Q1 25 jours',
      '31/02/2026 - 30/04/2026', '', null]) {
      assert.equal(periodFromText(text, { year: 2026 }), null, String(text));
    }
    assert.equal(periodFromText('Q4 2041', { year: 2026 }), null, 'a year far from the PO\'s is something else');
    assert.deepEqual(range('Q4 2041', 2040), ['2041-10-01', '2041-12-31']);
  });
});

describe('a description made to be slow to read (1.64.4)', () => {
  it('reads a number followed by many spaces at once, as before', () => {
    const started = performance.now();
    assert.equal(periodFromText(`Lot 1${' '.repeat(40000)}x`, { year: 2026 }), null);
    assert.deepEqual(range(`2${' '.repeat(40000)}trimestre 2026`), ['2026-04-01', '2026-06-30']);
    assert.ok(performance.now() - started < 250, `${Math.round(performance.now() - started)} ms`);
  });
});

describe('the period of a PO', () => {
  const order = { company: '999001', number: '95555', description: 'PRJ-01006 - Q4 2026', date: '2026-09-21', realizationDate: '2026-10-01' };

  it('is the user\'s own, else the description\'s, else from the PO date to the expected delivery date', () => {
    assert.deepEqual(poPeriod(order, { start: '2026-10-15', end: '2026-12-15', at: 5 }), { start: '2026-10-15', end: '2026-12-15', source: 'saved', label: '', at: 5 });
    assert.deepEqual(poPeriod(order), { start: Q4[0], end: Q4[1], label: 'Q4 2026', source: 'description' });
    assert.deepEqual(poPeriod(order, { start: '2026-12-15', end: '2026-10-15' }).source, 'description', 'an unusable saved period is ignored');
    const plain = { ...order, description: 'Data Engineer', realizationDate: '2026-12-31 00:00:00.0' };
    assert.deepEqual(poPeriod(plain), { start: '2026-09-21', end: '2026-12-31', source: 'dates', label: '' });
    assert.equal(poPeriod({ ...plain, realizationDate: '2026-09-21' }), null, 'expected on its PO date: no period');
    assert.equal(poPeriod({ ...plain, realizationDate: '2026-09-01' }), null);
    assert.equal(poPeriod({ ...plain, date: '' }), null);
  });

  it('is checked: both days, in order, at most 10 years, between 2000 and 2099', () => {
    assert.equal(checkPeriod({ start: '2026-10-01', end: '2026-10-01' }), null);
    assert.equal(checkPeriod({ start: '2026-10-01', end: '' }), 'missing');
    assert.equal(checkPeriod({ start: '2026-02-30', end: '2026-03-01' }), 'missing');
    assert.equal(checkPeriod({ start: '2026-10-02', end: '2026-10-01' }), 'order');
    assert.equal(checkPeriod({ start: '2026-01-01', end: '2035-12-31' }), null, 'ten years');
    assert.equal(checkPeriod({ start: '2026-01-01', end: '2037-01-01' }), 'long');
    assert.equal(checkPeriod({ start: '1999-12-31', end: '2026-01-01' }), 'range');
    assert.equal(isoDay('2026-11-27 17:23:00.63'), '2026-11-27');
    assert.equal(isoDay('27/11/2026'), '');
  });
});

describe('received against time', () => {
  const po = { amount: 49920, received: 14820, invoiced: 14820 };
  const q4 = { start: Q4[0], end: Q4[1] };
  const today = '2026-11-27';

  it('compares the share received with the share of the period gone (days, first and last included)', () => {
    const p = receivedPace(po, q4, today);
    assert.deepEqual(p.time, { total: 92, elapsed: 57, left: 35, share: 57 / 92, startsIn: 0, endedAgo: 0 });
    assert.deepEqual([p.status, p.tone, p.toReceive, p.expected, p.gap, p.atEnd], ['behind', 'warn', 35100, 30928.7, -16108.7, 23920]);
    assert.equal(receivedPace({ ...po, received: 30000 }, q4, today).status, 'onPace', 'within 10 points');
    const ahead = receivedPace({ ...po, received: 40000 }, q4, today);
    assert.deepEqual([ahead.status, ahead.tone, ahead.runsOutOn], ['ahead', 'bad', '2026-12-11'], 'at this pace, used up 71 days in');
    assert.equal(receivedPace({ ...po, received: 0 }, q4, today).atEnd, null, 'no projection from nothing');
    const ten = { start: '2026-11-01', end: '2026-11-10' };
    assert.equal(receivedPace({ amount: 100, received: 80 }, ten, '2026-11-08').status, 'onPace', 'exactly 10 points ahead (0.8 - 0.7 in floating point)');
    assert.equal(receivedPace({ amount: 100, received: 70 }, ten, '2026-11-09').status, 'onPace', 'exactly 10 points behind');
  });

  it('says when the period has not started, is over, or does not matter any more', () => {
    const before = receivedPace({ ...po, received: 0 }, q4, '2026-09-25');
    assert.deepEqual([before.status, before.time.startsIn, before.time.share], ['notStarted', 6, 0]);
    const early = receivedPace({ ...po, received: 10000 }, q4, '2026-09-25');
    assert.deepEqual([early.status, early.runsOutOn], ['ahead', null]);
    const over = receivedPace(po, q4, '2027-01-05');
    assert.deepEqual([over.status, over.time.endedAgo, over.time.share, over.time.left], ['late', 5, 1, 0]);
    assert.equal(receivedPace({ ...po, received: 49919.996 }, q4, today).status, 'done');
    assert.equal(receivedPace({ ...po, received: 50000 }, q4, today).status, 'over');
    assert.equal(receivedPace({ ...po, closed: true }, q4, today).status, 'closed');
    assert.equal(receivedPace({ ...po, received: 0, approved: false }, q4, today).status, 'pending');
    assert.deepEqual([receivedPace(po, null, today).status, receivedPace(po, null, today).tone, receivedPace(po, null, today).time], ['noPeriod', 'info', null]);
    assert.equal(receivedPace({ amount: 0 }, q4, today).status, 'none');
  });

  it('counts whole days whatever the clock change', () => {
    const march = { start: '2026-03-01', end: '2026-03-31' };
    assert.deepEqual(receivedPace(po, march, '2026-03-30').time, { total: 31, elapsed: 29, left: 2, share: 29 / 31, startsIn: 0, endedAgo: 0 });
    const oneDay = receivedPace(po, { start: '2026-10-01', end: '2026-10-01' }, '2026-10-01');
    assert.deepEqual([oneDay.time.total, oneDay.time.left], [1, 1]);
  });

  it('shows shares so that they never claim all, or nothing, wrongly', () => {
    assert.equal(pctText(14820 / 49920), '30%');
    assert.equal(pctText(0.996), '99%');
    assert.equal(pctText(1), '100%');
    assert.equal(pctText(1.004), '> 100%');
    assert.equal(pctText(0.004), '< 1%');
    assert.equal(pctText(0), '0%');
    assert.equal(pctText(null), '—');
    assert.equal(pctText(0.3, 'fr').replace(/\s/g, ' '), '30 %');
    // As whole numbers in texts (1.93.1): 99,600 of 100,000 received is not 100 %.
    assert.deepEqual([wholePct(0.996), wholePct(0.001), wholePct(1), wholePct(0), wholePct(1.004)], [99, 1, 100, 0, 100]);
  });
});
