// End-to-end test of a closed month received anyway (1.90): the service refuses the plan because its month is closed and
// lets the user go on; "Continue anyway" (its popup after 2 s) warns first, asks the plan again with
// acknowledgeClosedPeriod=true, and the review warns throughout, receipt sent included. Not overridable, an older service
// (no fields) or a month not open yet: Close only, as before. A 304 (the same ETag) warns too. Talentia refusing the
// receipt is said plainly, never tried again. Closing the review forgets it: the next plan is refused again.
// Against the local Talentia mock and the mock tracker, in Chrome for Testing; made-up POs dated from today.
// Run: node --test --test-concurrency=1 tests/e2e/closed-month.e2e.test.mjs   (from po-boost/dev).
// E2E_SHOTS=<folder>: screenshots of the refusal, its popup and the review's warning, in English and French.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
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
const shots = process.env.E2E_SHOTS;
const shot = async (name) => {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await app.screenshot({ path: path.join(shots, `${name}.png`) });
};

const now = new Date();
const month = localMonth(now);
const closedOn = `${month}-01`;
const lastDay = localDay(new Date(now.getFullYear(), now.getMonth() + 1, 0));
const lastMonthDay = localDay(new Date(now.getFullYear(), now.getMonth(), 0));
const nextMonth = localMonth(new Date(now.getFullYear(), now.getMonth() + 1, 1));
const WARNING = {
  en: `This period is theoretically over (closed on ${closedOn}). The receipt may fail if Finance has already closed this period in Talentia.`,
  fr: `Cette période est théoriquement terminée (clôturée le ${closedOn}). La réception peut échouer si la Finance a déjà clôturé cette période dans Talentia.`,
};
// 10 days at 900 each, 4 received (the plan knows them): 2 more ready.
const order = (n) => ({ numeroEngagement: n, libelle: `Tracked ${n}`, statusEngagement: '2', fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'ACME', dateEngagement: lastMonthDay,
  montantEngage: 9000, montantReception: 3600, dateReception: lastMonthDay, receptionBy: 'jdoe',
  lines: [{ libelle: 'Analyst - days', quantite: 10, prixUnitaire: 900, fkUniteOeuvre: 'J', montantReceptionne: 3600, quantiteReceptionne: 4 }] });
const ORDERS = ['97801', '97802', '97803', '97804'].map(order);
const lineOf = (po) => String(mock.state.orders.find((o) => o.raw.numeroEngagement === po).lines[0].id);
const plan = (items, { m = month, closesOn = closedOn, ago = 240 } = {}) => ({ schema: 'companion.receipt-plan', version: 1, month: m, generatedAt: planGeneratedAt(ago), closesOn, items });
const item = (ref, po, quantity = 2) => ({ ref, revision: 1, status: 'approved', company: '999001', poNumber: po, lineId: lineOf(po), unit: 'day', quantity, lineReceivedAtPlan: 4 });

async function openTracker() {
  if (page && !page.isClosed()) await page.close();
  page = await context.newPage();
  page.on('pageerror', (err) => scriptErrors.push(`tracker pageerror: ${err.message}`));
  await page.goto(`${tracker.origin}/sign-in?to=${encodeURIComponent('/po-boost')}`);
  await page.waitForFunction(() => !!document.body.dataset.poBoost, null, { timeout: 15000 });
  return page;
}
const planCalls = () => tracker.callsTo('/api/po-boost/receipt-plan').filter((c) => c.method === 'GET');
const receiptPosts = () => tracker.callsTo('/api/po-boost/receipts').filter((c) => c.method === 'POST');
const talentiaWrites = () => mock.state.requests.filter((r) => /tableENRDE\.action/.test(r.path) && r.method === 'POST').length;
const refusal = () => app.getByTestId('svc-fail');
const review = () => app.getByTestId('review-dialog');

// The plan sent from the tracker's page: refused, its dialog in PO Boost.
async function sendRefused() {
  await openTracker();
  await page.getByTestId('trk-send-plan').click();
  await app.bringToFront();
  await refusal().getByTestId('svc-problem').waitFor({ timeout: 30000 });
}
// Continue anyway, then Continue: the review.
async function continueAnyway() {
  await refusal().getByTestId('svc-continue-anyway').click();
  await refusal().getByTestId('svc-closed-warning').waitFor();
  await refusal().getByTestId('svc-closed-go').click();
  await review().getByTestId('rv-review').waitFor({ timeout: 40000 });
}
async function closeReview() {
  const done = review().getByTestId('rv-done-close');
  if (await done.count()) await done.click();
  else await review().getByTestId('rv-cancel').click();
  await review().waitFor({ state: 'detached' });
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
    name: 'closed-month', build: { base: mock.url, org: mockOrganization(mock.url, { services: [SERVICE], revision: 7 }) }, errors: scriptErrors,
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
  await app.getByTestId('nav-home').click();
});

