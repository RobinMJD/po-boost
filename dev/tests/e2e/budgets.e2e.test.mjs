// End-to-end test of Budgets (1.93), in the demo: budget lines with what is ordered, received and left, their POs and those
// to link; a line created, changed, deleted; a PO linked from its page (split over two lines) and several from the list;
// both imports with their check, an undo and the exports read back; and the places that follow (PO list, filter, New PO and
// its review, Home, the overview, Reports), all gone once no line is left. Nothing leaves the browser.
// Run: node --test --test-concurrency=1 tests/e2e/budgets.e2e.test.mjs (from po-boost/dev); screenshots go to $E2E_SHOTS.
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { openPoBoost, localDay, until, pickFrom } from '../helpers/e2e.mjs';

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
// The page's date: late in a fiscal year, so the demo's POs (dated some days or months back) were all ordered in it.
const day = new Date(2026, 11, 15, 10, 0, 0);
const year = String(day.getFullYear());
const waitUntil = (fn, arg, options) => until(() => app.evaluate(fn, arg), { what: String(fn), ...options });
const id = (name) => app.getByTestId(name);
const goTo = async (page) => { await app.getByTestId(`nav-${page}`).click(); };
const row = (key) => id('budgets').locator(`[data-testid="bb-row"][data-key="${key}"]`);
const kpi = async (name) => Number(await id(`bl-kpi-${name}`).getAttribute('data-value'));
// A line's figures as shown: budget, forecast, ordered, received, left (its first line), without spaces.
// Read in one go from a row on screen: innerText of a row a repaint has just replaced loses its line breaks.
const figures = async (key) => {
  let read = null;
  await until(async () => (read = await row(key).evaluate((tr) => (tr.isConnected && tr.checkVisibility()
    ? [...tr.querySelectorAll('td')].slice(2, 7).map((td) => td.innerText.trim().split(/\n/)[0].replace(/\s+/g, ' '))
    : null))), { what: `the figures of ${key} on screen` });
  return read;
};
const poRow = (n) => app.locator(`tr[data-po="${n}"]`);
const counts = () => id('bb-import-counts').locator('[data-count]:not([hidden])').evaluateAll((els) => Object.fromEntries(els.map((e) => e.dataset.count.split(':')).map(([k, n]) => [k, Number(n)])));
const csvFile = (name, text) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
async function saved(click) {
  const waiting = app.waitForEvent('download');
  await click();
  return readFile(await (await waiting).path());
}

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
      if (el.type === 'hidden' || el.hidden || el.closest('.sr-only')) continue;
      if (!(el.labels?.length || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby'))) problems.push(`no label: ${show(el)}`);
    }
    return problems;
  });
}

// The empty templates offered before a file is chosen: what each is called, and its bytes.
async function templates(dialog) {
  const out = {};
  for (const ext of ['xlsx', 'csv']) {
    const waiting = app.waitForEvent('download');
    await dialog.getByTestId(`bb-tpl-${ext}`).click();
    const download = await waiting;
    out[ext] = { name: download.suggestedFilename(), bytes: await readFile(await download.path()) };
  }
  return out;
}
const columnIds = (dialog) => dialog.getByTestId('bb-tpl-columns').locator('tr[data-column]').evaluateAll((rows) => rows.map((tr) => tr.dataset.column));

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
  await app.clock.setFixedTime(day);
  const setup = app.getByTestId('setup');
  await setup.waitFor();
  await setup.getByTestId('setup-choice-demo').click();
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
});

after(async () => {
  await closeBrowser?.();
});

// A test that failed with a dialog open doesn't stop the next ones.
afterEach(async () => {
  for (let n = 0; n < 4 && await app.locator('.modal-backdrop').count(); n += 1) await app.keyboard.press('Escape');
});

