// Receiving everything left on a PO ("Réception totale") and a final receipt ("Réception avec blocage"), 1.77, without UI:
// when a PO's page offers them, the figures and the receipt date's limits, the amount Talentia's form says is left
// against the one shown, the form posted in Talentia's order, and a receipt of either never offered for cancelling.
// Made-up values.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  leftToReceive, totalOffered, totalFacts, totalDateProblem, sameLeft, noteOf, totalReceiptBody, totalFormProblem, neverReceived, TOTAL_FIELDS, TOTAL_FORM,
} from '../../../extension/lib/total-receipt.js';
import { receiptPlan, checkReceipt, unitsOfLines } from '../../../extension/lib/receipt-plan.js';
import { enterReceipts } from '../../../extension/lib/receipt-review.js';
import { featuresOf, takesFinal, ackForSend, manifestOf, answerProblem } from '../../../extension/lib/service-protocol.js';
import { acksOf } from '../../../extension/lib/service-state.js';
import { totalReceiptFormOf } from '../../../extension/lib/talentia/parse.js';
import { totalReceiptActionPath, totalReceiptPath, finalReceiptActionPath, finalReceiptPath, receiptActionPath } from '../../../extension/lib/talentia/engde.js';
import { cancellableOf } from '../../../extension/lib/receipt-history.js';

const row = (fields = {}) => ({
  id: '90000100', number: '97801', company: '100001', source: 'reception', status: '2', amount: 71340, received: 53505, invoiced: 53505, date: '2026-03-02',
  raw: { dateReception: '2026-11-30', receptionBy: 'jdoe', dateEngagement: '2026-03-02' }, ...fields,
});
const form = (fields = {}) => ({
  name: TOTAL_FORM, csrf: 'tok', number: '97801', poDate: '02/03/2026', left: '17\u00a0835,00', date: '15/12/2026', note: '', blocking: '', blockingInput: '', ...fields,
});

