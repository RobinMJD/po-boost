// End-to-end test of one person's, one PO's receipts from a service's page (1.76, docs/companion.md): the mock tracker
// 0.30.0 (its pages say what they show: a person, a PO, a list, or none, on load and on each in-app navigation), PO Boost's
// popup with one main button from that context, its review scoped to that person, a quantity lowered without a warning or
// a reason, the receipt confirmed in the tracker; a PO, a list, none, nothing to receive, out of scope; the tracker's
// options and the organization's settings checked silently (a prompt only when changed); the "whose plan" choice never
// overwriting a newer plan. Against the local Talentia mock (signed in), in Chrome for Testing; made-up POs and people.
// Run: node --test --test-concurrency=1 tests/e2e/services-person.e2e.test.mjs   (from po-boost/dev). Screenshots: $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { startMockTracker } from '../../mock-tracker/server.mjs';
import { openPoBoost, localDay, localMonth, until, planGeneratedAt } from '../helpers/e2e.mjs';

let mock;
let tracker;
let context;
let app;
let extId;
let closeBrowser;
let page = null;
const scriptErrors = [];
const shots = process.env.E2E_SHOTS;
const shot = async (name, p = app) => {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await p.screenshot({ path: path.join(shots, `${name}.png`) });
};
// The popup and the tracker's page behind it, apart (put together afterward, as the browser shows them).
const shotPopup = async (name, p) => {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await p.locator('#popup').screenshot({ path: path.join(shots, `${name}.popup.png`) });
  await page.screenshot({ path: path.join(shots, `${name}.page.png`) });
  await writeFile(path.join(shots, `${name}.url.txt`), page.url().replace(/^https?:\/\//, ''));
};

const now = new Date();
const today = localDay(now);
const month = localMonth(now);
const monthText = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(now);
const monthOnly = new Intl.DateTimeFormat('en-GB', { month: 'long' }).format(now);
const lastDay = localDay(new Date(now.getFullYear(), now.getMonth() + 1, 0));
const lastMonthDay = localDay(new Date(now.getFullYear(), now.getMonth(), 0));
const ALEX = '3f2a1b4c-0d9e-4f6a-8b7c-1d2e3f4a5b6c';
const SAM = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const approved = (n, fields) => ({ numeroEngagement: n, libelle: `Person ${n}`, statusEngagement: '2', fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'NORTHWIND IT', dateEngagement: lastMonthDay, ...fields });
const ORDERS = [
  approved('97801', { montantEngage: 16000, lines: [{ libelle: 'Engineers - days', quantite: 20, prixUnitaire: 800, fkUniteOeuvre: 'J' }] }),
  approved('97802', { montantEngage: 16000, montantReception: 8000, dateReception: lastMonthDay, receptionBy: 'jdoe',
    lines: [{ libelle: 'Architect - days', quantite: 16, prixUnitaire: 1000, fkUniteOeuvre: 'J', montantReceptionne: 8000, quantiteReceptionne: 8 }] }),
  // 1.77: work ended early, received with a final receipt (two of them, the tracker with and without "finalReceipt").
  ...['97803', '97804'].map((n) => approved(n, { ...(n === '97804' ? { libelle: 'Consultant - Alex DURAND' } : {}), montantEngage: 80750, montantReception: 48025, dateReception: lastMonthDay, receptionBy: 'jdoe',
    lines: [{ libelle: 'Consultant - days', quantite: 95, prixUnitaire: 850, fkUniteOeuvre: 'J', montantReceptionne: 48025, quantiteReceptionne: 56.5 }] })),
];
const lineOf = (po) => String(mock.state.orders.find((o) => o.raw.numeroEngagement === po).lines[0].id);
const planOf = (items) => ({ schema: 'companion.receipt-plan', version: 1, month, generatedAt: planGeneratedAt(), closesOn: lastDay, items });
const fullPlan = () => planOf([
  { ref: 'rp_1', revision: 1, status: 'approved', company: '999001', poNumber: '97801', lineId: lineOf('97801'), lineNo: 1, unit: 'day', quantity: 16, validated: 16, received: 0, lineReceivedAtPlan: 0,
    shares: [{ personId: ALEX, quantity: 10, validated: 10, received: 0 }, { personId: SAM, quantity: 6, validated: 6, received: 0 }] },
  { ref: 'rp_2', revision: 1, status: 'approved', company: '999001', poNumber: '97802', lineId: lineOf('97802'), lineNo: 1, unit: 'day', quantity: 5, validated: 16, received: 8, lineReceivedAtPlan: 8,
    shares: [{ personId: SAM, quantity: 5, validated: 16, received: 8 }] },
  { ref: 'rp_3', revision: 1, status: 'confirmed', company: '999001', poNumber: '97801', lineId: lineOf('97801'), unit: 'day', quantity: 2, lineReceivedAtPlan: 0 },
]);

const inApp = (fn, arg) => app.evaluate(fn, arg);
const trackerTab = async () => (await inApp((origin) => chrome.tabs.query({ url: `${origin}/*` }), tracker.origin))[0]?.id ?? null;
const stored = () => inApp(async () => (await chrome.storage.local.get('companionPlan')).companionPlan ?? null);

async function openTracker(to) {
  if (page && !page.isClosed()) await page.close();
  page = await context.newPage();
  page.on('pageerror', (err) => scriptErrors.push(`tracker pageerror: ${err.message}`));
  await page.goto(`${tracker.origin}/sign-in?to=${encodeURIComponent(to)}`);
  await page.waitForFunction(() => !!document.body.dataset.poBoost, null, { timeout: 15000 });
  return page;
}
// The tracker's page moved to `to` within the page (its app's navigation): a hello on arrival.
async function navigate(to) {
  const tabId = await trackerTab();
  const before = await inApp(async (id) => (await chrome.storage.session.get('svcTabs')).svcTabs?.[id]?.at ?? 0, tabId);
  await page.evaluate((p) => window.mockNavigate(p), to);
  await until(async () => (await inApp(async (id) => (await chrome.storage.session.get('svcTabs')).svcTabs?.[id]?.at ?? 0, tabId)) > before, { what: `context of ${to}` });
}
async function popup() {
  const tabId = await trackerTab();
  const p = await context.newPage();
  p.on('pageerror', (err) => scriptErrors.push(`popup pageerror: ${err.message}`));
  await p.setViewportSize({ width: 320, height: 520 });
  await p.goto(`chrome-extension://${extId}/popup.html?tab=${tabId}`);
  await p.getByTestId('pp-state').waitFor();
  await p.waitForFunction(() => document.querySelector('[data-testid="pp-state"]')?.dataset.state !== 'checking', null, { timeout: 15000 });
  await p.waitForFunction(() => !!document.querySelector('[data-testid="pp-main"], [data-testid="pp-calm"], [data-testid="pp-review-options"], footer'), null, { timeout: 15000 });
  return p;
}

// The popup opened after `act` (the tracker's page moved meanwhile).
async function popup2(act) {
  await act();
  return popup();
}

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS });
  tracker = await startMockTracker({ port: 0 });
  tracker.setPeople([{ id: ALEX, name: 'Alex DURAND' }, { id: SAM, name: 'Sam LEE' }]);
  tracker.setPlan(fullPlan());
  const SERVICE = {
    id: 'example-tracker', name: 'Example tracker', origin: tracker.origin, manifest: '/api/po-boost/manifest', channel: 'companion/1', auth: 'session',
    features: { receivePlan: 'allow', sendReceipts: 'allow', sendSnapshot: 'allow', settingsRefresh: 'allow', pageHandoff: 'allow' }, scope: { companies: [], suppliers: ['SUP-TEST-1'] },
  };
  ({ app, context, extId, close: closeBrowser } = await openPoBoost({
    name: 'services-person', build: { base: mock.url, org: mockOrganization(mock.url, { services: [SERVICE], revision: 7 }) }, errors: scriptErrors,
  }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  // The tracker's options, applied once.
  await openTracker('/to-receive');
  const p = await popup();
  await p.getByTestId('pp-review-options').click();
  await app.getByTestId('svc-manifest-review').getByTestId('svc-m-apply').click();
  await app.getByTestId('svc-manifest-review').waitFor({ state: 'detached' });
});

