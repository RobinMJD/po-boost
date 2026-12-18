// End-to-end test of a service that moves to another site (1.89.1, docs/companion.md): two mock trackers on two ports,
// its former site and its new one, both serving the organization's new settings (its new address and name, the same id,
// paths and companion block). The settings first read from a link on the former site; the move then shown by Check for
// updates and by the service's own "Send settings" (its address in red, its name, the link said to follow it), applied
// once: the browser asked for the new site, the page script there only, the link and the companion moved too, what PO
// Boost keeps for the service (its confirmed options, its results waiting) kept by its id. At the new site afterwards:
// its options, Check for updates, a plan received and its results sent, the results kept before, a snapshot, a PO's
// figures and its page, the budget lines' tree; nothing more asked of the former site. Against the local Talentia mock
// (signed in), in Chrome for Testing; made-up POs dated from today.
// Run: node --test --test-concurrency=1 tests/e2e/services-move.e2e.test.mjs   (from po-boost/dev).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { startMockTracker } from '../../mock-tracker/server.mjs';
import { openPoBoost, localDay, localMonth, until, planGeneratedAt } from '../helpers/e2e.mjs';

const CO = '999001';
const SUP = 'SUP-TEST-1';
const YEAR = new Date().getFullYear();
const SETTINGS_PATH = '/po-boost/organization.json';

let mock;
let former;
let moved;
let context;
let app;
let extId;
let closeBrowser;
let page = null;
let formerPage = null;
const scriptErrors = [];

const now = new Date();
const today = localDay(now);
const month = localMonth(now);
const lastDay = localDay(new Date(now.getFullYear(), now.getMonth() + 1, 0));
const lastMonthDay = localDay(new Date(now.getFullYear(), now.getMonth(), 0));
const approved = (n, fields) => ({ numeroEngagement: n, libelle: `Moved ${n}`, statusEngagement: '2', fkFournisseur: SUP, raisonSocialeTiers: 'ACME', dateEngagement: lastMonthDay, ...fields });
const ORDERS = [
  approved('97711', { montantEngage: 16000, lines: [{ libelle: 'Engineer - days', quantite: 20, prixUnitaire: 800, fkUniteOeuvre: 'J' }] }),
  approved('97712', { montantEngage: 9000, lines: [{ libelle: 'Analyst - days', quantite: 10, prixUnitaire: 900, fkUniteOeuvre: 'J' }] }),
];
const lineOf = (po) => String(mock.state.orders.find((o) => o.raw.numeroEngagement === po).lines[0].id);
const plan = (po, quantity) => ({
  schema: 'companion.receipt-plan', version: 1, month, generatedAt: planGeneratedAt(), closesOn: lastDay,
  items: [{ ref: `rp_${po}`, revision: 1, status: 'approved', company: CO, poNumber: po, lineId: lineOf(po), unit: 'day', quantity, lineReceivedAtPlan: 0 }],
});
const PO_INFO = () => ({ po: '97711', company: CO, unit: 'day', lang: 'en', ordered: 20, validated: 3, received: 0, toReceive: 3, rows: [], notes: [] });
const days = (ordered, consumed, validated, received) => ({ ordered, consumed, validated, received });
const TREE = () => ({
  fiscalYear: YEAR,
  budgetLines: [{
    code: 'BUD-TEST-1', fiscalYear: YEAR, label: 'Test budget line', days: days(20, 3, 3, 0), resourceCount: 1, issues: [],
    projects: [{ code: 'PRJ-TEST', label: 'Test project', kind: 'project', status: 'running', days: days(20, 3, 3, 0), resourceCount: 1, issues: [], orders: [] }],
  }],
});

// The organization's settings with the service at `tracker`'s site, named `name`: the same id, paths and companion block.
const settingsAt = (tracker, name, revision) => mockOrganization(mock.url, {
  revision,
  services: [{
    id: 'example-tracker', name, origin: tracker.origin, manifest: '/api/po-boost/manifest', channel: 'companion/1', auth: 'session',
    features: { receivePlan: 'allow', sendReceipts: 'allow', sendSnapshot: 'allow', settingsRefresh: 'allow', pageHandoff: 'allow', hierarchy: 'allow' },
    scope: { companies: [], suppliers: [SUP] },
  }],
  companion: { protocol: 1, name, url: tracker.origin, apiBase: '/api/po-boost/v1', features: { fileExchange: true }, scope: { companies: [], suppliers: [SUP] } },
});