test('each budget line with its budget or latest forecast, what is ordered, received and left; its POs; those to link', async () => {
  await goTo('budgets');
  await row('BL-00002').waitFor({ timeout: 20000 });
  assert.equal(await id('bb-year').getAttribute('data-value'), year);
  // The PO whose lines go to two budget lines is split once its lines are read.
  await until(async () => (await kpi('ordered')) === 180440, { what: 'the POs and their lines read', timeout: 60000 });
  assert.deepEqual([await kpi('base'), await kpi('received'), await kpi('left'), await kpi('unlinked')], [163000, 117500, 45500, 140200]);
  assert.deepEqual(await figures('BL-00002'), ['€60,000', '€66,000', '€47,400', '€37,900', '€28,100'], 'what is left: the forecast less what is received');
  assert.deepEqual(await figures('BL-00006'), ['€36,000', '—', '€35,640', '€23,400', '€12,600'], 'no forecast: the budget');
  assert.deepEqual([await row('BL-00019').getAttribute('data-level'), await row('BL-00011').getAttribute('data-level'), await row('BL-00002').getAttribute('data-level')], ['over', 'alert', 'ok']);
  assert.equal(await row('BL-00011').getByTestId('bb-ordered-over').innerText(), '€19,900 over', 'more ordered than its amount, said apart from what is left');
  assert.deepEqual((await figures('BL-00031')).slice(0, 2), ['—', '—'], 'a line needs no amount');
  await row('BL-00019').getByTestId('bb-toggle').click();
  const pos = id('bb-po');
  assert.deepEqual(await pos.evaluateAll((els) => els.map((e) => e.dataset.po)), ['95970', '95977']);
  assert.match(await pos.nth(1).innerText(), /By reference\s+75% of the PO/);
  assert.deepEqual(await auditUi(), [], 'Budgets');
  await shot('v193-budgets');
  // A chip keeps its lines only.
  await id('bl-chips').locator('[data-check="over"]').click();
  await until(async () => (await id('bb-row').count()) === 1, { what: 'the line over its budget alone' });
  await id('bl-chip-clear').click();
  // What no line has, the largest first shown with what to link it with.
  await id('bl-tab-toLink').click();
  await id('bb-link-row').first().waitFor();
  assert.deepEqual((await id('bb-link-row').evaluateAll((els) => els.map((e) => e.dataset.po))).sort(), ['95929', '95980', '95983', '95984', '95986', '96410', '96415']);
  assert.deepEqual(await auditUi(), [], 'POs to link');
  await shot('v193-budgets-to-link');
  await id('bl-tab-lines').click();
  assert.deepEqual(scriptErrors, []);
});

test('a line needs its ID alone; one already there is said; changed, then deleted, each undone', async () => {
  await id('bb-new').click();
  const editor = id('bb-editor');
  // The year before on the left, the year after on the right, in the order the keyboard reaches them.
  assert.deepEqual((await editor.locator('.bb-year-more button').allTextContents()).map((s) => s.trim()), ['Previous year', 'Next year']);
  await editor.getByTestId('bb-save').click();
  await editor.getByTestId('bb-problem').waitFor();
  await editor.getByTestId('bb-id').fill('bl_00002');
  await editor.getByTestId('bb-save').click();
  // "-", "_" and capitals make no difference.
  await until(async () => /BL-00002/.test(await editor.getByTestId('bb-problem').innerText()), { what: 'the ID already there said' });
  await editor.getByTestId('bb-id').fill('BL-00050');
  assert.deepEqual(await auditUi(), [], 'the line editor');
  await editor.getByTestId('bb-save').click();
  await editor.waitFor({ state: 'detached' });
  await row('BL-00050').waitFor();
  await row('BL-00050').getByTestId('bb-row-menu').click();
  await id('bb-row-menu-edit').click();
  await editor.getByTestId('bb-name').fill('Test benches');
  await editor.getByTestId(`bb-budget-${year}`).fill('1,500.50');
  await shot('v193-budgets-line');
  await editor.getByTestId('bb-save').click();
  await editor.waitFor({ state: 'detached' });
  await until(async () => (await kpi('base')) === 164500.5, { what: 'its budget counted' });
  await row('BL-00050').getByTestId('bb-row-menu').click();
  await id('bb-row-menu-delete').click();
  await id('confirm-ok').click();
  await row('BL-00050').waitFor({ state: 'detached' });
  await id('bb-undo').click();
  await row('BL-00050').waitFor();
  assert.equal(await kpi('base'), 164500.5);
  assert.deepEqual(scriptErrors, []);
});

