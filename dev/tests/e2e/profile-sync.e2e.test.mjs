// End-to-end test of the sync between computers (1.85, lib/profile-sync*.js, ui/profile-sync.js): off until turned on in
// Settings & help, Data; turned on, this computer's copy written to the browser's own sync (chrome.storage.sync), only
// PO Boost's keys; another computer's newer change brought here by "Sync now"; turned off, no more syncs, the copy kept;
// deleted when asked. In the demo, not offered. Against the local Talentia mock (signed in), in Chrome for Testing.
// Run: node --test --test-concurrency=1 tests/e2e/profile-sync.e2e.test.mjs   (from po-boost/dev).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { openPoBoost, until } from '../helpers/e2e.mjs';

let mock;
let app;
let extId;
let closeBrowser;
const scriptErrors = [];
const syncArea = () => app.evaluate(() => chrome.storage.sync.get(null));
const settings = () => app.evaluate(async () => (await chrome.storage.local.get('settings')).settings || {});

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  ({ app, extId, close: closeBrowser } = await openPoBoost({ name: 'profile-sync', build: { base: mock.url }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('off by default; turned on, synced; another computer\'s change brought by Sync now; off, then the copy deleted', async () => {
  await app.goto(`chrome-extension://${extId}/app.html#settings?tab=data`);
  const card = app.getByTestId('settings-data').getByTestId('profile-sync-card');
  await card.waitFor();
  const box = card.getByTestId('profile-sync-on');
  await until(async () => !(await box.isDisabled()), { what: 'the switch ready' });
  assert.equal(await box.isChecked(), false);
  const help = card.locator('#profile-sync-help');
  assert.match(await help.innerText(), /\(Edge or Chrome\)\. Turn it on on each computer\. Changes made/);
  assert.match(await card.getByTestId('profile-sync-status').innerText(), /stays on this computer/);
  assert.equal(await card.getByTestId('profile-sync-now').isVisible(), false);
  assert.deepEqual(await syncArea(), {});

  // Turned on: synced at once, the time as yyyy-MM-dd HH:mm; only PO Boost's keys in the browser's sync.
  await box.check();
  const status = card.getByTestId('profile-sync-status');
  await until(async () => /Last sync \d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(await status.innerText()), { what: 'the first sync' });
  await card.getByTestId('profile-sync-now').waitFor();
  assert.match(await card.getByTestId('profile-sync-notes').innerText(), /shown to the others as "Chrome/);
  const keys = Object.keys(await syncArea());
  assert.ok(keys.includes('pbSync.meta'));
  assert.ok(keys.every((k) => k.startsWith('pbSync.')), keys.join());

  // Another computer: its newer separator in the copy. Sync now brings it here.
  await app.evaluate(async () => {
    const m = await import('./lib/profile-sync.js');
    const { doc } = await m.decodeDoc(await chrome.storage.sync.get(null));
    const t = Date.now() + 1000;
    doc.c.prefs = { ...(doc.c.prefs || {}), csvSeparator: { t, d: 'dzzzzother', x: ';' } };
    doc.devices.dzzzzother = { name: 'Edge · Windows', at: t };
    Object.assign(doc, { at: t, by: 'dzzzzother' });
    await chrome.storage.sync.set((await m.encodeDoc(doc)).items);
  });
  await card.getByTestId('profile-sync-now').click();
  await until(async () => (await settings()).csvSeparator === ';', { what: 'the change brought here' });
  await until(async () => /1 change from your other computers/.test(await status.innerText()), { what: 'the change said' });

  // Turned off: the copy stays for the other computers; deleted when asked (turned on again to show the button).
  await box.uncheck();
  await until(async () => /stays on this computer/.test(await status.innerText()), { what: 'off' });
  assert.ok((await syncArea())['pbSync.meta']);
  assert.equal(await app.evaluate(async () => (await chrome.alarms.getAll()).filter((a) => a.name.startsWith('profile-sync')).length), 0);
  await box.check();
  await card.getByTestId('profile-sync-remove').waitFor();
  await until(async () => /Last sync/.test(await status.innerText()), { what: 'synced again' });
  await card.getByTestId('profile-sync-remove').click();
  await app.getByRole('dialog').getByRole('button', { name: 'Delete the synced copy' }).click();
  await until(async () => !(await syncArea())['pbSync.meta'], { what: 'the copy deleted' });
  assert.equal((await settings()).csvSeparator, ';', 'the data here untouched');

  // Delete all data while the browser's sync refuses to remove this computer's link: tried, then said.
  await app.evaluate(async () => {
    const { profileSync } = await chrome.storage.local.get('profileSync');
    await chrome.storage.local.set({ profileSync: { ...profileSync, link: null } });
    await chrome.storage.sync.set({ 'pbSync.link': { v: 1, url: 'https://settings.example.test/po-boost.json', by: profileSync.deviceId } });
  });
  await app.context().serviceWorkers()[0].evaluate(() => { chrome.storage.sync.remove = async () => { throw new Error('offline'); }; });
  await app.getByTestId('data-reset').click();
  await app.getByRole('dialog').getByRole('button', { name: 'Delete all PO Boost data' }).click();
  const left = app.getByRole('dialog', { name: 'Link and key may still be in sync' });
  await left.waitFor({ timeout: 20000 });
  assert.match(await left.innerText(), /may still be in your browser's sync/);
  if (process.env.SHOT_DIR) await app.screenshot({ path: `${process.env.SHOT_DIR}/reset-link-left.png` });
  assert.equal(await left.getByTestId('confirm-cancel').count(), 0);
  await Promise.all([app.waitForEvent('load'), left.getByRole('button', { name: 'OK' }).click()]);
  assert.equal(await app.evaluate(async () => (await chrome.storage.local.get('settings')).settings?.csvSeparator), undefined, 'the data gone');

  // The background turns sync off, then gives no answer: said too when sync was on here, not when it never was.
  const resetUnanswered = async (profileSync) => {
    await app.getByTestId('welcome-advanced').click();
    await app.goto(`chrome-extension://${extId}/app.html#settings?tab=data`);
    await app.getByTestId('data-reset').waitFor();
    await app.evaluate(async (state) => {
      if (state) await chrome.storage.local.set({ profileSync: state });
      else await chrome.storage.local.remove('profileSync');
      await chrome.storage.local.set({ settings: { csvSeparator: ';' } });
      const { runtime } = chrome;
      const send = runtime.sendMessage.bind(runtime);
      runtime.sendMessage = async (msg, ...rest) => {
        if (msg?.op !== 'reset') return send(msg, ...rest);
        if (state) await chrome.storage.local.set({ profileSync: { ...state, on: false } });
        throw new Error('no answer');
      };
    }, profileSync);
    await app.getByTestId('data-reset').click();
    const loaded = app.waitForEvent('load');
    await app.getByRole('dialog').getByRole('button', { name: 'Delete all PO Boost data' }).click();
    return loaded;
  };
  const loaded = resetUnanswered({ on: true, deviceId: 'this-computer', link: null });
  await left.waitFor({ timeout: 20000 });
  await left.getByRole('button', { name: 'OK' }).click();
  await loaded;
  await resetUnanswered(null);
  assert.equal(await app.evaluate(async () => (await chrome.storage.local.get('settings')).settings?.csvSeparator), undefined, 'the data gone, nothing to say');
  assert.deepEqual(scriptErrors, []);
});

test('settings that keep sync to work accounts (1.99): in a browser whose account can\'t be checked, the switches are off and say why', async () => {
  const org = { ...mockOrganization(mock.url), version: 2, sync: { tenants: ['11111111-1111-4111-8111-111111111111'], accounts: 'approved', data: { default: 'on', userCanChange: false }, linkAndKey: { default: 'on', userCanChange: false } } };
  const second = await openPoBoost({ name: 'profile-sync-approved', build: { base: mock.url, org }, errors: scriptErrors });
  try {
    const page = second.app;
    await page.getByTestId('welcome').waitFor({ timeout: 20000 });
    await page.getByTestId('welcome-advanced').click();
    await page.goto(`chrome-extension://${second.extId}/app.html#settings?tab=data`);
    const card = page.getByTestId('settings-data').getByTestId('profile-sync-card');
    const why = card.getByTestId('profile-sync-why');
    await why.waitFor();
    assert.match(await why.innerText(), /Set by your organization.*work account/s);
    const help = await card.locator('#profile-sync-help').innerText();
    assert.match(help, /^Uses the sync of the Microsoft Edge profile signed in with your work account\. Changes made/, 'nothing to turn on');
    assert.equal(await card.getByTestId('profile-sync-on').isDisabled(), true);
    assert.equal(await card.getByTestId('profile-sync-on').isChecked(), false);
    assert.equal(await card.getByTestId('profile-sync-link').isDisabled(), true);
    assert.deepEqual(await page.evaluate(() => chrome.storage.sync.get(null)), {}, 'nothing sent');
    assert.deepEqual(scriptErrors, []);
  } finally {
    await second.close();
  }
});

test('the click sync may need (1.99): a banner above the page, never over it, and not beside the same button in Settings', async () => {
  const org = { ...mockOrganization(mock.url), version: 2, sync: { tenants: ['11111111-1111-4111-8111-111111111111'], accounts: 'approved', data: { default: 'on', userCanChange: false } } };
  const third = await openPoBoost({ name: 'profile-sync-ask', build: { base: mock.url, org }, errors: scriptErrors });
  try {
    const page = third.app;
    // Edge without the permission yet: what a test browser cannot be in, set in the service worker.
    await third.context.serviceWorkers()[0].evaluate(() => {
      Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => 'Mozilla/5.0 Chrome/139.0.0.0 Safari/537.36 Edg/139.0.0.0' });
      chrome.permissions.contains = async (q) => !q?.permissions?.includes('identity.email');
      chrome.identity = { getProfileUserInfo: async () => ({ email: '', id: '' }) };
    });
    await page.getByTestId('welcome').waitFor({ timeout: 20000 });
    await page.getByTestId('welcome-advanced').click();
    await page.evaluate(() => chrome.runtime.sendMessage({ kind: 'profile-sync', op: 'check' }));
    await page.goto(`chrome-extension://${third.extId}/app.html#home`);
    const step = page.getByTestId('sync-step');
    await step.waitFor({ timeout: 20000 });
    const [banner, content] = [await step.boundingBox(), await page.locator('#content').boundingBox()];
    assert.ok(banner.y + banner.height <= content.y, 'the page starts below the banner');

    await page.goto(`chrome-extension://${third.extId}/app.html#settings?tab=data`);
    await page.getByTestId('settings-data').getByTestId('profile-sync-allow').waitFor();
    await step.waitFor({ state: 'hidden' });
    assert.deepEqual(scriptErrors, []);
  } finally {
    await third.close();
  }
});
