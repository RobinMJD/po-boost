// End-to-end test of the update popup (1.94): a newer version downloaded is offered on the open page, never over a dialog,
// asked again 10 minutes later for every tab; Update now waits for what is being sent in any tab, says what is not saved,
// and reloads, the same page coming back once restarted; a version not installed is said once. The browser's update calls
// are faked (a copy loaded unpacked has no store). Against the local mock.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { openPoBoost, until, pressHandled } from '../helpers/e2e.mjs';

let mock;
let context;
let app;
let extId;
let closeBrowser;
const scriptErrors = [];
const shots = process.env.E2E_SHOTS;
const shot = async (page, name) => {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) });
};

// The store's copy, as far as the page can tell, and its update calls counted.
const FAKE = `chrome.management.getSelf = async () => ({ installType: 'normal' });
chrome.runtime.requestUpdateCheck = async () => { window.__updateChecks = (window.__updateChecks || 0) + 1; return { status: 'throttled' }; };
chrome.runtime.reload = () => { window.__reloads = (window.__reloads || 0) + 1; };
`;
const fakeStore = async (dir) => {
  await writeFile(path.join(dir, 'e2e-fake-store.js'), FAKE);
  const boot = path.join(dir, 'boot.js');
  await writeFile(boot, `import './e2e-fake-store.js';\n${await readFile(boot, 'utf8')}`);
};

