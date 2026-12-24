// What PO Boost keeps for connected services (1.75, lib/service-state.js): the page script's registration for one origin,
// the requests handed to PO Boost's page, the outbox of results (days only, 500 entries, 90 days) and the acknowledgments
// a review's results make (one per receipt Talentia confirmed, its number read back, never guessed). Made-up data.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  pageScriptOf, requestOf, outboxOf, withEntries, waitingOf, acksOf, outboxCounts, OUTBOX_LIMITS, wantsPage, offOf,
  offerLive, offerBeat,
} from '../../../extension/lib/service-state.js';
import { receiptKey, ackForSend, takesAutoReceipt } from '../../../extension/lib/service-protocol.js';

const SERVICE = { id: 'example-tracker', origin: 'https://tracker.example.com', features: { receivePlan: 'allow', pageHandoff: 'allow' } };
const now = Date.parse('2026-12-14T10:00:00Z');

describe('the page script and requests', () => {
  it('registers the page script for the service\'s origin only, top frame, isolated', () => {
    assert.deepEqual(pageScriptOf(SERVICE), {
      id: 'svc-example-tracker', matches: ['https://tracker.example.com/*'], js: ['service/page.js'], runAt: 'document_start', allFrames: false, world: 'ISOLATED', persistAcrossSessions: true,
    });
    assert.equal(wantsPage(SERVICE), true);
    assert.equal(wantsPage({ ...SERVICE, features: { peopleNames: 'allow' } }), false);
    assert.equal(wantsPage({ ...SERVICE, features: { hierarchy: 'allow' } }), true, 'the budget lines\' tree is read through its tab (1.93.1)');
  });
  it('takes requests for PO Boost\'s page as checked', () => {
    assert.deepEqual(requestOf({ id: 'rq_0123456789', action: 'reviewPlan', service: 'example-tracker', month: '2026-12', tabId: 7, appTabId: 3, offer: true, at: now }),
      { id: 'rq_0123456789', action: 'reviewPlan', service: 'example-tracker', month: '2026-12', scope: {}, label: '', tabId: 7, appTabId: 3, offer: true, at: now });
    // A scope (1.76): checked; the person's name plain text.
    const scoped = requestOf({ id: 'rq_0123456789', action: 'reviewPlan', service: 'example-tracker', scope: { personId: 'a1b2-c3' }, label: 'Alex\u202e DURAND' });
    assert.deepEqual([scoped.scope, scoped.label], [{ personId: 'a1b2-c3' }, 'Alex DURAND']);
    // A person's POs (1.82, a scoped snapshot): as that tab's hello gave them, checked, 10 at most.
    const pos = [{ po: '97001', company: '999001' }, { po: 97002 }, { po: '../x' }, { po: '97003', company: 'a b' }, ...Array.from({ length: 12 }, (_, i) => ({ po: String(98000 + i) }))];
    const withPos = requestOf({ id: 'rq_0123456789', action: 'sendSnapshot', service: 'example-tracker', scope: { personId: 'a1b2-c3' }, pos });
    assert.deepEqual(withPos.pos.slice(0, 3), [{ po: '97001', company: '999001' }, { po: '97002' }, { po: '98000' }]);
    assert.equal(withPos.pos.length, 10);
    assert.equal(requestOf({ id: 'rq_0123456789', action: 'reviewPlan', service: 'example-tracker', scope: { personId: '../x' } }), null);
    assert.equal(requestOf({ id: 'rq_0123456789', action: 'deleteAll', service: 'example-tracker' }), null);
    assert.equal(requestOf({ id: 'rq_0123456789', action: 'reviewPlan', service: 'Example Tracker' }), null);
    assert.equal(requestOf({ id: 'rq_0123456789', action: 'reviewPlan', service: 'example-tracker', month: '12/2026' }).month, null);
    assert.deepEqual(offOf(['example-tracker', 'X', 3]), ['example-tracker']);
  });
});

