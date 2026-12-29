// End-to-end test of a service connected through its own site (1.75, docs/companion.md): the mock tracker on this computer
// (dev/mock-tracker/server.mjs: its cookie session, same-origin checks, antiforgery, manifest, plan, receipts, snapshots),
// PO Boost's page script registered for its origin, the page's handshake and offers, PO Boost's popup on its tab (and
// nowhere else), the manifest reviewed, a plan reviewed and received with its results sent back (and kept, then sent, when
// its tab is closed), a snapshot checked then applied or discarded, new settings, each error said plainly, and what the page
// script ignores. Against the local Talentia mock (signed in), in Chrome for Testing; made-up POs dated from today.
// Run: node --test --test-concurrency=1 tests/e2e/services-live.e2e.test.mjs   (from po-boost/dev). Screenshots: $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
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
// The popup and the tracker's page behind it, apart (put together afterwards, as the browser shows them).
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
const lastDay = localDay(new Date(now.getFullYear(), now.getMonth() + 1, 0));
const lastMonthDay = localDay(new Date(now.getFullYear(), now.getMonth(), 0));
const approved = (n, fields) => ({ numeroEngagement: n, libelle: `Tracked ${n}`, statusEngagement: '2', fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'NORTHWIND IT', dateEngagement: lastMonthDay, ...fields });
const ORDERS = [
  approved('97701', { montantEngage: 16000, lines: [{ libelle: 'Engineer - days', quantite: 20, prixUnitaire: 800, fkUniteOeuvre: 'J' }] }),
  approved('97702', { montantEngage: 9000, lines: [{ libelle: 'Analyst - days', quantite: 10, prixUnitaire: 900, fkUniteOeuvre: 'J' }] }),
  approved('97703', { montantEngage: 10000, lines: [{ libelle: 'Architect - days', quantite: 10, prixUnitaire: 1000, fkUniteOeuvre: 'J' }] }),
];
const lineOf = (po) => String(mock.state.orders.find((o) => o.raw.numeroEngagement === po).lines[0].id);
const plan = (items) => ({ schema: 'companion.receipt-plan', version: 1, month, generatedAt: planGeneratedAt(), closesOn: lastDay, items });
const item = (ref, po, quantity, fields = {}) => ({ ref, revision: 1, status: 'approved', company: '999001', poNumber: po, lineId: lineOf(po), unit: 'day', quantity, lineReceivedAtPlan: 0, ...fields });

// The extension's page: a browser call made there (its tabs, its storage, its popups).
const inApp = (fn, arg) => app.evaluate(fn, arg);
const trackerTab = async () => (await inApp((origin) => chrome.tabs.query({ url: `${origin}/*` }), tracker.origin))[0]?.id ?? null;
const session = (key) => inApp(async (k) => (await chrome.storage.session.get(k))[k] ?? null, key);

// The tracker's page, signed in (or not), PO Boost's handshake done there.
async function openTracker({ signIn = true, to = '/po-boost' } = {}) {
  if (page && !page.isClosed()) await page.close();
  page = await context.newPage();
  page.on('pageerror', (err) => scriptErrors.push(`tracker pageerror: ${err.message}`));
  await page.goto(`${tracker.origin}${signIn ? `/sign-in?to=${encodeURIComponent(to)}` : to}`);
  return page;
}
const handshake = () => page.waitForFunction(() => !!document.body.dataset.poBoost, null, { timeout: 15000 });
const resultOf = () => page.evaluate(() => document.body.dataset.result || '');
async function popup(tabId) {
  const p = await context.newPage();
  p.on('pageerror', (err) => scriptErrors.push(`popup pageerror: ${err.message}`));
  await p.setViewportSize({ width: 340, height: 600 });
  await p.goto(`chrome-extension://${extId}/popup.html?tab=${tabId}`);
  await p.getByTestId('pp-state').waitFor();
  await p.waitForFunction(() => document.querySelector('[data-testid="pp-state"]')?.dataset.state !== 'checking', null, { timeout: 15000 });
  return p;
}
async function servicesCard() {
  await app.bringToFront();
  await app.getByTestId('nav-settings').click();
  await app.getByTestId('settings-tab-org').click();
  const svc = app.locator('[data-testid="service"][data-id="example-tracker"]');
  await svc.waitFor();
  await app.waitForFunction(() => document.querySelector('[data-testid="svc-conn-state"]')?.dataset.state !== 'checking', null, { timeout: 15000 });
  return svc;
}
const connState = (svc) => svc.getByTestId('svc-conn-state').getAttribute('data-state');

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS });
  tracker = await startMockTracker({ port: 0 });
  const SERVICE = {
    id: 'example-tracker', name: 'Example tracker', origin: tracker.origin, manifest: '/api/po-boost/manifest', channel: 'companion/1', auth: 'session',
    features: { receivePlan: 'allow', sendReceipts: 'allow', sendSnapshot: 'allow', settingsRefresh: 'allow', pageHandoff: 'allow' }, scope: { companies: [], suppliers: ['SUP-TEST-1'] },
  };
  tracker.setPlan(plan([item('rp_1', '97701', 3), item('rp_2', '97702', 2.5)]));
  ({ app, context, extId, close: closeBrowser } = await openPoBoost({
    name: 'services-live', build: { base: mock.url, org: mockOrganization(mock.url, { services: [SERVICE], revision: 7 }) }, launch: { acceptDownloads: true }, errors: scriptErrors,
  }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
});

