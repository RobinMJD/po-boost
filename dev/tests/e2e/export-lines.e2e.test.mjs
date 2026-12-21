// End-to-end test of Purchase orders exported with their lines (1.69, ui/po-export.js, lib/po-lines-export.js): "PO only"
// as before (the default), "PO with lines" adding a Lines sheet (Excel) or one row per line (CSV), each PO's lines read
// from Talentia one at a time, remembered; Stop keeping what was read. Against the local Talentia mock (signed in), in
// Chrome for Testing; made-up POs dated from today.
// Run: node --test --test-concurrency=1 tests/e2e/export-lines.e2e.test.mjs   (from po-boost/dev). Screenshots go to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { unzip } from '../helpers/unzip.mjs';
import { openPoBoost, until } from '../helpers/e2e.mjs';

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

const approved = (n, fields) => ({ numeroEngagement: n, statusEngagement: '2', fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'NORTHWIND IT', montantReception: 0, ...fields });
const ORDERS = [
  // Last year's PO renewed, split on two lines (two rates, two budget lines: each line's *Référence externe*; without
  // organization settings a label shaped like a code is not read as one, 1.80.1).
  approved('97301', { libelle: 'ABC-GR-00094 - Platform 2027', montantEngage: 25000, montantReception: 4000,
    lines: [{ libelle: 'Data engineer', referenceExterne: 'BL-00094', quantite: 20, prixUnitaire: 800, fkUniteOeuvre: 'J', montantReceptionne: 4000, quantiteReceptionne: 5 },
      { libelle: 'DEF-GR-00002 - Architect', referenceExterne: 'BL-00002', quantite: 10, prixUnitaire: 900, fkUniteOeuvre: 'J' }] }),
  approved('97302', { libelle: 'Licences 2027', montantEngage: 3000, lines: [{ libelle: '=Licences', quantite: 0, prixUnitaire: 0, montantHT: 3000, fkUniteOeuvre: '' }] }),
  approved('97303', { libelle: 'Support 2027', montantEngage: 6000, lines: [{ libelle: 'Support - months', quantite: 12, prixUnitaire: 500, fkUniteOeuvre: 'M' }] }),
];

async function download(act) {
  const [file] = await Promise.all([app.waitForEvent('download', { timeout: 60000 }), act()]);
  return file;
}
const filesOf = async (file) => unzip(new Uint8Array(await readFile(await file.path())));
const sheetsOf = (files) => [...files['xl/workbook.xml'].matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]);
// A sheet's rows, each a list of its cells' text (numbers as written), by column.
function rowsOf(xml) {
  return [...xml.matchAll(/<row[^>]*>(.*?)<\/row>/gs)].map(([, row]) => {
    const out = [];
    for (const [, col, text, value] of row.matchAll(/<c r="([A-Z]+)\d+"[^>]*?(?:\/>|>(?:<is><t[^>]*>(.*?)<\/t><\/is>|<v>(.*?)<\/v>)?<\/c>)/gs)) {
      const i = [...col].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      out[i] = text ?? value ?? '';
    }
    return Array.from({ length: Math.max(out.length, 22) }, (_, i) => out[i] ?? '');
  });
}

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS });
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'export-lines', build: { base: mock.url }, launch: { acceptDownloads: true }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('talentia-table').locator('tr[data-po="97303"]').waitFor({ timeout: 30000 });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('PO only stays as before (the default); PO with lines adds a Lines sheet, each line with its PO, remembered', async () => {
  const dialog = app.getByTestId('orders-export-dialog');
  await app.getByTestId('orders-export').click();
  await dialog.waitFor();
  assert.equal(await dialog.getByTestId('xc-what-po').isChecked(), true, 'PO only by default');
  const before = mock.state.requests.length;
  const plain = await download(() => dialog.getByTestId('xc-xlsx').click());
  assert.match(plain.suggestedFilename(), /^PO Boost - Purchase orders - Active_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.xlsx$/);
  assert.equal(mock.state.requests.slice(before).some((r) => r.path.includes('ligneEng/read')), false, 'PO only reads nothing');
  const plainFiles = await filesOf(plain);
  assert.deepEqual(sheetsOf(plainFiles), ['Active']);

  await app.getByTestId('orders-export').click();
  await dialog.getByTestId('xc-what-lines').check();
  await shot('l1-export-choice');
  const withLines = await download(() => dialog.getByTestId('xc-xlsx').click());
  assert.match(withLines.suggestedFilename(), /^PO Boost - Purchase orders - Active - with lines_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.xlsx$/);
  const files = await filesOf(withLines);
  assert.deepEqual(sheetsOf(files), ['Active', 'Lines']);
  assert.equal(files['xl/worksheets/sheet1.xml'], plainFiles['xl/worksheets/sheet1.xml'], 'the POs\' sheet unchanged');
  const [head, ...rows] = rowsOf(files['xl/worksheets/sheet2.xml']);
  assert.deepEqual(head, ['PO', 'Company', 'Description', 'Supplier', 'Status', 'Date', 'Manual receipt', 'Line', 'Line id', 'Item', 'Line label', 'Quantity', 'Unit', 'Unit price',
    'Line amount', 'Received quantity', 'Received amount', 'Quantity left', 'Amount left', 'Realisation date', 'Budget code', 'Lines']);
  assert.ok(rows.every((r) => r[6] === 'Yes'), 'Manual receipt (1.78)');
  const pick = (r) => [r[0], r[1], r[7], r[10], r[11], r[12], r[13], r[14], r[16], r[17], r[18], r[20]];
  assert.deepEqual(rows.map(pick).sort((a, b) => `${a[0]}${a[2]}`.localeCompare(`${b[0]}${b[2]}`)), [
    ['97301', '999001', '1', 'Data engineer', '20', 'J', '800', '16000', '4000', '15', '12000', 'BL-00094'],
    ['97301', '999001', '2', 'DEF-GR-00002 - Architect', '10', 'J', '900', '9000', '0', '10', '9000', 'BL-00002'],
    // No organization pattern: a line's *Référence externe* as it is (here the item's label, as Talentia fills it).
    ['97302', '999001', '1', '=Licences', '0', '', '0', '3000', '0', '0', '3000', 'Prestations informatiques'],
    ['97303', '999001', '1', 'Support - months', '12', 'M', '500', '6000', '0', '12', '6000', 'Prestations informatiques'],
  ]);
  // Remembered for the next export.
  await app.getByTestId('orders-export').click();
  assert.equal(await dialog.getByTestId('xc-what-lines').isChecked(), true);
  // CSV: one row per line, the PO's columns repeated, a formula written as text.
  const csv = await download(() => dialog.getByTestId('xc-csv').click());
  const text = await readFile(await csv.path(), 'utf8');
  const lines = text.replace(/^\uFEFF/, '').trim().split('\r\n');
  assert.equal(lines.length, 1 + 4);
  assert.match(lines[0], /^PO,Description,Supplier,Amount,Received,This month,Manual receipt,Line,Line id,Item,Line label,/);
  assert.ok(lines.some((l) => l.includes("'=Licences")) && !lines.some((l) => /,=Licences/.test(l)));
  assert.deepEqual(scriptErrors, []);
});

