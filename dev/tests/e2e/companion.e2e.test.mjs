// End-to-end test of the companion service (1.69, docs/companion.md): settings of format 2 shown in Settings & help, a
// receipt plan imported in Purchase orders → Active (its chips, the POs the lists do not show, an approved item filling a
// receipt in by quantity, one received since the plan refused), and the snapshot exported from Reports. Against the local
// Talentia mock (signed in), in Chrome for Testing; made-up POs dated from today.
// Run: node --test --test-concurrency=1 tests/e2e/companion.e2e.test.mjs   (from po-boost/dev). Screenshots go to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { openPoBoost, localDay, localMonth, until, planGeneratedAt, pickFrom } from '../helpers/e2e.mjs';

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

const now = new Date();
const today = localDay(now);
const month = localMonth(now);
const lastDay = localDay(new Date(now.getFullYear(), now.getMonth() + 1, 0));
const lastMonthDay = localDay(new Date(now.getFullYear(), now.getMonth(), 0));
const COMPANION = {
  protocol: 1, name: 'Example tracker', url: 'https://companion.example.com', apiBase: '/api/po-boost/v1',
  features: { fileExchange: true, snapshotPush: false, receiptAcks: false, receiptPlan: false, peopleNames: false, invoicesInSnapshot: false },
  scope: { companies: ['999001'], suppliers: ['SUP-TEST-1', 'SUP-TEST-3'] },
};
// The organization's receipt defaults (1.69): the year-end month due on the 16th.
const RECEIPTS = { yearEndDay: 16 };
const approved = (n, fields) => ({ numeroEngagement: n, libelle: `Companion ${n}`, statusEngagement: '2', fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'NORTHWIND IT', ...fields });
const ORDERS = [
  // 20 days at 800, 5 received: the plan approves 6 more.
  approved('97101', { montantEngage: 16000, montantReception: 4000, dateEngagement: lastMonthDay, dateReception: lastMonthDay, receptionBy: 'jdoe',
    lines: [{ quantite: 20, prixUnitaire: 800, fkUniteOeuvre: 'J', montantReceptionne: 4000, quantiteReceptionne: 5 }] }),
  // 10 days at 700, 2 received since the plan (which says none): refused.
  approved('97102', { montantEngage: 7000, montantReception: 1400, dateEngagement: lastMonthDay, dateReception: lastMonthDay, receptionBy: 'jdoe',
    lines: [{ quantite: 10, prixUnitaire: 700, fkUniteOeuvre: 'J', montantReceptionne: 1400, quantiteReceptionne: 2 }] }),
  approved('97103', { fkFournisseur: 'SUP-TEST-3', raisonSocialeTiers: 'FABRIKAM', montantEngage: 9000, dateEngagement: lastMonthDay,
    lines: [{ quantite: 10, prixUnitaire: 900, fkUniteOeuvre: 'J' }] }),
  // A colleague's, received in full: in the scope, whatever the user's view (1.76.2). Received automatically by Talentia
  // (1.79: its isReceptionManuelle false).
  approved('97106', { isReceptionManuelle: 'false', statusEngagement: '3', fkDemandeur: 'someone', createdBy: 'someone', montantEngage: 3000, montantReception: 3000, dateEngagement: lastMonthDay, dateReception: lastMonthDay, receptionBy: 'someone',
    lines: [{ quantite: 3, prixUnitaire: 1000, fkUniteOeuvre: 'J', montantReceptionne: 3000, quantiteReceptionne: 3 }] }),
  // Another supplier: not in the companion's scope.
  approved('97104', { fkFournisseur: 'SUP-TEST-2', raisonSocialeTiers: 'CONTOSO SECURITY', montantEngage: 5000, dateEngagement: lastMonthDay,
    lines: [{ quantite: 5, prixUnitaire: 1000, fkUniteOeuvre: 'J' }] }),
];
const lineOf = (po) => String(mock.state.orders.find((o) => o.raw.numeroEngagement === po).lines[0].id);
const orderOf = (po) => mock.state.orders.find((o) => o.raw.numeroEngagement === po);

