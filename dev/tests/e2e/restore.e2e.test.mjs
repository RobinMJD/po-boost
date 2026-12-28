// End-to-end test of a backup that gives everything back (1.96), the access to the organization's settings included: saved
// with a recovery code of its own, then restored on the first setup screen of a new computer, with its link read again, out
// of reach or no longer giving access; a wrong code, a changed part, a policy and the demo. Against the local Talentia mock,
// in Chrome for Testing. Its keys are made for each run.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { createKeys, readOwnerKey, sealSettings } from '../../../extension/lib/org-envelope.js';
import { protectBackup, unprotectBackup } from '../../../extension/lib/protect.js';
import { openPoBoost, otherWays, until } from '../helpers/e2e.mjs';

const PATH = '/settings/po-boost.json?sig=fake-access';
const PASSWORD = 'made-up password 1';
// Of a company Talentia does not list here: kept as it is.
const RATES = { '999003|96101': { r: 650.5, at: 1764547200000 } };
let mock;
let keys;
let link;
let locked;
let code;
// The computer the backup comes from, then a new one.
let old;
let fresh;
const scriptErrors = [];

const publish = async (more) => mock.serve(PATH, await sealSettings(JSON.stringify({ ...mockOrganization(mock.url), name: 'ACME', contact: 'settings@example.com', ...more }), [keys.owner]));
const stored = (app, ...names) => app.evaluate((list) => chrome.storage.local.get(list.length ? list : null), names);
const loading = async (app, act) => { const loaded = app.waitForEvent('load'); await act(); await loaded; };
const open = (name) => openPoBoost({ name, build: { base: mock.url, org: null }, launch: { acceptDownloads: true }, errors: scriptErrors });
const fileOf = (content) => ({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(content)) });
const home = (x, hash = 'home') => x.app.goto(`chrome-extension://${x.extId}/app.html#${hash}`);
// A new computer again: nothing kept.
async function wipe({ app }) {
  await app.evaluate(async () => { await chrome.storage.local.clear(); localStorage.clear(); sessionStorage.clear(); });
  await loading(app, () => app.reload());
  return app.getByTestId('setup');
}
async function unlock(app, input, content) {
  await app.getByTestId(input).setInputFiles(fileOf(content));
  const dialog = app.getByTestId('unlock-dialog');
  await dialog.getByTestId('unlock-password').fill(PASSWORD);
  await dialog.getByTestId('unlock-go').click();
}
async function giveCode(app, value) {
  const dialog = app.getByTestId('access-dialog');
  await dialog.getByTestId('access-code').fill(value);
  await dialog.getByTestId('access-go').click();
}
async function importAll(app) {
  const dialog = app.getByTestId('import-dialog');
  await dialog.getByTestId('import-go').click();
  await dialog.waitFor({ state: 'detached' });
}
const never = async (app, what) => {
  const page = await app.content();
  for (const secret of ['fake-access', keys.user, code]) assert.ok(!page.includes(secret), what);
};

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  const made = await createKeys();
  keys = { user: made.user, owner: (await readOwnerKey(made.owner)).key };
  link = `${mock.url}${PATH}`;
  await publish({ revision: 3 });
  [old, fresh] = [await open('restore-old'), await open('restore-new')];
  if (process.env.E2E_MOTION) for (const x of [old, fresh]) await x.app.emulateMedia({ reducedMotion: 'no-preference' });
});

after(async () => {
  await old?.close();
  await fresh?.close();
  await mock?.close();
});