test('Stop: what was read can be saved, the POs not read marked; or nothing', async () => {
  const dialog = app.getByTestId('orders-export-dialog');
  // Nothing known any more, and Talentia slow: each PO read takes a while.
  await app.evaluate(() => window.__poBoost.service.details.clear());
  await mock.setScenario({ latencyMs: 250 });
  try {
    await app.getByTestId('orders-export').click();
    assert.equal(await dialog.getByTestId('xc-what-lines').isChecked(), true);
    await dialog.getByTestId('xc-xlsx').click();
    await dialog.getByTestId('xl-reading').waitFor();
    await until(async () => /\(1 of 3\)/.test(await dialog.getByTestId('xl-step').innerText()));
    assert.match(await dialog.getByTestId('xl-eta').innerText(), /minute|min/);
    await shot('l2-export-reading');
    await dialog.getByTestId('xl-stop').click();
    await dialog.getByTestId('xl-stopped').waitFor({ timeout: 30000 });
    assert.match(await dialog.getByTestId('xl-stopped').innerText(), /Stopped: 2 POs’ lines were not read/);
    const partial = await download(() => dialog.getByTestId('xl-save-partial').click());
    const [, ...rows] = rowsOf((await filesOf(partial))['xl/worksheets/sheet2.xml']);
    assert.equal(rows.filter((r) => r[21] === 'Not read (stopped)').length, 2);
    assert.ok(rows.filter((r) => r[21] === '').length >= 1, 'the first PO\'s lines, read before Stop');
    await dialog.waitFor({ state: 'detached' });
    // Stopped again, nothing saved this time.
    await app.evaluate(() => window.__poBoost.service.details.clear());
    await app.getByTestId('orders-export').click();
    await dialog.getByTestId('xc-xlsx').click();
    await dialog.getByTestId('xl-stop').click();
    await dialog.getByTestId('xl-stopped').waitFor({ timeout: 30000 });
    await dialog.getByTestId('xl-discard').click();
    await dialog.waitFor({ state: 'detached' });
  } finally {
    await mock.setScenario({ latencyMs: 0 });
  }
  // Back to PO only for others.
  await app.getByTestId('orders-export').click();
  await dialog.getByTestId('xc-what-po').check();
  await dialog.getByTestId('xc-cancel').click();
  assert.deepEqual(scriptErrors, []);
});

