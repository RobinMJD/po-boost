// End-to-end test of Purchase orders' advanced filters (1.92, ui/advanced-filters.js): by department first, then each kind of
// filter, together (1.97: the choices of each kind, relative ones, patterns, one of a newer version), on the whole list (well past the 100 rows drawn), the counts, the ticked rows and both exports following
// them; a tab without the field; a view saved; Reset filters; the keyboard; French. Against the local Talentia mock (signed
// in), in Chrome for Testing; made-up POs dated from today.
// Run: node --test --test-concurrency=1 tests/e2e/advanced-filters.e2e.test.mjs   (from po-boost/dev). Screenshots go to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { openPoBoost, until, localDay, pickFrom, optionsOf } from '../helpers/e2e.mjs';
import { saved, xlsxRows, csvRows } from '../helpers/exports.mjs';

let mock;
let app;
let closeBrowser;
const scriptErrors = [];
const shots = process.env.E2E_SHOTS;
const shot = async (name) => {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await app.waitForTimeout(400);
  await app.screenshot({ path: path.join(shots, `${name}.png`) });
};

const COMPANIES = ['999001', '999002'];
const DEPARTMENTS = ['IT-01', 'IT-02', 'HR-01', 'FAC-01', ''];
const daysAgo = (n) => localDay(new Date(Date.now() - n * 864e5));
// 400 POs, all the user's. Of ten: one being entered, one waiting for its approval, five to receive, two received in full,
// one closed.
const ORDERS = Array.from({ length: 400 }, (_, i) => {
  const k = i % 10;
  const [statusEngagement, valueSatut] = k === 0 ? ['0', 'En cours de saisie'] : k === 1 ? ['8', 'En attente de validation'] : k < 7 ? ['2', 'Validé'] : ['3', 'Réceptionné'];
  const n = Math.floor(i / 10);
  return {
    numeroEngagement: String(500000 + i), fkSociete: COMPANIES[i % 2], libelle: `Service ${i}`, statusEngagement, valueSatut, isSolde: String(k === 9), ...(k === 9 ? { dateSolde: daysAgo(3) } : {}),
    montantEngage: 100 * (n + 1), montantReception: k > 6 ? 100 * (n + 1) : 0, montantFacture: 0, dateEngagement: daysAgo(30 + n), ...(k > 1 ? { dateValidation: daysAgo(20) } : {}),
    ...(k > 6 ? { dateReception: daysAgo(5), receptionBy: 'jdoe' } : {}), fkFournisseur: `SUP-TEST-${n % 12}`, raisonSocialeTiers: `ACME ${n % 12}`, createdBy: 'jdoe', fkDemandeur: n % 4 ? 'jdoe' : 'asmith',
    fkCodeService: DEPARTMENTS[n % 5], fkAxe0: `CC-TEST-${n % 3}`, fkNature: n % 2 ? '606100' : '615200',
  };
});
const ACTIVE = ORDERS.filter((_, i) => i % 10 > 1 && i % 10 < 7);
const nOf = (list, test) => list.filter(test).length;

const id = (x) => app.getByTestId(x);
const dialog = () => id('advanced-filters');
const block = (field) => dialog().locator(`[data-testid="af-block"][data-field="${field}"]`);
const connected = () => app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 60000 });
const tabCount = async (tab) => Number((await id(`stage-${tab}`).locator('.count').innerText()).trim());
const rowsShown = () => app.evaluate(() => Number(document.querySelector('[data-testid="talentia-table"]')?.dataset.rows || 0));
const matching = async (n) => until(async () => (await id('af-count').getAttribute('data-n')) === String(n), { what: `${n} POs matching`, timeout: 8000 });
const apply = async () => { await id('af-apply').click(); await dialog().waitFor({ state: 'detached' }); };
const open = async () => { await id('orders-advanced').click(); await dialog().waitFor(); };
// The block without a field yet: its field chosen.
const choose = async (field) => { await pickFrom(dialog().locator('[data-testid="af-block"][data-field=""] [data-testid="af-field"]'), field); return block(field); };
const tick = (field, ...values) => pickFrom(block(field).getByTestId('af-values'), values);

