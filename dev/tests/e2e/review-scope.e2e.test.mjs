// End-to-end test of whose POs a receipt plan's review offers (1.86): under Mine, only the user's (theirs, managed, and the
// colleagues' they cover, tagged and unticked), other people's items counted apart and never read; under Everyone's, other
// people's POs tagged "Not yours", unticked, and said again before anything is entered. The list marks them too. Against the
// local Talentia mock (signed in), in Chrome for Testing; made-up POs dated from today.
// Run: node --test --test-concurrency=1 tests/e2e/review-scope.e2e.test.mjs   (from po-boost/dev).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { openPoBoost, localDay, localMonth, planGeneratedAt } from '../helpers/e2e.mjs';

let mock;
let app;
let closeBrowser;
const scriptErrors = [];

const now = new Date();
const month = localMonth(now);
const lastMonthDay = localDay(new Date(now.getFullYear(), now.getMonth(), 0));
const SERVICE = {
  id: 'example-tracker', name: { en: 'Example tracker', fr: 'Suivi exemple' }, origin: 'https://tracker.example.com', manifest: '/api/po-boost/v1/manifest',
  channel: 'companion/1', auth: 'session', features: { receivePlan: 'allow', sendReceipts: 'allow', peopleNames: 'allow' }, scope: { companies: ['999001'], suppliers: ['SUP-TEST-1'] },
};
const colleague = (code) => ({ fkDemandeur: code, createdBy: code.toUpperCase(), fkEmetteur: code });
const approved = (n, fields) => ({ numeroEngagement: n, libelle: `Plan ${n}`, statusEngagement: '2', fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'ACME CONSULTING', dateEngagement: lastMonthDay, ...fields });
const dayLine = (libelle, q) => ({ libelle, quantite: q, prixUnitaire: 800, fkUniteOeuvre: 'J' });
const ORDERS = [
  approved('97601', { montantEngage: 8000, lines: [dayLine('Engineer - days', 10)] }),
  approved('97640', { ...colleague('colleague.a'), montantEngage: 8000, lines: [dayLine('Tester - days', 10)] }),
  approved('97650', { ...colleague('colleague.b'), montantEngage: 8000, lines: [dayLine('Designer - days', 10)] }),
];
const lineOf = (po) => String(mock.state.orders.find((o) => o.raw.numeroEngagement === po).lines[0].id);
const planFile = () => {
  const item = (ref, po, q) => ({ ref, revision: 1, status: 'approved', company: '999001', poNumber: po, lineId: lineOf(po), unit: 'day', quantity: q, lineReceivedAtPlan: 0 });
  return { schema: 'companion.receipt-plan', version: 1, month, generatedAt: planGeneratedAt(), items: [item('rp_a', '97601', 4), item('rp_b', '97640', 5), item('rp_c', '97650', 6)] };
};

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS });
  ({ app, close: closeBrowser } = await openPoBoost({
    name: 'review-scope', build: { base: mock.url, org: mockOrganization(mock.url, { services: [SERVICE], revision: 4, receipts: { yearEndDay: 0 } }) }, errors: scriptErrors,
  }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

const review = () => app.getByTestId('review-dialog');
const poBox = (po) => review().locator(`[data-testid="rv-po"][data-po="${po}"]`);
const close = async () => {
  await app.keyboard.press('Escape');
  await review().waitFor({ state: 'detached' });
};
const openReview = async () => {
  await app.getByTestId('plan-review').click();
  await review().getByTestId('rv-review').waitFor({ timeout: 30000 });
};

test('Mine: the review offers only the user\'s POs; other people\'s plan items are counted apart, never proposed', async () => {
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('scope-mine').click();
  const table = app.getByTestId('talentia-table');
  await table.locator('tr[data-po="97601"]').waitFor({ timeout: 30000 });
  assert.equal(await table.locator('tr[data-po="97650"]').count(), 0);
  await app.getByTestId('plan-file-input').setInputFiles([{ name: 'plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(planFile())) }]);
  await review().getByTestId('rv-review').waitFor({ timeout: 30000 });
  assert.equal(await poBox('97601').count(), 1);
  assert.equal(await poBox('97640').count(), 0, 'a colleague not covered: not proposed under Mine');
  assert.equal(await poBox('97650').count(), 0);
  assert.equal(await review().getByTestId('rv-whose').count(), 0);
  assert.equal(await review().getByTestId('rv-not-mine').count(), 0);
  assert.match(await review().getByTestId('rv-others').innerText(), /2 items on other people’s POs \(2 POs\), not shown under Mine\. Switch Purchase orders to Everyone’s/);
  assert.equal(await review().getByTestId('rv-not-found').count(), 0, 'not "not found": they are found, only not the user\'s');
  await close();
  // The banner counts what Mine offers, the rest apart.
  assert.match(await app.getByTestId('plan-counts').innerText(), /^1 approved$/);
  assert.match(await app.getByTestId('plan-others').innerText(), /\+ 2 on others’ POs/);
  assert.deepEqual(scriptErrors, []);
});

test('Mine, covering a colleague: their PO is offered, tagged Covering and unticked', async () => {
  await app.getByTestId('orders-cover').click();
  await app.locator('[data-testid="cover-item"][data-code="colleague.a"]').click();
  await app.keyboard.press('Escape');
  const table = app.getByTestId('talentia-table');
  await table.locator('tr[data-po="97640"]').waitFor({ timeout: 20000 });
  assert.equal(await table.locator('tr[data-po="97640"]').getAttribute('data-whose'), 'covering');
  assert.equal(await table.locator('tr[data-po="97640"]').getByTestId('not-mine-tag').count(), 0);
  await openReview();
  const theirs = poBox('97640');
  assert.equal(await theirs.getAttribute('data-whose'), 'covering');
  assert.match(await theirs.getByTestId('rv-whose').innerText(), /Covering · /);
  assert.equal(await theirs.getByTestId('rv-line-check').isChecked(), false, 'a covered colleague\'s lines start unticked');
  assert.equal(await poBox('97601').getByTestId('rv-line-check').isChecked(), true);
  assert.equal(await poBox('97650').count(), 0);
  assert.match(await review().getByTestId('rv-not-mine').innerText(), /One PO below is not yours/);
  assert.match(await review().getByTestId('rv-others').innerText(), /1 item on other people’s POs \(1 PO\)/);
  await close();
  // Back to no one covered.
  await app.getByTestId('orders-cover').click();
  await app.locator('[data-testid="cover-item"][data-code="colleague.a"]').click();
  await app.keyboard.press('Escape');
  await table.locator('tr[data-po="97640"]').waitFor({ state: 'detached', timeout: 20000 });
});

test('Everyone\'s: other people\'s POs are offered, tagged "Not yours", unticked, and said again before entering', async () => {
  await app.getByTestId('scope-all').click();
  const table = app.getByTestId('talentia-table');
  await table.locator('tr[data-po="97650"]').waitFor({ timeout: 30000 });
  // The list marks them too.
  const row = table.locator('tr[data-po="97650"]');
  assert.equal(await row.getAttribute('data-whose'), 'other');
  assert.match(await row.getByTestId('not-mine-tag').innerText(), /Not yours/);
  assert.equal(await table.locator('tr[data-po="97601"]').getAttribute('data-whose'), null);
  assert.equal(await table.locator('tr[data-po="97601"]').getByTestId('not-mine-tag').count(), 0);
  assert.equal(await app.getByTestId('plan-others').count(), 0);
  assert.match(await app.getByTestId('plan-counts').innerText(), /^3 approved$/);
  await openReview();
  for (const po of ['97640', '97650']) {
    const box = poBox(po);
    assert.equal(await box.getAttribute('data-whose'), 'other');
    assert.match(await box.getByTestId('rv-whose').innerText(), /Not yours · /);
    assert.equal(await box.getByTestId('rv-line-check').isChecked(), false, `${po}: unticked`);
  }
  assert.equal(await poBox('97601').getByTestId('rv-whose').count(), 0);
  assert.match(await review().getByTestId('rv-chip-not-mine').innerText(), /2 POs not yours/);
  assert.match(await review().getByTestId('rv-not-mine').innerText(), /2 POs below are not yours/);
  assert.equal(await review().getByTestId('rv-others').count(), 0);
  // Ticked on purpose: the confirmation says so, then going back changes nothing.
  await poBox('97650').getByTestId('rv-line-check').check();
  await review().getByTestId('rv-receive').click();
  const warn = app.getByTestId('rv-confirm-not-mine');
  await warn.waitFor();
  assert.match(await warn.innerText(), /You are receiving on a PO that is not yours: 97650\./);
  await app.getByRole('button', { name: /Back/ }).click();
  await warn.waitFor({ state: 'detached' });
  await close();
  assert.deepEqual(scriptErrors, []);
});
