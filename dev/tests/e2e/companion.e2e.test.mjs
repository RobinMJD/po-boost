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
import { openPoBoost, localDay, localMonth, until } from '../helpers/e2e.mjs';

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
const ZERO = '00000000-0000-0000-0000-000000000000';
const COMPANION = {
  protocol: 1, name: 'Example tracker', url: 'https://companion.example.com', apiBase: '/api/po-boost/v1',
  auth: { type: 'entra', tenant: ZERO, clientId: ZERO, scope: `api://${ZERO}/example-tracker/PoBoost.Sync` },
  features: { fileExchange: true, snapshotPush: false, receiptAcks: false, receiptPlan: false, peopleNames: false, invoicesInSnapshot: false },
  scope: { companies: ['100001'], suppliers: ['F900607', 'F900106'] },
};
// The organization's receipt defaults (1.69): the year-end month due on the 16th.
const RECEIPTS = { yearEndDay: 16 };
const approved = (n, fields) => ({ numeroEngagement: n, libelle: `Companion ${n}`, statusEngagement: '2', fkFournisseur: 'F900607', raisonSocialeTiers: 'NORTHWIND IT', ...fields });
const ORDERS = [
  // 20 days at 800, 5 received: the plan approves 6 more.
  approved('97101', { montantEngage: 16000, montantReception: 4000, dateEngagement: lastMonthDay, dateReception: lastMonthDay, receptionBy: 'jdoe',
    lines: [{ quantite: 20, prixUnitaire: 800, fkUniteOeuvre: 'J', montantReceptionne: 4000, quantiteReceptionne: 5 }] }),
  // 10 days at 700, 2 received since the plan (which says none): refused.
  approved('97102', { montantEngage: 7000, montantReception: 1400, dateEngagement: lastMonthDay, dateReception: lastMonthDay, receptionBy: 'jdoe',
    lines: [{ quantite: 10, prixUnitaire: 700, fkUniteOeuvre: 'J', montantReceptionne: 1400, quantiteReceptionne: 2 }] }),
  approved('97103', { fkFournisseur: 'F900106', raisonSocialeTiers: 'FABRIKAM', montantEngage: 9000, dateEngagement: lastMonthDay,
    lines: [{ quantite: 10, prixUnitaire: 900, fkUniteOeuvre: 'J' }] }),
  // Another supplier: not in the companion's scope.
  approved('97104', { fkFournisseur: 'F900105', raisonSocialeTiers: 'CONTOSO SECURITY', montantEngage: 5000, dateEngagement: lastMonthDay,
    lines: [{ quantite: 5, prixUnitaire: 1000, fkUniteOeuvre: 'J' }] }),
];
const lineOf = (po) => String(mock.state.orders.find((o) => o.raw.numeroEngagement === po).lines[0].id);
const orderOf = (po) => mock.state.orders.find((o) => o.raw.numeroEngagement === po);

