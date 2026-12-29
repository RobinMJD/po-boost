// End-to-end test of the configuration link (1.96): encrypted settings opened with their key, kept up to date by the service
// worker while PO Boost is open, a key change with and without the next key, a new link followed, the popup for settings
// without a link, and the owner's page that prepares the file. Against the local Talentia mock, in Chrome for Testing. Its
// keys are made for each run.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { createKeys, readOwnerKey, sealSettings, sealedOf } from '../../../extension/lib/org-envelope.js';
import { checkFile } from '../../../extension/lib/org-publish.js';
import { openPoBoost, otherWays, until } from '../helpers/e2e.mjs';

const PATH = '/settings/po-boost.json';
const TEAMS = 'https://teams.microsoft.com/l/chat/0/0?users=settings%40example.com';
const NEW_PATH = '/settings/v2/po-boost.json';
const SERVICE = {
  id: 'example-tracker', name: { en: 'Example tracker', fr: 'Suivi exemple' }, origin: 'https://tracker.example.com', manifest: '/po-boost/manifest.json',
  channel: 'companion/1', auth: 'session', features: { receivePlan: 'allow' }, scope: { companies: ['999001'], suppliers: ['F000001'] },
};
let mock;
let there; // another site, for a link that moves to it
let app;
let extId;
let closeBrowser;
let first;
let second;
let third;
const scriptErrors = [];

const keys = async () => { const made = await createKeys(); return { user: made.user, owner: (await readOwnerKey(made.owner)).key }; };
const settings = (more = {}) => ({ ...mockOrganization(mock.url), name: 'ACME', revision: 1, contact: 'settings@example.com', ...more });
// The settings put at the link: encrypted for `pairs`, or in clear text without.
const publish = async (more, pairs, at = PATH) => mock.serve(at, pairs ? await sealSettings(JSON.stringify(settings(more)), pairs.map((x) => x.owner)) : JSON.stringify(settings(more)));
const stored = (...names) => app.evaluate((list) => chrome.storage.local.get(list), names);
const revision = async () => (await stored('orgSettings')).orgSettings?.revision;
const link = async () => Object.values((await stored('orgLinks')).orgLinks.links)[0];
const connected = () => app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
const openCard = async () => {
  await app.goto(`chrome-extension://${extId}/app.html#settings?tab=org`);
  const card = app.getByTestId('org-card');
  await card.waitFor({ timeout: 20000 });
  return card;
};
// PO Boost opened again on its home page, no popup shown lately.
async function openHome(orgPrompts = {}) {
  await app.evaluate((v) => chrome.storage.local.set({ orgPrompts: v }), orgPrompts);
  await app.goto(`chrome-extension://${extId}/app.html#home`);
  const loaded = app.waitForEvent('load');
  await app.reload();
  await loaded;
}
// The service worker's own check, now: due, and its alarm rung (planned again as the date changes, then moved up).
async function backgroundCheck() {
  const from = Date.now();
  await app.evaluate(async () => {
    const { orgLinks } = await chrome.storage.local.get('orgLinks');
    await chrome.alarms.clear('org-refresh');
    await chrome.storage.local.set({ orgLinks: { ...orgLinks, nextAt: 1 } });
  });
  await until(() => app.evaluate(async () => !!(await chrome.alarms.get('org-refresh'))), { what: 'the next check planned' });
  await app.evaluate(() => chrome.alarms.create('org-refresh', { when: Date.now() }));
  await until(async () => (await stored('orgLinks')).orgLinks.nextAt > from, { what: 'the link read in the background' });
}

// The copy may call the second site too: a development build names only one.
async function twoSites(dir) {
  const file = `${dir}/manifest.json`;
  await writeFile(file, (await readFile(file, 'utf8')).replace(`connect-src 'self' ${mock.url}`, `$& ${there.url}`));
}