describe('receiving everything left on a PO (Talentia\'s "Réception totale")', () => {
  it('is offered only for a PO to receive with something left, when Talentia\'s own menu offers it', () => {
    assert.equal(leftToReceive(row()), 17835);
    assert.equal(totalOffered(row(), true), true);
    for (const [r, offered] of [[row(), false], [row({ source: 'received', status: '3' }), true], [row({ received: 71340 }), true], [row({ id: '' }), true], [row({ status: '8' }), true]]) {
      assert.equal(totalOffered(r, offered), false, JSON.stringify([r.source, r.status, r.received, offered]));
    }
  });

  it('shows the figures: what is left, its share of the order, the latest receipt', () => {
    assert.deepEqual(totalFacts(row()), {
      ordered: 71340, received: 53505, invoiced: 53505, left: 17835, pct: 25, lastReceipt: '2026-11-30', lastBy: 'jdoe', poDate: '2026-03-02',
    });
    assert.deepEqual([totalFacts(row({ amount: 0, received: 0 })).pct, totalFacts(row({ raw: {} })).lastReceipt], [0, null]);
  });

  it('takes a receipt date from the PO\'s date to today only', () => {
    const at = (iso) => totalDateProblem(iso, { today: '2026-12-15', poDate: '2026-03-02' });
    assert.deepEqual(['2026-12-15', '2026-03-02', '2026-11-30'].map(at), [null, null, null]);
    assert.deepEqual(['2026-12-16', '2026-03-01', '2026-02-31', '15/12/2026', ''].map(at), ['future', 'beforePo', 'invalid', 'invalid', 'invalid']);
    assert.equal(totalDateProblem('2001-01-01', { today: '2026-12-15' }), null, 'no PO date known: today at most');
  });

  it('compares the amount Talentia\'s form says is left with the one shown, to the cent (French numbers)', () => {
    for (const text of ['17\u00a0835,00', '17 835,00', '17\u202f835,00', '17835,00', '17835,004']) assert.equal(sameLeft(text, 17835), true, text);
    for (const text of ['17\u00a0835,01', '17\u00a0935,00', '', 'abc', '17.835,00']) assert.equal(sameLeft(text, 17835), false, text);
    assert.equal(sameLeft('17\u00a0835,00', null), false);
  });

  it('posts the form in Talentia\'s order, every field as Talentia filled it but the date and the delivery note; no blocking code', () => {
    const body = totalReceiptBody(form(), { sid: '12.1', date: '2026-12-14', note: '  BL\n 42 / week 50 and more text' });
    assert.deepEqual(body.map(([k]) => k), TOTAL_FIELDS);
    assert.deepEqual(Object.fromEntries(body), {
      validate: 'Valider', sessionId: '12.1', CSRFTOKEN: 'tok', __formJveName: 'engCriteresReceptionTotaleForm', numeroEngagement: '97801', dateEngagement: '02/03/2026',
      montantReceptionne: '17\u00a0835,00', dateReception: '14/12/2026', bonLivraison: 'BL 42 / week 50', fkCodeBlocage_input: '', fkCodeBlocage: '',
    });
    assert.equal(noteOf('a\u0000b'), 'a b');
  });

  it('never posts a form that is not the one confirmed: another PO, another amount left, a blocking code, another form', () => {
    assert.equal(totalFormProblem(form(), { po: '97801', left: 17835 }), null);
    assert.equal(totalFormProblem(form({ number: '97802' }), { po: '97801', left: 17835 }), 'number');
    assert.equal(totalFormProblem(form({ left: '17\u00a0935,00' }), { po: '97801', left: 17835 }), 'amount');
    assert.equal(totalFormProblem(form({ blocking: 'BL' }), { po: '97801', left: 17835 }), 'blocking');
    assert.equal(totalFormProblem(form({ name: 'engEngagementLigneTravailForm' }), { po: '97801', left: 17835 }), 'form');
    assert.equal(totalFormProblem(form({ csrf: '' }), { po: '97801', left: 17835 }), 'form');
    assert.equal(totalFormProblem(null, { po: '97801', left: 17835 }), 'form');
  });


  it('reads Talentia\'s form only when it posts where expected, in this window', () => {
    const action = '/talentiafinance/engagement/enggestion/engagement/enggestion/enrdeReceptionTotale/create.action?sessionId=12.1';
    const page = '/talentiafinance/engagement/enggestion/engagement/enggestion/engEngagementLigne/initSaisie.action?FROM_MENU_RECEPTION_TOTALE=true&id=1&sessionId=12.1&operation=create&push=true';
    const html = (act, name = TOTAL_FORM) => `<form name="${name}" method="POST" action="${act}"><input type="hidden" name="CSRFTOKEN" value="tok"/>
<input type="hidden" name="__formJveName" value="${name}"/><input id="numeroEngagement" name="numeroEngagement" value="97801" readonly="true"/>
<input id="dateEngagement" name="dateEngagement" value="02/03/2026"/><input id="montantReceptionne" name="montantReceptionne" value="17&nbsp;835,00"/>
<input id="dateReception" name="dateReception" value="15/12/2026"/><input id="bonLivraison" name="bonLivraison" value=""/><input id="fkCodeBlocage" name="fkCodeBlocage" value=""/></form>`;
    assert.deepEqual(totalReceiptFormOf(html(action), { action, page }), form({ left: '17\u00a0835,00' }));
    assert.deepEqual(totalReceiptFormOf(html('../enrdeReceptionTotale/create.action?sessionId=12.1'), { action, page })?.number, '97801', 'written relative to the page');
    for (const other of [html(action.replace('12.1', '12.2'), TOTAL_FORM), html(action, 'engEngagementLigneTravailForm'), html(`https://elsewhere.example${action}`), html(`${action}&x=1`), '<p>list</p>']) {
      assert.equal(totalReceiptFormOf(other, { action, page }), null, other.slice(0, 80));
    }
  });

  it('follows only the exact menu entries of "Réception totale" and "Réception avec blocage"', () => {
    const base = '/engagement/enggestion/engagement/enggestion/engEngagementLigne/initSaisie.action';
    const total = `${base}?FROM_MENU_RECEPTION_TOTALE=true&id=90000100&sessionId=0.1&operation=create&push=true`;
    const final = `${base}?FROM_MENU_RECEPTION_BLOCAGE=true&id=90000100&sessionId=0.1`;
    const partial = `${base}?id=90000100&sessionId=0.1&FROM_MENU_RECEPTION_PARTIELLE=true`;
    const at = (fn, url) => fn({ url }, { id: '90000100', sid: '0.1' });
    assert.deepEqual([at(totalReceiptActionPath, total), at(finalReceiptActionPath, final)], [totalReceiptPath('90000100', '0.1'), finalReceiptPath('90000100', '0.1')]);
    for (const url of [final, partial, total.replace('&push=true', ''), total.replace('id=90000100', 'id=1'), total.replace('0.1', '0.2'), `${total}&x=1`, `https://elsewhere.example${total}`]) {
      assert.equal(at(totalReceiptActionPath, url), null, url);
    }
    for (const url of [total, partial, `${final}&push=true`, final.replace('id=90000100', 'id=1'), `https://elsewhere.example${final}`]) assert.equal(at(finalReceiptActionPath, url), null, url);
    assert.equal(at(receiptActionPath, final), null, 'the partial receipt never takes the final one\'s entry');
  });

  it('offers to cancel a receipt of everything left as any latest receipt; never a final receipt, nor what Talentia\'s menu does not offer (1.77.1)', () => {
    const order = { source: 'received', status: '3', received: 1000, invoiced: 0, raw: { isBloque: 'false' } };
    const base = { state: 'booked', latest: true, validated: false, amount: 1000, invoices: [] };
    assert.equal(cancellableOf({ ...base, entry: { kind: undefined } }, { order }).ok, true);
    assert.equal(cancellableOf({ ...base, entry: { kind: 'total' } }, { order }).ok, true, 'Réception totale: cancelled as any receipt (observed 2026-12-15)');
    assert.deepEqual(cancellableOf({ ...base, entry: { kind: 'final' } }, { order }), { ok: false, reason: 'final' });
    // Receiving closed in Talentia (isBloque), whoever received it: no cancellation offered (observed 2026-12-15).
    assert.deepEqual(cancellableOf(base, { order: { ...order, raw: { isBloque: 'true' } } }), { ok: false, reason: 'final' });
    assert.deepEqual(cancellableOf(base, { order: { ...order, raw: { isBloque: true } } }), { ok: false, reason: 'final' });
    // Its menu, as read last, offers no Réception Annulation: not offered; not known: as before.
    assert.deepEqual(cancellableOf(base, { order, offered: false }), { ok: false, reason: 'notOffered' });
    assert.equal(cancellableOf(base, { order, offered: true }).ok, true);
    assert.equal(cancellableOf(base, { order, offered: null }).ok, true);
  });

  it('counts what a final receipt never receives over every line of the PO, ticked or not, in a plan or not', () => {
    const order = { amount: 34000, received: 4000 };
    const lines = [
      { id: '1', quantity: 20, unitPrice: 800, amount: 16000, unit: 'J', receivedAmount: 4000, receivedQuantity: 5, description: 'Engineer' },
      { id: '2', quantity: 18, unitPrice: 1000, amount: 18000, unit: 'J', receivedAmount: 0, receivedQuantity: 0, description: 'Architect' },
    ];
    const plan = receiptPlan(order, lines);
    const taken = checkReceipt(plan, new Map([[0, '6']]), 'en').lines;
    const never = neverReceived({ order, plan, taken, units: unitsOfLines(lines) });
    assert.deepEqual([never.amount, never.pct, never.qty, never.unit], [25200, 74, null, null], 'two prices: no unit');
    assert.deepEqual(never.lines.map((l) => [l.index, l.left, l.now, l.never]), [[0, 12000, 4800, 7200], [1, 18000, 0, 18000]]);
    const one = [{ ...lines[0] }];
    const onePlan = receiptPlan({ amount: 16000, received: 4000 }, one);
    const days = neverReceived({ order: { amount: 16000 }, plan: onePlan, taken: checkReceipt(onePlan, new Map([[0, '6']]), 'en').lines, units: unitsOfLines(one) });
    assert.deepEqual([days.amount, days.qty, days.unit, days.pct], [7200, 9, 'J', 45]);
    assert.equal(neverReceived({ order, plan, taken: checkReceipt(plan, new Map([[0, '15'], [1, '18']]), 'en').lines }).amount, 0, 'everything left: nothing never received');
  });

  it('enters a final receipt through Talentia\'s final receipt only, never the partial one in its place', async () => {
    const calls = [];
    const service = {
      company: '100001',
      receive: async (order) => { calls.push(['receive', order.number]); return { outcome: 'booked' }; },
      receiveFinal: async (order) => { calls.push(['final', order.number]); return order.number === '97803' ? Promise.reject(new Error('not offered')) : { outcome: 'booked', listed: false }; },
    };
    const rec = (n, final) => ({ order: { id: n, number: n }, plan: {}, values: new Map(), amount: 1, final });
    const steps = await enterReceipts(service, [rec('97801', false), rec('97802', true), rec('97803', true), rec('97804', false)], { date: '2026-12-15', locks: null });
    assert.deepEqual(calls, [['receive', '97801'], ['final', '97802'], ['final', '97803']]);
    assert.deepEqual(steps.map((x) => x.state), ['booked', 'booked', 'failed', 'notSent']);
  });
});

