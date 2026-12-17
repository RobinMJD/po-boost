// End-to-end test of the organization's article guide (1.88, articleGuide): a PO line's Item list shows each mapped
// article's budget heading and category, finds an article by them, the chosen one's heading shows under it, and Budget
// categories lists the whole guide by heading, searchable. Only for the companies it is for; unmapped articles as before.
// Against the local Talentia mock (signed in), in Chrome for Testing; made-up articles and headings.
// Run: node --test --test-concurrency=1 tests/e2e/article-guide.e2e.test.mjs   (from po-boost/dev). Screenshots go to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { mockOrganization, DEMO_ARTICLE_GUIDE } from '../../mock-talentia/organization.mjs';
import { openPoBoost, until, pressHandled } from '../helpers/e2e.mjs';

let mock;
let app;
let closeBrowser;
const scriptErrors = [];
const shots = process.env.E2E_SHOTS;
const shot = async (name) => {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await app.evaluate(() => document.querySelectorAll('.toasts .toast, [data-testid="tooltip"]').forEach((el) => { el.hidden = true; }));
  await app.screenshot({ path: path.join(shots, `${name}.png`) });
};

// A combobox's choice, as the user makes it.
async function pick(testId, query, code) {
  const box = app.getByTestId(testId);
  const selected = box.getByTestId(`${testId}-selected`);
  if (await selected.count()) await selected.click();
  const input = box.getByTestId(`${testId}-input`);
  await input.click();
  await input.fill(query);
  const option = box.locator(`.combo-opt[data-code="${code}"]`);
  await option.waitFor({ timeout: 15000 });
  await option.click();
  await selected.waitFor();
}
// The item list opened (its choice cleared first), `query` typed: its options' codes, once they are `expected`.
async function itemOptions(query, expected) {
  const box = app.getByTestId('item');
  const selected = box.getByTestId('item-selected');
  if (await selected.count()) await selected.click();
  const input = box.getByTestId('item-input');
  await input.click();
  await input.fill(query);
  const codes = () => box.locator('.combo-opt[data-code]').evaluateAll((els) => els.map((e) => e.dataset.code));
  await until(async () => !(await box.locator('.spinner').count()) && (expected.length || await box.locator('.combo-msg').count()) && JSON.stringify(await codes()) === JSON.stringify(expected),
    { what: `"${query}" lists ${expected.join(', ') || 'nothing'}`, timeout: 10000 });
  assert.deepEqual(await codes(), expected);
}

