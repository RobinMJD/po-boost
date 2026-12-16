// POs received automatically (1.78, lib/auto-receipt.js): Talentia's own flag `isReceptionManuelle` off → received by
// Talentia when the supplier's invoice comes in, never by hand in PO Boost, and never among the receipts to do. Made-up data.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { noManualReceipt, autoReceived, manualReceiptOf } from '../../../extension/lib/auto-receipt.js';
import { poLifecycle, showOf } from '../../../extension/lib/lifecycle.js';
import { recordOrders, ledgerOf } from '../../../extension/lib/ledger.js';
import { factsOf, dormantList, watchList } from '../../../extension/lib/insights.js';
import { missingIn } from '../../../extension/lib/closing.js';
import { boardKind, calendarOf } from '../../../extension/lib/team.js';
import { badgeCounts } from '../../../extension/lib/badge.js';
import { receivedPace } from '../../../extension/lib/pace.js';
import { cancellableOf } from '../../../extension/lib/receipt-history.js';
import { buildReview } from '../../../extension/lib/receipt-review.js';
import { receivable } from '../../../extension/ui/receipt.js';

const NOW = Date.parse('2026-11-18T12:00:00');
const TODAY = '2026-11-18';
const po = (number, raw = {}, extra = {}) => ({
  id: `id${number}`, number: String(number), company: '999001', description: `PO ${number}`, date: '2026-06-15', realizationDate: '', source: 'reception',
  supplierCode: 'F1', supplierName: 'NORTHWIND IT', department: 'TEST-ENTITY', nature: 'AUTRE', requester: 'jdoe', createdBy: 'JDOE', mine: true,
  amount: 12000, received: 3000, invoiced: 3000, status: '2', statusLabel: 'Validé',
  raw: { dateValidation: '2026-06-16', isSolde: 'false', isBloque: 'false', dateReception: '2026-09-30', receptionBy: 'SYSTEM', isReceptionManuelle: 'true', ...raw },
  ...extra,
});
const manual = po(1);
const auto = po(2, { isReceptionManuelle: 'false' }, { nature: 'LOYER' });
const life = (o) => poLifecycle({ order: o, today: TODAY, now: NOW });

describe('POs received automatically (1.78)', () => {
  it('reads Talentia\'s flag strictly: only an explicit "no" means received automatically', () => {
    for (const v of [false, 0, 'false', '0', ' FALSE ']) assert.equal(noManualReceipt(v), true, String(v));
    for (const v of [true, 1, 'true', '1', '', undefined, null, 'non', {}]) assert.equal(noManualReceipt(v), false, String(v));
    assert.equal(autoReceived(auto), true);
    assert.equal(autoReceived(manual), false);
    assert.equal(autoReceived(po(3, { isReceptionManuelle: undefined })), false, 'a list without the field: received by hand, as before');
    assert.equal(autoReceived({ raw: {}, ledger: { autoReceipt: true } }), true, 'a PO kept in the ledger');
    assert.deepEqual([manualReceiptOf(manual), manualReceiptOf(auto), manualReceiptOf(po(3, { isReceptionManuelle: '' }))], [true, false, null]);
  });

  it('is never to receive: its month says so, it is never due, never on the toolbar icon nor the Team board', () => {
    const a = life(auto);
    const m = life(manual);
    assert.deepEqual([a.month, a.auto, a.title.key, a.hint.key], ['auto', true, 'lc.month.auto', 'lc.hint.auto']);
    assert.equal(m.month, 'due');
    assert.ok(showOf(m).has('due'));
    assert.ok(!showOf(a).has('due') && !showOf(a).has('late') && !showOf(a).has('missing'));
    assert.deepEqual(badgeCounts([{ mine: true, show: showOf(a) }, { mine: true, show: showOf(m) }]), { receipts: 1, approvals: null });
    assert.equal(boardKind(a), null);
    const cal = calendarOf([{ order: auto, life: a }, { order: manual, life: m }], { today: TODAY });
    assert.deepEqual(cal.rows.map((r) => r.order.number), ['1'], 'the receipt calendar leaves it out');
    assert.equal(receivable(auto), false);
    assert.equal(receivable(manual), true);
  });

  it('keeps the flag in the ledger, and leaves it out of the late, stale, dormant and missing lists', () => {
    const stored = recordOrders(null, [manual, auto], { company: '999001', now: NOW });
    const entries = ledgerOf(stored);
    assert.equal(entries['999001|2'].autoReceipt, true);
    assert.equal(entries['999001|1'].autoReceipt, false);
    const facts = Object.values(entries).map(factsOf);
    assert.deepEqual(facts.map((f) => [f.number, f.auto]).sort(), [['1', false], ['2', true]]);
    const nothing = facts.map((f) => ({ ...f, received: 0, lastReceipt: '' }));
    const lists = Object.fromEntries(watchList(nothing, { today: TODAY }).map((w) => [w.kind, w.items.map((i) => i.fact.number)]));
    assert.ok(!Object.values(lists).flat().includes('2'), JSON.stringify(lists));
    assert.ok(Object.values(lists).flat().includes('1'));
    assert.deepEqual(dormantList(facts, { today: TODAY, months: 1 }).items.map((i) => i.fact.number), ['1']);
    assert.deepEqual(missingIn(facts, null, '2026-10').map((i) => i.fact.number), ['1']);
  });

  it('says its pace "received automatically on invoice", never behind', () => {
    const period = { start: '2026-01-01', end: '2026-12-31' };
    assert.equal(receivedPace({ amount: 12000, received: 0, auto: true }, period, TODAY).status, 'auto');
    assert.equal(receivedPace({ amount: 12000, received: 0 }, period, TODAY).status, 'behind');
    assert.equal(receivedPace({ amount: 12000, received: 12000, auto: true }, period, TODAY).status, 'done', 'received in full stays so');
  });

  it('is never cancelled by hand, and a plan item on it is blocked with the plain reason', () => {
    const row = { state: 'ok', latest: true, amount: 3000, invoiced: 0, invoices: [] };
    assert.deepEqual(cancellableOf(row, { order: auto }), { ok: false, reason: 'auto' });
    const plan = { month: '2026-11', generatedAt: '2026-11-18T07:30:00Z', closesOn: '2026-11-30', endsOn: '2026-11-30', importedAt: 0, name: 'plan.json', items: [
      { ref: 'a', revision: 1, status: 'approved', company: '999001', poNumber: '2', lineId: '21', unit: 'day', quantity: 1, lineReceivedAtPlan: 0, reason: null,
        poLabel: '', lineLabel: '', waitingFor: '', components: null, people: [], approvedAt: null },
    ] };
    const reads = new Map([['999001|2', { lines: [{ id: '21', description: 'Maintenance', quantity: 4, unit: '', unitPrice: 3000, amount: 12000, receivedAmount: 3000, receivedQuantity: 1 }] }]]);
    const r = buildReview(plan, { orders: [auto], reads, today: TODAY, names: true });
    const rows = r.groups.flatMap((g) => g.rows);
    assert.deepEqual(rows.map((x) => [x.state, x.reasons.map((y) => y.key)]), [['blocked', ['rpr.b.auto']]]);
  });
});
