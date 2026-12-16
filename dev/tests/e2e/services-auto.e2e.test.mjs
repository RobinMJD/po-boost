// End-to-end test of POs received automatically with a service (1.79, tracker 0.34.0, docs/companion.md): a plan item on
// a PO Talentia receives by itself when invoiced (`isReceptionManuelle` false) is blocked in the review and, only when the
// service's manifest lists "autoReceipt", said to it as an `auto_receipt` feedback with the results (without Report
// blocked lines); a snapshot sent live is export schema 1.3 (each PO's `autoReceipt`) only then, 1.2 otherwise. Against
// the local Talentia mock and the mock tracker, in Chrome for Testing; made-up POs dated from today.
// Run: node --test --test-concurrency=1 tests/e2e/services-auto.e2e.test.mjs   (from po-boost/dev).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { startMockTracker } from '../../mock-tracker/server.mjs';
import { openPoBoost, localDay, localMonth, until, planGeneratedAt } from '../helpers/e2e.mjs';

let mock;
let tracker;
let context;
let app;
let closeBrowser;
let page = null;
const scriptErrors = [];

const now = new Date();
const today = localDay(now);
const month = localMonth(now);
const lastDay = localDay(new Date(now.getFullYear(), now.getMonth() + 1, 0));
const lastMonthDay = localDay(new Date(now.getFullYear(), now.getMonth(), 0));
const approved = (n, fields) => ({ numeroEngagement: n, libelle: `Tracked ${n}`, statusEngagement: '2', fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'NORTHWIND IT', dateEngagement: lastMonthDay, ...fields });
const ORDERS = [
  approved('97701', { montantEngage: 16000, lines: [{ libelle: 'Engineer - days', quantite: 20, prixUnitaire: 800, fkUniteOeuvre: 'J' }] }),
  approved('97702', { montantEngage: 9000, lines: [{ libelle: 'Analyst - days', quantite: 10, prixUnitaire: 900, fkUniteOeuvre: 'J' }] }),
  // Received automatically by Talentia when invoiced.
  approved('97704', { isReceptionManuelle: 'false', fkNature: 'LOYER', montantEngage: 12000, lines: [{ libelle: 'Support - days', quantite: 12, prixUnitaire: 1000, fkUniteOeuvre: 'J' }] }),
];
const lineOf = (po) => String(mock.state.orders.find((o) => o.raw.numeroEngagement === po).lines[0].id);
const plan = (items) => ({ schema: 'companion.receipt-plan', version: 1, month, generatedAt: planGeneratedAt(), closesOn: lastDay, items });
const item = (ref, po, quantity) => ({ ref, revision: 1, status: 'approved', company: '999001', poNumber: po, lineId: lineOf(po), unit: 'day', quantity, lineReceivedAtPlan: 0 });

const inApp = (fn, arg) => app.evaluate(fn, arg);
async function openTracker() {
  if (page && !page.isClosed()) await page.close();
  page = await context.newPage();
  page.on('pageerror', (err) => scriptErrors.push(`tracker pageerror: ${err.message}`));
  await page.goto(`${tracker.origin}/sign-in?to=${encodeURIComponent('/po-boost')}`);
  await page.waitForFunction(() => !!document.body.dataset.poBoost, null, { timeout: 15000 });
  return page;
}
const receiptPosts = () => tracker.callsTo('/api/po-boost/receipts').filter((c) => c.method === 'POST');
const snapshotPosts = () => tracker.callsTo('/api/talentia/snapshots').filter((c) => c.method === 'POST' && c.path === '/api/talentia/snapshots');
const docOf = (call) => JSON.parse(/\r\n\r\n(\{[\s\S]*\})\s*\r\n--/.exec(call.body)[1]);

// The plan offered from the tracker's page, reviewed, then received: the review's results and what was posted since.
async function reviewAndReceive() {
  await openTracker();
  const before = receiptPosts().length;
  await page.getByTestId('trk-send-plan').click();
  const review = app.getByTestId('review-dialog');
  await review.getByTestId('rv-review').waitFor({ timeout: 40000 });
  const states = await review.getByTestId('rv-line').evaluateAll((els) => els.map((e) => [e.dataset.ref, e.dataset.state]));
  const reasons = await review.locator('[data-testid="rv-line"][data-state="blocked"] [data-testid="rv-reason-text"]').evaluateAll((els) => els.map((e) => e.dataset.reason));
  assert.equal(await review.getByTestId('rv-report-blocked').isChecked(), false, 'Report blocked lines not ticked');
  await review.getByTestId('rv-receive').click();
  await app.getByTestId('confirm-ok').click();
  await review.getByTestId('rv-done').waitFor({ timeout: 60000 });
  await review.getByTestId('rv-sent').waitFor({ timeout: 20000 });
  const sent = await review.getByTestId('rv-sent').getAttribute('data-state');
  await review.getByTestId('rv-done-close').click();
  await review.waitFor({ state: 'detached' });
  return { states, reasons, sent, posts: receiptPosts().slice(before) };
}