after(async () => {
  await closeBrowser?.();
  await tracker?.close();
  await mock?.close();
});

test('a person\'s page: one button with their name and days; the review for them alone; lowered without a warning or a reason; confirmed in the tracker', async () => {
  await navigate(`/team/${ALEX}`);
  const p = await popup();
  assert.match(await p.getByTestId('pp-state').innerText(), /^Connected as Jane · receive by \d{4}-\d{2}-28$/);
  assert.equal(await p.getByTestId('pp-main').getAttribute('data-kind'), 'person');
  assert.equal(await p.getByTestId('pp-main-title').innerText(), 'Receive 10 validated days for Alex DURAND');
  assert.equal(await p.getByTestId('pp-main-sub').innerText(), `PO 97801 · ${monthOnly} · you check before anything is entered`);
  assert.equal(await p.getByTestId('pp-outbox').count(), 0, 'nothing waiting: no note');
  assert.equal(await p.getByText(/plan|snapshot|manifest|settings/i).count(), 0, 'plain words');
  const call = tracker.callsTo('/api/po-boost/receipt-plan').at(-1);
  assert.equal(call.path, `/api/po-boost/receipt-plan?month=${month}&personId=${ALEX}`);
  await shotPopup('v176-popup-person', p);
  // Another page of the tracker's app, which says no hello (1.76.1): never the person's button there; then back.
  const other = await popup2(async () => { await page.evaluate(() => history.pushState({}, '', '/dashboard')); });
  assert.equal(await other.getByTestId('pp-main').getAttribute('data-kind'), 'list');
  await other.close();
  await page.evaluate((id) => history.pushState({}, '', `/team/${id}`), ALEX);
  await p.getByTestId('pp-main').click();
  const review = app.getByTestId('review-dialog');
  await review.getByTestId('rv-review').waitFor({ timeout: 40000 });
  assert.equal(await review.locator('h2').first().innerText(), `Receive for Alex DURAND · ${monthText}`);
  const lines = await review.getByTestId('rv-line').evaluateAll((els) => els.map((e) => e.dataset.ref));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^rp_1\/p\/[a-f0-9]{12}$/);
  assert.equal(await review.getByTestId('rv-of').innerText(), 'Received 0 of 10');
  // Lowered: routine, no warning, no reason asked.
  await review.getByTestId('rv-qty').fill('7.5');
  assert.equal(await review.getByTestId('rv-qty-note').innerText(), '');
  assert.equal(await review.getByTestId('rv-reason').count(), 0);
  await shot('v176-review-person');
  await review.getByTestId('rv-receive').click();
  await app.getByTestId('confirm-ok').click();
  await review.getByTestId('rv-sent').waitFor({ timeout: 60000 });
  assert.equal(await review.getByTestId('rv-sent').getAttribute('data-state'), 'sent');
  assert.match(await review.getByTestId('rv-sent').innerText(), /^Confirmed in Example tracker: 1 receipt · 7\.5 days\.$/);
  const posted = tracker.callsTo('/api/po-boost/receipts').filter((c) => c.method === 'POST').at(-1);
  const body = JSON.parse(posted.body);
  assert.deepEqual([body.reason, body.verified, body.lines.length, body.lines[0].quantity], ['partial', true, 1, 7.5]);
  assert.equal(body.lines[0].planRef, lines[0], 'acknowledged against the person\'s share');
  await shot('v176-results');
  await review.getByTestId('rv-done-close').click();
  assert.deepEqual(scriptErrors, []);
});

