// End-to-end test of linked POs (1.70, ui/links.js, lib/po-links.js) and technical notes: a PO's Linked POs tab (a PO
// split in three, each link written on both POs in Talentia, one removed), the Notes tab hiding PO Boost's texts unless
// asked (remembered for every PO), a renewal linked to its PO when sent, and a new PO made from another one asking
// whether it continues it, advised by what changed. Against the local Talentia mock (signed in), in Chrome for Testing.
// Run: node --test --test-concurrency=1 tests/e2e/po-links.e2e.test.mjs   (from po-boost/dev). Screenshots go to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { openPoBoost, localDay, until, confirmCopy } from '../helpers/e2e.mjs';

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
const quarter = `Q${Math.floor(now.getMonth() / 3) + 1} ${now.getFullYear()}`;
const approved = (n, libelle, fields = {}) => ({
  numeroEngagement: n, libelle, statusEngagement: '2', fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'NORTHWIND IT', fkCodeService: 'TEST-ENTITY', fkNature: 'AUTRE',
  montantEngage: 7000, montantReception: 0, lines: [{ libelle, quantite: 10, prixUnitaire: 700, fkUniteOeuvre: 'J' }], ...fields,
});
const ORDERS = [
  approved('97601', `Platform run - ${quarter}`),
  approved('97602', 'Broad consulting'),
  approved('97603', 'Scoped consulting - security'),
  approved('97604', 'Scoped consulting - network'),
  approved('97605', 'Scoped consulting - cloud'),
];
const LINKS_TITLE = 'PO Boost · Commandes liées / Linked POs';
const linkText = (po) => (mock.state.orders.find((o) => o.raw.numeroEngagement === po)?.texts || []).find((x) => x.name === LINKS_TITLE)?.textAttachment || null;
const table = () => app.getByTestId('talentia-table');

async function openPo(po) {
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await table().locator(`tr[data-po="${po}"]`).waitFor({ timeout: 30000 });
  await table().locator(`tr[data-po="${po}"]`).getByTestId('po-open').click();
  const page = app.getByTestId('po-details');
  await page.waitFor();
  return page;
}
async function closeAll() {
  for (let i = 0; i < 5 && await app.locator('.modal-backdrop').count(); i++) await app.keyboard.press('Escape');
}

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS });
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'links', build: { base: mock.url }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('a PO split in three: linked from its Linked POs tab, written on both POs, the chain shown, one link removed', async () => {
  let page = await openPo('97602');
  await page.getByTestId('pd-tab-links').click();
  const panel = page.getByTestId('po-links');
  await panel.getByTestId('lk-next-none').waitFor();
  for (const po of ['97603', '97604', '97605']) {
    await panel.getByTestId('lk-add').click();
    const dialog = app.getByTestId('lk-dialog');
    await dialog.waitFor();
    assert.equal(await dialog.getByTestId('lk-side-next').isChecked(), true, 'as its next one by default');
    await dialog.getByTestId('lk-query').fill(po);
    await dialog.locator(`[data-testid="lk-pick"][data-po="${po}"]`).click();
    await dialog.waitFor({ state: 'detached' });
    await panel.locator(`[data-testid="lk-item"][data-po="${po}"]`).waitFor();
  }
  // Written on both POs in Talentia.
  await until(() => /Next : 97603, 97604, 97605\r\n/.test(linkText('97602') || '') && ['97603', '97604', '97605'].every((po) => /Previous : 97602\r\n/.test(linkText(po) || '')), { timeout: 30000 });
  await until(async () => (await panel.getByTestId('lk-state').evaluateAll((els) => els.map((e) => e.dataset.state))).every((s) => s === 'both'), { timeout: 30000 });
  assert.equal(await page.getByTestId('po-linked').innerText(), '3 linked POs');
  assert.equal(await page.getByTestId('pd-tab-links-count').innerText(), '3');
  await shot('k1-linked-split');
  // Its page from one of them: the previous one.
  await closeAll();
  page = await openPo('97603');
  await page.getByTestId('pd-tab-links').click();
  assert.deepEqual(await page.getByTestId('lk-previous').getByTestId('lk-item').evaluateAll((els) => els.map((e) => [e.dataset.po, e.dataset.depth])), [['97602', '1']]);
  await closeAll();
  // Removed from both texts, after a confirmation.
  page = await openPo('97602');
  await page.getByTestId('pd-tab-links').click();
  await page.locator('[data-testid="lk-item"][data-po="97605"]').getByTestId('lk-remove').click();
  await app.getByTestId('confirm-ok').click();
  await until(() => /Next : 97603, 97604\r\n/.test(linkText('97602') || '') && linkText('97605') === null, { timeout: 30000 });
  await page.locator('[data-testid="lk-item"][data-po="97605"]').waitFor({ state: 'detached' });
  assert.equal(await page.getByTestId('po-linked').innerText(), '2 linked POs');
  await closeAll();
  // The list says it.
  await until(async () => (await table().locator('tr[data-po="97602"]').getByTestId('row-linked').innerText()) === '2', { timeout: 10000 });
  // A PO's texts read again with no link changed: the list stays as drawn (1.98). The people directory, read meanwhile,
  // draws it again: waited for.
  await until(() => app.evaluate(async () => Object.values((await chrome.storage.local.get('peopleRead')).peopleRead || {}).some((r) => r.complete)), { timeout: 30000, what: 'the people read' });
  await app.waitForTimeout(600);
  await app.evaluate(async () => {
    const { links, service } = window.__poBoost;
    document.querySelector('[data-testid="talentia-table"] tr[data-po="97602"]').dataset.before = '1';
    await links.read(service.orders.find((o) => o.number === '97601'), []);
  });
  await app.waitForTimeout(600);
  assert.equal(await table().locator('tr[data-before]').count(), 1);
  assert.deepEqual(scriptErrors, []);
});

