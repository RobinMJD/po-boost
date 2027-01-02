import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { checkJournalStatus, reviewRequester } from '../../../extension/views/review.js';
import * as store from '../../../extension/lib/store.js';
import { ErrorKind } from '../../../extension/lib/talentia/http.js';

describe('review: Check status (1.93.1)', () => {
  const draft = { id: 'd_1', company: '999001' };
  const approved = { number: '95501', company: '999001', status: '2', statusLabel: 'Validé', amount: 1000, mine: true, raw: {} };
  const setUp = async (journal, { fresh = {}, all = { orders: [], ok: true, complete: true } } = {}) => {
    const el = () => ({ children: [], dataset: {}, style: {}, classList: { add() {}, toggle() {} }, append() {}, appendChild() {}, setAttribute() {}, addEventListener() {}, remove() {} });
    globalThis.Node ||= class {};
    globalThis.document ||= { documentElement: {}, body: el(), createElement: el, createElementNS: el, createTextNode: el };
    await store.useDemoArea();
    await store.journalFor(draft.id).update({ company: '999001', expectedCents: 100000, ...journal });
    const linked = [];
    const service = { state: { status: 'connected' }, freshOrders: async () => ({ orders: [], complete: true, receptionOk: true, ...fresh }), readModeList: async () => all };
    return { ctx: { service, links: { link: async (from, to) => { linked.push([from, to]); } } }, linked };
  };

  it('a confirmed send stays confirmed, whether the lists were read or not', async () => {
    for (const fresh of [{ complete: false }, { receptionOk: false }, {}]) {
      const { ctx } = await setUp({ phase: 'done', poNumber: '95501' }, { fresh });
      assert.equal((await checkJournalStatus(ctx, draft)).phase, 'done');
    }
    const { ctx } = await setUp({ phase: 'done', poNumber: '95501' }, { all: { orders: [{ ...approved, status: '3' }], ok: true, complete: true } });
    const updated = await checkJournalStatus(ctx, draft);
    assert.deepEqual([updated.phase, updated.status], ['done', '3']);
  });

  it('not found only when every list was read, "Tous" included; the link chosen at the send is made once the PO is found', async () => {
    const attention = { phase: 'needs_attention', reason: 'after_header', poNumber: '95501', link: { company: '999001', number: '95400' } };
    const unread = await setUp(attention, { all: { orders: [], ok: false, complete: false, error: { kind: ErrorKind.TIMEOUT } } });
    assert.equal((await checkJournalStatus(unread.ctx, draft)).reason, 'after_header');
    const gone = await setUp({ ...attention, reason: null });
    assert.equal((await checkJournalStatus(gone.ctx, draft)).reason, 'not_found');
    assert.deepEqual(gone.linked, []);
    const found = await setUp(attention, { fresh: { orders: [approved] } });
    assert.equal((await checkJournalStatus(found.ctx, draft)).phase, 'done');
    assert.deepEqual(found.linked, [[attention.link, { company: '999001', number: '95501' }]]);
    // Handed over once: a link the user removed since does not come back with another check.
    assert.equal((await checkJournalStatus(found.ctx, draft)).phase, 'done');
    assert.equal(found.linked.length, 1);
  });

  it('without "Tous", the two lists read instead are confirmed together (1.101.1)', async () => {
    const { ctx } = await setUp({ phase: 'needs_attention', reason: 'after_header', poNumber: '95501' });
    const [together, read] = [{}, []];
    ctx.service.readModeList = async (mode, companies, session, held) => {
      read.push([mode, held === together]);
      if (mode === 'all') return { orders: [], ok: false, complete: false, error: { kind: ErrorKind.PROTOCOL } };
      return { orders: mode === 'closed' ? [approved] : [], ok: true, complete: true };
    };
    ctx.service.readTogether = (fn) => fn(together);
    assert.equal((await checkJournalStatus(ctx, draft)).phase, 'done');
    assert.deepEqual(read, [['all', false], ['received', true], ['closed', true]]);
  });
});

describe('review: the requester it showed (1.64.4)', () => {
  const serviceAs = (state) => ({ state: { status: 'connected', ...state } });

  it('a sign-in as someone else while the review is open is a change; the same account again is not', () => {
    const service = serviceAs({ requester: 'jdoe', requesterLabel: 'Jane Doe' });
    const seen = reviewRequester(service);
    assert.deepEqual(seen.shown, { requester: 'jdoe', label: 'Jane Doe' });
    service.state = { ...service.state, status: 'expired' };
    assert.equal(seen.changed(), false, 'signed out: nothing to compare yet');
    service.state = { ...service.state, status: 'connected', requester: 'JDOE ' };
    assert.equal(seen.changed(), false, 'signed in again as the same account: the acknowledgments stay');
    service.state = { ...service.state, status: 'connecting', requester: 'asmith', requesterLabel: 'Alex Smith' };
    assert.equal(seen.changed(), false, 'not connected yet');
    service.state = { ...service.state, status: 'connected' };
    assert.equal(seen.changed(), true);
    assert.deepEqual(seen.take(), { before: { requester: 'jdoe', label: 'Jane Doe' }, now: { requester: 'asmith', label: 'Alex Smith' } });
    assert.equal(seen.shown.requester, 'asmith', 'what the review shows, and the send carries, from now on');
    assert.equal(seen.changed(), false);
  });

  it('a review opened before any sign-in takes the first requester known; Talentia giving none is no change', () => {
    const service = serviceAs({ status: 'signed_out' });
    const seen = reviewRequester(service);
    service.state = { status: 'connected', requester: '' };
    assert.equal(seen.changed(), false);
    service.state = { status: 'connected', requester: 'jdoe', requesterLabel: 'Jane Doe' };
    assert.equal(seen.changed(), true);
    assert.equal(seen.take().before.requester, '', 'none was shown before');
  });
});
