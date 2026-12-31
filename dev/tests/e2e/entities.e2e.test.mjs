// End-to-end test of the supplier page and the department scorecards (1.66): a supplier opened from a PO list, its totals
// per fiscal year with last year's POs received in full; the scorecards, a figure opening its POs, a department's page;
// quick search; exports. Against the local Talentia mock (signed in), in Chrome for Testing; made-up POs dated from today.
// Run: node --test --test-concurrency=1 tests/e2e/entities.e2e.test.mjs   (from po-boost/dev). Screenshots go to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { unzip } from '../helpers/unzip.mjs';
import { openPoBoost, localDay, until, pickFrom } from '../helpers/e2e.mjs';

let mock;
let app;
let closeBrowser;
const scriptErrors = [];
const shots = process.env.E2E_SHOTS;
// The whole page, or what shows (`fullPage` false: a dialog).
const shot = async (name, { fullPage = true } = {}) => {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await app.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  await app.screenshot({ path: path.join(shots, `${name}.png`), fullPage });
};

const now = new Date();
const today = localDay(now);
const ago = (n) => localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n));
const later = (n) => ago(-n);
const plus = (iso, n) => localDay(new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)) + n));
const lastDayOf = (y, m) => new Date(y, m + 1, 0).getDate();
const yearAgo = localDay(new Date(now.getFullYear() - 1, now.getMonth(), Math.min(now.getDate(), lastDayOf(now.getFullYear() - 1, now.getMonth()))));

const NORTHWIND = { fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'NORTHWIND IT', libelleTiersCourt: 'NORTHWIND IT' };
const CONTOSO = { fkFournisseur: 'SUP-TEST-2', raisonSocialeTiers: 'CONTOSO SECURITY', libelleTiersCourt: 'CONTOSO SECURITY' };
const FABRIKAM = { fkFournisseur: 'SUP-TEST-3', raisonSocialeTiers: 'FABRIKAM', libelleTiersCourt: 'FABRIKAM' };
const ADATUM = { fkFournisseur: 'SUP-TEST-4', raisonSocialeTiers: 'ADATUM CONSULTING', libelleTiersCourt: 'ADATUM CONSULTI' };
const po = (n, supplier, extra) => ({
  numeroEngagement: n, libelle: `Entities ${n}`, statusEngagement: '2', fkCodeService: 'TEST-ENTITY', montantReception: 0, montantFacture: '0', ...supplier, ...extra,
});
const received = (n, supplier, extra) => po(n, supplier, { statusEngagement: '3', valueSatut: 'Réceptionné', montantReception: extra.montantEngage, receptionBy: 'jdoe', ...extra });
// NORTHWIND IT: one PO behind its period, one approved today, one received in full last year (in Talentia's full list
// only); FINANCE: a dormant PO and one received in full last year; IT_INFRA: one on pace and one awaiting approval.
const ORDERS = [
  po('97201', NORTHWIND, { montantEngage: 12000, montantReception: 1000, dateEngagement: ago(100), dateValidation: ago(98), dateRealisation: later(100), dateReception: ago(20), receptionBy: 'jdoe' }),
  po('97202', NORTHWIND, { montantEngage: 3000, dateEngagement: today, dateValidation: today }),
  received('97211', NORTHWIND, { montantEngage: 10000, dateEngagement: yearAgo, dateValidation: plus(yearAgo, 2), dateReception: plus(yearAgo, 30) }),
  received('97212', FABRIKAM, { montantEngage: 4000, dateEngagement: yearAgo, dateValidation: plus(yearAgo, 4), dateReception: plus(yearAgo, 20), fkCodeService: 'FINANCE' }),
  po('97221', CONTOSO, { statusEngagement: '8', montantEngage: 2500, dateEngagement: ago(15), fkCodeService: 'IT_INFRA' }),
  po('97222', ADATUM, { montantEngage: 9000, dateEngagement: ago(150), dateValidation: ago(148), fkCodeService: 'FINANCE' }),
  po('97223', FABRIKAM, { montantEngage: 5000, montantReception: 2500, dateEngagement: ago(30), dateValidation: ago(29), dateRealisation: later(30), dateReception: ago(2),
    receptionBy: 'jdoe', fkCodeService: 'IT_INFRA' }),
];
// NORTHWIND IT's ordered amount by calendar (fiscal) year.
const northwindYears = ORDERS.filter((o) => o.fkFournisseur === 'SUP-TEST-1').reduce((m, o) => {
  const y = o.dateEngagement.slice(0, 4);
  m[y] = (m[y] || 0) + o.montantEngage;
  return m;
}, {});