// The list's export, Excel then CSV: the POs in each, and what its dialog says of the filters.
async function exported(button = 'orders-export') {
  const box = id('orders-export-dialog');
  await id(button).click();
  await box.waitFor();
  const words = await box.getByTestId('xc-filters').locator('li').allInnerTexts();
  const xlsx = await xlsxRows(await saved(app, () => box.getByTestId('xc-xlsx').click()));
  await box.waitFor({ state: 'detached' });
  await id(button).click();
  const csv = await csvRows(await saved(app, () => box.getByTestId('xc-csv').click()));
  await box.waitFor({ state: 'detached' });
  return { xlsx: Object.values(xlsx)[0], csv, words };
}

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS, companyChoices: COMPANIES });
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'advanced-filters', build: { base: mock.url }, launch: { acceptDownloads: true }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await id('welcome').waitFor({ timeout: 20000 });
  await id('welcome-advanced').click();
  await connected();
  await until(() => app.evaluate(() => !!window.__poBoost.service.closedOrders && !window.__poBoost.service.closedLoading), { what: 'the full list read', timeout: 60000 });
  await id('nav-orders').click();
  await id('stage-active').click();
  await until(async () => (await tabCount('active')) === ACTIVE.length, { what: 'the active POs' });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('by department: the values of the whole list with their counts, then the tabs, the rows and both files', { timeout: 120000 }, async () => {
  await open();
  assert.equal(await dialog().getByTestId('af-field').evaluate((el) => el === document.activeElement), true, 'its first field has the focus');
  await shot('advanced-filters-1-empty');
  const dep = await choose('department');
  // 40 POs a department, 40 without one: counted past the 100 rows drawn.
  assert.deepEqual((await optionsOf(dep.getByTestId('af-values'))).map((o) => [o.value, o.count]), [['FAC-01', '40'], ['HR-01', '40'], ['IT-01', '40'], ['IT-02', '40']]);
  assert.match(await dep.getByTestId('af-values-note').innerText(), /^40 POs have none$/);
  await tick('department', 'IT-01', 'IT-02');
  await matching(80);
  await apply();
  assert.equal(await rowsShown(), 80);
  assert.deepEqual([await tabCount('active'), await tabCount('approval'), await tabCount('closed'), await tabCount('all')], [80, 32, 48, 160]);
  assert.equal(await id('orders-advanced').innerText(), 'Advanced filters\n1');
  assert.equal(await id('af-chips').locator('.af-chip').innerText(), 'Department is IT-01 or IT-02');
  await shot('advanced-filters-2-department');
  const file = await exported();
  assert.deepEqual([file.xlsx, file.csv], [80, 80]);
  assert.ok(file.words.includes('Department: IT-01 or IT-02'), file.words.join(' | '));
});

test('several filters together: values, amounts, dates, people, text, empty; ticked rows exported', { timeout: 120000 }, async () => {
  await open();
  await id('af-add').click();
  const amount = await choose('amount');
  await amount.getByTestId('af-min').fill('1,000');
  await amount.getByTestId('af-max').fill('x');
  await id('af-apply').click();
  assert.equal(await amount.getByTestId('af-max').getAttribute('aria-invalid'), 'true', 'a wrong number is said, not applied');
  await amount.getByTestId('af-max').fill('3000');
  const inDept = (o) => /^IT/.test(o.fkCodeService) && o.montantEngage >= 1000 && o.montantEngage <= 3000;
  await matching(nOf(ACTIVE, inDept));
  await id('af-add').click();
  await (await choose('date')).getByTestId('af-from').fill(daysAgo(50));
  await id('af-add').click();
  const who = await choose('requester');
  await pickFrom(who.getByTestId('af-op'), 'has');
  await who.getByTestId('af-text').fill('jdo');
  await id('af-add').click();
  const nature = await choose('nature');
  await pickFrom(nature.getByTestId('af-op'), 'notIn');
  await tick('nature', '615200');
  await id('af-add').click();
  await pickFrom((await choose('lastReceipt')).getByTestId('af-op'), 'empty');
  const want = nOf(ACTIVE, (o) => inDept(o) && o.dateEngagement >= daysAgo(50) && o.fkDemandeur === 'jdoe' && o.fkNature !== '615200');
  assert.ok(want > 3 && want < 80);
  await matching(want);
  // A field already used is not offered twice.
  assert.equal((await optionsOf(nature.getByTestId('af-field'))).find((o) => o.value === 'amount').disabled, true);
  await shot('advanced-filters-3-several');
  await apply();
  assert.equal(await rowsShown(), want);
  assert.equal(await id('af-chips').locator('.af-chip').count(), 6);
  await shot('advanced-filters-4-active');
  const all = await exported();
  assert.deepEqual([all.xlsx, all.csv], [want, want]);
  assert.equal(all.words.length, 9, all.words.join(' | '));
  for (const i of [0, 1, 2]) await id('select-row').nth(i).check();
  const ticked = await exported('bulk-export');
  assert.deepEqual([ticked.xlsx, ticked.csv], [3, 3]);
});