const ORDERS = [{ numeroEngagement: '95990', libelle: 'Made-up consulting', statusEngagement: '2', montantEngage: 12000, montantReception: 0 }];

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true, orders: ORDERS });
  ({ context, app, extId, close: closeBrowser } = await openPoBoost({ name: 'update', build: { base: mock.url }, errors: scriptErrors, adjust: fakeStore }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

const appUrl = (hash = '') => `chrome-extension://${extId}/app.html${hash}`;
const stored = (page, key) => page.evaluate(async (k) => (await chrome.storage.local.get(k))[k], key);
const keep = (page, values) => page.evaluate((v) => chrome.storage.local.set(v), values);
const popup = (page) => page.getByTestId('update-ready');
const status = (page) => page.getByTestId('update-status');
const connected = (page) => page.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
// Past the popup's look at what is kept (every 5 s).
const afterALook = () => new Promise((resolve) => setTimeout(resolve, 6000));
const pastSnooze = (page) => keep(page, { updateSnoozeUntil: Date.now() - 1 });

test('a downloaded version is offered once no dialog is open, and asked again 10 minutes later for every tab', async () => {
  await app.getByTestId('welcome-advanced').click({ timeout: 20000 });
  await connected(app);
  await until(() => app.evaluate(() => window.__updateChecks >= 1), { what: 'the store asked when the page opens' });
  assert.ok(await stored(app, 'updateCheckedAt'));
  const [worker] = context.serviceWorkers();
  assert.equal(await worker.evaluate(() => chrome.runtime.onUpdateAvailable.hasListeners()), true);

  await app.keyboard.press('Control+k');
  await app.locator('.modal.palette').waitFor();
  await keep(app, { updateWaiting: '9.9.9' });
  await afterALook();
  assert.equal(await popup(app).count(), 0, 'not over another dialog');
  await pressHandled(app, 'Escape');
  await popup(app).waitFor({ timeout: 10000 });
  assert.equal(await popup(app).locator('h2').innerText(), 'PO Boost 9.9.9 is ready');
  // The dialog takes the focus just after it is drawn.
  await until(() => app.evaluate(() => !!document.querySelector('.modal')?.contains(document.activeElement)), { what: 'the popup focused' });
  assert.equal(await app.evaluate(() => document.activeElement?.dataset.testid), 'update-later', 'a stray Enter only asks again');

  const second = await context.newPage();
  await second.goto(appUrl('#orders'));
  await popup(second).waitFor({ timeout: 20000 });
  await app.bringToFront();
  const asked = Date.now();
  await app.getByTestId('update-later').click();
  await popup(app).waitFor({ state: 'detached' });
  const snoozed = await stored(app, 'updateSnoozeUntil');
  assert.ok(snoozed >= asked + 10 * 60e3 && snoozed <= Date.now() + 10 * 60e3, 'ten minutes');
  // One answer for every tab, kept across a refresh.
  await popup(second).waitFor({ state: 'detached', timeout: 10000 });
  await second.reload();
  await connected(second);
  await afterALook();
  assert.equal(await popup(second).count(), 0);
  assert.equal(await popup(app).count(), 0);

  await pastSnooze(app);
  await popup(app).waitFor({ timeout: 10000 });
  await popup(second).waitFor({ timeout: 10000 });
  await second.close();

  // A version this one reached (installed meanwhile) is forgotten.
  const version = await app.evaluate(() => chrome.runtime.getManifest().version);
  await keep(app, { updateWaiting: version });
  await popup(app).waitFor({ state: 'detached', timeout: 10000 });
  await until(async () => (await stored(app, 'updateWaiting')) === undefined, { what: 'the reached version dropped' });
});

test('Update now waits for what is being sent in any tab and says what is not saved before reloading', async () => {
  await app.evaluate(() => chrome.storage.local.remove(['updateSnoozeUntil', 'updateFailed']));
  await keep(app, { updateWaiting: '9.9.9' });
  await popup(app).waitFor({ timeout: 10000 });
  const second = await context.newPage();
  await second.goto(appUrl('#orders'));
  await connected(second);
  await app.bringToFront();
  const now = app.getByTestId('update-now');

  for (const [busy, free] of [
    [() => { window.__poBoost.sending = true; }, () => { window.__poBoost.sending = false; }],
    [() => new Promise((taken) => navigator.locks.request('po-boost-send', () => { taken(); return new Promise((done) => { window.__free = done; }); })), () => window.__free()],
  ]) {
    await second.evaluate(busy);
    await now.click();
    await until(async () => (await status(app).innerText()) === 'Something is being sent or saved. Try again once it is done.', { what: 'refused while busy' });
    await second.evaluate(free);
  }
  assert.equal(await app.evaluate(() => window.__reloads || 0), 0);

  await second.evaluate(() => window.__poBoost.pendingFiles.set('d1', [new File(['x'], 'quote.pdf')]));
  await now.click();
  await until(async () => (await status(app).innerText()).startsWith('Something new is not saved'), { what: 'the new unsaved text said first' });
  assert.deepEqual(await app.getByTestId('update-lost').locator('li').allInnerTexts(), ['Files chosen in New purchase order (in another tab)']);
  await until(async () => (await second.getByTestId('update-cover').count()) === 0, { what: 'the other tab released' });
  await shot(app, 'update-popup-en');

  await now.click();
  await app.getByTestId('update-cover').waitFor();
  await second.getByTestId('update-cover').waitFor();
  await until(() => app.evaluate(() => window.__reloads === 1), { what: 'reload asked' });
  assert.equal((await stored(app, 'reloadReopen')).hash, await app.evaluate(() => location.hash));
  assert.equal((await stored(app, 'updateApplying')).to, '9.9.9');
  await app.evaluate(() => chrome.storage.local.remove('reloadReopen'));
  await second.close();

  // The reload installed nothing new: said once, and that version not offered again.
  await app.reload();
  await app.getByTestId('update-failed').waitFor({ timeout: 20000 });
  assert.match(await app.getByTestId('update-failed').innerText(), /PO Boost 9\.9\.9 was not installed/);
  await app.getByTestId('update-failed-ok').click();
  await app.reload();
  await connected(app);
  await afterALook();
  assert.equal(await app.getByTestId('update-failed').count(), 0);
  assert.equal(await popup(app).count(), 0);
});

test('Update now brings back the same page once PO Boost has restarted', async () => {
  await app.evaluate(() => { location.hash = '#reports?report=dormant&scope=all'; });
  await keep(app, { updateWaiting: '9.9.10' });
  await popup(app).waitFor({ timeout: 10000 });
  if (shots) {
    await app.getByTestId('update-later').click();
    await app.getByTestId('lang-fr').click();
    await pastSnooze(app);
    await popup(app).waitFor({ timeout: 10000 });
    await shot(app, 'update-popup-fr');
    await app.getByTestId('update-later').click();
    await app.getByTestId('lang-en').click();
    await pastSnooze(app);
    await popup(app).waitFor({ timeout: 10000 });
  }
  const before = await app.evaluate(() => window.__reloads || 0);
  await app.getByTestId('update-now').click();
  await until(() => app.evaluate((n) => (window.__reloads || 0) === n + 1, before), { what: 'reload asked' });

  // The test browser doesn't load an unpacked extension again after runtime.reload(): what the reload does is done here
  // (PO Boost's pages closed, the background started again).
  const other = await context.newPage();
  await other.goto(`chrome-extension://${extId}/popup.html`);
  await app.close();
  const cdp = await context.newCDPSession(other);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  const reopened = context.waitForEvent('page', { timeout: 30000 });
  await other.evaluate(() => chrome.runtime.sendMessage({ kind: 'e2e-wake' }).catch(() => {}));
  app = await reopened;
  app.on('pageerror', (err) => scriptErrors.push(`pageerror: ${err.message}`));
  await app.waitForURL(appUrl('#reports?report=dormant&scope=all'), { timeout: 30000 });
  await other.close();
  await app.getByTestId('update-failed').waitFor({ timeout: 20000 });
  assert.equal(await stored(app, 'reloadReopen'), undefined);
  await app.getByTestId('update-failed-ok').click();
  assert.deepEqual(scriptErrors, []);
});