// 1.91: Finance → Reports. A report whose rows are POs asks, as Purchase orders' export does, whether to add each PO's
// lines (the same choice, remembered together); one adding POs up (suppliers, months, budget lines) saves at once.
test('Reports: a report of POs exports them with their lines; one adding POs up does not offer it (1.91)', async () => {
  const dialog = app.getByTestId('rp-export-dialog');
  const page = app.getByTestId('reports');
  const from = mock.state.requests.length;
  await app.getByTestId('nav-reports').click();
  await page.getByTestId('rp-scope-all').click();
  await until(async () => Number(await page.getByTestId('rp-open').getAttribute('data-count')) === 3);
  await shot('r1-reports-cards-en');

  // PO only (remembered from Purchase orders): the report as before, nothing read.
  await page.getByTestId('rp-open-xlsx').click();
  await dialog.waitFor();
  assert.match(await dialog.getByTestId('rp-xl-lead').innerText(), /^3 POs, as the report holds them\.$/);
  assert.equal(await dialog.getByTestId('xc-what-po').isChecked(), true);
  const reads = mock.state.requests.length;
  const plain = await download(() => dialog.getByTestId('rp-xl-go').click());
  assert.match(plain.suggestedFilename(), /^PO Boost - Open commitments_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.xlsx$/);
  assert.deepEqual(sheetsOf(await filesOf(plain)), ['Open commitments']);
  assert.equal(mock.state.requests.slice(reads).some((r) => r.path.includes('ligneEng/read')), false, 'PO only reads nothing');
  await dialog.waitFor({ state: 'detached' });

  // PO with lines: a Lines sheet after the report's, each line with its PO.
  await app.evaluate(() => window.__poBoost.service.details.clear());
  await page.getByTestId('rp-open-xlsx').click();
  await dialog.getByTestId('xc-what-lines').check();
  await shot('r2-report-export-choice-en');
  const withLines = await download(() => dialog.getByTestId('rp-xl-go').click());
  assert.match(withLines.suggestedFilename(), /^PO Boost - Open commitments - with lines_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.xlsx$/);
  const files = await filesOf(withLines);
  assert.deepEqual(sheetsOf(files), ['Open commitments', 'Lines']);
  assert.equal(mock.state.requests.slice(reads).filter((r) => r.path.includes('ligneEng/read')).length > 0, true, 'the lines read from Talentia');
  const [head, ...rows] = rowsOf(files['xl/worksheets/sheet2.xml']);
  assert.deepEqual(head.slice(0, 9), ['PO', 'Company', 'Description', 'Supplier', 'State', 'PO date', 'Line', 'Line id', 'Item']);
  assert.deepEqual(rows.map((r) => [r[0], r[1], r[6], r[9]]).sort((a, b) => `${a[0]}${a[2]}`.localeCompare(`${b[0]}${b[2]}`)), [
    ['97301', '999001', '1', 'Data engineer'], ['97301', '999001', '2', 'DEF-GR-00002 - Architect'], ['97302', '999001', '1', '=Licences'], ['97303', '999001', '1', 'Support - months'],
  ]);

  // CSV, the choice remembered: the report's columns, then one row per line.
  await page.getByTestId('rp-pos-csv').click();
  assert.equal(await dialog.getByTestId('xc-what-lines').isChecked(), true, 'remembered');
  const csv = await download(() => dialog.getByTestId('rp-xl-go').click());
  assert.match(csv.suggestedFilename(), /^PO Boost - POs - with lines_.*\.csv$/);
  const lines = (await readFile(await csv.path(), 'utf8')).replace(/^\uFEFF/, '').trim().split('\r\n');
  assert.equal(lines.length, 1 + 4);
  assert.match(lines[0], /^PO,Description,Supplier code,Supplier,.*,Line,Line id,Item,Line label,/);
  assert.ok(lines.some((l) => l.includes("'=Licences")), 'a formula written as text');

  // A report adding POs up: no choice, saved at once.
  const months = await download(() => page.getByTestId('rp-supplierMonths-xlsx').click());
  assert.match(months.suggestedFilename(), /Spend by supplier/);
  assert.equal(await dialog.count(), 0, 'no lines offered');
  assert.equal(await page.getByTestId('rp-yoy-csv').count(), 1);

  const writes = mock.state.requests.slice(from).filter((r) => /table(ENRDE)?\.action|createEntete|receptionAnnulation|ligneEng\/updates/.test(r.path));
  assert.deepEqual(writes.map((r) => r.path), [], 'only reads');
  assert.deepEqual(scriptErrors, []);
});

test('Reports in French: the cards and the export choice (1.91)', async () => {
  const dialog = app.getByTestId('rp-export-dialog');
  const page = app.getByTestId('reports');
  await app.getByTestId('lang-fr').click();
  try {
    await page.getByTestId('rp-open').waitFor();
    await shot('r1-reports-cards-fr');
    await page.getByTestId('rp-open-xlsx').click();
    await dialog.waitFor();
    assert.match(await dialog.getByTestId('rp-xl-lead').innerText(), /^3\u00a0commandes, comme le rapport les contient\.$/);
    assert.equal(await dialog.getByTestId('xc-what-lines').isChecked(), true);
    assert.match(await dialog.innerText(), /Commandes avec leurs lignes/);
    await shot('r2-report-export-choice-fr');
    await dialog.getByTestId('xc-what-po').check();
    await dialog.getByTestId('rp-xl-cancel').click();
    await dialog.waitFor({ state: 'detached' });
  } finally {
    await app.getByTestId('lang-en').click();
  }
  assert.deepEqual(scriptErrors, []);
});