test('a PO\'s page, a list, a page of none, nothing to receive, out of scope', async () => {
  await navigate('/pos?po=97802');
  let p = await popup();
  assert.equal(await p.getByTestId('pp-main').getAttribute('data-kind'), 'po');
  assert.equal(await p.getByTestId('pp-main-title').innerText(), 'Receive 5 days on PO 97802');
  assert.equal(await p.getByTestId('pp-main-sub').innerText(), 'Received 8 of 16 so far · you check first');
  assert.equal(tracker.callsTo('/api/po-boost/receipt-plan').at(-1).path, `/api/po-boost/receipt-plan?month=${month}&po=97802&company=999001`, 'the PO with its company');
  await shotPopup('v176-popup-po', p);
  await p.close();
  await navigate('/to-receive');
  p = await popup();
  assert.equal(await p.getByTestId('pp-main').getAttribute('data-kind'), 'list');
  assert.equal(await p.getByTestId('pp-main-title').innerText(), 'Receive 21 validated days (2 POs)');
  await shotPopup('v176-popup-list', p);
  await p.close();
  // The user's own work: no button at all.
  await navigate('/own');
  p = await popup();
  assert.deepEqual([await p.getByTestId('pp-main').count(), await p.getByTestId('pp-calm').count()], [0, 0]);
  assert.equal(await p.getByTestId('pp-state').getAttribute('data-state'), 'signedIn');
  await shotPopup('v176-popup-none', p);
  await p.close();
  // Out of the user's scope (404 not-found).
  await navigate('/team/0000-unknown');
  p = await popup();
  assert.equal(await p.getByTestId('pp-calm').innerText(), 'Nothing you can receive here');
  await p.close();
  // Nothing approved: a calm note.
  const saved = tracker.state.plan;
  tracker.setPlan(planOf([saved.items[2], { ...saved.items[2], ref: 'rp_4', poNumber: '97802', lineId: lineOf('97802') }]));
  await navigate('/to-receive');
  p = await popup();
  assert.equal(await p.getByTestId('pp-main').count(), 0);
  assert.equal(await p.getByTestId('pp-calm').innerText(), 'Nothing to receive yet\n2 lines waiting for validation');
  await shotPopup('v176-popup-nothing', p);
  await p.close();
  tracker.setPlan(fullPlan());
  // An offer from the page for someone out of scope: said plainly.
  await navigate('/team/0000-unknown');
  await page.getByTestId('trk-send-plan').click();
  const fail = app.getByTestId('svc-fail');
  await fail.waitFor({ timeout: 20000 });
  assert.match(await fail.getByTestId('svc-problem').innerText(), /^Nothing you can receive here\./);
  await fail.getByTestId('svc-fail-close').click();
  assert.deepEqual(scriptErrors, []);
});

