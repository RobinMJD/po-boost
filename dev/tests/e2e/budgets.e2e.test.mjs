// End-to-end test of Budgets from VDoc's ledger (1.80), in the demo: the consultation's link asked for once, Update from
// VDoc (the consultation's page and its three tables, then the POs' lines from Talentia), the table by budget line and a
// line's POs, the export for the user's budget workbook, the checks' chips, and a budget file imported. Nothing leaves
// the browser. Run: node --test --test-concurrency=1 tests/e2e/budgets.e2e.test.mjs (from po-boost/dev); screenshots go
// to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { openPoBoost, until } from '../helpers/e2e.mjs';

let app;
let closeBrowser;
const scriptErrors = [];
const outside = [];
const shots = process.env.E2E_SHOTS;
const shot = async (name) => {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  // Without the toasts and the tooltip, which would hide part of the page.
  await app.evaluate(() => document.querySelectorAll('.toasts .toast, [data-testid="tooltip"]').forEach((el) => { el.hidden = true; }));
  await app.screenshot({ path: path.join(shots, `${name}.png`) });
};
const year = String(new Date().getFullYear());
const DEMO = 'https://talentia.demo.invalid';
const waitUntil = (fn, arg, options) => until(() => app.evaluate(fn, arg), { what: String(fn), ...options });
const ids = (locator) => locator.evaluateAll((rows) => rows.map((r) => r.dataset.id));
const toastText = (text) => app.locator('.toasts .toast', { hasText: text });

