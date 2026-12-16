// End-to-end test of two connected services at once, and of a service page that tries to redirect PO Boost's requests
// (1.75.1, docs/companion.md): two mock trackers on two ports, each a service of the settings with its own scope; each
// one's offers handled with that service (its plan, its review's name and results, its snapshot's scope) and sent to it
// only; a <base> element the page adds sends nothing elsewhere (a third server, watched). Against the local Talentia mock
// (signed in), in Chrome for Testing; made-up POs dated from today.
// Run: node --test --test-concurrency=1 tests/e2e/services-two.e2e.test.mjs   (from po-boost/dev).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { startMockTracker } from '../../mock-tracker/server.mjs';
import { openPoBoost, localDay, localMonth, until, planGeneratedAt } from '../helpers/e2e.mjs';

let mock;
let first;
let second;
let attacker;
let context;
let app;
let closeBrowser;
const pages = {};
const scriptErrors = [];

const now = new Date();
const today = localDay(now);
const month = localMonth(now);
const lastDay = localDay(new Date(now.getFullYear(), now.getMonth() + 1, 0));
const lastMonthDay = localDay(new Date(now.getFullYear(), now.getMonth(), 0));
const approved = (n, supplier, name, fields) => ({ numeroEngagement: n, libelle: `Two ${n}`, statusEngagement: '2', fkFournisseur: supplier, raisonSocialeTiers: name, dateEngagement: lastMonthDay, ...fields });
const ORDERS = [
  approved('97901', 'SUP-TEST-1', 'NORTHWIND IT', { montantEngage: 16000, lines: [{ libelle: 'Engineer - days', quantite: 20, prixUnitaire: 800, fkUniteOeuvre: 'J' }] }),
  approved('97902', 'SUP-TEST-3', 'FABRIKAM', { montantEngage: 9000, lines: [{ libelle: 'Analyst - days', quantite: 10, prixUnitaire: 900, fkUniteOeuvre: 'J' }] }),
  approved('97903', 'SUP-TEST-1', 'NORTHWIND IT', { montantEngage: 10000, lines: [{ libelle: 'Architect - days', quantite: 10, prixUnitaire: 1000, fkUniteOeuvre: 'J' }] }),
];
const lineOf = (po) => String(mock.state.orders.find((o) => o.raw.numeroEngagement === po).lines[0].id);
const plan = (po, quantity) => ({
  schema: 'companion.receipt-plan', version: 1, month, generatedAt: planGeneratedAt(), closesOn: lastDay,
  items: [{ ref: `rp_${po}`, revision: 1, status: 'approved', company: '999001', poNumber: po, lineId: lineOf(po), unit: 'day', quantity, lineReceivedAtPlan: 0 }],
});
const service = (id, name, tracker, supplier) => ({
  id, name, origin: tracker.origin, manifest: '/api/po-boost/manifest', channel: 'companion/1', auth: 'session',
  features: { receivePlan: 'allow', sendReceipts: 'allow', sendSnapshot: 'allow', pageHandoff: 'allow' }, scope: { companies: [], suppliers: [supplier] },
});
const posted = (tracker, path) => tracker.callsTo(path).filter((c) => c.method === 'POST' && c.path === path);

async function openTracker(key, tracker) {
  const page = await context.newPage();
  page.on('pageerror', (err) => scriptErrors.push(`${key} pageerror: ${err.message}`));
  await page.goto(`${tracker.origin}/sign-in?to=${encodeURIComponent('/po-boost')}`);
  await page.waitForFunction(() => !!document.body.dataset.poBoost, null, { timeout: 15000 });
  pages[key] = page;
  return page;
}
// An offer from `key`'s page; its options applied the first time.
async function offer(key, button) {
  const page = pages[key];
  await page.bringToFront();
  await page.evaluate(() => { document.body.dataset.result = ''; });
  await page.getByTestId(button).click();
  const review = app.getByTestId('svc-manifest-review');
  // A snapshot is counted first (1.76.2): its Export, then what will be sent.
  const target = button === 'trk-send-plan' ? app.getByTestId('review-dialog').getByTestId('rv-review') : app.getByTestId('cx-dialog').getByTestId('cx-start');
  const which = await Promise.race([review.waitFor({ timeout: 40000 }).then(() => 'manifest'), target.waitFor({ timeout: 60000 }).then(() => 'flow')]);
  if (which === 'manifest') {
    await review.getByTestId('svc-m-apply').click();
    await review.waitFor({ state: 'detached' });
    await target.waitFor({ timeout: 60000 });
  }
}
async function receive() {
  const review = app.getByTestId('review-dialog');
  await review.getByTestId('rv-receive').click();
  await app.getByTestId('confirm-ok').click();
  await review.getByTestId('rv-sent').waitFor({ timeout: 60000 });
  const state = await review.getByTestId('rv-sent').getAttribute('data-state');
  await review.getByTestId('rv-done-close').click();
  return state;
}
async function snapshot() {
  const dialog = app.getByTestId('cx-dialog');
  await dialog.getByTestId('cx-start').click();
  await dialog.getByTestId('svc-snap-what').waitFor({ timeout: 60000 });
  const counts = await dialog.getByTestId('svc-snap-counts').innerText();
  await dialog.getByTestId('svc-snap-send').click();
  await dialog.getByTestId('svc-snap-report').waitFor();
  await dialog.getByTestId('svc-snap-discard').click();
  await dialog.getByTestId('svc-snap-discarded').waitFor();
  await dialog.getByTestId('svc-snap-close').click();
  return counts;
}

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS });
  first = await startMockTracker({ port: 0, name: 'First tracker' });
  second = await startMockTracker({ port: 0, name: 'Second tracker' });
  attacker = await startMockTracker({ port: 0, name: 'Elsewhere' });
  first.setPlan(plan('97901', 3));
  second.setPlan(plan('97902', 2));
  const services = [service('first-tracker', 'First tracker', first, 'SUP-TEST-1'), service('second-tracker', 'Second tracker', second, 'SUP-TEST-3')];
  ({ app, context, close: closeBrowser } = await openPoBoost({
    name: 'services-two', build: { base: mock.url, org: mockOrganization(mock.url, { services, revision: 3 }) }, errors: scriptErrors,
  }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  await openTracker('first', first);
  await openTracker('second', second);
});