test('the tracker\'s pages (0.30.0): a PO line, the PO in another query without a hello, a context learned late, a link not valid, people\'s shares of one line', async () => {
  const line = lineOf('97802');
  await navigate(`/pos?po=97802&line=${line}`);
  let p = await popup();
  assert.equal(await p.getByTestId('pp-main').getAttribute('data-kind'), 'po');
  assert.equal(await p.getByTestId('pp-main-title').innerText(), 'Receive 5 days on one line of PO 97802');
  assert.equal(tracker.callsTo('/api/po-boost/receipt-plan').at(-1).path, `/api/po-boost/receipt-plan?month=${month}&po=97802&line=${line}`, 'a line: no company with it');
  await p.close();
  // The page moved to another PO without a hello: never the previous PO's button.
  p = await popup2(async () => { await page.evaluate(() => history.pushState({}, '', '/pos?po=97801')); });
  assert.equal(await p.getByTestId('pp-main').getAttribute('data-kind'), 'list');
  await p.close();
  // A context learned late: none after 3 s, then the person's.
  tracker.setScenario({ contextDelay: 7000 });
  await openTracker(`/team/${ALEX}`);
  p = await popup();
  assert.deepEqual([await p.getByTestId('pp-main').count(), await p.getByTestId('pp-calm').count()], [0, 0], 'none meanwhile: no button');
  await p.close();
  const tabId = await trackerTab();
  await until(async () => (await inApp(async (id) => (await chrome.storage.session.get('svcTabs')).svcTabs?.[id]?.context?.kind, tabId)) === 'person', { what: 'the person learned', timeout: 15000 });
  p = await popup();
  assert.equal(await p.getByTestId('pp-main').getAttribute('data-kind'), 'person');
  await p.close();
  tracker.setScenario({ contextDelay: 0 });
  await openTracker('/to-receive');
  // A filter the tracker refuses (400 plan.filter-invalid): said plainly.
  tracker.setScenario({ filterInvalid: true });
  p = await popup();
  assert.equal(await p.getByTestId('pp-calm').innerText(), 'This page\'s link isn\'t valid for receiving: reload the page.');
  await p.close();
  await page.getByTestId('trk-send-plan').click();
  const fail = app.getByTestId('svc-fail');
  await fail.waitFor({ timeout: 20000 });
  assert.match(await fail.getByTestId('svc-problem').innerText(), /^This page's link isn't valid for receiving: reload the page\./);
  await fail.getByTestId('svc-fail-close').click();
  tracker.setScenario({ filterInvalid: false });
  // People's shares of one line and its carry-over: one quantity for the Talentia line, never more than it has left
  // (12.5 days: 7.5 received in the first test).
  const share = (ref, quantity) => ({ ref, revision: 1, status: 'approved', company: '999001', poNumber: '97801', lineId: lineOf('97801'), unit: 'day', quantity, lineReceivedAtPlan: 7.5 });
  tracker.setPlan(planOf([share('rp_5/p/0123abcd4567', 6), share('rp_5/p/89abcdef0123', 4), share('rp_6-overrun', 4)]));
  await navigate('/pos?po=97801');
  await page.getByTestId('trk-send-plan').click();
  const review = app.getByTestId('review-dialog');
  await review.getByTestId('rv-review').waitFor({ timeout: 40000 });
  assert.equal(await review.getByTestId('rv-line').count(), 3);
  // A receipt this month already (the first test's): each to tick.
  for (const box of await review.getByTestId('rv-line-check').all()) await box.check();
  await until(async () => (await review.getByTestId('rv-line-sum').allInnerTexts()).filter(Boolean).length === 3, { what: 'the line\'s sum said on its rows' });
  assert.equal((await review.getByTestId('rv-line-sum').allInnerTexts())[0], 'With the other shares of this line ticked, more than it has left (12.5)');
  assert.equal(await review.getByTestId('rv-receive').isDisabled(), true);
  await review.getByTestId('rv-qty').nth(2).fill('2');
  await until(async () => (await review.getByTestId('rv-line-sum').allInnerTexts()).every((x) => !x), { what: 'within what the line has left' });
  assert.equal(await review.getByTestId('rv-receive').isDisabled(), false);
  await review.getByTestId('rv-cancel').click();
  tracker.setPlan(fullPlan());
  assert.deepEqual(scriptErrors, []);
});

