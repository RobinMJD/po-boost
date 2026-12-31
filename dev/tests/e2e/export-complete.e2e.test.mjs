// End-to-end test of what the exports hold (1.92): every PO the list or the report counts, over three companies and well
// past the 100 rows drawn; the filters that limit them said; a warning while Talentia's full list is not known in full; and
// a ledger an earlier version cut to 12,000 POs made whole again by itself. Against the local Talentia mock (signed in), in
// Chrome for Testing; made-up POs dated from today.
// Run: node --test --test-concurrency=1 tests/e2e/export-complete.e2e.test.mjs   (from po-boost/dev). Screenshots go to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { openPoBoost, until, localDay, pickFrom } from '../helpers/e2e.mjs';
import { saved, xlsxRows, csvRows } from '../helpers/exports.mjs';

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

const COMPANIES = ['999001', '999002', '999003'];
const PER = 130;
const daysAgo = (n) => localDay(new Date(Date.now() - n * 864e5));
// Of ten: one being entered, one waiting for its approval, three to receive (one in part), three received in full, two closed. One in two
// is the user's.
const ORDERS = COMPANIES.flatMap((company, c) => Array.from({ length: PER }, (_, i) => {
  const k = i % 10;
  const [statusEngagement, valueSatut] = k === 0 ? ['0', 'En cours de saisie'] : k === 1 ? ['8', 'En attente de validation'] : k < 5 ? ['2', 'Validé'] : ['3', 'Réceptionné'];
  const who = Math.floor(i / 10) % 2 ? 'jdoe' : 'asmith';
  return {
    numeroEngagement: String(400000 + c * 100000 + i), fkSociete: company, libelle: `Service ${i}`, statusEngagement, valueSatut, isSolde: String(k > 7), ...(k > 7 ? { dateSolde: daysAgo(3) } : {}),
    montantEngage: 1000, montantReception: k > 4 ? 1000 : k === 4 ? 400 : 0, montantFacture: 0, dateEngagement: daysAgo(40), ...(k > 1 ? { dateValidation: daysAgo(38) } : {}),
    ...(k > 3 ? { dateReception: daysAgo(5), receptionBy: who } : {}), fkFournisseur: `SUP-TEST-${i % 7}`, raisonSocialeTiers: `ACME ${i % 7}`, createdBy: who, fkDemandeur: who,
  };
}));
const COUNTS = { approval: 78, active: 117, closed: 195, all: 390 };

const connected = () => app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 60000 });
const tabCount = async (id) => Number((await app.getByTestId(`stage-${id}`).locator('.count').innerText()).trim());
const filtersOf = (dialog, testId) => dialog.getByTestId(testId).locator('li').allInnerTexts();
const missingOf = (dialog) => dialog.getByTestId('export-incomplete').locator('.inc-why').allInnerTexts();