test('the backup: the access offered and ticked, its code shown once, neither kept nor in the file; unticked, no code', async () => {
  const { app } = old;
  const setup = app.getByTestId('setup');
  await setup.getByTestId('setup-url').fill(link);
  await setup.getByTestId('setup-next').click();
  await setup.getByTestId('setup-key').fill(keys.user);
  await setup.getByTestId('setup-next').click();
  await loading(app, () => setup.getByTestId('setup-use').click());
  await app.evaluate(async (rates) => {
    await chrome.storage.local.set({ poRates: rates, settings: { ...(await chrome.storage.local.get('settings')).settings, lang: 'en', view: 'advanced', receiptAlertDays: { prepare: 12, soon: 6, urgent: 2 } } });
    localStorage.setItem('poBoost.sidebar', 'collapsed');
  }, RATES);
  await home(old, 'settings?tab=data');
  await loading(app, () => app.reload());

  const save = async (withAccess) => {
    await app.getByTestId('data-export').click();
    const dialog = app.getByTestId('backup-dialog');
    await dialog.getByTestId('backup-password').fill(PASSWORD);
    await dialog.getByTestId('backup-password-confirm').fill(PASSWORD);
    assert.equal(await dialog.getByTestId('backup-access').isChecked(), true);
    if (!withAccess) await dialog.getByTestId('backup-access').uncheck();
    const [download] = await Promise.all([app.waitForEvent('download'), dialog.getByTestId('backup-go').click()]);
    if (withAccess) {
      const shown = dialog.getByTestId('backup-code');
      await shown.waitFor();
      code = await shown.innerText();
      assert.match(code, /^([0-9A-Z]{4}-){6}[0-9A-Z]{4}$/);
      // Closed by its own button only.
      await app.waitForFunction(() => Date.now() > Number(document.querySelector('.modal[data-keys-from]')?.dataset.keysFrom));
      await app.keyboard.press('Escape');
      assert.equal(await shown.isVisible(), true);
      const box = await shown.evaluate((e) => e.scrollWidth <= e.clientWidth + 1);
      assert.ok(box, 'the whole code in sight');
      await dialog.getByTestId('backup-code-done').click();
    }
    await dialog.waitFor({ state: 'detached' });
    assert.ok(!download.suggestedFilename().includes(code.slice(0, 4)));
    return JSON.parse(await readFile(await download.path(), 'utf8'));
  };
  locked = await save(true);
  const inside = await unprotectBackup(locked, PASSWORD);
  assert.deepEqual(Object.keys(inside.settingsAccess), ['v', 'cipher', 'kdf', 'salt', 'iv', 'data']);
  const all = JSON.stringify([inside, await stored(app), await app.evaluate(() => [{ ...localStorage }, { ...sessionStorage }])]);
  assert.ok(!all.includes(code));
  for (const secret of ['fake-access', keys.user]) assert.ok(!JSON.stringify(inside).includes(secret), 'in the file behind the password only');
  await never(app, 'once the dialog is closed');
  assert.equal((await unprotectBackup(await save(false), PASSWORD)).settingsAccess, undefined);
  assert.deepEqual(scriptErrors, []);
});

test('a new computer: restored on the first screen with a code typed roughly, reviewed, used, and its link read again', async () => {
  const { app } = fresh;
  await publish({ revision: 4 });
  const setup = await otherWays(app.getByTestId('setup'));
  await setup.getByTestId('setup-restore-btn').waitFor();
  await unlock(app, 'setup-restore-input', locked);
  // One character wrong: said, and asked again.
  await giveCode(app, code.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')));
  await app.getByTestId('access-error').waitFor();
  await giveCode(app, ` ${code.toLowerCase().replaceAll('-', '  ')} `);
  const dialog = app.getByTestId('import-dialog');
  await dialog.waitFor();
  for (const part of ['access', 'rates', 'choices']) assert.equal(await dialog.getByTestId(`import-${part}-box`).isChecked(), true, part);
  await never(app, 'the import');
  await importAll(app);
  await setup.getByTestId('setup-review').waitFor();
  await never(app, 'the review');
  assert.equal((await stored(app, 'orgSettings')).orgSettings, undefined, 'not used before the user agrees');
  await loading(app, () => setup.getByTestId('setup-use').click());
  await until(async () => (await stored(app, 'orgSettings')).orgSettings?.revision === 4, { what: 'the link read again' });
  const now = await stored(app);
  assert.deepEqual([Object.keys(now.orgLinks.links), now.orgLinks.links[link].keys, now.orgLinks.links[link].signed], [[link], [keys.user], true]);
  assert.deepEqual([now.poRates, now.settings.view, now.settings.receiptAlertDays?.prepare], [RATES, 'advanced', 12]);
  assert.equal(await app.evaluate(() => localStorage.getItem('poBoost.sidebar')), 'collapsed');
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });

  // The same backup on this computer, now up to date: nothing asked about its older settings, nothing replaced.
  await home(fresh, 'settings?tab=data');
  await unlock(app, 'data-import-input', locked);
  await giveCode(app, code);
  await dialog.waitFor();
  assert.equal(await dialog.getByTestId('import-access-box').count(), 0);
  await app.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.equal((await stored(app, 'orgSettings')).orgSettings.revision, 4);
  assert.deepEqual(scriptErrors, []);
});