test('a PO linked from its page, split over two lines, by hand over its reference; several from the list; the column and the advanced filter follow', async () => {
  await goTo('orders');
  await id('stage-all').click();
  await poRow('90100').getByTestId('po-open').click({ timeout: 30000 });
  const block = id('po-details').getByTestId('po-budget-own');
  await block.getByTestId('po-budget-entry').first().waitFor({ timeout: 20000 });
  assert.match(await block.innerText(), /BL-00006[\s\S]*By reference[\s\S]*€12,600 left of €36,000 \(budget\)/);
  await block.scrollIntoViewIfNeeded();
  await shot('v193-po-budget');
  await block.getByTestId('po-budget-link').click();
  const dialog = id('bb-link');
  await dialog.getByTestId('bb-part-add').click();
  await dialog.getByTestId('bb-part-1-input').fill('00023');
  await app.keyboard.press('Enter');
  await dialog.getByTestId('bb-share-0').fill('60');
  await dialog.getByTestId('bb-share-1').fill('50'); // 110%: refused
  await dialog.getByTestId('bb-link-save').click();
  await dialog.getByTestId('bb-link-problem').waitFor();
  await dialog.getByTestId('bb-share-1').fill('40');
  assert.deepEqual(await auditUi(), [], 'the link dialog');
  await shot('v193-po-link');
  await dialog.getByTestId('bb-link-save').click();
  await dialog.waitFor({ state: 'detached' });
  await until(async () => (await block.getByTestId('po-budget-entry').count()) === 2, { what: 'both lines on the page' });
  assert.match(await block.innerText(), /By hand/);
  await app.keyboard.press('Escape');
  await id('po-details').waitFor({ state: 'detached' });
  // The list's column says so; several at once.
  await id('orders-columns').click();
  await id('col-budgetLine').check();
  await id('columns-done').click();
  await until(async () => /BL-00006, BL-00023/.test(await poRow('90100').getByTestId('po-budget-line').innerText()), { what: 'the column' });
  for (const n of ['95929', '96410']) await poRow(n).locator('input[type="checkbox"]').first().check();
  await id('bulk-budget').click();
  await dialog.getByTestId('bb-part-0-input').fill('00031');
  await app.keyboard.press('Enter');
  await dialog.getByTestId('bb-link-save').click();
  await dialog.waitFor({ state: 'detached' });
  await until(async () => /BL-00031/.test(await poRow('96410').getByTestId('po-budget-line').innerText()), { what: 'both POs linked' });
  await shot('v193-orders-column');
  await id('orders-advanced').click();
  await pickFrom(app.locator('[data-testid="af-block"][data-field=""] [data-testid="af-field"]'), 'budgetLine');
  const block31 = app.locator('[data-testid="af-block"][data-field="budgetLine"]');
  await pickFrom(block31.getByTestId('af-values'), ['BL-00031']);
  await id('af-apply').click();
  await until(async () => (await app.locator('tr[data-po]').count()) === 2, { what: 'the POs of that line alone' });
  await id('af-remove-budgetLine').click();
  // Budgets: the split and the links counted.
  await goTo('budgets');
  await until(async () => (await figures('BL-00023'))[2] === '€7,776', { what: '40% of the PO on the other line' });
  assert.equal((await figures('BL-00031'))[2], '€34,800');
  assert.deepEqual(scriptErrors, []);
});