test('each removed on its own, the focus kept beside it; what hides every PO said', { timeout: 60000 }, async () => {
  for (const field of ['nature', 'requester', 'date', 'amount']) await id(`af-remove-${field}`).click();
  assert.equal(await rowsShown(), 80);
  assert.equal(await app.evaluate(() => document.activeElement?.dataset.testid), 'af-remove-lastReceipt');
  await id('af-edit-lastReceipt').click();
  await dialog().waitFor();
  await pickFrom(block('lastReceipt').getByTestId('af-op'), 'notEmpty');
  await matching(0);
  await apply();
  assert.match(await app.locator('.orders-body').innerText(), /Your advanced filters hide 200 POs here\./);
  await id('af-clear-empty').click();
  assert.equal(await rowsShown(), 200);
  assert.equal(await id('af-chips').isVisible(), false);
});

test('a filter on a field another tab does not have hides nothing there, and says so', { timeout: 60000 }, async () => {
  await id('stage-approval').click();
  await open();
  const waiting = await choose('waiting');
  await pickFrom(waiting.getByTestId('af-op'), 'empty');
  await until(async () => (await id('af-count').getAttribute('data-n')) != null, { what: 'the count' });
  await apply();
  const chip = id('af-chips').locator('.af-chip');
  assert.equal(await chip.getAttribute('data-on'), '1');
  await id('stage-closed').click();
  assert.equal(await tabCount('closed'), 120);
  assert.equal(await chip.getAttribute('data-on'), '0');
  assert.match(await chip.innerText(), /not on this tab/);
  await shot('advanced-filters-5-other-tab');
  await open();
  assert.equal(await dialog().getByTestId('af-off').count(), 1);
  await id('af-cancel').click();
  assert.ok(!(await exported()).words.some((w) => /Waiting/i.test(w)));
  await id('stage-drafts').click();
  assert.equal(await id('orders-advanced').count() + Number(await id('af-chips').isVisible()), 0);
  await id('stage-active').click();
});

test('kept over a reload, in a saved view, and cleared by Reset filters', { timeout: 90000 }, async () => {
  await id('orders-reset-filters').click();
  assert.equal(await id('af-chips').isVisible(), false);
  await open();
  await choose('costCenter');
  await tick('costCenter', 'CC-TEST-1');
  await apply();
  const n = nOf(ACTIVE, (o) => o.fkAxe0 === 'CC-TEST-1');
  assert.equal(await rowsShown(), n);
  await id('orders-views').click();
  await id('views-save').click();
  await id('prompt-input').fill('One cost centre');
  await id('prompt-save').click();
  await until(() => app.evaluate(() => /view=/.test(location.hash)), { what: 'the view saved' });
  await app.reload();
  await connected();
  await until(async () => (await rowsShown()) === n, { what: 'the view as saved after a reload' });
  const view = await app.evaluate(() => location.hash);
  await id('orders-reset-filters').click();
  assert.equal(await rowsShown(), 200);
  assert.equal(await app.evaluate(() => /view=/.test(location.hash)), false);
  await app.evaluate((h) => { location.hash = h; }, view);
  await until(async () => (await rowsShown()) === n, { what: 'the view opened again' });
  assert.equal(await id('af-chips').locator('.af-chip').innerText(), 'Cost centre is CC-TEST-1');
  await id('orders-reset-filters').click();
});

