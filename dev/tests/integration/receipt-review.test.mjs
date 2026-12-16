// A receipt plan's review entered (1.74, lib/receipt-review.js) against the local mock: each PO's lines read as a PO
// page reads them, the plan's items checked, the receipts entered one PO at a time through the receipt path; the first not
// confirmed stops the others, nothing sent again. Made-up POs.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { TalentiaService } from '../../../extension/lib/talentia/service.js';
import { parsePlan } from '../../../extension/lib/companion-plan.js';
import { buildReview, receiptsOf, enterReceipts } from '../../../extension/lib/receipt-review.js';
import { poKey } from '../../../extension/lib/po-key.js';
import { todayIso } from '../../../extension/lib/format.js';

// When the plan was made: half an hour ago, never in the future, whatever the time of day the tests run.
const generatedAt = () => `${new Date(Date.now() - 30 * 60e3).toISOString().slice(0, 19)}Z`;

const monthEnd = (ym) => { const [y, m] = ym.split('-').map(Number); return `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`; };

const approved = (n, fields = {}) => ({
  numeroEngagement: n, statusEngagement: '2', fkFournisseur: 'SUP-TEST-1', montantEngage: 8000, montantReception: 0,
  lines: [{ quantite: 10, prixUnitaire: 800, fkUniteOeuvre: 'J' }], ...fields,
});
const ORDERS = [approved('97201'), approved('97202'), approved('97203')];

async function connected(t) {
  const mock = await startMockTalentia({ autoSignedIn: true, orders: ORDERS });
  t.after(() => mock.close());
  const service = new TalentiaService({ baseUrl: mock.url });
  assert.equal((await service.connect()).status, 'connected');
  await service.receptionLoad;
  await service.closedLoad;
  return { mock, service };
}

describe('a receipt plan\'s review, entered (1.74)', () => {
  it('enters one PO at a time by quantity; the first not confirmed stops the others, never retried', async (t) => {
    const { mock, service } = await connected(t);
    const today = todayIso();
    const lineOf = (po) => String(mock.state.orders.find((o) => o.raw.numeroEngagement === po).lines[0].id);
    const raw = {
      // Open to the month's last day: whatever today's date (December after its year-end deadline too).
      schema: 'companion.receipt-plan', version: 1, month: today.slice(0, 7), generatedAt: generatedAt(), closesOn: monthEnd(today.slice(0, 7)),
      items: ['97201', '97202', '97203'].map((po, i) => ({ ref: `rp_${i}`, revision: 1, status: 'approved', company: '999001', poNumber: po, lineId: lineOf(po), unit: 'day', quantity: 2 + i, lineReceivedAtPlan: 0 })),
    };
    const { plan } = parsePlan(raw, { today });
    const orders = [...service.orders];
    const reads = new Map();
    for (const o of orders) reads.set(poKey(o.company, o.number), { lines: (await service.orderLines(o, { receiptPage: true })).lines });
    const review = buildReview(plan, { orders, reads, today });
    assert.deepEqual(review.groups.map((g) => g.rows[0].state), ['ready', 'ready', 'ready']);
    const selected = review.groups.map((g) => ({ row: g.rows[0], value: g.rows[0].value }));
    const receipts = receiptsOf(review, selected, reads);
    const steps = [];
    const posts = () => mock.state.requests.filter((r) => r.path.includes('tableENRDE.action') && r.method === 'POST').length;
    const out = await enterReceipts(service, receipts, {
      date: today, locks: null,
      onStep: (s) => {
        steps.push([s.rec.order.number, s.state]);
        // Talentia fails the next receipt (HTTP 500, nothing saved) once the first is booked.
        if (s.state === 'booked') mock.setScenario({ receiptResponse: 'fail' });
      },
    });
    assert.deepEqual(out.map((s) => [s.rec.order.number, s.state]), [['97201', 'booked'], ['97202', 'notBooked'], ['97203', 'notSent']]);
    assert.deepEqual(steps.filter(([, s]) => s !== 'entering'), [['97201', 'booked'], ['97202', 'notBooked'], ['97203', 'notSent']]);
    assert.equal(out[2].stoppedAt, '97202');
    const received = (po) => mock.state.orders.find((o) => o.raw.numeroEngagement === po).lines[0].quantiteReceptionne;
    assert.deepEqual([received('97201'), received('97202'), received('97203')], [2, 0, 0], 'by quantity; the stopped ones never sent');
    assert.equal(posts(), 2, 'one "Réceptionner" each for the first two, none again');
  });
});
