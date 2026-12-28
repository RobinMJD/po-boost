// End-to-end test of a service's budget lines and projects (1.89, docs/companion.md): the mock tracker
// (dev/mock-tracker/server.mjs, tracker 0.47: `hierarchy`, a PO's figures with its project and lines) and the local
// Talentia mock. The Budgets page's "Budget lines and projects" tab (tabs hidden, never moved): its tree in days, its
// year, search, issues and a PO opened on PO Boost's PO page; no name ever shown; "From {service}" on a PO page with the
// PO's project and its lines' budget lines; and a tracker without them: no tab, no project, no error.
// Run: node --test --test-concurrency=1 tests/e2e/services-hierarchy.e2e.test.mjs   (from po-boost/dev). Screenshots go
// to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { startMockTracker } from '../../mock-tracker/server.mjs';
import { openPoBoost, localDay, until, pickFrom } from '../helpers/e2e.mjs';

// The mock's made-up company, supplier, budget lines and projects.
const CO = '999001';
const SUP = 'SUP-TEST-1';
const YEAR = new Date().getFullYear();

let mock;
let tracker;
let context;
let app;
let extId;
let closeBrowser;
let page = null;
const scriptErrors = [];
const shots = process.env.E2E_SHOTS;
const shot = async (name, locator = null) => {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await app.evaluate(() => document.querySelectorAll('.toasts .toast, [data-testid="tooltip"]').forEach((el) => { el.hidden = true; }));
  await (locator || app).screenshot({ path: path.join(shots, `${name}.png`) });
};

const lastMonthDay = localDay(new Date(new Date().getFullYear(), new Date().getMonth(), 0));
const approved = (n, fields) => ({ numeroEngagement: n, libelle: `Tracked ${n}`, statusEngagement: '2', fkFournisseur: SUP, raisonSocialeTiers: 'ACME', dateEngagement: lastMonthDay, ...fields });
const ORDERS = [
  approved('97701', { montantEngage: 16000, lines: [{ libelle: 'Engineer - days', quantite: 20, prixUnitaire: 800, fkUniteOeuvre: 'J' }, { libelle: 'Engineer - more days', quantite: 5, prixUnitaire: 800, fkUniteOeuvre: 'J' }] }),
  approved('97702', { montantEngage: 9000, lines: [{ libelle: 'Analyst - days', quantite: 10, prixUnitaire: 900, fkUniteOeuvre: 'J' }] }),
];
const days = (ordered, consumed, validated, received) => ({ ordered, consumed, validated, received });
const node = (extra) => ({ resourceCount: 1, issues: [], ...extra });
// The tracker's tree for this year: a budget line with a project and an initiative, and the lines it has none for yet.
// Names it should never send (`people`, `personName`) are there too: PO Boost leaves them out.
const TREE = () => ({
  fiscalYear: YEAR,
  budgetLines: [
    node({
      code: 'BUD-TEST-1', fiscalYear: YEAR, label: 'Test budget line', days: days(35, 27.5, 24, 20), resourceCount: 3, people: [{ name: 'Alex TEST' }],
      projects: [
        node({
          code: 'PRJ-TEST', label: 'Test project', kind: 'project', status: 'running', days: days(25, 23, 20, 18), resourceCount: 2, issues: ['nearOrdered'],
          orders: [node({
            number: '97701', company: CO, kind: 'timeAndMaterials', from: `${YEAR}-01`, to: `${YEAR}-12`, days: days(25, 23, 20, 18), resourceCount: 2, issues: ['nearOrdered'], personName: 'Alex TEST',
            orderLines: [
              node({ number: 1, from: `${YEAR}-01`, to: `${YEAR}-06`, unit: 'day', days: days(20, 19, 17, 15), issues: ['nearOrdered'] }),
              node({ number: 2, from: `${YEAR}-07`, to: `${YEAR}-12`, unit: 'day', days: days(5, 4, 3, 3) }),
            ],
          })],
        }),
        node({
          code: 'PRJ-TEST-2', label: 'Test initiative', kind: 'initiative', status: 'planned', days: days(10, 4.5, 4, 2),
          orders: [node({ number: '97702', company: CO, from: `${YEAR}-03`, to: `${YEAR}-09`, days: days(10, 4.5, 4, null), issues: ['noLine', 'somethingLater'], orderLines: [] })],
        }),
      ],
    }),
    node({
      code: null, label: 'To confirm', days: days(4, 1, 1, 0), issues: ['budgetToConfirm'],
      projects: [node({ code: null, label: 'No project', days: days(4, 1, 1, 0), orders: [node({ number: '97799', company: CO, days: days(4, 1, 1, 0), orderLines: [node({ number: 1, unit: 'day', days: days(4, 1, 1, 0) })] })] })],
    }),
  ],
});
const PO_INFO = (extra = {}) => ({
  po: '97701', company: CO, unit: 'day', lang: 'en', ordered: 25, validated: 20, received: 18, toReceive: 2, rows: [], notes: [],
  project: { code: 'PRJ-TEST', name: 'Test project', kind: 'project' },
  lines: [
    { number: 1, from: `${YEAR}-01`, to: `${YEAR}-06`, budgetLine: { code: 'BUD-TEST-1', fiscalYear: YEAR }, project: { code: 'PRJ-TEST', name: 'Test project', kind: 'project' } },
    { number: 2, from: `${YEAR}-07`, to: `${YEAR}-12`, project: { code: 'PRJ-TEST-2', name: 'Test initiative', kind: 'initiative' } },
  ],
  ...extra,
});