const inApp = (fn, arg) => app.evaluate(fn, arg);
const tabAt = async (origin) => (await inApp((o) => chrome.tabs.query({ url: `${o}/*` }), origin))[0]?.id ?? null;
const stored = () => inApp(() => chrome.storage.local.get(['orgSettings', 'orgLayers', 'serviceOutbox', 'serviceManifests']));
const host = (tracker) => new URL(tracker.origin).host;
const apiCalls = (tracker) => tracker.state.calls.filter((c) => c.path.startsWith('/api/'));

async function openTracker(tracker, to = '/po-boost') {
  const p = await context.newPage();
  p.on('pageerror', (err) => scriptErrors.push(`tracker pageerror: ${err.message}`));
  await p.goto(`${tracker.origin}/sign-in?to=${encodeURIComponent(to)}`);
  await p.waitForFunction(() => !!document.body.dataset.poBoost, null, { timeout: 15000 });
  return p;
}
async function popup(tabId) {
  const p = await context.newPage();
  p.on('pageerror', (err) => scriptErrors.push(`popup pageerror: ${err.message}`));
  await p.setViewportSize({ width: 340, height: 600 });
  await p.goto(`chrome-extension://${extId}/popup.html?tab=${tabId}`);
  await p.waitForFunction(() => document.querySelector('[data-testid="pp-state"]')?.dataset.state && document.querySelector('[data-testid="pp-state"]').dataset.state !== 'checking', null, { timeout: 15000 });
  return p;
}
async function ready() {
  await app.waitForLoadState('load');
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
}
async function orgCard() {
  await app.bringToFront();
  await app.goto(`chrome-extension://${extId}/app.html#settings?tab=org`);
  const card = app.getByTestId('org-card');
  await card.waitFor({ timeout: 20000 });
  return card;
}
async function closeModals() {
  const tops = app.locator('.modal-backdrop > .modal > .modal-head [data-testid="modal-close"]');
  for (let n = await tops.count(); n > 0; n = await tops.count()) {
    await tops.nth(n - 1).click();
    await until(async () => (await tops.count()) < n, { what: 'a window closed' });
  }
}
// What the review says of the move: the service's address in red, its name changed, the settings link following it.
async function checkReview(review) {
  assert.match(await review.getByTestId('setup-sensitive').innerText(), /1 sensitive change/);
  const origin = review.locator('[data-testid="svc-change"][data-field="origin"]');
  assert.equal(await origin.getAttribute('data-sensitive'), 'true');
  assert.match(await origin.innerText(), new RegExp(host(moved).replace('.', '\\.')));
  assert.equal(await review.locator('[data-testid="svc-change"][data-field="name"]').count(), 1);
  assert.equal(await review.getByTestId('setup-moved-link').innerText(),
    `New tracker moved to another site: the settings link ${former.origin}${SETTINGS_PATH} will be read from ${moved.origin}${SETTINGS_PATH}.`);
  assert.match(await review.getByTestId('setup-s-services').innerText(), new RegExp(`^New tracker \\(${host(moved)}\\)$`));
  assert.match(await review.getByTestId('setup-s-sources').innerText(), new RegExp(`1\\. Base: link ${moved.origin}${SETTINGS_PATH} · `));
}

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS });
  former = await startMockTracker({ port: 0, name: 'Example tracker' });
  // The same service at its new site: its manifest as it was (its provider's name too; only the organization's name for it changes).
  moved = await startMockTracker({ port: 0, name: 'Example tracker' });
  for (const t of [former, moved]) {
    t.setScenario({ poInfo: { [`${CO}|97711`]: PO_INFO() }, hierarchy: (fy) => (fy === YEAR ? TREE() : null) });
    t.setPlan(plan('97711', 3));
  }
  former.setSettings(settingsAt(former, 'Example tracker', 7));
  ({ app, context, extId, close: closeBrowser } = await openPoBoost({
    name: 'services-move', build: { base: mock.url, org: settingsAt(former, 'Example tracker', 7) }, errors: scriptErrors,
    // PO Boost's pages may read the settings link on the trackers' sites (in a release: any https site).
    adjust: async (dir) => {
      const file = path.join(dir, 'manifest.json');
      const m = JSON.parse(await readFile(file, 'utf8'));
      m.content_security_policy.extension_pages = m.content_security_policy.extension_pages.replace(/connect-src ([^;]+)/, `connect-src $1 ${former.origin} ${moved.origin}`);
      await writeFile(file, JSON.stringify(m, null, 2));
    },
  }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await ready();
  // Its options confirmed at its former site.
  formerPage = await openTracker(former);
  const p = await popup(await tabAt(former.origin));
  await p.getByTestId('pp-review-options').click();
  const review = app.getByTestId('svc-manifest-review');
  await review.waitFor({ timeout: 15000 });
  await review.getByTestId('svc-m-apply').click();
  await review.waitFor({ state: 'detached' });
  await p.close();
});