after(async () => {
  await closeBrowser?.();
  for (const t of [first, second, attacker]) await t?.close();
  await mock?.close();
});

test('two services: each one\'s plan, review, results and snapshot are its own, and go to it only', async () => {
  // The second tracker's plan: its name, its PO, its results to it, kept under it.
  await offer('second', 'trk-send-plan');
  const review = app.getByTestId('review-dialog');
  assert.match(await review.getByTestId('rv-source').innerText(), /^From Second tracker · read live at /);
  assert.deepEqual(await review.getByTestId('rv-line').evaluateAll((els) => els.map((e) => e.dataset.ref)), ['rp_97902']);
  assert.equal(await review.getByTestId('rv-send-next').innerText(), 'Send results to Second tracker');
  assert.equal(await receive(), 'sent');
  assert.equal(posted(second, '/api/po-boost/receipts').length, 1);
  assert.equal(posted(first, '/api/po-boost/receipts').length, 0, 'nothing to the first');
  assert.equal(first.callsTo('/api/po-boost/manifest').length, 0, 'the first one\'s options never read for the second');
  const outbox = await app.evaluate(async () => (await chrome.storage.local.get('serviceOutbox')).serviceOutbox);
  assert.deepEqual(outbox.map((e) => [e.service, e.body.poNumber, e.status]), [['second-tracker', '97902', 'sent']]);
  await pages.second.waitForFunction(() => /^done:1 receipt · 2 days$/.test(document.body.dataset.result || ''));
  assert.equal(await app.evaluate(async () => (await chrome.storage.local.get('companionPlan')).companionPlan?.service), 'second-tracker');

  // The first one's: to it.
  await offer('first', 'trk-send-plan');
  assert.match(await review.getByTestId('rv-source').innerText(), /^From First tracker · /);
  assert.equal(await receive(), 'sent');
  assert.deepEqual([posted(first, '/api/po-boost/receipts').length, posted(second, '/api/po-boost/receipts').length], [1, 1]);

  // Snapshots: each with its own scope, to it only.
  await offer('second', 'trk-send-snapshot');
  assert.match(await snapshot(), /^1 PO · 1 line/);
  const toSecond = posted(second, '/api/talentia/snapshots')[0].body;
  assert.match(toSecond, /"poNumber": "97902"/);
  assert.equal(toSecond.includes('"poNumber": "97901"'), false, 'the first one\'s scope never sent to the second');
  assert.match(toSecond, /"suppliers": \[\s*"SUP-TEST-3"\s*\]/);
  await offer('first', 'trk-send-snapshot');
  await snapshot();
  const toFirst = posted(first, '/api/talentia/snapshots')[0].body;
  assert.match(toFirst, /"poNumber": "97901"/);
  assert.equal(toFirst.includes('"poNumber": "97902"'), false);
  assert.equal(posted(second, '/api/talentia/snapshots').length, 1);
  assert.deepEqual(scriptErrors, []);
});

test('a <base> the service\'s page adds: PO Boost\'s requests still go to the service, never elsewhere', async () => {
  const page = pages.first;
  await page.bringToFront();
  await page.evaluate((href) => {
    const base = document.createElement('base');
    base.href = href;
    document.head.prepend(base);
  }, `${attacker.origin}/`);
  assert.equal(await page.evaluate(() => document.baseURI), `${attacker.origin}/`);
  first.setPlan(plan('97903', 2));
  const receipts = posted(first, '/api/po-boost/receipts').length;
  const snapshots = posted(first, '/api/talentia/snapshots').length;
  await offer('first', 'trk-send-plan');
  assert.equal(await receive(), 'sent');
  await offer('first', 'trk-send-snapshot');
  await snapshot();
  assert.equal(posted(first, '/api/po-boost/receipts').length, receipts + 1, 'the results to the service');
  assert.equal(posted(first, '/api/talentia/snapshots').length, snapshots + 1, 'the snapshot to the service');
  assert.deepEqual(attacker.state.calls.map((c) => c.path), [], 'nothing reached the other origin');
  assert.deepEqual(scriptErrors, []);
});

