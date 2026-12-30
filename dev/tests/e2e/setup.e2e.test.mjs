// End-to-end test of the setup (1.64): a PO Boost without organization settings asks for them at first start (the
// configuration link, else a file, copied text or the addresses typed in; or the demo), shows them before using them, then
// starts with them; Settings & help shows them, exports them for colleagues and changes them. Against the local Talentia
// mock, in Chrome for Testing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { openPoBoost, pressHandled, otherWays, pasteSettings } from '../helpers/e2e.mjs';

let mock;
let app;
let extId;
let closeBrowser;
const scriptErrors = [];
const shots = process.env.E2E_SHOTS;
const shot = async (name) => { if (shots) await app.screenshot({ path: path.join(shots, `${name}.png`) }); };
// A made-up service's settings, added on top (1.74).
// Settings applied (Apply / Start): PO Boost starts again; a service they add that works through its site is first offered
// its connection (1.75), Later here (the browser's prompt cannot be answered in the test).
async function applyAndLoad(button, { connect = null } = {}) {
  const loaded = app.waitForEvent('load');
  await button.click();
  const step = app.getByTestId('setup-connect');
  const which = await Promise.race([loaded.then(() => 'loaded'), step.waitFor().then(() => 'connect', () => 'loaded')]);
  if (which === 'connect') {
    if (connect) await connect(step);
    await app.getByTestId('setup-connect-later').click();
  }
  await loaded;
}