// A snapshot offered from the tracker's page, sent (a dry run), then closed (discarded): the document posted.
async function sendSnapshot() {
  await openTracker();
  const before = snapshotPosts().length;
  await page.getByTestId('trk-send-snapshot').click();
  const dialog = app.getByTestId('cx-dialog');
  await dialog.getByTestId('cx-start').click({ timeout: 60000 });
  await dialog.getByTestId('svc-snap-what').waitFor({ timeout: 60000 });
  await dialog.getByTestId('svc-snap-send').click();
  await dialog.getByTestId('svc-snap-report').waitFor({ timeout: 20000 });
  await dialog.getByTestId('modal-close').click();
  await dialog.waitFor({ state: 'detached' });
  await until(() => snapshotPosts().length === before + 1);
  return docOf(snapshotPosts().at(-1));
}

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS });
  tracker = await startMockTracker({ port: 0 });
  const SERVICE = {
    id: 'example-tracker', name: 'Example tracker', origin: tracker.origin, manifest: '/api/po-boost/manifest', channel: 'companion/1', auth: 'session',
    features: { receivePlan: 'allow', sendReceipts: 'allow', sendSnapshot: 'allow', settingsRefresh: 'allow', pageHandoff: 'allow' }, scope: { companies: [], suppliers: ['SUP-TEST-1'] },
  };
  ({ app, context, close: closeBrowser } = await openPoBoost({
    name: 'services-auto', build: { base: mock.url, org: mockOrganization(mock.url, { services: [SERVICE], revision: 7 }) }, launch: { acceptDownloads: true }, errors: scriptErrors,
  }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  tracker.setScenario({ rateLimit: 1000 });
  // The options confirmed once (as a first use does).
  await openTracker();
  await app.bringToFront();
  await app.getByTestId('nav-settings').click();
  await app.getByTestId('settings-tab-org').click();
  await app.locator('[data-testid="service"][data-id="example-tracker"]').getByTestId('svc-review-options').click({ timeout: 20000 });
  await app.getByTestId('svc-m-apply').click();
  await until(async () => (await inApp(async () => Object.keys((await chrome.storage.local.get('serviceManifests')).serviceManifests || {}))).length === 1, { what: 'the options confirmed' });
});

after(async () => {
  await closeBrowser?.();
  await tracker?.close();
  await mock?.close();
});

test('without the feature: the item on a PO received automatically blocked, nothing said of it; the snapshot 1.2 as before', async () => {
  tracker.setPlan(plan([item('rp_1', '97701', 2), item('rp_a', '97704', 1)]));
  const r = await reviewAndReceive();
  assert.deepEqual(r.states, [['rp_1', 'ready'], ['rp_a', 'blocked']]);
  assert.deepEqual(r.reasons, ['rpr.b.auto']);
  assert.equal(r.sent, 'sent');
  assert.deepEqual(r.posts.map((c) => JSON.parse(c.body).outcome), ['received'], 'the receipt only: no auto_receipt');
  const doc = await sendSnapshot();
  assert.equal(doc.exportSchema, '1.2');
  assert.ok(doc.pos.length >= 3 && doc.pos.every((p) => !('autoReceipt' in p)), 'exactly 1.2');
  assert.deepEqual(scriptErrors, []);
});