const inApp = (fn, arg) => app.evaluate(fn, arg);
const trackerTab = async () => (await inApp((origin) => chrome.tabs.query({ url: `${origin}/*` }), tracker.origin))[0]?.id ?? null;
async function openTracker(to = '/po-boost') {
  if (page && !page.isClosed()) await page.close();
  page = await context.newPage();
  page.on('pageerror', (err) => scriptErrors.push(`tracker pageerror: ${err.message}`));
  await page.goto(`${tracker.origin}/sign-in?to=${encodeURIComponent(to)}`);
  await page.waitForFunction(() => !!document.body.dataset.poBoost, null, { timeout: 15000 });
  return page;
}
async function confirmOptions() {
  const p = await context.newPage();
  p.on('pageerror', (err) => scriptErrors.push(`popup pageerror: ${err.message}`));
  await p.setViewportSize({ width: 340, height: 600 });
  await p.goto(`chrome-extension://${extId}/popup.html?tab=${await trackerTab()}`);
  await p.waitForFunction(() => document.querySelector('[data-testid="pp-state"]')?.dataset.state && document.querySelector('[data-testid="pp-state"]').dataset.state !== 'checking', null, { timeout: 15000 });
  await p.getByTestId('pp-review-options').click();
  const review = app.getByTestId('svc-manifest-review');
  await review.waitFor({ timeout: 15000 });
  const kinds = await review.locator('[data-testid="svc-m-actions"] li').evaluateAll((els) => els.map((e) => e.dataset.kind));
  await review.getByTestId('svc-m-apply').click();
  await review.waitFor({ state: 'detached' });
  return kinds;
}
async function closeModals() {
  const tops = app.locator('.modal-backdrop > .modal > .modal-head [data-testid="modal-close"]');
  for (let n = await tops.count(); n > 0; n = await tops.count()) {
    await tops.nth(n - 1).click();
    await until(async () => (await tops.count()) < n, { what: 'a window closed' });
  }
}
async function openPo(n) {
  await app.bringToFront();
  await closeModals();
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('talentia-table').locator(`tr[data-po="${n}"]`).getByTestId('po-open').click({ timeout: 30000 });
  const pd = app.getByTestId('po-details');
  await pd.getByTestId('po-lines-table').waitFor({ state: 'attached', timeout: 30000 });
  return pd;
}
async function openBudgets() {
  await app.bringToFront();
  await closeModals();
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('nav-budgets').click();
  const budgets = app.getByTestId('budgets');
  await budgets.getByTestId('bb-start').waitFor({ timeout: 20000 });
  return budgets;
}
const tabs = (budgets) => budgets.locator('[role="tablist"] [role="tab"]').evaluateAll((els) => els.map((e) => [e.dataset.testid, e.getAttribute('aria-selected')]));
const rows = (box) => box.getByTestId('hy-row').evaluateAll((els) => els.map((e) => [e.dataset.level, e.dataset.code ?? e.dataset.po ?? e.dataset.line]));
const hierarchyCalls = () => tracker.callsTo('/api/po-boost/hierarchy');

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS });
  tracker = await startMockTracker({ port: 0 });
  const SERVICE = {
    id: 'example-tracker', name: 'Example tracker', origin: tracker.origin, manifest: '/api/po-boost/manifest', channel: 'companion/1', auth: 'session',
    features: { receivePlan: 'allow', sendReceipts: 'allow', pageHandoff: 'allow', hierarchy: 'allow' }, scope: { companies: [], suppliers: [SUP] },
  };
  tracker.setScenario({ poInfo: { [`${CO}|97701`]: PO_INFO() }, hierarchy: (fy) => (fy === YEAR ? TREE() : fy === YEAR - 1 ? { fiscalYear: fy, budgetLines: [] } : null) });
  ({ app, context, extId, close: closeBrowser } = await openPoBoost({
    name: 'services-hierarchy', build: { base: mock.url, org: mockOrganization(mock.url, { services: [SERVICE], revision: 7 }) }, errors: scriptErrors,
  }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  await openTracker();
  assert.ok((await confirmOptions()).includes('hierarchy'), 'the new action reviewed like any other');
});