test('the link out of reach, then no longer giving access: the restored settings work, what is wrong said, the contact beside it', async () => {
  const { app } = fresh;
  const problem = app.getByTestId('org-link-problem');
  const restore = async () => {
    const setup = await otherWays(await wipe(fresh));
    await unlock(app, 'setup-restore-input', locked);
    await giveCode(app, code);
    await importAll(app);
    await setup.getByTestId('setup-review').waitFor();
    await loading(app, () => setup.getByTestId('setup-use').click());
    await until(async () => (await stored(app, 'orgLinks')).orgLinks?.links[link]?.problem, { what: 'the link not read' });
    assert.equal((await stored(app, 'orgSettings')).orgSettings.revision, 3, 'the settings of the backup in use');
    await home(fresh, 'settings?tab=org');
    await problem.waitFor();
    await never(app, 'the card');
  };
  // Its address answers nothing: the connection is dropped.
  mock.serve(PATH, '', { drop: true });
  await restore();
  assert.doesNotMatch(await problem.innerText(), /no longer gives access/);
  mock.serve(PATH, '', { status: 403 });
  await restore();
  assert.match(await problem.innerText(), /no longer gives access/);
  assert.match(await problem.getByTestId('org-link-contact').getAttribute('href'), /^mailto:settings@example\.com/);
  assert.deepEqual(scriptErrors, []);
});

test('without the code, or with a changed part: everything else restored, and what is left to do said', async () => {
  const { app } = fresh;
  await publish({ revision: 4 });
  const inside = await unprotectBackup(locked, PASSWORD);
  const [first] = inside.settingsAccess.data;
  const changed = await protectBackup({ ...inside, settingsAccess: { ...inside.settingsAccess, data: (first === 'A' ? 'B' : 'A') + inside.settingsAccess.data.slice(1) } }, PASSWORD);
  for (const [content, before] of [[locked, null], [changed, code]]) {
    const setup = await otherWays(await wipe(fresh));
    await unlock(app, 'setup-restore-input', content);
    if (before) {
      await giveCode(app, before);
      await app.getByTestId('access-error').waitFor();
    }
    await app.getByTestId('access-skip').click();
    await importAll(app);
    await setup.getByTestId('setup-restored').waitFor();
    assert.equal(await setup.getByTestId('setup-url').inputValue(), '');
    const now = await stored(app);
    assert.deepEqual([now.poRates, now.orgSettings, now.orgLinks], [RATES, undefined, undefined]);
  }
  assert.deepEqual(scriptErrors, []);
});

test('the demo: nothing of the access offered or taken; restoring a backup from its setup leaves it first', async () => {
  const { app } = fresh;
  const setup = await wipe(fresh);
  await loading(app, () => setup.getByTestId('setup-choice-demo').click());
  await app.getByTestId('welcome-advanced').click();
  await home(fresh, 'settings?tab=data');
  await app.getByTestId('data-export').click();
  const dialog = app.getByTestId('backup-dialog');
  await dialog.waitFor();
  assert.equal(await dialog.getByTestId('backup-access').count(), 0);
  await dialog.getByTestId('backup-cancel').click();
  await unlock(app, 'data-import-input', locked);
  await app.getByTestId('import-access').waitFor();
  assert.equal(await app.getByTestId('import-access-box').count(), 0);
  await app.getByTestId('import-cancel').click();

  await home(fresh, 'settings?tab=org');
  await app.getByTestId('org-change').click();
  await otherWays(setup);
  await loading(app, () => setup.getByTestId('setup-restore-btn').click());
  assert.equal(await setup.getByTestId('setup-other').evaluate((e) => e.open), true);
  await setup.getByTestId('setup-choice-demo').waitFor();
  await unlock(app, 'setup-restore-input', locked);
  await giveCode(app, code);
  await importAll(app);
  await setup.getByTestId('setup-review').waitFor();
  await loading(app, () => setup.getByTestId('setup-use').click());
  await until(async () => (await stored(app, 'orgSettings')).orgSettings?.revision === 4, { what: 'the organization\'s settings back' });
  assert.deepEqual(scriptErrors, []);
});

test('a company policy: its settings not in a backup, and the policy kept over those of one', async () => {
  const { app } = fresh;
  await app.addInitScript((v) => {
    if (globalThis.chrome?.storage?.managed) Object.defineProperty(chrome.storage, 'managed', { value: { get: async () => v } });
  }, { configurationLink: link, configurationKey: keys.user });
  const setup = await otherWays(await wipe(fresh));
  await unlock(app, 'setup-restore-input', locked);
  await giveCode(app, code);
  await app.getByTestId('import-access').waitFor();
  assert.equal(await app.getByTestId('import-access-box').count(), 0);
  await importAll(app);
  await setup.getByTestId('setup-restored').waitFor();
  assert.equal(await setup.getByTestId('setup-url').inputValue(), link);
  await setup.getByTestId('setup-next').click();
  await setup.getByTestId('setup-review').waitFor();
  await loading(app, () => setup.getByTestId('setup-use').click());
  await home(fresh, 'settings?tab=data');
  await app.getByTestId('data-export').click();
  const dialog = app.getByTestId('backup-dialog');
  await dialog.waitFor();
  assert.equal(await dialog.getByTestId('backup-access').count(), 0);
  assert.deepEqual(scriptErrors, []);
});