describe('the outbox', () => {
  const entry = (key, fields = {}) => ({ key, service: 'example-tracker', kind: 'receipt', body: { lines: [{ unit: 'day', quantity: 2 }] }, status: 'waiting', at: now, ...fields });
  it('keeps 500 entries for 90 days, an entry of the same key replacing the one kept, 1.74\'s lines dropped', () => {
    const many = Array.from({ length: OUTBOX_LIMITS.entries + 5 }, (_, i) => entry(`k${i}`));
    assert.equal(outboxOf(many, now).length, OUTBOX_LIMITS.entries);
    assert.equal(outboxOf([entry('old', { at: now - (OUTBOX_LIMITS.days + 1) * 864e5 })], now).length, 0);
    assert.equal(outboxOf([{ ref: 'rp_a', planned: 6, received: 5, at: now }], now).length, 0);
    // waitingOf keeps 90 days from the real clock: these entries are made now, so the test holds on any date.
    const live = Date.now();
    const out = withEntries([entry('a', { at: live }), entry('b', { at: live })], [entry('a', { status: 'sent', at: live })], live);
    assert.deepEqual(out.map((e) => [e.key, e.status]), [['b', 'waiting'], ['a', 'sent']]);
    assert.deepEqual(waitingOf(out, 'example-tracker').map((e) => e.key), ['b']);
    assert.deepEqual(waitingOf(out, 'other').map((e) => e.key), []);
  });
});

