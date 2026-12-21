// End-to-end test of Finance 1.66: the overview compared with last year, its lead times and dormant commitments, and
// their reports. Against the local Talentia mock (signed in), in Chrome for Testing; made-up POs dated from today.
// Run: node --test --test-concurrency=1 tests/e2e/finance.e2e.test.mjs   (from po-boost/dev). Screenshots go to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { unzip } from '../helpers/unzip.mjs';
import { openPoBoost, localDay, until } from '../helpers/e2e.mjs';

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

// Days as PO Boost counts them (this computer's time zone).
const now = new Date();
const today = localDay(now);
const ago = (n) => localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n));
const plus = (iso, n) => localDay(new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)) + n));
const lastDayOf = (y, m) => new Date(y, m + 1, 0).getDate();
const yearAgo = localDay(new Date(now.getFullYear() - 1, now.getMonth(), Math.min(now.getDate(), lastDayOf(now.getFullYear() - 1, now.getMonth()))));

const NORTHWIND = { fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'NORTHWIND IT', libelleTiersCourt: 'NORTHWIND IT' };
const CONTOSO = { fkFournisseur: 'SUP-TEST-2', raisonSocialeTiers: 'CONTOSO SECURITY', libelleTiersCourt: 'CONTOSO SECURITY' };
const FABRIKAM = { fkFournisseur: 'SUP-TEST-3', raisonSocialeTiers: 'FABRIKAM', libelleTiersCourt: 'FABRIKAM' };
const ADATUM = { fkFournisseur: 'SUP-TEST-4', raisonSocialeTiers: 'ADATUM CONSULTING', libelleTiersCourt: 'ADATUM CONSULTI' };
const po = (n, supplier, extra) => ({
  numeroEngagement: n, libelle: `Finance ${n}`, statusEngagement: '2', fkCodeService: 'TEST-ENTITY', montantReception: 0, montantFacture: '0', ...supplier, ...extra,
});
const received = (n, supplier, extra) => po(n, supplier, { statusEngagement: '3', valueSatut: 'Réceptionné', montantReception: extra.montantEngage, receptionBy: 'jdoe', ...extra });
// This fiscal year's POs (dated today), last year's to the same day (received in full: in Talentia's full list only), and
// older ones still open: two of them dormant (nothing received for over 3 months), one received from lately.
const ORDERS = [
  po('97101', NORTHWIND, { montantEngage: 12000, dateEngagement: today, dateValidation: today }),
  po('97102', CONTOSO, { montantEngage: 3000, dateEngagement: today, dateValidation: today, fkCodeService: 'IT_INFRA' }),
  received('97111', NORTHWIND, { montantEngage: 10000, dateEngagement: yearAgo, dateValidation: plus(yearAgo, 2), dateReception: plus(yearAgo, 30) }),
  received('97112', FABRIKAM, { montantEngage: 4000, dateEngagement: yearAgo, dateValidation: plus(yearAgo, 4), dateReception: plus(yearAgo, 20) }),
  po('97121', ADATUM, { montantEngage: 9000, montantReception: 2000, dateEngagement: ago(200), dateValidation: ago(195), dateReception: ago(150), receptionBy: 'jdoe' }),
  po('97122', FABRIKAM, { montantEngage: 6000, dateEngagement: ago(120), dateValidation: ago(118), isBloque: 'true', fkCodeService: 'IT_INFRA' }),
  po('97123', NORTHWIND, { montantEngage: 5000, montantReception: 1000, dateEngagement: ago(60), dateValidation: ago(59), dateReception: ago(10), receptionBy: 'jdoe' }),
];
// What the overview compares (fiscal years from January): this one to today, against last year's to the same day.
const fyFrom = `${now.getFullYear()}-01-01`;
const lastFrom = `${now.getFullYear() - 1}-01-01`;
const ordered = (from, to, supplier = null) => ORDERS.filter((o) => o.dateEngagement >= from && o.dateEngagement <= to && (!supplier || o.fkFournisseur === supplier))
  .reduce((s, o) => s + o.montantEngage, 0);

// A choice a page remembers across sessions (1.66, lib/prefs-memory.js), or null.
const recalled = (key) => app.evaluate((k) => JSON.parse(localStorage.getItem('poBoost.prefs') || '{}')[k] ?? null, key);

// The page's state, checked from here until true.
const waitUntil = (fn, arg, options) => until(() => app.evaluate(fn, arg), { what: String(fn), ...options });

async function auditUi() {
  return app.evaluate(() => {
    const problems = [];
    const show = (el) => el.outerHTML.replace(/\s+/g, ' ').slice(0, 140);
    for (const b of document.querySelectorAll('button')) {
      if (b.getAttribute('type') !== 'button') problems.push(`type: ${show(b)}`);
      if (!(b.textContent || '').trim() && !(b.getAttribute('aria-label') || '').trim()) problems.push(`no name: ${show(b)}`);
    }
    const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
    for (const id of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) problems.push(`duplicate id: ${id}`);
    for (const el of document.querySelectorAll('input, select')) {
      if (el.type === 'hidden' || el.closest('.sr-only')) continue;
      const named = el.labels?.length || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby');
      if (!named) problems.push(`no label: ${show(el)}`);
    }
    return problems;
  });
}