test('silent checks: the same options and plan, no prompt; new options, the review; new settings, a prompt', async () => {
  await navigate('/to-receive');
  let p = await popup();
  await p.close();
  const manifests = tracker.callsTo('/api/po-boost/manifest').length;
  p = await popup();
  const read = tracker.callsTo('/api/po-boost/manifest').slice(manifests);
  assert.ok(read.length >= 1 && read.every((c) => !!c.headers['if-none-match']), 'its options read with their ETag');
  assert.ok(tracker.callsTo('/api/po-boost/receipt-plan').at(-1).headers['if-none-match'], 'its validated days too');
  assert.equal(await p.getByTestId('pp-review-options').count(), 0, 'nothing new: no prompt');
  assert.equal(await p.getByTestId('pp-main').getAttribute('data-kind'), 'list');
  await p.close();
  // New options: the one thing the popup asks.
  tracker.setScenario({ relabel: 'Receive the validated days' });
  tracker.bump();
  p = await popup();
  assert.equal(await p.getByTestId('pp-main').count(), 0);
  await p.getByTestId('pp-review-options').click();
  await app.getByTestId('svc-manifest-review').getByTestId('svc-m-apply').click();
  await app.getByTestId('svc-manifest-review').waitFor({ state: 'detached' });
  // Settings from the service's page, then read again silently when the service opens PO Boost: said only when changed.
  tracker.setSettings({ format: 'po-boost-organization', version: 2, revision: 10 });
  await page.bringToFront();
  await page.getByTestId('trk-send-settings').click();
  const setup = app.getByTestId('setup');
  await setup.getByTestId('setup-review').waitFor({ timeout: 20000 });
  await Promise.all([app.waitForEvent('load'), setup.getByTestId('setup-use').click()]);
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  const reads = tracker.callsTo('/po-boost/organization.json').length;
  p = await popup();
  await p.getByTestId('pp-main').click();
  const review = app.getByTestId('review-dialog');
  await review.getByTestId('rv-review').waitFor({ timeout: 40000 });
  await until(() => tracker.callsTo('/po-boost/organization.json').length > reads, { what: 'settings read again' });
  await review.getByTestId('rv-cancel').click();
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.equal(await app.getByTestId('svc-settings-review').count(), 0, 'unchanged: no prompt');
  tracker.setSettings({ format: 'po-boost-organization', version: 2, revision: 11 });
  await app.reload();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  p = await popup();
  await p.getByTestId('pp-main').click();
  await app.getByTestId('review-dialog').getByTestId('rv-review').waitFor({ timeout: 40000 });
  // Said once the review is closed, never in its middle.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.equal(await app.getByTestId('svc-settings-review').count(), 0);
  await app.getByTestId('review-dialog').getByTestId('rv-cancel').click();
  await app.getByTestId('svc-settings-review').click({ timeout: 20000 });
  await setup.getByTestId('setup-review').waitFor();
  assert.equal(await setup.getByTestId('setup-r-revision').getAttribute('data-changed'), 'true');
  await setup.getByTestId('setup-keep').click();
  assert.deepEqual(scriptErrors, []);
});

test('"whose plan is it?": a newer plan meanwhile is never overwritten by the copy the question opened with', async () => {
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  // A plan kept without its service (as before 1.75.1).
  await inApp(async () => {
    const { companionPlan } = await chrome.storage.local.get('companionPlan');
    delete companionPlan.service;
    await chrome.storage.local.set({ companionPlan });
  });
  await until(async () => (await stored())?.service === undefined);
  await app.getByTestId('plan-review').click();
  const pick = app.getByTestId('svc-pick');
  await pick.waitFor();
  // Meanwhile, another tab keeps a newer plan, the service's.
  const newer = await inApp(async () => {
    const { companionPlan } = await chrome.storage.local.get('companionPlan');
    const next = { ...companionPlan, service: 'example-tracker', importedAt: companionPlan.importedAt + 1000 };
    await chrome.storage.local.set({ companionPlan: next });
    return next;
  });
  await pick.locator('[data-testid="svc-pick-item"]').first().click();
  await app.getByText('The validated days in PO Boost changed meanwhile: open them again.').waitFor();
  assert.deepEqual(await stored(), newer, 'the newer plan kept as it is');
  assert.equal(await app.getByTestId('review-dialog').count(), 0);
  assert.deepEqual(scriptErrors, []);
});

