// End-to-end test of several companies listed (1.71, lib/companies.js, ui/companies.js): every company Talentia offers by
// default (Settings & help, General, Companies), the lists showing each PO's company and filtering by company, Finance
// counting them all (or one), the export holding them all, a PO in another currency showing it. Against the local Talentia
// mock (signed in), in Chrome for Testing; made-up POs dated from today.
// Run: node --test --test-concurrency=1 tests/e2e/companies.e2e.test.mjs   (from po-boost/dev). Screenshots go to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { unzip } from '../helpers/unzip.mjs';
import { openPoBoost, until, pickFrom } from '../helpers/e2e.mjs';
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
const approved = (n, company, fields) => ({
  numeroEngagement: n, fkSociete: company, statusEngagement: '2', fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'NORTHWIND IT', montantReception: 0,
  dateEngagement: daysAgo(10), dateValidation: daysAgo(9), ...fields,
});
const ORDERS = [
  approved('97501', '999001', { libelle: 'Platform support', montantEngage: 10000 }),
  approved('97502', '999002', { libelle: 'Office move - project management', montantEngage: 5000 }),
  approved('97503', '999002', { libelle: 'Cloud subscription - US region', montantEngage: 11000, fkCodeDevise: 'USD', montantHTDevise: 12000 }),
];

async function download(act) {
  const [file] = await Promise.all([app.waitForEvent('download', { timeout: 60000 }), act()]);
  return file;
}
function rowsOf(xml) {
  return [...xml.matchAll(/<row[^>]*>(.*?)<\/row>/gs)].map(([, row]) => {
    const out = [];
    for (const [, col, text, value] of row.matchAll(/<c r="([A-Z]+)\d+"[^>]*?(?:\/>|>(?:<is><t[^>]*>(.*?)<\/t><\/is>|<v>(.*?)<\/v>)?<\/c>)/gs)) {
      out[[...col].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1] = text ?? value ?? '';
    }
    return Array.from({ length: out.length }, (_, i) => out[i] ?? '');
  });
}
const listed = () => app.getByTestId('talentia-table').locator('tr[data-po]').evaluateAll((rows) => rows.map((r) => r.dataset.po).sort());

// A company in the list of a company filter ('*': all of them).
const companyIn = (id, code) => app.getByTestId(`${id}-list`).locator(`[role="option"][data-value="${code}"]`);
const ticked = async (id, code) => (await companyIn(id, code).getAttribute('aria-selected')) === 'true';

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS, companyChoices: ['999001', '999002'] });
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'companies', build: { base: mock.url }, launch: { acceptDownloads: true }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('every company offered by default: the lists show each PO\'s company and filter by it; a PO in another currency says so', async () => {
  await app.getByTestId('nav-settings').click();
  await app.getByTestId('settings-tab-org').click();
  const card = app.getByTestId('companies-card');
  await card.getByTestId('company-choice-999002').waitFor({ timeout: 20000 });
  assert.equal(await card.getByTestId('company-choice-999001').isChecked(), true);
  assert.equal(await card.getByTestId('company-choice-999002').isChecked(), true);
  assert.match(await card.innerText(), /999001 - SOCIETE 999001[\s\S]*999002 - SOCIETE DE TEST 999002/);
  await shot('c1-companies-setting');

  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-all').click();
  const table = app.getByTestId('talentia-table');
  await table.locator('tr[data-po="97503"]').waitFor({ timeout: 30000 });
  assert.deepEqual(await listed(), ['97501', '97502', '97503']);
  assert.ok((await table.locator('thead th').allInnerTexts()).some((x) => /^company/i.test(x.trim())), 'a Company column');
  assert.equal(await table.locator('tr[data-po="97502"] [data-testid="po-company"]').innerText(), '999002');
  // One company's POs only, then all again.
  // An icon only while all count (1.73); 1.84: a checkbox each, "Only this one", the choice said beside the icon.
  const pick = app.getByTestId('orders-company');
  assert.equal(await pick.innerText(), '', 'no text, only its icon');
  await pick.click();
  assert.equal(await ticked('orders-company', '*'), true);
  assert.equal(await ticked('orders-company', '999002'), true, 'all: each ticked');
  await app.getByTestId('orders-company-only-999002').click();
  await until(async () => (await listed()).join() === '97502,97503');
  assert.equal(await pick.getAttribute('data-value'), '999002');
  assert.equal((await pick.innerText()).trim(), '999002');
  assert.match(await pick.getAttribute('title'), /999002/);
  await shot('c2-company-filter');
  await pick.click();
  assert.equal(await ticked('orders-company', '999001'), false);
  assert.equal(await ticked('orders-company', '999002'), true);
  // The last one ticked stays ticked.
  await companyIn('orders-company', '999002').click();
  assert.equal(await ticked('orders-company', '999002'), true);
  await companyIn('orders-company', '*').click();
  await until(async () => (await listed()).length === 3);
  assert.equal(await pick.getAttribute('data-value'), '');

  // Its currency and its amount in it, on its page.
  await table.locator('tr[data-po="97503"] [data-testid="po-open"]').click();
  const details = app.getByTestId('po-details');
  await details.getByTestId('po-fact-currency').waitFor({ timeout: 20000 });
  assert.match(await details.getByTestId('po-fact-currency').innerText(), /12,000\s+USD[\s\S]*company 999002/);
  await shot('c3-foreign-currency');
  await app.keyboard.press('Escape');
  await details.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});

