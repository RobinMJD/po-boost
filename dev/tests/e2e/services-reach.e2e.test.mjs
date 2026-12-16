// End-to-end test of reaching a service's tab for PO Boost's own requests (1.77.1, lib/service-client.js viaTab,
// ui/service-actions.js reachBox): the tab records gone (the service worker restarted), a tab loaded before PO Boost's
// page script (started there again), no tab (Open {service}), signed out there (sent once signed in), and a dialog left
// open that turns green as the service's tab gets ready, without a click and without the popup. Against the local mocks,
// in Chrome for Testing; made-up POs.
// Run: node --test --test-concurrency=1 tests/e2e/services-reach.e2e.test.mjs   (from po-boost/dev). Screenshots: $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { startMockTracker } from '../../mock-tracker/server.mjs';
import { openPoBoost, localDay, until } from '../helpers/e2e.mjs';

let mock;
let tracker;
let context;
let app;
let closeBrowser;
let page = null;
const scriptErrors = [];
const shots = process.env.E2E_SHOTS;
const shot = async (name) => {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await app.screenshot({ path: path.join(shots, `${name}.png`) });
};
const today = localDay(new Date());
const inApp = (fn, arg) => app.evaluate(fn, arg);
const posts = () => tracker.callsTo('/api/po-boost/receipts').filter((c) => c.method === 'POST').length;

async function openTracker({ signIn = true, to = '/po-boost' } = {}) {
  if (page && !page.isClosed()) await page.close();
  page = await context.newPage();
  page.on('pageerror', (err) => scriptErrors.push(`tracker pageerror: ${err.message}`));
  await page.goto(`${tracker.origin}${signIn ? `/sign-in?to=${encodeURIComponent(to)}` : to}`);
  return page;
}
const handshake = () => page.waitForFunction(() => !!document.body.dataset.poBoost, null, { timeout: 15000 });
let n = 0;
// One result waiting for the tracker (as a review leaves it).
async function waitingResult() {
  n += 1;
  const po = String(97850 + n);
  const entry = { key: `k-reach-${n}-${Date.now()}`, service: 'example-tracker', kind: 'receipt', status: 'waiting', at: Date.now(),
    body: { schema: 'companion.receipt', version: 1, company: '999001', poNumber: po, talentiaReceiptNo: '1', date: today, lines: [{ lineId: '1', unit: 'day', quantity: 1, planRef: `rp_${po}`, planRevision: 1 }], outcome: 'received', reason: null, talentiaUser: 'jdoe', verified: true } };
  await inApp((e) => chrome.storage.local.set({ serviceOutbox: [e] }), entry);
}
// The results dialog, from Purchase orders → Active's banner.
async function outbox() {
  await app.bringToFront();
  await app.getByTestId('nav-home').click();
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  const banner = app.getByTestId('svc-outbox-banner');
  await banner.waitFor({ timeout: 20000 });
  await banner.getByTestId('svc-outbox-open').click();
  const dialog = app.getByTestId('svc-outbox');
  await dialog.waitFor();
  return dialog;
}
const reachState = (dialog) => dialog.getByTestId('svc-ob-reach').getAttribute('data-state').catch(() => null);
const forget = () => inApp(() => chrome.storage.session.remove(['svcTabs', 'svcReady']));

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  tracker = await startMockTracker({ port: 0 });
  const SERVICE = {
    id: 'example-tracker', name: 'Example tracker', origin: tracker.origin, manifest: '/api/po-boost/manifest', channel: 'companion/1', auth: 'session',
    features: { receivePlan: 'allow', sendReceipts: 'allow', sendSnapshot: 'allow', settingsRefresh: 'allow', pageHandoff: 'allow' }, scope: { companies: [], suppliers: ['SUP-TEST-1'] },
  };
  ({ app, context, close: closeBrowser } = await openPoBoost({
    name: 'services-reach', build: { base: mock.url, org: mockOrganization(mock.url, { services: [SERVICE], revision: 7 }) }, errors: scriptErrors,
  }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  tracker.setScenario({ rateLimit: 1000 });
  // The options confirmed once (as a first use does).
  await openTracker();
  await handshake();
  await app.bringToFront();
  await app.getByTestId('nav-settings').click();
  await app.getByTestId('settings-tab-org').click();
  const svc = app.locator('[data-testid="service"][data-id="example-tracker"]');
  await svc.getByTestId('svc-review-options').click({ timeout: 20000 });
  await app.getByTestId('svc-m-apply').click();
  await until(async () => (await inApp(async () => Object.keys((await chrome.storage.local.get('serviceManifests')).serviceManifests || {}))).length === 1, { what: 'the options confirmed' });
});

after(async () => {
  await closeBrowser?.();
  await tracker?.close();
  await mock?.close();
});

test('the service worker restarted (its tab records gone): sent without anything else', async () => {
  await openTracker();
  await handshake();
  await forget();
  await waitingResult();
  const before = posts();
  const dialog = await outbox();
  await until(async () => (await reachState(dialog)) === 'ready', { what: 'reached at once' });
  assert.equal(await dialog.getByTestId('svc-ob-reach').innerText(), 'Connected to Example tracker · ready to send');
  await dialog.getByTestId('svc-ob-send').click();
  await dialog.getByTestId('svc-ob-done').waitFor({ timeout: 20000 });
  assert.match(await dialog.getByTestId('svc-ob-done').innerText(), /1 sent to Example tracker\./);
  assert.equal(posts(), before + 1);
  await dialog.getByTestId('svc-ob-close').click();
  assert.deepEqual(scriptErrors, []);
});

