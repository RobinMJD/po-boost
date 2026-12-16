// End-to-end test of POs received automatically (1.78, lib/auto-receipt.js): Talentia's own flag `isReceptionManuelle`
// off (set by the PO's nature) means Talentia receives the PO itself when the supplier's invoice comes in. PO Boost never
// offers to receive, lock or cancel such a PO, never counts it among the receipts to do, says why on its page, its pace
// and its Close PO, and tells it at creation. Against the local Talentia mock (signed in), in Chrome for Testing; made-up POs.
// Run: node --test --test-concurrency=1 tests/e2e/auto-receipt.e2e.test.mjs   (from po-boost/dev). Screenshots go to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { openPoBoost, until } from '../helpers/e2e.mjs';
import { todayIso } from '../../../extension/lib/format.js';

let mock;
let app;
let closeBrowser;
const scriptErrors = [];
const shots = process.env.E2E_SHOTS;
const shot = async (name) => {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await app.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  await app.screenshot({ path: path.join(shots, `${name}.png`) });
};

const daysAgo = (n) => todayIso(new Date(Date.now() - n * 864e5));
const po = (n, fields) => ({
  numeroEngagement: n, fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'NORTHWIND IT', dateEngagement: daysAgo(120), dateValidation: daysAgo(118), isSolde: 'false', ...fields,
});
const AUTO = { fkNature: 'LOYER', isReceptionManuelle: 'false', receptionBy: 'SYSTEM' };
const ORDERS = [
  // Received automatically, a quarter invoiced and received so far, nothing this month.
  po('97901', { ...AUTO, libelle: 'Maintenance 2027 - accounting software', statusEngagement: '2', montantEngage: 12000, montantReception: 3000, montantFacture: 3000,
    dateReception: daysAgo(40), receipts: [{ amount: 3000, date: daysAgo(40), by: 'SYSTEM' }], invoices: [{ number: 'INV-0901', date: daysAgo(40), amount: 3000, receipt: 1, link: null }],
    lines: [{ libelle: 'Software maintenance - quarters', quantite: 4, prixUnitaire: 3000, montantHT: 12000, montantReceptionne: 3000, quantiteReceptionne: 1 }] }),
  // Received by hand: due this month.
  po('97902', { libelle: 'Penetration test - intranet', statusEngagement: '2', montantEngage: 5000, montantReception: 0, montantFacture: 0,
    lines: [{ libelle: 'Penetration test - days', quantite: 5, prixUnitaire: 1000, montantHT: 5000 }] }),
  // Received automatically in full, its invoice not booked yet.
  po('97903', { ...AUTO, libelle: 'Subscription 2026 - monitoring service', statusEngagement: '3', valueSatut: 'Réceptionné', montantEngage: 6000, montantReception: 6000,
    montantFacture: 0, dateReception: daysAgo(10), receipts: [{ amount: 6000, date: daysAgo(10), by: 'SYSTEM' }],
    lines: [{ libelle: 'Monitoring service - yearly subscription', quantite: 1, prixUnitaire: 6000, montantHT: 6000, montantReceptionne: 6000, quantiteReceptionne: 1 }] }),
];
const row = (n) => app.getByTestId('talentia-table').locator(`tr[data-po="${n}"]`);
const shown = () => app.getByTestId('talentia-table').locator('tr[data-po]').evaluateAll((trs) => trs.map((tr) => tr.dataset.po));

async function openPo(n) {
  await app.getByTestId('po-details').waitFor({ state: 'detached', timeout: 20000 });
  await row(n).getByTestId('po-open').click();
  const page = app.getByTestId('po-details');
  await page.waitFor();
  await page.getByTestId('po-lines-table').waitFor({ state: 'attached', timeout: 30000 });
  return page;
}
// A combobox's choice, as the user makes it.
async function pick(testId, query, code) {
  const box = app.getByTestId(testId);
  const selected = box.getByTestId(`${testId}-selected`);
  if (await selected.count()) await selected.click();
  const input = box.getByTestId(`${testId}-input`);
  await input.click();
  if (query) await input.fill(query);
  const option = box.locator(`.combo-opt[data-code="${code}"]`);
  await option.waitFor({ timeout: 15000 });
  await option.click();
  await selected.waitFor();
}
async function closePo(page) {
  await page.getByTestId('po-details-close').click();
  await page.waitFor({ state: 'detached' });
}

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS });
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'auto-receipt', build: { base: mock.url }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await row('97901').waitFor({ timeout: 30000 });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('the lists: said received automatically, never to receive this month, nor in Receive this month; a filter in All and Closed', async () => {
  assert.match(await row('97901').innerText(), /Received automatically/);
  assert.equal(await row('97901').getByTestId('receipt-open').count(), 0, 'no Receive on its row');
  await app.getByTestId('quick-due').click();
  await row('97902').waitFor();
  assert.deepEqual(await shown(), ['97902'], 'To receive this month: the one received by hand only');
  await app.getByTestId('orders-receive-month').click();
  const batch = app.getByTestId('batch-dialog');
  await batch.getByTestId('rb-card').first().waitFor({ timeout: 30000 });
  assert.deepEqual(await batch.getByTestId('rb-card').evaluateAll((els) => els.map((e) => e.dataset.po)), ['97902']);
  await batch.getByTestId('rb-cancel').click();
  await batch.waitFor({ state: 'detached' });
  await app.getByTestId('quick-due').click();
  // All: not among To receive; its own filter.
  await app.getByTestId('stage-all').click();
  await row('97901').waitFor({ timeout: 30000 });
  await app.getByTestId('quick-toReceive').click();
  await until(async () => (await row('97901').count()) === 0, { what: 'not To receive' });
  assert.equal(await row('97902').count(), 1);
  await app.getByTestId('quick-auto').click();
  await row('97903').waitFor();
  assert.deepEqual((await shown()).sort(), ['97901', '97903']);
  await app.getByTestId('quick-auto').click();
  await app.getByTestId('stage-closed').click();
  await row('97903').waitFor({ timeout: 30000 });
  await app.getByTestId('quick-auto').click();
  assert.deepEqual(await shown(), ['97903']);
  await app.getByTestId('quick-auto').click();
  assert.deepEqual(scriptErrors, []);
});