test('a budget file imported: its headings and columns found, some cost centers kept, what is new, changed or skipped said before saving; undone; the exported lines read back unchanged', async () => {
  const file = csvFile('budget.csv', ['Budget file;;;;;', `Budget ID;Label;Cost center;Budget ${year};Forecast ${year};Comment`,
    'BL-00002;Security audits and tests;CC-TEST-1;60000;70000;', 'BL_00006;Data platform - external staff;CC-TEST-1;36000;;', 'BL-00041;Endpoint protection;CC-TEST-1;12 500,50;13000;',
    'BL-00042;Awareness;CC-TEST-2;4000;;', ';No ID row;CC-TEST-2;900;;', 'BL-00043;Other team;CC-TEST-3;800;;'].join('\r\n'));
  await id('bb-import').click();
  await id('bb-import-lines').click();
  const dialog = app.locator('.modal[data-testid="bb-import-lines"], [role="dialog"][data-testid="bb-import-lines"]');
  // Before a file: what it must contain, and both templates; the empty one is said empty, a filled one needs no choice.
  assert.deepEqual(await columnIds(dialog), ['id', 'name', 'costCenter', 'year', 'budget', 'forecast']);
  assert.deepEqual(await auditUi(), [], 'the import of lines before a file');
  await shot('v194-import-lines-template');
  const tpl = await templates(dialog);
  assert.deepEqual([tpl.xlsx.name, tpl.csv.name], ['PO Boost - budget lines template.xlsx', 'PO Boost - budget lines template.csv']);
  await dialog.getByTestId('bb-import-file').setInputFiles({ name: tpl.xlsx.name, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: tpl.xlsx.bytes });
  await dialog.getByTestId('bb-import-empty').waitFor();
  assert.equal(await dialog.getByTestId('bb-import-save').isDisabled(), true);
  await dialog.getByTestId('bb-import-file').setInputFiles({ name: tpl.csv.name, mimeType: 'text/csv', buffer: Buffer.concat([tpl.csv.bytes, Buffer.from(`BL-00077,Made up,CC-TEST-1,${year},500,600\r\n`)]) });
  await dialog.getByTestId('bb-import-counts').waitFor();
  assert.equal((await counts()).added, 1);
  assert.equal(await dialog.getByTestId('bb-import-missing').isVisible(), false);
  await dialog.getByTestId('bb-import-file').setInputFiles(file);
  await until(async () => (await counts()).added === 3, { what: 'the other file read' });

  assert.match(await dialog.getByTestId('bb-check-skipped').innerText(), /1 row skipped/);
  await dialog.getByTestId('bb-imp-ccs').click();
  await dialog.locator('[data-testid="bb-imp-cc"][value="CC-TEST-3"]').uncheck();
  await until(async () => (await counts()).added === 2, { what: 'its cost center left out' });
  assert.deepEqual(await auditUi(), [], 'the import of lines');
  await shot('v193-import-lines');
  await dialog.getByTestId('bb-import-save').click();
  await dialog.waitFor({ state: 'detached' });
  await row('BL-00041').waitFor();
  assert.deepEqual((await figures('BL-00041')).slice(0, 2), ['€12,501', '€13,000']);
  assert.equal((await figures('BL-00002'))[1], '€70,000');
  assert.equal(await row('BL-00043').count(), 0);
  // The export read back changes nothing.
  await id('bb-export').click();
  const lines = await saved(async () => { await id('bb-export-lines').click(); });
  await id('bb-import').click();
  await id('bb-import-lines').click();
  await dialog.getByTestId('bb-import-file').setInputFiles({ name: 'lines.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: lines });
  await dialog.getByTestId('bb-import-counts').waitFor();
  assert.deepEqual(Object.keys(await counts()), ['same'], 'every line as it is');
  await dialog.getByTestId('bb-import-cancel').click();
  assert.deepEqual(scriptErrors, []);
});

test('a CSV file\'s separator and encoding: said as found, changed by hand with a sample; unreadable characters saved only when accepted', async () => {
  // Saved by Excel for Mac: é, “ ” and ’ in Mac Roman.
  const mac = Buffer.from(`Budget ID;Label;Cost center;Budget ${year}\r\nBL-00088;R\x8eseau \xd2Nord\xd3;CC-TEST-1;500\r\nBL-00089;Cr\x8edit d\xd5\x8equipe;CC-TEST-1;600\r\n`, 'latin1');
  await id('bb-import').click();
  await id('bb-import-lines').click();
  const dialog = app.locator('.modal[data-testid="bb-import-lines"], [role="dialog"][data-testid="bb-import-lines"]');
  await dialog.getByTestId('bb-import-file').setInputFiles({ name: 'mac.csv', mimeType: 'text/csv', buffer: mac });
  await dialog.getByTestId('bb-import-counts').waitFor();
  const read = dialog.getByTestId('bb-read');
  const summary = dialog.getByTestId('bb-read-summary');
  const sample = dialog.getByTestId('bb-read-sample');
  assert.equal(await read.getAttribute('open'), null, 'sure of it: closed');
  assert.match(await summary.innerText(), /Separator: ; · Encoding: Mac Roman/);
  await summary.click();
  assert.match(await sample.innerText(), /Réseau “Nord”/);
  const choose = async (part, label, seen) => {
    await pickFrom(dialog.getByTestId(`bb-read-${part}`), { label });
    await until(async () => seen.test(await sample.innerText()), { what: `${part} ${label}` });
  };
  await choose('encoding', 'Western European (Windows-1252)', /RŽseau/);
  assert.notEqual(await read.getAttribute('open'), null, 'still open');
  await choose('separator', 'Comma (,)', /Budget ID;Label/);
  await until(async () => (await sample.locator('th').count()) === 2, { what: 'one column' });
  await choose('separator', 'Semicolon (;)', /RŽseau/);
  // Characters that cannot be read: why, the sample, and no saving until accepted.
  await choose('encoding', 'UTF-8', /R\ufffdseau/);
  await dialog.getByTestId('bb-read-why').waitFor();
  await dialog.getByTestId('bb-import-counts').waitFor();
  assert.equal(await dialog.getByTestId('bb-import-save').isDisabled(), true);
  await shot('v194-import-read-unreadable');
  await dialog.getByTestId('bb-read-accept').check();
  assert.equal(await dialog.getByTestId('bb-import-save').isDisabled(), false);
  await choose('encoding', 'Western European, Mac (Mac Roman)', /Réseau/);
  assert.equal(await dialog.getByTestId('bb-read-accept').count(), 0);
  assert.deepEqual(await auditUi(), [], 'how a CSV file was read');
  await shot('v194-import-read');
  // The choice was for that file.
  await choose('encoding', 'Western European (Windows-1252)', /RŽseau/);
  await dialog.getByTestId('bb-import-file').setInputFiles(csvFile('plain.csv', `Budget ID,Label\r\nBL-00090,Écrans\r\n`));
  await until(async () => /Separator: , · Encoding: UTF-8/.test(await summary.innerText()), { what: 'the next file' });
  assert.equal(await read.getAttribute('open'), null);
  await dialog.getByTestId('bb-import-cancel').click();
  assert.deepEqual(scriptErrors, []);
});

test('a list of budget IDs and PO numbers imported: the links made, unknown lines and POs said, undone in one click', async () => {
  const file = csvFile('links.csv', ['Budget ID;PO number;Share', 'BL-00006;95984;60%', 'BL-00011;95984;40%', 'BL-00006;95980;', 'BL-00099;95983;', 'BL-00006;12345678;', ';96415;'].join('\r\n'));
  await id('bb-import').click();
  // The page drawn again meanwhile (a list read in the background): the menu stays open.
  await app.evaluate(() => window.__poBoost.onOrdersChange());
  assert.equal(await id('bb-import').getAttribute('aria-expanded'), 'true');
  await id('bb-import-links').click();
  const dialog = app.locator('.modal[data-testid="bb-import-links"], [role="dialog"][data-testid="bb-import-links"]');
  assert.deepEqual(await columnIds(dialog), ['id', 'company', 'po', 'share', 'year']);
  await shot('v194-import-links-template');
  const tpl = await templates(dialog);
  assert.deepEqual([tpl.xlsx.name, tpl.csv.name], ['PO Boost - budget links template.xlsx', 'PO Boost - budget links template.csv']);
  await dialog.getByTestId('bb-import-file').setInputFiles({ name: tpl.csv.name, mimeType: 'text/csv', buffer: tpl.csv.bytes });
  await dialog.getByTestId('bb-import-empty').waitFor();
  await dialog.getByTestId('bb-import-file').setInputFiles({ name: tpl.csv.name, mimeType: 'text/csv', buffer: Buffer.concat([tpl.csv.bytes, Buffer.from('BL-00006,,95984,100,\r\n')]) });
  await dialog.getByTestId('bb-import-counts').waitFor();
  assert.deepEqual(await counts(), { linked: 1 });
  await dialog.getByTestId('bb-import-file').setInputFiles(file);
  await until(async () => (await counts()).linked === 3, { what: 'the other file read' });

  await dialog.getByTestId('bb-imp-create').uncheck();
  await until(async () => (await counts()).created === undefined, { what: 'no line created' });
  assert.deepEqual(await counts(), { linked: 2, skipped: 3 });
  assert.deepEqual(await auditUi(), [], 'the import of links');
  await shot('v193-import-links');
  await dialog.getByTestId('bb-import-save').click();
  await dialog.waitFor({ state: 'detached' });
  const awaiting = await kpi('unlinked');
  await id('bl-tab-toLink').click();
  await until(async () => (await poRow('95984').count()) === 0, { what: 'PO 95984 linked' });
  await id('bb-undo').click();
  await until(async () => (await kpi('unlinked')) === awaiting + 64000 + 21850, { what: 'both links undone' });
  await id('bl-tab-lines').click();
  assert.deepEqual(scriptErrors, []);
});

test('Reports: the budget lines, their POs and those to link, as the page counts them; the line on Home and in the overview', async () => {
  await goTo('reports');
  await id('rp-budgets').waitFor({ timeout: 20000 });
  await id('rp-scope-all').click();
  const csv = csvRows((await saved(() => id('rp-budgets-csv').click())).toString('utf8'));
  assert.deepEqual(csv[0].slice(0, 10), ['Budget ID', 'Name', 'Cost center', 'Fiscal year', 'Budget', 'Forecast', 'Ordered', 'Awaiting approval', 'Received', 'Left']);
  const over = csv.find((r) => r[0] === 'BL-00019');
  assert.deepEqual([over[4], over[5], over[6], over[8], over[9], over[13]], ['30000.00', '32000.00', '53500.00', '34500.00', '-2500.00', 'Over budget']);
  await id('rp-budgets').scrollIntoViewIfNeeded();
  await shot('v193-reports');
  await goTo('home');
  const tile = id('home-tile-budgets');
  await tile.waitFor({ timeout: 20000 });
  assert.match(await tile.innerText(), /Budget lines to watch[\s\S]*Run and maintenance: 108% received/);
  await goTo('overview');
  await id('ov-budgets').waitFor({ timeout: 20000 });
  assert.match(await id('ov-budgets').innerText(), /budget lines to watch: Run and maintenance: 108% received/);
  assert.deepEqual(scriptErrors, []);
});

// Line descriptions are only carried when ticked.
async function copyWithDescriptions() {
  await id('po-details').getByText('New PO from this one').click();
  await id('carry-detail-description').check();
  await id('carry-create').click();
}

test('a new PO: the line picked goes in the external reference, before the item\'s name; the review says what it brings the line to', async () => {
  await goTo('orders');
  await poRow('95977').getByTestId('po-open').click({ timeout: 30000 });
  await copyWithDescriptions();
  // It opens on the step that lacks something: the date, never filled in for the user.
  await id('realizationDate').fill(localDay(day));
  await id('wizard-step-lines').click();
  await id('lines-split-year').click({ timeout: 20000 });
  await id('budget-line-input').fill('00019');
  await app.keyboard.press('Enter');
  await until(async () => /^BL-00019 - ./.test(await id('reference').inputValue()), { what: 'its ID in the reference' });
  await id('reference').fill('BL_00011 - Something else');
  await until(async () => /Software licenses/.test(await id('budget-box').innerText()), { what: 'an ID typed in the reference: its line shown' });
  await id('reference').fill('BL-00019 - Support');
  await shot('v193-new-po');
  await id('review-button').click();
  const impact = id('review-modal').getByTestId('budget-impact');
  await impact.waitFor({ timeout: 20000 });
  assert.match(await impact.innerText(), new RegExp(`^With this PO, €67,000 is ordered on budget line BL-00019 · Run and maintenance in ${year}: €35,000 more than its €32,000\\.`));
  // In one go: the review is drawn again as each of its checks answers.
  await impact.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot('v193-review');
  await app.keyboard.press('Escape');
  assert.deepEqual(scriptErrors, []);
});

// BL-00011 holds POs of two companies (999001 and 999003).
test('a company picked in the Finance filter: a budget line has the same figures on every page, and the pages with that filter say so', async () => {
  const seen = async () => {
    await goTo('budgets');
    await row('BL-00011').waitFor({ timeout: 20000 });
    const page = { line: await figures('BL-00011'), kpis: [await kpi('ordered'), await kpi('received'), await kpi('left'), await kpi('unlinked')] };
    await goTo('orders');
    await poRow('95977').getByTestId('po-open').click({ timeout: 30000 });
    const entry = id('po-details').locator('[data-testid="po-budget-entry"][data-id="BL-00011"]');
    await until(async () => /left|over/.test(await entry.innerText()), { what: 'what is left, on the PO page' });
    page.po = await entry.innerText();
    await copyWithDescriptions();
    await id('realizationDate').fill(localDay(day));
    await id('wizard-step-lines').click();
    await id('lines-split-year').click({ timeout: 20000 });
    await id('reference').fill('BL-00011 - Support');
    await id('review-button').click();
    const impact = id('review-modal').getByTestId('budget-impact');
    await impact.waitFor({ timeout: 20000 });
    page.review = await impact.innerText();
    await app.keyboard.press('Escape');
    await goTo('reports');
    await id('rp-budgets').waitFor({ timeout: 20000 });
    page.report = (await saved(() => id('rp-budgets-csv').click())).toString('utf8');
    return page;
  };
  const pick = async (choice) => {
    await goTo('overview');
    await id('ov-company').click({ timeout: 20000 });
    await (choice === 'all' ? id('ov-company-list').locator('[data-value="*"]') : id(`ov-company-${choice}`)).click();
  };
  const all = await seen();
  assert.equal(await id('rp-budgets').getByTestId('bb-every-company').count(), 0, 'no company picked: nothing to say');
  await pick('only-999001');
  await until(async () => (await id('ov-company').getAttribute('data-value')) === '999001');
  assert.match(await id('ov-budgets').innerText(), /Budget lines cover all companies/);
  assert.deepEqual(await seen(), all);
  assert.match(await id('rp-budgets').innerText(), /Budget lines cover all companies/);
  const waiting = app.waitForEvent('download');
  await id('rp-budgets-csv').click();
  assert.match((await waiting).suggestedFilename(), /Budgets - All companies/, 'its file is not named after the company picked');
  await shot('v193-reports-company');
  await pick('all');
  assert.deepEqual(scriptErrors, []);
});

test('no line left: the start, and nothing about budget lines anywhere else', async () => {
  await goTo('budgets');
  await id('bb-row').first().waitFor({ timeout: 20000 });
  for (let n = await id('bb-row').count(); n; n -= 1) {
    await id('bb-row-menu').first().click();
    await id('bb-row-menu-delete').click();
    await id('confirm-ok').click();
    await until(async () => (await id('bb-row').count()) === n - 1, { what: `${n - 1} lines left` });
  }
  await id('bb-start').waitFor();
  assert.deepEqual(await auditUi(), [], 'the start');
  await shot('v193-budgets-start');
  await goTo('orders');
  await poRow('90100').waitFor({ timeout: 20000 });
  assert.equal(await app.getByTestId('po-budget-line').count(), 0, 'no column');
  await poRow('90100').getByTestId('po-open').click();
  await id('po-details').getByTestId('po-lines-table').waitFor({ state: 'attached', timeout: 20000 });
  assert.equal(await id('po-details').getByTestId('po-budget-own').isVisible(), false);
  await app.keyboard.press('Escape');
  await goTo('reports');
  await id('rp-pos').waitFor({ timeout: 20000 });
  assert.equal(await id('rp-budgets').count(), 0);
  assert.deepEqual(outside.filter((url) => !url.startsWith('data:') && !url.startsWith('blob:')), [], 'nothing left the browser');
  assert.deepEqual(scriptErrors, []);
});