test('each kind its own choices (1.97): relative days, a number equal to, the user, a pattern checked as one types', { timeout: 120000 }, async () => {
  await open();
  // The fields by part, each part by name; found by typing.
  const field = dialog().getByTestId('af-field');
  await field.click();
  const list = app.locator(`[id="${await field.getAttribute('aria-controls')}"]`);
  assert.deepEqual(await list.locator('.lp-group-t').allInnerTexts().then((x) => x.map((y) => y.toLowerCase())), ['the po', 'people', 'amounts', 'dates']);
  await app.keyboard.type('desc');
  await app.keyboard.press('Enter');
  const text = block('description');
  await pickFrom(text.getByTestId('af-op'), 're');
  const typed = text.getByTestId('af-text');
  await typed.fill('^service (1|2)\\d$');
  const like = (o) => /^service (1|2)\d$/i.test(o.libelle);
  await matching(nOf(ACTIVE, like));
  assert.match(await text.getByTestId('af-re-found').innerText(), /Service 12 · Service 14 · Service 16/);
  await text.getByTestId('af-re-help').locator('summary').click();
  await shot('advanced-filters-7-pattern');
  await text.getByTestId('af-case').check();
  await matching(0);
  await text.getByTestId('af-case').uncheck();
  // Not a pattern: said in words, the count waits, and Apply goes to it.
  await typed.fill('service (1|2');
  assert.match(await text.getByTestId('af-re-error').innerText(), /parenthes|bracket|group/i);
  assert.equal(await typed.getAttribute('aria-invalid'), 'true');
  await until(async () => (await id('af-count').getAttribute('data-n')) === '', { what: 'the count waiting' });
  await id('af-apply').click();
  assert.equal(await dialog().isVisible(), true);
  assert.equal(await typed.evaluate((el) => el === document.activeElement), true);
  await shot('advanced-filters-8-pattern-refused');
  // Slow with the browser's own engine: answered at once here.
  await typed.fill('a*a*a*a*a*a*a*b');
  await matching(0);
  await typed.fill('^service (1|2)\\d$');
  await id('af-add').click();
  const date = await choose('date');
  await pickFrom(date.getByTestId('af-op'), 'rel-last');
  await date.getByTestId('af-days').fill('0');
  assert.equal(await date.getByTestId('af-days').getAttribute('aria-invalid'), 'true');
  await date.getByTestId('af-days').fill('32');
  assert.match(await date.getByTestId('af-relative').innerText(), /\d{4}/);
  await id('af-add').click();
  const who = await choose('createdBy');
  await pickFrom(who.getByTestId('af-values'), ['@me']);
  const want = nOf(ACTIVE, (o) => like(o) && o.dateEngagement >= daysAgo(31));
  assert.ok(want > 0 && want < nOf(ACTIVE, like));
  await matching(want);
  assert.equal(await text.getByTestId('af-re-found').getAttribute('data-n'), '10', 'what the pattern finds by itself');
  await shot('advanced-filters-9-kinds');
  await apply();
  assert.equal(await rowsShown(), want);
  assert.deepEqual((await id('af-chips').locator('.af-chip').allInnerTexts()).sort(), ['Created by is me', 'Date is in the last 32 days', 'Description matches the pattern ^service (1|2)\\d$'].sort());
  await id('af-edit-date').click();
  await pickFrom(block('date').getByTestId('af-op'), 'between');
  await block('date').getByTestId('af-remove').click();
  await id('af-add').click();
  const amount = await choose('amount');
  await pickFrom(amount.getByTestId('af-op'), 'eq');
  await amount.getByTestId('af-one').fill('200');
  await matching(nOf(ACTIVE, (o) => like(o) && o.montantEngage === 200));
  await id('af-cancel').click();
  await id('orders-reset-filters').click();
});

