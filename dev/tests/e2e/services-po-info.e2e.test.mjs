// End-to-end test of a service's help on a PO (1.82, docs/companion.md): the mock tracker (dev/mock-tracker/server.mjs,
// tracker 0.36: `poInfo`, `openPo`, `nextClosesOn`, `scopedSnapshot`) and the local Talentia mock. The popup's "by
// tomorrow" chip and a list page's hello on the tracker's home; "From {service}" on PO Boost's PO page (rows over the PO
// said, never offered to receive); "Refresh from Talentia" sending that PO only (export schema 1.4); a person's POs
// offered by the tracker (those outside the scope said, never sent; none said: nothing sent); "Tell {service} about this
// receipt" after a receipt entered by hand; a long export's page told PO Boost still works on it (`progress`, tracker
// 0.39.1) and its late result delivered; and everything gone once the tracker no longer offers it.
// Run: node --test --test-concurrency=1 tests/e2e/services-po-info.e2e.test.mjs   (from po-boost/dev).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { startMockTracker } from '../../mock-tracker/server.mjs';
import { openPoBoost, localDay, localMonth, until } from '../helpers/e2e.mjs';

// The mock's made-up company and suppliers (one in the service's scope, one outside it).
const CO = '999001';
const SUP = 'SUP-TEST-1';
const SUP_OUT = 'SUP-TEST-2';

let mock;
let tracker;
let context;
let app;
let extId;
let closeBrowser;
let page = null;
const scriptErrors = [];

