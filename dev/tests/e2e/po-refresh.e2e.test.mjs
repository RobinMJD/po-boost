// End-to-end test of a PO's page after a write from it (1.77, views/po-details.js refreshAfterWrite): the PO read again
// from Talentia and its page drawn again in place, saying what was done at its top; "Updating from Talentia…" with the old
// figures greyed while it is read; the list behind it following; not read, the page closed and the user told to open it
// again. Against the local Talentia mock (signed in), in Chrome for Testing; made-up POs.
// Run: node --test --test-concurrency=1 tests/e2e/po-refresh.e2e.test.mjs   (from po-boost/dev). Screenshots go to $E2E_SHOTS.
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
  await app.screenshot({ path: path.join(shots, `${name}.png`) });
};

const daysAgo = (n) => todayIso(new Date(Date.now() - n * 864e5));
// 20 days at 800: 5 received and invoiced, 15 left (made-up figures).
const consultant = (n) => ({
  numeroEngagement: n, fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'NORTHWIND IT', dateEngagement: daysAgo(120), statusEngagement: '2',
  libelle: 'Data engineer - support', montantEngage: 16000, montantReception: 4000, montantFacture: 4000, dateReception: daysAgo(20), receptionBy: 'jdoe',
  receipts: [{ amount: 4000, date: daysAgo(20), by: 'jdoe' }],
  lines: [{ libelle: 'Consultant - days', quantite: 20, prixUnitaire: 800, montantHT: 16000, fkUniteOeuvre: 'J', montantReceptionne: 4000, quantiteReceptionne: 5 }],
});
const ORDERS = [consultant('97821'), consultant('97822')];
const activeRow = (n) => app.getByTestId('talentia-table').locator(`tr[data-po="${n}"]`);

async function openPo(n) {
  await app.getByTestId('po-details').waitFor({ state: 'detached', timeout: 20000 });
  await activeRow(n).getByTestId('po-open').click();
  const page = app.getByTestId('po-details');
  await page.getByTestId('po-lines-table').waitFor({ state: 'attached', timeout: 30000 });
  return page;
}
async function receive(page, quantity) {
  await page.getByTestId('po-receive').click();
  const dialog = app.getByTestId('receipt-dialog');
  await dialog.getByTestId('rd-lines').waitFor({ timeout: 20000 });
  await dialog.getByTestId('rd-qty').fill(quantity);
  await dialog.getByTestId('rd-line-ok').waitFor();
  await dialog.getByTestId('rd-submit').click();
  await app.getByTestId('confirm-ok').click();
  return dialog;
}
// Talentia's answer to the PO's read again, held until released (or failing): its page's state while it waits.
const holdReread = (fail = false) => app.evaluate((fail) => {
  const service = window.__poBoost.service;
  const reread = service.rereadOrder;
  window.__reread = { calls: 0 };
  service.rereadOrder = async function held(...args) {
    window.__reread.calls += 1;
    await new Promise((resolve) => { window.__reread.release = resolve; });
    service.rereadOrder = reread;
    if (fail) throw new Error('Talentia did not answer');
    return reread.apply(this, args);
  };
}, fail);

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS });
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'po-refresh', build: { base: mock.url }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await activeRow('97821').waitFor({ timeout: 30000 });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('received from its page: "Updating from Talentia…" with the old figures greyed, then the same page with the new ones and what was done', async () => {
  const page = await openPo('97821');
  assert.match(await page.getByTestId('po-fact-received').innerText(), /€4,000\.00/);
  const receiptsTab = async () => (await page.getByTestId('pd-tab-receipts').innerText()).replace(/\s+/g, ' ');
  const tabBefore = await receiptsTab();
  await page.evaluate((el) => { el.dataset.same = 'yes'; });
  await holdReread();
  const dialog = await receive(page, '2');
  await dialog.getByTestId('rd-booked').waitFor({ timeout: 20000 });
  // Read again: said so, the figures greyed and never shown as current.
  await until(async () => (await app.evaluate(() => window.__reread.calls)) === 1, { what: 'the PO read again' });
  const updating = page.getByTestId('po-updating');
  assert.equal(await updating.isVisible(), true);
  assert.equal(await updating.innerText(), 'Updating from Talentia…');
  assert.equal(await page.locator('.pd').getAttribute('aria-busy'), 'true');
  assert.match(await page.locator('.pd').getAttribute('class'), /pd-stale/);
  assert.equal(await page.getByTestId('po-write-done').isVisible(), false);
  await dialog.getByTestId('rd-close').click();
  await dialog.waitFor({ state: 'detached' });
  await shot('v177-po-updating');
  await app.evaluate(() => window.__reread.release());
  // The same page, drawn again in place: what was done at its top, its new figures.
  const done = page.getByTestId('po-write-done');
  await done.waitFor({ timeout: 20000 });
  assert.match(await done.innerText(), /^Received 2 J on .+ · 13 J left$/);
  await updating.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.pd').getAttribute('aria-busy'), null);
  assert.doesNotMatch(await page.locator('.pd').getAttribute('class'), /pd-stale/);
  assert.equal(await page.getAttribute('data-same'), 'yes', 'never closed nor opened again');
  await until(async () => /€5,600\.00/.test(await page.getByTestId('po-fact-received').innerText()), { what: 'its new figures' });
  await until(async () => (await receiptsTab()) !== tabBefore, { what: 'its receipts read again' });
  await shot('v177-po-refreshed');
  // The list behind it follows.
  await until(async () => /5,600\.00/.test(await activeRow('97821').innerText()), { what: 'the list behind' });
  await page.getByTestId('po-details-close').click();
  await page.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});

test('not read again: the page closes once the dialog over it is, and the user is told to open it again', async () => {
  const page = await openPo('97822');
  await holdReread(true);
  const dialog = await receive(page, '1');
  await dialog.getByTestId('rd-booked').waitFor({ timeout: 20000 });
  await until(async () => (await app.evaluate(() => window.__reread.calls)) === 1, { what: 'the PO read again' });
  await app.evaluate(() => window.__reread.release());
  // Never shown as current, nor taken from under the receipt's own dialog.
  await app.waitForTimeout(300);
  assert.equal(await page.isVisible(), true);
  await dialog.getByTestId('rd-close').click();
  await page.waitFor({ state: 'detached', timeout: 20000 });
  await app.locator('.toast').filter({ hasText: 'Open the PO again to see its new figures.' }).waitFor();
  assert.match(await app.locator('.toast').filter({ hasText: 'Open the PO again' }).innerText(), /Received 1 J on .+\. Open the PO again to see its new figures\./);
  assert.deepEqual(scriptErrors, []);
});
