// End-to-end test of several companies in a filter (1.84, ui/companies.js companyPicker): three companies listed, two of
// them picked in Purchase orders and in the Finance overview; the choice said plainly, kept by the address and a reload,
// named in an export's file; a choice kept by an earlier version (one company) read as a list of one. Against the local
// Talentia mock (signed in), in Chrome for Testing; made-up POs dated from today.
// Run: node --test --test-concurrency=1 tests/e2e/companies-multi.e2e.test.mjs   (from po-boost/dev).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { openPoBoost, until, pickFrom } from '../helpers/e2e.mjs';
import { todayIso } from '../../../extension/lib/format.js';
import { COMPANIES as MOCK_COMPANIES } from '../../../extension/lib/demo/data.js';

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
const approved = (n, company, amount) => ({
  numeroEngagement: n, fkSociete: company, statusEngagement: '2', fkFournisseur: 'F900607', raisonSocialeTiers: 'NORTHWIND IT', montantReception: 0,
  dateEngagement: daysAgo(10), dateValidation: daysAgo(9), libelle: `Example order ${n}`, montantEngage: amount,
});
// The mock's first three companies (made up): A, B and C.
const [A, B, C] = MOCK_COMPANIES.slice(0, 3).map((c) => c.ukCode);
const labelOf = (code) => `${code} - ${MOCK_COMPANIES.find((c) => c.ukCode === code).libelleSociete}`;
const COMPANIES = [A, B, C];
const ORDERS = [approved('97601', A, 1000), approved('97602', B, 2000), approved('97603', C, 4000)];
const listed = () => app.getByTestId('talentia-table').locator('tr[data-po]').evaluateAll((rows) => rows.map((r) => r.dataset.po).sort());
const prefs = () => app.evaluate(() => JSON.parse(localStorage.getItem('poBoost.prefs') || '{}'));
// Where the stage tabs are (their row, the first one's left; their counts change their widths).
const tabsAt = () => app.locator('.orders-head [role="tab"]').evaluateAll((tabs) => tabs.map((tab, i) => Math.round(i ? tab.getBoundingClientRect().top : tab.getBoundingClientRect().left)));

// A company in the list of a company filter ('*': all of them).
const companyIn = (id, code) => app.getByTestId(`${id}-list`).locator(`[role="option"][data-value="${code}"]`);
const ticked = async (id, code) => (await companyIn(id, code).getAttribute('aria-selected')) === 'true';

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS, companyChoices: COMPANIES });
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'companies-multi', build: { base: mock.url }, launch: { acceptDownloads: true }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  await until(async () => (await app.evaluate(() => window.__poBoost.service.scope)) === COMPANIES.join(','));
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('Purchase orders: 2 of 3 companies picked, said plainly, kept by the address, a reload and the export', async () => {
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-all').click();
  await until(async () => (await listed()).length === 3);
  const tabs = await tabsAt();
  assert.ok(tabs.length >= 4, String(tabs));
  const pick = app.getByTestId('orders-company');
  await pick.click();
  // Ticks count once the list closes: the list stays as it is meanwhile.
  await companyIn('orders-company', B).click();
  assert.equal(await ticked('orders-company', '*'), false);
  assert.equal(await companyIn('orders-company', '*').getAttribute('aria-checked'), 'mixed');
  assert.equal((await listed()).length, 3, 'not yet');
  await shot('m1-orders-picking');
  await app.getByTestId('orders-company-done').click();
  await until(async () => (await listed()).join() === '97601,97603');
  assert.equal(await app.getByTestId('orders-company-panel').isHidden(), true);
  assert.equal(await pick.getAttribute('data-value'), `${A},${C}`);
  assert.equal((await pick.innerText()).trim(), `${A}, ${C}`);
  assert.ok((await pick.getAttribute('aria-label')).endsWith(`${labelOf(A)}, ${labelOf(C)}`), await pick.getAttribute('aria-label'));
  assert.deepEqual(await tabsAt(), tabs, 'the tabs stay in place');
  assert.ok((await app.evaluate(() => location.hash)).includes(`companies=${A}%2C${C}`));
  assert.deepEqual((await prefs())['orders.company'], [A, C]);
  await shot('m2-orders-picked');

  const [file] = await Promise.all([app.waitForEvent('download', { timeout: 60000 }), (async () => {
    await app.getByTestId('orders-export').click();
    await app.getByTestId('orders-export-dialog').getByTestId('xc-xlsx').click();
  })()]);
  assert.match(file.suggestedFilename(), new RegExp(`^PO Boost - Purchase orders - All - ${A}, ${C}_\\d{4}-\\d{2}-\\d{2}_`), file.suggestedFilename());

  await app.reload();
  await until(async () => (await listed()).join() === '97601,97603');
  assert.equal(await app.getByTestId('orders-company').getAttribute('data-value'), `${A},${C}`);

  // Escape closes it, counting what is ticked.
  await app.getByTestId('orders-company').click();
  await companyIn('orders-company', B).click();
  await app.keyboard.press('Escape');
  await until(async () => (await listed()).length === 3);
  assert.equal(await app.getByTestId('orders-company').getAttribute('data-value'), '', 'all three: all');
  assert.equal((await prefs())['orders.company'], undefined, 'all: nothing kept');
  assert.deepEqual(scriptErrors, []);
});