after(async () => {
  await closeBrowser?.();
  for (const t of [former, moved]) await t?.close();
  await mock?.close();
});

test('before the move: the settings read from a link on the service\'s site; a result waiting for it', async () => {
  const card = await orgCard();
  await card.getByTestId('org-change').click();
  const setup = app.getByTestId('setup');
  await setup.getByTestId('setup-action-replace').click();
  await setup.getByTestId('setup-choice-org').click();
  await setup.getByTestId('setup-how-url').click();
  await setup.getByTestId('setup-url').fill(`${former.origin}${SETTINGS_PATH}`);
  await setup.getByTestId('setup-next').click();
  const review = setup.getByTestId('setup-review');
  await review.waitFor({ timeout: 20000 });
  await review.getByTestId('setup-same').waitFor();
  const loaded = app.waitForEvent('load');
  await review.getByTestId('setup-use').click();
  await loaded;
  await ready();
  const s = await stored();
  assert.deepEqual(s.orgLayers.map((l) => [l.source.kind, l.source.url]), [['link', `${former.origin}${SETTINGS_PATH}`]]);
  assert.ok(s.serviceManifests['example-tracker'], 'its options confirmed, by its id');
  // A result kept for it (its tab closed when it was made), sent once it is reached.
  await inApp((entry) => chrome.storage.local.set({ serviceOutbox: [entry] }), {
    key: 'k-move-1', service: 'example-tracker', kind: 'receipt', status: 'waiting', at: Date.now(),
    body: { schema: 'companion.receipt', version: 1, company: CO, poNumber: '97712', talentiaReceiptNo: '1', date: today, lines: [{ lineId: '1', unit: 'day', quantity: 1, planRef: 'rp_97712', planRevision: 1 }], outcome: 'received', reason: null, talentiaUser: 'jdoe', verified: true },
  });
  assert.deepEqual(scriptErrors, []);
});