const now = new Date();
const today = localDay(now);
const month = localMonth(now);
const tomorrow = localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
const lastDay = localDay(new Date(now.getFullYear(), now.getMonth() + 1, 0));
const lastMonthDay = localDay(new Date(now.getFullYear(), now.getMonth(), 0));
const approved = (n, fields) => ({ numeroEngagement: n, libelle: `Tracked ${n}`, statusEngagement: '2', fkFournisseur: SUP, raisonSocialeTiers: 'ACME', dateEngagement: lastMonthDay, ...fields });
const ORDERS = [
  approved('97701', { montantEngage: 16000, lines: [{ libelle: 'Engineer - days', quantite: 20, prixUnitaire: 800, fkUniteOeuvre: 'J' }] }),
  approved('97702', { montantEngage: 9000, lines: [{ libelle: 'Analyst - days', quantite: 10, prixUnitaire: 900, fkUniteOeuvre: 'J' }] }),
  approved('97704', { montantEngage: 5000, fkFournisseur: SUP_OUT, raisonSocialeTiers: 'OTHER CO', lines: [{ libelle: 'Other - days', quantite: 5, prixUnitaire: 1000, fkUniteOeuvre: 'J' }] }),
];
const lineOf = (po) => String(mock.state.orders.find((o) => o.raw.numeroEngagement === po).lines[0].id);
const plan = (items) => ({ schema: 'companion.receipt-plan', version: 1, month, generatedAt: `${today}T07:30:00Z`, closesOn: lastDay, items });
const item = (ref, po, quantity, fields = {}) => ({ ref, revision: 1, status: 'approved', company: CO, poNumber: po, lineId: lineOf(po), unit: 'day', quantity, lineReceivedAtPlan: 0, ...fields });
// What the tracker says of PO 97701: its rows as it names them ("Others" its own), one beyond the PO, its figures stale.
const PO_INFO = () => ({
  po: '97701', company: CO, unit: 'day', lang: 'en', ordered: 20, validated: 8, received: 2, toReceive: 3, closesOn: lastDay, stale: true, syncedAt: `${today}T06:00:00Z`,
  syncedBy: 'Jane DOE', syncVia: 'upload', somethingLater: { said: 'ignored' },
  rows: [
    { personName: 'Alex TEST', month, status: 'toReceive', validated: 5, received: 2, toReceive: 3 },
    { personName: 'Others', month, status: 'received', validated: 1, received: 1, toReceive: 0 },
    { personName: 'Sam TEST', month, status: 'overPo', validated: 2, received: 0, toReceive: 2 },
  ],
  notes: [`3 validated days to receive by ${lastDay}`, '2 validated days over the PO: not receivable'],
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
const resultOf = () => page.evaluate(() => document.body.dataset.result || '');
const session = (key) => inApp(async (k) => (await chrome.storage.session.get(k))[k] ?? null, key);
// The offer under way, as if its times were that much earlier (`at`, `alive`, `toldAt`: ms to add).
const shiftBusy = (by) => inApp(async (shift) => {
  const { svcBusy: b } = await chrome.storage.session.get('svcBusy');
  for (const [k, v] of Object.entries(shift)) b[k] = (Number(b[k]) || Number(b.at)) + v;
  await chrome.storage.session.set({ svcBusy: b });
}, by);
async function popup(tabId) {
  const p = await context.newPage();
  p.on('pageerror', (err) => scriptErrors.push(`popup pageerror: ${err.message}`));
  await p.setViewportSize({ width: 340, height: 600 });
  await p.goto(`chrome-extension://${extId}/popup.html?tab=${tabId}`);
  await p.waitForFunction(() => document.querySelector('[data-testid="pp-state"]')?.dataset.state && document.querySelector('[data-testid="pp-state"]').dataset.state !== 'checking', null, { timeout: 15000 });
  return p;
}
// The tracker's options, reviewed and confirmed in PO Boost.
async function confirmOptions() {
  const p = await popup(await trackerTab());
  await p.getByTestId('pp-review-options').click();
  const review = app.getByTestId('svc-manifest-review');
  await review.waitFor({ timeout: 15000 });
  const kinds = await review.locator('[data-testid="svc-m-actions"] li').evaluateAll((els) => els.map((e) => e.dataset.kind));
  await review.getByTestId('svc-m-apply').click();
  await review.waitFor({ state: 'detached' });
  return kinds;
}
// Every window left open in PO Boost (a PO page, a receipt over it): closed, the top one first.
async function closeModals() {
  const tops = app.locator('.modal-backdrop > .modal > .modal-head [data-testid="modal-close"]');
  for (let n = await tops.count(); n > 0; n = await tops.count()) {
    await tops.nth(n - 1).click();
    await until(async () => (await tops.count()) < n, { what: 'a window closed' });
  }
}
const activeRow = (n) => app.getByTestId('talentia-table').locator(`tr[data-po="${n}"]`);
async function openPo(n) {
  await app.bringToFront();
  await closeModals();
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('po-details').waitFor({ state: 'detached', timeout: 20000 });
  await activeRow(n).getByTestId('po-open').click({ timeout: 30000 });
  const pd = app.getByTestId('po-details');
  await pd.getByTestId('po-lines-table').waitFor({ state: 'attached', timeout: 30000 });
  return pd;
}
// The snapshot document a POST carried (its multipart file).
const docOf = (call) => JSON.parse(/\r\n\r\n(\{[\s\S]*\})\s*\r\n--/.exec(call.body)[1]);
const snapshotPosts = () => tracker.callsTo('/api/talentia/snapshots').filter((c) => c.method === 'POST' && c.path === '/api/talentia/snapshots');

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS });
  tracker = await startMockTracker({ port: 0 });
  const SERVICE = {
    id: 'example-tracker', name: 'Example tracker', origin: tracker.origin, manifest: '/api/po-boost/manifest', channel: 'companion/1', auth: 'session',
    features: { receivePlan: 'allow', sendReceipts: 'allow', sendSnapshot: 'allow', settingsRefresh: 'allow', pageHandoff: 'allow' }, scope: { companies: [], suppliers: [SUP] },
  };
  tracker.setScenario({ poInfo: { [`${CO}|97701`]: PO_INFO() }, scopedSnapshot: true, autoReceipt: true, nextClosesOn: tomorrow });
  tracker.setPlan(plan([item('rp_1', '97701', 3)]));
  ({ app, context, extId, close: closeBrowser } = await openPoBoost({
    name: 'services-po-info', build: { base: mock.url, org: mockOrganization(mock.url, { services: [SERVICE], revision: 7 }) }, errors: scriptErrors,
  }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  await openTracker();
  await confirmOptions();
});

after(async () => {
  await closeBrowser?.();
  await tracker?.close();
  await mock?.close();
});