// Purchase orders' export, Excel then CSV: the POs in each, and what its dialog says of the filters.
async function exportOrders(button = 'orders-export') {
  const dialog = app.getByTestId('orders-export-dialog');
  await app.getByTestId(button).click();
  await dialog.waitFor();
  const words = await filtersOf(dialog, 'xc-filters');
  const sheets = await xlsxRows(await saved(app, () => dialog.getByTestId('xc-xlsx').click()));
  await dialog.waitFor({ state: 'detached' });
  await app.getByTestId(button).click();
  const csv = await csvRows(await saved(app, () => dialog.getByTestId('xc-csv').click()));
  await dialog.waitFor({ state: 'detached' });
  return { xlsx: Object.values(sheets)[0], csv, words };
}

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS, companyChoices: COMPANIES, listFailCompanies: ['999002'] });
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'export-complete', build: { base: mock.url }, launch: { acceptDownloads: true }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await connected();
  await until(() => app.evaluate(() => !!window.__poBoost.service.closedOrders && !window.__poBoost.service.closedLoading), { what: 'the full list tried', timeout: 60000 });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('Talentia\'s full list not read in full: a report, the finance pack and the closing pack say so before they are saved, and can be', async () => {
  await app.getByTestId('nav-reports').click();
  const page = app.getByTestId('reports');
  // Over all dates: early in a year, every PO here was ordered in the previous one.
  await pickFrom(page.getByTestId('rp-period'), 'all');
  await page.getByTestId('rp-pos-xlsx').click();
  const dialog = app.getByTestId('rp-export-dialog');
  await dialog.waitFor();
  assert.match((await missingOf(dialog)).join(' '), /full list could not be read/);
  await shot('v192-report-incomplete');
  const file = await saved(app, () => dialog.getByTestId('rp-xl-go').click());
  assert.ok(Object.values(await xlsxRows(file))[0] > 0, 'saved anyway');
  await dialog.waitFor({ state: 'detached' });
  // Saved without a dialog of their own: asked first. No: nothing saved.
  let files = 0;
  const count = () => { files += 1; };
  app.on('download', count);
  for (const id of ['rp-pack', 'rp-closing-xlsx', 'rp-supplierMonths-csv']) {
    await page.getByTestId(id).click();
    await app.getByTestId('confirm-cancel').click();
    await app.getByTestId('confirm-ok').waitFor({ state: 'detached' });
  }
  await app.waitForTimeout(500);
  app.off('download', count);
  assert.equal(files, 0);
  for (const id of ['rp-pack', 'rp-closing-xlsx']) {
    await page.getByTestId(id).click();
    const sheets = await xlsxRows(await saved(app, () => app.getByTestId('confirm-ok').click()));
    assert.ok(Object.keys(sheets).length > 1, id);
  }
  // Purchase orders: only the tabs holding POs of that list.
  await app.getByTestId('nav-orders').click();
  for (const [stage, n] of [['closed', 1], ['active', 0]]) {
    // Again when the list was drawn anew under the click.
    await until(async () => {
      await app.getByTestId(`stage-${stage}`).click();
      return await app.getByTestId(`stage-${stage}`).getAttribute('aria-selected') === 'true';
    }, { what: `the ${stage} tab` });
    await app.getByTestId('orders-export').click();
    const orders = app.getByTestId('orders-export-dialog');
    await orders.waitFor();
    assert.equal(await orders.getByTestId('export-incomplete').count(), n, stage);
    await orders.getByTestId('xc-cancel').click();
    await orders.waitFor({ state: 'detached' });
  }
  await mock.setScenario({ listFailCompanies: null });
  await app.getByTestId('stage-closed').click();
  await app.getByTestId('orders-lists-partial-again').click();
  await app.getByTestId('orders-lists-partial').waitFor({ state: 'detached', timeout: 60000 });
  assert.deepEqual(scriptErrors, []);
});

test('Purchase orders: Excel and CSV hold every PO the tab counts, not the 100 drawn, and say their filters', async () => {
  await app.getByTestId('scope-all').click();
  for (const [stage, n] of Object.entries(COUNTS)) {
    await app.getByTestId(`stage-${stage}`).click();
    await app.getByTestId('talentia-table').locator('tr[data-po]').first().waitFor();
    assert.equal(await tabCount(stage), n, stage);
    const { xlsx, csv, words } = await exportOrders();
    assert.deepEqual([xlsx, csv], [n, n], stage);
    assert.ok(words.includes('Whose POs: Everyone\'s') && words.includes('Company: All companies'), words.join(' | '));
  }
  // Filtered: mine, one supplier; then the POs ticked.
  await app.getByTestId('scope-mine').click();
  await app.getByTestId('orders-filter').fill('ACME 3');
  await until(async () => (await tabCount('all')) < 100, { what: 'searched' });
  const shown = await tabCount('all');
  const filtered = await exportOrders();
  assert.deepEqual([filtered.xlsx, filtered.csv], [shown, shown]);
  assert.deepEqual(filtered.words, ['Tab: All', 'Whose POs: Mine', 'Period: All', 'Company: All companies', 'Search: ACME 3']);
  const boxes = app.getByTestId('talentia-table').getByTestId('select-row');
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  const ticked = await exportOrders('bulk-export');
  assert.deepEqual([ticked.xlsx, ticked.csv], [2, 2]);
  await app.getByTestId('orders-filter').fill('');
  assert.deepEqual(scriptErrors, []);
});

