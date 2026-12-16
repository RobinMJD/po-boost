// End-to-end test of locking POs after their receipt in a receipt plan's review (1.77.1, ui/receipt-review.js): per PO, a
// box in its header, offered only when Talentia's own menu offers "Réception avec blocage", unticked; ticked, an amber note
// with what it releases (every line of the PO); a red section and a box to tick per locked PO in the confirmation; locked
// and unlocked POs in one review; a menu that no longer offers it before entry: that PO not received, said. Against the
// local Talentia mock (signed in), in Chrome for Testing; made-up POs dated from today.
// Run: node --test --test-concurrency=1 tests/e2e/review-final.e2e.test.mjs   (from po-boost/dev). Screenshots go to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { openPoBoost, localDay, localMonth, until, planGeneratedAt } from '../helpers/e2e.mjs';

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
  scope: { companies: ['100001'], suppliers: ['F900607'] },
};
const approved = (n, fields) => ({ numeroEngagement: n, libelle: `Plan ${n}`, statusEngagement: '2', fkFournisseur: 'F900607', raisonSocialeTiers: 'NORTHWIND IT', dateEngagement: lastMonthDay, ...fields });
const ORDERS = [
  // Received in part, more to come: a partial receipt.
  approved('97902', { montantEngage: 16000, lines: [{ libelle: 'Analyst - days', quantite: 20, prixUnitaire: 800, fkUniteOeuvre: 'J' }] }),
  // 95 days at 850, 56.5 received: the work ended early.
  approved('97901', { montantEngage: 80750, montantReception: 48025, dateReception: lastMonthDay, receptionBy: 'jdoe',
    lines: [{ libelle: 'Consultant - days', quantite: 95, prixUnitaire: 850, fkUniteOeuvre: 'J', montantReceptionne: 48025, quantiteReceptionne: 56.5 }] }),
  // Two lines; the plan names the first only.
  approved('97903', { montantEngage: 34000, montantReception: 4000, dateReception: lastMonthDay, receptionBy: 'jdoe',
    lines: [{ libelle: 'Engineer - days', quantite: 20, prixUnitaire: 800, fkUniteOeuvre: 'J', montantReceptionne: 4000, quantiteReceptionne: 5 },
      { libelle: 'Architect - days', quantite: 18, prixUnitaire: 1000, fkUniteOeuvre: 'J', montantHT: 18000 }] }),
];
const orderOf = (po) => mock.state.orders.find((o) => o.raw.numeroEngagement === po);
const lineOf = (po) => String(orderOf(po).lines[0].id);
const item = (ref, po, quantity, received) => ({ ref, revision: 1, status: 'approved', company: '100001', poNumber: po, lineId: lineOf(po), unit: 'day', quantity, lineReceivedAtPlan: received });
const planFile = (items) => ({ schema: 'companion.receipt-plan', version: 1, month, generatedAt: planGeneratedAt(), closesOn: lastDay, items });
const opened = (flag) => mock.state.requests.filter((r) => r.path.includes(flag)).length;
const review = () => app.getByTestId('review-dialog');
const group = (po) => review().locator(`[data-testid="rv-po"][data-po="${po}"]`);

