// The review of a receipt plan (1.74, lib/receipt-review.js): each item checked against Talentia's lines read now (ready,
// to check, blocked, and why), quantities lowered never raised, the receipts it makes, the summary (the results for the
// service: tests/unit/service-state.test.mjs). Made-up data.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildReview, checkQuantity, lowered, stepped, totalsOf, receiptsOf, leftAfter, lineOverflows, summaryText, summaryCounts,
} from '../../../extension/lib/receipt-review.js';

const TODAY = '2026-12-14';
const plan = (items, extra = {}) => ({ month: '2026-12', generatedAt: '2026-12-14T07:30:00Z', closesOn: '2026-12-16', endsOn: '2026-12-16', importedAt: 0, name: 'plan.json', items, ...extra });
const item = (ref, po, fields = {}) => ({
  ref, revision: 1, status: 'approved', company: '999001', poNumber: po, lineId: `${po}1`, unit: 'day', quantity: 5, lineReceivedAtPlan: 0,
  reason: null, poLabel: '', lineLabel: '', waitingFor: '', components: null, people: [], approvedAt: null, ...fields,
});
const order = (po, fields = {}, raw = {}) => ({
  id: `id${po}`, number: po, company: '999001', source: 'reception', status: '2', amount: 16000, received: 0, description: `PO ${po}`, supplierName: 'NORTHWIND IT',
  raw: { isSolde: 'false', isBloque: 'false', dateReception: '', receptionBy: '', ...raw }, ...fields,
});
const line = (po, fields = {}) => ({ id: `${po}1`, description: 'Engineer - days', quantity: 20, unit: 'J', unitPrice: 800, amount: 16000, receivedAmount: 0, receivedQuantity: 0, ...fields });
const statesOf = (r) => Object.fromEntries(r.groups.flatMap((g) => g.rows).map((row) => [row.ref, [row.state, ...row.reasons.map((x) => x.key)]]));

