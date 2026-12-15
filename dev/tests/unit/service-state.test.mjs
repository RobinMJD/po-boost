// What PO Boost keeps for connected services (1.75, lib/service-state.js): the page script's registration for one origin,
// the requests handed to PO Boost's page, the outbox of results (days only, 500 entries, 90 days) and the acknowledgments
// a review's results make (one per receipt Talentia confirmed, its number read back, never guessed). Made-up data.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  pageScriptOf, requestOf, outboxOf, withEntries, waitingOf, acksOf, outboxCounts, OUTBOX_LIMITS, wantsPage, offOf,
} from '../../../extension/lib/service-state.js';
import { receiptKey } from '../../../extension/lib/service-protocol.js';

const SERVICE = { id: 'example-tracker', origin: 'https://tracker.example.com', features: { receivePlan: 'allow', pageHandoff: 'allow' } };
const now = Date.parse('2026-12-14T10:00:00Z');

describe('the page script and requests', () => {
  it('registers the page script for the service\'s origin only, top frame, isolated', () => {
    assert.deepEqual(pageScriptOf(SERVICE), {
      id: 'svc-example-tracker', matches: ['https://tracker.example.com/*'], js: ['service/page.js'], runAt: 'document_start', allFrames: false, world: 'ISOLATED', persistAcrossSessions: true,
    });
    assert.equal(wantsPage(SERVICE), true);
    assert.equal(wantsPage({ ...SERVICE, features: { peopleNames: 'allow' } }), false);
  });
  it('takes requests for PO Boost\'s page as checked', () => {
    assert.deepEqual(requestOf({ id: 'rq_0123456789', action: 'reviewPlan', service: 'example-tracker', month: '2026-12', tabId: 7, appTabId: 3, offer: true, at: now }),
      { id: 'rq_0123456789', action: 'reviewPlan', service: 'example-tracker', month: '2026-12', scope: {}, label: '', tabId: 7, appTabId: 3, offer: true, at: now });
    // A scope (1.76): checked; the person's name plain text.
    const scoped = requestOf({ id: 'rq_0123456789', action: 'reviewPlan', service: 'example-tracker', scope: { personId: 'a1b2-c3' }, label: 'Alex\u202e DURAND' });
    assert.deepEqual([scoped.scope, scoped.label], [{ personId: 'a1b2-c3' }, 'Alex DURAND']);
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
    const out = withEntries([entry('a'), entry('b')], [entry('a', { status: 'sent' })], now);
    assert.deepEqual(out.map((e) => [e.key, e.status]), [['b', 'waiting'], ['a', 'sent']]);
    assert.deepEqual(waitingOf(out, 'example-tracker').map((e) => e.key), ['b']);
    assert.deepEqual(waitingOf(out, 'other').map((e) => e.key), []);
  });
});

describe('acknowledgments of a review\'s results', () => {
  const row = (ref, po, lineId, fields = {}) => ({ unit: 'day', byAmount: false, reasons: [], item: { ref, revision: 1, company: '100001', poNumber: po, lineId, unit: 'day' }, ...fields });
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
    const receiptNos = new Map([['100001|97601', 3]]);
    const acks = await acksOf({ results, service: 'example-tracker', date: '2026-12-14', receiptNos, talentiaUser: 'jdoe', now });
    assert.equal(acks.length, 1, 'PO 97610\'s receipt number was not read: left out');
    const [a] = acks;
    assert.equal(a.key, await receiptKey({ company: '100001', poNumber: '97601', receiptNo: 3, date: '2026-12-14', lines: [{ lineId: '9760101', unit: 'day', quantity: 6 }, { lineId: '9760102', unit: 'day', quantity: 3.5 }] }));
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
});