test('its page: the badge and why, no Receive, lock nor cancel; its pace and its receipts "by Talentia"', async () => {
  await app.getByTestId('stage-active').click();
  await row('97901').waitFor({ timeout: 30000 });
  const page = await openPo('97901');
  const note = page.getByTestId('po-auto-note');
  await note.waitFor();
  assert.match(await note.innerText(), /Received automatically[\s\S]*Talentia receives this PO itself when the supplier's invoice comes in/);
  assert.deepEqual(await note.getByTestId('guide-help').evaluate((a) => [a.dataset.chapter, a.dataset.section, a.target]), ['receiving', 'auto', '_blank']);
  for (const id of ['po-receive', 'po-receive-more']) assert.equal(await page.getByTestId(id).count(), 0, id);
  await page.getByTestId('pace-why').waitFor({ timeout: 20000 });
  assert.match(await page.getByTestId('pace-why').innerText(), /Received automatically on invoice/);
  assert.doesNotMatch(await page.getByTestId('po-received').innerText(), /less than expected|Behind/);
  await shot('v178-auto-badge');
  await page.getByTestId('pd-tab-receipts').click();
  const receipts = page.getByTestId('po-receipts');
  await receipts.getByTestId('rh-row').first().waitFor({ timeout: 30000 });
  assert.equal(await receipts.getByTestId('rh-cancel').count(), 0, 'never cancelled by hand');
  assert.equal(await receipts.getByTestId('rh-auto').count(), 1);
  assert.equal(await receipts.getByTestId('rh-by-talentia').first().innerText(), 'by Talentia');
  await closePo(page);
  assert.deepEqual(scriptErrors, []);
});

test('Close PO: received automatically but not invoiced yet, worded for it', async () => {
  await app.getByTestId('stage-closed').click();
  await row('97903').waitFor({ timeout: 30000 });
  const page = await openPo('97903');
  await page.getByTestId('po-solder').click();
  const dialog = app.getByTestId('close-po-dialog');
  await dialog.getByTestId('close-po-blocked').waitFor({ timeout: 20000 });
  assert.equal(await dialog.getByTestId('close-po-auto').innerText(), "Received automatically, but the invoice isn't in yet: close only once it is booked.");
  await dialog.getByTestId('close-po-cancel').click();
  await dialog.waitFor({ state: 'detached' });
  await closePo(page);
  assert.deepEqual(scriptErrors, []);
});

test('Team: not among the receipts to do', async () => {
  await app.getByTestId('nav-team').click();
  await app.getByTestId('team-panel-month').waitFor({ timeout: 30000 });
  await app.getByTestId('team-scope-all').click();
  await until(async () => (await app.getByTestId('team-kpi-todo').getAttribute('data-count')) === '1', { what: 'one receipt to do', timeout: 30000 });
  await app.getByTestId('team-kpi-todo').click();
  const drill = app.getByTestId('team-drill');
  await drill.waitFor();
  assert.deepEqual(await drill.getByTestId('team-drill-row').evaluateAll((trs) => trs.map((tr) => tr.dataset.po)), ['97902']);
  await drill.getByTestId('team-drill-close').click();
  assert.deepEqual(scriptErrors, []);
});

test('a new PO: its nature says how it will be received', async () => {
  await app.getByTestId('nav-new').click();
  const search = app.getByTestId('start-search');
  await search.waitFor();
  await search.press('Enter');
  await app.waitForFunction(() => location.hash === '#new?step=supplier');
  await app.getByTestId('wizard-step-order').click();
  await app.waitForFunction(() => location.hash === '#new?step=order');
  await app.getByTestId('description').fill('Maintenance 2027 - ticketing tool');
  await pick('department', 'entity', 'TEST-ENTITY');
  await pick('nature', '', 'LOYER');
  const mode = app.getByTestId('np-receipt-mode');
  await until(async () => (await mode.count()) === 1 && (await mode.getAttribute('data-mode')) === 'auto', { what: 'automatic receipt said' });
  assert.equal(await mode.innerText(), "This PO will be received automatically when the supplier's invoice arrives: no monthly receipts. Use it for subscriptions, maintenance or services paid in advance.");
  await shot('v178-auto-newpo');
  await pick('nature', '', 'AUTRE');
  await until(async () => (await mode.getAttribute('data-mode')) === 'manual', { what: 'manual receipt said' });
  assert.equal(await mode.innerText(), 'You will receive this PO yourself each month as the work is done.');
  assert.deepEqual(scriptErrors, []);
});