test('the move: shown by Check for updates and by the service\'s own button (its address in red, its name, the link following it); applied once, the new site asked for', async () => {
  former.setSettings(settingsAt(moved, 'New tracker', 8));
  moved.setSettings(settingsAt(moved, 'New tracker', 8));
  // Check for updates: the link read on the former site; kept as they are this time.
  let card = await orgCard();
  await card.getByTestId('org-check-updates').click();
  let setup = app.getByTestId('setup');
  await checkReview(setup.getByTestId('setup-review'));
  await setup.getByTestId('setup-keep').click();
  await setup.waitFor({ state: 'detached' });
  assert.equal((await stored()).orgSettings.services[0].origin, former.origin, 'nothing changed');

  // The service's own "Send settings to PO Boost", on its former site.
  await formerPage.bringToFront();
  await formerPage.evaluate(() => { document.body.dataset.result = ''; });
  await formerPage.getByTestId('trk-send-settings').click();
  setup = app.getByTestId('setup');
  const review = setup.getByTestId('setup-review');
  await review.waitFor({ timeout: 20000 });
  await checkReview(review);
  // The browser of a release asks for the new site (a development build already allows this computer's addresses).
  await inApp((origin) => {
    const contains = chrome.permissions.contains.bind(chrome.permissions);
    chrome.permissions.contains = (q) => (q?.origins?.some((o) => o.startsWith(origin)) ? Promise.resolve(false) : contains(q));
  }, moved.origin);
  await review.getByTestId('setup-use').click();
  const step = app.getByTestId('setup-connect');
  await step.waitFor({ timeout: 20000 });
  assert.match(await step.innerText(), new RegExp(`Connect New tracker\\?[\\s\\S]*through its own site \\(${host(moved).replace('.', '\\.')}\\)`));
  assert.equal(await app.getByTestId('setup-connect-allow').innerText(), `Allow PO Boost on ${host(moved)}`);
  // The former site's page told the settings were applied.
  await formerPage.waitForFunction(() => document.body.dataset.result === 'done:Settings applied', null, { timeout: 20000 });
  const loaded = app.waitForEvent('load');
  await app.getByTestId('setup-connect-allow').click();
  await loaded;
  await ready();

  const s = await stored();
  assert.equal(s.orgSettings.revision, 8);
  assert.equal(s.orgSettings.services[0].origin, moved.origin);
  assert.equal(s.orgSettings.services[0].name.en ?? s.orgSettings.services[0].name, 'New tracker');
  assert.equal(s.orgSettings.companion.url, moved.origin);
  assert.deepEqual(s.orgLayers.map((l) => [l.source.kind, l.source.url, l.source.label, l.source.service || '']), [
    ['link', `${moved.origin}${SETTINGS_PATH}`, host(moved), ''], ['service', SETTINGS_PATH, s.orgLayers[1].source.label, 'example-tracker'],
  ]);
  assert.equal(JSON.stringify(s.orgSettings).includes(former.origin), false, 'the former site named nowhere in the settings');
  assert.ok(s.serviceManifests['example-tracker'], 'its confirmed options kept, by its id');
  assert.deepEqual(s.serviceOutbox.map((e) => [e.key, e.service, e.status]), [['k-move-1', 'example-tracker', 'waiting']]);
  // The page script at the new site only; none, and no popup, on the former site's tab.
  await until(async () => JSON.stringify((await inApp(() => chrome.scripting.getRegisteredContentScripts())).map((x) => x.matches)) === JSON.stringify([[`${moved.origin}/*`]]),
    { what: 'the page script registered for the new site' });
  assert.equal(await inApp((id) => chrome.action.getPopup({ tabId: id }), await tabAt(former.origin)), '');
  await formerPage.reload();
  await formerPage.getByTestId('trk-setup').waitFor({ state: 'visible', timeout: 10000 });
  assert.equal(await formerPage.evaluate(() => document.body.dataset.poBoost || ''), '');
  // Its card: the new name and site.
  card = await orgCard();
  const svc = app.locator('[data-testid="service"][data-id="example-tracker"]');
  await svc.waitFor();
  assert.match(await svc.innerText(), /New tracker/);
  assert.match(await svc.innerText(), new RegExp(host(moved).replace('.', '\\.')));
  assert.deepEqual(scriptErrors, []);
});

