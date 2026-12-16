// The mock tracker's rules for POs received automatically (tracker 0.34.0, PO Boost 1.79, dev/mock-tracker/server.mjs):
// the feature in its manifest, the `auto_receipt` feedback (its shape enforced, a replay answered once, other content a
// 409), and snapshots of export schema 1.0 to 1.3 (each PO's autoReceipt marking it, then clearing the mark). Called as
// PO Boost's page script calls it: same origin, its session, the antiforgery token. Made-up data.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTracker } from '../../mock-tracker/server.mjs';

let tracker;
let cookie = '';
let token = '';
const headers = (extra = {}) => ({
  cookie, 'x-companion': 'po-boost/1', 'sec-fetch-site': 'same-origin', origin: tracker.origin, 'x-act-as-session': 'none', 'x-xsrf-token': token, ...extra,
});
const post = async (path, body, extra = {}) => {
  const res = await fetch(`${tracker.origin}${path}`, { method: 'POST', headers: headers({ 'content-type': 'application/json', ...extra }), body: JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) };
};
const ack = (fields = {}) => ({
  schema: 'companion.receipt', version: 1, company: '999001', poNumber: '97660',
  lines: [{ lineId: '9766001', unit: 'day', quantity: null, planRef: 'rp_h', planRevision: 1 }], outcome: 'auto_receipt', talentiaUser: 'jdoe', verified: false, ...fields,
});
const snapshot = async (doc) => {
  const boundary = 'xBoundary';
  const body = `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="companion-snapshot.json"\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(doc)}\r\n--${boundary}--\r\n`;
  const res = await fetch(`${tracker.origin}/api/talentia/snapshots`, { method: 'POST', headers: headers({ 'content-type': `multipart/form-data; boundary=${boundary}` }), body });
  return { status: res.status, json: await res.json().catch(() => null) };
};
const doc = (exportSchema, pos) => ({ schema: 'companion.snapshot', version: 1, exportSchema, pos, lines: [], receipts: [], receiptLines: [] });

before(async () => {
  tracker = await startMockTracker({ port: 0 });
  const res = await fetch(`${tracker.origin}/sign-in`, { redirect: 'manual' });
  cookie = res.headers.get('set-cookie').split(';')[0];
  token = (await (await fetch(`${tracker.origin}/api/antiforgery`, { headers: { cookie } })).json()).token;
});
after(() => tracker?.close());

describe('the mock tracker and POs received automatically (0.34.0)', () => {
  it('lists the feature only when on; refuses auto_receipt and schema 1.3 without it', async () => {
    const features = async () => (await (await fetch(`${tracker.origin}/api/po-boost/manifest`, { headers: headers() })).json()).features;
    assert.deepEqual(await features(), ['finalReceipt', 'somethingLater']);
    assert.equal((await post('/api/po-boost/receipts', ack(), { 'idempotency-key': 'rp_h:1:auto_receipt' })).status, 400);
    assert.equal((await snapshot(doc('1.3', [{ company: '999001', poNumber: '97660', autoReceipt: true }]))).status, 400);
    assert.equal((await snapshot(doc('1.2', [{ company: '999001', poNumber: '97660' }]))).status, 200, '1.2 as before');
    tracker.setScenario({ autoReceipt: true });
    assert.deepEqual(await features(), ['finalReceipt', 'autoReceipt', 'somethingLater']);
  });

  it('auto_receipt: its shape enforced (args.field), a replay answered once, other content a 409', async () => {
    const refused = async (fields, code, field) => {
      const r = await post('/api/po-boost/receipts', ack(fields), { 'idempotency-key': `bad-${field}` });
      assert.deepEqual([r.status, r.json?.code, r.json?.args?.field], [400, code, field], field);
    };
    await refused({ final: true }, 'poboost.final-invalid', 'final');
    await refused({ verified: true }, 'poboost.schema-invalid', 'verified');
    await refused({ talentiaReceiptNo: '3' }, 'poboost.schema-invalid', 'talentiaReceiptNo');
    await refused({ reason: null }, 'poboost.schema-invalid', 'reason');
    await refused({ lines: [{ lineId: '9766001', unit: 'day', quantity: 1, planRef: 'rp_h', planRevision: 1 }] }, 'poboost.schema-invalid', 'quantity');
    const key = { 'idempotency-key': 'rp_h:1:auto_receipt' };
    const first = await post('/api/po-boost/receipts', ack(), key);
    assert.equal(first.status, 201);
    const again = await post('/api/po-boost/receipts', ack(), key);
    assert.deepEqual([again.status, again.json], [200, first.json], 'a replay: the first answer');
    const other = await post('/api/po-boost/receipts', ack({ talentiaUser: 'asmith' }), key);
    assert.deepEqual([other.status, other.json?.code], [409, 'poboost.idempotency-conflict']);
  });

  it('a 1.3 snapshot applied marks its POs; a later false clears the mark; a marked PO is never offered', async () => {
    const month = new Date().toISOString().slice(0, 7);
    tracker.setPlan({ schema: 'companion.receipt-plan', version: 1, month, items: [{ ref: 'rp_h', revision: 1, status: 'approved', company: '999001', poNumber: '97660', lineId: '9766001', unit: 'day', quantity: 1 }] });
    const plan = async (q = '') => fetch(`${tracker.origin}/api/po-boost/receipt-plan?month=${month}${q}`, { headers: headers() });
    const apply = async (pos) => {
      const r = await snapshot(doc('1.3', pos));
      assert.equal(r.status, 200);
      assert.equal(r.json.report.parse.schemaVersion, '1.3');
      assert.equal((await post(`/api/talentia/snapshots/${r.json.id}/apply`, {})).status, 200);
    };
    assert.equal((await snapshot(doc('1.3', [{ company: '999001', poNumber: '97660', autoReceipt: 'yes' }]))).status, 400, 'a boolean');
    await apply([{ company: '999001', poNumber: '97660', autoReceipt: true }]);
    assert.deepEqual((await (await plan()).json()).items, []);
    assert.equal((await plan('&po=97660')).status, 404, 'a scope naming only it');
    await apply([{ company: '999001', poNumber: '97660', autoReceipt: false }]);
    assert.deepEqual((await (await plan()).json()).items.map((x) => x.ref), ['rp_h']);
  });
});