function planFile() {
  const item = (ref, po, fields) => ({ ref, revision: 1, company: '999001', poNumber: po, lineId: po === '97105' ? '90009999' : lineOf(po), unit: 'day', ...fields });
  return {
    schema: 'companion.receipt-plan', version: 1, month, generatedAt: planGeneratedAt(), closesOn: lastDay, futureField: 'ignored',
    items: [
      item('rp_a', '97101', { status: 'approved', quantity: 6, lineReceivedAtPlan: 5, components: { approvedThisMonth: 6, carriedOver: 0, advanceUsed: 0 }, people: [{ ref: 'p_1', name: 'Jane ROE' }] }),
      item('rp_b', '97102', { status: 'approved', quantity: 3, lineReceivedAtPlan: 0 }),
      item('rp_c', '97103', { status: 'confirmed', quantity: 4, lineReceivedAtPlan: 0, waitingFor: 'approval' }),
      { ref: 'rp_d', revision: 1, status: 'needs_attention', reason: 'amendment_pending', company: '999001', poNumber: '97103', lineId: null, unit: 'day', quantity: null },
      item('rp_e', '97105', { status: 'approved', quantity: 2, lineReceivedAtPlan: 0 }),
    ],
  };
}

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS });
  ({ app, close: closeBrowser } = await openPoBoost({
    name: 'companion', build: { base: mock.url, org: mockOrganization(mock.url, { companion: COMPANION, receipts: RECEIPTS }) }, launch: { acceptDownloads: true }, errors: scriptErrors,
  }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('Settings & help shows the companion (format 2), contacted by nothing, and exports it with the settings', async () => {
  await app.getByTestId('nav-settings').click();
  await app.getByTestId('settings-tab-org').click();
  const card = app.getByTestId('org-card');
  await card.waitFor();
  assert.equal(await card.getByTestId('org-companion').innerText(), 'Example tracker · companion.example.com');
  assert.equal(await card.getByTestId('org-companion-api').innerText(), '/api/po-boost/v1');
  assert.equal(await card.getByTestId('org-companion-features').innerText(), 'File exchange');
  assert.match(await card.getByTestId('org-companion-scope').innerText(), /1 company · 2 suppliers/);
  assert.match(await card.getByTestId('org-companion-note').innerText(), /does not contact this service/);
  const [download] = await Promise.all([app.waitForEvent('download'), card.getByTestId('org-export').click()]);
  const exported = JSON.parse(await readFile(await download.path(), 'utf8'));
  assert.equal(exported.version, 2);
  assert.deepEqual(exported.companion, COMPANION);
  assert.deepEqual(exported.receipts, RECEIPTS);
  assert.match(await card.getByTestId('org-receipts-yearEndDay').innerText(), /day 16/);
  // No access asked for the companion's site, and nothing sent there.
  const granted = await app.evaluate(() => chrome.permissions.getAll());
  assert.equal((granted.origins || []).some((o) => o.includes('companion.example.com')), false);
  await shot('c1-settings-companion');
});

test('the organization\'s receipt defaults: December due on the 16th until the user chooses, then back to the organization\'s', async () => {
  await app.getByTestId('nav-settings').click();
  await app.getByTestId('settings-tab-receipts').click();
  const yearEnd = app.getByTestId('pref-year-end');
  await until(async () => (await yearEnd.getAttribute('data-value')) === '16');
  assert.equal(await app.getByTestId('org-default-yearEndDay').innerText(), 'Organization default: day 16');
  assert.equal(await app.getByTestId('org-default-fyStart').isHidden(), true, 'none for the fiscal year');
  assert.equal(await app.getByTestId('org-default-use-yearEndDay').count(), 0, 'nothing chosen yet');
  // As every page counts it: December, the fiscal year's last month, is due on the 16th.
  const december = () => app.evaluate(async () => {
    const { receiptDueDay } = await import('./lib/receipt-months.js');
    const { receiptDueOf } = await import('./ui/lifecycle.js');
    return receiptDueDay('2026-12', receiptDueOf(window.__poBoost.settings));
  });
  assert.equal(await december(), '2026-12-16');
  // The user's own choice wins…
  await pickFrom(yearEnd, '20');
  await until(async () => (await december()) === '2026-12-20');
  await shot('c0-org-default');
  // …until they go back to the organization's.
  await app.getByTestId('org-default-use-yearEndDay').click();
  await until(async () => (await december()) === '2026-12-16');
  assert.equal(await yearEnd.getAttribute('data-value'), '16');
  assert.deepEqual(await app.evaluate(async () => (await chrome.storage.local.get('settings')).settings.userSet), []);
});

test('a receipt plan imported: its review opens (ready, blocked, waiting, not found), a line received by quantity, chips on its POs', async () => {
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  const table = app.getByTestId('talentia-table');
  await table.locator('tr[data-po="97101"]').waitFor({ timeout: 30000 });
  await app.getByTestId('plan-import').waitFor();
  assert.equal(await app.getByTestId('plan-banner').count(), 0);
  await app.getByTestId('plan-file-input').setInputFiles([{ name: 'receipt-plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(planFile())) }]);
  // Its review opens at once (1.74), each line checked against Talentia.
  const review = app.getByTestId('review-dialog');
  await review.getByTestId('rv-review').waitFor({ timeout: 30000 });
  assert.match(await review.getByTestId('rv-source').innerText(), /From Example tracker · receipt-plan\.json · plan of \d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  assert.equal(await review.getByTestId('rv-chip-ready').innerText(), '1 line ready · 6 days');
  assert.equal(await review.getByTestId('rv-chip-blocked').innerText(), '1 line blocked');
  assert.equal(await review.getByTestId('rv-chip-waiting').innerText(), '1 waiting for approval');
  assert.equal(await review.getByTestId('rv-chip-notFound').innerText(), '1 not found in your Talentia lists');
  const lineOfRef = (ref) => review.locator(`[data-testid="rv-line"][data-ref="${ref}"]`);
  assert.equal(await lineOfRef('rp_a').getAttribute('data-state'), 'ready');
  assert.equal(await lineOfRef('rp_a').getByTestId('rv-line-check').isChecked(), true);
  assert.equal(await lineOfRef('rp_a').getByTestId('rv-qty').inputValue(), '6');
  // Received since the plan was made (2 days; the plan knew none): blocked, never tickable.
  assert.equal(await lineOfRef('rp_b').getAttribute('data-state'), 'blocked');
  assert.equal(await lineOfRef('rp_b').getByTestId('rv-line-check').isDisabled(), true);
  assert.match(await lineOfRef('rp_b').getByTestId('rv-checks').innerText(), /2 received now, the plan knew 0\): refresh the plan/);
  // A plan from a file (1.79.1): refreshed by a newer file, never read from a site.
  const refresh = lineOfRef('rp_b').getByTestId('rv-refresh-line');
  assert.deepEqual([await refresh.getAttribute('data-kind'), await refresh.innerText()], ['file', 'Import a newer plan file…']);
  assert.match(await review.getByTestId('rv-not-found').innerText(), /PO 97105 \(company 999001\)/);
  assert.equal(await review.getByTestId('rv-send-next').count(), 0, 'the companion takes no results');
  await shot('c3-plan-review');
  // The user confirms; the receipt is entered as any other, by quantity.
  await review.getByTestId('rv-receive').click();
  assert.deepEqual(await app.getByTestId('rv-confirm-list').locator('li').allInnerTexts(), [`PO 97101 · Engineer - days · 6 days · ${today}`.replace('Engineer - days', await lineOfRef('rp_a').locator('td').nth(1).locator('div').first().innerText())]);
  await app.getByTestId('confirm-ok').click();
  await review.getByTestId('rv-done').waitFor({ timeout: 60000 });
  assert.equal(await review.getByTestId('rv-summary').innerText(), '1 received · 6 days · 1 blocked');
  const booked = orderOf('97101');
  assert.deepEqual([booked.raw.montantReception, booked.lines[0].quantiteReceptionne], [8800, 11], 'received by quantity: 6 days');
  await review.getByTestId('rv-done-close').click();
  await review.waitFor({ state: 'detached' });

  const banner = app.getByTestId('plan-banner');
  await banner.waitFor({ timeout: 10000 });
  assert.equal(await banner.getAttribute('data-month'), month);
  assert.equal(await banner.getByTestId('plan-counts').innerText(), '3 approved · 1 waiting for approval · 1 needs attention');
  await banner.getByTestId('plan-not-found').waitFor({ timeout: 20000 });
  assert.match(await banner.getByTestId('plan-not-found').innerText(), /Not found in your Talentia lists: PO 97105 \(999001, 1 item\)/);
  assert.deepEqual(await table.locator('tr[data-po="97103"]').getByTestId('plan-chip').allInnerTexts(),
    ['4 days waiting for approval', 'Needs attention: a change is waiting for approval']);
  assert.equal(await table.locator('tr[data-po="97104"]').getByTestId('plan-chip').count(), 0);
  // Kept in this browser, days only.
  const stored = await app.evaluate(async () => (await chrome.storage.local.get('companionPlan')).companionPlan);
  assert.deepEqual([stored.month, stored.endsOn, stored.items.length, 'futureField' in stored], [month, lastDay, 5, false]);
  await shot('c2-plan-active');
  // Review & receive opens it again; a PO's receipt is no longer filled in by the plan (its review does it).
  await banner.getByTestId('plan-review').click();
  await review.getByTestId('rv-review').waitFor({ timeout: 30000 });
  assert.match(await lineOfRef('rp_a').getByTestId('rv-checks').innerText(), /refresh the plan/, 'received since: the plan is stale now');
  // Nothing to receive nor report (1.79.1): Close.
  assert.equal(await review.getByTestId('rv-cancel').innerText(), 'Close');
  await review.getByTestId('rv-cancel').click();
  await review.waitFor({ state: 'detached' });

  // The PO's page lists its items.
  await table.locator('tr[data-po="97103"]').getByTestId('po-open').click();
  const page = app.getByTestId('po-details');
  await page.getByTestId('po-plan').waitFor();
  assert.deepEqual(await page.getByTestId('po-plan-item').evaluateAll((els) => els.map((e) => e.dataset.status)), ['confirmed', 'needs_attention']);
  await app.keyboard.press('Escape');
  await page.waitFor({ state: 'detached' });

  // Removed: chips and banner go.
  await banner.getByTestId('plan-remove').click();
  await banner.waitFor({ state: 'detached' });
  assert.equal(await table.getByTestId('plan-chip').count(), 0);
  // Imported again for the export below (its review closed).
  await app.getByTestId('plan-file-input').setInputFiles([{ name: 'receipt-plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(planFile())) }]);
  await review.getByTestId('rv-review').waitFor({ timeout: 30000 });
  await review.getByTestId('rv-cancel').click();
  await banner.waitFor();
  // Another month's plan is not taken.
  await app.getByTestId('plan-file-input').setInputFiles([{ name: 'old.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...planFile(), month: '2020-01', closesOn: '2020-01-31' })) }]);
  await app.locator('.toast.bad').filter({ hasText: /This plan is for .+2020, whose receipts are closed/ }).waitFor();
  assert.equal(await banner.getAttribute('data-month'), month);
  assert.deepEqual(scriptErrors, []);
});

test('Reports → File for the companion: every PO of its scope (a colleague\'s too, the view on Mine), counted first, their lines and receipts in days, without amounts or names (export 1.3, 1.79)', async () => {
  // The user's view on Mine (1.76.2): it changes nothing to what is exported, and stays so.
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('scope-mine').click();
  assert.equal(await app.getByTestId('scope-mine').getAttribute('aria-pressed'), 'true');
  await app.getByTestId('nav-reports').click();
  const card = app.getByTestId('rp-companion');
  await card.waitFor({ timeout: 30000 });
  await card.getByTestId('rp-companion-export').click();
  const dialog = app.getByTestId('cx-dialog');
  await dialog.getByTestId('cx-ready').waitFor({ timeout: 60000 });
  assert.equal(await dialog.getByTestId('cx-count').innerText(), '4 POs · 2 suppliers · less than a minute');
  assert.equal(await dialog.getByTestId('cx-partial').count(), 0);
  const [download] = await Promise.all([app.waitForEvent('download', { timeout: 60000 }), dialog.getByTestId('cx-start').click()]);
  assert.match(download.suggestedFilename(), /^PO Boost - Companion snapshot_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.json$/);
  const doc = JSON.parse(await readFile(await download.path(), 'utf8'));
  assert.deepEqual([doc.schema, doc.version, doc.exportSchema, doc.talentiaUser], ['companion.snapshot', 1, '1.3', 'jdoe'], 'a file: always 1.3 (1.79)');
  assert.deepEqual(doc.scope, COMPANION.scope);
  assert.deepEqual(doc.pos.map((p) => p.poNumber).sort(), ['97101', '97102', '97103', '97106']);
  assert.equal(doc.pos.find((p) => p.poNumber === '97106').requesterLogin, 'someone', 'a colleague\'s PO');
  assert.deepEqual(doc.pos.map((p) => [p.poNumber, p.autoReceipt]).sort(), [['97101', false], ['97102', false], ['97103', false], ['97106', true]], 'received automatically: autoReceipt');
  assert.equal('invoices' in doc, false, 'invoices only when the settings ask for them');
  const p1 = doc.pos.find((p) => p.poNumber === '97101');
  assert.deepEqual([p1.dayBasis, p1.daysOrdered, p1.lineCount], ['day', 20, 1]);
  assert.equal(doc.lines.find((l) => l.poNumber === '97101').receivedFromAmount, 11);
  assert.ok(doc.receiptLines.length >= 1 && doc.receiptLines.every((r) => r.confidence === 'exact'));
  const text = JSON.stringify(doc);
  for (const leak of ['16000', '8800', '7000', 'montant', 'amount', 'Price', 'requesterName', 'creatorName', 'DOE John', 'John DOE']) assert.equal(text.includes(leak), false, leak);
  await dialog.getByTestId('cx-done').waitFor();
  assert.match(await dialog.getByTestId('cx-done').innerText(), /4 POs · 4 lines/);
  await shot('c5-export');
  await dialog.getByTestId('cx-close').click();
  await app.getByTestId('nav-orders').click();
  assert.equal(await app.getByTestId('scope-mine').getAttribute('aria-pressed'), 'true', 'the view still on Mine');
  assert.equal(await app.evaluate(() => JSON.parse(localStorage.getItem('poBoost.prefs'))['orders.scope']), 'mine');
  // A company's full list that cannot be read: said before anything is read; Cancel makes nothing.
  await mock.setScenario({ listFailures: { ENRDE: 50 } });
  await app.getByTestId('nav-reports').click();
  await card.getByTestId('rp-companion-export').click();
  await dialog.getByTestId('cx-ready').waitFor({ timeout: 60000 });
  assert.equal(await dialog.getByTestId('cx-partial-company').innerText().then((x) => x.split(' (')[0]), 'Only part of 999001\'s POs could be read: the export will miss the others.');
  assert.equal(await dialog.getByTestId('cx-start').innerText(), 'Export anyway');
  await shot('c6-export-partial');
  await dialog.getByTestId('cx-cancel').click();
  await dialog.waitFor({ state: 'detached' });
  await mock.setScenario({ listFailures: null });
  assert.deepEqual(scriptErrors, []);
});

test('The companion\'s file, exported in the background (1.82): the window closed, the top bar says how far it is, the user keeps working; the next export takes again what has not changed', async () => {
  // Nothing kept from the export above: every PO is read again in Talentia, slowly.
  await app.evaluate(async () => chrome.storage.local.remove('companionExportCache'));
  await app.reload();
  await mock.setScenario({ latencyMs: 400 });
  try {
    await app.getByTestId('nav-reports').click();
    const card = app.getByTestId('rp-companion');
    await card.waitFor({ timeout: 30000 });
    await card.getByTestId('rp-companion-export').click();
    const dialog = app.getByTestId('cx-dialog');
    await dialog.getByTestId('cx-ready').waitFor({ timeout: 60000 });
    assert.equal(await dialog.getByTestId('cx-reuse').count(), 0);
    assert.match(await dialog.getByTestId('cx-why').innerText(), /\S/, 'what is included, and why');
    await dialog.getByTestId('cx-start').click();
    await dialog.getByTestId('cx-reading').waitFor();
    await dialog.getByTestId('cx-hide').click();
    await dialog.waitFor({ state: 'detached' });
    const chip = app.getByTestId('cx-chip');
    await chip.waitFor();
    assert.match(await chip.innerText(), /Export(ing \d\/4 · |: starting)/);
    assert.equal(await chip.getByTestId('cx-chip-stop').count(), 1);
    // The interface stays free.
    const downloaded = app.waitForEvent('download', { timeout: 60000 });
    await app.getByTestId('nav-orders').click();
    await app.getByTestId('scope-mine').click();
    const download = await downloaded;
    const doc = JSON.parse(await readFile(await download.path(), 'utf8'));
    assert.deepEqual(Object.keys(doc)[0], 'generator');
    assert.equal(doc.generator.name, 'PO Boost');
    assert.match(doc.generator.version, /^\d+\.\d+\.\d+$/);
    assert.equal(doc.pos.length, 4);
    await app.locator('.toast').filter({ hasText: /^Saved as PO Boost - Companion snapshot_/ }).waitFor();
    await chip.waitFor({ state: 'hidden' });
    // Again: the 4 POs unchanged since are not read again, and the last export is said.
    await mock.setScenario({ latencyMs: 0 });
    await app.getByTestId('nav-reports').click();
    await card.getByTestId('rp-companion-export').click();
    await dialog.getByTestId('cx-ready').waitFor({ timeout: 60000 });
    assert.match(await dialog.getByTestId('cx-reuse').innerText(), /0 POs to read in Talentia; 4 unchanged since the last export/);
    assert.equal(await dialog.getByTestId('cx-last').count(), 0, 'the same POs as the last export: nothing to compare');
    await shot('c7-export-again');
    await dialog.getByTestId('cx-cancel').click();
    await dialog.waitFor({ state: 'detached' });
  } finally {
    await mock.setScenario({ latencyMs: 0 });
  }
  assert.deepEqual(scriptErrors, []);
});

test('The companion\'s file being made when another person signs in (1.100): its last PO read already asked, nothing is saved', async () => {
  // Every PO unchanged since the last export but one: its history is the export's last request.
  const cached = await app.evaluate(async () => {
    const { companionExportCache: cache } = await chrome.storage.local.get('companionExportCache');
    for (const key of Object.keys(cache.items)) if (key.endsWith('97102')) delete cache.items[key];
    await chrome.storage.local.set({ companionExportCache: cache });
    return Object.keys(cache.items).length;
  });
  assert.equal(cached, 3);
  await app.reload();
  await app.getByTestId('nav-reports').click();
  const card = app.getByTestId('rp-companion');
  await card.waitFor({ timeout: 30000 });
  await card.getByTestId('rp-companion-export').click();
  const dialog = app.getByTestId('cx-dialog');
  await dialog.getByTestId('cx-ready').waitFor({ timeout: 60000 });
  const downloads = [];
  const saved = (d) => downloads.push(d.suggestedFilename());
  app.on('download', saved);
  const other = await app.context().newPage();
  let held = 0;
  const release = mock.hold(({ path }) => {
    const last = path.endsWith('/services/private/api/listviews');
    if (last) held += 1;
    return last;
  });
  try {
    await dialog.getByTestId('cx-start').click();
    await until(() => held > 0, { what: 'the last PO\'s history asked for' });
    // A write under way elsewhere keeps the page from starting again before the answers are in.
    await other.goto(new URL('popup.html', app.url()).href);
    await other.evaluate(() => new Promise((locked) => { navigator.locks.request('po-boost-send', () => { locked(); return new Promise((end) => { window.endWrite = end; }); }); }));
    await other.evaluate(async () => {
      const { dataLock } = await chrome.storage.local.get('dataLock');
      await chrome.storage.local.set({ dataLock: { ...dataLock, generation: crypto.randomUUID(), locked: true, name: 'SAMPLE Ben', at: Date.now() } });
    });
    await app.getByTestId('lock-cover').waitFor();
    release();
    await app.waitForTimeout(2500);
    assert.equal(await app.getByTestId('lock-cover').count(), 1, 'still the page the export ran in');
    assert.deepEqual(downloads, []);
    assert.equal(await app.locator('.toast').filter({ hasText: /^Saved as/ }).count(), 0);
    assert.equal(await other.evaluate(async () => Object.keys((await chrome.storage.local.get('companionExportCache')).companionExportCache.items).length), 3);
  } finally {
    release();
    app.off('download', saved);
    await other.evaluate(() => window.endWrite?.()).catch(() => {});
    await other.close();
  }
  // The owner is signed in: the locked page gives PO Boost back.
  await app.getByTestId('nav-reports').waitFor({ timeout: 30000 });
  assert.deepEqual(scriptErrors, []);
});