test('technical notes: hidden in the Notes tab unless shown, one choice for every PO, remembered', async () => {
  let page = await openPo('97602');
  await page.getByTestId('pd-tab-notes').click();
  const shared = page.getByTestId('po-shared-notes');
  await shared.getByTestId('po-shared-technical-toggle').waitFor({ timeout: 20000 });
  assert.equal(await shared.getByTestId('po-shared-technical-toggle').isChecked(), false, 'off by default');
  assert.equal(await shared.getByTestId('po-shared-note').count(), 0);
  assert.equal(await shared.getByTestId('po-shared-technical-hidden').innerText(), '(1 hidden)');
  assert.equal(await page.getByTestId('pd-tab-notes-count').isHidden(), true, 'no notes said');
  await shared.getByTestId('po-shared-technical-toggle').check();
  await shared.locator('[data-testid="po-shared-note"][data-technical="links"]').waitFor();
  assert.equal(await shared.getByTestId('po-shared-technical').innerText(), 'Technical: linked POs');
  await shot('k2-technical-notes');
  await closeAll();
  // Remembered: after a reload, on another PO.
  await app.reload();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  page = await openPo('97604');
  await page.getByTestId('pd-tab-notes').click();
  await page.getByTestId('po-shared-technical-toggle').waitFor({ timeout: 20000 });
  assert.equal(await page.getByTestId('po-shared-technical-toggle').isChecked(), true);
  await page.locator('[data-testid="po-shared-note"][data-technical="links"]').waitFor({ timeout: 20000 });
  await page.getByTestId('po-shared-technical-toggle').uncheck();
  await page.locator('[data-testid="po-shared-note"]').first().waitFor({ state: 'detached' });
  assert.equal(await app.evaluate(async () => (await chrome.storage.local.get('settings')).settings.technicalNotes), false);
  await closeAll();
});

test('a shared note Talentia refuses stays in its editor, as typed and editable again', async () => {
  const page = await openPo('97605');
  await page.getByTestId('pd-tab-notes').click();
  const shared = page.getByTestId('po-shared-notes');
  await shared.getByTestId('po-shared-add').click();
  const editor = shared.getByTestId('po-shared-editor');
  await editor.getByTestId('po-shared-title').fill('Contact');
  await editor.getByTestId('po-shared-input').fill('Ask the owner');
  await mock.setScenario({ textSave: 'fail' });
  const writes = mock.state.textWrites || 0;
  await editor.getByTestId('po-shared-save').click();
  await until(() => mock.state.textWrites > writes, { what: 'the note sent' });
  await until(() => editor.getByTestId('po-shared-input').isEditable(), { timeout: 20000, what: 'editable again' });
  assert.equal(await editor.getByTestId('po-shared-title').inputValue(), 'Contact');
  assert.equal(await editor.getByTestId('po-shared-input').inputValue(), 'Ask the owner');
  assert.equal(await editor.getByTestId('po-shared-cancel').isEnabled(), true);
  assert.equal(await editor.getByTestId('po-shared-save').innerText(), 'Share in Talentia');
  assert.equal(mock.state.textWrites, writes + 1, 'not sent again');
  await mock.setScenario({ textSave: null });
  await editor.getByTestId('po-shared-cancel').click();
  await closeAll();
});