after(async () => {
  await closeBrowser?.();
  await tracker?.close();
  await mock?.close();
});

test('Settings & help → Services: open the service and sign in; disconnected, then allowed again; the page script registered for its origin only', async () => {
  let svc = await servicesCard();
  assert.equal(await connState(svc), 'open');
  assert.match(await svc.getByTestId('svc-conn-state').innerText(), /Allowed · Open Example tracker and sign in/);
  const scripts = await inApp(() => chrome.scripting.getRegisteredContentScripts());
  assert.deepEqual(scripts.map((s) => [s.id, s.matches, s.js, s.allFrames, s.runAt, s.world]),
    [['svc-example-tracker', [`${tracker.origin}/*`], ['service/page.js'], false, 'document_start', 'ISOLATED']]);
  // Disconnect: its script and popup go.
  await svc.getByTestId('svc-disconnect').click();
  await app.getByTestId('confirm-ok').click();
  await until(async () => (await connState(svc)) === 'notAllowed');
  await until(async () => (await inApp(() => chrome.scripting.getRegisteredContentScripts())).length === 0);
  assert.equal(await svc.getByTestId('svc-allow').innerText(), `Allow PO Boost on ${new URL(tracker.origin).host}`);
  // Its page then: no PO Boost there.
  await openTracker();
  await page.getByTestId('trk-setup').waitFor({ state: 'visible', timeout: 10000 });
  assert.equal(await page.evaluate(() => document.body.dataset.poBoost || ''), '');
  const tabId = await trackerTab();
  assert.equal(await inApp((id) => chrome.action.getPopup({ tabId: id }), tabId), '', 'no popup on a service not connected');
  const notAllowed = await popup(tabId);
  assert.equal(await notAllowed.getByTestId('pp-state').getAttribute('data-state'), 'notAllowed');
  assert.equal(await notAllowed.getByTestId('pp-name').innerText(), 'Example tracker');
  await shotPopup('v175-popup-not-allowed', notAllowed);
  await notAllowed.close();
  // Allowed again (the browser already allows this computer's address in a development build: no prompt).
  svc = await servicesCard();
  await svc.getByTestId('svc-allow').click();
  await until(async () => (await inApp(() => chrome.scripting.getRegisteredContentScripts())).length === 1);
  // The tab already open got the page script at once: "Check again" there finds PO Boost.
  await page.bringToFront();
  await page.getByTestId('trk-again').click();
  await handshake();
  svc = await servicesCard();
  await until(async () => ['connected', 'problem'].includes(await connState(svc)) || (await svc.getByTestId('svc-check').click(), false), { timeout: 20000 });
  assert.equal(await connState(svc), 'connected');
  assert.match(await svc.getByTestId('svc-conn-state').innerText(), /Connected: signed in as Jane DOE/);
  assert.match(await svc.getByTestId('svc-conn-options').innerText(), /No options from Example tracker confirmed yet\. New options to review\./);
  assert.deepEqual(scriptErrors, []);
});