test('at its new site: its options, Check for updates, a plan received and its results sent, those kept before, a snapshot, a PO\'s figures and page, the tree; nothing asked of the former site', async () => {
  const formerCalls = apiCalls(former).length;
  const formerSettingsReads = former.callsTo(SETTINGS_PATH).length;
  page = await openTracker(moved);
  const tabId = await tabAt(moved.origin);
  await until(async () => String(await inApp((id) => chrome.action.getPopup({ tabId: id }), tabId)).endsWith('/popup.html'), { what: 'popup set on the new site\'s tab' });
  const p = await popup(tabId);
  assert.equal(await p.getByTestId('pp-state').getAttribute('data-state'), 'signedIn');
  assert.equal(await p.getByTestId('pp-review-options').count(), 0, 'its options still confirmed');
  await p.close();

  // Check for updates: the link and the service's own settings, both read at the new site.
  const reads = moved.callsTo(SETTINGS_PATH).length;
  const card = await orgCard();
  await card.getByTestId('org-check-updates').click();
  await app.locator('.toasts .toast', { hasText: 'The settings are up to date.' }).waitFor({ timeout: 20000 });
  assert.equal(moved.callsTo(SETTINGS_PATH).length, reads + 2);

  // The results kept before the move: sent to the new site.
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('svc-outbox-banner').getByTestId('svc-outbox-open').click();
  const ob = app.getByTestId('svc-outbox');
  await ob.getByTestId('svc-ob-send').click();
  await until(() => moved.callsTo('/api/po-boost/receipts').some((c) => c.method === 'POST'), { what: 'the kept result sent to the new site' });
  await ob.getByTestId('svc-ob-done').waitFor({ timeout: 20000 });
  await ob.getByTestId('svc-ob-close').click();

  // A plan offered at the new site: reviewed, received, its results sent there.
  const posted = () => moved.callsTo('/api/po-boost/receipts').filter((c) => c.method === 'POST').length;
  const sent = posted();
  await page.bringToFront();
  await page.getByTestId('trk-send-plan').click();
  const rv = app.getByTestId('review-dialog');
  await rv.getByTestId('rv-review').waitFor({ timeout: 60000 });
  await rv.getByTestId('rv-review').click();
  await rv.getByTestId('rv-receive').click();
  await app.getByTestId('confirm-ok').click();
  await rv.getByTestId('rv-sent').waitFor({ timeout: 60000 });
  assert.equal(await rv.getByTestId('rv-sent').getAttribute('data-state'), 'sent');
  await rv.getByTestId('rv-done-close').click();
  assert.equal(posted(), sent + 1);

  // A snapshot: checked there, then discarded.
  await page.bringToFront();
  await page.getByTestId('trk-send-snapshot').click();
  const cx = app.getByTestId('cx-dialog');
  await cx.getByTestId('cx-start').click({ timeout: 60000 });
  await cx.getByTestId('svc-snap-what').waitFor({ timeout: 60000 });
  await cx.getByTestId('svc-snap-send').click();
  await cx.getByTestId('svc-snap-report').waitFor();
  await cx.getByTestId('svc-snap-discard').click();
  await cx.getByTestId('svc-snap-discarded').waitFor();
  await cx.getByTestId('svc-snap-close').click();
  assert.ok(moved.callsTo('/api/talentia/snapshots').some((c) => c.method === 'POST'));

  // A PO's figures, and its page at the new site.
  await app.bringToFront();
  await closeModals();
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('talentia-table').locator('tr[data-po="97711"]').getByTestId('po-open').click({ timeout: 30000 });
  const pd = app.getByTestId('po-details');
  const box = pd.getByTestId('svc-po');
  await until(async () => (await box.getAttribute('data-state')) === 'ok', { what: 'the PO\'s figures read', timeout: 20000 });
  assert.match(await box.innerText(), /From New tracker/);
  assert.ok(moved.callsTo('/api/po-boost/po-info').length > 0);
  const opened = context.waitForEvent('page');
  await box.getByTestId('svc-po-open').click();
  const site = await opened;
  await site.waitForLoadState('domcontentloaded');
  assert.ok(site.url().startsWith(`${moved.origin}/`), site.url());
  await site.close();
  await closeModals();

  // The budget lines' tree, read at the new site.
  await app.getByTestId('nav-budgets').click();
  const budgets = app.getByTestId('budgets');
  await budgets.getByTestId('bl-tab-hierarchy').click({ timeout: 20000 });
  const hy = budgets.getByTestId('hy');
  await until(async () => (await hy.getAttribute('data-state')) === 'ok', { what: 'the tree read', timeout: 20000 });
  assert.match(await hy.innerText(), /From New tracker/);
  assert.ok(moved.callsTo('/api/po-boost/hierarchy').length > 0);

  assert.equal(apiCalls(former).length, formerCalls, 'nothing asked of the former site');
  assert.equal(former.callsTo(SETTINGS_PATH).length, formerSettingsReads);
  assert.deepEqual(scriptErrors, []);
});