test('a renewal sent is linked to its PO (the box ticked by default)', async () => {
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await table().locator('tr[data-po="97601"]').getByTestId('row-menu').click();
  await app.getByTestId('row-menu-list').getByTestId('row-menu-renew').click();
  await confirmCopy(app);
  await app.waitForFunction(() => window.__poBoost.draft?.copiedFrom?.kind === 'renewal', null, { timeout: 30000 });
  await app.getByTestId('realizationDate').fill(localDay());
  // Its line description, left unticked, is empty, said missing at once, and needed to send.
  assert.equal(await app.getByTestId('lineDescription').inputValue(), '');
  await app.locator('.field.invalid[data-field="lines.0.description"] .error:not([hidden])').waitFor({ state: 'attached' });
  assert.equal(await app.getByTestId('review-button').isDisabled(), true);
  const linesStep = app.getByTestId('wizard-step-lines');
  if (await linesStep.isVisible()) await linesStep.click();
  await app.getByTestId('lineDescription').fill('Renewed seats');
  await app.waitForFunction(() => !document.querySelector('[data-testid="review-button"]')?.disabled, null, { timeout: 30000 });
  await app.getByTestId('review-button').click();
  const review = app.getByTestId('review-modal');
  await review.getByTestId('review-link').waitFor();
  assert.equal(await review.getByTestId('review-link-box').isChecked(), true);
  assert.match(await review.getByTestId('review-link').innerText(), /Link to PO 97601 \(previous\)/);
  await shot('k3-renewal-review');
  await review.getByTestId('confirm-checkbox').check();
  await until(async () => !/duplicates|codes/.test(await review.getByTestId('send-button').getAttribute('data-blockers')), { timeout: 30000 });
  if (await review.getByTestId('duplicate-ack').count()) await review.getByTestId('duplicate-ack').check();
  await until(async () => !(await review.getByTestId('send-button').isDisabled()), { timeout: 30000 });
  await review.getByTestId('send-button').click();
  await review.getByTestId('send-result').waitFor({ timeout: 60000 });
  const created = (await review.getByTestId('po-number').innerText()).trim().match(/\d+/)[0];
  // The renewed PO (approved) says it at once; the new one (in approval) waits in this browser.
  await until(() => new RegExp(`Next : ${created}\\r\\n`).test(linkText('97601') || ''), { timeout: 30000 });
  // The renewed PO's side leaves this browser's waiting links once written there: waited for.
  const waiting = () => app.evaluate(() => Object.keys(window.__poBoost.links.pending));
  await until(async () => (await waiting()).length === 1, { timeout: 30000, what: 'only the new PO waiting' });
  assert.deepEqual(await waiting(), [`999001|${created}`]);
  await closeAll();
});

