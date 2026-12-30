// End-to-end test of the receipt review's ways out (1.79.1): a line blocked because Talentia changed since the plan was
// made offers "Refresh the plan", which reads the plan again from the service's tab and reviews it again in place (and,
// with no tab, offers Open {service} then reads it by itself); with no line ticked and "Report blocked lines" ticked, the
// main button reports them only (feedback, nothing entered in Talentia); with nothing to receive nor report, it is Close.
// Against the local Talentia mock and the mock tracker, in Chrome for Testing; made-up POs dated from today.
// Run: node --test --test-concurrency=1 tests/e2e/review-refresh.e2e.test.mjs   (from po-boost/dev).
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
  // 20 days at 800, 5 received (by hand, after the plan knew 2).
  approved('97721', { montantEngage: 16000, montantReception: 4000, dateReception: lastMonthDay, receptionBy: 'jdoe',
    lines: [{ libelle: 'Engineer - days', quantite: 20, prixUnitaire: 800, fkUniteOeuvre: 'J', montantReceptionne: 4000, quantiteReceptionne: 5 }] }),
  // 10 days at 900, 4 received (the plan knew none).
  approved('97722', { montantEngage: 9000, montantReception: 3600, dateReception: lastMonthDay, receptionBy: 'jdoe',
    lines: [{ libelle: 'Analyst - days', quantite: 10, prixUnitaire: 900, fkUniteOeuvre: 'J', montantReceptionne: 3600, quantiteReceptionne: 4 }] }),
];
const lineOf = (po) => String(mock.state.orders.find((o) => o.raw.numeroEngagement === po).lines[0].id);
// `ago`: minutes before now (a plan made again is a later one).
const plan = (items, ago = 240) => ({ schema: 'companion.receipt-plan', version: 1, month, generatedAt: planGeneratedAt(ago), closesOn: lastDay, items });
const item = (ref, po, quantity, knew, revision = 1) => ({ ref, revision, status: 'approved', company: '999001', poNumber: po, lineId: lineOf(po), unit: 'day', quantity, lineReceivedAtPlan: knew });

async function openTracker() {
  if (page && !page.isClosed()) await page.close();
  page = await context.newPage();
  page.on('pageerror', (err) => scriptErrors.push(`tracker pageerror: ${err.message}`));
  await page.goto(`${tracker.origin}/sign-in?to=${encodeURIComponent('/po-boost')}`);
  await page.waitForFunction(() => !!document.body.dataset.poBoost, null, { timeout: 15000 });
  return page;
}
const receiptPosts = () => tracker.callsTo('/api/po-boost/receipts').filter((c) => c.method === 'POST');
const planReads = () => tracker.callsTo('/api/po-boost/receipt-plan').filter((c) => c.method === 'GET').length;
const talentiaWrites = () => mock.state.requests.filter((r) => /tableENRDE\.action|FROM_MENU_RECEPTION/.test(r.path)).length;
const linesOf = (review) => review.getByTestId('rv-line').evaluateAll((els) => els.map((e) => [e.dataset.ref, e.dataset.state]));

async function openReview() {
  await openTracker();
  await page.getByTestId('trk-send-plan').click();
  const review = app.getByTestId('review-dialog');
  await review.getByTestId('rv-review').waitFor({ timeout: 40000 });
  return review;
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
    name: 'review-refresh', build: { base: mock.url, org: mockOrganization(mock.url, { services: [SERVICE], revision: 7 }) }, errors: scriptErrors,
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
  await until(async () => (await app.evaluate(async () => Object.keys((await chrome.storage.local.get('serviceManifests')).serviceManifests || {}))).length === 1, { what: 'the options confirmed' });
});

after(async () => {
  await closeBrowser?.();
  await tracker?.close();
  await mock?.close();
});