test('the tracker\'s home: a list page (its hello said there too); the popup says the deadline is tomorrow', async () => {
  await openTracker('/');
  const p = await popup(await trackerTab());
  assert.equal(await p.getByTestId('pp-state').getAttribute('data-state'), 'signedIn');
  assert.equal(await p.getByTestId('pp-main').getAttribute('data-kind'), 'list');
  assert.equal(await p.getByTestId('pp-soon').getAttribute('data-when'), 'tomorrow');
  assert.match(await p.getByTestId('pp-soon').innerText(), new RegExp(tomorrow));
  await p.close();
  assert.deepEqual(scriptErrors, []);
});

test('"From Example tracker" on the PO page: its figures and rows as given, a row over the PO never offered to receive; Open in the tracker', async () => {
  await openTracker('/pos');
  const before = tracker.callsTo('/api/po-boost/po-info').length;
  const pd = await openPo('97701');
  const box = pd.getByTestId('svc-po');
  await until(async () => (await box.getAttribute('data-state')) === 'ok', { what: 'the tracker\'s figures read', timeout: 20000 });
  const call = tracker.callsTo('/api/po-boost/po-info').at(-1);
  assert.equal(tracker.callsTo('/api/po-boost/po-info').length, before + 1);
  assert.equal(call.path, `/api/po-boost/po-info?po=97701&company=${CO}`);
  assert.equal(call.headers['x-companion'], 'po-boost/1');
  assert.match(call.headers['x-companion-version'], /^\d+\.\d+\.\d+$/);
  assert.match(await box.getByTestId('svc-po-to-receive').innerText(), /3 days/);
  const rows = await box.getByTestId('svc-po-row').evaluateAll((els) => els.map((e) => [e.dataset.status, e.cells[0].innerText, e.cells[4].innerText]));
  assert.deepEqual(rows, [['toReceive', 'Alex TEST', '3'], ['received', 'Others', '0'], ['overPo', 'Sam TEST', '—']]);
  assert.match(await box.getByTestId('svc-po-over').innerText(), /2 days/);
  assert.match(await box.getByTestId('svc-po-receive').innerText(), /3 days/, 'only the days the PO can take');
  assert.equal(await box.getByTestId('svc-po-stale').count(), 1);
  assert.equal(await box.getByTestId('svc-po-synced').innerText(), `Last updated from Talentia on ${today} at 06:00 (UTC), by Jane DOE.`);
  assert.equal(await box.getByTestId('svc-po-refresh').innerText(), 'Refresh from Talentia');
  assert.equal(await box.getByTestId('svc-po-open').innerText(), 'Open in the tracker');
  assert.equal(await box.getByTestId('svc-po-notes').getAttribute('lang'), 'en');
  assert.match(await box.getByTestId('svc-po-notes').innerText(), /not receivable/);
  assert.deepEqual(scriptErrors, []);
});

test('the PO page\'s Refresh (1.83): what the tracker says of it read again, live (never If-None-Match), its new figures shown', async () => {
  const pd = await openPo('97701');
  const box = pd.getByTestId('svc-po');
  await until(async () => (await box.getAttribute('data-state')) === 'ok', { what: 'the tracker\'s figures read', timeout: 20000 });
  assert.match(await box.getByTestId('svc-po-to-receive').innerText(), /3 days/);
  const before = tracker.callsTo('/api/po-boost/po-info').length;
  tracker.setScenario({ poInfo: { [`${CO}|97701`]: { ...PO_INFO(), toReceive: 1, rows: [{ personName: 'Alex TEST', month, status: 'toReceive', validated: 5, received: 4, toReceive: 1 }] } } });
  try {
    await pd.getByTestId('po-refresh-btn').click();
    await until(() => tracker.callsTo('/api/po-boost/po-info').length > before, { what: 'the tracker asked again', timeout: 20000 });
    await until(async () => /1 day\b/.test(await box.getByTestId('svc-po-to-receive').innerText().catch(() => '')), { what: 'its new figures shown', timeout: 20000 });
    const call = tracker.callsTo('/api/po-boost/po-info').at(-1);
    assert.equal(call.path, `/api/po-boost/po-info?po=97701&company=${CO}`);
    assert.equal(call.headers['if-none-match'], undefined, 'read live');
    await until(async () => (await pd.getByTestId('po-refresh-btn').getAttribute('aria-disabled')) !== 'true', { what: 'the refresh done', timeout: 30000 });
    assert.equal(await pd.getByTestId('po-refresh-failed').isVisible(), false);
  } finally {
    tracker.setScenario({ poInfo: { [`${CO}|97701`]: PO_INFO() } });
  }
  assert.deepEqual(scriptErrors, []);
});