async function importPlan(items) {
  await app.getByTestId('plan-file-input').setInputFiles([{ name: 'receipt-plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(planFile(items))) }]);
  await review().getByTestId('rv-review').waitFor({ timeout: 40000 });
}

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS });
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'review-final', build: { base: mock.url, org: mockOrganization(mock.url, { companion: COMPANION }) }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('talentia-table').locator('tr[data-po="97901"]').waitFor({ timeout: 30000 });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

const ITEMS = () => [item('rp_2', '97902', 4, 0), item('rp_1', '97901', 16, 56.5), item('rp_3', '97903', 6, 5)];

test('Lock after receipt per PO, only when Talentia offers it, unticked; ticked, what it releases over all its lines, in amber', async () => {
  await mock.setScenario({ finalHidden: true });
  await importPlan(ITEMS());
  assert.equal(await review().getByTestId('rv-block-option').count(), 0, 'not offered by Talentia: no option');
  await review().getByTestId('rv-cancel').click();
  await review().waitFor({ state: 'detached' });
  await mock.setScenario({ finalHidden: false });
  await app.getByTestId('plan-banner').getByTestId('plan-review').click();
  await review().getByTestId('rv-review').waitFor({ timeout: 40000 });
  assert.equal(await review().getByTestId('rv-block-option').count(), 3);
  assert.match(await group('97901').getByTestId('rv-block-option').innerText(),
    /^Lock this PO after this receipt \(release the rest of its budget\)\s+Releases what was not received back to the budget\. Useful when a new PO replaces this one\. Optional\.$/);
  assert.equal(await group('97901').getByTestId('rv-block').isChecked(), false, 'unticked by default');
  await group('97901').getByTestId('rv-block').check();
  assert.equal(await group('97901').getAttribute('data-locked'), 'true');
  const note = (po) => group(po).getByTestId('rv-block-note');
  assert.equal(await note('97901').innerText(), '22.5 J / €19,125.00 (24%) will be released and can\'t be received on this PO any more.');
  assert.match(await note('97901').getAttribute('class'), /\bwarn\b/);
  assert.equal(await group('97901').getByTestId('rv-left-released').innerText(), 'released');
  // Two lines, one in the plan: the other's rest counts too.
  await group('97903').getByTestId('rv-block').check();
  assert.match(await note('97903').innerText(), /^€25,200\.00 \(74%\) will be released/);
  // Lowered: more released.
  await group('97901').getByTestId('rv-qty').fill('10');
  assert.match(await note('97901').innerText(), /^28\.5 J \/ €24,225\.00 \(30%\)/);
  await group('97901').getByTestId('rv-qty').fill('16');
  assert.equal(await group('97902').getAttribute('data-locked'), 'false');
  assert.equal(await note('97902').isHidden(), true);
  await shot('v1771-lock-review');
  // Unticked: as before.
  await group('97903').getByTestId('rv-block').uncheck();
  assert.equal(await note('97903').isHidden(), true);
  assert.equal(await group('97903').getByTestId('rv-left-released').count(), 0);
  await group('97903').getByTestId('rv-block').check();
  assert.deepEqual(scriptErrors, []);
});

test('the confirmation: a red section and a box per locked PO, entered only once all are ticked; Cancel focused, nothing entered', async () => {
  await review().getByTestId('rv-receive').click();
  const confirm = app.getByTestId('lock-confirm');
  await confirm.waitFor();
  assert.deepEqual(await confirm.getByTestId('lock-section').evaluateAll((els) => els.map((e) => e.dataset.po)), ['97901', '97903']);
  assert.match(await confirm.getByTestId('lock-section').first().innerText(),
    /^PO 97901 will be locked after this receipt: 22\.5 J \/ €19,125\.00 not received is released from its budget, nothing more can be received on it, and this receipt can't be cancelled\.\s+Lock only if nothing more will come on this PO, e\.g\. a new PO replaces it\.\s+Lock PO 97901: nothing more will be received on it$/);
  assert.match(await confirm.getByTestId('lock-section').nth(1).innerText(), /^PO 97903 will be locked after this receipt: €25,200\.00 not received is released/);
  assert.match(await confirm.innerText(), /97902/, 'the receipts listed, locked or not');
  await until(async () => (await app.evaluate(() => document.activeElement?.dataset.testid)) === 'lock-cancel', { what: 'Cancel has the focus' });
  const ok = confirm.getByTestId('lock-ok');
  assert.equal(await ok.isDisabled(), true);
  await confirm.locator('[data-testid="lock-check"][data-po="97901"]').check();
  assert.equal(await ok.isDisabled(), true, 'every locked PO ticked');
  await confirm.locator('[data-testid="lock-check"][data-po="97903"]').check();
  assert.equal(await ok.isDisabled(), false);
  await confirm.getByTestId('lock-cancel').click();
  await confirm.waitFor({ state: 'detached' });
  assert.deepEqual([opened('FROM_MENU_RECEPTION_BLOCAGE'), opened('FROM_MENU_RECEPTION_PARTIELLE'), opened('tableENRDE.action')], [0, 0, 0], 'nothing opened in Talentia');
  assert.deepEqual(scriptErrors, []);
});

test('locked and unlocked in one review; Talentia\'s menu no longer offering the lock before entry: that PO not received, said, never received unlocked in its place', async () => {
  await review().getByTestId('rv-receive').click();
  const confirm = app.getByTestId('lock-confirm');
  for (const box of await confirm.getByTestId('lock-check').all()) await box.check();
  // Meanwhile, Talentia's menu no longer offers "Réception avec blocage".
  await mock.setScenario({ finalHidden: true });
  await confirm.getByTestId('lock-ok').click();
  await review().getByTestId('rv-done').waitFor({ timeout: 60000 });
  const result = (ref) => review().locator(`[data-testid="rv-result"][data-ref="${ref}"]`);
  assert.equal(await result('rp_2').getAttribute('data-outcome'), 'received', 'the unlocked receipt entered');
  assert.equal(await result('rp_1').getAttribute('data-outcome'), 'notEntered');
  assert.match(await result('rp_1').innerText(), /Talentia no longer offers to lock PO 97901 after a receipt .*: it was not received\./);
  assert.equal(await result('rp_3').getAttribute('data-outcome'), 'notEntered');
  assert.deepEqual([opened('FROM_MENU_RECEPTION_BLOCAGE'), opened('tableENRDE.action')], [0, 1]);
  assert.deepEqual([orderOf('97901').raw.montantReception, orderOf('97902').raw.montantReception], [48025, 3200]);
  await review().getByTestId('rv-done-close').click();
  await review().waitFor({ state: 'detached' });
  await mock.setScenario({ finalHidden: false });
  assert.deepEqual(scriptErrors, []);
});

test('locked after their receipt: said with what was released, the POs out of the receipts list and Locked', async () => {
  await importPlan([item('rp_1', '97901', 16, 56.5), item('rp_3', '97903', 6, 5)]);
  for (const po of ['97901', '97903']) await group(po).getByTestId('rv-block').check();
  await review().getByTestId('rv-receive').click();
  const confirm = app.getByTestId('lock-confirm');
  for (const box of await confirm.getByTestId('lock-check').all()) await box.check();
  await confirm.getByTestId('lock-ok').click();
  await review().getByTestId('rv-done').waitFor({ timeout: 60000 });
  const row = (ref) => review().locator(`[data-testid="rv-result"][data-ref="${ref}"]`);
  for (const ref of ['rp_1', 'rp_3']) assert.equal(await row(ref).getAttribute('data-outcome'), 'received');
  assert.match(await row('rp_1').innerText(), /Received · PO locked, 22\.5 J \/ €19,125\.00 released/);
  assert.match(await row('rp_3').innerText(), /Received · PO locked, €25,200\.00 released/);
  assert.deepEqual([opened('FROM_MENU_RECEPTION_BLOCAGE'), opened('FROM_MENU_RECEPTION_PARTIELLE')], [2, 1]);
  assert.deepEqual([orderOf('97901').raw.montantReception, orderOf('97901').raw.statusEngagement, String(orderOf('97901').raw.isBloque), orderOf('97903').raw.montantReception, orderOf('97903').raw.statusEngagement],
    [61625, '3', 'true', 8800, '3']);
  await review().getByTestId('rv-done-close').click();
  await review().waitFor({ state: 'detached' });
  const table = app.getByTestId('talentia-table');
  await until(async () => (await table.locator('tr[data-po="97901"]').count()) === 0 && (await table.locator('tr[data-po="97903"]').count()) === 0, { what: 'out of Active', timeout: 30000 });
  assert.deepEqual(scriptErrors, []);
});