async function auditUi() {
  return app.evaluate(() => {
    const problems = [];
    const show = (el) => el.outerHTML.replace(/\s+/g, ' ').slice(0, 140);
    for (const b of document.querySelectorAll('button')) {
      if (b.getAttribute('type') !== 'button') problems.push(`type: ${show(b)}`);
      if (!(b.textContent || '').trim() && !(b.getAttribute('aria-label') || '').trim()) problems.push(`no name: ${show(b)}`);
    }
    const all = [...document.querySelectorAll('[id]')].map((e) => e.id);
    for (const id of new Set(all.filter((x, i) => all.indexOf(x) !== i))) problems.push(`duplicate id: ${id}`);
    for (const el of document.querySelectorAll('input, select')) {
      if (el.type === 'hidden' || el.closest('.sr-only')) continue;
      if (!(el.labels?.length || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby'))) problems.push(`no label: ${show(el)}`);
    }
    return problems;
  });
}

// A CSV file's rows, as PO Boost saves it (a BOM, the language's separator, quoted cells).
function csvRows(text) {
  const s = text.replace(/^\ufeff/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\r') continue;
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  return rows;
}

before(async () => {
  ({ app, close: closeBrowser } = await openPoBoost({
    name: 'budgets', build: { base: 'http://127.0.0.1:9', org: null }, errors: scriptErrors, launch: { acceptDownloads: true },
    ready: (browser) => browser.route((url) => !url.protocol.startsWith('chrome-extension'), (route) => { outside.push(route.request().url()); return route.abort(); }),
  }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  const setup = app.getByTestId('setup');
  await setup.waitFor();
  await setup.getByTestId('setup-choice-demo').click();
  await setup.getByTestId('setup-review').getByTestId('setup-use').click();
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
});

after(async () => {
  await closeBrowser?.();
});

test('the consultation: the user\'s own listed from the organization\'s budget application (1.87), else its link pasted and checked (VDoc\'s address, a document, not a PO); then Update from VDoc reads it and the POs\' lines', async () => {
  await app.getByTestId('nav-budgets').click();
  const page = app.getByTestId('budgets');
  await page.getByTestId('bl-empty').waitFor({ timeout: 20000 });
  assert.equal(await page.getByTestId('bd-lines').count(), 1, 'the user\'s own budget lines stay, below');
  await page.getByTestId('bl-start').click();
  // The organization names its budget application: the user's consultations in it, newest first, to choose from.
  const picker = app.getByTestId('bl-pick-dialog');
  await picker.waitFor({ timeout: 20000 });
  assert.match(await picker.innerText(), /VDoc lists 2 budget consultations of yours\./);
  assert.deepEqual(await picker.locator('input[name="bl-pick"]').evaluateAll((els) => els.map((e) => [e.value, e.checked])), [['880001', true], ['880002', false]]);
  assert.match(await picker.locator('label', { has: app.getByTestId('bl-pick-880002') }).innerText(), /Suivi budgétaire CC-TEST-1 \(ancien\)\s+Created \d{2} \w{3} \d{4}/);
  assert.equal(await picker.getByTestId('bl-pick-more').count(), 0, 'all listed');
  assert.deepEqual(await auditUi(), [], 'the consultations\' dialog');
  await shot('v187-budgets-pick');
  // Its link pasted instead.
  await picker.getByTestId('bl-pick-paste').click();
  await picker.waitFor({ state: 'detached' });
  const dialog = app.getByTestId('bl-link-dialog');
  await dialog.waitFor();
  assert.equal(await dialog.getByTestId('bl-link-reason').count(), 0, 'asked for: no reason said');
  assert.equal(await dialog.getByTestId('bl-link-input').getAttribute('placeholder'), 'https://…/vdoc/easysite/workplace/…/edit-document/…', 'no address of an organization');
  const input = dialog.getByTestId('bl-link-input');
  const problem = dialog.getByTestId('bl-link-problem');
  await input.fill('https://vdoc.elsewhere.example/vdoc/easysite/workplace/plugin:sys.process/edit-document/880001');
  await dialog.getByTestId('bl-link-save').click();
  assert.equal(await problem.innerText(), 'This link is not on your organization\'s VDoc.');
  await input.fill(`${DEMO}/vdoc/easysite/workplace/applications/purchase-orders-1/PurchaseProcess/edit-document/5`);
  await dialog.getByTestId('bl-link-save').click();
  assert.match(await problem.innerText(), /This is a PO's page/);
  await input.fill(`${DEMO}/vdoc/easysite/workplace/applications/budget-follow-up-0/index`);
  await dialog.getByTestId('bl-link-save').click();
  assert.match(await problem.innerText(), /This is not a VDoc document/);
  assert.deepEqual(await auditUi(), [], 'the link\'s dialog');
  await shot('v179-budgets-link');
  await dialog.getByTestId('bl-link-use-demo').click();
  await dialog.getByTestId('bl-link-save').click();
  await dialog.waitFor({ state: 'detached' });
  // VDoc's tables, then the POs' lines from Talentia, one at a time.
  await page.getByTestId('bl-progress').waitFor();
  await toastText(`Read from VDoc: 17 POs in ${year}.`).waitFor({ timeout: 120000 });
  assert.equal(await page.getByTestId('bl-progress').count(), 0);
  const stored = await app.evaluate(async () => {
    const { get } = await import('./lib/store.js');
    return { link: await get('budgetConsultation', null), ledger: JSON.stringify(await get('budgetLedger', null)) };
  });
  assert.equal(stored.link.path, '/vdoc/easysite/workplace/applications/budget-follow-up-0/BudgetProcess/edit-document/880001', 'where VDoc\'s own link led: read directly next time');
  assert.equal(stored.link.title, 'Mon suivi budgétaire CC-TEST-1');
  assert.doesNotMatch(stored.ledger, /DOE John|ROE Jane|POE Max|Note de frais|Paie /, 'no expense report\'s or payroll\'s name, no description kept');
  assert.match(await page.getByTestId('bl-consultation').innerText(), /Your consultation: Mon suivi budgétaire CC-TEST-1\./);
  assert.equal(await page.getByTestId('bl-title').innerText(), `Budgets · ${year}`);
  assert.equal(await page.getByTestId('bl-year').inputValue(), year, 'a ledger of two fiscal years: the current one first');
  assert.match(await page.getByTestId('bl-scope').innerText(), /^CC-TEST-1 - MOCK COST CENTER/);
  assert.deepEqual(scriptErrors, []);
  assert.deepEqual(outside, [], 'nothing left the browser');
});

test('by budget line: each line\'s year amount, a line opened to its POs (a split PO, last year\'s PO), "No budget line" last; the export\'s rows', async () => {
  const page = app.getByTestId('budgets');
  const lines = page.getByTestId('bl-line');
  assert.deepEqual(await ids(lines), ['BL-00002', 'BL-00019', 'BL-00011', 'BL-00006', '']);
  const amount = async (id) => Number(await page.locator(`[data-testid="bl-line"][data-id="${id}"]`).getAttribute('data-amount'));
  // 95983 9,800 + 95987 9,500 + 95946 14,500 + 95942 23,400; 95970 40,000 + 95977's 75 % (13,500) + 95874's last invoice 3,600.
  assert.deepEqual([await amount('BL-00002'), await amount('BL-00019'), await amount('BL-00006'), await amount('BL-00011')], [57200, 57100, 35640, 43900]);
  assert.equal(Number(await page.getByTestId('bl-kpi-amount').getAttribute('data-value')), 254940);
  assert.equal(Number(await page.getByTestId('bl-kpi-nonpo').getAttribute('data-value')), 10177);
  assert.match(await page.getByTestId('bl-kpi-nonpo').innerText(), /payroll, prepaid charges, expense reports/);
  assert.equal(await page.getByTestId('bl-kpi-budget').getAttribute('data-value'), '', 'no budget file yet');
  await page.locator('[data-testid="bl-line"][data-id="BL-00019"] [data-testid="bl-toggle"]').click();
  const pos = page.locator('[data-testid="bl-po"][data-line="BL-00019"]');
  await pos.first().waitFor();
  assert.deepEqual(await pos.evaluateAll((rows) => rows.map((r) => [r.dataset.po, Number(r.dataset.amount), r.dataset.split || ''])),
    [['95970', 40000, ''], ['95977', 13500, 'true'], ['95874', 3600, '']]);
  assert.match(await pos.nth(1).innerText(), /PO 95977\s+FABRIKAM\s*split · 75%/);
  assert.match(await pos.nth(2).innerText(), new RegExp(`PO 95874\\s+FABRIKAM\\s*${Number(year) - 1} PO`));
  assert.match(await pos.nth(0).getByTestId('bl-po-state').innerText(), /^ordered €40,000 · received €30,000$/);
  assert.match(await page.getByRole('columnheader', { name: 'Accrued' }).getAttribute('data-tip'), /Received but not invoiced yet/);
  assert.deepEqual(await auditUi(), [], 'by budget line');
  await shot('v179-budgets-expanded');
  await page.locator('[data-testid="bl-line"][data-id="BL-00019"] [data-testid="bl-toggle"]').click();
  await shot('v179-budgets-line');

  // The export: one row per PO and budget line (95977 twice, split), the "No budget line" ones last; the year amounts add up.
  await page.getByTestId('bl-export').click();
  await app.getByTestId('bl-export-csv').waitFor();
  await shot('v179-budgets-export');
  const [download] = await Promise.all([app.waitForEvent('download'), app.getByTestId('bl-export-csv').click()]);
  assert.equal(download.suggestedFilename().startsWith(`PO Boost - Budget ${year}`), true, download.suggestedFilename());
  const [headers, ...rows] = csvRows(await readFile(await download.path(), 'utf8'));
  assert.deepEqual(headers, ['Budget line', 'PO', 'Company', 'Supplier', 'PO description', 'Cost centre / project', 'Budget category', 'Year amount', 'Paid / invoiced', 'Accrued',
    'Still committed', 'Ordered', 'Received', 'Period', 'Split']);
  assert.equal(rows.length, 18, '17 POs, one of them on two budget lines');
  const split = rows.filter((r) => r[1] === '95977');
  assert.deepEqual(split.map((r) => [r[0], r[7], r[11], r[12], r[14]]), [['BL-00011', '4500.00', '4500.00', '0.00', 'Split: 25%'], ['BL-00019', '13500.00', '13500.00', '4500.00', 'Split: 75%']]);
  const north = rows.find((r) => r[1] === '90100');
  assert.deepEqual(north.slice(0, 13), ['BL-00006', '90100', '999001', 'NORTHWIND IT', 'PRJ-01001 - Data Engineer - A. MARTIN', 'CC-TEST-1 - MOCK COST CENTER/PRJ-TEST - Projet par défaut',
    '7) Honoraires', '19440.00', '7200.00', '0.00', '12240.00', '19440.00', '7200.00']);
  assert.match(north[13], new RegExp(`^\\d{4}-\\d{2}-\\d{2} – `));
  assert.deepEqual(rows.slice(-4).map((r) => [r[0], r[1]]).sort(), [['No budget line', '95700'], ['No budget line', '95929'], ['No budget line', '96410'], ['No budget line', '96410']]);
  assert.equal(rows.reduce((n, r) => n + Number(r[7]), 0).toFixed(2), '254940.00');
});

test('the checks\' chips filter: POs on no budget line (and why), possible duplicates (a PO ordered twice, a PO under two companies); the other views', async () => {
  const page = app.getByTestId('budgets');
  const chip = (c) => page.locator(`[data-testid="bl-chip"][data-check="${c}"]`);
  assert.deepEqual(await page.getByTestId('bl-chip').evaluateAll((els) => els.map((e) => [e.dataset.check, e.dataset.count])), [['noLine', '4'], ['duplicates', '2']],
    'over budget and no PO need a budget file');
  assert.equal(await chip('noLine').innerText(), '4 POs without a budget line');
  await chip('noLine').click();
  assert.equal(await chip('noLine').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await ids(page.getByTestId('bl-line')), ['']);
  const none = page.locator('[data-testid="bl-po"]');
  assert.deepEqual((await none.evaluateAll((rows) => rows.map((r) => `${r.dataset.key} ${r.dataset.note}`))).sort(),
    ['999001|95700 notListed', '999001|95929 noRef', '999001|96410 notListed', '999002|96410 noRef']);
  assert.match(await page.locator('[data-testid="bl-po"][data-key="999001|95700"]').innerText(), /not in your Talentia lists: its lines could not be read/);
  await chip('duplicates').click();
  assert.deepEqual(await ids(page.getByTestId('bl-line')), ['BL-00002', '']);
  assert.deepEqual((await page.locator('[data-testid="bl-po"]').evaluateAll((rows) => rows.map((r) => r.dataset.key))).sort(),
    ['999001|95983', '999001|95987', '999001|96410', '999002|96410']);
  assert.match(await page.locator('[data-testid="bl-po"][data-key="999001|95987"] [data-testid="bl-duplicate"]').getAttribute('data-tip'),
    /Same supplier, budget line and period as PO 95983, for a similar amount\./);
  assert.match(await page.locator('[data-testid="bl-po"][data-key="999002|96410"] [data-testid="bl-duplicate"]').getAttribute('data-tip'), /PO 96410 is also counted under company 999001\./);
  await shot('v179-budgets-checks');
  // All POs, filtered the same.
  await page.getByTestId('bl-tab-pos').click();
  assert.equal(await page.getByTestId('bl-allpo').count(), 4);
  await page.getByTestId('bl-chip-clear').click();
  assert.equal(await page.getByTestId('bl-allpo').count(), 17);
  // By category: VDoc's own figures; by supplier.
  await page.getByTestId('bl-tab-category').click();
  assert.deepEqual(await page.getByTestId('bl-category').evaluateAll((rows) => rows.map((r) => r.dataset.category)),
    ['1) Personnel', '6) Licences', '7) Honoraires', '8) Déplacements', '9) Entretien et Maintenance']);
  await page.getByTestId('bl-tab-supplier').click();
  assert.equal(await page.getByTestId('bl-supplier').first().getAttribute('data-supplier'), 'FABRIKAM');
  // A fiscal year of its own: last year's.
  await page.getByTestId('bl-year').selectOption(String(Number(year) - 1));
  await page.getByTestId('bl-tab-line').click();
  assert.equal(await page.getByTestId('bl-title').innerText(), `Budgets · ${Number(year) - 1}`);
  assert.equal(Number(await page.locator('[data-testid="bl-line"][data-id="BL-00019"]').getAttribute('data-amount')), 32400, 'last year\'s part of 95874');
  await page.getByTestId('bl-year').selectOption(year);
  assert.deepEqual(await auditUi(), [], 'checks and views');
});

test('a budget file imported (CSV, columns mapped): the budget, what is left, the lines over budget and those with no PO', async () => {
  const page = app.getByTestId('budgets');
  await page.getByTestId('bl-import').click();
  const dialog = app.getByTestId('bl-import-dialog');
  await dialog.waitFor();
  const csv = '\ufeffLibellé;Ligne budgétaire;Montant 2026\r\nSecurity services;BL-00002;70 000\r\nRun and maintenance;BL-00019;"60 000,00"\r\nData consultants;BL-00006;45000\r\n'
    + 'Licences;BL-00011;30000\r\nTraining;BL-00030;8000\r\nTotal;;213000\r\n';
  await dialog.getByTestId('bl-file-input').setInputFiles([{ name: 'budget.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) }]);
  await dialog.getByTestId('bl-import-preview').waitFor();
  assert.equal(await dialog.getByTestId('bl-map-line').inputValue(), '1', 'guessed: the IDs\' column');
  assert.equal(await dialog.getByTestId('bl-map-amount').inputValue(), '2');
  assert.equal(await dialog.getByTestId('bl-map-label').inputValue(), '0');
  assert.equal(await dialog.getByTestId('bl-map-year').inputValue(), year);
  assert.equal(await dialog.getByTestId('bl-import-count').innerText(), '5 budget lines, €213,000 in all. 1 row without an ID or an amount left out.');
  assert.deepEqual(await auditUi(), [], 'the budget file\'s dialog');
  await shot('v179-budgets-import-dialog');
  await dialog.getByTestId('bl-import-save').click();
  await dialog.waitFor({ state: 'detached' });
  await toastText('Budget file budget.csv in use: 5 budget lines.').waitFor();
  await waitUntil(() => document.querySelector('[data-testid="bl-kpi-budget"]')?.dataset.value === '213000');
  assert.equal(Number(await page.getByTestId('bl-kpi-left').getAttribute('data-value')), 213000 - 254940);
  assert.match(await page.getByTestId('bl-kpi-left').innerText(), /1 line over budget/);
  const line = (id) => page.locator(`[data-testid="bl-line"][data-id="${id}"]`);
  assert.equal(await line('BL-00011').getAttribute('data-over'), 'true');
  assert.equal(Number(await line('BL-00011').getAttribute('data-left')), 30000 - 43900);
  assert.equal(Number(await line('BL-00019').getAttribute('data-left')), 2900);
  assert.match(await line('BL-00019').innerText(), /BL-00019\s+Run and maintenance/);
  assert.equal(await line('BL-00030').getAttribute('data-amount'), '0');
  const chip = (c) => page.locator(`[data-testid="bl-chip"][data-check="${c}"]`);
  assert.equal(await chip('over').innerText(), '1 budget line over budget');
  assert.equal(await chip('noPo').innerText(), '1 budget line with no PO');
  await chip('over').click();
  assert.deepEqual(await ids(page.getByTestId('bl-line')), ['BL-00011']);
  await chip('noPo').click();
  assert.deepEqual(await ids(page.getByTestId('bl-line')), ['BL-00030']);
  await page.getByTestId('bl-chip-clear').click();
  await shot('v179-budgets-import');
  // Kept in this browser, in the backup file too (not VDoc's figures).
  const kept = await app.evaluate(async () => {
    const { get } = await import('./lib/store.js');
    return get('budgetFile', null);
  });
  assert.deepEqual(kept.lines.map((l) => l.id), ['BL-00002', 'BL-00019', 'BL-00006', 'BL-00011', 'BL-00030']);
  assert.deepEqual(scriptErrors, []);
  assert.deepEqual(outside, [], 'nothing left the browser');
});

test('a ledger read in part is said, never cut in silence: VDoc\'s rows read of those it counted, the year\'s smallest POs left out (1.80.1)', async () => {
  const page = app.getByTestId('budgets');
  assert.equal(await page.getByTestId('bl-partial').count(), 0, 'all read: nothing said');
  await app.evaluate(async (y) => {
    const { get, set } = await import('./lib/store.js');
    const ledger = await get('budgetLedger', null);
    await set('budgetLedger', { ...ledger, partial: { read: 200000, total: 214500 }, years: { ...ledger.years, [y]: { ...ledger.years[y], cut: { pos: 12, amount: 340.5 } } } });
  }, year);
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('nav-budgets').click();
  const notice = page.getByTestId('bl-partial');
  await notice.waitFor({ timeout: 20000 });
  const said = await notice.innerText();
  assert.match(said, /Read in part\./);
  assert.match(said, /VDoc counted 214,500 rows in the budget table; PO Boost read 200,000\./);
  assert.match(said, new RegExp(`The 12 smallest POs of ${year} \\(€341 in all\\) are left out\\. The totals below are lower than VDoc’s\\.$`));
  await shot('v1801-budgets-partial');
  assert.deepEqual(scriptErrors, []);
  assert.deepEqual(outside, [], 'nothing left the browser');
});

test('the consultation found (1.87): the only one used without asking; Change link offers the user\'s, another read; none, or a list not read, said before its link is asked for', async () => {
  const page = app.getByTestId('budgets');
  const scenario = (patch) => app.evaluate((p) => Object.assign(window.__poBoost.demoScenario, p), patch);
  const kept = () => app.evaluate(async () => (await (await import('./lib/store.js')).get('budgetConsultation', null))?.path || null);
  const forget = async () => {
    await app.evaluate(async () => (await import('./lib/store.js')).set('budgetConsultation', null));
    await app.getByTestId('nav-orders').click();
    await app.getByTestId('nav-budgets').click();
    await page.getByTestId('bl-update').waitFor({ timeout: 20000 });
    assert.equal(await page.getByTestId('bl-consultation').count(), 0);
  };
  // Change link: the user's consultations, the one in use chosen; another one read at once.
  await page.getByTestId('bl-change-link').click();
  const picker = app.getByTestId('bl-pick-dialog');
  await picker.waitFor({ timeout: 20000 });
  assert.equal(await picker.getByTestId('bl-pick-880001').isChecked(), true, 'the one in use');
  await picker.getByTestId('bl-pick-880002').check();
  await picker.getByTestId('bl-pick-use').click();
  await picker.waitFor({ state: 'detached' });
  await toastText(`Read from VDoc: 17 POs in ${year}.`).last().waitFor({ timeout: 120000 });
  await until(async () => /Suivi budgétaire CC-TEST-1 \(ancien\)/.test(await page.getByTestId('bl-consultation').innerText()), { what: 'the other consultation' });
  assert.equal(await kept(), '/vdoc/easysite/workplace/applications/budget-follow-up-0/BudgetProcess/edit-document/880002');
  // The only one listed: used and kept, nothing asked.
  await scenario({ budgetConsultations: 1 });
  await forget();
  await page.getByTestId('bl-update').click();
  await until(async () => (await kept()) === '/vdoc/easysite/workplace/applications/budget-follow-up-0/BudgetProcess/edit-document/880001', { what: 'the only consultation kept', timeout: 120000 });
  await until(async () => (await page.getByTestId('bl-progress').count()) === 0, { what: 'read', timeout: 120000 });
  assert.equal(await app.getByTestId('bl-pick-dialog').count(), 0);
  assert.equal(await app.getByTestId('bl-link-dialog').count(), 0);
  // None listed, then a page that is not the list: said, then its link asked for.
  for (const [count, said] of [[0, /PO Boost found no budget consultation of yours in VDoc\./], ['broken', /PO Boost could not read your budget consultations from VDoc\./]]) {
    await scenario({ budgetConsultations: count });
    await forget();
    await page.getByTestId('bl-update').click();
    const dialog = app.getByTestId('bl-link-dialog');
    await dialog.waitFor({ timeout: 20000 });
    assert.match(await dialog.getByTestId('bl-link-reason').innerText(), said);
    if (count === 0) assert.deepEqual(await auditUi(), [], 'the link\'s dialog, with its reason');
    await dialog.getByTestId('bl-link-cancel').click();
    await dialog.waitFor({ state: 'detached' });
  }
  await scenario({ budgetConsultations: 2 });
  assert.deepEqual(scriptErrors, []);
  assert.deepEqual(outside, [], 'nothing left the browser');
});

test('the organization\'s article guide (1.88): Budget categories in the page\'s head, by heading, searchable', async () => {
  await app.getByTestId('nav-budgets').click();
  const page = app.getByTestId('budgets');
  await page.waitFor();
  const open = page.getByTestId('bl-guide');
  await open.click();
  const dialog = app.getByTestId('ag-modal');
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /Budget categories \(demo\)/);
  assert.match(await dialog.getByTestId('ag-meta').innerText(), /Controlling, demo mapping v1/);
  assert.equal(await dialog.getByTestId('ag-row').count(), 8);
  await dialog.getByTestId('ag-search').fill('7.2');
  await until(async () => (await dialog.getByTestId('ag-row').count()) === 2, { what: 'one heading\'s articles' });
  assert.deepEqual(await auditUi(), []);
  await dialog.getByTestId('modal-close').click();
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
  assert.deepEqual(outside, [], 'nothing left the browser');
});