test('a line changed since the plan: Refresh the plan reads it again and reviews it again in place; with no tab, Open the service, then by itself', async () => {
  tracker.setPlan(plan([item('rf_1', '97721', 3, 2)]));
  const review = await openReview();
  assert.deepEqual(await linesOf(review), [['rf_1', 'blocked']]);
  const reason = review.locator('[data-testid="rv-line"][data-state="blocked"] [data-testid="rv-reason-text"]');
  assert.equal(await reason.getAttribute('data-reason'), 'rpr.b.stale');
  assert.equal(await reason.getByTestId('rv-refresh-line').innerText(), 'Refresh the plan');
  assert.equal(await review.getByTestId('rv-refresh-banner').getByTestId('rv-refresh').innerText(), 'Refresh the plan', 'at the top: 0 lines ready');
  assert.equal(await app.getByTestId('rv-cancel').innerText(), 'Close', 'nothing actionable (reporting unticked): Close');
  assert.equal(await app.getByTestId('rv-receive').isVisible(), false);
  // The tracker's plan made again since (it knew the 5 received): 3 more days, then 1 more after.
  tracker.setPlan(plan([item('rf_1', '97721', 3, 5, 2)], 180));
  const reads = planReads();
  await reason.getByTestId('rv-refresh-line').click();
  await until(async () => JSON.stringify(await linesOf(review)) === JSON.stringify([['rf_1', 'ready']]), { what: 'the refreshed plan reviewed' });
  assert.equal(planReads(), reads + 1, 'read once from the tracker');
  assert.equal(await review.getByTestId('rv-refresh-banner').count(), 0);
  assert.match(await review.getByTestId('rv-source').innerText(), /09:00|read live/);
  const go = app.getByTestId('rv-receive');
  assert.equal(await go.innerText(), 'Receive 1 line…');
  assert.equal(await go.isEnabled(), true);
  assert.equal(await app.getByTestId('rv-cancel').innerText(), 'Cancel');
  // Talentia changes again, with the tracker's tab closed: Open Example tracker, then read by itself once it is there.
  tracker.setPlan(plan([item('rf_1', '97721', 1, 2, 3)], 120));
  await app.getByTestId('rv-cancel').click();
  await review.waitFor({ state: 'detached' });
  const again = await openReview();
  assert.deepEqual(await linesOf(again), [['rf_1', 'blocked']]);
  await page.close();
  tracker.setPlan(plan([item('rf_1', '97721', 1, 5, 4)], 60));
  await again.getByTestId('rv-refresh').click();
  const box = again.getByTestId('rv-refresh-reach-box');
  await box.getByTestId('svc-open-service').waitFor({ timeout: 20000 });
  assert.equal(await box.getByTestId('svc-open-service').innerText(), 'Open Example tracker');
  await openTracker();
  await app.bringToFront();
  await until(async () => JSON.stringify(await linesOf(again)) === JSON.stringify([['rf_1', 'ready']]), { what: 'read again once the tab is back', timeout: 30000 });
  await app.getByTestId('rv-cancel').click();
  await again.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});

test('0 lines selected and Report blocked lines ticked: Report 1 blocked line sends the feedback only, nothing entered in Talentia', async () => {
  tracker.setPlan(plan([item('rf_2', '97722', 2, 0)]));
  const review = await openReview();
  assert.deepEqual(await linesOf(review), [['rf_2', 'blocked']]);
  assert.equal(await app.getByTestId('rv-cancel').getAttribute('data-mode'), 'close');
  await review.getByTestId('rv-report-blocked').check();
  const go = app.getByTestId('rv-report');
  assert.equal(await go.innerText(), 'Report 1 blocked line');
  assert.equal(await go.isEnabled(), true);
  assert.equal(await app.getByTestId('rv-receive').count(), 0);
  assert.equal(await app.getByTestId('rv-cancel').innerText(), 'Cancel');
  const writes = talentiaWrites();
  const before = receiptPosts().length;
  await go.click();
  await review.getByTestId('rv-reported').waitFor({ timeout: 20000 });
  assert.equal(await review.getByTestId('rv-reported').innerText(), 'Example tracker was told about 1 line PO Boost couldn’t receive.');
  const posts = receiptPosts().slice(before);
  assert.deepEqual(posts.map((c) => [JSON.parse(c.body).outcome, JSON.parse(c.body).lines[0].planRef, JSON.parse(c.body).verified]), [['check_failed', 'rf_2', false]]);
  assert.equal(talentiaWrites(), writes, 'nothing entered in Talentia');
  // Unticked again on a new review: Close.
  await review.getByTestId('rv-done-close').click();
  await review.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});

test('nothing to receive nor report: the main button is Close, never a disabled Receive', async () => {
  tracker.setPlan(plan([item('rf_3', '97722', 1, 1)]));
  const review = await openReview();
  assert.deepEqual(await linesOf(review), [['rf_3', 'blocked']]);
  // One button: Close (no Receive shown, disabled or not).
  const close = app.getByTestId('rv-cancel');
  assert.deepEqual([await close.innerText(), await close.getAttribute('data-mode'), await close.isEnabled()], ['Close', 'close', true]);
  assert.equal(await app.getByTestId('rv-receive').isVisible(), false);
  assert.equal(await app.locator('[data-testid="review-dialog"] .modal-foot button:visible').count(), 1);
  await review.getByTestId('rv-report-blocked').check();
  assert.equal(await app.getByTestId('rv-report').isEnabled(), true);
  await review.getByTestId('rv-report-blocked').uncheck();
  assert.equal(await close.innerText(), 'Close');
  const writes = talentiaWrites();
  const before = receiptPosts().length;
  await close.click();
  await review.waitFor({ state: 'detached' });
  assert.equal(receiptPosts().length, before, 'nothing sent');
  assert.equal(talentiaWrites(), writes);
  assert.deepEqual(scriptErrors, []);
});