const SERVICE = {
  id: 'example-tracker', name: { en: 'Example tracker', fr: 'Suivi exemple' }, origin: 'https://tracker.example.com', manifest: '/po-boost/manifest.json',
  channel: 'companion/1', auth: 'session', features: { receivePlan: 'allow' }, scope: { companies: ['999001'], suppliers: ['F000001'] },
};

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  // As released: no organization settings in the build.
  ({ app, extId, close: closeBrowser } = await openPoBoost({ name: 'setup', build: { base: mock.url, org: null }, launch: { acceptDownloads: true }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('a link and key synced from the user\'s other computer are shown, never applied by themselves (1.99)', async () => {
  const setup = app.getByTestId('setup');
  await setup.waitFor();
  const item = { v: 1, url: 'https://settings.example.test/po-boost.json', keys: [], tenants: ['11111111-1111-4111-8111-111111111111'], talentia: 'https://acme.finance.talentiacloud.com', name: 'ACME', from: 'Edge · Windows', at: Date.UTC(2026, 11, 1, 9) };
  await app.evaluate((v) => chrome.storage.sync.set({ 'pbSync.link': v }), item);
  const card = setup.getByTestId('setup-synced');
  await card.waitFor();
  assert.match(await card.getByTestId('setup-synced-site').innerText(), /settings\.example\.test/);
  assert.match(await card.getByTestId('setup-synced-talentia').innerText(), /acme\.finance\.talentiacloud\.com/);
  assert.match(await card.innerText(), /ACME[\s\S]*Edge · Windows[\s\S]*2026-12-01/);
  assert.equal(await setup.getByTestId('setup-url').inputValue(), '', 'nothing read before the click');
  await shot('v199-setup-synced');
  await app.evaluate(() => chrome.storage.sync.remove('pbSync.link'));
  await card.waitFor({ state: 'detached' });
});

test('a synced link that served signed files gives nothing unsigned on a new computer (1.99)', async () => {
  const setup = app.getByTestId('setup');
  await setup.waitFor();
  // The account, its permission and the two answers, which a test browser cannot give.
  await app.evaluate(() => {
    Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => 'Chrome/139 Edg/139' });
    chrome.permissions.request = async () => true;
    chrome.permissions.contains = async () => true;
    chrome.identity = { getProfileUserInfo: async () => ({ email: 'someone@acme.example', id: '22222222-2222-4222-8222-222222222222' }) };
    const file = { format: 'po-boost-organization', version: 2, revision: 1, name: 'ACME', talentia: { url: 'https://acme.finance.talentiacloud.com', signInName: 'acme' } };
    const real = window.fetch.bind(window);
    window.fetch = async (url, init) => {
      if (String(url).startsWith('https://login.microsoftonline.com/')) return Response.json({ issuer: 'https://login.microsoftonline.com/11111111-1111-4111-8111-111111111111/v2.0' });
      return String(url).startsWith('https://settings.example.test/') ? Response.json(file) : real(url, init);
    };
  });
  const item = { v: 1, url: 'https://settings.example.test/po-boost.json', keys: [], signed: true, tenants: ['11111111-1111-4111-8111-111111111111'], talentia: 'https://acme.finance.talentiacloud.com', name: 'ACME', from: 'Edge · Windows', at: Date.UTC(2026, 11, 1, 9) };
  await app.evaluate((v) => chrome.storage.sync.set({ 'pbSync.link': v }), item);
  await setup.getByTestId('setup-synced-use').click();
  await setup.getByText('no longer encrypted and signed').waitFor();
  await app.evaluate(() => chrome.storage.sync.remove('pbSync.link'));
  await app.reload();
});

test('first start without organization settings: the link first, other ways below it, says what is wrong, shows them, then PO Boost starts with them', async () => {
  const setup = app.getByTestId('setup');
  await setup.waitFor();
  assert.equal(await app.locator('.app').isVisible(), false, 'nothing else before the settings');
  // Nothing closes it but settings.
  await pressHandled(app, 'Escape');
  assert.equal(await setup.count(), 1);
  assert.equal(await setup.getByTestId('modal-close').isVisible(), false);
  // Step 1 of 2: the link, with the focus; every other way folded.
  const stepsNow = () => setup.getByTestId('setup-steps').locator('li').evaluateAll((els) => els.map((e) => e.dataset.state));
  assert.deepEqual(await stepsNow(), ['current', 'todo']);
  assert.equal(await setup.locator('[aria-current="step"]').getAttribute('data-step'), '1');
  await app.waitForFunction(() => document.activeElement?.dataset.testid === 'setup-url');
  for (const id of ['setup-drop', 'setup-paste', 'setup-choice-myself']) assert.equal(await setup.getByTestId(id).isVisible(), false, id);
  // In French, then English again.
  await setup.getByTestId('setup-lang-fr').click();
  await setup.getByText('Configurer PO Boost').waitFor();
  await setup.getByText('Autres moyens').waitFor();
  await setup.getByTestId('setup-lang-en').click();
  await setup.getByText('Set up PO Boost').waitFor();
  await app.setViewportSize({ width: 1440, height: 1000 });
  await otherWays(setup);
  for (const id of ['setup-drop', 'setup-paste', 'setup-choice-myself']) assert.equal(await setup.getByTestId(id).isVisible(), true, id);
  await shot('v196-setup-1');

  // A file that is not settings: said, nothing used.
  await setup.getByTestId('setup-file-input').setInputFiles({ name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{oops') });
  assert.match(await setup.getByTestId('setup-problems').innerText(), /These are not PO Boost settings, or they are not complete\./);
  await setup.getByTestId('setup-file-input').setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from('{"talentia":{"url":"ftp://x"}}') });
  // The file is read after it is chosen: the first one's problem shows until then.
  await setup.getByTestId('setup-problems').filter({ hasText: /address is missing/ }).waitFor();
  assert.match(await setup.getByTestId('setup-problems').innerText(), /Talentia Finance’s address is missing[\s\S]*sign-in name is missing/);
  // A service's settings alone: to add on top, not to start from.
  const settings = mockOrganization(mock.url);
  const serviceOnly = { format: 'po-boost-organization', version: 2, services: [SERVICE] };
  await setup.getByTestId('setup-paste').fill(JSON.stringify(serviceOnly));
  await setup.getByTestId('setup-paste-next').click();
  await setup.getByTestId('setup-problems').filter({ hasText: /name no Talentia Finance/ }).waitFor();

  // Settings pasted: recognized by their name, their text never shown.
  await setup.getByTestId('setup-paste').fill(JSON.stringify(settings));
  await setup.getByTestId('setup-recognised').filter({ hasText: 'ACME (mock)' }).waitFor();
  assert.equal(await setup.getByTestId('setup-paste').inputValue(), '');

  // A link: one that answers 404 is said; the organization's, read.
  await setup.getByTestId('setup-url').fill(`${mock.url}/intranet/missing.json`);
  await setup.getByTestId('setup-next').click();
  await setup.getByTestId('setup-problems').filter({ hasText: /404/ }).waitFor();
  mock.serve('/intranet/po-boost/acme.json', JSON.stringify(settings));
  await setup.getByTestId('setup-url').fill(`${mock.url}/intranet/po-boost/acme.json`);
  await setup.getByTestId('setup-next').click();
  const review = setup.getByTestId('setup-review');
  await review.waitFor();
  assert.deepEqual(await stepsNow(), ['done', 'current']);
  await app.waitForFunction(() => document.activeElement?.textContent === 'What PO Boost will use');
  assert.equal(await review.getByTestId('setup-s-name').innerText(), 'ACME (mock)');
  assert.equal(await review.getByTestId('setup-s-talentia').innerText(), `${mock.url} · acme`);
  assert.equal(await review.getByTestId('setup-s-vdoc').innerText(), mock.url);
  assert.equal(await review.getByTestId('setup-s-services').innerText(), 'None');
  assert.match(await review.getByTestId('setup-r-source').textContent(), new RegExp(`^1\\. Base: link ${mock.url}/intranet/po-boost/acme\\.json · \\d{4}-\\d{2}-\\d{2}`));
  assert.equal(await review.getByTestId('setup-details').evaluate((e) => e.open), false, 'every value, folded');
  assert.match(await review.getByTestId('setup-protected').innerText(), /not encrypted/i);
  assert.match(await review.getByTestId('setup-on').innerText(), /Approvals in VDoc/);
  assert.equal(await review.getByTestId('setup-use').innerText(), 'Start');
  // Back: the link again; then typed in.
  await setup.getByTestId('setup-back').click();
  assert.equal(await setup.getByTestId('setup-url').inputValue(), `${mock.url}/intranet/po-boost/acme.json`);
  await (await otherWays(setup)).getByTestId('setup-choice-myself').click();
  assert.deepEqual(await stepsNow(), ['current', 'todo']);
  // Typed in: a sign-in link pasted gives the sign-in name too; shown before used, with a warning for a host that is not
  // Talentia's cloud.
  await setup.getByTestId('setup-f-talentia').fill(`${mock.url}/talentiaAuth/sso/acme/login?url=x`);
  assert.equal(await setup.getByTestId('setup-f-signin').inputValue(), 'acme');
  await setup.getByTestId('setup-next').click();
  await review.waitFor();
  assert.equal(await review.getByTestId('setup-r-talentia').textContent(), mock.url);
  assert.equal(await review.getByTestId('setup-r-signin').textContent(), 'acme');
  assert.equal(await review.getByTestId('setup-s-vdoc').innerText(), 'Not used (no approvals)');
  assert.match(await review.getByTestId('setup-r-source').textContent(), /^1\. Base: addresses typed in · \d{4}-/);
  assert.match(await review.getByTestId('setup-warning').innerText(), /is not a Talentia cloud address/);
  await setup.getByTestId('setup-back').click();
  await setup.getByTestId('setup-back').click();

  // The organization's settings file: its addresses, VDoc and where it came from; then PO Boost starts with them.
  await setup.getByTestId('setup-file-input').setInputFiles({ name: 'acme.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(settings)) });
  await review.waitFor();
  assert.equal(await review.getByTestId('setup-s-name').innerText(), 'ACME (mock)');
  assert.match(await review.getByTestId('setup-r-source').textContent(), /^1\. Base: file acme\.json · \d{4}-/);
  await shot('v196-setup-2-review');
  await review.getByTestId('setup-use').click();
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.textContent.includes('Connected'), null, { timeout: 30000 });
  assert.deepEqual(scriptErrors, []);
});

test('Settings & help shows the organization settings, exports them for colleagues, and changes them through the setup', async () => {
  await app.goto(`chrome-extension://${extId}/app.html#settings?tab=org`);
  const card = app.getByTestId('org-card');
  await card.waitFor();
  assert.equal(await card.getByTestId('org-talentia').innerText(), mock.url);
  assert.equal(await card.getByTestId('org-signin').innerText(), 'acme');
  assert.match(await card.getByTestId('org-source').innerText(), /^1\. Base: file acme\.json · \d{4}-\d{2}-\d{2}[\s\S]*A file does not update by itself/);
  const [download] = await Promise.all([app.waitForEvent('download'), card.getByTestId('org-export').click()]);
  assert.equal(download.suggestedFilename(), 'po-boost-organization.json');
  const exported = JSON.parse(await readFile(await download.path(), 'utf8'));
  const expected = mockOrganization(mock.url);
  assert.deepEqual([exported.format, exported.talentia, exported.vdoc.url, exported.vdoc.listBlock], [expected.format, expected.talentia, expected.vdoc.url, expected.vdoc.listBlock]);
  assert.equal(exported.source, undefined);
  // Changing them: the same setup, which can be closed this time.
  await card.getByTestId('org-change').click();
  const setup = app.getByTestId('setup');
  await setup.waitFor();
  assert.equal(await setup.getByTestId('modal-close').isVisible(), true);
  await app.keyboard.press('Escape');
  await setup.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});

test('settings added on top (1.74): a service\'s file, its review with the sensitive changes in red, Keep current, and Refresh now of a link', async () => {
  await app.goto(`chrome-extension://${extId}/app.html#settings?tab=org`);
  const card = app.getByTestId('org-card');
  await card.waitFor();
  assert.equal(await card.getByTestId('org-check-updates').count(), 0, 'no link to read again yet');
  const addOnTop = async () => {
    await card.getByTestId('org-change').click();
    const setup = app.getByTestId('setup');
    await setup.waitFor();
    return setup;
  };
  const file = (name, json) => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(json)) });
  const serviceFile = (extra = {}) => ({ format: 'po-boost-organization', version: 2, services: [{ ...SERVICE, ...extra }] });

  // A service's file alone, added: the review says what it adds, in red (it will be worked with), and what the settings are made of.
  let setup = await addOnTop();
  await setup.getByTestId('setup-file-input').setInputFiles(file('tracker.json', serviceFile()));
  let review = setup.getByTestId('setup-review');
  await review.waitFor();
  assert.equal(await review.getByTestId('setup-action-replace').count(), 0, 'only some parts: always on top');
  assert.equal(await review.getByTestId('setup-s-services').innerText(), 'Example tracker (tracker.example.com)');
  assert.match(await review.getByTestId('setup-r-sources').first().textContent(), /^1\. Base: file acme\.json · [\s\S]*2\. Added: file tracker\.json · /);
  assert.match(await review.getByTestId('setup-sensitive').innerText(), /1 sensitive change/);
  assert.equal(await review.getByTestId('setup-r-service-example-tracker').getAttribute('data-changed'), 'true');
  assert.equal(await review.getByTestId('setup-r-talentia').getAttribute('data-changed'), null, 'Talentia unchanged');
  assert.equal(await review.getByTestId('setup-use').innerText(), 'Apply');
  await shot('v196-add-review');
  let offered = false;
  await applyAndLoad(review.getByTestId('setup-use'), {
    connect: async (step) => {
      offered = true;
      assert.match(await step.innerText(), /Connect Example tracker\?[\s\S]*through its own site \(tracker\.example\.com\)/);
      assert.equal(await app.getByTestId('setup-connect-allow').innerText(), 'Allow PO Boost on tracker.example.com');
    },
  });
  assert.equal(offered, true, 'a service added: its connection offered at once (1.75)');
  await card.waitFor();
  assert.deepEqual(await card.getByTestId('org-source-item').evaluateAll((els) => els.map((e) => [e.dataset.id, e.dataset.kind])), [['base', 'file'], ['add-1', 'file']]);
  assert.match(await card.getByTestId('org-source-note').nth(1).innerText(), /A file does not update by itself/);
  assert.match(await card.locator('[data-testid="org-from"][data-section="services.example-tracker"]').innerText(), /from the file tracker\.json/);
  assert.match(await app.locator('[data-testid="svc-example-tracker-origin"] [data-testid="svc-source"]').innerText(), /the file tracker\.json/);

  // Its address changed in another file: sensitive, in red; Keep current changes nothing.
  setup = await addOnTop();
  await pasteSettings(setup, serviceFile({ origin: 'https://elsewhere.example.com' }));
  review = setup.getByTestId('setup-review');
  const origin = review.locator('[data-testid="svc-change"][data-field="origin"]');
  assert.equal(await origin.getAttribute('data-sensitive'), 'true');
  assert.match(await origin.getAttribute('class'), /sensitive/);
  assert.match(await origin.getAttribute('class'), /bad-text/);
  await review.getByTestId('setup-keep').click();
  await setup.waitFor({ state: 'detached' });
  const stored = () => app.evaluate(() => chrome.storage.local.get(['orgSettings', 'orgLayers']));
  assert.equal((await stored()).orgSettings.services[0].origin, 'https://tracker.example.com');

  // From a link: remembered, read again by Refresh now; a link that fails is named and keeps its last settings.
  mock.serve('/intranet/po-boost/tracker.json', JSON.stringify(serviceFile({ features: { receivePlan: 'allow', sendReceipts: 'allow' } })));
  setup = await addOnTop();
  await setup.getByTestId('setup-url').fill(`${mock.url}/intranet/po-boost/tracker.json`);
  await setup.getByTestId('setup-next').click();
  review = setup.getByTestId('setup-review');
  await review.waitFor();
  // The first file set nothing any more: the settings are made of the base and the link.
  assert.match(await review.getByTestId('setup-r-sources').first().textContent(), new RegExp(`^1\\. Base: file acme\\.json · [\\s\\S]*2\\. Added: link ${mock.url}/intranet/po-boost/tracker\\.json · `));
  await applyAndLoad(review.getByTestId('setup-use'));
  await card.waitFor();
  assert.deepEqual(await card.getByTestId('org-source-item').evaluateAll((els) => els.map((e) => e.dataset.kind)), ['file', 'link']);
  // The base is a file, a link adds to it: which part updates by itself, and which does not (1.98).
  assert.match(await card.getByTestId('org-links-note').innerText(), /^The settings from a link are checked every 6 hours/);
  assert.match(await card.getByTestId('org-no-link').innerText(), /^Only a part of your settings updates by itself.*Your base settings \(the file acme\.json\) do not/);
  assert.equal(await card.getByTestId('org-link-url').innerText(), `${mock.url}/intranet/po-boost/tracker.json`);
  assert.equal(await app.getByTestId('orgst-check').count(), 1, 'the settings card offers it too (1.95)');
  await card.getByTestId('org-check-updates').click();
  await app.locator('.toasts .toast', { hasText: 'The settings are up to date.' }).waitFor();
  mock.serve('/intranet/po-boost/tracker.json', JSON.stringify(serviceFile({ origin: 'https://tracker2.example.com' })));
  await card.getByTestId('org-check-updates').click();
  setup = app.getByTestId('setup');
  review = setup.getByTestId('setup-review');
  await review.waitFor();
  assert.equal(await review.locator('[data-testid="svc-change"][data-field="origin"]').getAttribute('data-sensitive'), 'true');
  assert.equal(await setup.getByTestId('setup-back').count(), 0, 'nothing to go back to');
  await applyAndLoad(review.getByTestId('setup-use'));
  await card.waitFor();
  assert.equal((await stored()).orgSettings.services[0].origin, 'https://tracker2.example.com');
  await card.scrollIntoViewIfNeeded();
  await shot('v196-org-card');
  mock.unserve('/intranet/po-boost/tracker.json');
  await card.getByTestId('org-check-updates').click();
  const failed = app.locator('.toasts .toast', { hasText: /could not be read again; its last settings are kept/ });
  await failed.waitFor();
  assert.match((await failed.innerText()).trim(), /^The link http/, 'a sentence starts with a capital');
  assert.match(await card.getByTestId('org-no-link').innerText(), /^Only a part/);
  assert.equal((await stored()).orgSettings.services[0].origin, 'https://tracker2.example.com');
  assert.deepEqual(scriptErrors, []);
});