test('nobody stuck (1.77): nothing to receive on a person\'s or a PO\'s page, "Receive in Talentia anyway…" opens PO Boost there; never on a list or none', async () => {
  const posts = () => tracker.callsTo('/api/po-boost/receipts').filter((c) => c.method === 'POST').length;
  const postsBefore = posts();
  tracker.setScenario({ rateLimit: 1000 });
  tracker.setPlan(planOf([]));
  const activeRows = () => app.getByTestId('talentia-table').locator('tr[data-po]').evaluateAll((els) => [...new Set(els.map((e) => e.dataset.po))].sort());
  const anyway = async () => {
    const p = await popup();
    await p.getByTestId('pp-anyway').waitFor({ timeout: 15000 }).catch(async (e) => { throw new Error(`${e.message}\n${await p.locator('body').innerText()}`); });
    return p;
  };
  // A person: To receive found by their name.
  await navigate(`/team/${ALEX}`);
  let p = await anyway();
  assert.match(await p.getByTestId('pp-calm').innerText(), /^Nothing to receive yet/);
  assert.equal(await p.getByTestId('pp-anyway').innerText(), 'Receive in Talentia anyway…');
  await shotPopup('v177-popup-anyway', p);
  await p.getByTestId('pp-anyway').click();
  const person = app.getByTestId('orders-person');
  await person.waitFor({ timeout: 30000 });
  assert.equal(await person.innerText(), 'Showing POs matching Alex DURAND\nShow all');
  await until(async () => JSON.stringify(await activeRows()) === JSON.stringify(['97804']), { what: 'Alex DURAND\'s PO only' });
  assert.equal(await app.getByTestId('orders-filter').inputValue(), 'Alex DURAND');
  // Nobody matching: the whole list, said so.
  await navigate(`/team/${SAM}`);
  p = await anyway();
  await p.getByTestId('pp-anyway').click();
  await until(async () => (await app.getByTestId('orders-person').getAttribute('data-state').catch(() => null)) === 'none', { what: 'nobody found' });
  assert.equal(await app.getByTestId('orders-person').innerText(), 'No PO found for Sam LEE: pick the PO in To receive.');
  await until(async () => (await activeRows()).length > 1, { what: 'the whole list' });
  assert.equal(await app.getByTestId('orders-filter').inputValue(), '');
  // A PO (out of the tracker's scope: not-found): its page, Receive open.
  await navigate('/pos?po=97801');
  p = await anyway();
  assert.equal(await p.getByTestId('pp-calm').innerText(), 'Nothing you can receive here');
  await p.getByTestId('pp-anyway').click();
  const receipt = app.getByTestId('receipt-dialog');
  await receipt.waitFor({ timeout: 30000 });
  assert.match(await receipt.locator('h2').innerText(), /97801/);
  assert.equal(await app.getByTestId('po-details').locator('h2').first().innerText(), 'PO 97801');
  await receipt.getByTestId('rd-cancel').click();
  await app.getByTestId('po-details').getByTestId('po-details-close').click();
  // The person's page naming their POs (tracker 0.33.0 `pos`): one, its Receive; several, exactly those.
  tracker.setPeople([{ id: ALEX, name: 'Alex DURAND', pos: [{ po: '97802', company: '999001' }] }, { id: SAM, name: 'Sam LEE', pos: [{ po: '97801', company: '999001' }, { po: '97802', company: '999001' }] }]);
  await openTracker(`/team/${ALEX}`);
  p = await anyway();
  await p.getByTestId('pp-anyway').click();
  await receipt.waitFor({ timeout: 30000 });
  assert.match(await receipt.locator('h2').innerText(), /97802/);
  await receipt.getByTestId('rd-cancel').click();
  await app.getByTestId('po-details').getByTestId('po-details-close').click();
  await navigate(`/team/${SAM}`);
  p = await anyway();
  await p.getByTestId('pp-anyway').click();
  await until(async () => (await app.getByTestId('orders-person').innerText().catch(() => '')).startsWith('Sam LEE\'s POs'), { what: 'Sam LEE\'s POs' });
  await until(async () => JSON.stringify(await activeRows()) === JSON.stringify(['97801', '97802']), { what: 'exactly those POs' });
  // A list, a page of none: no way there (their buttons as before).
  for (const where of ['/to-receive', '/own']) {
    await navigate(where);
    p = await popup();
    assert.equal(await p.getByTestId('pp-anyway').count(), 0, where);
    await p.close();
  }
  tracker.setPeople([{ id: ALEX, name: 'Alex DURAND' }, { id: SAM, name: 'Sam LEE' }]);
  await openTracker('/to-receive');
  tracker.setPlan(fullPlan());
  assert.equal(posts(), postsBefore, 'nothing sent to the tracker');
  tracker.setScenario({ rateLimit: 60 });
  assert.deepEqual(scriptErrors, []);
});