test('a new PO made from another one asks whether it continues it: Yes advised when alike, nothing chosen when not', async () => {
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await table().locator('tr[data-po="97603"]').getByTestId('row-menu').click();
  await app.getByTestId('row-menu-list').getByTestId('row-menu-use').click();
  await confirmCopy(app, { lineDescriptions: true });
  await app.waitForFunction(() => window.__poBoost.draft?.copiedFrom?.from?.number === '97603', null, { timeout: 30000 });
  await app.getByTestId('realizationDate').fill(localDay());
  await app.waitForFunction(() => !document.querySelector('[data-testid="review-button"]')?.disabled, null, { timeout: 30000 });
  await app.getByTestId('review-button').click();
  let review = app.getByTestId('review-modal');
  await review.getByTestId('review-link').waitFor();
  assert.equal(await review.getByTestId('review-link').getAttribute('data-verdict'), 'continuation');
  assert.equal(await review.getByTestId('review-link-yes').isChecked(), true);
  assert.match(await review.getByTestId('review-link-advice').innerText(), /probably a continuation/);
  await review.getByTestId('review-cancel').click();
  // Another supplier and description: different; nothing chosen, and the answer needed before sending.
  if (await app.getByTestId('create-mode-page').count()) await app.getByTestId('create-mode-page').click();
  const box = app.getByTestId('supplier');
  await box.waitFor();
  await box.getByTestId('supplier-selected').click();
  await box.getByTestId('supplier-input').click();
  await box.getByTestId('supplier-input').fill('contoso');
  await box.locator('.combo-opt[data-code="SUP-TEST-2"]').click({ timeout: 15000 });
  if (await app.getByTestId('confirm-ok').count()) await app.getByTestId('confirm-ok').click();
  await app.getByTestId('description').fill('Penetration test - portal');
  await app.waitForFunction(() => window.__poBoost.draft?.supplier?.code === 'SUP-TEST-2', null, { timeout: 10000 });
  await app.waitForFunction(() => !document.querySelector('[data-testid="review-button"]')?.disabled, null, { timeout: 30000 });
  await app.getByTestId('review-button').click();
  review = app.getByTestId('review-modal');
  await review.getByTestId('review-link').waitFor();
  assert.equal(await review.getByTestId('review-link').getAttribute('data-verdict'), 'different');
  assert.deepEqual([await review.getByTestId('review-link-yes').isChecked(), await review.getByTestId('review-link-no').isChecked()], [false, false]);
  assert.match(await review.getByTestId('review-link-changes').innerText(), /Supplier changed: SUP-TEST-1 → SUP-TEST-2/);
  await review.getByTestId('confirm-checkbox').check();
  await until(async () => /link-answer/.test(await review.getByTestId('send-button').getAttribute('data-blockers')));
  await review.getByTestId('review-link-needed').waitFor();
  await shot('k4-based-on-review');
  await review.getByTestId('review-link-no').check();
  await until(async () => !/link-answer/.test(await review.getByTestId('send-button').getAttribute('data-blockers')));
  await review.getByTestId('review-cancel').click();
  assert.deepEqual(scriptErrors, []);
});

test('this browser failing to keep its records (1.98): nothing sent when it cannot before, the PO said sent when it cannot after; the PO date reviewed', async () => {
  // The storage refusing one of PO Boost's keys, in this page.
  const refuse = (key) => app.evaluate((k) => {
    const area = chrome.storage.local;
    window.__set ??= area.set.bind(area);
    area.set = (items) => (k && k in items ? Promise.reject(new Error('QUOTA_BYTES')) : window.__set(items));
  }, key);
  const open = async () => {
    await app.getByTestId('review-button').click();
    const review = app.getByTestId('review-modal');
    await review.getByTestId('review-link-no').check();
    assert.match(await review.getByTestId('review-po-date').innerText(), new RegExp(String(new Date().getFullYear())));
    await until(async () => !/duplicates|codes/.test(await review.getByTestId('send-button').getAttribute('data-blockers')), { timeout: 30000 });
    if (await review.getByTestId('duplicate-ack').count()) await review.getByTestId('duplicate-ack').check();
    await review.getByTestId('confirm-checkbox').check();
    await until(async () => !(await review.getByTestId('send-button').isDisabled()), { timeout: 30000 });
    return review;
  };
  const headers = () => mock.state.requests.filter((r) => r.path.includes('createEntete')).length;
  const before = headers();
  try {
    let review = await open();
    await refuse('journals');
    await review.getByTestId('send-button').click();
    await review.getByTestId('send-result-error').waitFor({ timeout: 60000 });
    assert.equal(headers(), before);
    await refuse(null);
    await review.getByTestId('result-back').click();
    await review.waitFor({ state: 'detached' });
    review = await open();
    await refuse('history');
    await review.getByTestId('send-button').click();
    await review.getByTestId('send-result').waitFor({ timeout: 60000 });
    assert.equal(headers(), before + 1);
    await app.locator('.toast').filter({ hasText: 'This browser could not keep everything about this send: QUOTA_BYTES' }).waitFor();
    await review.getByTestId('new-po-after-send').click();
    await review.waitFor({ state: 'detached' });
  } finally {
    await refuse(null);
  }
  assert.deepEqual(scriptErrors, []);
});
