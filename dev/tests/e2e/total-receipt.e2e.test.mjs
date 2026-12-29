// End-to-end test of the two receipts after which a PO is received no more (1.77, ui/total-receipt.js): Receive everything
// left (Talentia's "Réception totale") and a final receipt (Talentia's "Réception avec blocage"). Offered from Receive's
// menu only when Talentia's own menu offers them; each confirmed in a danger dialog saying there is no coming back;
// nothing sent before; a changed amount stops before posting; then the PO leaves Talentia's receipts list. Against the
// local Talentia mock (signed in), in Chrome for Testing; made-up POs.
// Run: node --test --test-concurrency=1 tests/e2e/total-receipt.e2e.test.mjs   (from po-boost/dev). Screenshots go to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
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

const today = todayIso();
const daysAgo = (n) => todayIso(new Date(Date.now() - n * 864e5));
const po = (n, fields) => ({
  numeroEngagement: n, fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'NORTHWIND IT', dateEngagement: daysAgo(200), statusEngagement: '2', ...fields,
});
// 95 days at 850: 56.5 received and invoiced, 38.5 left (made-up figures).
const consultant = (n, label) => po(n, {
  libelle: label, montantEngage: 80750, montantReception: 48025, montantFacture: 48025, dateReception: daysAgo(15), receptionBy: 'jdoe',
  lines: [{ libelle: 'Consultant - days', quantite: 95, prixUnitaire: 850, montantHT: 80750, fkUniteOeuvre: 'J', montantReceptionne: 48025, quantiteReceptionne: 56.5 }],
});
const ORDERS = [
  consultant('97811', 'Data engineer - everything delivered'),
  consultant('97812', 'Data engineer - ended early'),
  po('97813', { libelle: 'Licences', montantEngage: 3000, montantReception: 0, lines: [{ libelle: 'Licences', quantite: 3, prixUnitaire: 1000, montantHT: 3000 }] }),
];
const posts = () => mock.state.requests.filter((r) => r.path.includes('enrdeReceptionTotale')).length;
const finalOpened = () => mock.state.requests.filter((r) => r.path.includes('FROM_MENU_RECEPTION_BLOCAGE')).length;
const receiptWrites = () => mock.state.requests.filter((r) => r.path.includes('tableENRDE.action')).length;
const activeRow = (n) => app.getByTestId('talentia-table').locator(`tr[data-po="${n}"]`);