// (1.91) A report of POs asks PO only or PO with lines before it saves: PO only, as before.
async function poOnly(page, button) {
  await button.click();
  const dialog = page.getByTestId('rp-export-dialog');
  await dialog.getByTestId('xc-what-po').check();
  await dialog.getByTestId('rp-xl-go').click();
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
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'finance', build: { base: mock.url }, launch: { acceptDownloads: true }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('Finance overview compared with last year: each key figure\'s change, last year\'s months beside this year\'s, each supplier\'s change; off for All', async () => {
  await app.getByTestId('nav-overview').click();
  await app.getByTestId('ov-scope-mine').click();
  await app.getByTestId('ov-period').selectOption('fy');
  const toggle = app.getByTestId('ov-compare');
  await toggle.waitFor({ timeout: 30000 });
  assert.equal(await toggle.isChecked(), false, 'off by default');
  assert.equal(await app.getByTestId('ov-kpi-change').count(), 0);
  // Talentia's full list read (last year's POs received in full are only there), then compared.
  await app.getByTestId('ov-coverage').getByTestId('full-list-at').waitFor({ timeout: 30000 });
  // The ledger kept in buckets (1.66, lib/store.js), not in one key.
  const keys = await app.evaluate(async () => Object.keys(await chrome.storage.local.get(null)).filter((k) => k.startsWith('poLedger')));
  assert.ok(keys.includes('poLedger:meta') && !keys.includes('poLedger') && keys.some((k) => /^poLedger:\d+$/.test(k)), keys.join());
  await toggle.check();
  const cur = ordered(fyFrom, today);
  const was = ordered(lastFrom, yearAgo);
  const kpi = app.getByTestId('ov-kpi-ordered');
  await waitUntil((v) => document.querySelector('[data-testid="ov-kpi-ordered"] [data-testid="ov-kpi-change"]')?.dataset.change === v, String(Math.round(((cur - was) / was) * 10000) / 10000));
  const change = kpi.getByTestId('ov-kpi-change');
  assert.equal(await change.getAttribute('data-dir'), cur > was ? 'up' : 'down');
  assert.match(await change.innerText(), new RegExp(`^${cur > was ? '\\+' : '\u2212'}${Math.round((Math.abs(cur - was) / was) * 100)}%`));
  assert.match(await change.getAttribute('data-tip'), new RegExp(`^Fiscal year ${now.getFullYear() - 1}, .+: €${was.toLocaleString('en-GB')}\\.00$`));
  assert.equal(await app.getByTestId('ov-kpi-change').count(), 6, 'each key figure');
  assert.equal(await app.getByTestId('ov-kpi-received').getByTestId('ov-kpi-change').getAttribute('data-dir'), 'down', 'last year\'s were received in full');
  assert.match(await app.getByTestId('ov-compare-span').innerText(), /^Compared to date: POs dated until .+, against those dated 01 Jan \d{4} to .+\.$/);
  // By supplier: NORTHWIND IT up or down on last year, CONTOSO SECURITY new this year.
  const supplierChange = (name) => app.getByTestId('ov-supplier').filter({ hasText: name }).getByTestId('ov-supplier-change');
  assert.equal(await supplierChange('CONTOSO SECURITY').getAttribute('data-dir'), 'new');
  assert.match(await supplierChange('CONTOSO SECURITY').innerText(), /^New\s+\(Fiscal year \d{4}, .+: €0\.00\)$/, 'and for screen readers, what it was');
  const north = [ordered(fyFrom, today, 'SUP-TEST-1'), ordered(lastFrom, yearAgo, 'SUP-TEST-1')];
  assert.equal(Number(await supplierChange('NORTHWIND IT').getAttribute('data-change')), Math.round(((north[0] - north[1]) / north[1]) * 10000) / 10000);
  // Month by month: last year's same month outlined beside this one's, in the legend and the screen readers' table.
  const months = app.getByTestId('ov-months');
  await months.locator(`[data-testid="chart-col"][data-key="${today.slice(0, 7)}"] [data-testid="chart-prev"]`).waitFor();
  assert.match(await months.locator('.ch-legend').innerText(), new RegExp(`Fiscal year ${now.getFullYear() - 1}`));
  assert.equal(await months.locator('table.sr-only thead th').last().innerText(), `Fiscal year ${now.getFullYear() - 1}`);
  assert.match(await months.locator('[data-testid="chart-col"]').last().getAttribute('data-tip'), /A year before \(December \d{4}\): €/);
  // Kept for the browser tab.
  assert.equal(await recalled('overview.compare'), true, 'remembered across sessions (lib/prefs-memory.js)');
  assert.deepEqual(await auditUi(), [], 'compared');
  await app.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  await shot('ov-compare');
  // In French: its words and figures.
  await app.getByTestId('lang-fr').click();
  await app.locator('label.ov-compare', { hasText: 'Comparer à l’année précédente' }).waitFor();
  assert.match(await kpi.getByTestId('ov-kpi-change').locator(':scope > span:not(.sr-only, .icon)').innerText(), /^[+\u2212]\d+\s%$/);
  assert.match(await app.getByTestId('ov-compare-span').innerText(), /^Comparaison à date\u00a0: commandes datées jusqu’au /);
  await shot('ov-compare-fr');
  await app.getByTestId('lang-en').click();
  await app.locator('label.ov-compare', { hasText: 'Compare with last year' }).waitFor();
  // "All" has no year before: the toggle is off and says why; the choice comes back with a fiscal year.
  await app.getByTestId('ov-period').selectOption('all');
  await waitUntil(() => document.querySelector('[data-testid="ov-compare"]')?.disabled === true);
  assert.equal(await toggle.isChecked(), false);
  assert.match(await app.locator('label.ov-compare').getAttribute('title'), /“All” has no year before/);
  assert.equal(await app.getByTestId('ov-kpi-change').count(), 0);
  assert.equal(await app.getByTestId('ov-compare-span').count(), 0);
  await app.getByTestId('ov-period').selectOption('fy');
  await waitUntil(() => document.querySelector('[data-testid="ov-compare"]')?.checked === true);
  assert.equal(await app.getByTestId('ov-kpi-change').count(), 6);
  // Printed as shown: the changes stay, the toolbar's controls too.
  await app.emulateMedia({ media: 'print' });
  assert.equal(await kpi.getByTestId('ov-kpi-change').isVisible(), true);
  await app.emulateMedia({ media: 'screen' });
  await toggle.uncheck();
  await waitUntil(() => !document.querySelector('[data-testid="ov-kpi-change"]'));
  assert.deepEqual(scriptErrors, []);
});

test('Finance overview: lead times, their medians and how many POs each counts, by department, supplier or requester', async () => {
  await app.getByTestId('nav-overview').click();
  await app.getByTestId('ov-period').selectOption('all');
  const card = app.getByTestId('ov-leadtimes');
  await card.waitFor({ timeout: 20000 });
  const stat = async (k) => {
    const el = card.getByTestId(`ov-lead-${k}`);
    return [await el.getAttribute('data-median'), await el.getAttribute('data-count')];
  };
  // To approval: 0, 0, 2, 4, 5, 2 and 1 days; to the first receipt: 28, 16, 45 and 49; to the end (received in full): 28, 16.
  await waitUntil(() => document.querySelector('[data-testid="ov-lead-end"]')?.dataset.count === '2');
  assert.deepEqual([await stat('approval'), await stat('receipt'), await stat('end')], [['2', '7'], ['36.5', '4'], ['22', '2']]);
  assert.match(await card.getByTestId('ov-lead-receipt').innerText(), /Approval to first receipt\s+36\.5 days\s+median of 4 POs/);
  assert.match(await card.getByTestId('ov-lead-receipt').getAttribute('data-tip'), /average 34\.5 days, over 4 POs/);
  assert.deepEqual(await card.getByTestId('ov-lead-row').evaluateAll((rows) => rows.map((r) => [r.dataset.key, r.cells[1].textContent])), [['TEST-ENTITY', '5'], ['IT_INFRA', '2']]);
  await card.getByTestId('ov-lead-by').selectOption('supplier');
  assert.deepEqual(await card.getByTestId('ov-lead-row').evaluateAll((rows) => rows.map((r) => [r.querySelector('th').textContent, r.cells[1].textContent])),
    [['NORTHWIND IT', '3'], ['FABRIKAM', '2'], ['ADATUM CONSULTING', '1'], ['CONTOSO SECURITY', '1']], 'the most POs first');
  assert.equal(await recalled('overview.leadBy'), 'supplier');
  await card.getByTestId('ov-lead-by').selectOption('requester');
  assert.deepEqual(await card.getByTestId('ov-lead-row').evaluateAll((rows) => rows.map((r) => r.dataset.key)), ['jdoe']);
  await card.getByTestId('ov-lead-by').selectOption('department');
  // It follows the status filter: received or closed POs only.
  await app.getByTestId('ov-state').selectOption('completed');
  await waitUntil(() => document.querySelector('[data-testid="ov-lead-approval"]')?.dataset.count === '2');
  assert.deepEqual(await stat('approval'), ['3', '2']);
  await app.getByTestId('ov-state').selectOption('all');
  await waitUntil(() => document.querySelector('[data-testid="ov-lead-approval"]')?.dataset.count === '7');
  assert.deepEqual(await auditUi(), [], 'lead times');
  await app.evaluate(() => document.querySelector('[data-testid="ov-leadtimes"]').scrollIntoView({ block: 'center' }));
  await shot('ov-leadtimes');
  assert.deepEqual(scriptErrors, []);
});

test('Finance overview: dormant commitments, whatever their date, after the months set in Settings; their report as Excel and CSV, in the finance pack', async () => {
  await app.getByTestId('nav-overview').click();
  await app.getByTestId('ov-period').selectOption('fy');
  const card = app.getByTestId('ov-dormant');
  await card.waitFor({ timeout: 20000 });
  // 97121: last received 150 days ago; 97122: approved 118 days ago, nothing received, blocked; 97123 received lately.
  assert.equal(await card.getAttribute('data-count'), '2');
  assert.deepEqual(await card.getByTestId('ov-dormant-row').evaluateAll((rows) => rows.map((r) => r.dataset.po)), ['97121', '97122'], 'the longest without receipt first');
  assert.equal(await card.getByTestId('ov-dormant-sum').innerText(), '€13,000 left on 2 POs');
  assert.equal(await card.locator('[data-po="97122"]').getByTestId('ov-dormant-blocked').innerText(), 'Blocked');
  assert.match(await card.locator('[data-po="97121"] .sub[data-tip]').getAttribute('data-tip'), /^Last receipt on /);
  assert.match(await card.locator('[data-po="97122"] .sub[data-tip]').getAttribute('data-tip'), /^Approved on .+, nothing received since$/);
  // A PO's number opens its page, as elsewhere.
  await card.locator('[data-po="97121"]').getByTestId('po-open').click();
  await app.getByTestId('po-details').waitFor();
  await app.keyboard.press('Escape');
  await app.getByTestId('po-details').waitFor({ state: 'detached' });
  assert.deepEqual(await auditUi(), [], 'dormant commitments');
  await app.evaluate(() => document.querySelector('[data-testid="ov-dormant"]').scrollIntoView({ block: 'center' }));
  await shot('ov-dormant');

  // After 4 months (Settings & help, Finance): 97122 (under 4 months) is not dormant yet.
  await app.getByTestId('nav-settings').click();
  await app.getByTestId('settings-tab-finance').click();
  const months = app.getByTestId('pref-dormant');
  assert.equal(await months.inputValue(), '3');
  assert.deepEqual((await months.locator('option').allInnerTexts()).slice(0, 2), ['2 months without receipt', '3 months without receipt (default)']);
  await months.selectOption('4');
  await waitUntil(() => chrome.storage.local.get('settings').then(({ settings }) => settings?.finance?.dormantMonths === 4));
  await app.getByTestId('nav-overview').click();
  await waitUntil(() => document.querySelector('[data-testid="ov-dormant"]')?.dataset.count === '1');
  assert.match(await card.innerText(), /nothing received for 4 months or more/);

  // Its report: from the card, with the scope and status of the overview.
  await card.getByTestId('ov-dormant-report').click();
  const page = app.getByTestId('reports');
  const report = page.getByTestId('rp-dormant');
  await report.waitFor({ timeout: 20000 });
  await waitUntil(() => document.activeElement?.dataset.testid === 'rp-dormant');
  assert.equal(await report.getAttribute('data-count'), '1');
  assert.match(await report.innerText(), /nothing received for 4 months or more/);
  assert.equal(await report.getByTestId('rp-meta').innerText(), '1 PO · €7,000');
  await app.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  await shot('rp-dormant');
  const xlsx = await workbook(await download(() => poOnly(app, report.getByTestId('rp-dormant-xlsx'))));
  assert.deepEqual(sheetsOf(xlsx), ['Dormant commitments']);
  assert.match(xlsx['xl/worksheets/sheet1.xml'], /<t>Months without receipt<\/t>[\s\S]*<t>97121<\/t>[\s\S]*<t>ADATUM CONSULTING<\/t>[\s\S]*<v>9000<\/v><\/c><c r="J2" s="4"><v>2000<\/v><\/c><c r="K2" s="4"><v>7000<\/v>/);
  const csv = await download(() => poOnly(app, report.getByTestId('rp-dormant-csv')));
  assert.match(csv.suggestedFilename(), /^PO Boost - Dormant commitments_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.csv$/);
  const text = await readFile(await csv.path(), 'utf8');
  assert.ok(text.startsWith('\uFEFFPO,Description,Supplier,Requester,Department,Approved on,Last receipt,Months without receipt,Ordered,Received,Still to receive,Blocked\r\n'), text.slice(0, 140));
  assert.match(text, new RegExp(`\\r\\n97121,Finance 97121,ADATUM CONSULTING,jdoe,TEST-ENTITY,${ago(195)},${ago(150)},[45],9000\\.00,2000\\.00,7000\\.00,\\r\\nTotal,,,,,,,,9000\\.00,2000\\.00,7000\\.00,\\r\\n$`));
  // Year over year and lead times, each with their file; the finance pack holds them all. Suppliers this year or last
  // year to the same day: ADATUM CONSULTING's PO is this fiscal year's from late July.
  await page.getByTestId('rp-period').selectOption('fy');
  const yoy = page.getByTestId('rp-yoy');
  await waitUntil((n) => document.querySelector('[data-testid="rp-yoy"]')?.dataset.count === n, String(ago(200) >= fyFrom ? 4 : 3));
  const yoyCsv = await readFile(await (await download(() => yoy.getByTestId('rp-yoy-csv').click())).path(), 'utf8');
  assert.match(yoyCsv, /^\uFEFFSupplier,Supplier code,Ordered 1 Jan \d{4} to .+,Ordered 1 Jan \d{4} to .+,Change,Change \(%\)\r\n/);
  assert.match(yoyCsv, /\r\nCONTOSO SECURITY,SUP-TEST-2,3000\.00,0\.00,3000\.00,\r\n/);
  assert.match(yoyCsv, /\r\nFABRIKAM,SUP-TEST-3,\d+\.00,4000\.00,-?\d+\.00,-?\d+\.\d%\r\n/);
  await page.getByTestId('rp-period').selectOption('all');
  await waitUntil(() => document.querySelector('[data-testid="rp-yoy-xlsx"]')?.disabled === true);
  assert.equal(await page.getByTestId('rp-leadTimes').getByTestId('rp-meta').innerText(), '7 POs');
  const lead = await workbook(await download(() => poOnly(app, page.getByTestId('rp-leadTimes-xlsx'))));
  assert.deepEqual(sheetsOf(lead), ['Lead times', 'Lead times by PO']);
  assert.match(lead['xl/worksheets/sheet1.xml'], /<t>All POs<\/t>[\s\S]*?<v>7<\/v>/);
  assert.match(lead['xl/worksheets/sheet2.xml'], /<t>97111<\/t>[\s\S]*<t>Received in full<\/t>/);
  assert.match(await yoy.getByTestId('rp-meta').innerText(), /“All” has no year before/);
  const pack = await workbook(await download(() => page.getByTestId('rp-pack').click()));
  assert.deepEqual(sheetsOf(pack).filter((s) => /Dormant|Lead|Year over/.test(s)), ['Dormant commitments', 'Lead times', 'Lead times by PO'], '"All": no year over year');
  await page.getByTestId('rp-period').selectOption('fy');
  await waitUntil(() => document.querySelector('[data-testid="rp-yoy-xlsx"]')?.disabled === false);
  const fyPack = await workbook(await download(() => page.getByTestId('rp-pack').click()));
  assert.deepEqual(sheetsOf(fyPack).filter((s) => /Dormant|Lead|Year over/.test(s)), ['Year over year', 'Dormant commitments', 'Lead times', 'Lead times by PO']);
  assert.deepEqual(await auditUi(), [], 'reports');

  // Back to the default: the Finance settings' reset.
  await app.getByTestId('nav-settings').click();
  await app.getByTestId('settings-tab-finance').click();
  await app.getByTestId('settings-reset-finance').click();
  await waitUntil(() => chrome.storage.local.get('settings').then(({ settings }) => settings?.finance?.dormantMonths === 3));
  assert.deepEqual(scriptErrors, []);
});

// ----- 1.66 (2): any period, the drill-down, the month-end closing pack, the forecast

const month = today.slice(0, 7);
const drillOf = () => app.getByTestId('po-drill');
const drillRows = () => drillOf().getByTestId('drill-row').evaluateAll((trs) => trs.map((tr) => tr.dataset.po));
const closeDrill = async () => {
  await drillOf().getByTestId('po-drill-close').click();
  await drillOf().waitFor({ state: 'detached' });
};

test('any period: a month, a quarter or some days on the overview, Spend analysis and Reports; compared with the same a year before', async () => {
  await app.getByTestId('nav-overview').click();
  await app.getByTestId('ov-scope-mine').click();
  const select = app.getByTestId('ov-period');
  assert.deepEqual(await select.locator('option').evaluateAll((os) => os.map((o) => o.value)), ['fy', 'lastFy', '12m', 'all', 'month', 'quarter', 'range']);
  // This month: the two POs dated today; against the same month a year before, to the same day.
  await select.selectOption('month');
  const monthInput = app.getByTestId('ov-period-month');
  assert.equal(await monthInput.inputValue(), month);
  await waitUntil(() => document.querySelector('[data-testid="ov-kpi-ordered"]')?.dataset.value === '15000');
  assert.equal(await recalled('overview.period'), `m:${month}`);
  await app.getByTestId('ov-compare').check();
  await waitUntil(() => !!document.querySelector('[data-testid="ov-kpi-ordered"] [data-testid="ov-kpi-change"]'));
  assert.equal(await app.getByTestId('ov-kpi-ordered').getByTestId('ov-kpi-change').getAttribute('data-change'), String(Math.round(((15000 - 14000) / 14000) * 10000) / 10000));
  assert.match(await app.getByTestId('ov-compare-span').innerText(), /^Compared to date: /);
  await app.getByTestId('ov-compare').uncheck();
  // This fiscal quarter.
  await select.selectOption('quarter');
  const q = Math.floor(now.getMonth() / 3) + 1;
  assert.equal(await app.getByTestId('ov-period-quarter').inputValue(), `q:${now.getFullYear()}-Q${q}`);
  assert.match(await app.getByTestId('ov-span').innerText(), new RegExp(`^POs dated 01 \\w+ ${now.getFullYear()} to `));
  // Some days: only 97122 was dated then; the wrong way round, nothing changes.
  await select.selectOption('range');
  await app.getByTestId('ov-period-from').fill(ago(130));
  await app.getByTestId('ov-period-to').fill(ago(100));
  await waitUntil(() => document.querySelector('[data-testid="ov-kpi-ordered"]')?.dataset.value === '6000');
  assert.equal(await recalled('overview.period'), `r:${ago(130)}..${ago(100)}`);
  await app.getByTestId('ov-period-from').fill(ago(90));
  assert.equal(await app.getByTestId('ov-period-from').getAttribute('aria-invalid'), 'true');
  assert.equal(await recalled('overview.period'), `r:${ago(130)}..${ago(100)}`);
  assert.deepEqual(await auditUi(), [], 'any period');
  await app.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  await shot('ov-period-range');
  // Reset filters: the page as it opens, its choices forgotten.
  await app.getByTestId('ov-reset-filters').click();
  await waitUntil(() => document.querySelector('[data-testid="ov-period"]')?.value === 'fy' && document.querySelector('[data-testid="ov-reset-filters"]')?.hidden);
  assert.equal(await recalled('overview.period'), null);
  await app.getByTestId('ov-scope-mine').click();
  // Spend analysis: the period in its address, a month too.
  await app.getByTestId('nav-analysis').click();
  await app.getByTestId('ana-scope-mine').click();
  await app.getByTestId('ana-period').selectOption('month');
  await app.getByTestId('ana-period-month').waitFor();
  await waitUntil((m) => location.hash.includes(`period=m%3A${m}`), month);
  await app.getByTestId('ana-table').waitFor({ timeout: 20000 });
  assert.equal(await app.getByTestId('ana-totals').locator('td').first().innerText(), '2');
  await app.getByTestId('ana-period').selectOption('fy');
  // Reports: the finance pack of some days, named after them.
  await app.getByTestId('nav-reports').click();
  const page = app.getByTestId('reports');
  await page.getByTestId('rp-period').selectOption('range');
  await page.getByTestId('rp-period-from').fill(ago(130));
  await page.getByTestId('rp-period-to').fill(ago(100));
  await waitUntil(() => document.querySelector('[data-testid="rp-pos"]')?.dataset.count === '1');
  const pack = await download(() => page.getByTestId('rp-pack').click());
  assert.match(pack.suggestedFilename(), new RegExp(`^PO Boost - Finance pack ${ago(130)} to ${ago(100)}_`));
  const summary = (await workbook(pack))['xl/worksheets/sheet1.xml'];
  assert.match(summary, new RegExp(`<t>Period</t>[\\s\\S]*<t>\\d{2} \\w{3,4} \\d{4} – \\d{2} \\w{3,4} \\d{4}: POs dated`));
  await page.getByTestId('rp-period').selectOption('fy');
  assert.deepEqual(scriptErrors, []);
});

test('drill-down: every figure opens the POs it counts, searched, sorted and exported; a PO opens from there', async () => {
  await app.getByTestId('nav-overview').click();
  await app.getByTestId('ov-period').selectOption('all');
  await app.getByTestId('ov-kpi-ordered').waitFor();
  // A key figure: its POs and their total.
  await app.getByTestId('ov-kpi-ordered').click();
  await drillOf().waitFor();
  assert.deepEqual((await drillRows()).sort(), ['97101', '97102', '97111', '97112', '97121', '97122', '97123']);
  const totals = drillOf().getByTestId('po-drill-totals');
  assert.deepEqual([await totals.getAttribute('data-count'), await totals.getAttribute('data-amount')], ['7', await app.getByTestId('ov-kpi-ordered').getAttribute('data-value')]);
  assert.equal((await drillRows())[0], '97101', 'the largest first');
  // Searched; sorted by another column; exported as shown.
  await drillOf().getByTestId('po-drill-search').fill('fabrikam');
  await waitUntil(() => document.querySelector('[data-testid="po-drill-totals"]')?.dataset.count === '2');
  assert.deepEqual((await drillRows()).sort(), ['97112', '97122']);
  assert.match(await totals.innerText(), /^2 POs · Ordered: €10,000\.00 · of 7$/);
  await drillOf().getByTestId('sort-po').click();
  assert.deepEqual(await drillRows(), ['97112', '97122']);
  const [file] = await Promise.all([app.waitForEvent('download'), (async () => {
    await drillOf().getByTestId('po-drill-export').click();
    await app.getByTestId('po-drill-export-xlsx').click();
  })()]);
  const sheet = (await workbook(file))['xl/worksheets/sheet1.xml'];
  assert.match(sheet, /<t>97112<\/t>[\s\S]*<t>97122<\/t>/);
  assert.doesNotMatch(sheet, /<t>97101<\/t>/);
  assert.deepEqual(await auditUi(), [], 'drill-down');
  await app.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  await shot('po-drill');
  // A PO opens its details (the list closes first).
  await drillOf().locator('[data-po="97122"]').getByTestId('po-open').click();
  await app.getByTestId('po-details').waitFor();
  assert.equal(await drillOf().count(), 0);
  await app.keyboard.press('Escape');
  await app.getByTestId('po-details').waitFor({ state: 'detached' });
  // A month's column, from the keyboard too; a part of the split; a supplier's amount; a lead time.
  await app.getByTestId('ov-period').selectOption('fy');
  const column = app.locator(`[data-testid="chart-col"][data-key="${month}"]`);
  await column.waitFor();
  await column.focus();
  await app.keyboard.press('Enter');
  await drillOf().waitFor();
  assert.ok((await drillRows()).includes('97101'));
  assert.ok(!(await drillRows()).includes('97121'));
  await closeDrill();
  await app.getByTestId('ov-split').getByTestId('ov-split-open').first().click();
  await drillOf().waitFor();
  await closeDrill();
  await app.getByTestId('ov-supplier').filter({ hasText: 'CONTOSO SECURITY' }).getByTestId('ov-supplier-open').click();
  await drillOf().waitFor();
  assert.deepEqual(await drillRows(), ['97102']);
  await closeDrill();
  await app.getByTestId('ov-period').selectOption('all');
  await app.getByTestId('ov-lead-receipt').click();
  await drillOf().waitFor();
  assert.deepEqual((await drillRows()).sort(), ['97111', '97112', '97121', '97123']);
  assert.match(await drillOf().locator('[data-po="97121"] td').last().innerText(), /^45 days$/);
  await closeDrill();
  await app.getByTestId('ov-dormant-sum').click();
  await drillOf().waitFor();
  assert.deepEqual(await drillRows(), ['97121', '97122']);
  await closeDrill();
  // Spend analysis: a cell opens the POs of its group and column.
  await app.getByTestId('nav-analysis').click();
  await app.getByTestId('ana-period').selectOption('all');
  await app.getByTestId('ana-by').selectOption('supplier');
  await app.getByTestId('ana-split').selectOption('parts');
  const row = app.getByTestId('ana-table').locator('tr[data-key="SUP-TEST-1"]');
  await row.waitFor({ timeout: 20000 });
  await row.locator('[data-testid="ana-cell"][data-col="toReceive"]').click();
  await app.getByTestId('ana-drill').waitFor();
  assert.deepEqual((await app.getByTestId('ana-drill').getByTestId('ana-po').evaluateAll((trs) => trs.map((tr) => tr.dataset.po))).sort(), ['97101', '97123']);
  await app.getByTestId('ana-drill').getByTestId('ana-drill-close').click();
  // Reports: a report's POs.
  await app.getByTestId('nav-reports').click();
  await app.getByTestId('rp-dormant-view').click();
  await drillOf().waitFor();
  assert.deepEqual(await drillRows(), ['97121', '97122']);
  await closeDrill();
  assert.deepEqual(scriptErrors, []);
});

test('month-end closing pack: one Excel file for the month being closed, or another one, with its receipts, approvals, accruals and the rest', async () => {
  await app.getByTestId('nav-reports').click();
  const card = app.getByTestId('rp-closing');
  await card.waitFor({ timeout: 20000 });
  // Finance validates last month's receipts on the 1st: until then, it is the month being closed.
  const closing = now.getDate() <= 1 ? localDay(new Date(now.getFullYear(), now.getMonth() - 1, 1)).slice(0, 7) : month;
  assert.equal(await card.getByTestId('rp-closing-month').inputValue(), closing);
  await card.getByTestId('rp-closing-month').fill(month);
  await waitUntil((m) => document.querySelector('[data-testid="rp-closing"]')?.dataset.month === m, month);
  const file = await download(() => card.getByTestId('rp-closing-xlsx').click());
  assert.match(file.suggestedFilename(), new RegExp(`^PO Boost - Month-end closing ${month}_\\d{4}-\\d{2}-\\d{2}_\\d{2}-\\d{2}-\\d{2}\\.xlsx$`));
  const files = await workbook(file);
  assert.deepEqual(sheetsOf(files), ['Summary', 'Receipts booked', 'Receipts missing', 'Approved', 'Closed', 'Received not invoiced', 'Dormant commitments',
    'Accruals by cost centre', 'Accruals by PO']);
  // Due this month, nothing received yet (97101, 97121), not the blocked one (97122); approved this month: those dated today.
  assert.match(files['xl/worksheets/sheet3.xml'], /<t>97101<\/t>[\s\S]*<t>97121<\/t>/);
  assert.doesNotMatch(files['xl/worksheets/sheet3.xml'], /<t>97122<\/t>/);
  assert.match(files['xl/worksheets/sheet4.xml'], /<t>97101<\/t>[\s\S]*<t>97102<\/t>/);
  assert.match(files['xl/worksheets/sheet1.xml'], /<t>Receipts due in the month and missing<\/t>/);
  assert.match(files['xl/worksheets/sheet8.xml'], /<t>TEST-ENTITY<\/t>|<t>CC-TEST<\/t>/);
  await card.getByTestId('rp-closing-view').click();
  await drillOf().waitFor();
  assert.ok((await drillRows()).includes('97101'));
  await closeDrill();
  assert.deepEqual(await auditUi(), [], 'closing pack');
  await app.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  await shot('rp-closing');
  assert.deepEqual(scriptErrors, []);
});

test('forecast: each department and budget line at year end at the current pace, at risk past the alert level, in the finance pack', async () => {
  // A budget line for IT_INFRA, well below what it already commits.
  await app.evaluate((fy) => chrome.storage.local.set({ budgetLines: { v: 1, lines: [
    { id: 'b_infra', name: 'Infrastructure', fy, amount: 2000, dim: 'department', values: ['IT_INFRA'], pending: true, at: 1 },
  ] } }), now.getFullYear());
  await app.getByTestId('nav-budgets').click();
  const line = app.getByTestId('bd-line');
  await line.waitFor({ timeout: 20000 });
  const forecast = line.getByTestId('bd-forecast');
  assert.equal(await forecast.getAttribute('data-risk'), 'over');
  assert.equal(await forecast.getByTestId('bd-forecast-risk').innerText(), 'Over budget');
  assert.match(await forecast.getAttribute('data-tip'), /^Received €[\d,.]+ ÷ \d+% of the year \(gone: \d+%\) = €[\d,.]+, plus €[\d,.]+ committed beyond that: €[\d,.]+ at year end, for a budget of €2,000\.00$/);
  await line.getByTestId('bd-committed-open').click();
  await drillOf().waitFor();
  assert.ok((await drillRows()).includes('97102'));
  await closeDrill();
  assert.deepEqual(await auditUi(), [], 'budgets forecast');
  await shot('bd-forecast');
  // The overview: each department, against the lines naming it alone.
  await app.getByTestId('nav-overview').click();
  const card = app.getByTestId('ov-forecast');
  await card.waitFor({ timeout: 20000 });
  const rows = await card.getByTestId('ov-forecast-row').evaluateAll((trs) => trs.map((tr) => [tr.dataset.key, tr.dataset.risk]));
  assert.deepEqual(rows.find(([key]) => key === 'IT_INFRA'), ['IT_INFRA', 'over']);
  assert.deepEqual(rows.find(([key]) => key === 'TEST-ENTITY'), ['TEST-ENTITY', ''], 'no budget: no risk said');
  await card.locator('[data-key="IT_INFRA"]').getByTestId('ov-forecast-open').click();
  await drillOf().waitFor();
  assert.ok((await drillRows()).includes('97102'));
  await closeDrill();
  await app.evaluate(() => document.querySelector('[data-testid="ov-forecast"]').scrollIntoView({ block: 'center' }));
  await shot('ov-forecast');
  // Reports: its card, and a sheet of the finance pack.
  await app.getByTestId('nav-reports').click();
  const report = app.getByTestId('rp-forecast');
  await report.waitFor({ timeout: 20000 });
  assert.equal(await report.getByTestId('rp-meta').innerText(), '3 rows · 2 at risk', 'the line, and IT_INFRA it names alone');
  const pack = await workbook(await download(() => app.getByTestId('rp-pack').click()));
  assert.ok(sheetsOf(pack).includes('Year-end forecast'));
  await app.evaluate(() => chrome.storage.local.remove('budgetLines'));
  assert.deepEqual(scriptErrors, []);
});

test('"+ Covered" (1.67): while the user covers for a colleague, the colleague\'s POs count with Mine on the Finance pages, on by default, remembered when left out', async () => {
  // A colleague's PO, dated today.
  await mock.setScenario({ orders: [...ORDERS, po('97131', NORTHWIND, { montantEngage: 7000, dateEngagement: today, dateValidation: today, fkDemandeur: 'asmith', createdBy: 'ASMITH', fkEmetteur: 'asmith' })] });
  await app.evaluate(() => window.__poBoost.refreshOrders?.() ?? window.__poBoost.service.refreshOrders());
  await app.waitForFunction(() => window.__poBoost.service.orders.some((o) => o.number === '97131'), null, { timeout: 30000 });
  await app.getByTestId('nav-overview').click();
  await app.getByTestId('ov-scope-mine').click();
  await app.getByTestId('ov-period').selectOption('fy').catch(() => {});
  const ordered = async () => Number(await app.getByTestId('ov-kpi-ordered').getAttribute('data-value'));
  await app.getByTestId('ov-kpis').waitFor({ timeout: 20000 });
  assert.equal(await app.getByTestId('ov-covered').count(), 0, 'nobody covered for: no chip');
  const mine = await ordered();
  await app.evaluate(() => window.__poBoost.saveSettings({ covering: ['asmith'] }));
  const chip = app.getByTestId('ov-covered');
  await chip.waitFor();
  assert.equal(await chip.getAttribute('aria-pressed'), 'true', 'on by default');
  await waitUntil(async () => Number(document.querySelector('[data-testid="ov-kpi-ordered"]')?.dataset.value) > 0);
  assert.equal(await ordered(), mine + 7000, 'the colleague\'s PO counted with Mine');
  assert.match(await app.getByTestId('ov-coverage').innerText(), /colleagues you cover for/);
  await chip.click();
  assert.equal(await app.getByTestId('ov-covered').getAttribute('aria-pressed'), 'false');
  assert.equal(await ordered(), mine);
  assert.equal(await recalled('finance.covered'), false, 'remembered');
  // The same choice on Spend analysis and Reports.
  await app.getByTestId('nav-reports').click();
  assert.equal(await app.getByTestId('rp-covered').getAttribute('aria-pressed'), 'false');
  await app.getByTestId('rp-covered').click();
  assert.equal(await recalled('finance.covered'), true);
  // Everyone's counts them anyway: the chip says so, not pressable.
  await app.getByTestId('rp-scope-all').click();
  assert.equal(await app.getByTestId('rp-covered').isDisabled(), true);
  assert.deepEqual(await auditUi(), []);
  await app.evaluate(() => window.__poBoost.saveSettings({ covering: [] }));
  await app.getByTestId('rp-scope-mine').click();
  assert.equal(await app.getByTestId('rp-covered').count(), 0);
  assert.deepEqual(scriptErrors, []);
});