test('a tab loaded before PO Boost\'s page script (PO Boost updated or reloaded): started there again, then sent; registered again as the worker starts', async () => {
  await inApp(() => chrome.scripting.unregisterContentScripts({ ids: ['svc-example-tracker'] }));
  await openTracker();
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => document.body.dataset.poBoost || ''), '', 'no page script in this tab');
  await forget();
  await waitingResult();
  const before = posts();
  const dialog = await outbox();
  // Reached once its page script is started again there: no click, no popup.
  await until(async () => (await reachState(dialog)) === 'ready', { what: 'reached after starting the page script again', timeout: 15000 });
  await dialog.getByTestId('svc-ob-send').click();
  await dialog.getByTestId('svc-ob-done').waitFor({ timeout: 20000 });
  assert.equal(posts(), before + 1);
  await dialog.getByTestId('svc-ob-close').click();
  // Registered again as the background follows the services (as it does each time its worker starts).
  await inApp(() => chrome.runtime.sendMessage({ kind: 'svc-follow' }));
  await until(async () => (await inApp(() => chrome.scripting.getRegisteredContentScripts())).length === 1, { what: 'registered again' });
  assert.deepEqual(scriptErrors, []);
});

test('no tab, then signed out there: Open Example tracker; sent by itself once signed in', async () => {
  await page.goto(`${tracker.origin}/sign-out`);
  await page.close();
  await waitingResult();
  const before = posts();
  const dialog = await outbox();
  const reach = dialog.getByTestId('svc-ob-reach');
  await until(async () => (await reach.getAttribute('data-key').catch(() => '')) === 'svc.err.noTab', { what: 'no tab, said' });
  assert.match(await reach.innerText(), /^Open Example tracker and sign in, then try again\.\s+PO Boost goes on by itself as soon as Example tracker is ready\.\s+Open Example tracker$/);
  await shot('v1771-reach-open');
  // Send clicked: kept until the tracker is reached, then sent by itself.
  await dialog.getByTestId('svc-ob-send').click();
  const opened = context.waitForEvent('page');
  await reach.getByTestId('svc-open-service').click();
  page = await opened;
  await page.waitForLoadState();
  assert.equal(new URL(page.url()).pathname, '/');
  // Signed out there (401): said, its button still there.
  await until(async () => (await reach.getAttribute('data-key').catch(() => '')) === 'svc.err.signIn', { what: 'signed out, said', timeout: 15000 });
  assert.match(await reach.innerText(), /Sign in on Example tracker, then try again\./);
  assert.equal(posts(), before, 'nothing sent before signing in');
  // Signed in on that page: sent by itself.
  await page.goto(`${tracker.origin}/sign-in?to=/`);
  await dialog.getByTestId('svc-ob-done').waitFor({ timeout: 20000 });
  assert.match(await dialog.getByTestId('svc-ob-done').innerText(), /1 sent to Example tracker\./);
  assert.equal(posts(), before + 1, 'sent once');
  await dialog.getByTestId('svc-ob-close').click();
  assert.deepEqual(scriptErrors, []);
});

test('signed out with its tab open: said with its button; once signed in, the waiting dialog sends by itself', async () => {
  await page.goto(`${tracker.origin}/sign-out`);
  await waitingResult();
  const before = posts();
  const dialog = await outbox();
  const reach = dialog.getByTestId('svc-ob-reach');
  await until(async () => (await reach.getAttribute('data-key').catch(() => '')) === 'svc.err.signIn', { what: 'signed out, said' });
  assert.equal(await reach.getByTestId('svc-open-service').innerText(), 'Open Example tracker');
  await dialog.getByTestId('svc-ob-send').click();
  // Its button brings the tracker's tab forward (no new tab).
  const pages = context.pages().length;
  await reach.getByTestId('svc-open-service').click();
  await page.waitForTimeout(300);
  assert.equal(context.pages().length, pages);
  await page.goto(`${tracker.origin}/sign-in?to=/po-boost`);
  await dialog.getByTestId('svc-ob-done').waitFor({ timeout: 20000 });
  assert.equal(posts(), before + 1);
  await dialog.getByTestId('svc-ob-close').click();
  assert.deepEqual(scriptErrors, []);
});

test('a dialog left open turns green as the tracker\'s tab says hello, with no click', async () => {
  await page.close();
  await waitingResult();
  const before = posts();
  const dialog = await outbox();
  await until(async () => (await dialog.getByTestId('svc-ob-reach').getAttribute('data-key').catch(() => '')) === 'svc.err.noTab', { what: 'no tab, said' });
  await openTracker();
  await handshake();
  await until(async () => (await reachState(dialog)) === 'ready', { what: 'green by itself', timeout: 10000 });
  assert.equal(await dialog.getByTestId('svc-ob-reach').innerText(), 'Connected to Example tracker · ready to send');
  await shot('v1771-reach-ready');
  assert.equal(posts(), before, 'not sent before Send');
  await dialog.getByTestId('svc-ob-send').click();
  await dialog.getByTestId('svc-ob-done').waitFor({ timeout: 20000 });
  assert.equal(posts(), before + 1);
  await dialog.getByTestId('svc-ob-close').click();
  assert.deepEqual(scriptErrors, []);
});
