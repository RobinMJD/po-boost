import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { closeEligible, closeVerdict, fiscalYearEnding, closeFacts, closeReady } from '../../../extension/lib/close-po.js';
import { solderActionPath, solderPath, PATHS } from '../../../extension/lib/talentia/engde.js';
import { markedReceived, receivedInFull } from '../../../extension/lib/stages.js';

const row = (fields = {}, raw = {}) => ({ id: '90000501', number: '97001', company: '100001', status: '3', amount: 24000, received: 21000, invoiced: 21000, raw: { isSolde: 'false', ...raw }, ...fields });

describe('closing a PO (Solder, 1.72)', () => {
  it('is offered for an approved or marked received PO not closed yet, with its id', () => {
    assert.deepEqual(closeEligible(row()), { ok: true, reason: null });
    assert.deepEqual(closeEligible(row({ status: '2' })), { ok: true, reason: null });
    assert.equal(closeEligible(row({ status: '8' })).reason, 'status');
    assert.equal(closeEligible(row({ status: '0' })).reason, 'status');
    assert.equal(closeEligible(row({}, { isSolde: 'true' })).reason, 'closed');
    assert.equal(closeEligible(row({ source: 'closed' })).reason, 'closed');
    assert.equal(closeEligible(row({ id: '' })).reason, 'id');
  });

  it('is refused while more is received than invoiced; allowed otherwise, unusual when more is invoiced', () => {
    assert.deepEqual(closeVerdict({ amount: 24000, received: 21000, invoiced: 18000 }),
      { kind: 'blocked', received: 21000, invoiced: 18000, amount: 24000, notInvoiced: 3000, overInvoiced: 0, released: 3000 });
    assert.equal(closeVerdict({ amount: 24000, received: 21000, invoiced: 20999.995 }).kind, 'ok', 'within a cent');
    assert.equal(closeVerdict({ amount: 24000, received: 21000.02, invoiced: 21000 }).kind, 'blocked');
    assert.equal(closeVerdict({ amount: 24000, received: 21000, invoiced: 21000 }).kind, 'ok');
    assert.equal(closeVerdict({ amount: 24000, received: 21000, invoiced: 22000 }).kind, 'invoicedMore');
    assert.deepEqual([closeVerdict({ amount: 5000, received: 0, invoiced: 0 }).kind, closeVerdict({ amount: 5000, received: 0, invoiced: 0 }).released], ['unused', 5000]);
  });

  it('says the fiscal year\'s last two months, whatever month it starts in', () => {
    assert.deepEqual(fiscalYearEnding('2026-12-11', 1), { ending: true, yearEnd: '2026-12-31' });
    assert.equal(fiscalYearEnding('2026-11-01', 1).ending, true);
    assert.equal(fiscalYearEnding('2026-10-31', 1).ending, false);
    assert.equal(fiscalYearEnding('2027-01-02', 1).ending, false);
    // A year from April to March.
    assert.deepEqual(fiscalYearEnding('2027-02-10', 4), { ending: true, yearEnd: '2027-03-31' });
    assert.equal(fiscalYearEnding('2026-12-11', 4).ending, false);
    assert.equal(fiscalYearEnding('2027-03-31', 4).ending, true);
  });

  it('shows its figures from its row and history, and closes only once ticked and its number typed', () => {
    const history = { receipts: [{ day: '2026-10-30' }, { day: '2026-11-28' }], invoices: [{ day: '2026-11-05' }, { day: '2026-12-01' }] };
    assert.deepEqual(closeFacts(row(), history), { ordered: 24000, received: 21000, invoiced: 21000, invoices: 2, lastInvoice: '2026-12-01', lastReceipt: '2026-11-28' });
    assert.deepEqual(closeFacts(row({}, { nombreFacture: '1', dateReception: '2026-11-28T00:00:00' })), { ordered: 24000, received: 21000, invoiced: 21000, invoices: 1, lastInvoice: null, lastReceipt: '2026-11-28' });
    assert.equal(closeReady({ ticked: true, typed: ' 97 001 ', po: '97001' }), true);
    assert.equal(closeReady({ ticked: false, typed: '97001', po: '97001' }), false);
    assert.equal(closeReady({ ticked: true, typed: '9700', po: '97001' }), false);
    assert.equal(closeReady({ ticked: true, typed: '', po: '' }), false);
  });

  it('follows only "Solder" exactly as Talentia offers it: this PO, this window, push=true', () => {
    const base = '/engagement/enggestion/engagement/enggestion/engEngagementEntete/solder.action';
    const ok = { text: 'Solder', url: `${base}?id=90000501&sessionId=4.2&push=true` };
    assert.equal(solderActionPath(ok, { id: '90000501', sid: '4.2' }), solderPath('90000501', '4.2'));
    assert.ok(solderPath('90000501', '4.2').startsWith(PATHS.solder));
    for (const url of [`${base}?id=90000502&sessionId=4.2&push=true`, `${base}?id=90000501&sessionId=4.3&push=true`, `${base}?id=90000501&sessionId=4.2`,
      `${base}?id=90000501&sessionId=4.2&push=true&x=1`, `${base}?id=90000501&id=90000501&sessionId=4.2&push=true`, 'https://elsewhere.example/solder.action?id=90000501&sessionId=4.2&push=true',
      '/engagement/enggestion/engagement/enggestion/engEngagementLigne/receptionAnnulation.action?id=90000501&sessionId=4.2&push=true']) {
      assert.equal(solderActionPath({ text: 'Solder', url }, { id: '90000501', sid: '4.2' }), null, url);
    }
    assert.equal(solderActionPath(null, { id: '1', sid: '1.1' }), null);
  });

  it('marked received (status 3) with less received than ordered is not received in full (1.72)', () => {
    assert.deepEqual(markedReceived({ status: '3', amount: 24000, received: 21800 }), { pct: 91, received: 21800, amount: 24000, missing: 2200 });
    assert.equal(markedReceived({ status: '3', amount: 1000, received: 999.995 }), null);
    assert.equal(markedReceived({ status: '2', amount: 1000, received: 500 }), null);
    assert.equal(markedReceived({ status: '3', amount: 1000, received: 500, raw: { isSolde: 'true' } }), null);
    assert.equal(markedReceived({ status: '3', amount: 1000, received: 999.98 }).pct, 99, 'never 100 % while short');
    assert.ok(receivedInFull({ amount: 10, received: 9.995 }) && !receivedInFull({ amount: 10, received: 9.98 }));
  });
});