test('a view with a filter this version does not know, or a pattern it refuses: shown, not applied, never lost (1.97)', { timeout: 90000 }, async () => {
  const strange = [{ field: 'department', op: 'in', values: ['IT-01'] }, { field: 'description', op: 're', text: '(a' }, { field: 'weather', op: 'has', text: 'rain' }];
  const kept = () => app.evaluate(() => window.__poBoost.settings.savedViews.find((v) => v.id === 'v_newer1').state.advanced.map((f) => f.field).sort().join());
  await app.evaluate((advanced) => window.__poBoost.saveSettings((s) => ({ savedViews: [...(s.savedViews || []), { id: 'v_newer1', name: 'Newer', pinned: false, state: { stage: 'active', advanced } }] })), strange);
  await app.evaluate(() => { location.hash = '#orders?view=v_newer1'; });
  await until(async () => (await rowsShown()) === 40, { what: 'the filter that is known applied alone' });
  const chip = (field) => id('af-chips').locator(`.af-chip[data-field="${field}"]`);
  assert.equal(await chip('weather').getAttribute('data-problem'), 'unknown');
  assert.match(await chip('description').innerText(), /not applied/i);
  assert.ok((await chip('description').getByTestId('af-edit-description').getAttribute('title')).length > 40);
  await shot('advanced-filters-10-not-applied');
  assert.equal(await kept(), 'department,description,weather');
  await open();
  assert.equal(await dialog().getByTestId('af-off').getAttribute('data-field'), 'weather');
  await block('description').getByTestId('af-text').fill('(a)');
  await matching(0);
  await block('description').getByTestId('af-remove').click();
  await apply();
  assert.deepEqual(await id('af-chips').locator('.af-chip').evaluateAll((els) => els.map((e) => e.dataset.field)), ['department', 'weather']);
  await id('af-remove-weather').click();
  await id('orders-reset-filters').click();
});

test('with the keyboard, in French', { timeout: 90000 }, async () => {
  await id('lang-fr').click();
  await until(async () => /Filtres avancés/.test(await id('orders-advanced').innerText()), { what: 'French' });
  await id('orders-advanced').focus();
  await app.keyboard.press('Enter');
  await dialog().waitFor();
  await app.waitForTimeout(450);
  // Everything typed: the field found by the start of its name, then the value; Escape closes the list, not the dialog.
  await app.keyboard.type('serv');
  assert.equal(await dialog().getByTestId('af-field-find').inputValue(), 'serv');
  await app.keyboard.press('Enter');
  await block('department').waitFor();
  assert.equal(await app.evaluate(() => document.activeElement?.dataset.testid), 'af-field');
  await app.keyboard.press('Tab');
  await app.keyboard.press('Tab');
  await app.keyboard.press('Tab');
  await app.keyboard.press('ArrowDown');
  await app.keyboard.type('hr');
  await app.keyboard.press('Enter');
  await app.keyboard.press('Escape');
  assert.equal(await dialog().isVisible(), true, 'the dialog stays');
  assert.equal(await app.evaluate(() => document.activeElement?.dataset.testid), 'af-values');
  await matching(40);
  await shot('advanced-filters-6-french');
  await id('af-apply').focus();
  await app.keyboard.press('Enter');
  await dialog().waitFor({ state: 'detached' });
  assert.equal(await rowsShown(), 40);
  assert.equal(await id('af-chips').locator('.af-chip').innerText(), 'Service est HR-01');
  assert.equal(await app.evaluate(() => document.activeElement?.dataset.testid), 'orders-advanced');
  await app.keyboard.press('Enter');
  await dialog().waitFor();
  await app.keyboard.press('Escape');
  await dialog().waitFor({ state: 'detached' });
  assert.equal(await rowsShown(), 40);
  assert.deepEqual(scriptErrors, []);
});