function planFile() {
  const item = (ref, po, fields) => ({ ref, revision: 1, company: '100001', poNumber: po, lineId: po === '97105' ? '90009999' : lineOf(po), unit: 'day', ...fields });
  return {
    schema: 'companion.receipt-plan', version: 1, month, generatedAt: `${today}T07:30:00Z`, closesOn: lastDay, futureField: 'ignored',
    items: [
      item('rp_a', '97101', { status: 'approved', quantity: 6, lineReceivedAtPlan: 5, components: { approvedThisMonth: 6, carriedOver: 0, advanceUsed: 0 }, people: [{ ref: 'p_1', name: 'Jane ROE' }] }),
      item('rp_b', '97102', { status: 'approved', quantity: 3, lineReceivedAtPlan: 0 }),
      item('rp_c', '97103', { status: 'confirmed', quantity: 4, lineReceivedAtPlan: 0, waitingFor: 'approval' }),
      { ref: 'rp_d', revision: 1, status: 'needs_attention', reason: 'amendment_pending', company: '100001', poNumber: '97103', lineId: null, unit: 'day', quantity: null },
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
  await until(async () => (await yearEnd.inputValue()) === '16');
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
  await yearEnd.selectOption('20');
  await until(async () => (await december()) === '2026-12-20');
  await shot('c0-org-default');
  // …until they go back to the organization's.
  await app.getByTestId('org-default-use-yearEndDay').click();
  await until(async () => (await december()) === '2026-12-16');
  assert.equal(await yearEnd.inputValue(), '16');
  assert.deepEqual(await app.evaluate(async () => (await chrome.storage.local.get('settings')).settings.userSet), []);
});

test('a receipt plan imported: chips on its POs, those the lists do not show said, an approved item filled in by quantity, one received since refused', async () => {
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  const table = app.getByTestId('talentia-table');
  await table.locator('tr[data-po="97101"]').waitFor({ timeout: 30000 });
  await app.getByTestId('plan-import').waitFor();
  assert.equal(await app.getByTestId('plan-banner').count(), 0);
  await app.getByTestId('plan-file-input').setInputFiles([{ name: 'receipt-plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(planFile())) }]);
  const banner = app.getByTestId('plan-banner');
  await banner.waitFor({ timeout: 10000 });
  assert.equal(await banner.getAttribute('data-month'), month);
  assert.equal(await banner.getByTestId('plan-counts').innerText(), '3 approved · 1 waiting for approval · 1 needs attention');
  await banner.getByTestId('plan-not-found').waitFor({ timeout: 20000 });
  assert.match(await banner.getByTestId('plan-not-found').innerText(), /Not found in your Talentia lists: PO 97105 \(100001, 1 item\)/);
  assert.equal(await table.locator('tr[data-po="97101"]').getByTestId('plan-chip').innerText(), '6 days approved (Example tracker)');
  assert.deepEqual(await table.locator('tr[data-po="97103"]').getByTestId('plan-chip').allInnerTexts(),
    ['4 days waiting for approval', 'Needs attention: a change is waiting for approval']);
  assert.equal(await table.locator('tr[data-po="97104"]').getByTestId('plan-chip').count(), 0);
  // Kept in this browser, days only.
  const stored = await app.evaluate(async () => (await chrome.storage.local.get('companionPlan')).companionPlan);
  assert.deepEqual([stored.month, stored.endsOn, stored.items.length, 'futureField' in stored], [month, lastDay, 5, false]);
  await shot('c2-plan-active');

  // The approved item: its 6 days filled in, by quantity, after reading the line again in Talentia.
  await table.locator('tr[data-po="97101"]').getByTestId('receipt-open').click();
  const dialog = app.getByTestId('receipt-dialog');
  await dialog.getByTestId('rd-lines').waitFor({ timeout: 20000 });
  assert.equal(await dialog.getByTestId('plan-note').getAttribute('data-status'), 'filled');
  assert.equal(await dialog.getByTestId('rd-qty').inputValue(), '6');
  assert.equal(await dialog.getByTestId('rd-qty').getAttribute('data-mode'), 'quantity');
  await until(async () => !(await dialog.getByTestId('rd-submit').isDisabled()));
  // Its quantities are for the plan's month only: another date is refused until put back.
  await dialog.getByTestId('rd-date').fill(lastMonthDay);
  await dialog.getByTestId('rd-date').dispatchEvent('change');
  await until(async () => dialog.getByTestId('rd-submit').isDisabled());
  assert.match(await dialog.getByTestId('rd-why').innerText(), /The receipt plan is for .+: date the receipt within it/);
  await dialog.getByTestId('rd-date').fill(today);
  await dialog.getByTestId('rd-date').dispatchEvent('change');
  await until(async () => !(await dialog.getByTestId('rd-submit').isDisabled()));
  await shot('c3-plan-filled');
  // The user confirms; the receipt is entered as any other.
  await dialog.getByTestId('rd-submit').click();
  await app.getByTestId('confirm-ok').click();
  await dialog.getByTestId('rd-booked').waitFor({ timeout: 30000 });
  const booked = orderOf('97101');
  assert.deepEqual([booked.raw.montantReception, booked.lines[0].quantiteReceptionne], [8800, 11], 'received by quantity: 6 days');
  await dialog.getByTestId('rd-close').click();

  // Received since the plan was made (2 days; the plan knew none): refused, nothing filled in.
  await table.locator('tr[data-po="97102"]').getByTestId('receipt-open').click();
  await dialog.getByTestId('rd-lines').waitFor({ timeout: 20000 });
  const failed = dialog.getByTestId('plan-failed');
  assert.equal(await failed.getAttribute('data-reason'), 'stale');
  assert.match(await failed.innerText(), /received 2 in Talentia, the plan knew 0.*refresh the plan/);
  assert.equal(await dialog.getByTestId('rd-qty').inputValue(), '');
  assert.equal(await dialog.getByTestId('rd-submit').isDisabled(), true);
  await shot('c4-plan-stale');
  await dialog.getByTestId('rd-cancel').click();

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
  // Imported again for the export below.
  await app.getByTestId('plan-file-input').setInputFiles([{ name: 'receipt-plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(planFile())) }]);
  await banner.waitFor();
  // Another month's plan is not taken.
  await app.getByTestId('plan-file-input').setInputFiles([{ name: 'old.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...planFile(), month: '2020-01', closesOn: '2020-01-31' })) }]);
  await app.locator('.toast.bad').filter({ hasText: /This plan is for .+2020, whose receipts are closed/ }).waitFor();
  assert.equal(await banner.getAttribute('data-month'), month);
});

test('Reports → Export for companion: its scope\'s POs, their lines and receipts in days, without amounts or names (export 1.2)', async () => {
  await app.getByTestId('nav-reports').click();
  const card = app.getByTestId('rp-companion');
  await card.waitFor({ timeout: 30000 });
  await until(async () => (await card.getAttribute('data-count')) === '3', { timeout: 30000 });
  const [download] = await Promise.all([app.waitForEvent('download', { timeout: 60000 }), card.getByTestId('rp-companion-export').click()]);
  assert.match(download.suggestedFilename(), /^PO Boost - Companion snapshot_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.json$/);
  const doc = JSON.parse(await readFile(await download.path(), 'utf8'));
  assert.deepEqual([doc.schema, doc.version, doc.exportSchema, doc.talentiaUser], ['companion.snapshot', 1, '1.2', 'jdoe']);
  assert.deepEqual(doc.scope, COMPANION.scope);
  assert.deepEqual(doc.pos.map((p) => p.poNumber).sort(), ['97101', '97102', '97103']);
  assert.equal('invoices' in doc, false, 'invoices only when the settings ask for them');
  const p1 = doc.pos.find((p) => p.poNumber === '97101');
  assert.deepEqual([p1.dayBasis, p1.daysOrdered, p1.lineCount], ['day', 20, 1]);
  assert.equal(doc.lines.find((l) => l.poNumber === '97101').receivedFromAmount, 11);
  assert.ok(doc.receiptLines.length >= 1 && doc.receiptLines.every((r) => r.confidence === 'exact'));
  const text = JSON.stringify(doc);
  for (const leak of ['16000', '8800', '7000', 'montant', 'amount', 'Price', 'requesterName', 'creatorName', 'DOE John', 'John DOE']) assert.equal(text.includes(leak), false, leak);
  const dialog = app.getByTestId('cx-dialog');
  await dialog.getByTestId('cx-done').waitFor();
  assert.match(await dialog.getByTestId('cx-done').innerText(), /3 POs · 3 lines/);
  await shot('c5-export');
  await dialog.getByTestId('cx-close').click();
  assert.deepEqual(scriptErrors, []);
});