async function openPo(n) {
  await app.getByTestId('po-details').waitFor({ state: 'detached', timeout: 20000 });
  await activeRow(n).getByTestId('po-open').click();
  const page = app.getByTestId('po-details');
  await page.waitFor();
  // Its lines read: what Talentia's menu offers is known.
  await page.getByTestId('po-lines-table').waitFor({ state: 'attached', timeout: 30000 });
  return page;
}
async function closePo(page) {
  await page.getByTestId('po-details-close').click();
  await page.waitFor({ state: 'detached' });
}
// The fiscal year starting `ahead` months after this one (0: this month).
async function fiscalYearStart(ahead) {
  await app.getByTestId('nav-settings').click();
  await app.getByTestId('settings-tab-receipts').click();
  await pickFrom(app.getByTestId('pref-fy-start'), String(((new Date().getMonth() + ahead) % 12) + 1));
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await activeRow('97811').waitFor({ timeout: 30000 });
}

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS });
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'total-receipt', build: { base: mock.url }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  // Not in the fiscal year's last months, to begin with.
  await fiscalYearStart(0);
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('Receive\'s menu offers Receive everything left, and Receive the lock, only when Talentia\'s own menu does; no Final receipt entry (1.77.1)', async () => {
  await mock.setScenario({ totalHidden: true, finalHidden: true });
  let page = await openPo('97813');
  assert.equal(await page.getByTestId('po-receive').count(), 1);
  assert.equal(await page.getByTestId('po-receive-more').count(), 0, 'hidden, never disabled');
  // Talentia's menu offers no Réception avec blocage: no lock option in Receive.
  await page.getByTestId('po-receive').click();
  const receipt = app.getByTestId('receipt-dialog');
  await receipt.getByTestId('rd-qty').first().waitFor({ timeout: 30000 });
  assert.equal(await receipt.getByTestId('rd-block-option').count(), 0, 'hidden without Talentia\'s menu entry');
  await receipt.getByTestId('rd-cancel').click();
  await receipt.waitFor({ state: 'detached' });
  await closePo(page);
  await mock.setScenario({ totalHidden: false, finalHidden: false });
  page = await openPo('97811');
  const more = page.getByTestId('po-receive-more');
  await more.waitFor({ timeout: 20000 });
  await more.click();
  assert.deepEqual(await app.getByTestId('po-receive-more-list').getByRole('menuitem').allInnerTexts(), ['Receive everything left…']);
  assert.equal(await app.getByTestId('po-receive-more-final').count(), 0, 'no Final receipt… entry: a lock is an option of Receive');
  await shot('v177-action');
  await app.keyboard.press('Escape');
  // Its footer stays on top while the page scrolls under it (1.77: the timeline's steps painted over it), in a window
  // low enough for the timeline to pass under it.
  const size = app.viewportSize();
  await app.setViewportSize({ width: size.width, height: 640 });
  const covered = await page.evaluate(async (dialog) => {
    const foot = dialog.querySelector('.modal-foot');
    const found = [];
    for (let top = 0; top <= dialog.scrollHeight; top += 40) {
      dialog.scrollTop = top;
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const r = foot.getBoundingClientRect();
      for (let x = r.left + 8; x < r.right - 8; x += 24) {
        const el = document.elementFromPoint(x, r.top + r.height / 2);
        if (el && !foot.contains(el)) found.push(`${top}:${Math.round(x)}:${el.className}`);
      }
    }
    return found;
  });
  await app.setViewportSize(size);
  assert.deepEqual(covered, [], 'nothing over the dialog\'s footer');
  await closePo(page);
  assert.deepEqual(scriptErrors, []);
});

test('Receive everything left (1.77.1): a plain confirmation, that it can still be cancelled until Finance closes the month; Cancel sends nothing', async () => {
  const page = await openPo('97811');
  await page.getByTestId('po-receive-more').click();
  assert.equal(await app.getByTestId('po-receive-more-total').getAttribute('title') ?? await app.getByTestId('po-receive-more-total').getAttribute('data-tip'),
    'One receipt of everything not received yet (Talentia: Réception totale). It can still be cancelled until Finance closes the current month.');
  await app.getByTestId('po-receive-more-total').click();
  const dialog = app.getByTestId('total-dialog');
  await dialog.getByTestId('total-confirm').waitFor({ timeout: 20000 });
  assert.equal(await dialog.locator('h2').innerText(), 'Receive everything left on PO 97811');
  assert.equal(await dialog.getByTestId('total-what').innerText(),
    `Receive everything left on PO 97811: €32,725.00 of €80,750.00 (41%), dated ${today}. It can still be cancelled until Finance closes the current month.`);
  // Plain: no red or amber, no box to tick, no number to type, no year-end or money note.
  assert.equal(await dialog.locator('.banner.bad, .banner.warn, .btn.danger, input[type="checkbox"]').count(), 0);
  assert.doesNotMatch(await dialog.innerText(), /cannot be undone|no coming back|budget|Type the PO/i);
  assert.deepEqual(await dialog.locator('.modal-foot button').allInnerTexts(), ['Cancel', 'Receive everything left']);
  const confirm = dialog.getByTestId('total-confirm');
  assert.match(await confirm.getAttribute('class'), /\bprimary\b/);
  assert.equal(await confirm.isDisabled(), false);
  // A date after today: refused.
  await dialog.getByTestId('total-date').fill(todayIso(new Date(Date.now() + 2 * 864e5)));
  await dialog.getByTestId('total-date').dispatchEvent('change');
  assert.equal(await confirm.isDisabled(), true);
  assert.equal(await dialog.getByTestId('total-date-help').innerText(), 'A receipt cannot be dated after today.');
  await dialog.getByTestId('total-date').fill(today);
  await dialog.getByTestId('total-date').dispatchEvent('change');
  assert.equal(await confirm.isDisabled(), false);
  await shot('v1771-total-confirm');
  await dialog.getByTestId('total-cancel').click();
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual([posts(), mock.state.requests.filter((r) => r.path.includes('FROM_MENU_RECEPTION_TOTALE')).length], [0, 0], 'Cancel sends nothing, nothing opened');
  await closePo(page);
  assert.deepEqual(scriptErrors, []);
});