// What every page must hold: buttons typed and named, ids once, fields labelled.
function auditUi() {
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

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  ({ app, close: closeBrowser } = await openPoBoost({
    name: 'article-guide', build: { base: mock.url, org: mockOrganization(mock.url, { articleGuide: DEMO_ARTICLE_GUIDE }) }, errors: scriptErrors,
  }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  await app.getByTestId('nav-new').click();
  const search = app.getByTestId('start-search');
  await search.waitFor();
  await search.press('Enter');
  await app.waitForFunction(() => location.hash === '#new?step=supplier');
  await app.getByTestId('wizard-step-order').click();
  await app.waitForFunction(() => location.hash === '#new?step=order');
  await app.getByTestId('description').fill('Article guide');
  await pick('department', 'entity', 'TEST-ENTITY');
  await pick('nature', '', 'AUTRE');
  await app.getByTestId('wizard-step-lines').click();
  await app.waitForFunction(() => location.hash === '#new?step=lines');
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('the item list: a mapped article\'s heading and category beside it, found by its heading or description; an unmapped one as before', async () => {
  assert.equal(await app.getByTestId('ag-open').isVisible(), true, 'Budget categories offered beside the item');
  await pick('category', '', 'HONORAIRE');
  await pick('subcategory', '', 'HONO_IT');
  await itemOptions('', ['TEST-CATEGORY']);
  const option = app.getByTestId('item').locator('.combo-opt[data-code="TEST-CATEGORY"]');
  assert.equal(await option.getByTestId('ag-opt').locator('.ag-heading').innerText(), '7.1 Fees, IT');
  assert.equal(await option.getByTestId('ag-tag').innerText(), 'TEST-CAT-01');
  assert.match(await option.getAttribute('title'), /7\.1 Fees, IT[\s\S]*Software development, IT consulting/);
  await option.hover();
  await until(async () => option.locator('.ag-desc').isVisible(), { what: 'its description on hover' });
  await shot('v188-item-guide');
  // Found by its heading, its category and its description, words in any order, accents and case aside.
  await itemOptions('fees it', ['TEST-CATEGORY']);
  await itemOptions('test-cat-01', ['TEST-CATEGORY']);
  await itemOptions('consulting software', ['TEST-CATEGORY']);
  await itemOptions('telecoms', []);
  await app.getByTestId('item-input').press('Escape');
  // Chosen: its heading under it, its description one click away, by keyboard too.
  await pick('item', '', 'TEST-CATEGORY');
  const note = app.getByTestId('ag-note');
  await note.waitFor();
  assert.match(await note.innerText(), /7\.1 Fees, IT[\s\S]*TEST-CAT-01/);
  const full = note.locator('.ag-desc-full');
  assert.equal(await full.isVisible(), false);
  await note.locator('summary').focus();
  await pressHandled(app, 'Enter');
  await full.waitFor();
  assert.match(await full.innerText(), /Software development/);
  assert.deepEqual(await auditUi(), []);
  // Another subcategory's article, its own heading.
  await pick('subcategory', '', 'HONO_CONS');
  await itemOptions('', ['HONO_CONS_ART']);
  assert.match(await app.getByTestId('item').locator('.combo-opt[data-code="HONO_CONS_ART"]').innerText(), /7\.3 Fees, consulting/);
  await app.getByTestId('item-input').press('Escape');
  // An article the guide does not name: as before, no heading, nothing under it.
  await pick('category', 'voyage', 'VOYAGEDEPL');
  await pick('subcategory', '', 'VOYAGE_GEN');
  await itemOptions('', ['VOYAGE_GEN_ART']);
  const plain = app.getByTestId('item').locator('.combo-opt[data-code="VOYAGE_GEN_ART"]');
  assert.equal(await plain.getByTestId('ag-opt').count(), 0);
  assert.equal(await plain.getAttribute('class'), 'combo-opt');
  await app.getByTestId('item-input').press('Escape');
  await pick('item', '', 'VOYAGE_GEN_ART');
  assert.equal(await app.getByTestId('item-guide').isVisible(), false, 'nothing under an unmapped article');
  assert.deepEqual(scriptErrors, []);
});

test('Budget categories: every article by heading, searchable, its title and source; Escape gives the focus back', async () => {
  const open = app.getByTestId('ag-open');
  await open.focus();
  await pressHandled(app, 'Enter');
  const dialog = app.getByTestId('ag-modal');
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /Budget categories \(demo\)/);
  assert.equal(await dialog.getByTestId('ag-meta').innerText(), 'Source: Controlling, demo mapping v1 · For companies 999001');
  await until(async () => (await app.evaluate(() => document.activeElement?.dataset.testid)) === 'ag-search', { what: 'the search focused' });
  assert.equal(await dialog.getByTestId('ag-status').innerText(), '8 articles');
  const headings = await dialog.getByTestId('ag-group').locator('h3').evaluateAll((els) => els.map((e) => e.firstChild.textContent));
  assert.deepEqual(headings, ['2.1 IT equipment (capex)', '4.1 Telecoms', '5.1 Office supplies', '7.1 Fees, IT', '7.2 Fees, audit and legal', '7.3 Fees, consulting', '9.9 Test heading']);
  const audit = dialog.getByTestId('ag-group').filter({ hasText: '7.2 Fees, audit and legal' });
  assert.deepEqual(await audit.getByTestId('ag-row').evaluateAll((els) => els.map((e) => e.dataset.article)), ['HONO_AUDIT_ART', 'HONO_JUR_ART']);
  assert.deepEqual(await auditUi(), []);
  await shot('v188-guide-dialog');
  await dialog.getByTestId('ag-search').fill('lawyers');
  await until(async () => (await dialog.getByTestId('ag-row').count()) === 1, { what: 'searched' });
  assert.equal(await dialog.getByTestId('ag-row').getAttribute('data-article'), 'HONO_JUR_ART');
  assert.equal(await dialog.getByTestId('ag-status').innerText(), '1 of 8 articles match');
  await dialog.getByTestId('ag-search').fill('nothing like this');
  await dialog.getByText('No article matches.').waitFor();
  await pressHandled(app, 'Escape');
  await dialog.waitFor({ state: 'detached' });
  await until(async () => (await app.evaluate(() => document.activeElement?.dataset.testid)) === 'ag-open', { what: 'the focus back on the button' });
  assert.deepEqual(scriptErrors, []);
});

test('Settings & help → Organization says the guide', async () => {
  await app.getByTestId('nav-settings').click();
  await app.getByTestId('settings-tab-org').click();
  const row = app.getByTestId('org-card').getByTestId('org-article-guide');
  await row.waitFor({ timeout: 20000 });
  assert.match(await row.innerText(), /Budget categories \(demo\) · 8 articles · Source: Controlling, demo mapping v1 · For companies 999001/);
  assert.deepEqual(scriptErrors, []);
});

test('a company the guide is not for: nothing shown', async () => {
  await app.getByTestId('nav-new').click();
  await app.waitForFunction(() => location.hash.startsWith('#new'));
  await app.evaluate(() => { location.hash = '#new?step=order'; });
  await pick('company', '999002', '999002');
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  await app.evaluate(() => { location.hash = '#new?step=lines'; });
  await app.waitForFunction(() => location.hash === '#new?step=lines');
  await until(async () => !(await app.getByTestId('ag-open').isVisible()), { what: 'Budget categories gone' });
  assert.equal(await app.getByTestId('item-guide').isVisible(), false);
  assert.deepEqual(scriptErrors, []);
});