describe('a receipt plan\'s review (1.74)', () => {
  it('says each item ready, to check or blocked, and why; the items not received now apart', () => {
    const orders = [
      order('97001', { received: 4000 }), order('97002'), order('97003', { received: 4000 }, { dateReception: '2026-12-03', receptionBy: 'jdoe' }), order('97004'),
      order('97005'), order('97006'), order('97007', { status: '3', source: 'received' }), order('97008', {}, { isBloque: 'true' }), order('97009'), order('97010'),
      order('97011'), order('97012'),
    ];
    const reads = new Map([
      ['999001|97001', { lines: [line('97001', { receivedAmount: 4000 })] }],
      ['999001|97002', { lines: [line('97002')] }],
      ['999001|97003', { lines: [line('97003', { receivedAmount: 4000 })], thisMonth: { day: '2026-12-03', by: 'John DOE', days: 2 } }],
      ['999001|97004', { lines: [line('97004', { quantity: 3, amount: 2400 })] }],
      ['999001|97005', { lines: [line('97005', { receivedAmount: 1600 })] }],
      ['999001|97006', { lines: [line('97006', { unit: 'M', unitPrice: 5000 })] }],
      ['999001|97009', { lines: [line('97009')], locked: true }],
      ['999001|97010', { lines: [line('97010')], pending: { date: '2026-12-10' } }],
      ['999001|97011', { error: true, errorText: 'HTTP 500' }],
      ['999001|97012', { lines: [line('97012')] }],
    ]);
    const p = plan([
      item('a', '97001', { quantity: 6, lineReceivedAtPlan: 5, people: [{ ref: 'p1', name: 'Alex MARTIN' }] }),
      item('b', '97002', { quantity: 5.1 }),
      item('c', '97003', { quantity: 2, lineReceivedAtPlan: 5 }),
      item('d', '97004', { quantity: 4 }),
      item('e', '97005', { quantity: 2 }),
      item('f', '97006', { quantity: 2 }),
      item('g', '97007'), item('h', '97008'), item('i', '97009'), item('j', '97010'), item('k', '97011'),
      item('l', '97012', { lineId: '999' }),
      item('w', '97001', { status: 'confirmed', lineId: '970012', quantity: 8 }),
      item('x', '97002', { status: 'needs_attention', reason: 'amendment_pending', lineId: null, quantity: null }),
      item('y', '97099', { company: '999002' }),
    ]);
    const r = buildReview(p, { orders, reads, today: TODAY, names: true });
    assert.deepEqual(statesOf(r), {
      a: ['ready'], b: ['check', 'rpr.c.quarter'], c: ['check', 'rpr.c.already'], d: ['blocked', 'rpr.b.over'], e: ['blocked', 'rpr.b.stale'], f: ['blocked', 'rpr.b.unit'],
      g: ['blocked', 'rpr.b.notToReceive'], h: ['blocked', 'rpr.b.blockedPo'], i: ['blocked', 'rpr.b.locked'], j: ['blocked', 'rpr.b.pending'], k: ['blocked', 'rpr.b.readFailed'],
      l: ['blocked', 'rpr.b.lineNotFound'],
    });
    assert.deepEqual([r.waiting.map((x) => x.ref), r.attention.map((x) => x.ref), r.notFound.map((x) => x.ref)], [['w'], ['x'], ['y']]);
    assert.deepEqual(r.counts, { others: 0, othersPos: 0, notMine: 0, ready: 1, readyDays: 6, check: 2, blocked: 9, waiting: 1, attention: 1, notFound: 1 });
    const a = r.groups[0].rows[0];
    assert.deepEqual([a.people, a.received, a.value, a.max, leftAfter(a)], [['Alex MARTIN'], 5, 6, 6, 9]);
    assert.deepEqual([r.groups[0].ordered, r.groups[0].received], [20, 5]);
    assert.deepEqual(buildReview(p, { orders, reads, today: TODAY, names: false }).groups[0].rows[0].people, [], 'names only when the service may send them');
    // Its month closed: past its last day, nothing is received.
    const late = buildReview(p, { orders, reads, today: '2026-12-17' });
    assert.deepEqual(statesOf(late).a, ['blocked', 'rpr.b.month']);
    // The plan's company decides which PO is checked.
    const other = buildReview(plan([item('a', '97001', { company: '999002', quantity: 6, lineReceivedAtPlan: 5 })]), { orders, reads, today: TODAY });
    assert.deepEqual(other.notFound.map((x) => x.ref), ['a']);
  });

  it('lowers a quantity by quarter days or half months, never raises it, never to 0; the arrows step within the plan', () => {
    const row = { unit: 'day', max: 19.5, fixed: false };
    assert.deepEqual(checkQuantity(row, '18'), { value: 18 });
    assert.deepEqual(checkQuantity(row, '18,25', 'fr'), { value: 18.25 });
    assert.deepEqual(checkQuantity(row, '19.75'), { error: 'rpr.q.above', params: { max: 19.5 } });
    assert.deepEqual(checkQuantity(row, '18.1'), { error: 'rpr.q.quarter' });
    assert.deepEqual(checkQuantity(row, '0'), { error: 'rpr.q.zero' });
    assert.deepEqual(checkQuantity(row, 'x'), { error: 'rpr.q.invalid' });
    assert.deepEqual(checkQuantity({ unit: 'day', max: 5.1 }, '5.1'), { value: 5.1 }, 'the plan\'s own quantity, even not in quarter days');
    assert.deepEqual(checkQuantity({ unit: 'month', max: 3 }, '2.5'), { value: 2.5 });
    assert.deepEqual(checkQuantity({ unit: 'month', max: 3 }, '2.25'), { error: 'rpr.q.half' });
    assert.equal(lowered(row, 18), true);
    assert.equal(lowered(row, 19.5), false);
    assert.equal(stepped(row, 19.5, 1), 19.5, 'never above the plan');
    assert.equal(stepped(row, 19.5, -1), 19.25);
    assert.equal(stepped(row, 18.1, -1), 18);
    assert.equal(stepped(row, 0.25, -1), 0.25, 'never below one step');
    assert.equal(stepped({ unit: 'month', max: 3, fixed: false }, 3, -1), 2.5);
    assert.equal(stepped({ unit: 'deliverable', max: 1, fixed: true }, 1, -1), 1);
  });

  it('makes one receipt per PO from the lines ticked, by quantity, as any receipt is checked; totals and summary', () => {
    const o1 = order('97001', { amount: 30000, received: 4000 });
    const o2 = order('97002', { amount: 20000 });
    const reads = new Map([
      ['999001|97001', { lines: [line('97001', { receivedAmount: 4000 }), line('97001', { id: '970012', quantity: 17.5, unitPrice: 800, amount: 14000 })] }],
      ['999001|97002', { lines: [line('97002', { quantity: 25, amount: 20000 })] }],
    ]);
    const p = plan([item('a', '97001', { quantity: 6, lineReceivedAtPlan: 5 }), item('b', '97001', { lineId: '970012', quantity: 4 }), item('c', '97002', { quantity: 3 })]);
    const r = buildReview(p, { orders: [o1, o2], reads, today: TODAY });
    const [a, b] = r.groups[0].rows;
    const c = r.groups[1].rows[0];
    const sel = [{ row: a, value: 6 }, { row: b, value: 3.5, reason: 'partial' }, { row: c, value: 3 }];
    assert.deepEqual(totalsOf(sel), { pos: 2, lines: 3, days: 12.5, months: 0, deliverables: 0 });
    const receipts = receiptsOf(r, sel, reads);
    assert.deepEqual(receipts.map((x) => [x.order.number, [...x.values], x.amount, x.ready]), [['97001', [[0, 6], [1, 3.5]], 7600, true], ['97002', [[0, 3]], 2400, true]]);
    const results = [
      { row: a, outcome: 'received', value: 6 }, { row: b, outcome: 'received', value: 3.5, reason: 'partial' },
      { row: c, outcome: 'skipped', value: null }, { row: { ...c, item: { ...c.item, poNumber: '97003' } }, outcome: 'blocked', value: null, detail: 'Nothing left' },
    ];
    assert.equal(summaryCounts({ received: 2, days: 9.5, skipped: 1, blocked: 1 }), '2 received · 9.5 days · 1 skipped · 1 blocked');
    const text = summaryText(results, { month: '2026-12', date: '2026-12-14', service: 'Example tracker' });
    assert.equal(text.split('\n')[0], 'Receipts from the plan of Example tracker, 2026-12, dated 2026-12-14');
    assert.equal(text.split('\n')[1], '2 received · 9.5 days · 1 skipped · 1 blocked');
    assert.match(text, /PO 97001 \(999001\) · Engineer - days · 6 days · Received/);
    assert.match(text, /PO 97003 \(999001\) · Engineer - days · — · Blocked: Nothing left/);
    // 1.98: its answer lost, it may be booked: never counted as not entered.
    const lost = summaryText([{ row: a, outcome: 'unknown', value: 6 }, { row: c, outcome: 'notEntered', value: 3 }], { month: '2026-12', date: '2026-12-14' });
    assert.equal(lost.split('\n')[1], '0 received · 0 days · 1 not entered · 1 not confirmed');
    assert.match(lost, /6 days · Not confirmed: check in Talentia/);
    assert.equal(/€|\d{2}\/\d{2}\/\d{4}/.test(text), false, 'no amounts, dates as yyyy-MM-dd');
  });

  it('adds up people\'s shares of one Talentia line into one quantity, never more than the line has left; each share still its own result (1.76.1)', () => {
    const o = order('97001');
    const reads = new Map([['999001|97001', { lines: [line('97001', { quantity: 10, amount: 8000 })] }]]);
    const p = plan([item('rp_1/p/0123abcd4567', '97001', { quantity: 4 }), item('rp_1/p/89abcdef0123', '97001', { quantity: 3 }), item('rp_2-overrun', '97001', { quantity: 2 })]);
    const r = buildReview(p, { orders: [o], reads, today: TODAY });
    const [a, b, c] = r.groups[0].rows;
    assert.deepEqual([a.index, b.index, c.index], [0, 0, 0]);
    const sel = [{ row: a, value: 4 }, { row: b, value: 3 }, { row: c, value: 2 }];
    assert.deepEqual(lineOverflows(sel), []);
    const receipts = receiptsOf(r, sel, reads);
    assert.deepEqual(receipts.map((x) => [[...x.values], x.amount, x.ready]), [[[[0, 9]], 7200, true]], 'one line, 9 days');
    assert.equal(totalsOf(sel).lines, 3, 'each share counted, acknowledged as its own item');
    const over = lineOverflows([{ row: a, value: 4 }, { row: b, value: 3 }, { row: c, value: 4 }]);
    assert.deepEqual(over.map((e) => [e.rows.length, e.sum, e.left]), [[3, 11, 10]]);
    assert.deepEqual(lineOverflows([{ row: a, value: 4 }]), [], 'one row of a line: checked as before');
  });
});