test('a changed amount stops before posting; confirmed as shown: received in full; then cancelled as any latest receipt, and received in full again', async () => {
  const run = async () => {
    const page = await openPo('97811');
    await page.getByTestId('po-receive-more').click();
    await app.getByTestId('po-receive-more-total').click();
    const dialog = app.getByTestId('total-dialog');
    await dialog.getByTestId('total-confirm').waitFor({ timeout: 20000 });
    await dialog.getByTestId('total-confirm').click();
    return { page, dialog };
  };
  // Talentia's form says another amount left than the one shown: nothing posted.
  await mock.setScenario({ totalReceipt: 'amount' });
  let { page, dialog } = await run();
  const changed = dialog.getByTestId('total-changed');
  await changed.waitFor({ timeout: 30000 });
  assert.equal(await changed.getAttribute('data-reason'), 'amount');
  assert.match(await changed.innerText(), /Talentia's form says €32,825\.00 is left, not the €32,725\.00 shown: nothing was sent\./);
  assert.equal(posts(), 0);
  await dialog.getByTestId('total-cancel').click();
  await dialog.waitFor({ state: 'detached' });
  await closePo(page);
  await mock.setScenario({ totalReceipt: null });
  ({ page, dialog } = await run());
  const done = dialog.getByTestId('total-done');
  await done.waitFor({ timeout: 60000 });
  assert.match(await done.innerText(), new RegExp(`^Received in full on ${today}: €32,725\\.00 received\\.\\s+It can still be cancelled until Finance closes the current month: the PO's Receipts → Cancel receipt\\.$`));
  assert.equal(posts(), 1, 'one post');
  await shot('v177-result');
  await dialog.getByTestId('total-cancel').click();
  await dialog.waitFor({ state: 'detached' });
  // The page opens again as Talentia lists the PO now: received in full.
  const again = app.getByTestId('po-details');
  await again.locator('.pd[data-stage="closed"]').waitFor({ timeout: 30000 });
  const mockRow = mock.state.orders.find((o) => o.raw.numeroEngagement === '97811').raw;
  assert.deepEqual([mockRow.montantReception, mockRow.statusEngagement, String(mockRow.isBloque)], [80750, '3', 'false']);
  // Its receipts: the receipt of everything left offered for cancelling, as Talentia's menu offers it (observed 2026-12-15).
  await again.getByTestId('pd-tab-receipts').click();
  const receipts = again.getByTestId('po-receipts');
  await receipts.getByTestId('rh-cancel').waitFor({ timeout: 30000 });
  assert.equal(await receipts.getByTestId('rh-final').count(), 0);
  await receipts.getByTestId('rh-cancel').click();
  await app.getByTestId('confirm-ok').waitFor();
  assert.match(await app.locator('.modal').last().innerText(), /Talentia cancels PO 97811's latest receipt at once: €32,725\.00 dated/);
  const cancels = () => mock.state.requests.filter((r) => r.path.includes('receptionAnnulation')).length;
  await app.getByTestId('confirm-ok').click();
  // To receive again: its page opens again as an active PO's, its earlier receipt the latest.
  await app.waitForFunction(() => document.querySelector('[data-testid="po-details"] .pd')?.dataset.stage === 'active', null, { timeout: 30000 });
  assert.equal(cancels(), 1);
  assert.deepEqual([mockRow.montantReception, mockRow.statusEngagement], [48025, '2']);
  await until(async () => /€48,025\.00/.test(await again.getByTestId('po-fact-received').innerText()), { what: 'its figures now' });
  // And everything left received again, from the same page.
  await again.getByTestId('po-receive-more').waitFor({ timeout: 30000 });
  await again.getByTestId('po-receive-more').click();
  await app.getByTestId('po-receive-more-total').click();
  await dialog.getByTestId('total-confirm').waitFor({ timeout: 20000 });
  await dialog.getByTestId('total-confirm').click();
  await dialog.getByTestId('total-done').waitFor({ timeout: 60000 });
  assert.equal(posts(), 2);
  assert.deepEqual([mockRow.montantReception, mockRow.statusEngagement], [80750, '3']);
  await dialog.getByTestId('total-cancel').click();
  await dialog.waitFor({ state: 'detached' });
  await again.locator('.pd[data-stage="closed"]').waitFor({ timeout: 30000 });
  await closePo(again);
  await app.getByTestId('stage-active').click();
  await until(async () => (await activeRow('97811').count()) === 0, { what: 'out of Active' });
  assert.deepEqual(scriptErrors, []);
});

test('lock after receipt (1.77.1): an option of Receive; ticked, what it releases at once; a red section and a box before anything is sent; then Locked', async () => {
  const page = await openPo('97812');
  await page.getByTestId('po-receive').click();
  const dialog = app.getByTestId('receipt-dialog');
  await dialog.getByTestId('rd-qty').waitFor({ timeout: 30000 });
  const option = dialog.getByTestId('rd-block-option');
  assert.match(await option.innerText(), /^Lock this PO after this receipt \(release the rest of its budget\)\s+Releases what was not received back to the budget\. Useful when a new PO replaces this one\. Optional\.$/);
  const box = dialog.getByTestId('rd-block');
  assert.equal(await box.isChecked(), false, 'unticked by default');
  assert.equal(await dialog.getByTestId('rd-block-note').isHidden(), true);
  await dialog.getByTestId('rd-qty').fill('16');
  await box.check();
  // Ticked: what is released, at once, and as the quantity changes.
  const note = dialog.getByTestId('rd-block-note');
  assert.equal(await note.innerText(), '22.5 days / €19,125.00 (24%) will be released and can\'t be received on this PO any more.');
  assert.match(await note.getAttribute('class'), /\bwarn\b/);
  await dialog.getByTestId('rd-qty').fill('10');
  assert.match(await note.innerText(), /^28\.5 days \/ €24,225\.00 \(30%\)/);
  await dialog.getByTestId('rd-qty').fill('16');
  assert.equal(await dialog.getByTestId('rd-submit').innerText(), 'Receive €13,600.00 and lock');
  await shot('v1771-lock-option');
  await dialog.getByTestId('rd-submit').click();
  const confirm = app.getByTestId('lock-confirm');
  await confirm.waitFor();
  assert.equal(await confirm.locator('h2').innerText(), 'Book this receipt?');
  const section = confirm.getByTestId('lock-section');
  assert.equal(await section.getAttribute('data-po'), '97812');
  assert.match(await section.getAttribute('class'), /\bbad\b/);
  assert.equal(await section.locator('p').first().innerText(),
    'PO 97812 will be locked after this receipt: 22.5 days / €19,125.00 not received is released from its budget, nothing more can be received on it, and this receipt can\'t be cancelled.');
  assert.deepEqual(await section.locator('strong').allInnerTexts(), ['22.5 days / €19,125.00 not received is released from its budget', 'this receipt can\'t be cancelled']);
  assert.match(await section.innerText(), /Lock only if nothing more will come on this PO, e\.g\. a new PO replaces it\.\s+Lock PO 97812: nothing more will be received on it$/);
  assert.doesNotMatch(await confirm.innerText(), /Type the PO|fiscal year/i);
  await until(async () => (await app.evaluate(() => document.activeElement?.dataset.testid)) === 'lock-cancel', { what: 'Cancel has the focus' });
  const ok = confirm.getByTestId('lock-ok');
  assert.equal(await ok.isDisabled(), true, 'nothing until its box is ticked');
  await shot('v1771-lock-confirm');
  // Cancel: nothing opened in Talentia.
  await confirm.getByTestId('lock-cancel').click();
  await confirm.waitFor({ state: 'detached' });
  assert.deepEqual([finalOpened(), receiptWrites()], [0, 0], 'nothing opened in Talentia before the confirmation');
  await dialog.getByTestId('rd-submit').click();
  await confirm.getByTestId('lock-check').check();
  assert.equal(await ok.isDisabled(), false);
  await ok.click();
  const result = dialog.getByTestId('rd-block-result');
  await result.waitFor({ timeout: 60000 });
  assert.deepEqual([await result.getAttribute('data-outcome'), await result.getAttribute('data-listed')], ['booked', 'false']);
  assert.equal(await result.innerText(), 'Received €13,600.00 · PO locked, 22.5 days / €19,125.00 released');
  assert.deepEqual([finalOpened(), receiptWrites(), mock.state.requests.filter((r) => r.path.includes('FROM_MENU_RECEPTION_PARTIELLE')).length], [1, 1, 0], 'through Réception avec blocage');
  await dialog.getByTestId('rd-close').click();
  await dialog.waitFor({ state: 'detached' });
  // Locked (status 3, isBloque, observed 2026-12-15): said so, with what was released; no receipt nor cancel action.
  const again = app.getByTestId('po-details');
  await again.locator('.pd[data-stage="closed"]').waitFor({ timeout: 30000 });
  const mockRow = mock.state.orders.find((o) => o.raw.numeroEngagement === '97812').raw;
  assert.deepEqual([mockRow.statusEngagement, String(mockRow.isBloque)], ['3', 'true']);
  assert.match(await again.getByTestId('po-write-done').innerText(), /^Received 16 days on .+ · PO locked, 22\.5 days \/ €19,125\.00 released$/);
  assert.match(await again.getByTestId('po-fact-ended').innerText(), /Locked · €19,125\.00 released/);
  assert.match(await again.locator('.pd-head').innerText(), /Locked · €19,125\.00 released/);
  assert.doesNotMatch(await again.innerText(), /Marked received|Received in full/);
  assert.deepEqual([await again.getByTestId('po-receive').count(), await again.getByTestId('po-receive-more').count()], [0, 0]);
  await shot('v1771-locked-badge');
  await again.getByTestId('pd-tab-receipts').click();
  const receipts = again.getByTestId('po-receipts');
  await receipts.getByTestId('rh-final').first().waitFor({ timeout: 30000 });
  assert.equal(await receipts.getByTestId('rh-final').first().innerText(), 'Locked');
  assert.equal(await receipts.locator('button[data-testid^="rh-"]').count(), 0, 'no cancel action, not even greyed');
  await closePo(again);
  await app.getByTestId('stage-active').click();
  await until(async () => (await activeRow('97812').count()) === 0, { what: 'out of Active' });
  // In Closed: its own quick filter and words.
  await app.getByTestId('stage-closed').click();
  const closedRow = app.getByTestId('talentia-table').locator('tr[data-po="97812"]');
  await closedRow.waitFor({ timeout: 30000 });
  assert.match(await closedRow.innerText(), /Locked · €19,125\.00 released/);
  assert.doesNotMatch(await closedRow.innerText(), /Marked received/);
  assert.equal(await app.getByTestId('quick-final').innerText(), 'Locked\n1');
  await app.getByTestId('quick-final').click();
  await closedRow.waitFor();
  assert.equal(await app.getByTestId('talentia-table').locator('tr[data-po="97811"]').count(), 0, 'received in full: not Locked');
  await app.getByTestId('quick-all').click();
  assert.deepEqual(scriptErrors, []);
});