test('the export holds every company\'s POs with their company, and the currency of a PO in another one', async () => {
  await app.getByTestId('orders-export').click();
  const dialog = app.getByTestId('orders-export-dialog');
  await dialog.waitFor();
  assert.equal(await dialog.getByTestId('xc-what-po').isChecked(), true);
  const file = await download(() => dialog.getByTestId('xc-xlsx').click());
  const files = await unzip(new Uint8Array(await readFile(await file.path())));
  const [head, ...rows] = rowsOf(files['xl/worksheets/sheet1.xml']);
  const col = (name) => head.indexOf(name);
  assert.ok(col('Company') > 0 && col('Currency') > 0 && col('Amount in currency') > 0, head.join('|'));
  assert.deepEqual(rows.map((r) => [r[0], r[col('Company')], r[col('Currency')] ?? '', r[col('Amount in currency')] ?? '']).sort((a, b) => a[0].localeCompare(b[0])), [
    ['97501', '999001', '', ''], ['97502', '999002', '', ''], ['97503', '999002', 'USD', '12000'],
  ]);
  assert.deepEqual(scriptErrors, []);
});

test('Finance counts every company listed, or one; a company unticked leaves the lists', async () => {
  await app.getByTestId('nav-overview').click();
  await app.getByTestId('ov-scope-all').click();
  await pickFrom(app.getByTestId('ov-period'), 'all');
  const ordered = () => app.getByTestId('ov-kpi-ordered').getAttribute('data-value');
  await until(async () => (await ordered()) === '26000');
  assert.match(await app.getByTestId('ov-company-note').innerText(), /each company's currency/);
  await app.getByTestId('ov-company').click();
  await app.getByTestId('ov-company-only-999002').click();
  await until(async () => (await ordered()) === '16000');
  assert.equal(await app.getByTestId('ov-company-note').count(), 0, 'one company: its currency');
  await shot('c4-finance-company');
  await app.getByTestId('ov-company').click();
  await companyIn('ov-company', '*').click();
  await until(async () => (await ordered()) === '26000');

  // Company 999002 unticked: the lists read again without it, and no Company column any more.
  await app.getByTestId('nav-settings').click();
  await app.getByTestId('settings-tab-org').click();
  await app.getByTestId('company-choice-999002').uncheck();
  await until(async () => (await app.evaluate(() => window.__poBoost.service.scope)) === '999001');
  await app.getByTestId('nav-orders').click();
  await until(async () => (await listed()).join() === '97501');
  assert.ok(!(await app.getByTestId('talentia-table').locator('thead th').allInnerTexts()).some((x) => /^company/i.test(x.trim())));
  assert.equal(await app.getByTestId('orders-company').count(), 0);
  // Both again.
  await app.getByTestId('nav-settings').click();
  await app.getByTestId('settings-tab-org').click();
  await app.getByTestId('company-choice-999002').check();
  await until(async () => (await app.evaluate(() => window.__poBoost.service.scope)) === '999001,999002');
  assert.equal(await app.evaluate(() => window.__poBoost.settings.companies ?? null), null, 'all of them: nothing chosen');
  assert.deepEqual(scriptErrors, []);
});

test('a long list shown whole starts again at its first rows when another company is picked', async () => {
  const many = Array.from({ length: 300 }, (_, i) => approved(String(98000 + i), i % 2 ? '999002' : '999001', { libelle: `Made-up PO ${i}`, montantEngage: 100 }));
  await mock.setScenario({ orders: many, companyChoices: ['999001', '999002'] });
  await app.getByTestId('nav-orders').click();
  // No automatic growth here (the list checks for IntersectionObserver when drawn): only the click can show it whole.
  await app.evaluate(() => { window.__observer = window.IntersectionObserver; window.IntersectionObserver = undefined; });
  await app.evaluate(() => window.__poBoost.service.refreshOrders());
  await app.getByTestId('stage-all').click();
  const table = app.getByTestId('talentia-table');
  const rows = table.locator('tr[data-po]');
  // The three POs of the tests before stay listed, as last read.
  await until(async () => Number(await table.getAttribute('data-rows')) >= 300);
  // Settled first: the list is drawn again while the POs' texts are read.
  await app.evaluate(() => new Promise((resolve) => {
    let timer = null;
    const watch = new MutationObserver(() => wait());
    const done = () => { watch.disconnect(); resolve(); };
    function wait() { clearTimeout(timer); timer = setTimeout(done, 1500); }
    watch.observe(document.body, { childList: true, subtree: true });
    wait();
    setTimeout(done, 20000);
  }));
  assert.equal(await rows.count(), 100);
  await app.getByTestId('orders-show-all').click();
  await until(async () => (await rows.count()) >= 300, { what: 'the list shown whole' });
  await app.getByTestId('orders-company').click();
  await app.getByTestId('orders-company-only-999002').click();
  await until(async () => Number(await table.getAttribute('data-rows')) < 200);
  assert.equal(await rows.count(), 100);
  await app.keyboard.press('Escape');
  await app.evaluate(() => { window.IntersectionObserver = window.__observer; });
  assert.deepEqual(scriptErrors, []);
});

// From 2,000 rows the sorted order is kept for the list (1.81): a VDoc change must order it again.
test('a long list sorted by approver follows what VDoc says next', async () => {
  const many = Array.from({ length: 2100 }, (_, i) => approved(String(94000 + i), '999001', { libelle: `Made-up PO ${i}`, montantEngage: 100, statusEngagement: '8', dateValidation: null }));
  await mock.setScenario({ orders: many, companyChoices: ['999001', '999002'] });
  await app.getByTestId('orders-company').click();
  await companyIn('orders-company', '*').click();
  await app.keyboard.press('Escape');
  await app.evaluate(() => window.__poBoost.service.refreshOrders());
  await app.getByTestId('stage-approval').click();
  const table = app.getByTestId('talentia-table');
  await until(async () => Number(await table.getAttribute('data-rows')) >= 2100);
  await until(async () => app.evaluate(() => window.__poBoost.vdoc.state.status !== 'loading'));
  const waitingFor = (names) => app.evaluate((who) => {
    const v = window.__poBoost.vdoc;
    for (const [po, name] of Object.entries(who)) v.approvals.set(po, { poNumber: po, company: '999001', state: 'Validation', step: 'Validation Niveau 1', waitingFor: [name] });
    v.changed({ status: 'ok' });
  }, names);
  const first = () => table.locator('tbody tr[data-po]').first().getAttribute('data-po');
  // The columns first: the list is not drawn again for them alone (the Columns window draws it itself), it is for what
  // VDoc says next.
  await app.evaluate(() => window.__poBoost.saveSettings({ columns: { approval: ['number', 'approval', 'approver'] } }));
  await waitingFor({ 94001: 'Aaron EXAMPLE', 94002: 'Berta EXAMPLE' });
  await app.getByTestId('sort-approver').click();
  await until(async () => (await first()) === '94001');
  await waitingFor({ 94001: 'Zoe EXAMPLE' });
  await until(async () => (await first()) === '94002');
  assert.deepEqual(scriptErrors, []);
});

// One PO number in two companies (1.100): a link with the company opens that one, with no company the user chooses.
test('a link to a PO number used in two companies never opens the first one by itself', async () => {
  const both = [approved('97610', '999001', { libelle: 'Made-up first', montantEngage: 100 }), approved('97610', '999002', { libelle: 'Made-up second', montantEngage: 200 })];
  await mock.setScenario({ orders: both, companyChoices: ['999001', '999002'] });
  await app.evaluate(() => window.__poBoost.service.refreshOrders());
  const details = app.getByTestId('po-details');
  const opened = async (text) => {
    await until(async () => (await details.innerText().catch(() => '')).includes(text));
    await app.keyboard.press('Escape');
    await details.waitFor({ state: 'detached' });
  };
  await app.evaluate(() => { location.hash = '#orders?stage=all&po=97610&company=0999002'; });
  await opened('Made-up second');
  await app.evaluate(() => { location.hash = '#orders?stage=all&po=97610'; });
  const choice = app.getByTestId('po-company-choice');
  await choice.waitFor({ timeout: 20000 });
  assert.equal(await choice.getByTestId('po-company-pick').count(), 2);
  await choice.locator('[data-company="999002"]').click();
  await opened('Made-up second');
  assert.deepEqual(scriptErrors, []);
});

test('a list drawn again while a row is pressed keeps the click, and is drawn after it', async () => {
  await app.evaluate(() => { location.hash = '#orders?stage=all'; });
  const row = app.getByTestId('talentia-table').locator('tr[data-po="97610"]').first();
  await row.getByText('Made-up').waitFor();
  const drawAgain = () => app.evaluate(() => window.__poBoost.noteEvents.dispatchEvent(new Event('change')));
  const watch = () => app.evaluate(() => {
    window.__draws = 0;
    window.__watched?.disconnect();
    window.__watched = new MutationObserver(() => { window.__draws += 1; });
    window.__watched.observe(document.querySelector('[data-testid="talentia-table"]').closest('main'), { childList: true, subtree: true });
  });
  const draws = () => app.evaluate(() => window.__draws);
  const press = async (held = async () => {}) => {
    await row.getByText('Made-up').hover();
    await app.waitForTimeout(500);
    await watch();
    await app.mouse.down();
    await held();
    await drawAgain();
  };
  await press();
  await app.waitForTimeout(100);
  assert.equal(await draws(), 0, 'not drawn again under the press');
  await app.mouse.up();
  const details = app.getByTestId('po-details');
  await details.waitFor();
  await until(async () => (await draws()) > 0, { what: 'drawn again after the click' });
  await app.keyboard.press('Escape');
  await details.waitFor({ state: 'detached' });
  // Held: drawn after 1.5 s all the same. The pressed row itself waited for: released before, the click would open the PO.
  await press(() => row.evaluate((tr) => { tr.dataset.before = '1'; }));
  await until(async () => (await app.locator('tr[data-before]').count()) === 0, { what: 'drawn during a long press' });
  await app.mouse.up();
  assert.deepEqual(scriptErrors, []);
});

// Drawn as the list closes on the choice, the page set the list back to the choice before, and that one was kept.
test('a list drawn again while one of its filters is open keeps what is chosen there', async () => {
  await app.evaluate(() => { location.hash = '#orders?stage=all'; });
  await app.getByTestId('talentia-table').locator('tr[data-po="97610"]').first().waitFor();
  const drawAgain = () => app.evaluate(() => window.__poBoost.noteEvents.dispatchEvent(new Event('change')));
  const kept = (key) => app.evaluate((k) => JSON.parse(localStorage.getItem('poBoost.prefs') || '{}')[k] ?? null, key);
  const period = app.getByTestId('orders-period');
  const choosePeriod = async (value) => {
    await period.click();
    await drawAgain();
    await app.getByTestId('orders-period-list').locator(`[role="option"][data-value="${value}"]`).click();
  };
  await choosePeriod('fy');
  assert.equal(await kept('orders.period'), 'fy');
  assert.equal(await period.getAttribute('data-value'), 'fy');
  await choosePeriod('all');
  assert.equal(await period.getAttribute('data-value'), 'all');
  // The companies: one taken out, then "Only this one".
  const companies = app.getByTestId('orders-company');
  await companies.click();
  await companyIn('orders-company', '999001').click();
  await drawAgain();
  await app.getByTestId('orders-company-done').click();
  assert.deepEqual(await kept('orders.company'), ['999002']);
  assert.equal(await companies.getAttribute('data-value'), '999002');
  await until(async () => (await listed()).filter((po) => po === '97610').length === 1);
  await companies.click();
  await drawAgain();
  await companyIn('orders-company', '*').click();
  assert.equal(await companies.getAttribute('data-value'), '');
  await until(async () => (await listed()).filter((po) => po === '97610').length === 2);
  assert.deepEqual(scriptErrors, []);
});