after(async () => {
  await closeBrowser?.();
  await tracker?.close();
  await mock?.close();
});

test('closed and overridable: Continue anyway (its popup after 2 s), the warning, the flag sent, the review and the receipt warned throughout; closed, refused again', async () => {
  tracker.setPlan(plan([item('cm_1', '97801')]));
  tracker.setScenario({ closedPeriod: { closedOn } });
  await sendRefused();
  assert.match(await refusal().getByTestId('svc-problem').innerText(), /Example tracker says: The receipts of this month are closed\./);
  const anyway = refusal().getByTestId('svc-continue-anyway');
  assert.equal(await anyway.innerText(), 'Continue anyway');
  assert.equal(await refusal().getByTestId('svc-fail-close').innerText(), 'Close');
  assert.equal(planCalls().filter((c) => c.path.includes('acknowledgeClosedPeriod')).length, 0, 'not asked before the user chose');
  await shot('closed-1-refusal-en');
  // Its popup: not at the usual 300 ms, after 2 s.
  await anyway.hover();
  const tip = app.getByTestId('tooltip');
  await app.waitForTimeout(900);
  assert.equal(await tip.isVisible(), false, 'not at once: a quick click is never in its way');
  await tip.waitFor({ state: 'visible', timeout: 4000 });
  assert.match(await tip.innerText(), /Continue anyway/);
  assert.match(await tip.innerText(), new RegExp(`closed on ${closedOn}`));
  await shot('closed-2-popup-en');
  await continueAnyway();
  const asked = planCalls().filter((c) => c.path.includes('acknowledgeClosedPeriod=true'));
  assert.equal(asked.length, 1, 'asked again once, with the flag');
  assert.match(asked[0].path, new RegExp(`month=${month}`));
  assert.equal(await review().getByTestId('rv-closed-warning').innerText(), WARNING.en);
  assert.equal(await review().locator('[data-testid="rv-line"][data-ref="cm_1"]').getAttribute('data-state'), 'ready');
  await shot('closed-3-review-en');
  // Never kept in this browser: for this review only.
  const stored = await app.evaluate(async () => (await chrome.storage.local.get('companionPlan')).companionPlan || null);
  assert.equal(stored?.override, undefined);
  // Received as usual, the warning on the confirmation and while it is sent.
  const writes = talentiaWrites();
  await review().getByTestId('rv-receive').click();
  assert.match(await app.locator('.modal', { has: app.getByTestId('confirm-ok') }).last().innerText(), /theoretically over/);
  await app.getByTestId('confirm-ok').click();
  await review().getByTestId('rv-done').waitFor({ timeout: 60000 });
  assert.equal(await review().getByTestId('rv-closed-warning').innerText(), WARNING.en, 'kept once sent');
  assert.equal(await review().locator('[data-testid="rv-result"][data-ref="cm_1"]').getAttribute('data-outcome'), 'received');
  assert.equal(talentiaWrites(), writes + 1);
  // The receipt sent to the service as always: nothing more in it.
  await until(async () => receiptPosts().length === 1, { what: 'the receipt sent to the service' });
  const sent = JSON.parse(receiptPosts()[0].body);
  assert.deepEqual([sent.schema, sent.version, 'override' in sent, 'acknowledgeClosedPeriod' in sent], ['companion.receipt', 1, false, false]);
  await closeReview();
  // Closed: forgotten, the next plan is refused again (never asked with the flag by itself).
  const flagged = planCalls().filter((c) => c.path.includes('acknowledgeClosedPeriod')).length;
  await sendRefused();
  assert.equal(await refusal().getByTestId('svc-continue-anyway').count(), 1);
  await refusal().getByTestId('svc-fail-close').click();
  await refusal().waitFor({ state: 'detached' });
  assert.equal(planCalls().filter((c) => c.path.includes('acknowledgeClosedPeriod')).length, flagged);
  assert.deepEqual(scriptErrors, []);
});

