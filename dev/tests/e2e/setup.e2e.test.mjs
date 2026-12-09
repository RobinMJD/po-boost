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

test('first start without organization settings: the setup asks for them, says what is wrong, shows them, then PO Boost starts with them', async () => {
  const setup = app.getByTestId('setup');
  await setup.waitFor();
  assert.equal(await app.locator('.app').isVisible(), false, 'nothing else before the settings');
  // Nothing closes it but settings.
  await pressHandled(app, 'Escape');
  assert.equal(await setup.count(), 1);
  assert.equal(await setup.getByTestId('modal-close').isVisible(), false);
  assert.deepEqual(await setup.locator('[data-choice]').evaluateAll((els) => els.map((e) => e.dataset.choice)), ['file', 'url', 'manual', 'demo']);
  // In French, then English again.
  await setup.getByTestId('setup-lang-fr').click();
  await setup.getByText('Configurer PO Boost').waitFor();
  await setup.getByTestId('setup-lang-en').click();
  await setup.getByText('Set up PO Boost').waitFor();
  await shot('90-setup');

  // A file that is not settings: said, nothing used.
  await setup.getByTestId('setup-file-input').setInputFiles({ name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{oops') });
  assert.match(await setup.getByTestId('setup-problems').innerText(), /This file is not readable JSON\./);
  await setup.getByTestId('setup-file-input').setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from('{"talentia":{"url":"ftp://x"}}') });
  // The file is read after it is chosen: the first one's problem shows until then.
  await setup.getByTestId('setup-problems').filter({ hasText: /address is missing/ }).waitFor();
  assert.match(await setup.getByTestId('setup-problems').innerText(), /Talentia Finance’s address is missing[\s\S]*sign-in name is missing/);

  // Typed in: a sign-in link pasted gives the sign-in name too; shown before used, with a warning for a host that is not
  // Talentia's cloud.
  await setup.getByTestId('setup-manual').click();
  await setup.getByTestId('setup-f-talentia').fill(`${mock.url}/talentiaAuth/sso/acme/login?url=x`);
  assert.equal(await setup.getByTestId('setup-f-signin').inputValue(), 'acme');
  await setup.getByTestId('setup-check').click();
  const review = setup.getByTestId('setup-review');
  await review.waitFor();
  assert.equal(await review.getByTestId('setup-r-talentia').innerText(), mock.url);
  assert.equal(await review.getByTestId('setup-r-signin').innerText(), 'acme');
  assert.equal(await review.getByTestId('setup-r-vdoc').innerText(), 'Not used (no approvals)');
  assert.match(await review.getByTestId('setup-r-source').innerText(), /^addresses typed in · /);
  assert.match(await review.getByTestId('setup-warning').innerText(), /is not a Talentia cloud address/);
  await setup.getByTestId('setup-back').click();

  // The organization's settings file: its addresses, VDoc and where it came from; then PO Boost starts with them.
  const settings = mockOrganization(mock.url);
  await setup.getByTestId('setup-file-input').setInputFiles({ name: 'acme.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(settings)) });
  await review.waitFor();
  assert.equal(await review.getByTestId('setup-r-name').innerText(), 'ACME (mock)');
  assert.equal(await review.getByTestId('setup-r-vdoc').innerText(), mock.url);
  assert.match(await review.getByTestId('setup-r-source').innerText(), /^the file acme\.json · /);
  await shot('91-setup-review');
  await review.getByTestId('setup-use').click();
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.textContent.includes('Connected'), null, { timeout: 30000 });
  assert.deepEqual(scriptErrors, []);
});

test('Settings & help shows the organization settings, exports them for colleagues, and changes them through the setup', async () => {
  await app.goto(`chrome-extension://${extId}/app.html#settings`);
  const card = app.getByTestId('org-card');
  await card.waitFor();
  assert.equal(await card.getByTestId('org-talentia').innerText(), mock.url);
  assert.equal(await card.getByTestId('org-signin').innerText(), 'acme');
  assert.match(await card.getByTestId('org-source').innerText(), /^the file acme\.json · /);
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

test('another Talentia, the demo in between: what PO Boost kept of the first one (owners read, names) is cleared', async () => {
  const kept = () => app.evaluate(() => chrome.storage.local.get(['poOwnerCache', 'peopleRead', 'orgDataOrigin']));
  await app.evaluate(() => chrome.storage.local.set({ poOwnerCache: { '100001|1': { record: null, readAt: 1 } }, peopleRead: { x: { tried: 1 } } }));
  const change = async () => {
    await app.goto(`chrome-extension://${extId}/app.html#settings`);
    await app.getByTestId('org-card').waitFor();
    // The demo asks for its view first.
    if (await app.getByTestId('welcome').waitFor({ timeout: 1500 }).then(() => true, () => false)) await app.getByTestId('welcome-advanced').click();
    await app.getByTestId('org-change').click();
    return app.getByTestId('setup');
  };
  // To the demo: nothing of the organization's is cleared, its address remembered.
  let setup = await change();
  await setup.getByTestId('setup-demo').click();
  await setup.getByTestId('setup-review').waitFor();
  await Promise.all([app.waitForEvent('load'), setup.getByTestId('setup-use').click()]);
  let now = await kept();
  assert.deepEqual([!!now.poOwnerCache, !!now.peopleRead, now.orgDataOrigin], [true, true, mock.url]);
  // From the demo to another Talentia: cleared.
  setup = await change();
  await setup.getByTestId('setup-manual').click();
  const other = mock.url.replace('127.0.0.1', 'localhost');
  await setup.getByTestId('setup-f-talentia').fill(`${other}/talentiaAuth/sso/acme/login?url=x`);
  await setup.getByTestId('setup-check').click();
  await setup.getByTestId('setup-review').waitFor();
  await Promise.all([app.waitForEvent('load'), setup.getByTestId('setup-use').click()]);
  now = await kept();
  assert.deepEqual([!!now.poOwnerCache, !!now.peopleRead, now.orgDataOrigin], [false, false, other]);
});