after(async () => {
  await closeBrowser?.();
  await tracker?.close();
  await mock?.close();
});

const LINE = { id: 'BL-00006', name: 'Data platform', costCenter: '', years: {}, rule: null, pending: true, at: 1 };

test('Budgets with no line yet: the service\'s "Budget lines and projects" alone; with lines, its tab after theirs; its tree read for this year, in days, never a name', async () => {
  const before = hierarchyCalls().length;
  const budgets = await openBudgets();
  const box = budgets.getByTestId('hy');
  await until(async () => (await box.getAttribute('data-state')) === 'ok', { what: 'the tree read', timeout: 20000 });
  assert.deepEqual(await tabs(budgets), [], 'nothing to switch to');
  await app.evaluate((line) => chrome.storage.local.set({ budgetBook: { v: 1, lines: [line] } }), LINE);
  await until(async () => (await tabs(budgets)).length === 3, { what: 'the tabs shown', timeout: 20000 });
  assert.deepEqual(await tabs(budgets), [['bl-tab-lines', 'true'], ['bl-tab-toLink', 'false'], ['bl-tab-hierarchy', 'false']], 'the user\'s own lines first');
  assert.equal(await budgets.getByTestId('bb-lines').count(), 1);
  await budgets.getByTestId('bl-tab-hierarchy').click();
  await until(async () => (await box.getAttribute('data-state')) === 'ok', { what: 'the tree shown', timeout: 20000 });
  assert.deepEqual(await tabs(budgets), [['bl-tab-lines', 'false'], ['bl-tab-toLink', 'false'], ['bl-tab-hierarchy', 'true']], 'tabs never moved');
  assert.equal(hierarchyCalls().length, before + 1);
  const call = hierarchyCalls().at(-1);
  assert.equal(call.path, `/api/po-boost/hierarchy?fy=${YEAR}`, 'the year only: no other filter sent');
  assert.equal(call.headers['x-companion'], 'po-boost/1');
  assert.match(await box.innerText(), /From Example tracker/);
  assert.equal(await box.getByTestId('hy-year').getAttribute('data-value'), String(YEAR));
  assert.equal(await box.getByTestId('hy-kpi-ordered').getAttribute('data-value'), '39');
  assert.match(await box.getByTestId('hy-kpi-ordered').innerText(), /1 budget line · 3 projects · 3 POs/);
  assert.match(await box.getByTestId('hy-kpi-consumed').innerText(), /73% of ordered/);
  // Budget lines open: their projects shown, POs and lines not yet.
  assert.deepEqual(await rows(box), [['budget', 'BUD-TEST-1'], ['project', 'PRJ-TEST'], ['project', 'PRJ-TEST-2'], ['budget', ''], ['project', '']]);
  assert.match(await box.locator('[data-testid="hy-row"][data-level="budget"][data-code=""]').innerText(), /Budget line to confirm/);
  assert.match(await box.locator('[data-testid="hy-row"][data-level="project"][data-code=""]').innerText(), /No project yet/);
  assert.deepEqual(await box.locator('[data-testid="hy-row"][data-code="PRJ-TEST-2"]').evaluate((r) => [r.querySelector('[data-testid="hy-kind"]').innerText, r.querySelector('[data-testid="hy-status"]').innerText]), ['Initiative', 'Planned']);
  await box.getByTestId('hy-expand-all').click();
  assert.deepEqual((await rows(box)).map(([l, k]) => `${l}:${k}`), [
    'budget:BUD-TEST-1', 'project:PRJ-TEST', 'po:97701', 'line:1', 'line:2', 'project:PRJ-TEST-2', 'po:97702', 'budget:', 'project:', 'po:97799', 'line:1',
  ]);
  assert.match(await box.locator('[data-testid="hy-row"][data-line="2"]').innerText(), new RegExp(`Line 2\\s*${YEAR}-07 – ${YEAR}-12`));
  const issues = await box.getByTestId('hy-issue').evaluateAll((els) => els.map((e) => [e.dataset.issue, e.innerText]));
  assert.deepEqual(issues.filter(([i]) => i !== 'nearOrdered'), [['noLine', 'No PO line yet'], ['somethingLater', 'somethingLater'], ['budgetToConfirm', 'Budget line to confirm']]);
  // Received unknown for a PO: a dash, never 0.
  assert.equal((await box.locator('[data-testid="hy-row"][data-po="97702"] td').nth(4).innerText()).trim(), '—');
  assert.equal(/Alex TEST/.test(await box.innerText()), false, 'never a name');
  await shot('v189-budgets-hierarchy', budgets);
  await app.evaluate(() => chrome.storage.local.remove('budgetBook'));
  assert.deepEqual(scriptErrors, []);
});

