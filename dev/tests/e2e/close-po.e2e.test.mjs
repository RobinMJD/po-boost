// End-to-end test of closing a PO ("Solder", 1.72, ui/close-po.js) and of POs Talentia marks received with less received
// than ordered ("Marked received · n%"). Against the local Talentia mock (signed in), in Chrome for Testing; made-up POs.
// Run: node --test --test-concurrency=1 tests/e2e/close-po.e2e.test.mjs   (from po-boost/dev). Screenshots go to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { openPoBoost, until, pickFrom, confirmCopy } from '../helpers/e2e.mjs';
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

const daysAgo = (n) => todayIso(new Date(Date.now() - n * 864e5));
const po = (n, fields) => ({
  numeroEngagement: n, fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'NORTHWIND IT', dateEngagement: daysAgo(120), dateValidation: daysAgo(118), isSolde: 'false', ...fields,
});
const ORDERS = [
  // Marked received at 91 %, and less invoiced than received: never closed by PO Boost.
  po('97701', { libelle: 'Support desk - managed service', statusEngagement: '3', valueSatut: 'Réceptionné', montantEngage: 24000, montantReception: 21800, montantFacture: 19600,
    dateReception: daysAgo(15), receptionBy: 'jdoe', receipts: [{ amount: 21800, date: daysAgo(15), by: 'jdoe' }], invoices: [{ number: 'INV-0001', date: daysAgo(10), amount: 19600, receipt: 1, link: null }] }),
  // Marked received, every invoice booked: can be closed.
  po('97702', { libelle: 'Network audit', statusEngagement: '3', valueSatut: 'Réceptionné', montantEngage: 12000, montantReception: 10000, montantFacture: 10000,
    dateReception: daysAgo(30), receptionBy: 'jdoe', receipts: [{ amount: 10000, date: daysAgo(30), by: 'jdoe' }], invoices: [{ number: 'INV-0002', date: daysAgo(20), amount: 10000, receipt: 1, link: null }] }),
  // Approved, nothing received nor invoiced.
  po('97703', { libelle: 'Training - unused', statusEngagement: '2', montantEngage: 5000, montantReception: 0, montantFacture: 0 }),
  // Received in full.
  po('97704', { libelle: 'Licences - Q4 2025', statusEngagement: '3', valueSatut: 'Réceptionné', montantEngage: 3000, montantReception: 3000, montantFacture: 3000, dateReception: daysAgo(40) }),
];
const solderCalls = () => mock.state.requests.filter((r) => r.path.includes('solder.action')).length;
const closedRow = (n) => app.getByTestId('talentia-table').locator(`tr[data-po="${n}"]`);

async function openPo(n) {
  // The page of the PO before gone first (closing it may still be under way): never two pages at once.
  await app.getByTestId('po-details').waitFor({ state: 'detached', timeout: 20000 });
  await closedRow(n).getByTestId('po-open').click();
  const page = app.getByTestId('po-details');
  await page.waitFor();
  return page;
}

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS });
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'close-po', build: { base: mock.url }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  // The fiscal year ends next month: today is in its last two months.
  const month = new Date().getMonth() + 1;
  await app.getByTestId('nav-settings').click();
  await app.getByTestId('settings-tab-receipts').click();
  await pickFrom(app.getByTestId('pref-fy-start'), String(((month + 1) % 12) + 1));
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-closed').click();
  await closedRow('97702').waitFor({ timeout: 30000 });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('a PO Talentia marks received with less received than ordered says so, apart from those received in full', async () => {
  assert.match(await closedRow('97701').innerText(), /Marked received · 91%/);
  assert.doesNotMatch(await closedRow('97701').innerText(), /Received in full/);
  assert.match(await closedRow('97704').innerText(), /Received in full/);
  await app.getByTestId('quick-inFull').click();
  await until(async () => (await closedRow('97701').count()) === 0);
  assert.equal(await closedRow('97704').count(), 1);
  await app.getByTestId('quick-marked').click();
  await closedRow('97701').waitFor();
  assert.equal(await closedRow('97702').count(), 1);
  await app.getByTestId('quick-all').click();
  const page = await openPo('97701');
  assert.match(await page.getByTestId('po-fact-ended').innerText(), /Marked received · 91%/);
  assert.match(await page.getByTestId('po-sections').innerText(), /€21,800\.00 of €24,000\.00 was received \(€2,200\.00 not received\)/);
  await shot('s1-marked-received');
  await page.getByTestId('po-details-close').click();
  await page.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});

