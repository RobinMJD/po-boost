// End-to-end test of the setup (1.64): a PO Boost without organization settings asks for them at first start (a settings
// file, a link, the addresses typed in, or the demo), shows them before using them, then starts with them; Settings &
// help shows them, exports them for colleagues and changes them. Against the local Talentia mock, in Chrome for Testing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { openPoBoost, pressHandled } from '../helpers/e2e.mjs';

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

test('first start without organization settings: the guided setup, step by step, says what is wrong, shows them, then PO Boost starts with them', async () => {
  const setup = app.getByTestId('setup');
  await setup.waitFor();
  assert.equal(await app.locator('.app').isVisible(), false, 'nothing else before the settings');
  // Nothing closes it but settings.
  await pressHandled(app, 'Escape');
  assert.equal(await setup.count(), 1);
  assert.equal(await setup.getByTestId('modal-close').isVisible(), false);
  // Step 1 of 3: one question, three choices, the organization's recommended; the focus on the step's heading.
  const stepsNow = () => setup.getByTestId('setup-steps').locator('li').evaluateAll((els) => els.map((e) => e.dataset.state));
  assert.deepEqual(await stepsNow(), ['current', 'todo', 'todo']);
  assert.equal(await setup.locator('[aria-current="step"]').getAttribute('data-step'), '1');
  assert.deepEqual(await setup.locator('[data-choice]').evaluateAll((els) => els.map((e) => e.dataset.choice)), ['org', 'demo', 'myself']);
  assert.match(await setup.getByTestId('setup-choice-org').innerText(), /Recommended[\s\S]*My organization gave me settings/);
  await app.waitForFunction(() => document.activeElement?.dataset.testid === 'setup-step-title');
  assert.equal(await app.evaluate(() => document.activeElement.textContent), 'How do you want to start?');
  // In French, then English again.
  await setup.getByTestId('setup-lang-fr').click();
  await setup.getByText('Configurer PO Boost').waitFor();
  await setup.getByText('Essayer avec des données fictives').waitFor();
  await setup.getByTestId('setup-lang-en').click();
  await setup.getByText('Set up PO Boost').waitFor();
  await app.setViewportSize({ width: 1440, height: 1000 });
  await shot('v174-setup-1');

  // Next goes on with the recommended choice: step 2, one input at a time (a file first).
  await setup.getByTestId('setup-next').click();
  await app.waitForFunction(() => document.activeElement?.textContent === 'Where are your settings?');
  assert.deepEqual(await stepsNow(), ['done', 'current', 'todo']);
  assert.equal(await setup.getByTestId('setup-how-file').getAttribute('aria-pressed'), 'true');
  assert.equal(await setup.getByTestId('setup-url').count(), 0);
  await setup.getByTestId('setup-how-url').click();
  assert.equal(await setup.getByTestId('setup-drop').count(), 0);
  await setup.getByTestId('setup-url').waitFor();
  await setup.getByTestId('setup-how-paste').click();
  await setup.getByTestId('setup-paste').waitFor();
  await setup.getByTestId('setup-how-file').click();
  await shot('v174-setup-2-org');

  // A file that is not settings: said, nothing used.
  await setup.getByTestId('setup-file-input').setInputFiles({ name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{oops') });
  assert.match(await setup.getByTestId('setup-problems').innerText(), /This file is not readable JSON\./);
  await setup.getByTestId('setup-file-input').setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from('{"talentia":{"url":"ftp://x"}}') });
  // The file is read after it is chosen: the first one's problem shows until then.
  await setup.getByTestId('setup-problems').filter({ hasText: /address is missing/ }).waitFor();
  assert.match(await setup.getByTestId('setup-problems').innerText(), /Talentia Finance’s address is missing[\s\S]*sign-in name is missing/);
  // A service's settings alone: to add on top, not to start from.
  const settings = mockOrganization(mock.url);
  const serviceOnly = { format: 'po-boost-organization', version: 2, services: [SERVICE] };
  await setup.getByTestId('setup-how-paste').click();
  await setup.getByTestId('setup-paste').fill(JSON.stringify(serviceOnly));
  await setup.getByTestId('setup-next').click();
  await setup.getByTestId('setup-problems').filter({ hasText: /name no Talentia Finance/ }).waitFor();

  // A link: one that answers 404 is said; the organization's, read.
  await setup.getByTestId('setup-how-url').click();
  await setup.getByTestId('setup-url').fill(`${mock.url}/intranet/missing.json`);
  await setup.getByTestId('setup-next').click();
  await setup.getByTestId('setup-problems').filter({ hasText: /404/ }).waitFor();
  mock.serve('/intranet/po-boost/acme.json', JSON.stringify(settings));
  await setup.getByTestId('setup-url').fill(`${mock.url}/intranet/po-boost/acme.json`);
  await setup.getByTestId('setup-next').click();
  const review = setup.getByTestId('setup-review');
  await review.waitFor();
  assert.deepEqual(await stepsNow(), ['done', 'done', 'current']);
  await app.waitForFunction(() => document.activeElement?.textContent === 'What PO Boost will use');
  assert.equal(await review.getByTestId('setup-s-name').innerText(), 'ACME (mock)');
  assert.equal(await review.getByTestId('setup-s-talentia').innerText(), `${mock.url} · acme`);
  assert.equal(await review.getByTestId('setup-s-vdoc').innerText(), mock.url);
  assert.equal(await review.getByTestId('setup-s-services').innerText(), 'None');
  assert.match(await review.getByTestId('setup-r-source').textContent(), new RegExp(`^1\\. Base: link ${mock.url}/intranet/po-boost/acme\\.json · \\d{4}-\\d{2}-\\d{2}`));
  assert.equal(await review.getByTestId('setup-use').innerText(), 'Start');
  // Back: the same input again; then typed in, from step 1.
  await setup.getByTestId('setup-back').click();
  await setup.getByTestId('setup-url').waitFor();
  await setup.getByTestId('setup-back').click();
  await setup.getByTestId('setup-choice-myself').click();
  assert.deepEqual(await stepsNow(), ['done', 'current', 'todo']);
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
  await setup.getByTestId('setup-choice-org').click();
  await setup.getByTestId('setup-file-input').setInputFiles({ name: 'acme.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(settings)) });
  await review.waitFor();
  assert.equal(await review.getByTestId('setup-s-name').innerText(), 'ACME (mock)');
  assert.match(await review.getByTestId('setup-r-source').textContent(), /^1\. Base: file acme\.json · \d{4}-/);
  await shot('v174-setup-3-review');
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
  assert.match(await card.getByTestId('org-source').innerText(), /^1\. Base: file acme\.json · \d{4}-\d{2}-\d{2}[\s\S]*A file cannot be read again/);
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

test('settings added on top (1.74): a service\'s file, its review with the sensitive changes in red, Keep current, and Check for updates of a link', async () => {
  await app.goto(`chrome-extension://${extId}/app.html#settings?tab=org`);
  const card = app.getByTestId('org-card');
  await card.waitFor();
  assert.equal(await card.getByTestId('org-check-updates').count(), 0, 'no link to read again yet');
  const addOnTop = async () => {
    await card.getByTestId('org-change').click();
    const setup = app.getByTestId('setup');
    await setup.waitFor();
    // Step 1: add on top (the default) or replace all.
    assert.equal(await setup.getByTestId('setup-action-add').locator('input').isChecked(), true);
    await setup.getByTestId('setup-add-note').waitFor();
    await setup.getByTestId('setup-next').click();
    await app.waitForFunction(() => document.activeElement?.textContent === 'Settings to add on top');
    return setup;
  };
  const file = (name, json) => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(json)) });
  const serviceFile = (extra = {}) => ({ format: 'po-boost-organization', version: 2, services: [{ ...SERVICE, ...extra }] });

  // A service's file alone, added: the review says what it adds, in red (it will be worked with), and what the settings are made of.
  let setup = await addOnTop();
  await setup.getByTestId('setup-file-input').setInputFiles(file('tracker.json', serviceFile()));
  let review = setup.getByTestId('setup-review');
  await review.waitFor();
  assert.equal(await review.getByTestId('setup-s-services').innerText(), 'Example tracker (tracker.example.com)');
  assert.match(await review.getByTestId('setup-s-sources').innerText(), /^1\. Base: file acme\.json · [\s\S]*2\. Added: file tracker\.json · /);
  assert.match(await review.getByTestId('setup-sensitive').innerText(), /1 sensitive change/);
  assert.equal(await review.getByTestId('setup-r-service-example-tracker').getAttribute('data-changed'), 'true');
  assert.equal(await review.getByTestId('setup-r-talentia').getAttribute('data-changed'), null, 'Talentia unchanged');
  assert.equal(await review.getByTestId('setup-use').innerText(), 'Apply');
  await shot('v174-add-review');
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
  assert.match(await card.getByTestId('org-source-note').nth(1).innerText(), /A file cannot be read again/);
  assert.match(await card.locator('[data-testid="org-from"][data-section="services.example-tracker"]').innerText(), /from the file tracker\.json/);
  assert.match(await app.locator('[data-testid="svc-example-tracker-origin"] [data-testid="svc-source"]').innerText(), /the file tracker\.json/);

  // Its address changed in another file: sensitive, in red; Keep current changes nothing.
  setup = await addOnTop();
  await setup.getByTestId('setup-how-paste').click();
  await setup.getByTestId('setup-paste').fill(JSON.stringify(serviceFile({ origin: 'https://elsewhere.example.com' })));
  await setup.getByTestId('setup-next').click();
  review = setup.getByTestId('setup-review');
  await review.waitFor();
  const origin = review.locator('[data-testid="svc-change"][data-field="origin"]');
  assert.equal(await origin.getAttribute('data-sensitive'), 'true');
  assert.match(await origin.getAttribute('class'), /sensitive/);
  assert.match(await origin.getAttribute('class'), /bad-text/);
  await review.getByTestId('setup-keep').click();
  await setup.waitFor({ state: 'detached' });
  const stored = () => app.evaluate(() => chrome.storage.local.get(['orgSettings', 'orgLayers']));
  assert.equal((await stored()).orgSettings.services[0].origin, 'https://tracker.example.com');

  // From a link: remembered, read again by Check for updates; a link that fails is named and keeps its last settings.
  mock.serve('/intranet/po-boost/tracker.json', JSON.stringify(serviceFile({ features: { receivePlan: 'allow', sendReceipts: 'allow' } })));
  setup = await addOnTop();
  await setup.getByTestId('setup-how-url').click();
  await setup.getByTestId('setup-url').fill(`${mock.url}/intranet/po-boost/tracker.json`);
  await setup.getByTestId('setup-next').click();
  review = setup.getByTestId('setup-review');
  await review.waitFor();
  // The first file set nothing any more: the settings are made of the base and the link.
  assert.match(await review.getByTestId('setup-s-sources').innerText(), new RegExp(`^1\\. Base: file acme\\.json · [\\s\\S]*2\\. Added: link ${mock.url}/intranet/po-boost/tracker\\.json · `));
  await applyAndLoad(review.getByTestId('setup-use'));
  await card.waitFor();
  assert.deepEqual(await card.getByTestId('org-source-item').evaluateAll((els) => els.map((e) => e.dataset.kind)), ['file', 'link']);
  assert.match(await card.getByTestId('org-links-note').innerText(), /1 source is a link/);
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
  await shot('v174-org-card');
  mock.unserve('/intranet/po-boost/tracker.json');
  await card.getByTestId('org-check-updates').click();
  await app.locator('.toasts .toast', { hasText: /could not be read again; its last settings are kept/ }).waitFor();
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
  await setup.getByTestId('setup-action-replace').click();
  await setup.getByTestId('setup-choice-org').click();
  await setup.getByTestId('setup-file-input').setInputFiles({ name: 'po-boost-organization-x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(mockOrganization(mock.url, { companion: legacy }))) });
  await setup.getByTestId('setup-review').waitFor();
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
  await setup.getByTestId('setup-next').click();
  await setup.getByTestId('setup-how-paste').click();
  await setup.getByTestId('setup-paste').fill(JSON.stringify(paste));
  await setup.getByTestId('setup-next').click();
  const review = setup.getByTestId('setup-review');
  await review.waitFor();
  // One service in the summary and the details: it replaces the companion, not added beside it.
  assert.equal(await review.getByTestId('setup-s-services').innerText(), 'Consumption tracker (tracker.example.com)');
  assert.equal(await review.locator('[data-testid^="setup-r-service-"][data-testid$="tracker"]').count(), 1);
  assert.match(await review.getByTestId('setup-r-service-replaces').innerText(), /Replaces Consumption tracker/);
  assert.equal(await review.getByTestId('setup-r-service-added').count(), 0);
  assert.equal(await review.getByTestId('setup-r-companion').count(), 0);
  assert.doesNotMatch(await review.innerText(), /\/api\/po-boost\/v1/);
  assert.match(await review.getByTestId('setup-s-source-line').nth(1).innerText(), /^2\. Added: pasted text · \d{4}-\d{2}-\d{2}$/);
  assert.equal(await review.getByTestId('setup-s-source-note').nth(1).innerText(), 'Pasted text cannot be read again.');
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
  assert.deepEqual(await card.getByTestId('org-source-note').allInnerTexts(), ['A file cannot be read again: add it again to update.', 'Pasted text cannot be read again.']);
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

test('another Talentia, the demo in between: what PO Boost kept of the first one (owners read, names) is cleared', async () => {
  const kept = () => app.evaluate(() => chrome.storage.local.get(['poOwnerCache', 'peopleRead', 'orgDataOrigin']));
  await app.evaluate(() => chrome.storage.local.set({ poOwnerCache: { '999001|1': { record: null, readAt: 1 } }, peopleRead: { x: { tried: 1 } } }));
  const change = async () => {
    await app.goto(`chrome-extension://${extId}/app.html#settings?tab=org`);
    await app.getByTestId('org-card').waitFor();
    // The demo asks for its view first.
    if (await app.getByTestId('welcome').waitFor({ timeout: 1500 }).then(() => true, () => false)) await app.getByTestId('welcome-advanced').click();
    await app.getByTestId('org-change').click();
    return app.getByTestId('setup');
  };
  // To the demo: nothing of the organization's is cleared, its address remembered.
  let setup = await change();
  await setup.getByTestId('setup-action-replace').click();
  await setup.getByTestId('setup-choice-demo').click();
  await setup.getByTestId('setup-review').waitFor();
  await applyAndLoad(setup.getByTestId('setup-use'));
  let now = await kept();
  assert.deepEqual([!!now.poOwnerCache, !!now.peopleRead, now.orgDataOrigin], [true, true, mock.url]);
  // From the demo to another Talentia: cleared.
  setup = await change();
  await setup.getByTestId('setup-choice-myself').click();
  const other = mock.url.replace('127.0.0.1', 'localhost');
  await setup.getByTestId('setup-f-talentia').fill(`${other}/talentiaAuth/sso/acme/login?url=x`);
  await setup.getByTestId('setup-next').click();
  await setup.getByTestId('setup-review').waitFor();
  await applyAndLoad(setup.getByTestId('setup-use'));
  now = await kept();
  assert.deepEqual([!!now.poOwnerCache, !!now.peopleRead, now.orgDataOrigin], [false, false, other]);
});