describe('whose POs a receipt plan\'s review offers (1.86)', () => {
  const managedMarks = { tags: [], pos: { '999001|97024': { fav: false, tags: [], managed: true, desc: 'x', at: 1 } }, pending: [] };
  const orders = [
    order('97021', { mine: true }), order('97022', { mine: false, requester: 'colleague.a' }), order('97023', { mine: false, requester: 'colleague.b' }),
    order('97024', { mine: false, requester: 'colleague.c' }), order('97025', { mine: false, requester: 'colleague.d', owner: { login: 'colleague.a', name: 'Alex SAMPLE' } }),
  ];
  const reads = new Map(orders.map((o) => [`999001|${o.number}`, { lines: [line(o.number)] }]));
  const items = [item('r1', '97021'), item('r2', '97022'), item('r3', '97023'), item('r4', '97024'), item('r5', '97025'), item('r6', '97023', { status: 'confirmed' }), item('r7', '97099')];
  const opts = { orders, reads, today: TODAY, covering: ['colleague.a'], marks: managedMarks };
  const kinds = (r) => Object.fromEntries(r.groups.map((g) => [g.number, g.whose?.kind]));

  it('under Mine: the user\'s, managed and covered POs; other people\'s left out, counted, waiting items too', () => {
    const r = buildReview(plan(items), { ...opts, scope: 'mine' });
    assert.deepEqual(kinds(r), { 97021: 'own', 97022: 'covering', 97024: 'own', 97025: 'covering' });
    assert.deepEqual(r.others.map((it) => it.ref), ['r3', 'r6'], 'colleague.b\'s, its waiting item too');
    assert.deepEqual([r.counts.others, r.counts.othersPos, r.counts.notMine, r.counts.waiting], [2, 1, 2, 0]);
    assert.deepEqual(r.notFound.map((it) => it.ref), ['r7'], 'not in the lists: still said not found');
    assert.equal(r.groups.find((g) => g.number === '97025').whose.code, 'colleague.a', 'covered by its owner, not its requester');
  });

  it('under Everyone\'s, or asked for someone else: every PO, each said whose', () => {
    for (const r of [buildReview(plan(items), { ...opts, scope: 'all' }), buildReview(plan(items), { ...opts, scope: 'mine', explicit: true })]) {
      assert.deepEqual(kinds(r), { 97021: 'own', 97022: 'covering', 97023: 'other', 97024: 'own', 97025: 'covering' });
      assert.deepEqual([r.others.length, r.counts.notMine, r.counts.waiting], [0, 3, 1]);
      assert.deepEqual(r.groups.find((g) => g.number === '97023').whose, { kind: 'other', login: 'colleague.b', name: '' });
    }
  });

  it('a PO whose owner is not known counts as the user\'s (as before)', () => {
    const r = buildReview(plan([item('r1', '97031')]), { orders: [order('97031')], reads: new Map([['999001|97031', { lines: [line('97031')] }]]), today: TODAY, scope: 'mine' });
    assert.deepEqual([kinds(r), r.others.length], [{ 97031: 'own' }, 0]);
  });
});