test('a PO locked after its receipt in the review (tracker 0.33.0): `final: true` on its acknowledgment where the tracker takes it, never otherwise; the tracker\'s answers said plainly', async () => {
  // Many requests in this file already: the tracker's rate limit not in the way here.
  tracker.setScenario({ rateLimit: 1000 });
  const finalItem = (po) => ({ ref: `rp_${po}`, revision: 1, status: 'approved', company: '999001', poNumber: po, lineId: lineOf(po), unit: 'day', quantity: 16, validated: 16, received: 0, lineReceivedAtPlan: 56.5 });
  const receiveFinal = async (po) => {
    tracker.setPlan(planOf([finalItem(po)]));
    await navigate('/to-receive');
    await page.getByTestId('trk-send-plan').click();
    const review = app.getByTestId('review-dialog');
    await review.getByTestId('rv-review').waitFor({ timeout: 40000 });
    const group = review.locator(`[data-testid="rv-po"][data-po="${po}"]`);
    await group.getByTestId('rv-block').check();
    await review.getByTestId('rv-receive').click();
    const confirm = app.getByTestId('lock-confirm');
    await confirm.getByTestId('lock-check').check();
    await confirm.getByTestId('lock-ok').click();
    await review.getByTestId('rv-sent').waitFor({ timeout: 60000 });
    assert.equal(await review.getByTestId('rv-sent').getAttribute('data-state'), 'sent');
    assert.match(await review.locator(`[data-testid="rv-result"][data-ref="rp_${po}"]`).innerText(), /Received · PO locked, .+ released/);
    await review.getByTestId('rv-done-close').click();
    await review.waitFor({ state: 'detached' });
    return JSON.parse(tracker.callsTo('/api/po-boost/receipts').filter((c) => c.method === 'POST').at(-1).body);
  };
  // A tracker that takes final receipts.
  const first = await receiveFinal('97803');
  assert.deepEqual([first.poNumber, first.final, first.outcome, first.verified], ['97803', true, 'received', true]);
  assert.ok(tracker.state.closedPos.has('999001|97803'));
  // One that does not (before 0.33.0): no `final`, taken as before.
  tracker.setScenario({ finalReceipt: false });
  const second = await receiveFinal('97804');
  assert.deepEqual([second.poNumber, 'final' in second], ['97804', false]);
  tracker.setScenario({ finalReceipt: true });
  // Later: another receipt of the closed PO, and the closing receipt acknowledged without `final`: refused, said plainly.
  const ack = (key, receiptNo, lines) => ({ key, service: 'example-tracker', kind: 'receipt', status: 'waiting', at: Date.now(),
    body: { schema: 'companion.receipt', version: 1, company: '999001', poNumber: '97803', talentiaReceiptNo: receiptNo, date: today, lines, outcome: 'received', reason: null, talentiaUser: 'jdoe', verified: true } });
  const line = (quantity) => [{ lineId: lineOf('97803'), unit: 'day', quantity, planRef: 'rp_97803', planRevision: 1 }];
  await inApp((list) => chrome.storage.local.set({ serviceOutbox: list }), [ack('k-later', '9', line(1)), ack('k-mismatch', first.talentiaReceiptNo, line(2))]);
  await app.bringToFront();
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('svc-outbox-banner').getByTestId('svc-outbox-open').click();
  const dialog = app.getByTestId('svc-outbox');
  await dialog.getByTestId('svc-ob-send').click();
  await dialog.getByTestId('svc-ob-problems').waitFor({ timeout: 30000 });
  assert.deepEqual(await dialog.getByTestId('svc-ob-problem').evaluateAll((els) => els.map((e) => e.dataset.key)), ['svc.err.poClosed', 'svc.err.finalMismatch']);
  const said = await dialog.getByTestId('svc-ob-problems').innerText();
  assert.match(said, new RegExp(`Example tracker already has PO 97803 closed in Talentia since ${today}: nothing more can be received there\\.`));
  assert.match(said, new RegExp(`Example tracker recorded receipt ${first.talentiaReceiptNo} of PO 97803 as final, but this result was not marked final\\.`));
  await dialog.getByTestId('svc-ob-close').click();
  // The tracker no longer offers the closed PO.
  tracker.setPlan(planOf([finalItem('97803')]));
  await navigate('/pos?po=97803');
  const p = await popup();
  assert.equal(await p.getByTestId('pp-calm').innerText(), 'Nothing you can receive here');
  await p.close();
  tracker.setPlan(fullPlan());
  tracker.setScenario({ rateLimit: 60 });
  assert.deepEqual(scriptErrors, []);
});