test('a companion block and a service for the same tracker (1.74.1): one service everywhere, without the older sign-in details, all companies', async () => {
  await app.goto(`chrome-extension://${extId}/app.html#settings?tab=org`);
  const card = app.getByTestId('org-card');
  await card.waitFor();
  const at = 'https://tracker.example.com';
  const suppliers = Array.from({ length: 26 }, (_, i) => `SUP-TEST-${String(i).padStart(3, '0')}`);
  const legacy = { protocol: 1, name: 'Consumption tracker', url: at, apiBase: '/api/po-boost/v1', features: { fileExchange: true }, scope: { companies: [], suppliers } };
  // The organization's file, with its companion block: replaces all.
  await card.getByTestId('org-change').click();
  let setup = app.getByTestId('setup');
  await setup.getByTestId('setup-file-input').setInputFiles({ name: 'po-boost-organization-x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(mockOrganization(mock.url, { companion: legacy }))) });
  await setup.getByTestId('setup-review').waitFor();
  await setup.getByTestId('setup-action-replace').click();
  await applyAndLoad(setup.getByTestId('setup-use'));
  await card.waitFor();
  // Then the tracker's "Copy settings for PO Boost": its service and its companion block, added on top.
  const paste = {
    format: 'po-boost-organization', version: 2,
    services: [{ ...SERVICE, id: 'consumption-tracker', name: 'Consumption tracker', origin: at,
      features: { receivePlan: 'allow', sendSnapshot: 'allow', sendReceipts: 'allow', settingsRefresh: 'allow', pageHandoff: 'allow' }, scope: { companies: [], suppliers } }],
    companion: legacy,
  };
  await card.getByTestId('org-change').click();
  setup = app.getByTestId('setup');
  await pasteSettings(setup, paste);
  const review = setup.getByTestId('setup-review');
  await review.getByTestId('setup-details').locator('summary').first().click();
  // One service in the summary and the details: it replaces the companion, not added beside it.
  assert.equal(await review.getByTestId('setup-s-services').innerText(), 'Consumption tracker (tracker.example.com)');
  assert.equal(await review.locator('[data-testid^="setup-r-service-"][data-testid$="tracker"]').count(), 1);
  assert.match(await review.getByTestId('setup-r-service-replaces').innerText(), /Replaces Consumption tracker/);
  assert.equal(await review.getByTestId('setup-r-service-added').count(), 0);
  assert.equal(await review.getByTestId('setup-r-companion').count(), 0);
  assert.doesNotMatch(await review.innerText(), /\/api\/po-boost\/v1/);
  assert.match(await review.getByTestId('setup-r-source-line').nth(1).innerText(), /^2\. Added: pasted text · \d{4}-\d{2}-\d{2}$/);
  assert.equal(await review.getByTestId('setup-r-source-note').nth(1).innerText(), 'Pasted text does not update by itself.');
  await shot('v1741-add-review');
  await applyAndLoad(review.getByTestId('setup-use'));
  await card.waitFor();
  // The Organization card: one service, the session it uses, all companies; no companion section, no API path.
  assert.equal(await card.locator('[data-testid^="org-service-"][data-testid$="tracker"]').count(), 1);
  assert.equal(await card.getByTestId('org-companion').count(), 0);
  assert.doesNotMatch(await card.innerText(), /\/api\/po-boost\/v1/);
  assert.equal(await card.getByTestId('org-service-session').innerText(), 'Uses your session on this site');
  assert.equal(await card.getByTestId('org-service-scope-companies').innerText(), 'All your companies');
  assert.equal(await card.getByTestId('org-service-scope-suppliers').innerText(), '26 suppliers');
  assert.match(await card.getByTestId('org-service-scope-suppliers').getAttribute('title'), /^SUP-TEST-000, SUP-TEST-001/);
  const lines = await card.getByTestId('org-source-line').allInnerTexts();
  assert.match(lines[0], /^1\. Base: file po-boost-organization-x\.json · \d{4}-\d{2}-\d{2}$/);
  assert.match(lines[1], /^2\. Added: pasted text · \d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(await card.getByTestId('org-source-note').allInnerTexts(), ['A file does not update by itself.', 'Pasted text does not update by itself.']);
  await card.scrollIntoViewIfNeeded();
  await shot('v1741-settings-org');
  // The Services card: one service; the companion's file exchange said where it fills what the service does not name.
  const services = app.getByTestId('services-card');
  assert.deepEqual(await services.getByTestId('service').evaluateAll((els) => els.map((e) => e.dataset.id)), ['consumption-tracker']);
  assert.doesNotMatch(await services.innerText(), /\/api\/po-boost\/v1|manifest/i);
  assert.match(await services.getByTestId('svc-consumption-tracker-auth').innerText(), /Uses your session on this site/);
  assert.match(await services.getByTestId('svc-consumption-tracker-scope').innerText(), /All your companies · 26 suppliers/);
  await services.scrollIntoViewIfNeeded();
  await shot('v1741-services-one');
  // Exported as loaded: the service and the companion block (a round trip).
  const [download] = await Promise.all([app.waitForEvent('download'), card.getByTestId('org-export').click()]);
  const exported = JSON.parse(await readFile(await download.path(), 'utf8'));
  assert.deepEqual([exported.services.map((x) => x.id), exported.companion.url], [['consumption-tracker'], at]);
  assert.deepEqual(scriptErrors, []);
});

test('another Talentia, the demo in between: what PO Boost kept of the first one (owners read, names, what waits to be written) is cleared', async () => {
  const POS = ['poLinkCache', 'poLinkPending', 'poAttributeCache', 'poAttributeWaiting', 'vdocDocs', 'receiptLocks', 'poUnits'];
  const kept = () => app.evaluate((POS) => chrome.storage.local.get(['poOwnerCache', 'peopleRead', 'orgDataOrigin', ...POS]), POS);
  await app.evaluate(() => chrome.storage.local.set({ poOwnerCache: { '999001|1': { record: null, readAt: 1 } }, peopleRead: { x: { tried: 1 } } }));
  await app.evaluate((POS) => chrome.storage.local.set(Object.fromEntries(POS.map((k) => [k, { '999001|1': { at: Date.now(), readAt: Date.now() } }]))), POS);
  // "Delete all data", the browser's site permissions stood in for: the sites PO Boost gives back.
  const resetGivesBack = async () => {
    await app.goto(`chrome-extension://${extId}/app.html#settings?tab=data`);
    await app.getByTestId('data-reset').waitFor();
    if (await app.getByTestId('welcome').waitFor({ timeout: 1500 }).then(() => true, () => false)) await app.getByTestId('welcome-advanced').click();
    await app.evaluate(async () => {
      await chrome.storage.session.remove('givenBack');
      const manifest = chrome.runtime.getManifest();
      chrome.runtime.getManifest = () => ({ ...manifest, host_permissions: [] });
      const given = [];
      chrome.permissions.getAll = async () => ({ origins: ['https://kept.example.test/*', 'https://left.example.test/*'] });
      chrome.permissions.remove = async ({ origins }) => { given.push(...origins); await chrome.storage.session.set({ givenBack: given }); return true; };
    });
    await app.getByTestId('data-reset').click();
    await Promise.all([app.waitForEvent('load'), app.getByTestId('confirm-ok').click()]);
    return ((await app.evaluate(() => chrome.storage.session.get('givenBack'))).givenBack || []).sort();
  };
  const change = async () => {
    await app.goto(`chrome-extension://${extId}/app.html#settings?tab=org`);
    await app.getByTestId('org-card').waitFor();
    // The demo asks for its view first.
    if (await app.getByTestId('welcome').waitFor({ timeout: 1500 }).then(() => true, () => false)) await app.getByTestId('welcome-advanced').click();
    await app.getByTestId('org-change').click();
    return app.getByTestId('setup');
  };
  // To the demo: nothing of the organization's is cleared, its address remembered.
  // It takes the place of the organization's settings: asked first, and nothing changes until then.
  const inUse = () => app.evaluate(() => chrome.storage.local.get(['orgSettings', 'orgLayers', 'orgLinks']));
  // Read from a link, with its key, and with an addition of the user's.
  await app.evaluate(async (url) => {
    const { orgSettings, orgLayers, orgLinks } = await chrome.storage.local.get(['orgSettings', 'orgLayers', 'orgLinks']);
    const source = { ...orgLayers[0].source, kind: 'link', url, label: '' };
    await chrome.storage.local.set({
      orgSettings: { ...orgSettings, source: { ...orgSettings.source, kind: 'url', url }, sources: orgSettings.sources.map((s) => (s.role === 'base' ? source : s)) },
      orgLayers: [{ ...orgLayers[0], source }, ...orgLayers.slice(1)],
      orgLinks: { ...orgLinks, links: { [url]: { keys: ['made-up-key'], loadedAt: Date.now(), checkedAt: Date.now() } }, nextAt: Date.now() + 86400000 },
    });
  }, `${mock.url}/settings/org.json`);
  const before = await inUse();
  assert.equal(before.orgLayers.length, 2);
  let setup = await change();
  await setup.getByTestId('setup-choice-demo').click();
  await setup.getByTestId('setup-demo-replaces').filter({ hasText: /until you leave it[\s\S]*link and its key[\s\S]*are kept/ }).waitFor();
  assert.deepEqual(await inUse(), before);
  await setup.getByTestId('setup-keep').click();
  await setup.waitFor({ state: 'detached' });
  assert.deepEqual(await inUse(), before);
  await app.getByTestId('org-change').click();
  await setup.getByTestId('setup-choice-demo').click();
  await setup.getByTestId('setup-review').waitFor();
  await applyAndLoad(setup.getByTestId('setup-use'));
  let now = await kept();
  assert.deepEqual([!!now.poOwnerCache, !!now.peopleRead, now.orgDataOrigin], [true, true, mock.url]);
  assert.deepEqual(POS.map((k) => k in now), POS.map(() => true));
  // Delete all data in the demo: the sites of the settings kept for after it stay allowed, any other is given back.
  const held = await app.evaluate(async () => {
    const { orgBeforeDemo } = await chrome.storage.local.get('orgBeforeDemo');
    const https = structuredClone(orgBeforeDemo);
    https.orgSettings.talentia.url = 'https://kept.example.test';
    await chrome.storage.local.set({ orgBeforeDemo: https });
    return orgBeforeDemo;
  });
  assert.deepEqual(await resetGivesBack(), ['https://left.example.test/*']);
  await app.evaluate((orgBeforeDemo) => chrome.storage.local.set({ orgBeforeDemo }), held);
  // Left: the settings, the additions, the link and its key are as they were.
  setup = await change();
  assert.equal(await setup.getByTestId('setup-other').evaluate((e) => e.open), false);
  await applyAndLoad(setup.getByTestId('setup-return'));
  assert.deepEqual(await inUse(), before);
  assert.deepEqual(await app.evaluate(() => chrome.storage.local.get('orgBeforeDemo')), {});
  await app.getByTestId('org-change').click();
  await setup.getByTestId('setup-choice-demo').click();
  await setup.getByTestId('setup-review').waitFor();
  await applyAndLoad(setup.getByTestId('setup-use'));
  // From the demo to another Talentia: cleared.
  setup = await change();
  assert.equal(await setup.getByTestId('setup-choice-demo').count(), 0, 'in the demo already');
  await (await otherWays(setup)).getByTestId('setup-choice-myself').click();
  const other = mock.url.replace('127.0.0.1', 'localhost');
  await setup.getByTestId('setup-f-talentia').fill(`${other}/talentiaAuth/sso/acme/login?url=x`);
  await setup.getByTestId('setup-next').click();
  await setup.getByTestId('setup-review').waitFor();
  await applyAndLoad(setup.getByTestId('setup-use'));
  now = await kept();
  assert.deepEqual([!!now.poOwnerCache, !!now.peopleRead, now.orgDataOrigin], [false, false, other]);
  assert.deepEqual(await app.evaluate(() => chrome.storage.local.get('orgBeforeDemo')), {});
  assert.deepEqual(POS.map((k) => '999001|1' in (now[k] || {})), POS.map(() => false));
  // Delete all data: every site is given back, and what this tab remembered goes, though the setup page opens next.
  await app.evaluate(() => sessionStorage.setItem('orders.advanced', 'SAMPLE'));
  assert.deepEqual(await resetGivesBack(), ['https://kept.example.test/*', 'https://left.example.test/*']);
  await app.getByTestId('setup').waitFor();
  assert.equal(await app.evaluate(() => sessionStorage.getItem('orders.advanced')), null);
});