before(async () => {
  [mock, there] = [await startMockTalentia({ port: 0, autoSignedIn: true }), await startMockTalentia({ port: 0, autoSignedIn: true })];
  [first, second, third] = [await keys(), await keys(), await keys()];
  ({ app, extId, close: closeBrowser } = await openPoBoost({ name: 'links', build: { base: mock.url, org: null }, launch: { acceptDownloads: true }, errors: scriptErrors, adjust: twoSites }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
  await there?.close();
});

// Continue beside its field, on its row and nearer to it than to what follows; under the help, full width, when narrow.
async function continueBeside(setup, id) {
  const boxOf = (testId) => setup.getByTestId(testId).boundingBox();
  const field = await boxOf(id);
  const next = await boxOf('setup-next');
  assert.ok(next.x >= field.x + field.width && next.x - (field.x + field.width) <= 16, `${id}: ${JSON.stringify([field, next])}`);
  assert.ok(Math.abs((next.y + next.height) - (field.y + field.height)) <= 1, `${id}, same row: ${JSON.stringify([field, next])}`);
  const size = app.viewportSize();
  await app.setViewportSize({ width: 420, height: 900 });
  const [narrow, below, help] = [await boxOf(id), await boxOf('setup-next'), await setup.locator(`#${id}-help`).boundingBox()];
  assert.ok(below.y >= help.y + help.height && below.y - (help.y + help.height) <= 16, `${id}, narrow: ${JSON.stringify([help, below])}`);
  assert.ok(Math.abs(below.width - narrow.width) <= 1, `${id}, full width: ${JSON.stringify([narrow, below])}`);
  await app.setViewportSize(size);
}

test('an encrypted link at first start: its key asked for, a wrong one refused, then kept on this computer only', async () => {
  await publish({}, [first]);
  const setup = app.getByTestId('setup');
  await setup.getByTestId('setup-url').fill('not a link');
  await continueBeside(setup, 'setup-url');
  assert.equal((await setup.getByTestId('setup-url').boundingBox()).height, (await setup.getByTestId('setup-next').boundingBox()).height);
  // The demo and the other ways stand apart from the field and its Continue.
  const [help, demo] = [await setup.locator('#setup-url-help').boundingBox(), await setup.getByTestId('setup-way-demo').boundingBox()];
  assert.ok(demo.y - (help.y + help.height) >= 28, JSON.stringify([help, demo]));
  // Enter in the field continues; an error above leaves the row as it was.
  await setup.getByTestId('setup-url').press('Enter');
  await setup.getByTestId('setup-problems').waitFor();
  await continueBeside(setup, 'setup-url');
  await setup.getByTestId('setup-url').fill(`${mock.url}${PATH}`);
  await setup.getByTestId('setup-url').press('Tab');
  assert.equal(await app.evaluate(() => document.activeElement?.dataset.testid), 'setup-next');
  // A key right after the dialog opened is not taken.
  await app.waitForFunction(() => Date.now() > Number(document.querySelector('.modal[data-keys-from]')?.dataset.keysFrom));
  await app.keyboard.press('Enter');
  const key = setup.getByTestId('setup-key');
  await key.waitFor();
  await continueBeside(setup, 'setup-key');
  await app.waitForFunction(() => document.activeElement?.dataset.testid === 'setup-key');
  await key.fill('POB1 not a key');
  await setup.getByTestId('setup-next').click();
  await setup.getByTestId('setup-problems').waitFor();
  const said = await setup.getByTestId('setup-problems').innerText();
  await key.fill(second.user);
  await setup.getByTestId('setup-next').click();
  await until(async () => (await setup.getByTestId('setup-problems').innerText()) !== said, { what: 'another settings\' key told from a mistyped one' });
  // Copied from a message: spaces and lower case do not matter.
  await key.fill(first.user.toLowerCase().replace(/(.{5})/g, '$1 '));
  await setup.getByTestId('setup-next').click();
  const review = setup.getByTestId('setup-review');
  await review.waitFor();
  assert.equal(await review.getByTestId('setup-protected').innerText(), 'Encrypted and signed');
  assert.match(await review.getByTestId('setup-s-from').innerText(), /revision 1/i);
  const loaded = app.waitForEvent('load');
  await review.getByTestId('setup-use').click();
  await loaded;
  await app.getByTestId('welcome-advanced').click();
  await connected();

  const card = await openCard();
  assert.equal(await card.getByTestId('org-link-protected').innerText(), 'Encrypted and signed');
  assert.match(await card.getByTestId('org-link-loaded').innerText(), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  assert.equal(await card.getByTestId('org-no-link').count(), 0);
  // The key: with the link's record, nowhere else on this computer, in the browser's sync, on screen or in the export.
  const local = await app.evaluate(() => chrome.storage.local.get(null));
  assert.deepEqual(Object.keys(local).filter((name) => JSON.stringify(local[name]).includes(first.user)), ['orgLinks']);
  assert.equal(JSON.stringify(await app.evaluate(() => chrome.storage.sync.get(null))).includes(first.user), false);
  assert.equal((await app.content()).includes(first.user), false);
  const [download] = await Promise.all([app.waitForEvent('download'), card.getByTestId('org-export').click()]);
  assert.equal((await readFile(await download.path(), 'utf8')).includes(first.user), false);
  assert.deepEqual(scriptErrors, []);
});

test('checked in the background: an ordinary change used without a question and an open page told; another site waits for an agreement; an unprotected or older file refused', async () => {
  // Something being filled in: the page is not started again under it.
  await app.goto(`chrome-extension://${extId}/app.html#new`);
  await app.evaluate(() => { window.__samePage = true; });
  await publish({ name: 'ACME 2', revision: 2 }, [first]);
  await backgroundCheck();
  assert.equal(await revision(), 2);
  await app.locator('.toasts .toast', { hasText: 'New organization settings are ready' }).waitFor();
  assert.equal(await app.evaluate(() => window.__samePage), true);
  const loaded = app.waitForEvent('load');
  await app.getByTestId('org-reload').click();
  await loaded;

  // A service added: PO Boost would share receipts' figures with another site.
  await publish({ name: 'ACME 3', revision: 3, services: [SERVICE] }, [first]);
  await backgroundCheck();
  assert.equal(await revision(), 2, 'not without an agreement');
  assert.equal((await link()).need, 'confirm');
  await openHome();
  const popup = app.getByTestId('org-prompt-confirm');
  await popup.waitFor({ timeout: 20000 });
  await popup.getByTestId('org-prompt-confirm-go').click();
  const setup = app.getByTestId('setup');
  await setup.getByTestId('setup-sensitive').waitFor();
  assert.equal(await setup.getByTestId('setup-sensitive').locator('li').getAttribute('data-field'), 'services.example-tracker');
  await setup.getByTestId('setup-keep').click();
  await setup.waitFor({ state: 'detached' });
  assert.equal(await revision(), 2);

  // The same link giving a clear file, then an older one: refused, said in Settings, the settings in use kept.
  await publish({ name: 'Someone else', revision: 9 }, null);
  await backgroundCheck();
  let card = await openCard();
  assert.match(await card.getByTestId('org-link-problem').innerText(), /no longer encrypted and signed/);
  await publish({ name: 'ACME', revision: 1 }, [first]);
  await backgroundCheck();
  await card.getByTestId('org-link-problem').filter({ hasText: /revision 1, older than the one in use \(2\)/ }).waitFor();
  assert.deepEqual([(await stored('orgSettings')).orgSettings.name, await revision()], ['ACME 2', 2]);
  // Right again: used, and nothing left to say.
  await publish({ name: 'ACME 4', revision: 4 }, [first]);
  await backgroundCheck();
  card = await openCard();
  assert.equal(await card.getByTestId('org-link-problem').count(), 0);
  assert.equal(await revision(), 4);
  assert.deepEqual(scriptErrors, []);
});

test('Settings leaves nothing of the pages visited in memory (1.98)', async () => {
  const cdp = await app.context().newCDPSession(app);
  await cdp.send('Performance.enable');
  const visit = async () => {
    await openCard();
    await app.getByTestId('org-links').waitFor();
    await app.getByTestId('nav-home').click();
    await app.getByTestId('org-card').waitFor({ state: 'detached' });
    await cdp.send('HeapProfiler.collectGarbage');
    const { metrics } = await cdp.send('Performance.getMetrics');
    return Object.fromEntries(metrics.filter((m) => ['Nodes', 'JSEventListeners'].includes(m.name)).map((m) => [m.name, m.value]));
  };
  await visit();
  const before = await visit();
  for (let i = 0; i < 3; i++) await visit();
  const after = await visit();
  if (process.env.E2E_NUMBERS) console.log(before, after);
  assert.ok(after.Nodes - before.Nodes < 3000, `${after.Nodes - before.Nodes} nodes more after four visits`);
  await cdp.detach();
});

test('the key changed: nothing asked when the next one came with the settings; else a popup says why, and takes the new one', async () => {
  // Both keys open it, the new one inside; then the new one alone.
  await publish({ revision: 5, updates: { nextKey: second.user } }, [first, second]);
  await backgroundCheck();
  assert.equal(JSON.stringify((await stored('orgSettings', 'orgLayers'))).includes(second.user), false, 'the next key kept out of the settings');
  await publish({ revision: 6 }, [second]);
  await backgroundCheck();
  assert.equal(await revision(), 6);
  assert.equal((await link()).need, '');

  // Another key, not announced.
  await publish({ revision: 7 }, [third]);
  await backgroundCheck();
  assert.equal(await revision(), 6);
  await openHome();
  const popup = app.getByTestId('org-key');
  await popup.waitFor({ timeout: 20000 });
  assert.match(await popup.innerText(), /were encrypted with a new key/);
  assert.match(await popup.getByTestId('org-key-impact').innerText(), /keeps working with your current settings, but they no longer update/);
  const mail = popup.getByTestId('org-contact');
  assert.equal((await mail.innerText()).trim(), 'Send an e-mail');
  const sent = decodeURIComponent(await mail.getAttribute('href'));
  assert.match(sent, /^mailto:settings@example\.com\?subject=PO Boost: new key needed&body=Hello,\r\n\r\nMy key .*settings revision 6$/s);
  assert.ok(!sent.includes(mock.url) && !/POB1|ACME|http/.test(sent), 'neither the link, a key nor a name');
  await popup.getByTestId('org-key-input').fill(first.user);
  await popup.getByTestId('org-key-save').click();
  await popup.getByTestId('org-key-problem').waitFor();
  await popup.getByTestId('org-key-input').fill(third.user);
  const loaded = app.waitForEvent('load');
  await popup.getByTestId('org-key-save').click();
  await loaded;
  await connected();
  assert.equal(await revision(), 7);
  assert.equal(await popup.count(), 0);
  assert.deepEqual(scriptErrors, []);
});

test('a new link in the settings: followed only once it can be read, with nothing to do', async () => {
  const updates = { link: `${mock.url}${NEW_PATH}` };
  await publish({ revision: 8, updates }, [third]);
  await backgroundCheck();
  assert.deepEqual([(await stored('orgLayers')).orgLayers[0].source.url, await revision()], [`${mock.url}${PATH}`, 8], 'nothing at the new link yet');
  await publish({ revision: 9 }, [third], NEW_PATH);
  await backgroundCheck();
  assert.deepEqual([(await stored('orgLayers')).orgLayers[0].source.url, await revision()], [`${mock.url}${NEW_PATH}`, 9]);
  mock.unserve(PATH);
  await publish({ revision: 10 }, [third], NEW_PATH);
  await openHome({ at: Date.now() });
  const card = await openCard();
  assert.equal(await card.getByTestId('org-link-url').innerText(), `${mock.url}${NEW_PATH}`);
  const loaded = app.waitForEvent('load');
  await card.getByTestId('org-check-updates').click();
  await loaded;
  assert.equal(await revision(), 10);
  assert.deepEqual(scriptErrors, []);
});

test('a new link on another site: named, and read only once the user agrees (1.98)', async () => {
  const source = async () => (await stored('orgLayers')).orgLayers[0].source.url;
  const [old, moved] = [`${mock.url}${NEW_PATH}`, `${there.url}${PATH}`];
  const to = async (url) => sealSettings(JSON.stringify(settings({ revision: 10, ...(url ? { updates: { link: url } } : {}) })), [third.owner]);
  there.serve(PATH, await to());
  mock.serve(NEW_PATH, await to(moved));
  await backgroundCheck();
  const { need, problem } = await link();
  assert.deepEqual([await source(), need, problem.key, problem.params.host], [old, 'site', 'org.err.newSite', new URL(moved).host]);
  // "Refresh now" does not take it either: it asks.
  await openHome({ at: Date.now() });
  let card = await openCard();
  await card.getByTestId('org-check-updates').click();
  const popup = app.getByTestId('org-prompt-site');
  await popup.waitFor({ timeout: 20000 });
  assert.ok((await popup.innerText()).includes(new URL(moved).host));
  assert.equal(await source(), old);
  await popup.getByTestId('org-prompt-later').click();
  await card.getByTestId('org-link-site').click();
  await until(async () => (await source()) === moved, { what: 'the new link used' });
  // And back, from the popup.
  mock.serve(NEW_PATH, await to());
  there.serve(PATH, await to(old));
  await openHome({ at: Date.now() });
  card = await openCard();
  await card.getByTestId('org-check-updates').click();
  await popup.waitFor({ timeout: 20000 });
  await app.waitForTimeout(500);
  await popup.getByTestId('org-prompt-site-go').click();
  await until(async () => (await source()) === old, { what: 'the first site used again' });
  assert.deepEqual([(await link()).need, scriptErrors], ['', []]);
});

test('a link that holds an access: never shown whole; one that ran out says who to ask; the new one replaces it, its key kept', async () => {
  const start = await app.evaluate(() => chrome.storage.local.get(null));
  const [one, two] = ['one', 'two'].map((x) => `${NEW_PATH}?se=2027-01-01&sig=fake-access-${x}`);
  const shown = `${mock.url}${NEW_PATH}?…`;
  const hidden = async (what) => assert.deepEqual((await app.content()).match(/.{120}fake-access-.{20}/gs) || [], [], what);
  const urls = async () => (await stored('orgLayers')).orgLayers.map((l) => l.source.url);
  const setup = app.getByTestId('setup');
  const paste = async (at) => {
    await (await openCard()).getByTestId('org-change').click();
    await setup.getByTestId('setup-url').fill(`${mock.url}${at}`);
    await setup.getByTestId('setup-next').click();
  };
  const use = async () => {
    const loaded = app.waitForEvent('load');
    await setup.getByTestId('setup-use').click();
    await loaded;
  };

  // From the plain link to one with an access, given by the settings.
  await publish({ revision: 11, updates: { link: `${mock.url}${one}` } }, [third], NEW_PATH);
  await backgroundCheck();
  assert.deepEqual([await urls(), Object.keys((await stored('orgLinks')).orgLinks.links)], [[`${mock.url}${one}`], [`${mock.url}${one}`]]);
  let card = await openCard();
  assert.equal(await card.getByTestId('org-link-url').innerText(), shown);
  await hidden('the card');

  // Settings added from a link of this kind, then from the same file's new one: one source.
  const ADD = '/settings/add.json';
  mock.serve(ADD, JSON.stringify({ format: 'po-boost-organization', version: 2, revision: 1, receipts: { validationDay: 7 } }));
  for (const x of ['one', 'two']) {
    await paste(`${ADD}?sig=fake-access-${x}`);
    await setup.getByTestId('setup-review').waitFor();
    await hidden('the review of an addition');
    if (x === 'two') assert.match(await setup.getByTestId('setup-same').innerText(), /new link replaces the one in use/);
    await use();
    assert.deepEqual(await urls(), [`${mock.url}${one}`, `${mock.url}${ADD}?sig=fake-access-${x}`]);
  }

  // The access ran out.
  mock.serve(one, '', { status: 403 });
  await backgroundCheck();
  card = await openCard();
  const problem = card.locator('[data-testid="org-link-problem"]');
  assert.match(await problem.innerText(), /no longer gives access.*HTTP 403.*for a new link\..*settings in use are kept/s);
  assert.match(await problem.getByTestId('org-link-contact').getAttribute('href'), /^mailto:settings@example\.com/);
  await card.getByTestId('org-check-updates').click();
  await app.getByTestId('org-toast-contact').waitFor();
  assert.equal((await app.getByTestId('org-toast-contact').innerText()).trim(), 'Send an e-mail');
  await hidden('the failure');
  await paste(one);
  await setup.getByTestId('setup-problem-contact').waitFor();
  assert.match(await setup.getByTestId('setup-problems').innerText(), /settings in use are kept/);
  assert.equal(await setup.getByTestId('setup-contact').count(), 0, 'one contact button');

  // Its new link: the key not asked again, the other source kept, nothing left of the old link.
  await setup.getByTestId('setup-url').fill(`${mock.url}${two}`);
  await setup.getByTestId('setup-next').click();
  await setup.getByTestId('setup-review').waitFor();
  assert.equal(await setup.getByTestId('setup-key').count(), 0);
  await hidden('the review');
  await use();
  const now = [`${mock.url}${two}`, `${mock.url}${ADD}?sig=fake-access-two`];
  assert.deepEqual(await urls(), now);
  const { links } = (await stored('orgLinks')).orgLinks;
  assert.deepEqual([Object.keys(links).sort(), links[now[0]].keys], [[...now].sort(), [third.user]]);
  card = await openCard();
  assert.equal(await card.getByTestId('org-link-problem').count(), 0);

  await app.evaluate(async (v) => { await chrome.storage.local.clear(); await chrome.storage.local.set(v); }, start);
  await openHome({ at: Date.now() });
  assert.deepEqual(scriptErrors, []);
});

test('the owner\'s page: keys made and saved, the file encrypted, checked and saved; the users\' key opens it', async () => {
  await app.goto(`chrome-extension://${extId}/app.html#publish`);
  const page = app.getByTestId('publish');
  await page.waitFor();
  await page.getByTestId('publish-f-revision').fill('11');
  const [keyFile] = await Promise.all([app.waitForEvent('download'), page.getByTestId('publish-keys-new').click()]);
  const ownerFile = await readFile(await keyFile.path(), 'utf8');
  const owner = await readOwnerKey(ownerFile);
  const user = (await page.getByTestId('publish-user-key').inputValue()).replace(/\s/g, '');
  assert.equal(user, owner.key.user);
  // The contact: the e-mail address in use, then a Teams chat with the same person; a try opens what the users' button will.
  const typed = page.getByTestId('publish-f-contact');
  const does = page.getByTestId('publish-contact-does');
  assert.equal(await typed.inputValue(), 'settings@example.com');
  assert.match(await does.innerText(), /“Send an e-mail” button starts an e-mail to settings@example\.com/);
  await page.getByTestId('publish-contact-teams').focus();
  await app.keyboard.press('Enter');
  assert.equal(await page.getByTestId('publish-contact-teams').evaluate((el) => el === document.activeElement && el.getAttribute('aria-pressed')), 'true');
  assert.equal(await typed.inputValue(), 'settings@example.com');
  await typed.fill('nobody');
  assert.equal(await does.isVisible(), false);
  await page.getByTestId('publish-check').click();
  assert.match(await page.getByTestId('publish-problems').innerText(), /not a person’s address, or a link to a Teams chat/);
  await typed.fill('settings@example.com');
  assert.match(await does.innerText(), /“Contact on Teams” button opens a Teams chat with settings@example\.com/);
  const tried = await page.getByTestId('publish-contact-try').evaluate((a) => [a.href, a.target, a.rel]);
  assert.ok(tried[0].startsWith(`${TEAMS}&message=Hello.%20My%20configuration%20link`));
  assert.deepEqual(tried.slice(1), ['_blank', 'noopener noreferrer']);
  await page.getByTestId('publish-check').click();
  await page.getByTestId('publish-ready').waitFor();
  const [saved] = await Promise.all([app.waitForEvent('download'), page.getByTestId('publish-save').click()]);
  const text = await readFile(await saved.path(), 'utf8');
  assert.ok(sealedOf(text));
  assert.equal(text.includes('ACME'), false);
  const read = await checkFile(text, { keys: [user], insecure: true });
  assert.equal(read.problems, undefined);
  assert.equal(read.settings.contact, TEAMS);
  // The owner's own keys are never kept by PO Boost.
  const all = JSON.stringify(await app.evaluate(() => chrome.storage.local.get(null)));
  assert.equal(all.includes(user) || all.includes(JSON.stringify(JSON.parse(ownerFile).sign)), false);

  // Put at a link: the setup asks for that key, and shows the revision it was given.
  mock.serve(PATH, text);
  const card = await openCard();
  await card.getByTestId('org-change').click();
  const setup = app.getByTestId('setup');
  await setup.getByTestId('setup-url').fill(`${mock.url}${PATH}`);
  await setup.getByTestId('setup-next').click();
  await setup.getByTestId('setup-key').fill(user);
  await setup.getByTestId('setup-next').click();
  await setup.getByTestId('setup-review').waitFor();
  assert.match(await setup.getByTestId('setup-s-from').innerText(), /11/);
  assert.equal((await setup.getByTestId('setup-r-contact').textContent()).trim(), 'Teams chat with settings@example.com');
  await setup.getByTestId('setup-keep').click();
  assert.deepEqual(scriptErrors, []);
});

test('settings from a file: told to ask for the link, once, never right after another popup; the note stays in Settings', async () => {
  let card = await openCard();
  await card.getByTestId('org-change').click();
  const setup = app.getByTestId('setup');
  await otherWays(setup);
  // An encrypted file asks for the key too, used once: a file does not update by itself.
  await setup.getByTestId('setup-file-input').setInputFiles({ name: 'acme.json', mimeType: 'application/json', buffer: Buffer.from(await sealSettings(JSON.stringify(settings({ revision: 12, contact: TEAMS })), [third.owner])) });
  await setup.getByTestId('setup-key').fill(third.user);
  await setup.getByTestId('setup-next').click();
  await setup.getByTestId('setup-review').waitFor();
  const loaded = app.waitForEvent('load');
  await setup.getByTestId('setup-use').click();
  await loaded;
  await connected();
  card = await openCard();
  assert.match(await card.getByTestId('org-no-link').innerText(), /do not update by themselves/);
  assert.equal((await card.getByTestId('org-contact').last().textContent()).trim().includes('teams.microsoft.com'), false);
  assert.equal(await card.getByTestId('org-check-updates').count(), 0);
  assert.equal(JSON.stringify(await app.evaluate(() => chrome.storage.local.get(null))).includes(third.user), false, 'its key not kept');

  const none = app.getByTestId('org-prompt-none');
  // Another popup less than a day ago: not now.
  const start = async (orgPrompts) => {
    await openHome(orgPrompts);
    await connected();
  };
  await start({ at: Date.now() - 3600e3, shown: {} });
  await app.waitForTimeout(4000);
  assert.equal(await none.count(), 0);
  await start({ at: Date.now() - 25 * 3600e3, shown: {} });
  await none.waitFor({ timeout: 20000 });
  assert.equal(await app.getByTestId('org-notice').count(), 0, 'one popup at a time');
  assert.match(await none.innerText(), /use the “Contact on Teams” button/);
  const chat = await none.getByTestId('org-contact').evaluate((a) => [a.textContent.trim(), a.href, a.target, a.rel]);
  assert.ok(chat[1].startsWith(`${TEAMS}&message=`));
  assert.match(new URL(chat[1]).searchParams.get('message'), /^Hello\. .* came without a configuration link\. .*settings revision 12\)$/);
  assert.deepEqual([chat[0], ...chat.slice(2)], ['Contact on Teams', '_blank', 'noopener noreferrer']);
  await none.getByTestId('org-prompt-later').click();
  const { orgPrompts } = await stored('orgPrompts');
  assert.ok(orgPrompts.shown.none > Date.now() - 60e3, 'its date kept: not again for 30 days');
  await start({ at: Date.now() - 2 * 86400e3, shown: orgPrompts.shown });
  await app.waitForTimeout(4000);
  assert.equal(await none.count(), 0);
  // Its button opens the setup on the link.
  await start({ at: 0, shown: { none: Date.now() - 31 * 86400e3 } });
  await none.waitFor({ timeout: 20000 });
  await none.getByTestId('org-prompt-add').click();
  await setup.getByTestId('setup-url').waitFor();
  assert.deepEqual(scriptErrors, []);
});

// The browser's policies need a managed computer: PO Boost's page is given what they would hold (chrome.storage.managed).
test('a link and key given by the organization\'s policies: proposed to who has other settings, filled in at first start, the key never asked', async () => {
  await publish({ revision: 20 }, [first]);
  const policy = { configurationLink: `${mock.url}${PATH}`, configurationKey: first.user };
  await app.addInitScript((v) => {
    if (globalThis.chrome?.storage?.managed) Object.defineProperty(chrome.storage, 'managed', { value: { get: async () => v } });
  }, policy);
  const setup = app.getByTestId('setup');
  const use = async () => {
    const loaded = app.waitForEvent('load');
    await setup.getByTestId('setup-use').click();
    await loaded;
  };
  await openHome();
  await connected();
  const given = app.getByTestId('org-prompt-given');
  await given.waitFor({ timeout: 20000 });
  assert.equal(await app.getByTestId('org-prompt-none').count(), 0);
  await given.getByTestId('org-prompt-later').click();
  let card = await openCard();
  assert.equal(await card.getByTestId('org-no-link').count(), 0);
  await card.getByTestId('org-given-go').click();
  await setup.getByTestId('setup-review').waitFor({ timeout: 20000 });
  assert.equal(await setup.getByTestId('setup-key').count(), 0, 'its key not asked');
  await use();
  await until(async () => (await revision()) === 20, { what: 'the settings from the link given' });
  assert.deepEqual([(await link()).keys, (await stored('orgLinks')).orgLinks.policy], [[first.user], policy.configurationLink]);
  card = await openCard();
  assert.equal(await card.getByTestId('org-given').count(), 0);

  // Moved to another link by the settings: nothing asked again.
  await publish({ revision: 21 }, [first], NEW_PATH);
  await publish({ revision: 21, updates: { link: `${mock.url}${NEW_PATH}` } }, [first]);
  await backgroundCheck();
  assert.deepEqual(Object.keys((await stored('orgLinks')).orgLinks.links), [`${mock.url}${NEW_PATH}`]);
  card = await openCard();
  assert.equal(await card.getByTestId('org-given').count(), 0);

  // First start: the link filled in, one button to choose.
  await app.evaluate(() => chrome.storage.local.clear());
  await app.goto(`chrome-extension://${extId}/app.html#home`);
  const reloaded = app.waitForEvent('load');
  await app.reload();
  await reloaded;
  await setup.getByTestId('setup-given').waitFor({ timeout: 20000 });
  assert.equal(await setup.getByTestId('setup-url').inputValue(), policy.configurationLink);
  assert.equal((await setup.innerText()).includes(first.user), false, 'the key not shown');
  await setup.getByTestId('setup-next').click();
  await setup.getByTestId('setup-review').waitFor({ timeout: 20000 });
  await use();
  await until(async () => (await revision()) === 21, { what: 'the settings saved at first start' });
  assert.deepEqual(scriptErrors, []);
});