test('no way around it: not overridable, an older service without the fields, a month not open yet', async () => {
  tracker.setPlan(plan([item('cm_2', '97802')]));
  const flagged = planCalls().filter((c) => c.path.includes('acknowledgeClosedPeriod=true')).length;
  for (const closedPeriod of [{ closedOn, overridable: false }, { closedOn, legacy: true }]) {
    tracker.setScenario({ closedPeriod });
    await sendRefused();
    assert.match(await refusal().getByTestId('svc-problem').innerText(), /closed/);
    assert.equal(await refusal().getByTestId('svc-continue-anyway').count(), 0, JSON.stringify(closedPeriod));
    await refusal().getByTestId('svc-fail-close').click();
    await refusal().waitFor({ state: 'detached' });
  }
  // Next month offered by the page (not open yet): refused even with a closed month the user could override.
  tracker.setPlan(plan([item('cm_2', '97802')], { m: nextMonth, closesOn: `${nextMonth}-16` }));
  tracker.setScenario({ closedPeriod: { closedOn } });
  await openTracker();
  tracker.setPlan(plan([item('cm_2', '97802')]));
  await page.getByTestId('trk-send-plan').click();
  await app.bringToFront();
  await refusal().getByTestId('svc-problem').waitFor({ timeout: 30000 });
  assert.equal(await refusal().getByTestId('svc-continue-anyway').count(), 0);
  await refusal().getByTestId('svc-fail-close').click();
  await refusal().waitFor({ state: 'detached' });
  assert.equal(planCalls().filter((c) => c.path.includes('acknowledgeClosedPeriod=true')).length, flagged, 'never asked with the flag');
  assert.deepEqual(scriptErrors, []);
});

test('the plan already kept (304, the same ETag): warned too', async () => {
  tracker.setScenario({ closedPeriod: null });
  tracker.setPlan(plan([item('cm_3', '97803')], { closesOn: lastDay }));
  await openTracker();
  await page.getByTestId('trk-send-plan').click();
  await app.bringToFront();
  await review().getByTestId('rv-review').waitFor({ timeout: 40000 });
  assert.equal(await review().getByTestId('rv-closed-warning').count(), 0, 'an open month: no warning');
  await closeReview();
  // The month closes since: refused; Continue anyway answered 304 (the plan kept is the month's).
  tracker.setScenario({ closedPeriod: { closedOn } });
  await sendRefused();
  await continueAnyway();
  const last = planCalls().at(-1);
  assert.match(last.path, /acknowledgeClosedPeriod=true/);
  assert.ok(last.headers['if-none-match'], 'asked with the ETag kept');
  assert.equal(last.headers['if-none-match'], tracker.state.planEtag, 'answered 304');
  assert.equal(await review().getByTestId('rv-closed-warning').innerText(), WARNING.en);
  await closeReview();
  assert.deepEqual(scriptErrors, []);
});

test('Talentia does not confirm the receipt: said plainly, never tried again', async () => {
  tracker.setPlan(plan([item('cm_4', '97804')]));
  tracker.setScenario({ closedPeriod: { closedOn } });
  await mock.setScenario({ receiptResponse: 'fail' });
  try {
    await sendRefused();
    await continueAnyway();
    const writes = talentiaWrites();
    await review().getByTestId('rv-receive').click();
    await app.getByTestId('confirm-ok').click();
    await review().getByTestId('rv-done').waitFor({ timeout: 60000 });
    const row = review().locator('[data-testid="rv-result"][data-ref="cm_4"]');
    assert.equal(await row.getAttribute('data-outcome'), 'unknown');
    assert.match(await row.innerText(), /Not confirmed: check in Talentia/i);
    assert.equal(await review().getByTestId('rv-closed-warning').innerText(), WARNING.en);
    await app.waitForTimeout(1500);
    assert.equal(talentiaWrites(), writes + 1, 'once, never again by itself');
    assert.equal(mock.state.orders.find((o) => o.raw.numeroEngagement === '97804').raw.montantReception, 3600, 'nothing booked');
    await closeReview();
  } finally {
    await mock.setScenario({ receiptResponse: '200' });
  }
  assert.deepEqual(scriptErrors, []);
});

test('in French: the button, its popup and the warning', async () => {
  tracker.setPlan(plan([item('cm_5', '97802')]));
  tracker.setScenario({ closedPeriod: { closedOn } });
  await app.getByTestId('lang-fr').click();
  try {
    await sendRefused();
    const anyway = refusal().getByTestId('svc-continue-anyway');
    assert.equal(await anyway.innerText(), 'Continuer quand même');
    await shot('closed-1-refusal-fr');
    await anyway.hover();
    await app.getByTestId('tooltip').waitFor({ state: 'visible', timeout: 4000 });
    assert.match(await app.getByTestId('tooltip').innerText(), /Continuer quand même/);
    await shot('closed-2-popup-fr');
    await continueAnyway();
    assert.equal(await review().getByTestId('rv-closed-warning').innerText(), WARNING.fr);
    await shot('closed-3-review-fr');
    await closeReview();
  } finally {
    await app.getByTestId('lang-en').click();
  }
  assert.deepEqual(scriptErrors, []);
});