test('with the feature: auto_receipt sent with the results, without Report blocked lines; the snapshot 1.3 carries autoReceipt', async () => {
  tracker.setScenario({ autoReceipt: true });
  tracker.setPlan(plan([item('rp_2', '97702', 1), item('rp_b', '97704', 1)]));
  const r = await reviewAndReceive();
  assert.deepEqual(r.states, [['rp_2', 'ready'], ['rp_b', 'blocked']]);
  assert.deepEqual(r.reasons, ['rpr.b.auto']);
  assert.equal(r.sent, 'sent');
  const bodies = r.posts.map((c) => JSON.parse(c.body));
  assert.deepEqual(bodies.map((b) => b.outcome).sort(), ['auto_receipt', 'received']);
  const call = r.posts.find((c) => JSON.parse(c.body).outcome === 'auto_receipt');
  assert.equal(call.headers['idempotency-key'], 'rp_b:1:auto_receipt');
  assert.deepEqual(JSON.parse(call.body), {
    schema: 'companion.receipt', version: 1, company: '999001', poNumber: '97704',
    lines: [{ lineId: lineOf('97704'), unit: 'day', quantity: null, planRef: 'rp_b', planRevision: 1 }], outcome: 'auto_receipt', talentiaUser: 'jdoe', verified: false,
  });
  assert.equal(tracker.state.receipts.get('rp_b:1:auto_receipt')?.msg.outcome, 'auto_receipt', 'taken (201)');
  const doc = await sendSnapshot();
  assert.equal(doc.exportSchema, '1.3');
  assert.deepEqual(doc.pos.map((p) => [p.poNumber, p.autoReceipt]).sort(), [['97701', false], ['97702', false], ['97704', true]]);
  tracker.setScenario({ autoReceipt: false });
  assert.deepEqual(scriptErrors, []);
});

test('only POs received automatically: one button, Tell Example tracker, sends auto_receipt and enters nothing; none without the feature', async () => {
  const open = async () => {
    await openTracker();
    await page.getByTestId('trk-send-plan').click();
    const review = app.getByTestId('review-dialog');
    await review.getByTestId('rv-review').waitFor({ timeout: 40000 });
    return review;
  };
  // Without the feature: blocked, nothing to tell.
  tracker.setPlan(plan([item('rp_c', '97704', 1)]));
  let review = await open();
  assert.deepEqual(await review.getByTestId('rv-line').evaluateAll((els) => els.map((e) => [e.dataset.ref, e.dataset.state])), [['rp_c', 'blocked']]);
  assert.equal(await app.getByTestId('rv-tell').count(), 0);
  // Nothing to receive nor tell (1.79.1): Close, never a disabled Receive.
  assert.equal(await app.getByTestId('rv-receive').isVisible(), false);
  assert.deepEqual([await app.getByTestId('rv-cancel').innerText(), await app.getByTestId('rv-cancel').getAttribute('data-mode')], ['Close', 'close']);
  await app.getByTestId('rv-cancel').click();
  await review.waitFor({ state: 'detached' });
  // With it: the reason said, the one button, the feedback sent, nothing written in Talentia.
  tracker.setScenario({ autoReceipt: true });
  tracker.setPlan(plan([item('rp_d', '97704', 1)]));
  review = await open();
  assert.deepEqual(await review.locator('[data-testid="rv-line"][data-state="blocked"] [data-testid="rv-reason-text"]').evaluateAll((els) => els.map((e) => e.dataset.reason)), ['rpr.b.auto']);
  assert.equal(await app.getByTestId('rv-receive').count(), 0, 'no Receive');
  const tellBtn = app.getByTestId('rv-tell');
  assert.equal(await tellBtn.innerText(), 'Tell Example tracker');
  const writes = mock.state.requests.filter((r) => /tableENRDE\.action|FROM_MENU_RECEPTION/.test(r.path)).length;
  const before = receiptPosts().length;
  await tellBtn.click();
  await review.getByTestId('rv-told').waitFor({ timeout: 20000 });
  assert.equal(await review.getByTestId('rv-told').innerText(), 'Example tracker now knows these POs are received automatically by Talentia.');
  const posts = receiptPosts().slice(before);
  assert.deepEqual(posts.map((c) => [c.headers['idempotency-key'], JSON.parse(c.body).outcome, JSON.parse(c.body).verified, JSON.parse(c.body).lines[0].quantity]),
    [['rp_d:1:auto_receipt', 'auto_receipt', false, null]]);
  assert.equal(mock.state.requests.filter((r) => /tableENRDE\.action|FROM_MENU_RECEPTION/.test(r.path)).length, writes, 'nothing entered in Talentia');
  await review.getByTestId('rv-done-close').click();
  await review.waitFor({ state: 'detached' });
  tracker.setScenario({ autoReceipt: false });
  assert.deepEqual(scriptErrors, []);
});