test('blocked while more is received than invoiced: said why, nothing sent; Remind me later', async () => {
  const page = await openPo('97701');
  await page.getByTestId('po-solder').click();
  const dialog = app.getByTestId('close-po-dialog');
  await dialog.getByTestId('close-po-blocked').waitFor({ timeout: 20000 });
  assert.match(await dialog.getByTestId('close-po-blocked').innerText(), /€21,800\.00 received but only €19,600\.00 invoiced \(€2,200\.00 not invoiced\)[\s\S]*every invoice is received and booked in Talentia/);
  assert.equal(await dialog.getByTestId('close-po-confirm').count(), 0, 'no way to close it from PO Boost');
  assert.equal(await dialog.getByTestId('close-po-history').count(), 1);
  await shot('s2-close-blocked');
  await dialog.getByTestId('close-po-remind').click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(solderCalls(), 0);
  await page.getByTestId('po-details-close').click();
  assert.deepEqual(scriptErrors, []);
});

test('the confirmation: irreversible, the invoices rule and the year-end warning; closes only once ticked and typed; Cancel does nothing', async () => {
  const page = await openPo('97702');
  await page.getByTestId('po-solder').click();
  const dialog = app.getByTestId('close-po-dialog');
  await dialog.getByTestId('close-po-confirm').waitFor({ timeout: 20000 });
  assert.match(await dialog.locator('h2').innerText(), /Close PO 97702: irreversible/);
  assert.match(await dialog.getByTestId('close-po-rule').innerText(), /All invoices for this PO must already be received and booked in Talentia/);
  assert.match(await dialog.getByTestId('close-po-year-end').innerText(), /next year's budget/);
  assert.match(await dialog.getByTestId('close-po-what').innerText(), /€2,000\.00[\s\S]*it cannot be undone, neither from PO Boost nor in Talentia/);
  assert.equal(await dialog.getByTestId('close-po-demo').count(), 0);
  assert.match(await dialog.getByTestId('close-po-fig-invoices').innerText(), /1$/);
  assert.doesNotMatch(await dialog.innerText(), /null|undefined/);
  await until(async () => (await app.evaluate(() => document.activeElement?.dataset.testid)) === 'close-po-cancel', { what: 'Cancel has the focus' });
  const confirm = dialog.getByTestId('close-po-confirm');
  assert.equal(await confirm.isDisabled(), true);
  await dialog.getByTestId('close-po-check').check();
  assert.equal(await confirm.isDisabled(), true, 'the number typed too');
  await dialog.getByTestId('close-po-typed').fill('97701');
  assert.equal(await confirm.isDisabled(), true, 'another number');
  await dialog.getByTestId('close-po-typed').fill('97702');
  assert.equal(await confirm.isDisabled(), false);
  await dialog.getByTestId('close-po-check').uncheck();
  assert.equal(await confirm.isDisabled(), true);
  await shot('s3-close-confirm');
  await dialog.getByTestId('close-po-cancel').click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(solderCalls(), 0, 'Cancel sends nothing');
  await page.getByTestId('po-details-close').click();
  assert.deepEqual(scriptErrors, []);
});

test('closing it: one request, said closed, and the PO shows as closed', async () => {
  const page = await openPo('97702');
  await page.getByTestId('po-solder').click();
  const dialog = app.getByTestId('close-po-dialog');
  await dialog.getByTestId('close-po-confirm').waitFor({ timeout: 20000 });
  await dialog.getByTestId('close-po-check').check();
  await dialog.getByTestId('close-po-typed').fill('97702');
  await dialog.getByTestId('close-po-confirm').click();
  // Read again (1.77): its page shown again as Talentia lists it now, closed, saying so at its top.
  const done = app.getByTestId('po-write-done');
  await done.waitFor({ timeout: 30000 });
  assert.match(await done.innerText(), /^PO 97702 is closed in Talentia \(on \d{4}-\d{2}-\d{2}\)\.$/);
  assert.equal(solderCalls(), 1);
  await app.locator('.pd[data-stage="closed"]').waitFor();
  assert.equal(await page.getByTestId('po-solder').count(), 0, 'no Close PO on a closed PO');
  await page.getByTestId('po-details-close').click();
  await page.waitFor({ state: 'detached' });
  await until(async () => /Closed/.test(await closedRow('97702').innerText()) && !/Marked received/.test(await closedRow('97702').innerText()), { timeout: 30000 });
  await app.getByTestId('quick-closedOut').click();
  await closedRow('97702').waitFor();
  await app.getByTestId('quick-all').click();
  assert.deepEqual(scriptErrors, []);
});

test('a PO with nothing received nor invoiced: closing it releases all of it, said so', async () => {
  await app.getByTestId('stage-active').click();
  const row = app.getByTestId('talentia-table').locator('tr[data-po="97703"]');
  await row.waitFor({ timeout: 30000 });
  await row.getByTestId('po-open').click();
  const page = app.getByTestId('po-details');
  await page.getByTestId('po-solder').click();
  const dialog = app.getByTestId('close-po-dialog');
  await dialog.getByTestId('close-po-unused').waitFor({ timeout: 20000 });
  await dialog.getByTestId('close-po-cancel').click();
  await page.getByTestId('po-details-close').click();
  assert.equal(solderCalls(), 1);
  assert.deepEqual(scriptErrors, []);
});

test('blocked, closed anyway (1.77): Keep the PO open is the default; a stronger confirmation names what is not invoiced; recorded so', async () => {
  await app.getByTestId('stage-closed').click();
  await closedRow('97701').waitFor({ timeout: 30000 });
  const page = await openPo('97701');
  assert.equal(await page.getByTestId('po-details-close').innerText(), 'Done', 'never "Close" beside Close PO…');
  await page.getByTestId('po-solder').click();
  const dialog = app.getByTestId('close-po-dialog');
  await dialog.getByTestId('close-po-blocked').waitFor({ timeout: 20000 });
  assert.equal(await dialog.getByTestId('close-po-cancel').innerText(), 'Keep the PO open');
  await until(async () => (await app.evaluate(() => document.activeElement?.dataset.testid)) === 'close-po-cancel', { what: 'Keep the PO open has the focus' });
  const anyway = dialog.getByTestId('close-po-anyway');
  assert.equal(await anyway.innerText(), 'Close anyway…');
  assert.match(await anyway.getAttribute('class'), /danger/);
  await shot('v177-close-blocked');
  await anyway.click();
  const confirm = dialog.getByTestId('close-po-confirm');
  await confirm.waitFor();
  assert.equal(await dialog.locator('h2').innerText(), 'Close PO 97701 with €2,200.00 not invoiced?');
  assert.match(await dialog.getByTestId('close-po-missing').innerText(),
    /€2,200\.00 received is not invoiced\. Once the PO is closed, that invoice can no longer be paid against this PO[\s\S]*Only if no invoice will ever come for it/);
  assert.match(await dialog.getByTestId('close-po-year-end').innerText(), /next year's budget/);
  assert.equal(await dialog.getByTestId('close-po-rule').count(), 0);
  await until(async () => (await app.evaluate(() => document.activeElement?.dataset.testid)) === 'close-po-cancel', { what: 'Cancel has the focus' });
  assert.equal(await dialog.getByTestId('close-po-cancel').innerText(), 'Cancel');
  assert.equal(await confirm.isDisabled(), true);
  await dialog.getByTestId('close-po-check').check();
  assert.equal(await confirm.isDisabled(), true, 'the number typed too');
  await dialog.getByTestId('close-po-typed').fill('97701');
  assert.equal(await confirm.isDisabled(), false);
  assert.equal(await confirm.innerText(), 'Close PO 97701 anyway');
  await shot('v177-close-anyway');
  await dialog.getByTestId('close-po-cancel').click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(solderCalls(), 1, 'Cancel sends nothing (the one close is 97702\'s)');
  // Again, confirmed: closed, said with what is not invoiced, and its page says it.
  await page.getByTestId('po-solder').click();
  await dialog.getByTestId('close-po-anyway').click();
  await dialog.getByTestId('close-po-check').check();
  await dialog.getByTestId('close-po-typed').fill('97701');
  await dialog.getByTestId('close-po-confirm').click();
  const done = app.getByTestId('po-write-done');
  await done.waitFor({ timeout: 30000 });
  assert.match(await done.innerText(), /^PO 97701 is closed in Talentia \(on \d{4}-\d{2}-\d{2}\), with €2,200\.00 not invoiced\.$/);
  assert.equal(solderCalls(), 2);
  await until(async () => /Closed/.test(await closedRow('97701').innerText()), { timeout: 30000 });
  const closed = app.getByTestId('po-details');
  await closed.getByTestId('po-closed-missing').waitFor();
  assert.match(await closed.getByTestId('po-closed-missing').innerText(), /Closed with PO Boost on .+ with €2,200\.00 received and not invoiced/);
  await closed.getByTestId('po-details-close').click();
  assert.deepEqual(scriptErrors, []);
});

test('a closed PO is copied and renewed like an active one: row menu, its page and Start from…', async () => {
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-closed').click();
  await closedRow('97704').getByTestId('row-menu').click();
  const menu = app.getByTestId('row-menu-list');
  await menu.getByTestId('row-menu-use').waitFor();
  await menu.getByTestId('row-menu-renew').waitFor();
  await app.keyboard.press('Escape');
  const page = await openPo('97704');
  await page.getByTestId('po-details-use').waitFor();
  await page.getByTestId('po-details-renew').click();
  // Cancel: no draft made, the one there left as it was.
  const before = await app.evaluate(() => window.__poBoost.draft);
  const dialog = app.getByTestId('carry-dialog');
  assert.match(await dialog.innerText(), /Renewal of PO 97704[\s\S]*Licences - Q4 2025 → Licences - Q1 2026/);
  await dialog.getByTestId('carry-cancel').click();
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(await app.evaluate(() => window.__poBoost.draft), before);
  await closedRow('97704').getByTestId('row-menu').click();
  await menu.getByTestId('row-menu-renew').click();
  await confirmCopy(app);
  await app.getByTestId('copied-banner').waitFor({ timeout: 30000 });
  assert.match(await app.getByTestId('copied-banner').innerText(), /PO 97704/);
  assert.equal(await app.getByTestId('description').inputValue(), 'Licences - Q1 2026');
  // A renewal's line descriptions start unticked too: empty, to be written for the new period.
  const kept = await app.evaluate(() => window.__poBoost.draft.lines.map((l) => l.description));
  assert.ok(kept.every((x) => x === ''), JSON.stringify(kept));
  await app.getByTestId('wizard-step-start').click();
  await app.getByTestId('start-search').fill('97702');
  const item = app.getByTestId('start-lists').locator('button', { hasText: '97702' });
  await item.first().waitFor({ timeout: 30000 });
  assert.match(await item.first().innerText(), /Closed/);
  await item.first().click();
  // A copy's line descriptions start unticked, their old text shown.
  assert.equal(await dialog.getByTestId('carry-detail-description').isChecked(), false);
  await dialog.getByTestId('carry-description-0').waitFor();
  assert.equal(await dialog.getByTestId('carry-detail-unitPrice').isChecked(), true);
  // Left out: the description and the department, whose nature and item codes go with it.
  await dialog.getByTestId('carry-field-description').uncheck();
  await dialog.getByTestId('carry-field-department').uncheck();
  assert.equal(await dialog.getByTestId('carry-field-nature').isDisabled(), true);
  assert.equal(await dialog.getByTestId('carry-field-nature').isChecked(), false);
  assert.match(await dialog.innerText(), /Not copied without the department/);
  await shot('cy-dialog-one-line');
  await dialog.getByTestId('carry-create').click();
  await until(async () => /PO 97702/.test(await app.getByTestId('copied-banner').innerText()), { what: 'copied from the closed PO', timeout: 30000 });
  assert.equal(await app.getByTestId('description').inputValue(), '');
  const draft = await app.evaluate(() => window.__poBoost.draft);
  assert.deepEqual([draft.department, draft.nature, draft.supplier?.code, draft.copiedFrom?.chosen], [null, null, 'SUP-TEST-1', true]);
  assert.ok(draft.lines.every((l) => l.description === ''), 'line descriptions left to write');
  // Opened on the first step with something to fill in, its empty fields said at once.
  await until(async () => (await app.getByTestId('wizard-step-order').getAttribute('aria-current')) === 'step', { what: 'the order step' });
  await app.locator('.field.invalid').filter({ has: app.getByTestId('description') }).waitFor();
  await app.locator('.field.invalid').filter({ has: app.getByTestId('department') }).waitFor();
  await shot('cy-form-highlighted');
  assert.deepEqual(scriptErrors, []);
});

test('why several lines is offered by the copy dialog; without the budget years, "one line per year" is left out and missing', async () => {
  await app.evaluate(async () => {
    const company = window.__poBoost.service.state.user.company;
    const line = (year) => ({ quantity: 1, unitPrice: 100, description: `Year ${year}`, budgetYear: String(year) });
    await chrome.storage.local.set({ history: [{ id: 'h_split', draftId: 'd_split', poNumber: null, sentAt: Date.now(), phase: 'done', amount: 200,
      draft: { id: 'd_split', company, supplier: { code: 'SUP-TEST-1', label: 'NORTHWIND IT' }, description: 'Two-year support', linesSplit: 'year', lines: [line(2030), line(2031)] } }] });
  });
  await app.getByTestId('nav-new').click();
  await app.getByTestId('wizard-step-start').click();
  await app.getByTestId('start-search').fill('Two-year support');
  await app.getByTestId('start-lists').locator('button', { hasText: 'Two-year support' }).first().click();
  const dialog = app.getByTestId('carry-dialog');
  const why = dialog.getByTestId('carry-field-linesSplit');
  assert.equal(await why.isChecked(), true);
  assert.match(await dialog.innerText(), /Why several lines\s*One line per budget year/);
  await shot('cy-dialog-why-several-lines');
  await dialog.getByTestId('carry-detail-budgetYear').uncheck();
  assert.equal(await why.isDisabled(), true);
  assert.match(await dialog.innerText(), /Not copied without the budget years/);
  await dialog.getByTestId('carry-create').click();
  await until(async () => (await app.evaluate(() => window.__poBoost.draft?.description)) === 'Two-year support', { what: 'the copy' });
  const draft = await app.evaluate(() => window.__poBoost.draft);
  assert.deepEqual([draft.linesSplit, draft.lines.map((l) => l.budgetYear)], [null, [null, null]]);
  await app.getByTestId('wizard-step-lines').click();
  await app.locator('.split-choice.todo').waitFor();
  assert.deepEqual(scriptErrors, []);
});