test('another person signs in while the popup is open (1.100): the locked line at once, nothing of the owner\'s left, before and after an answer still on its way', async () => {
  tracker.setScenario({ rateLimit: 1000 });
  await navigate(`/team/${ALEX}`);
  const lock = (locked) => inApp(async (on) => {
    const { dataLock } = await chrome.storage.local.get('dataLock');
    await chrome.storage.local.set({ dataLock: { ...dataLock, generation: crypto.randomUUID(), locked: on, name: 'SAMPLE Ben', at: Date.now() } });
  }, locked);
  const isLocked = async (p) => {
    await p.locator('[data-testid="pp-state"][data-state="locked"]').waitFor({ timeout: 5000 });
    assert.deepEqual(await p.locator('button').evaluateAll((els) => els.map((e) => e.dataset.testid)), ['pp-talentia', 'pp-app']);
    assert.doesNotMatch(await p.locator('body').innerText(), /Alex|Jane|97801|days/);
  };
  const p = await popup();
  await p.getByTestId('pp-main').waitFor();
  await lock(true);
  await isLocked(p);
  await p.close();
  // The owner is signed in: PO Boost's page gives itself back.
  await app.getByTestId('nav-orders').waitFor({ timeout: 30000 });
  await inApp(() => chrome.storage.session.remove('svcPopupPlans'));
  // The plan's counts asked for, the lock set, then the answer.
  let arrive;
  await page.route('**/api/po-boost/receipt-plan**', async (route) => {
    await new Promise((resolve) => { arrive = resolve; });
    await route.continue();
  });
  const tabId = await trackerTab();
  const late = await context.newPage();
  await late.goto(`chrome-extension://${extId}/popup.html?tab=${tabId}`);
  await until(() => !!arrive, { what: 'the plan asked for' });
  await lock(true);
  await isLocked(late);
  arrive();
  await late.waitForTimeout(1000);
  await isLocked(late);
  await page.unroute('**/api/po-boost/receipt-plan**');
  await late.close();
  tracker.setScenario({ rateLimit: 60 });
  await app.getByTestId('nav-orders').waitFor({ timeout: 30000 });
  assert.deepEqual(scriptErrors, []);
});

test('an export for the tracker ending after another person signed in (1.100): neither shown for review nor sent', async () => {
  tracker.setScenario({ rateLimit: 1000 });
  await page.getByTestId('trk-send-snapshot').click();
  const dialog = app.getByTestId('cx-dialog');
  await dialog.getByTestId('cx-ready').waitFor({ timeout: 60000 });
  // Each PO's history is its last request: the four asked for together, held.
  let held = 0;
  const release = mock.hold((r) => {
    const last = r.path.endsWith('/services/private/api/listviews');
    if (last) held += 1;
    return last;
  });
  const other = await context.newPage();
  try {
    await dialog.getByTestId('cx-start').click();
    await until(() => held === 4, { what: 'the four histories asked for' });
    // A write under way elsewhere keeps the page from starting again before the answers are in.
    await other.goto(`chrome-extension://${extId}/popup.html`);
    await other.evaluate(() => new Promise((locked) => { navigator.locks.request('po-boost-send', () => { locked(); return new Promise((end) => { window.endWrite = end; }); }); }));
    await other.evaluate(async () => {
      const { dataLock } = await chrome.storage.local.get('dataLock');
      await chrome.storage.local.set({ dataLock: { ...dataLock, generation: crypto.randomUUID(), locked: true, name: 'SAMPLE Ben', at: Date.now() } });
    });
    await app.getByTestId('lock-cover').waitFor();
    // Whether the review is shown, even for a moment.
    await inApp(() => {
      window.reviewed = false;
      new MutationObserver(() => { window.reviewed ||= !!document.querySelector('[data-testid="svc-snap-what"]'); }).observe(document.body, { childList: true, subtree: true });
    });
    release();
    await app.waitForTimeout(2500);
    assert.equal(await app.getByTestId('lock-cover').count(), 1, 'still the page the export ran in');
    assert.equal(await inApp(() => window.reviewed), false);
    assert.equal(tracker.callsTo('/api/talentia/snapshots').filter((c) => c.method === 'POST').length, 0);
  } finally {
    release();
    await other.evaluate(() => window.endWrite?.()).catch(() => {});
    await other.close();
    tracker.setScenario({ rateLimit: 60 });
  }
  await app.getByTestId('nav-orders').waitFor({ timeout: 30000 });
  assert.deepEqual(scriptErrors, []);
});