describe('a final receipt told to the service (tracker 0.33.0)', () => {
  it('reads the manifest\'s features: short tokens, 32 at most, others left out', () => {
    assert.deepEqual(featuresOf(['finalReceipt', 'finalReceipt', 'somethingLater', '1bad', 'x'.repeat(41), 7, null]), ['finalReceipt', 'somethingLater']);
    assert.equal(featuresOf(Array.from({ length: 40 }, (_, i) => `f${i}`)).length, 32);
    assert.deepEqual([featuresOf('finalReceipt'), featuresOf(undefined)], [[], []]);
    const manifest = (features) => manifestOf({ schema: 'companion.manifest', version: 1, revision: 1, actions: [], ...(features ? { features } : {}) }).manifest;
    assert.deepEqual([takesFinal(manifest(['finalReceipt'])), takesFinal(manifest(['other'])), takesFinal(manifest(null))], [true, false, false]);
  });

  it('sends `final: true` only on a final receipt read back, received and verified, to a service that takes it; never `final: false`', () => {
    const body = { schema: 'companion.receipt', version: 1, outcome: 'received', verified: true, lines: [] };
    const yes = { features: ['finalReceipt'] };
    assert.equal(ackForSend({ final: true, body }, yes).final, true);
    for (const [entry, m] of [[{ final: true, body }, { features: [] }], [{ body }, yes], [{ final: true, body: { ...body, verified: false } }, yes], [{ final: true, body: { ...body, outcome: 'not_found' } }, yes]]) {
      assert.equal('final' in ackForSend(entry, m), false, JSON.stringify([entry.final, entry.body.outcome, entry.body.verified, m.features]));
    }
    assert.equal('final' in ackForSend({ body: { ...body, final: false } }, yes), false);
  });

  it('marks every acknowledgment of a final receipt read back, and no other', async () => {
    const row = (ref, po, final) => ({ outcome: 'received', value: 2, ...(final ? { final: true } : {}), row: { unit: 'day', byAmount: false, item: { ref, company: '100001', poNumber: po, lineId: `${po}1`, unit: 'day', revision: 1 } } });
    const entries = await acksOf({
      results: [row('rp_1/p/0123abcd4567', '97801', true), row('rp_1/p/89abcdef0123', '97801', true), row('rp_2', '97802', false)],
      service: 'example-tracker', date: '2026-12-15', receiptNos: new Map([['100001|97801', 3], ['100001|97802', 1]]), talentiaUser: 'jdoe',
    });
    assert.deepEqual(entries.map((e) => [e.body.poNumber, e.body.lines.length, e.final === true, 'final' in e.body]), [['97801', 2, true, false], ['97802', 1, false, false]]);
  });

  it('says the service\'s final receipt answers plainly, their arguments only as they should look', () => {
    const at = (status, json) => answerProblem({ status, json });
    assert.deepEqual(at(409, { code: 'poboost.po-closed-in-talentia', args: { po: '97801', on: '2026-12-15' } }), { key: 'svc.err.poClosed', code: 'poboost.po-closed-in-talentia', params: { po: '97801', on: '2026-12-15' } });
    assert.deepEqual(at(409, { code: 'poboost.po-closed-in-talentia', args: { po: '<b>', on: 'soon' } }).params, { po: '—', on: '—' });
    assert.equal(at(409, { code: 'poboost.final-not-cancellable' }).key, 'svc.err.finalNotCancellable');
    assert.equal(at(400, { code: 'poboost.final-invalid' }).key, 'svc.err.finalInvalid');
    assert.deepEqual(at(409, { code: 'poboost.final-mismatch', args: { po: '97801', receiptNo: '3' } }).params, { po: '97801', receiptNo: '3' });
  });
});