test('"Refresh from Talentia": that PO only, read now and reviewed; export schema 1.4 with what made it, when it was read, and its PO', async () => {
  const pd = await openPo('97701');
  const box = pd.getByTestId('svc-po');
  await until(async () => (await box.getAttribute('data-state')) === 'ok', { timeout: 20000 });
  const sent = snapshotPosts().length;
  await box.getByTestId('svc-po-refresh').click();
  const dialog = app.getByTestId('cx-dialog');
  await dialog.getByTestId('cx-scoped').waitFor({ timeout: 30000 });
  assert.match(await dialog.getByTestId('cx-scoped').innerText(), new RegExp(`97701 \\(${CO}\\)`));
  assert.match(await dialog.getByTestId('cx-count').innerText(), /^1 PO/);
  await dialog.getByTestId('cx-start').click();
  await dialog.getByTestId('svc-snap-what').waitFor({ timeout: 60000 });
  assert.match(await dialog.getByTestId('svc-snap-scope').innerText(), new RegExp(`97701 \\(${CO}\\)`));
  assert.equal(snapshotPosts().length, sent, 'nothing sent before it is reviewed');
  await dialog.getByTestId('svc-snap-send').click();
  await dialog.getByTestId('svc-snap-report').waitFor({ timeout: 20000 });
  const doc = docOf(snapshotPosts().at(-1));
  assert.equal(doc.exportSchema, '1.4');
  assert.equal(Object.keys(doc)[0], 'generator');
  assert.equal(doc.generator.name, 'PO Boost');
  assert.deepEqual(doc.scope.pos, [{ po: '97701', company: CO }]);
  assert.deepEqual(doc.pos.map((x) => x.poNumber), ['97701']);
  assert.match(doc.pos[0].readAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
  assert.equal(/"amount"|montant/.test(JSON.stringify(doc)), false, 'days only');
  await dialog.getByTestId('modal-close').click();
  await until(() => [...tracker.state.snapshots.values()].at(-1).status === 'Discarded');
  assert.deepEqual(scriptErrors, []);
});

test('the tracker asks for a person\'s POs: those of its scope only, the others said and never sent; a person without POs, or a PO line: nothing sent', async () => {
  tracker.setPeople([
    { id: 'p-test-1', name: 'Alex TEST', pos: [{ po: '97701', company: CO }, { po: '97704', company: CO }, { po: '97709', company: CO }, { po: '97702', company: 'CO-OUT' }] },
    { id: 'p-test-2', name: 'Sam TEST' },
  ]);
  await openTracker('/team/p-test-1');
  await page.getByTestId('trk-send-snapshot-here').click();
  const dialog = app.getByTestId('cx-dialog');
  await dialog.getByTestId('cx-scoped').waitFor({ timeout: 30000 });
  assert.match(await dialog.getByTestId('cx-scoped').innerText(), new RegExp(`^Only these POs, read in Talentia now: 97701 \\(${CO}\\)\\.$`));
  assert.deepEqual(await dialog.getByTestId('cx-scoped-out').evaluateAll((els) => els.map((e) => [e.dataset.po, e.dataset.why])),
    [['97704', 'scope'], ['97709', 'notListed'], ['97702', 'company']]);
  assert.match(await dialog.getByTestId('cx-scoped-outside').innerText(), /3 POs asked for are not sent/);
  await dialog.getByTestId('modal-close').click();
  await until(async () => (await resultOf()) === 'cancelled:');
  // No POs said for that person: said, nothing sent, never the whole list instead.
  const sent = snapshotPosts().length;
  await page.evaluate(() => { document.body.dataset.result = ''; window.mockNavigate('/team/p-test-2'); });
  await page.getByTestId('trk-send-snapshot-here').click();
  await until(async () => (await resultOf()) === 'failed:scope');
  await app.getByText(/asked for some POs only, but did not say which ones PO Boost can read: nothing is sent/).waitFor();
  // A PO line: not a scope a snapshot can have.
  await page.evaluate(() => { document.body.dataset.result = ''; window.mockNavigate('/pos?po=97701&line=1'); });
  await page.getByTestId('trk-send-snapshot-here').click();
  await until(async () => (await resultOf()) === 'failed:scope');
  assert.equal(snapshotPosts().length, sent);
  assert.equal(await app.getByTestId('cx-dialog').count(), 0);
  assert.deepEqual(scriptErrors, []);
});

test('a receipt entered by hand on a PO of the kept plan: the plan read again, and "Tell Example tracker about this receipt" sends it', async () => {
  // The plan, read live from the tracker and kept (its review closed).
  await openTracker('/pos');
  await page.getByTestId('trk-send-plan').click();
  const review = app.getByTestId('review-dialog');
  await review.getByTestId('rv-review').waitFor({ timeout: 40000 });
  await review.getByTestId('rv-cancel').click();
  await until(async () => (await resultOf()) === 'cancelled:');
  const plans = tracker.callsTo('/api/po-boost/receipt-plan').length;
  const receipts = tracker.callsTo('/api/po-boost/receipts').length;
  const pd = await openPo('97701');
  await pd.getByTestId('po-receive').click();
  const dialog = app.getByTestId('receipt-dialog');
  await dialog.getByTestId('rd-lines').waitFor({ timeout: 20000 });
  await dialog.getByTestId('rd-qty').fill('3');
  await dialog.getByTestId('rd-line-ok').waitFor();
  await dialog.getByTestId('rd-submit').click();
  await app.getByTestId('confirm-ok').click();
  await dialog.getByTestId('rd-booked').waitFor({ timeout: 20000 });
  await until(() => tracker.callsTo('/api/po-boost/receipt-plan').length > plans, { what: 'the kept plan read again', timeout: 20000 });
  const tell = app.getByTestId('svc-tell');
  await tell.waitFor({ timeout: 20000 });
  assert.equal(tracker.callsTo('/api/po-boost/receipts').length, receipts, 'never sent by itself');
  await tell.click();
  await until(() => tracker.callsTo('/api/po-boost/receipts').length === receipts + 1, { what: 'the receipt told', timeout: 30000 });
  const told = tracker.callsTo('/api/po-boost/receipts').at(-1);
  assert.equal(told.method, 'POST');
  assert.match(told.body, /"rp_1"/);
  assert.equal(/montant|"amount"|prixUnitaire|"personName"/.test(told.body), false, 'days only, no names');
  assert.deepEqual(scriptErrors, []);
});

test('the PO page\'s Refresh (1.83) on a PO of the kept plan: the plan read again live (never If-None-Match); a PO outside it: not', async () => {
  const plans = tracker.callsTo('/api/po-boost/receipt-plan').length;
  const pd = await openPo('97701');
  await pd.getByTestId('po-refresh-btn').click();
  await until(() => tracker.callsTo('/api/po-boost/receipt-plan').length > plans, { what: 'the kept plan read again', timeout: 30000 });
  assert.equal(tracker.callsTo('/api/po-boost/receipt-plan').at(-1).headers['if-none-match'], undefined, 'read live');
  await until(async () => (await pd.getByTestId('po-refresh-btn').getAttribute('aria-disabled')) !== 'true', { what: 'the refresh done', timeout: 30000 });
  assert.equal(await pd.getByTestId('po-refresh-failed').isVisible(), false);
  // 97702: no item of the plan on it.
  const after = tracker.callsTo('/api/po-boost/receipt-plan').length;
  const other = await openPo('97702');
  await other.getByTestId('po-refresh-btn').click();
  await until(async () => (await other.getByTestId('po-refresh-btn').getAttribute('aria-disabled')) !== 'true', { what: 'the refresh done', timeout: 30000 });
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(tracker.callsTo('/api/po-boost/receipt-plan').length, after);
  assert.deepEqual(scriptErrors, []);
});

test('a long export for the tracker: its page told PO Boost still works on it (reading, then the review); its result delivered even after 2 h', async () => {
  await closeModals();
  await openTracker('/pos');
  await page.evaluate(() => { window.progressSeen = []; document.body.dataset.result = ''; });
  await page.getByTestId('trk-send-snapshot').click();
  const dialog = app.getByTestId('cx-dialog');
  await dialog.getByTestId('cx-start').waitFor({ timeout: 30000 });
  const busy = await session('svcBusy');
  assert.equal(busy.action, 'sendSnapshot');
  assert.equal(await page.evaluate(() => window.progressSeen.length), 0, 'not in its first 30 s');
  // 31 s on: the next step said goes to the page (30 s apart at most).
  await shiftBusy({ at: -31e3 });
  await dialog.getByTestId('cx-start').click();
  await until(async () => (await page.evaluate(() => window.progressSeen.length)) > 0, { what: 'the reading said to the page', timeout: 30000 });
  const first = await page.evaluate(() => window.progressSeen[0]);
  assert.equal(first.action, 'sendSnapshot');
  assert.equal(first.step, 'reading');
  assert.equal(first.total, 2);
  assert.ok(first.done >= 0 && first.done <= 2);
  assert.ok(Object.keys(first).every((k) => ['action', 'step', 'done', 'total'].includes(k)), 'a step and counts only');
  await dialog.getByTestId('svc-snap-what').waitFor({ timeout: 60000 });
  // Waiting for the review: said again 30 s after the last (a beat every 10 s).
  await shiftBusy({ toldAt: -31e3 });
  await until(async () => (await page.evaluate(() => document.body.dataset.progress)) === 'sendSnapshot:review', { what: 'the review said to the page', timeout: 20000 });
  assert.ok((await session('svcBusy')).alive > busy.at, 'kept under way while PO Boost works on it');
  // Over 2 h later, no other offer since: its result still goes back to its page.
  await shiftBusy({ at: -2 * 60 * 60e3 - 60e3, alive: -3 * 60e3 });
  assert.ok((await session('svcBusy')).at < Date.now() - 2 * 60 * 60e3, 'no longer under way for PO Boost');
  await dialog.getByTestId('svc-snap-send').click();
  await dialog.getByTestId('svc-snap-apply').click();
  await dialog.getByTestId('svc-snap-applied').waitFor({ timeout: 20000 });
  await until(async () => (await resultOf()).startsWith('done:'), { what: 'the late result delivered' });
  assert.equal(await session('svcBusy'), null);
  assert.match(tracker.state.companionVersion, /^\d+\.\d+\.\d+$/);
  await dialog.getByTestId('svc-snap-close').click();
  // Its PO's figures, synced by that snapshot: no longer stale on the PO page.
  const box = (await openPo('97701')).getByTestId('svc-po');
  await until(async () => (await box.getAttribute('data-state')) === 'ok' && (await box.getAttribute('data-stale')) === 'false', { what: 'the figures read again', timeout: 20000 });
  assert.equal(await box.getByTestId('svc-po-refresh').count(), 0);
  assert.deepEqual(scriptErrors, []);
});

test('the tracker no longer offering them: no "From Example tracker" panel, and its snapshot offers the whole export again', async () => {
  await closeModals();
  tracker.setScenario({ poInfo: null, scopedSnapshot: false, nextClosesOn: null });
  tracker.bump();
  await openTracker('/pos?po=97701');
  await confirmOptions();
  const pd = await openPo('97701');
  await pd.getByTestId('po-lines-table').waitFor({ state: 'attached' });
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(await pd.getByTestId('svc-po').count(), 0);
  await closeModals();
  await page.bringToFront();
  await page.getByTestId('trk-send-snapshot-here').click();
  const dialog = app.getByTestId('cx-dialog');
  await dialog.getByTestId('cx-why').waitFor({ timeout: 30000 });
  assert.equal(await dialog.getByTestId('cx-scoped').count(), 0, 'its scope ignored by a tracker without scopedSnapshot');
  assert.match(await dialog.getByTestId('cx-count').innerText(), /^2 POs/);
  await dialog.getByTestId('modal-close').click();
  await until(async () => (await resultOf()) === 'cancelled:');
  assert.deepEqual(scriptErrors, []);
});