describe('acknowledgments of a review\'s results', () => {
  const row = (ref, po, lineId, fields = {}) => ({ unit: 'day', byAmount: false, reasons: [], item: { ref, revision: 1, company: '999001', poNumber: po, lineId, unit: 'day' }, ...fields });
  const results = [
    { row: row('rp_a', '97601', '9760101'), outcome: 'received', value: 6 },
    { row: row('rp_b', '97601', '9760102'), outcome: 'received', value: 3.5, reason: 'partial' },
    { row: row('rp_c', '97610', '9761001'), outcome: 'received', value: 3 },
    { row: row('rp_d', '97620', '9762001'), outcome: 'skipped', value: null },
    { row: row('rp_e', '97630', '9763001', { reasons: [{ key: 'rpr.b.lineNotFound' }] }), outcome: 'blocked', value: null },
    { row: row('rp_f', '97640', '9764001', { reasons: [{ key: 'rpr.b.closed' }] }), outcome: 'blocked', value: null },
    { row: row('rp_g', '97650', '9765001'), outcome: 'notEntered', value: 2 },
  ];
  it('one per receipt Talentia confirmed, with its number; none whose number is unknown', async () => {
    const receiptNos = new Map([['999001|97601', 3]]);
    const acks = await acksOf({ results, service: 'example-tracker', date: '2026-12-14', receiptNos, talentiaUser: 'jdoe', now });
    assert.equal(acks.length, 1, 'PO 97610\'s receipt number was not read: left out');
    const [a] = acks;
    assert.equal(a.key, await receiptKey({ company: '999001', poNumber: '97601', receiptNo: 3, date: '2026-12-14', lines: [{ lineId: '9760101', unit: 'day', quantity: 6 }, { lineId: '9760102', unit: 'day', quantity: 3.5 }] }));
    assert.deepEqual([a.kind, a.status, a.service, a.body.talentiaReceiptNo, a.body.reason, a.body.talentiaUser], ['receipt', 'waiting', 'example-tracker', '3', 'partial', 'jdoe']);
    assert.deepEqual(a.body.lines.map((l) => [l.lineId, l.quantity, l.planRef]), [['9760101', 6, 'rp_a'], ['9760102', 3.5, 'rp_b']]);
    assert.deepEqual(outboxCounts(acks), { receipts: 1, lines: 2, days: 9.5, feedback: 0 });
  });
  it('the blocked lines reported only when asked: not found, or a check failed', async () => {
    const acks = await acksOf({ results, service: 'example-tracker', date: '2026-12-14', receiptNos: new Map(), blocked: true, now });
    assert.deepEqual(acks.map((a) => [a.kind, a.key, a.body.outcome, a.body.lines.length, a.body.talentiaReceiptNo ?? null]),
      [['feedback', 'rp_e:1:not_found', 'not_found', 1, null], ['feedback', 'rp_f:1:check_failed', 'check_failed', 1, null]]);
    assert.equal(/amount|name/i.test(JSON.stringify(acks)), false);
  });
  // 1.79 (tracker 0.34.0): a plan item on a PO Talentia receives by itself when invoiced.
  const auto = { row: row('rp_h', '97660', '9766001', { reasons: [{ key: 'rpr.b.auto' }] }), outcome: 'blocked', value: null };
  it('a PO received automatically: auto_receipt, without Report blocked lines, only to a service that takes it', async () => {
    const all = [...results, auto];
    const shape = (a) => [a.kind, a.key, a.body.outcome];
    // The feature: auto_receipt for it, whatever Report blocked lines says; the other blocked lines only when asked.
    let acks = await acksOf({ results: all, service: 'example-tracker', date: '2026-12-14', receiptNos: new Map(), talentiaUser: 'jdoe', autoReceipt: true, now });
    assert.deepEqual(acks.map(shape), [['feedback', 'rp_h:1:auto_receipt', 'auto_receipt']]);
    const [a] = acks;
    assert.deepEqual(a.body, {
      schema: 'companion.receipt', version: 1, company: '999001', poNumber: '97660',
      lines: [{ lineId: '9766001', unit: 'day', quantity: null, planRef: 'rp_h', planRevision: 1 }], outcome: 'auto_receipt', talentiaUser: 'jdoe', verified: false,
    }, 'quantity null, not verified; no receipt number, no reason, no final');
    assert.deepEqual(ackForSend({ ...a, final: true }, { features: ['finalReceipt', 'autoReceipt'] }), a.body, 'never final');
    acks = await acksOf({ results: all, service: 'example-tracker', date: '2026-12-14', receiptNos: new Map(), blocked: true, autoReceipt: true, now });
    assert.deepEqual(acks.map(shape), [['feedback', 'rp_h:1:auto_receipt', 'auto_receipt'], ['feedback', 'rp_e:1:not_found', 'not_found'], ['feedback', 'rp_f:1:check_failed', 'check_failed']],
      'once: never also check_failed');
    // Without the feature: as before (1.78), a blocked line reported as check_failed only when asked.
    acks = await acksOf({ results: all, service: 'example-tracker', date: '2026-12-14', receiptNos: new Map(), now });
    assert.deepEqual(acks, []);
    acks = await acksOf({ results: all, service: 'example-tracker', date: '2026-12-14', receiptNos: new Map(), blocked: true, now });
    assert.deepEqual(acks.map(shape).at(-1), ['feedback', 'rp_h:1:check_failed', 'check_failed']);
    assert.ok(!acks.some((x) => x.body.outcome === 'auto_receipt'));
    // The gate: the manifest's features.
    assert.deepEqual([takesAutoReceipt({ features: ['finalReceipt', 'autoReceipt'] }), takesAutoReceipt({ features: ['finalReceipt'] }), takesAutoReceipt({}), takesAutoReceipt(null)],
      [true, false, false, false]);
  });
  it('an auto_receipt refused: said plainly and kept (a different result there: 409; its details: any 400); others as before', async () => {
    const { autoProblemOf } = await import('../../../extension/ui/service-actions.js');
    const { answerProblem } = await import('../../../extension/lib/service-protocol.js');
    const autoEntry = { body: { outcome: 'auto_receipt' } };
    const of = (entry, status, json) => {
      const answer = { status, json };
      return autoProblemOf(entry, { ...answer, problem: answerProblem(answer) })?.key;
    };
    assert.equal(of(autoEntry, 409, { code: 'poboost.idempotency-conflict' }), 'svc.err.autoConflict');
    assert.equal(of(autoEntry, 400, { code: 'poboost.final-invalid', args: { field: 'final' } }), 'svc.err.autoInvalid');
    assert.equal(of(autoEntry, 400, { code: 'poboost.schema-invalid', args: { field: 'verified' } }), 'svc.err.autoInvalid');
    assert.equal(of(autoEntry, 401, null), 'svc.err.signIn', 'sign in: a stop, as for any result');
    // Tracker 0.35.1: the PO known there as received automatically: said, kept, never sent again.
    assert.equal(of(autoEntry, 409, { code: 'po.auto-receipt' }), 'svc.err.autoKnown');
    assert.equal(of({ body: { outcome: 'received' } }, 409, { code: 'po.auto-receipt' }), 'svc.err.autoKnown');
    const { KEPT_PROBLEMS } = await import('../../../extension/ui/service-actions.js');
    assert.ok(KEPT_PROBLEMS.includes('svc.err.autoKnown'), 'never retried');
    assert.equal(of({ body: { outcome: 'received' } }, 409, { code: 'poboost.idempotency-conflict' }), 'svc.err.conflict', 'a receipt: as before');
    assert.equal(autoProblemOf(autoEntry, { status: 201, problem: null }), null);
  });
});