test('its search shows what matches with where it sits; another year is read anew; a PO Talentia lists opens on its page', async () => {
  const budgets = await openBudgets();
  const box = budgets.getByTestId('hy');
  await until(async () => (await box.getAttribute('data-state')) === 'ok', { what: 'the tree read', timeout: 20000 });
  await box.getByTestId('hy-search').fill('97702');
  assert.deepEqual(await rows(box), [['budget', 'BUD-TEST-1'], ['project', 'PRJ-TEST-2'], ['po', '97702']]);
  await box.getByTestId('hy-search').fill('nothing-like-this');
  assert.match(await box.getByTestId('hy-no-match').innerText(), /nothing-like-this/);
  await box.getByTestId('hy-search').fill('');
  // Last year: none; the year before: not found for this user (404).
  await pickFrom(box.getByTestId('hy-year'), String(YEAR - 1));
  await box.getByTestId('hy-empty').waitFor({ timeout: 20000 });
  assert.equal(hierarchyCalls().at(-1).path, `/api/po-boost/hierarchy?fy=${YEAR - 1}`);
  await pickFrom(box.getByTestId('hy-year'), String(YEAR - 2));
  await box.getByTestId('hy-not-found').waitFor({ timeout: 20000 });
  await pickFrom(box.getByTestId('hy-year'), String(YEAR));
  await until(async () => (await box.getAttribute('data-state')) === 'ok', { what: 'this year again', timeout: 20000 });
  await box.getByTestId('hy-expand-all').click();
  // 97701 and 97702 are in Talentia's lists; 97799 is not: no button.
  assert.deepEqual(await box.getByTestId('hy-po-open').evaluateAll((els) => els.map((e) => e.closest('tr').dataset.po)), ['97701', '97702']);
  await box.locator('[data-testid="hy-row"][data-po="97701"]').getByTestId('hy-po-open').click();
  const pd = app.getByTestId('po-details');
  await pd.getByTestId('po-lines-table').waitFor({ state: 'attached', timeout: 30000 });
  assert.match(await pd.innerText(), /97701/);
  assert.deepEqual(scriptErrors, []);
});

test('"From Example tracker" on a PO page: the project it pays for and each line\'s budget line, one to confirm said', async () => {
  const pd = await openPo('97701');
  const box = pd.getByTestId('svc-po');
  await until(async () => (await box.getAttribute('data-state')) === 'ok', { what: 'the tracker\'s figures read', timeout: 20000 });
  assert.match(await box.getByTestId('svc-po-project').innerText(), /This PO pays for\s*Project\s*PRJ-TEST · Test project/);
  const lines = await box.getByTestId('svc-po-line-row').evaluateAll((els) => els.map((e) => [...e.cells].map((c) => c.innerText.replace(/\s+/g, ' ').trim())));
  assert.deepEqual(lines, [
    ['Line 1', `${YEAR}-01 – ${YEAR}-06`, `BUD-TEST-1 · ${YEAR}`, 'PRJ-TEST · Test project'],
    ['Line 2', `${YEAR}-07 – ${YEAR}-12`, 'To confirm', 'Initiative PRJ-TEST-2 · Test initiative'],
  ]);
  assert.equal(await box.getByTestId('svc-po-line-to-confirm').count(), 1);
  await box.scrollIntoViewIfNeeded();
  await shot('v189-po-project-lines', box);
  assert.deepEqual(scriptErrors, []);
});

test('a tracker without them (older): nothing of it in Budgets; a PO\'s figures without project or lines; no error', async () => {
  await closeModals();
  const { project, lines, ...older } = PO_INFO();
  tracker.setScenario({ hierarchy: null, poInfo: { [`${CO}|97701`]: older } });
  tracker.bump();
  await openTracker('/pos?po=97701');
  await confirmOptions();
  const pd = await openPo('97701');
  const box = pd.getByTestId('svc-po');
  await until(async () => (await box.getAttribute('data-state')) === 'ok', { what: 'the tracker\'s figures read', timeout: 20000 });
  assert.equal(await box.getByTestId('svc-po-project').count(), 0);
  assert.equal(await box.getByTestId('svc-po-lines').count(), 0);
  const calls = hierarchyCalls().length;
  const budgets = await openBudgets();
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(await budgets.locator('[role="tablist"]').count(), 0, 'no tabs');
  assert.equal(await budgets.getByTestId('hy').count(), 0);
  assert.equal(hierarchyCalls().length, calls, 'never asked');
  assert.deepEqual(scriptErrors, []);
});