test('Purchase orders opened again within a minute does not read Talentia again; after a minute or on Refresh it does (1.100)', async () => {
  const reads = () => mock.state.requests.filter((r) => r.path.includes('/listviews/finance/functions/')).length;
  // Nothing read for a moment.
  const settled = async () => {
    for (let last = -1; last !== reads();) {
      last = reads();
      await app.waitForTimeout(800);
    }
    return reads();
  };
  const open = async () => {
    await app.getByTestId('nav-home').click();
    await app.getByTestId('nav-orders').click();
    await app.getByTestId('stage-all').click();
    await app.getByTestId('talentia-table').locator('tr[data-po="97722"]').waitFor();
  };
  await open();
  // The background reading of owners lists POs in a window of its own, 5 s after the lists: not what is counted here.
  await app.evaluate(() => window.__poBoost.ownership.stop());
  await until(() => app.evaluate(() => !window.__poBoost.ownership.scanning.running), { timeout: 30000 });
  let before = await settled();
  await open();
  await open();
  assert.equal(await settled(), before, 'read under a minute ago: not read again');
  // A minute later: read again, the rows shown meanwhile.
  await app.evaluate(() => { window.__poBoost.service.ordersAt -= 61000; });
  let held = 0;
  const release = mock.hold(({ path }) => path.includes('/listviews/finance/functions/') && !!++held);
  await open();
  await until(() => held > 0, { what: 'read again after a minute' });
  assert.equal(await app.getByTestId('talentia-table').locator('tr[data-po="97721"]').isVisible(), true, 'the rows kept shown while read');
  assert.equal(await app.getByTestId('orders-progress').count(), 0);
  release();
  before = await settled();
  await app.getByTestId('orders-refresh').click();
  await until(() => reads() > before, { what: 'read on Refresh' });
  await settled();
  assert.deepEqual(scriptErrors, []);
});

test('supplier details read late are not put on a supplier cleared meanwhile (1.100)', async () => {
  let held = 0;
  const release = mock.hold(({ path }) => path.includes('oncomboFkFournisseurchange') && !!++held);
  const supplier = () => app.evaluate(async () => {
    const { drafts, activeDraftId } = await chrome.storage.local.get(['drafts', 'activeDraftId']);
    return Object.values(drafts || {}).find((d) => d.id === activeDraftId)?.supplier ?? null;
  });
  await app.getByTestId('nav-new').click();
  // Clicked, so waited for: counted right away, the page may not be drawn yet.
  await app.getByTestId('create-mode-page').click();
  const combo = app.getByTestId('supplier');
  await combo.locator('input').fill('NORTH');
  await app.getByTestId('supplier-list').locator('[role="option"]').first().click();
  await until(async () => (await supplier())?.code === 'SUP-TEST-1');
  // Read again as the draft is opened again, then cleared.
  await app.reload();
  await until(() => held >= 2, { what: 'the details asked again' });
  await combo.getByTestId('supplier-selected').waitFor();
  await combo.locator('button[aria-label="Change"]').click();
  await until(async () => (await supplier()) === null);
  release();
  await app.waitForTimeout(1500);
  assert.equal(await supplier(), null);
  assert.deepEqual(scriptErrors, []);
});

test('a plan read late never replaces the receipts being entered (1.100)', async () => {
  tracker.setPlan(plan([item('rf_1', '97721', 1, 5, 5), item('rf_2', '97722', 2, 0, 2)], 30));
  const review = await openReview();
  assert.deepEqual(await linesOf(review), [['rf_1', 'ready'], ['rf_2', 'blocked']]);
  let release;
  tracker.setScenario({ holdPlan: new Promise((r) => { release = r; }) });
  const reads = planReads();
  await review.getByTestId('rv-refresh-line').click();
  await app.getByTestId('rv-receive').click();
  await app.getByTestId('confirm-ok').click();
  await review.getByTestId('rv-progress').waitFor({ timeout: 20000 });
  release();
  await until(() => planReads() === reads + 1, { what: 'the plan answered' });
  await app.getByTestId('rv-done-close').waitFor({ timeout: 60000 });
  await app.waitForTimeout(1000);
  assert.equal(await review.getByTestId('rv-review').count(), 0, 'the results stay');
  assert.equal(await app.getByTestId('rv-done-close').count(), 1);
  tracker.setScenario({ holdPlan: null });
  await app.getByTestId('rv-done-close').click();
  await review.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});