test('Reports: Excel and CSV hold every PO the report counts, everyone\'s over all dates, and say their filters', async () => {
  await app.getByTestId('nav-reports').click();
  const page = app.getByTestId('reports');
  const dialog = app.getByTestId('rp-export-dialog');
  await page.getByTestId('rp-scope-all').click();
  await pickFrom(page.getByTestId('rp-period'), 'all');
  await page.locator('[data-testid="rp-pos"][data-count="390"]').waitFor();
  for (const [id, n] of [['pos', 390], ['open', 117], ['notInvoiced', 156], ['approval', 39]]) {
    assert.equal(Number(await page.getByTestId(`rp-${id}`).getAttribute('data-count')), n, id);
    for (const format of ['xlsx', 'csv']) {
      await page.getByTestId(`rp-${id}-${format}`).click();
      await dialog.waitFor();
      assert.equal(await dialog.getByTestId('export-incomplete').count(), 0, 'read in full: nothing to say');
      if (id === 'pos') assert.deepEqual(await filtersOf(dialog, 'rp-xl-filters'), ['Whose POs: Everyone\'s', 'Period: All', 'Status: All statuses', 'Company: All companies']);
      const file = await saved(app, () => dialog.getByTestId('rp-xl-go').click());
      assert.equal(format === 'csv' ? await csvRows(file) : Object.values(await xlsxRows(file))[0], n, `${id} ${format}`);
      await dialog.waitFor({ state: 'detached' });
      await app.waitForTimeout(120); // The browser refuses more than ten files a second.
    }
  }
  const pack = await xlsxRows(await saved(app, () => page.getByTestId('rp-pack').click()));
  assert.ok(Object.values(pack).includes(390), JSON.stringify(pack));
  assert.deepEqual(scriptErrors, []);
});

test('a ledger an earlier version cut to 12,000 POs, saying its full list was read: read again by itself, whole', async () => {
  // As 1.91 left it: no rule, 12,000 POs (made-up ones to fill it), none of 999002's received in full, "read in full" now.
  await app.evaluate(async () => {
    const all = await chrome.storage.local.get(null);
    const buckets = Object.fromEntries(Object.entries(all).filter(([k]) => /^poLedger:\d+$/.test(k)));
    const { rule, cut, ...meta } = all['poLedger:meta'];
    let sample;
    for (const pos of Object.values(buckets)) {
      for (const [key, e] of Object.entries(pos)) {
        sample ||= e;
        if (e.company === '999002' && e.listedAs) delete pos[key];
      }
    }
    const [first] = Object.keys(buckets);
    for (let i = Object.values(buckets).reduce((n, pos) => n + Object.keys(pos).length, 0); i < 12000; i += 1) {
      buckets[first][`999001|${7000000 + i}`] = { ...sample, company: '999001', number: String(7000000 + i), goneAt: Date.now() - 864e5 };
    }
    const now = Date.now();
    await chrome.storage.local.set({ ...buckets, 'poLedger:meta': { ...meta, full: { 999001: now, 999002: now, 999003: now } } });
  });
  const before = mock.state.requests.length;
  await app.reload();
  await connected();
  const kept = () => app.evaluate(async () => {
    const all = await chrome.storage.local.get(null);
    const pos = Object.entries(all).filter(([k]) => /^poLedger:\d+$/.test(k)).flatMap(([, v]) => Object.values(v));
    return { back: pos.filter((e) => e.company === '999002' && e.listedAs && !e.goneAt).length, total: pos.length, cut: all['poLedger:meta'].cut || [], full: Object.keys(all['poLedger:meta'].full || {}) };
  });
  // The data set says "read in full" until PO Boost writes the ledger again (the clean-up no longer does before the first screen).
  await until(async () => {
    const { back, full } = await kept();
    return back === 65 && full.length === 3;
  }, { what: 'read in full again', timeout: 90000 });
  const now = await kept();
  assert.ok(mock.state.requests.length > before);
  assert.equal(now.back, 65, 'every PO of 999002 received in full or closed is back');
  assert.ok(now.total > 12000, 'none dropped for them');
  assert.deepEqual(now.cut, []);
  assert.deepEqual(scriptErrors, []);
});