test('a choice an earlier version kept (one company) reads as a list of one', async () => {
  // Written as 1.83 kept them, the page then read again (its own copy of them left behind).
  await app.evaluate(() => { location.hash = '#orders?stage=all'; });
  await until(async () => (await listed()).length === 3);
  await app.evaluate((one) => {
    const kept = JSON.parse(localStorage.getItem('poBoost.prefs') || '{}');
    localStorage.setItem('poBoost.prefs', JSON.stringify({ ...kept, 'orders.company': one, 'finance.company': 'all' }));
  }, B);
  await app.reload();
  await until(async () => (await listed()).join() === '97602');
  assert.equal(await app.getByTestId('orders-company').getAttribute('data-value'), B);
  const kept = await prefs();
  assert.deepEqual(kept['orders.company'], [B]);
  assert.equal(kept['finance.company'], undefined);
  await app.getByTestId('orders-company').click();
  await companyIn('orders-company', '*').click();
  await until(async () => (await listed()).length === 3);
  assert.deepEqual(scriptErrors, []);
});

test('Finance overview: 2 of 3 companies counted, kept by a reload', async () => {
  await app.getByTestId('nav-overview').click();
  await app.getByTestId('ov-scope-all').click();
  await pickFrom(app.getByTestId('ov-period'), 'all');
  const ordered = () => app.getByTestId('ov-kpi-ordered').getAttribute('data-value');
  await until(async () => (await ordered()) === '7000');
  const pick = app.getByTestId('ov-company');
  assert.equal((await pick.innerText()).trim(), 'All companies');
  await pick.click();
  await companyIn('ov-company', C).click();
  await app.getByTestId('ov-company-done').click();
  await until(async () => (await ordered()) === '3000');
  assert.equal((await app.getByTestId('ov-company').innerText()).trim(), `${A}, ${B}`);
  assert.equal(await app.getByTestId('ov-company-note').count(), 1, 'several companies: their currencies said');
  assert.deepEqual((await prefs())['finance.company'], [A, B]);
  await shot('m3-finance-picked');

  await app.reload();
  await until(async () => (await ordered()) === '3000');
  assert.equal(await app.getByTestId('ov-company').getAttribute('data-value'), `${A},${B}`);
  // The other Finance pages count the same.
  await app.getByTestId('nav-analysis').click();
  assert.equal(await app.getByTestId('ana-company').getAttribute('data-value'), `${A},${B}`);
  await app.getByTestId('ana-company').click();
  await companyIn('ana-company', '*').click();
  await until(async () => (await app.getByTestId('ana-company').getAttribute('data-value')) === '');
  assert.equal((await prefs())['finance.company'], undefined);
  assert.deepEqual(scriptErrors, []);
});
