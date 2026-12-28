// End-to-end test of Settings & help by what each setting is about (1.74): its tabs (You, Organization, Pages & features,
// Purchase orders, Receipts, Finance, Data & backups, Help), each saying what it is for; the tabs of before still opening;
// the search across tabs; the ⓘ tips. In the demo (made-up data), as released.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openPoBoost, pressHandled, otherWays } from '../helpers/e2e.mjs';

let app;
let extId;
let closeBrowser;
const scriptErrors = [];
const shots = process.env.E2E_SHOTS;
const shot = async (name) => { if (shots) await app.screenshot({ path: path.join(shots, `${name}.png`) }); };

before(async () => {
  ({ app, extId, close: closeBrowser } = await openPoBoost({ name: 'settings', build: { base: 'http://127.0.0.1:9', org: null }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.setViewportSize({ width: 1440, height: 1000 });
  const setup = app.getByTestId('setup');
  await (await otherWays(setup)).getByTestId('setup-choice-demo').click();
  await setup.getByTestId('setup-use').click();
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  // The view's toast gone before the screenshots.
  await app.waitForFunction(() => !document.querySelector('.toasts .toast'), null, { timeout: 30000 });
});

after(async () => {
  await closeBrowser?.();
});

const TABS = ['you', 'orders', 'receipts', 'finance', 'features', 'org', 'data', 'help'];

test('each setting in the tab of what it is about, each tab saying what it is for; the tabs of before still open', async () => {
  await app.goto(`chrome-extension://${extId}/app.html#settings`);
  const tabs = app.getByTestId('settings-tabs');
  await tabs.waitFor();
  assert.deepEqual(await tabs.getByRole('tab').allInnerTexts(), ['You', 'Purchase orders', 'Receipts', 'Finance', 'Pages & features', 'Organization', 'Data & backups', 'Help']);
  const where = {
    you: ['general-card', 'demo-card'], org: ['conn-card', 'org-card', 'companies-card', 'services-card'], features: ['interface-card'],
    orders: ['lists-card', 'renew-card', 'tags-card'], receipts: ['receipts-card', 'icon-card', 'plan-card'], finance: ['finance-card'],
    data: ['profile-sync-card', 'backup-card', 'reset-card'], help: ['settings-whats-new', 'shortcuts-card', 'diag-card', 'about-card'],
  };
  for (const id of TABS) {
    await app.getByTestId(`settings-tab-${id}`).click();
    const panel = app.getByTestId(`settings-${id}`);
    await panel.waitFor();
    assert.ok((await panel.locator('.settings-panel-head p').innerText()).length > 20, `${id} says what it is for`);
    for (const card of where[id]) assert.equal(await panel.getByTestId(card).count(), 1, `${card} in ${id}`);
    assert.equal(await app.evaluate(() => location.hash), id === 'you' ? '#settings' : `#settings?tab=${id}`);
    await shot(`v174-settings-${id}`);
  }
  // Sync between computers (1.85): not in the demo.
  await app.getByTestId('settings-tab-data').click();
  assert.equal(await app.getByTestId('profile-sync-on').isDisabled(), true);
  await app.getByTestId('profile-sync-demo').waitFor();
  // Receipt plans: the demo's service gives them.
  await app.getByTestId('settings-tab-receipts').click();
  assert.equal(await app.getByTestId('plan-service').innerText(), 'From Demo consumption tracker');
  // A long help behind its ⓘ: shown when asked.
  await app.getByTestId('settings-tab-you').click();
  const more = app.getByTestId('pref-role-help-more');
  assert.equal(await more.isVisible(), false);
  await app.getByTestId('pref-role-help-tip').click();
  await more.waitFor();
  assert.equal(await app.getByTestId('pref-role-help-tip').getAttribute('aria-expanded'), 'true');
  // The tabs of before 1.74: their new ones, the address too.
  for (const [old, now] of [['general', 'you'], ['lists', 'orders']]) {
    await app.goto(`chrome-extension://${extId}/app.html#settings?tab=${old}`);
    await app.getByTestId(`settings-${now}`).waitFor();
    assert.equal(await app.getByTestId(`settings-tab-${now}`).getAttribute('aria-selected'), 'true');
    assert.equal(await app.evaluate(() => location.hash), now === 'you' ? '#settings' : `#settings?tab=${now}`);
  }
  assert.deepEqual(scriptErrors, []);
});

test('Search settings: the matching cards and rows of every tab, highlighted, the tabs with some marked; Escape or a tab ends it', async () => {
  await app.goto(`chrome-extension://${extId}/app.html#settings`);
  const search = app.getByTestId('settings-search');
  await search.waitFor();
  await search.fill('reminder');
  const status = app.getByTestId('settings-search-status');
  await app.waitForFunction(() => /match/.test(document.querySelector('[data-testid="settings-search-status"]')?.textContent || ''));
  assert.match(await status.innerText(), /in Receipts/);
  // Receipts shown with You hidden, its reminder row highlighted.
  await app.getByTestId('settings-receipts').waitFor();
  assert.equal(await app.getByTestId('settings-you').isVisible(), false);
  assert.ok(await app.getByTestId('icon-card').locator('.search-hit').count() >= 1);
  assert.equal(await app.getByTestId('backup-card').isVisible(), false);
  assert.match(await app.getByTestId('settings-tab-receipts').getAttribute('class'), /st-tab-hit/);
  assert.match(await app.getByTestId('settings-tab-data').getAttribute('class'), /st-tab-miss/);
  // Accents and case aside, in another tab: French words are found in French too.
  await search.fill('BACKUP');
  await app.getByTestId('backup-card').waitFor();
  assert.equal(await app.getByTestId('icon-card').isVisible(), false);
  await search.fill('services');
  await app.getByTestId('services-card').waitFor();
  await shot('v174-settings-search');
  await search.fill('zzzz-nothing');
  await status.filter({ hasText: 'No setting matches' }).waitFor();
  // Escape: the tab shown before, everything back.
  await search.fill('reminder');
  await app.getByTestId('settings-receipts').waitFor();
  await pressHandled(app, 'Escape');
  await app.getByTestId('settings-you').waitFor();
  assert.equal(await app.getByTestId('settings-receipts').isVisible(), false);
  assert.equal(await app.locator('.search-hit').count(), 0);
  assert.equal(await search.inputValue(), '');
  // A tab chosen while searching ends the search there.
  await search.fill('tags');
  await app.getByTestId('settings-tab-data').click();
  await app.getByTestId('settings-data').waitFor();
  assert.equal(await search.inputValue(), '');
  assert.equal(await app.getByTestId('settings-orders').isVisible(), false);
  assert.deepEqual(scriptErrors, []);
});