// How many of them were ordered last year: 97211, and 97201 too in the first months of a year.
const northwindLastYear = ORDERS.filter((o) => o.fkFournisseur === 'SUP-TEST-1' && o.dateEngagement.startsWith(String(now.getFullYear() - 1))).length;

const waitUntil = (fn, arg, options) => until(() => app.evaluate(fn, arg), { what: String(fn), ...options });

async function auditUi() {
  return app.evaluate(() => {
    const problems = [];
    const show = (el) => el.outerHTML.replace(/\s+/g, ' ').slice(0, 140);
    for (const b of document.querySelectorAll('button')) {
      if (b.getAttribute('type') !== 'button') problems.push(`type: ${show(b)}`);
      if (!(b.textContent || '').trim() && !(b.getAttribute('aria-label') || '').trim()) problems.push(`no name: ${show(b)}`);
    }
    for (const a of document.querySelectorAll('a[data-testid="entity-link"]')) if (!a.getAttribute('href')?.startsWith('#')) problems.push(`link: ${show(a)}`);
    const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
    for (const id of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) problems.push(`duplicate id: ${id}`);
    for (const el of document.querySelectorAll('input, select')) {
      if (el.type === 'hidden' || el.closest('.sr-only')) continue;
      if (!(el.labels?.length || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby'))) problems.push(`no label: ${show(el)}`);
    }
    return problems;
  });
}

async function download(act) {
  const [file] = await Promise.all([app.waitForEvent('download'), act()]);
  return file;
}
const workbook = async (file) => unzip(new Uint8Array(await readFile(await file.path())));
const sheetsOf = (files) => [...files['xl/workbook.xml'].matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]);

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS });
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'entities', build: { base: mock.url }, launch: { acceptDownloads: true }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('supplier page: opened from a PO list, every PO of the supplier across fiscal years, last year\'s received in full included', async () => {
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  const row = app.getByTestId('talentia-table').locator('tr[data-po="97201"]');
  await row.waitFor({ timeout: 30000 });
  const link = row.locator('td.col-supplier [data-testid="entity-link"]');
  assert.equal(await link.getAttribute('data-kind'), 'supplier');
  assert.match(await link.getAttribute('href'), /^#supplier\?code=SUP-TEST-1&company=\d+$/);
  assert.equal(await link.getAttribute('title'), 'Open the page of supplier NORTHWIND IT');
  // Keyboard: the link is reached and followed like any link.
  await link.focus();
  await app.keyboard.press('Enter');
  const page = app.getByTestId('supplier-page');
  await page.waitFor();
  assert.equal(await app.getByTestId('nav-departments').getAttribute('aria-current'), null, 'reached by links, not a menu entry');
  assert.equal(await page.getByTestId('sup-name').innerText(), 'NORTHWIND IT');
  assert.match(await page.getByTestId('sup-sub').innerText(), /^Code SUP-TEST-1 · Company \d+$/);
  // Talentia's full list read: last year's PO received in full counts.
  await page.getByTestId('sup-coverage').getByTestId('full-list-at').waitFor({ timeout: 30000 });
  await page.getByTestId('sup-scope-all').click();
  await waitUntil(() => document.querySelector('[data-testid="sup-kpi-count"]')?.dataset.value === '3');
  const years = await page.getByTestId('sup-year').evaluateAll((rows) => Object.fromEntries(rows.map((r) => [r.dataset.year, Number(r.dataset.total)])));
  assert.deepEqual(years, northwindYears);
  assert.equal(await page.locator(`[data-testid="sup-year"][data-year="${now.getFullYear() - 1}"]`).getAttribute('data-count'), String(northwindLastYear));
  assert.equal(Number(await page.getByTestId('sup-kpi-ordered').getAttribute('data-value')), 25000);
  assert.equal(Number(await page.getByTestId('sup-kpi-toReceive').getAttribute('data-value')), 14000);
  assert.equal(await page.getByTestId('sup-kpi-first').getAttribute('data-value'), yearAgo);
  assert.equal(await page.getByTestId('sup-kpi-last').getAttribute('data-value'), today);
  assert.deepEqual(await page.getByTestId('sup-open-table-row').evaluateAll((rows) => rows.map((r) => r.dataset.po).sort()), ['97201', '97202']);
  assert.deepEqual(await page.getByTestId('sup-ended-table-row').evaluateAll((rows) => rows.map((r) => r.dataset.po)), ['97211']);
  // Typical delays: approval 2 days for both approved before today (0 for today's), first receipt 30 days for last year's.
  assert.equal(await page.getByTestId('sup-delay-approval').getAttribute('data-median'), '2');
  assert.match(await page.getByTestId('sup-delay-approval').innerText(), /Creation to approval\s+2 days\s+median of 3 POs/);
  assert.deepEqual(await page.getByTestId('sup-department').evaluateAll((rows) => rows.map((r) => r.dataset.key)), ['TEST-ENTITY']);
  // A key figure opens its POs; a PO opens its details there.
  await page.getByTestId('sup-kpi-toReceive').click();
  const drill = app.getByTestId('ent-drill');
  await drill.waitFor();
  assert.deepEqual(await drill.getByTestId('ent-drill-po').evaluateAll((rows) => rows.map((r) => r.dataset.po).sort()), ['97201', '97202']);
  await drill.locator('[data-po="97201"]').getByTestId('po-open').click();
  await app.getByTestId('po-details').waitFor();
  assert.equal(await drill.count(), 0, 'the list closes for the PO');
  // The PO page's supplier and department (its Details) open their pages, the PO closing.
  await app.getByTestId('po-details').getByTestId('pd-tab-details').click();
  const details = app.getByTestId('po-details').getByTestId('pd-panel-details');
  assert.equal(await details.locator('[data-testid="entity-link"][data-kind="supplier"]').innerText(), 'NORTHWIND IT');
  const pdDepartment = details.locator('[data-testid="entity-link"][data-kind="department"]');
  assert.equal(await pdDepartment.innerText(), 'TEST-ENTITY');
  await pdDepartment.click();
  await app.getByTestId('department-page').waitFor();
  assert.equal(await app.getByTestId('po-details').count(), 0);
  await app.goBack();
  await page.waitFor();
  assert.deepEqual(await auditUi(), [], 'supplier page');
  await shot('supplier-page');
  // Sorted by amount, kept for the tab.
  await page.getByTestId('sup-open').getByTestId('sort-amount').click();
  assert.deepEqual(await page.getByTestId('sup-open-table-row').evaluateAll((rows) => rows.map((r) => r.dataset.po)), ['97201', '97202']);
  // Its export: a sheet per fiscal year, then its POs.
  const xlsx = await workbook(await download(async () => {
    await page.getByTestId('sup-export').click();
    await app.getByTestId('sup-export-xlsx').click();
  }));
  assert.deepEqual(sheetsOf(xlsx), ['Per fiscal year', 'POs']);
  assert.match(xlsx['xl/worksheets/sheet1.xml'], new RegExp(`<t>${now.getFullYear() - 1}</t></is></c>[^/]*<v>${northwindLastYear}</v></c>[^/]*<v>${northwindYears[now.getFullYear() - 1]}</v>`));
  assert.match(xlsx['xl/worksheets/sheet2.xml'], /<t>97211<\/t>[\s\S]*<t>Received or closed<\/t>/);
  // In French.
  await app.getByTestId('lang-fr').click();
  await page.getByRole('heading', { name: 'Totaux par exercice' }).waitFor();
  assert.match(await page.getByTestId('sup-sub').innerText(), /^Code SUP-TEST-1 · Société \d+$/);
  await shot('supplier-page-fr');
  await app.getByTestId('lang-en').click();
  await page.getByRole('heading', { name: 'Totals per fiscal year' }).waitFor();
  assert.deepEqual(scriptErrors, []);
});

test('department scorecards: ordered, received against time, this month, approvals and dormant POs; a figure opens its POs; export', async () => {
  await app.getByTestId('nav-departments').click();
  const page = app.getByTestId('departments-page');
  await page.waitFor();
  await page.getByTestId('dep-scope-all').click();
  await pickFrom(page.getByTestId('dep-period'), 'all');
  const row = (key) => page.locator(`[data-testid="dep-row"][data-key="${key}"]`);
  await row('FINANCE').waitFor({ timeout: 30000 });
  // TEST-ENTITY: 97201 has 8 % received with half its period gone: behind. IT_INFRA: 97223 on pace.
  assert.equal(await row('TEST-ENTITY').getAttribute('data-pace'), 'behind');
  assert.equal(await row('IT_INFRA').getAttribute('data-pace'), 'onTrack');
  assert.match(await row('TEST-ENTITY').getByTestId('dep-pace').innerText(), /Behind[\s\S]*8% received · 5\d% of time gone/);
  assert.equal(await row('IT_INFRA').getByTestId('dep-approvals').getAttribute('data-count'), '1');
  assert.match(await row('IT_INFRA').getByTestId('dep-approvals').innerText(), /1\s+oldest: 15 days/);
  assert.equal(await row('FINANCE').getByTestId('dep-dormant').getAttribute('data-count'), '1');
  assert.equal(Number(await row('FINANCE').getByTestId('dep-ordered').getAttribute('data-value')), 13000, 'last year\'s received in full counts in All');
  // Signed in: this month's receipts, as Home counts them.
  assert.notEqual(await row('TEST-ENTITY').getByTestId('dep-receipts').innerText(), '—');
  // A figure opens its POs.
  await row('FINANCE').getByTestId('dep-open-dormant').click();
  const drill = app.getByTestId('ent-drill');
  await drill.waitFor();
  assert.match(await drill.locator('h2').innerText(), /^Dormant commitments · FINANCE$/);
  assert.deepEqual(await drill.getByTestId('ent-drill-po').evaluateAll((rows) => rows.map((r) => r.dataset.po)), ['97222']);
  assert.match(await drill.locator('thead').textContent(), /Months without receipt/);
  assert.equal(await drill.getByTestId('ent-drill-totals').getAttribute('data-amount'), '9000');
  await shot('department-drill', { fullPage: false });
  await drill.locator('[data-po="97222"]').getByTestId('po-open').click();
  await app.getByTestId('po-details').waitFor();
  await app.keyboard.press('Escape');
  await app.getByTestId('po-details').waitFor({ state: 'detached' });
  await row('TEST-ENTITY').getByTestId('dep-open-pace').click();
  await drill.waitFor();
  assert.deepEqual(await drill.getByTestId('ent-drill-po').evaluateAll((rows) => rows.map((r) => r.dataset.po)), ['97201']);
  await drill.getByTestId('ent-drill-close').click();
  await drill.waitFor({ state: 'detached' });
  // Sortable: the furthest behind first (97222's period, from its dates, is almost over).
  await page.getByTestId('sort-pace').click();
  assert.deepEqual(await page.getByTestId('dep-row').evaluateAll((rows) => rows.map((r) => r.dataset.key)), ['FINANCE', 'TEST-ENTITY', 'IT_INFRA']);
  assert.deepEqual(await auditUi(), [], 'scorecards');
  await shot('departments');
  // Export: one sheet, a row per department.
  const xlsx = await workbook(await download(async () => {
    await page.getByTestId('dep-export').click();
    await app.getByTestId('dep-export-xlsx').click();
  }));
  assert.deepEqual(sheetsOf(xlsx), ['Departments']);
  assert.match(xlsx['xl/worksheets/sheet1.xml'], /<t>Received against time<\/t>[\s\S]*<t>FINANCE<\/t>[\s\S]*<t>TEST-ENTITY<\/t>[\s\S]*<t>Behind<\/t>/);
  const csv = await download(async () => {
    await page.getByTestId('dep-export').click();
    await app.getByTestId('dep-export-csv').click();
  });
  assert.match(csv.suggestedFilename(), /^PO Boost - Departments_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.csv$/);
  assert.match(await readFile(await csv.path(), 'utf8'), /^\uFEFFDepartment,POs,Ordered,Received,Still to receive,% received,% of time gone,Received against time,/);

  // A department's page: its figures, top suppliers, people and POs.
  await row('TEST-ENTITY').getByTestId('entity-link').click();
  const dpt = app.getByTestId('department-page');
  await dpt.waitFor();
  assert.equal(await app.getByTestId('nav-departments').getAttribute('aria-current'), 'page');
  assert.equal(await dpt.getByTestId('dpt-name').innerText(), 'TEST-ENTITY');
  await waitUntil(() => document.querySelector('[data-testid="dpt-kpi-pace"]')?.dataset.status === 'behind');
  assert.deepEqual(await dpt.getByTestId('dpt-suppliers-row').evaluateAll((rows) => rows.map((r) => r.dataset.key)), ['SUP-TEST-1']);
  assert.equal(await dpt.getByTestId('dpt-people-row').count(), 1);
  assert.equal(await dpt.getByTestId('dpt-period').getAttribute('data-value'), 'all', 'the period chosen stays for the tab');
  assert.deepEqual(await dpt.getByTestId('dpt-pos-table-row').evaluateAll((rows) => rows.map((r) => r.dataset.po).sort()), ['97201', '97202', '97211']);
  await dpt.getByTestId('dpt-kpi-pace').click();
  await drill.waitFor();
  await app.keyboard.press('Escape');
  await drill.waitFor({ state: 'detached' });
  assert.deepEqual(await auditUi(), [], 'department page');
  await shot('department-page');
  // Printed: no controls, the figures stay.
  await app.emulateMedia({ media: 'print' });
  assert.equal(await dpt.getByTestId('dpt-kpis').isVisible(), true);
  assert.equal(await dpt.getByTestId('dpt-toolbar').isVisible(), false);
  await app.emulateMedia({ media: 'screen' });
  // The supplier links on: back to the supplier's page.
  await dpt.getByTestId('dpt-suppliers').getByTestId('entity-link').click();
  await app.getByTestId('supplier-page').waitFor();
  assert.deepEqual(scriptErrors, []);
});

test('quick search finds suppliers and departments and opens their pages; turned off, the pages and links go', async () => {
  await app.getByTestId('nav-home').click();
  await app.keyboard.press('Control+K');
  const palette = app.getByTestId('palette');
  await palette.waitFor();
  await palette.getByTestId('palette-input').fill('fabrikam');
  const option = palette.locator('[data-testid="palette-option"][data-kind="entity"]').first();
  await option.waitFor();
  assert.match(await option.innerText(), /FABRIKAM\s+Supplier · SUP-TEST-3 · 2 POs/);
  await shot('quick-search', { fullPage: false });
  await palette.getByTestId('palette-input').press('Enter');
  // The supplier's page drawn (another supplier's may still be shown a moment).
  await app.waitForFunction(() => document.querySelector('[data-testid="sup-name"]')?.textContent === 'FABRIKAM', null, { timeout: 10000 });
  await app.keyboard.press('Control+K');
  await palette.waitFor();
  await palette.getByTestId('palette-input').fill('finance');
  await palette.locator('[data-testid="palette-option"][data-kind="entity"][data-key^="department:"]').first().click();
  await app.getByTestId('department-page').waitFor();
  assert.equal(await app.getByTestId('dpt-name').innerText(), 'FINANCE');
  await shot('department-finance');

  // Settings: department scorecards off, then supplier pages off: their menu entry and links go, names stay.
  await app.getByTestId('nav-settings').click();
  await app.getByTestId('settings-tab-features').click();
  for (const id of ['departments', 'suppliers']) {
    await app.getByTestId(`feature-${id}`).uncheck();
    await waitUntil((f) => chrome.storage.local.get('settings').then(({ settings }) => settings?.features?.[f] === false), id);
  }
  await waitUntil(() => !document.querySelector('[data-testid="nav-departments"]'));
  await app.getByTestId('nav-orders').click();
  const row = app.getByTestId('talentia-table').locator('tr[data-po="97201"]');
  await row.waitFor({ timeout: 20000 });
  assert.equal(await row.locator('td.col-supplier').innerText(), 'NORTHWIND IT');
  assert.equal(await row.locator('[data-testid="entity-link"]').count(), 0);
  await app.evaluate(() => { location.hash = '#supplier?code=SUP-TEST-1'; });
  await waitUntil(() => !location.hash.startsWith('#supplier'));
  assert.equal(await app.getByTestId('supplier-page').count(), 0, 'a page turned off does not show');
  await app.getByTestId('nav-settings').click();
  await app.getByTestId('settings-tab-features').click();
  for (const id of ['departments', 'suppliers']) await app.getByTestId(`feature-${id}`).check();
  await app.getByTestId('nav-departments').waitFor();
  assert.deepEqual(scriptErrors, []);
});