test('a 304 from one service never opens another\'s plan: re-read once, then refused; its own ETag only for its own plan; a plan of no known service is asked', async () => {
  const planGets = (tracker) => tracker.callsTo('/api/po-boost/receipt-plan').filter((c) => c.method === 'GET');
  const stored = () => app.evaluate(async () => (await chrome.storage.local.get('companionPlan')).companionPlan);
  const outboxOf = (id) => app.evaluate(async (sid) => ((await chrome.storage.local.get('serviceOutbox')).serviceOutbox || []).filter((e) => e.service === sid).length, id);
  // Fresh tabs (five offers a minute per tab).
  for (const [key, tracker] of [['first', first], ['second', second]]) {
    await pages[key].close();
    await openTracker(key, tracker);
  }
  // The second tracker's plan kept.
  second.setPlan(plan('97902', 1));
  await offer('second', 'trk-send-plan');
  await app.getByTestId('review-dialog').getByTestId('rv-cancel').click();
  assert.equal((await stored()).service, 'second-tracker');
  // The first answers 304 to anything: no ETag of its own was sent, so it is read again in full, once, then refused.
  first.setScenario({ notModified: true });
  const before = planGets(first).length;
  const queued = await outboxOf('first-tracker');
  await pages.first.bringToFront();
  await pages.first.getByTestId('trk-send-plan').click();
  const fail = app.getByTestId('svc-fail');
  await fail.waitFor({ timeout: 20000 });
  assert.match(await fail.getByTestId('svc-problem').innerText(), /First tracker did not send its plan: try again from its page\./);
  const gets = planGets(first).slice(before);
  assert.deepEqual(gets.map((c) => c.headers['if-none-match'] ?? null), [null, null], 'read again once, never with another plan\'s ETag');
  await fail.getByTestId('svc-fail-close').click();
  assert.equal(await app.getByTestId('review-dialog').count(), 0, 'the second one\'s plan never reviewed as the first one\'s');
  assert.equal(await outboxOf('first-tracker'), queued, 'nothing queued for the first');
  assert.equal((await stored()).service, 'second-tracker');
  await pages.first.waitForFunction(() => document.body.dataset.result === 'failed:');
  // Its own plan, then its 304 with its own ETag: that plan reviewed.
  first.setScenario({ notModified: false });
  first.setPlan(plan('97903', 1));
  await offer('first', 'trk-send-plan');
  await app.getByTestId('review-dialog').getByTestId('rv-cancel').click();
  const etag = first.state.planEtag;
  await offer('first', 'trk-send-plan');
  assert.equal(planGets(first).at(-1).headers['if-none-match'], etag);
  assert.match(await app.getByTestId('review-dialog').getByTestId('rv-source').innerText(), /^From First tracker · /);
  await app.getByTestId('review-dialog').getByTestId('rv-cancel').click();
  // A plan from a file (whose plan: asked, two services may send one): no ETag kept any more.
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('plan-file-input').setInputFiles([{ name: 'plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(plan('97903', 1))) }]);
  const pick = app.getByTestId('svc-pick');
  await pick.waitFor();
  assert.deepEqual(await pick.getByTestId('svc-pick-item').evaluateAll((els) => els.map((e) => e.dataset.id)), ['first-tracker', 'second-tracker']);
  await pick.locator('[data-testid="svc-pick-item"][data-id="first-tracker"]').click();
  await app.getByTestId('review-dialog').getByTestId('rv-review').waitFor({ timeout: 40000 });
  await app.getByTestId('review-dialog').getByTestId('rv-cancel').click();
  assert.equal((await stored()).service, 'first-tracker');
  await offer('first', 'trk-send-plan');
  assert.equal(planGets(first).at(-1).headers['if-none-match'] ?? null, null, 'the ETag cleared by the file');
  await app.getByTestId('review-dialog').getByTestId('rv-cancel').click();
  // A plan kept before 1.75.1 (no service): asked whose it is, None possible; then reviewed sending nothing.
  await app.evaluate(async () => {
    const { companionPlan } = await chrome.storage.local.get('companionPlan');
    delete companionPlan.service;
    await chrome.storage.local.set({ companionPlan });
  });
  await until(async () => (await stored()).service === undefined);
  await app.getByTestId('plan-review').click();
  await pick.waitFor();
  assert.deepEqual(await pick.getByTestId('svc-pick-item').evaluateAll((els) => els.map((e) => e.dataset.id)), ['first-tracker', 'second-tracker']);
  await pick.getByTestId('svc-pick-none').click();
  const review = app.getByTestId('review-dialog');
  await review.getByTestId('rv-review').waitFor({ timeout: 40000 });
  assert.equal(await review.getByTestId('rv-send-next').count(), 0, 'a plan of no service: its results go nowhere');
  assert.equal((await stored()).service, '');
  await review.getByTestId('rv-cancel').click();
  assert.deepEqual(scriptErrors, []);
});