describe('an offer under way: kept by its beats, 2 h at most; its page told every 30 s at most', () => {
  const T = 1_000_000_000;
  const busy = { id: 'r1', action: 'sendSnapshot', nonce: 'n-test', at: T };
  it('is forgotten 2 min after its last beat, and 2 h after the offer even when still beating', () => {
    assert.equal(offerLive(busy, T + 119e3), true);
    assert.equal(offerLive(busy, T + 121e3), false);
    assert.equal(offerLive({ ...busy, alive: T + 100 * 60e3 }, T + 101 * 60e3), true);
    assert.equal(offerLive({ ...busy, alive: T + 120 * 60e3 - 1e3 }, T + 120 * 60e3 + 1), false);
    assert.equal(offerLive(null, T), false);
  });
  it('a beat for another offer, or once it is over: nothing kept', () => {
    assert.equal(offerBeat(busy, { requestId: 'r2', step: 'reading' }, T + 1e3), null);
    assert.equal(offerBeat(busy, { requestId: 'r1', step: 'reading' }, T + 3 * 60e3), null);
  });
  it('tells the page 30 s after the offer, then 30 s after the last told; counts only when they make sense', () => {
    const early = offerBeat(busy, { requestId: 'r1', step: 'reading', done: 1, total: 4 }, T + 10e3);
    assert.equal(early.progress, null);
    assert.equal(early.busy.alive, T + 10e3);
    const first = offerBeat(early.busy, { requestId: 'r1', step: 'reading', done: 2, total: 4 }, T + 30e3);
    assert.deepEqual(first.progress, { action: 'sendSnapshot', step: 'reading', done: 2, total: 4 });
    assert.equal(first.busy.toldAt, T + 30e3);
    assert.equal(offerBeat(first.busy, { requestId: 'r1', step: 'review' }, T + 50e3).progress, null);
    assert.deepEqual(offerBeat(first.busy, { requestId: 'r1', step: 'review', done: 5, total: 4 }, T + 60e3).progress, { action: 'sendSnapshot', step: 'review' });
    assert.deepEqual(offerBeat(first.busy, { requestId: 'r1', step: 'sending', done: -1, total: 2.5 }, T + 60e3).progress, { action: 'sendSnapshot', step: 'sending' });
  });
  it('an offer whose page has no step to be told (or an unknown step): kept, the page not told', () => {
    const r = offerBeat({ ...busy, action: 'sendReceipts' }, { requestId: 'r1', step: 'reading' }, T + 60e3);
    assert.equal(r.progress, null);
    assert.equal(r.busy.alive, T + 60e3);
    assert.equal(offerBeat(busy, { requestId: 'r1', step: 'thinking' }, T + 60e3).progress, null);
  });
});