test('the popup on the tracker\'s tab: signed in, its actions and counts; signed out; none on other tabs', async () => {
  const tabId = await trackerTab();
  await until(async () => String(await inApp((id) => chrome.action.getPopup({ tabId: id }), tabId)).endsWith('/popup.html'), { what: 'popup set on the tracker tab' });
  const appTab = await inApp(async () => (await chrome.tabs.getCurrent()).id);
  assert.equal(await inApp((id) => chrome.action.getPopup({ tabId: id }), appTab), '', 'PO Boost\'s own tab: the icon opens PO Boost');
  const p = await popup(tabId);
  assert.equal(await p.getByTestId('pp-state').getAttribute('data-state'), 'signedIn');
  assert.match(await p.getByTestId('pp-state').innerText(), /^Connected as Jane · receive by \d{4}-\d{2}-28$/);
  // New options: reviewed in PO Boost first; no action of theirs offered until then.
  assert.equal(await p.getByTestId('pp-review-options').count(), 1);
  assert.equal(await p.getByTestId('pp-main').count(), 0);
  assert.match(await p.getByTestId('pp-review-options').innerText(), /Review the tracker's new options/);
  // One main action; Talentia and PO Boost as footer icons; no Disconnect here (1.76: Settings & help only).
  assert.deepEqual(await p.locator('footer button').evaluateAll((els) => els.map((e) => e.dataset.testid)), ['pp-talentia', 'pp-app']);
  assert.equal(await p.getByTestId('pp-disconnect').count(), 0);
  // Review them: PO Boost's page shows the manifest before and after.
  await p.getByTestId('pp-review-options').click();
  const review = app.getByTestId('svc-manifest-review');
  await review.waitFor({ timeout: 15000 });
  assert.equal(await review.getByTestId('svc-m-rev').innerText(), '28000000');
  assert.equal(await review.getByTestId('svc-m-user').innerText(), 'Jane DOE');
  assert.deepEqual(await review.locator('[data-testid="svc-m-actions"] li').evaluateAll((els) => els.map((e) => e.dataset.kind)), ['reviewPlan', 'sendReceipts', 'sendSnapshot', 'refreshSettings', 'openPage']);
  assert.match(await review.getByTestId('svc-m-ignored').innerText(), /1 action PO Boost does not know is left out/);
  await shot('v175-manifest-review');
  await review.getByTestId('svc-m-apply').click();
  await review.waitFor({ state: 'detached' });
  // Its actions now, with PO Boost's counts.
  const q = await popup(tabId);
  // The page shows the list: its validated days, the update under More (1.76).
  assert.equal(await q.getByTestId('pp-main').getAttribute('data-kind'), 'list');
  assert.equal(await q.getByTestId('pp-main-title').innerText(), 'Receive 5.5 validated days (2 POs)');
  assert.match(await q.getByTestId('pp-main-sub').innerText(), / · you check before anything is entered$/);
  assert.equal(await q.getByTestId('pp-update').textContent(), 'Update the tracker from Talentia', 'under More');
  assert.equal(await q.getByText(/plan|snapshot|manifest/i).count(), 0, 'plain words');
  await shotPopup('v175-popup-signed-in', q);
  await q.close();
  // Signed out there: sign in, then click again.
  await page.goto(`${tracker.origin}/sign-out`);
  const out = await popup(tabId);
  assert.equal(await out.getByTestId('pp-state').getAttribute('data-state'), 'signedOut');
  assert.equal(await out.getByTestId('pp-state').innerText(), 'Sign in on this page, then click again');
  await out.close();
  await openTracker();
  await handshake();
  assert.deepEqual(scriptErrors, []);
});

test('the page\'s handshake, then an offer: the plan read live, reviewed, received; the results sent back, counts only', async () => {
  await page.bringToFront();
  await page.getByTestId('trk-send-plan').waitFor();
  await shot('v175-tracker-page-button', page);
  const before = tracker.callsTo('/api/po-boost/receipt-plan').length;
  await page.getByTestId('trk-send-plan').click();
  const review = app.getByTestId('review-dialog');
  await review.getByTestId('rv-review').waitFor({ timeout: 40000 });
  assert.equal(tracker.callsTo('/api/po-boost/receipt-plan').length, before + 1);
  const call = tracker.callsTo('/api/po-boost/receipt-plan').at(-1);
  assert.equal(call.path, `/api/po-boost/receipt-plan?month=${month}`);
  assert.deepEqual([call.headers['x-companion'], call.headers['sec-fetch-site']], ['po-boost/1', 'same-origin']);
  assert.match(await review.getByTestId('rv-source').innerText(), /From Example tracker · read live at \d{2}:\d{2} · plan of /);
  assert.equal(await review.getByTestId('rv-send').isChecked(), true);
  assert.equal(await (await session('svcBusy'))?.action, 'reviewPlan');
  await shot('v175-offer-review');
  // Busy: another offer meanwhile is refused at once.
  await page.evaluate(() => window.mockOffer('reviewPlan'));
  await page.waitForFunction(() => document.body.dataset.result === 'failed:busy');
  // Received: the results sent through the tab.
  let sendNow;
  tracker.setScenario({ holdReceipts: new Promise((resolve) => { sendNow = resolve; }) });
  await review.getByTestId('rv-receive').click();
  await app.getByTestId('confirm-ok').click();
  // Closed while the results are being sent (1.93.1): not closable until the service is told.
  await review.getByTestId('rv-entering').getByText(/Example tracker/).waitFor({ timeout: 60000 });
  await app.keyboard.press('Escape');
  assert.equal(await review.isVisible(), true);
  assert.equal(await resultOf(), 'failed:busy', 'not told "cancelled"');
  sendNow();
  tracker.setScenario({ holdReceipts: null });
  await review.getByTestId('rv-done').waitFor({ timeout: 60000 });
  await review.getByTestId('rv-sent').waitFor({ timeout: 20000 });
  assert.equal(await review.getByTestId('rv-sent').getAttribute('data-state'), 'sent');
  assert.match(await review.getByTestId('rv-sent').innerText(), /Confirmed in Example tracker: 2 receipts · 5\.5 days\./);
  const posted = tracker.callsTo('/api/po-boost/receipts').filter((c) => c.method === 'POST');
  assert.equal(posted.length, 2);
  for (const c of posted) {
    assert.deepEqual([c.headers['x-companion'], c.headers['x-act-as-session'], c.headers.origin], ['po-boost/1', 'none', tracker.origin]);
    assert.match(c.headers['idempotency-key'], new RegExp(`^999001:977\\d\\d:r1:${today}:[0-9a-f]{12}$`));
    assert.ok(c.headers['x-xsrf-token']);
    const body = JSON.parse(c.body);
    assert.equal(/amount|price|name/i.test(c.body), false, 'days only');
    assert.equal(body.verified, true);
  }
  await shot('v175-results-sent');
  await page.waitForFunction(() => /^done:2 receipts · 5\.5 days$/.test(document.body.dataset.result || ''), null, { timeout: 15000 });
  assert.equal(await session('svcBusy'), null);
  await review.getByTestId('rv-done-close').click();
  assert.deepEqual(scriptErrors, []);
});

test('the tracker\'s tab closed: the results wait in this browser, then are sent from Active\'s banner once it is open again', async () => {
  tracker.setPlan(plan([item('rp_3', '97703', 4)]));
  await page.bringToFront();
  await page.getByTestId('trk-send-plan').click();
  const review = app.getByTestId('review-dialog');
  await review.getByTestId('rv-review').waitFor({ timeout: 40000 });
  assert.deepEqual(await review.getByTestId('rv-line').evaluateAll((els) => els.map((e) => e.dataset.ref)), ['rp_3']);
  await page.close();
  await review.getByTestId('rv-receive').click();
  await app.getByTestId('confirm-ok').click();
  await review.getByTestId('rv-sent').waitFor({ timeout: 60000 });
  assert.equal(await review.getByTestId('rv-sent').getAttribute('data-key'), 'svc.err.noTab');
  assert.match(await review.getByTestId('rv-sent').innerText(), /Open Example tracker and sign in, then try again\. 1 result waits to be sent to Example tracker\./);
  await until(async () => (await session('svcBusy')) == null, { what: 'the offer over once its review is done' });
  await review.getByTestId('rv-done-close').click();
  const banner = app.getByTestId('svc-outbox-banner');
  await banner.waitFor();
  assert.match(await banner.innerText(), /1 result waiting to send to Example tracker/);
  const sent = tracker.callsTo('/api/po-boost/receipts').length;
  await openTracker();
  await handshake();
  await app.bringToFront();
  await banner.getByTestId('svc-outbox-open').click();
  const dialog = app.getByTestId('svc-outbox');
  assert.match(await dialog.getByTestId('svc-ob-counts').innerText(), /1 receipt · 1 line · 4 days/);
  await dialog.getByTestId('svc-ob-send').click();
  await dialog.getByTestId('svc-ob-done').waitFor();
  assert.match(await dialog.getByTestId('svc-ob-done').innerText(), /1 sent to Example tracker\./);
  assert.equal(tracker.callsTo('/api/po-boost/receipts').length, sent + 1);
  await dialog.getByTestId('svc-ob-close').click();
  await banner.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});

test('offers: one at a time, five a minute; ignored from a frame, another site, or with another nonce', async () => {
  await page.bringToFront();
  await page.getByTestId('trk-send-plan').click();
  const review = app.getByTestId('review-dialog');
  await review.waitFor({ timeout: 40000 });
  const results = [];
  for (let i = 0; i < 6 && results.at(-1) !== 'failed:rate'; i += 1) {
    await page.evaluate(() => { document.body.dataset.result = ''; window.mockOffer('reviewPlan'); });
    await page.waitForFunction(() => !!document.body.dataset.result);
    results.push(await resultOf());
  }
  assert.deepEqual(results, ['failed:busy', 'failed:busy', 'failed:busy', 'failed:busy', 'failed:rate']);
  // Cancelled in PO Boost: said to the page.
  await review.getByTestId('rv-cancel').click();
  await page.waitForFunction(() => document.body.dataset.result === 'cancelled:');
  assert.equal(await session('svcBusy'), null);
  // A fresh tab (its own count): what the page script ignores.
  await openTracker();
  await handshake();
  const nonce = await page.evaluate(() => window.mockNonce());
  const requests = tracker.callsTo('/api/po-boost/manifest').length;
  await page.evaluate(() => window.mockOffer('reviewPlan', 'another-nonce-1234'));
  await page.evaluate((n) => {
    const f = document.createElement('iframe');
    f.srcdoc = `<script>parent.postMessage({ channel: 'companion', v: 1, type: 'offer', id: 'frame02', nonce: '${n}', payload: { action: 'reviewPlan' } }, '*');<\/script>`;
    document.body.append(f);
  }, nonce);
  const other = tracker.origin.replace('127.0.0.1', 'localhost');
  await page.evaluate(({ src }) => { const f = document.createElement('iframe'); f.src = src; document.body.append(f); }, { src: `${other}/frame?nonce=${nonce}` });
  await page.waitForFunction(() => [...document.querySelectorAll('iframe')].every((f) => f.contentDocument === null || f.contentDocument.readyState === 'complete'));
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.equal(await session('svcBusy'), null, 'no offer taken');
  assert.equal(await session('svcRequest'), null);
  assert.equal(tracker.callsTo('/api/po-boost/manifest').length, requests);
  assert.equal(await app.getByTestId('review-dialog').count(), 0);
  assert.deepEqual(scriptErrors, []);
});

test('a new revision of the options: a label shown before and after (Keep current), an endpoint moved in red (Apply)', async () => {
  tracker.setScenario({ relabel: { en: 'Receive the plan now', fr: 'Réceptionner le plan' } });
  tracker.bump();
  let svc = await servicesCard();
  assert.equal(await connState(svc), 'connected');
  await svc.getByTestId('svc-conn-new').waitFor();
  await svc.getByTestId('svc-review-options').click();
  let review = app.getByTestId('svc-manifest-review');
  await review.waitFor();
  assert.equal(await review.getByTestId('svc-m-rev').innerText(), '28000000 → 28000001');
  assert.deepEqual(await review.getByTestId('svc-m-change').evaluateAll((els) => els.map((e) => [e.dataset.field, e.dataset.sensitive])), [['label', 'false']]);
  assert.match(await review.getByTestId('svc-m-change').innerText(), /Label \(reviewPlan\): Review & receive this month's plan → Receive the plan now/);
  assert.equal(await review.getByTestId('svc-m-sensitive').count(), 0);
  await review.getByTestId('svc-m-keep').click();
  await review.waitFor({ state: 'detached' });
  svc = await servicesCard();
  assert.match(await svc.getByTestId('svc-conn-options').innerText(), /Options from Example tracker \(version 28000000\)/);
  // Moved: in red, then applied.
  tracker.setScenario({ moveReceipts: true });
  tracker.bump();
  svc = await servicesCard();
  await svc.getByTestId('svc-review-options').click();
  review = app.getByTestId('svc-manifest-review');
  await review.waitFor();
  assert.deepEqual(await review.getByTestId('svc-m-change').evaluateAll((els) => els.map((e) => [e.dataset.field, e.dataset.sensitive])), [['label', 'false'], ['endpoint', 'true']]);
  assert.match(await review.getByTestId('svc-m-sensitive').innerText(), /1 change decides where PO Boost sends or what it offers: check it\./);
  await shot('v175-manifest-review-change');
  await review.getByTestId('svc-m-apply').click();
  await review.waitFor({ state: 'detached' });
  svc = await servicesCard();
  assert.match(await svc.getByTestId('svc-conn-options').innerText(), /Options from Example tracker \(version 28000002\)/);
  await svc.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot('v175-services-connected');
  assert.deepEqual(scriptErrors, []);
});

test('a Talentia export: what will be sent, a dry run, its summary, applied; then one discarded, and one closed (discarded)', async () => {
  const run = async () => {
    await page.bringToFront();
    await page.getByTestId('trk-send-snapshot').click();
    const dialog = app.getByTestId('cx-dialog');
    // Counted first (1.76.2), then read.
    await dialog.getByTestId('cx-start').click({ timeout: 60000 });
    await dialog.getByTestId('svc-snap-what').waitFor({ timeout: 60000 });
    return dialog;
  };
  let dialog = await run();
  assert.match(await dialog.getByTestId('svc-snap-counts').innerText(), /^3 POs · 3 lines · 0 receipts|^3 POs · 3 lines · \d+ receipts/);
  await dialog.getByTestId('svc-snap-send').click();
  await dialog.getByTestId('svc-snap-report').waitFor();
  const posted = tracker.callsTo('/api/talentia/snapshots').filter((c) => c.method === 'POST').at(-1);
  assert.match(posted.headers['content-type'], /^multipart\/form-data/);
  assert.match(posted.body, /name="files"; filename="companion-snapshot\.json"/);
  assert.match(posted.body, /"schema": "companion\.snapshot"/);
  assert.equal(/montant|"amount"/.test(posted.body), false, 'days only');
  assert.equal(await dialog.getByTestId('svc-snap-pos').innerText(), '2 new · 1 updated · 3 unchanged');
  assert.equal(await dialog.getByTestId('svc-snap-flagged').innerText(), '1');
  assert.equal(await dialog.getByTestId('svc-snap-outside').innerText(), '999009');
  await shot('v175-snapshot-dryrun');
  await dialog.getByTestId('svc-snap-apply').click();
  await dialog.getByTestId('svc-snap-applied').waitFor();
  assert.equal([...tracker.state.snapshots.values()].at(-1).status, 'Applied');
  await page.waitForFunction(() => document.body.dataset.result === 'done:3 POs · 3 receipts');
  await dialog.getByTestId('svc-snap-close').click();
  // Discarded.
  dialog = await run();
  await dialog.getByTestId('svc-snap-send').click();
  await dialog.getByTestId('svc-snap-discard').click();
  await dialog.getByTestId('svc-snap-discarded').waitFor();
  assert.equal([...tracker.state.snapshots.values()].at(-1).status, 'Discarded');
  await dialog.getByTestId('svc-snap-close').click();
  await page.waitForFunction(() => document.body.dataset.result === 'cancelled:');
  // Closed after the dry run: discarded too.
  dialog = await run();
  await dialog.getByTestId('svc-snap-send').click();
  await dialog.getByTestId('svc-snap-report').waitFor();
  await dialog.getByTestId('modal-close').click();
  await until(() => [...tracker.state.snapshots.values()].at(-1).status === 'Discarded');
  // While it is sent, Escape leaves it open; cancelled then, its dry run is discarded as it arrives.
  let release;
  tracker.state.scenario.holdSnapshot = new Promise((resolve) => { release = resolve; });
  try {
    dialog = await run();
    const before = tracker.state.snapshots.size;
    await dialog.getByTestId('svc-snap-send').click();
    await until(() => tracker.state.snapshots.size > before);
    await app.keyboard.press('Escape');
    assert.equal(await dialog.getByTestId('modal-close').isDisabled(), true);
    await dialog.getByTestId('svc-snap-cancel').click();
    await dialog.waitFor({ state: 'detached' });
  } finally {
    delete tracker.state.scenario.holdSnapshot;
    release();
    // Its offer out of the service's five a minute: given back for the tests after it.
    await inApp(async () => chrome.storage.session.remove('svcRates'));
  }
  await until(() => [...tracker.state.snapshots.values()].at(-1).status === 'Discarded');
  assert.deepEqual(scriptErrors, []);
});

test('a Talentia export for the service in the background (1.82): ready while its window is closed, reviewed from the top bar; another asked meanwhile turned down', async () => {
  // Nothing kept from the exports above: every PO read again, slowly.
  await inApp(async () => chrome.storage.local.remove('companionExportCache'));
  await app.reload();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  await mock.setScenario({ latencyMs: 400 });
  try {
    await page.bringToFront();
    await page.getByTestId('trk-send-snapshot').click();
    const dialog = app.getByTestId('cx-dialog');
    await dialog.getByTestId('cx-start').click({ timeout: 60000 });
    await dialog.getByTestId('cx-reading').waitFor();
    await dialog.getByTestId('cx-hide').click();
    await dialog.waitFor({ state: 'detached' });
    const sent = tracker.callsTo('/api/talentia/snapshots').filter((c) => c.method === 'POST').length;
    // Asked again by the service meanwhile: turned down, the running one goes on.
    await page.evaluate(() => { document.body.dataset.result = ''; });
    await page.getByTestId('trk-send-snapshot').click();
    await page.waitForFunction(() => document.body.dataset.result === 'failed:busy');
    const chip = app.getByTestId('cx-chip');
    await chip.getByTestId('cx-chip-open').filter({ hasText: 'Export ready · Review' }).waitFor({ timeout: 60000 });
    await app.getByTestId('cx-ready-review').waitFor();
    assert.equal(tracker.callsTo('/api/talentia/snapshots').filter((c) => c.method === 'POST').length, sent, 'nothing sent before it is reviewed');
    await chip.getByTestId('cx-chip-open').click();
    await dialog.getByTestId('svc-snap-what').waitFor();
    await chip.waitFor({ state: 'hidden' });
    await dialog.getByTestId('modal-close').click();
    await dialog.waitFor({ state: 'detached' });
    await until(async () => (await resultOf()) === 'cancelled:');
    assert.equal(tracker.callsTo('/api/talentia/snapshots').filter((c) => c.method === 'POST').length, sent);
  } finally {
    await mock.setScenario({ latencyMs: 0 });
    // Its two offers out of the service's five a minute: given back for the tests after it.
    await inApp(async () => chrome.storage.session.remove('svcRates'));
  }
  assert.deepEqual(scriptErrors, []);
});

test('new settings from the service\'s page: reviewed before and after, recorded as its page, checked for updates through its tab', async () => {
  tracker.setSettings({ format: 'po-boost-organization', version: 2, revision: 9 });
  await page.bringToFront();
  await page.getByTestId('trk-send-settings').click();
  const setup = app.getByTestId('setup');
  await setup.getByTestId('setup-review').waitFor({ timeout: 20000 });
  assert.match(await setup.getByTestId('setup-details').getByTestId('setup-r-source-line').nth(1).textContent(), /^2\. Added: Example tracker's page · \d{4}-\d{2}-\d{2}$/);
  await setup.getByTestId('setup-use').click();
  await page.waitForFunction(() => document.body.dataset.result === 'done:Settings applied', null, { timeout: 20000 });
  await app.waitForLoadState('load');
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  await app.getByTestId('nav-settings').click();
  await app.getByTestId('settings-tab-org').click();
  const card = app.getByTestId('org-card');
  const notes = await card.getByTestId('org-source-note').allInnerTexts();
  assert.match(notes[1], /through Example tracker's tab/);
  tracker.setSettings({ format: 'po-boost-organization', version: 2, revision: 10 });
  const reads = tracker.callsTo('/po-boost/organization.json').length;
  await card.getByTestId('org-check-updates').click();
  await setup.getByTestId('setup-review').waitFor({ timeout: 20000 });
  assert.equal(tracker.callsTo('/po-boost/organization.json').length, reads + 1);
  assert.equal(tracker.callsTo('/po-boost/organization.json').at(-1).headers['x-companion'], 'po-boost/1');
  await setup.getByTestId('setup-keep').click();
  await setup.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});

test('every error said plainly: signed out, refused, version, acting as someone, too many requests, the plan\'s month; receipts refused, kept to drop', async () => {
  const check = async (scenario, re) => {
    tracker.setScenario(scenario);
    const svc = await servicesCard();
    assert.equal(await connState(svc), 'problem', JSON.stringify(scenario));
    assert.match(await svc.getByTestId('svc-conn-state').innerText(), re);
  };
  await check({ forbidden: true }, /Example tracker refused the request from PO Boost \(version or setup\): update PO Boost or ask the service's administrators\./);
  await check({ forbidden: false, version: true }, /Example tracker does not accept this version of PO Boost's requests/);
  await check({ version: false, refuseSameOrigin: true }, /Example tracker refused the request from PO Boost/);
  await check({ refuseSameOrigin: false, actAs: true }, /You are acting as someone in Example tracker: stop acting as them, then try again\./);
  await check({ actAs: false, rateLimit: 0 }, /Too many requests to Example tracker: wait a minute\./);
  tracker.setScenario({ rateLimit: 60 });
  await page.goto(`${tracker.origin}/sign-out`);
  await check({}, /Sign in on Example tracker, then try again\./);
  await openTracker();
  await handshake();
  // The plan's month closed.
  tracker.setScenario({ failPlanWindow: 'plan.closed' });
  await page.getByTestId('trk-send-plan').click();
  const fail = app.getByTestId('svc-fail');
  await fail.waitFor({ timeout: 20000 });
  assert.match(await fail.getByTestId('svc-problem').innerText(), /Example tracker has no plan to take for this month \(not open yet, or closed\)\. \(Example tracker says: plan\.closed\)/);
  await fail.getByTestId('svc-fail-close').click();
  await page.waitForFunction(() => document.body.dataset.result === 'failed:');
  tracker.setScenario({ failPlanWindow: null });
  // Receipts refused: each kept with its reason, dropped on request; a stop (acting as someone) leaves the rest waiting.
  const entry = (po, key) => ({ key, service: 'example-tracker', kind: 'receipt', status: 'waiting', at: Date.now(),
    body: { schema: 'companion.receipt', version: 1, company: '999001', poNumber: po, talentiaReceiptNo: '1', date: today, lines: [{ lineId: '1', unit: 'day', quantity: 1, planRef: `rp_${po}`, planRevision: 1 }], outcome: 'received', reason: null, talentiaUser: 'jdoe', verified: true } });
  const sentKey = [...tracker.state.receipts.keys()][0];
  tracker.setScenario({ ownWork: ['97801'], unknownPos: ['97802'] });
  await inApp((list) => chrome.storage.local.set({ serviceOutbox: list }), [entry('97801', 'k-own'), entry('97802', 'k-unknown'), entry('97803', sentKey)]);
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('svc-outbox-banner').getByTestId('svc-outbox-open').click();
  const dialog = app.getByTestId('svc-outbox');
  await dialog.getByTestId('svc-ob-send').click();
  await dialog.getByTestId('svc-ob-problems').waitFor();
  assert.deepEqual(await dialog.getByTestId('svc-ob-problem').evaluateAll((els) => els.map((e) => e.dataset.key)), ['svc.err.ownWork', 'svc.err.poUnknown', 'svc.err.conflict']);
  assert.match(await dialog.getByTestId('svc-ob-problems').innerText(), /PO 97801 · receipt 1: Example tracker does not take results for a PO that pays your own work\./);
  await dialog.getByTestId('svc-ob-drop').first().click();
  await until(async () => (await dialog.getByTestId('svc-ob-problem').count()) === 2);
  // Acting as someone on a POST, the token refused, schema refused.
  await inApp((list) => chrome.storage.local.set({ serviceOutbox: list }), [entry('97804', 'k-act')]);
  for (const [scenario, re] of [[{ actAs: true }, /You are acting as someone in Example tracker/], [{ actAs: false, badToken: true }, /refused the request's security check/]]) {
    tracker.setScenario(scenario);
    await dialog.getByTestId('svc-ob-close').click();
    await app.getByTestId('svc-outbox-banner').getByTestId('svc-outbox-open').click();
    await dialog.getByTestId('svc-ob-send').click();
    await dialog.getByTestId('svc-ob-stop').waitFor();
    assert.match(await dialog.getByTestId('svc-ob-stop').innerText(), re);
  }
  tracker.setScenario({ badToken: false, schemaInvalid: true });
  await dialog.getByTestId('svc-ob-send').click();
  await until(async () => (await dialog.getByTestId('svc-ob-problem').evaluateAll((els) => els.map((e) => e.dataset.key))).includes('svc.err.schema'));
  tracker.setScenario({ schemaInvalid: false });
  await dialog.getByTestId('svc-ob-close').click();
  assert.deepEqual(scriptErrors, []);
});

test('every call PO Boost made to the service said its version too (1.82): X-Companion-Version, with X-Companion', async () => {
  const { version } = JSON.parse(await readFile(new URL('../../../extension/manifest.json', import.meta.url), 'utf8'));
  const ours = tracker.state.calls.filter((c) => c.headers['x-companion']);
  assert.ok(ours.length > 10);
  assert.deepEqual([...new Set(ours.map((c) => `${c.headers['x-companion']} ${c.headers['x-companion-version']}`))], [`po-boost/1 ${version}`]);
});
