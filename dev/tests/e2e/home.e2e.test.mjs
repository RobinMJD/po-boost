// End-to-end test of Home by role and the data chip (1.66): the role chosen at the first start or in Settings & help changes
// what Home shows first (the user's own POs, what they monitor of everyone's, or both); the top bar says how old the data
// shown is, each source with when it was last read and a Refresh of its own. Against the local Talentia mock, in Chrome
// for Testing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { openPoBoost, until, pressHandled, localDay, pickFrom, optionsOf } from '../helpers/e2e.mjs';
import { closingOf } from '../../../extension/lib/team.js';

let mock;
let app;
let extId;
let closeBrowser;
const scriptErrors = [];
const shots = process.env.E2E_SHOTS;
const shot = async (name) => {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await app.screenshot({ path: path.join(shots, `${name}.png`) });
};

// Made-up POs: the user's two approved ones and one waiting for their manager in VDoc; colleagues' approved ones, one
// approved six months ago with nothing received since (dormant), and one in approval VDoc says nothing of.
const monthsAgo = (n) => {
  const d = new Date();
  d.setMonth(d.getMonth() - n, 2);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-02 00:00:00.0`;
};
const colleague = (login) => ({ fkDemandeur: login, createdBy: login.toUpperCase() });
const ORDERS = [
  { numeroEngagement: '95990', libelle: 'PRJ-09990 - Made-up consulting - A. SAMPLE', statusEngagement: '2', montantEngage: 12000, montantReception: 0 },
  { numeroEngagement: '95991', libelle: 'PRJ-09991 - Made-up licences', statusEngagement: '2', montantEngage: 8000, montantReception: 0 },
  { numeroEngagement: '95992', libelle: 'Waiting for my manager', statusEngagement: '8', montantEngage: 2500,
    vdoc: { step: 'Validation Niveau 1', waitingFor: ['Jane ROE'], circuit: ['Jane ROE'] } },
  { numeroEngagement: '95993', libelle: 'PRJ-09993 - Made-up audit', statusEngagement: '2', montantEngage: 6000, montantReception: 0, ...colleague('asmith') },
  { numeroEngagement: '95994', libelle: 'PRJ-09994 - Made-up hosting', statusEngagement: '2', montantEngage: 9000, montantReception: 0, dateValidation: monthsAgo(6), ...colleague('bdurand') },
  { numeroEngagement: '95995', libelle: 'A colleague\'s PO in approval', statusEngagement: '8', montantEngage: 1500, ...colleague('asmith'), vdoc: null },
];

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true, orders: ORDERS });
  ({ app, extId, close: closeBrowser } = await openPoBoost({ name: 'home', build: { base: mock.url }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

const stored = (keys) => app.evaluate((k) => chrome.storage.local.get(k), keys);
// The sections of Home, in their order.
const sections = () => app.locator('[data-testid="home-own"], [data-testid="home-monitor"]').evaluateAll((els) => els.map((e) => e.dataset.testid));
// Every button on Home has a type and a name (as the main e2e test's audit asks).
const unnamed = () => app.evaluate(() => [...document.querySelectorAll('#content button, #topbar button')]
  .filter((b) => b.getAttribute('type') !== 'button' || !((b.textContent || '').trim() || (b.getAttribute('aria-label') || '').trim())).map((b) => b.outerHTML.slice(0, 120)));
const chip = () => app.getByTestId('data-chip');
// Nothing being read: the chip says how old the data is.
const settled = () => app.waitForFunction(() => document.querySelector('[data-testid="data-chip"]')?.dataset.state === 'read', null, { timeout: 30000 });

test('the role chosen at the first start: a user who monitors sees what they follow of everyone\'s first, then their own', async () => {
  const welcome = app.getByTestId('welcome');
  await welcome.waitFor({ timeout: 20000 });
  assert.equal(await welcome.getByTestId('welcome-role-create').getAttribute('aria-pressed'), 'true', 'I create and receive by default');
  await welcome.getByTestId('welcome-role-monitor').click();
  assert.equal(await welcome.getByTestId('welcome-role-monitor').getAttribute('aria-pressed'), 'true');
  await welcome.getByTestId('welcome-advanced').click();
  await welcome.waitFor({ state: 'detached' });
  const saved = (await stored(['settings'])).settings;
  assert.deepEqual([saved.view, saved.role], ['advanced', 'monitor'], 'saved with the view');
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  assert.deepEqual(await sections(), ['home-monitor', 'home-own']);

  // Loaded unpacked here (developer mode): a local copy, said by the tab's icons, the logo and a tag by the version (1.66).
  const local = await app.evaluate(() => ({
    install: document.documentElement.dataset.install, icons: [...document.querySelectorAll('link[rel~="icon"]')].map((l) => l.getAttribute('href')),
    logo: document.querySelector('#brand .logo-mark img')?.getAttribute('src'), version: chrome.runtime.getManifest().version,
  }));
  assert.deepEqual(local, { install: 'local', icons: [`icons/dev/icon16.png?v=${local.version}`, `icons/dev/icon32.png?v=${local.version}`], logo: 'icons/dev/logo.svg', version: local.version });
  const tag = app.locator('#sidebar-foot .version').getByTestId('local-tag');
  assert.equal(await tag.innerText(), 'Local');
  assert.match(await tag.getAttribute('title'), /^Loaded unpacked, in developer mode/);
  // Double-click reloads it from its files (1.73): never during a write in some tab, and asked first (Cancel: nothing).
  assert.match(await tag.getAttribute('title'), /Double-click to reload it from its files\.$/);
  await app.evaluate(() => { window.__heldSend = new Promise((free) => { window.__freeSend = free; }); navigator.locks.request('po-boost-send', () => window.__heldSend); });
  await until(async () => (await app.evaluate(async () => (await navigator.locks.query()).held.some((l) => l.name === 'po-boost-send'))));
  await tag.dblclick();
  await app.getByText('Something is being sent or saved in a PO Boost tab: reload once it is done.').waitFor();
  assert.equal(await app.getByTestId('confirm-ok').count(), 0, 'not even asked');
  await app.evaluate(() => window.__freeSend());
  await until(async () => !(await app.evaluate(async () => (await navigator.locks.query()).held.some((l) => l.name === 'po-boost-send'))));
  await tag.dblclick();
  await app.getByText('Reload PO Boost from its files?').waitFor();
  await app.getByTestId('confirm-cancel').click();
  assert.equal(await app.evaluate(async () => Object.keys(await chrome.storage.local.get('reloadReopen')).length), 0, 'canceled: nothing asked of the background');
  assert.equal(await app.evaluate(() => document.documentElement.dataset.install), 'local', 'still here');
  if (shots) {
    await mkdir(shots, { recursive: true });
    await app.screenshot({ path: path.join(shots, '06-local-sidebar.png'), clip: { x: 0, y: 0, width: 300, height: 1000 } });
  }

  // The month's receipts across people: none done yet, the people with the most to do first, the way to the list.
  const team = app.getByTestId('home-team');
  await app.waitForFunction(() => Number(document.querySelector('[data-testid="home-team"]')?.dataset.all) >= 4, null, { timeout: 30000 });
  assert.equal(await team.getAttribute('data-done'), '0');
  assert.match(await team.getByTestId('home-team-done').innerText(), /^0 of \d+ done$/);
  assert.match(await team.getByTestId('home-team-left').innerText(), /days? left, due by \d{1,2} [A-Z][a-z]{2}|Was due by/);
  const behind = team.getByTestId('home-behind');
  assert.ok(await behind.count() >= 3, 'the user and two colleagues');
  // On the 1st, last month's receipts can still be entered: the colleague's PO without one is missing, so first.
  assert.equal(await behind.first().getAttribute('data-todo'), closingOf(localDay()).prev ? '1' : '2', 'those with a receipt missing first, then the most to do');
  assert.ok(await team.getByTestId('home-team-open').getAttribute('href'));

  // The approvals waiting longest: the user's PO, with who it waits for as VDoc says; a colleague's VDoc says nothing of.
  const waits = app.getByTestId('home-waits');
  await waits.locator('[data-testid="home-wait"][data-po="95992"]').waitFor({ timeout: 30000 });
  assert.match(await waits.locator('[data-testid="home-wait"][data-po="95992"]').innerText(), /Waiting for Jane ROE/);
  assert.match(await waits.locator('[data-testid="home-wait"][data-po="95995"]').innerText(), /Approver not known/);
  // Its link names the company: another company's PO of the same number is not opened instead (1.93.1).
  assert.match(await waits.locator('[data-testid="home-wait"][data-po="95992"] a').getAttribute('href'), /company=/);
  assert.equal(await waits.getAttribute('data-count'), '2');

  // Dormant commitments, everyone's, from what the lists said: the way to their report.
  const dormant = app.getByTestId('home-tile-dormant');
  await app.waitForFunction(() => Number(document.querySelector('[data-testid="home-tile-dormant"]')?.dataset.count) >= 1, null, { timeout: 30000 });
  assert.match(await dormant.getAttribute('href'), /^#reports\?report=dormant&scope=all$/);
  // A status filtered before, on Reports or the overview, does not empty what a link opens (1.100).
  await app.evaluate(() => {
    localStorage.setItem('poBoost.prefs', JSON.stringify({
      ...JSON.parse(localStorage.getItem('poBoost.prefs') || '{}'), 'reports.state': 'entry', 'overview.state': 'entry', 'overview.scope': 'mine',
    }));
    // As another tab's write would say it (no reload: the data stays "just read" for the tests after).
    window.dispatchEvent(new StorageEvent('storage', { key: 'poBoost.prefs' }));
  });
  await dormant.click();
  await app.waitForFunction(() => Number(document.querySelector('[data-testid="rp-dormant"]')?.dataset.count) >= 1, null, { timeout: 30000 });
  // Home's link when Reports is off.
  await app.evaluate(() => { location.hash = '#overview?scope=all'; });
  await app.waitForFunction(() => Number(document.querySelector('[data-testid="ov-dormant"]')?.dataset.count) >= 1, null, { timeout: 30000 });
  assert.equal(await app.getByTestId('ov-scope-all').getAttribute('aria-pressed'), 'true');
  await app.getByTestId('nav-home').click();
  await app.getByTestId('home-monitor').waitFor();
  // The user's own after: as before.
  assert.equal(await app.getByTestId('home-own').getByTestId('home-tile-receive').count(), 1);
  await settled();
  await shot('01-home-monitor');
  assert.deepEqual(scriptErrors, []);
});

test('the role changed in Settings & help: both (the user\'s own first), then I create and receive (Home as before)', async () => {
  await app.goto(`chrome-extension://${extId}/app.html#settings`);
  const role = app.getByTestId('pref-role');
  await role.waitFor();
  assert.equal(await role.getAttribute('data-value'), 'monitor');
  assert.deepEqual((await optionsOf(role)).map((o) => o.text), ['I create and receive (default)', 'I monitor', 'Both']);
  assert.equal(await app.getByTestId('settings-reset-general').isVisible(), true, 'not the default: Back to defaults offered');
  await pickFrom(role, 'both');
  await until(async () => (await stored(['settings'])).settings.role === 'both', { what: 'both saved' });
  await app.getByTestId('nav-home').click();
  await app.getByTestId('home-monitor').waitFor();
  assert.deepEqual(await sections(), ['home-own', 'home-monitor']);
  await app.getByTestId('home-team').waitFor();
  await shot('02-home-both');

  await app.goto(`chrome-extension://${extId}/app.html#settings`);
  await app.getByTestId('settings-reset-general').click();
  await until(async () => (await stored(['settings'])).settings.role === null, { what: 'back to the default: none chosen' });
  await app.getByTestId('nav-home').click();
  await app.getByTestId('home-own').waitFor();
  assert.deepEqual(await sections(), ['home-own']);
  assert.equal(await app.getByTestId('home-tile-dormant').count(), 0);
  await app.waitForFunction(() => document.querySelector('[data-testid="home-tile-receive"]')?.dataset.count === '2', null, { timeout: 30000 });
  assert.deepEqual(scriptErrors, []);
});

test('the data chip: how old the data is; each source with when it was read, refreshed on its own, said while it reads', async () => {
  await settled();
  assert.match(await chip().innerText(), /^Data (just read|\d+ min old)$/);
  assert.match(await chip().getAttribute('aria-label'), /^Data freshness: Data (just read|\d+ min old)$/, 'named for screen readers');
  assert.equal(await chip().getAttribute('aria-expanded'), 'false');
  await chip().click();
  const pop = app.getByTestId('data-pop');
  await pop.waitFor();
  assert.equal(await chip().getAttribute('aria-expanded'), 'true');
  const rows = pop.locator('li[data-testid^="data-src-"]');
  assert.deepEqual(await rows.evaluateAll((els) => els.map((e) => [e.dataset.testid, e.dataset.state])),
    [['data-src-lists', 'read'], ['data-src-full', 'read'], ['data-src-vdoc', 'read']]);
  for (const id of ['lists', 'full', 'vdoc']) assert.match(await pop.getByTestId(`data-when-${id}`).innerText(), /^Last read \d\d:\d\d · (just now|\d+ min ago)$/);
  await shot('03-data-chip');

  // Each source read again on its own, its line saying so until Talentia (or VDoc) answers; the chip too.
  const sources = [
    ['lists', ({ fn }) => fn === 'ENGDE'],
    ['full', ({ fn }) => fn === 'ENRDE'],
    ['vdoc', ({ path: p }) => p.startsWith('/vdoc/')],
  ];
  for (const [id, match] of sources) {
    const row = pop.getByTestId(`data-src-${id}`);
    const before = Number(await row.getAttribute('data-at'));
    const release = mock.hold(match);
    try {
      await pop.getByTestId(`data-refresh-${id}`).click();
      await app.waitForFunction((x) => document.querySelector(`[data-testid="data-src-${x}"]`)?.dataset.state === 'reading', id, { timeout: 10000 });
      assert.equal(await pop.getByTestId(`data-refresh-${id}`).getAttribute('aria-busy'), 'true');
      assert.equal(await chip().getAttribute('data-state'), 'reading');
      assert.equal(await chip().getByTestId('data-chip-wait').count(), 1, 'a small turning icon, no spinner');
      if (id === 'lists') await shot('04-data-chip-reading');
    } finally {
      release();
    }
    await app.waitForFunction(([x, at]) => {
      const el = document.querySelector(`[data-testid="data-src-${x}"]`);
      return el?.dataset.state === 'read' && Number(el.dataset.at) > at;
    }, [id, before], { timeout: 30000 });
  }
  assert.equal(await app.locator('.df-pop .spinner, .df .spinner').count(), 0);

  // Escape closes it, the focus back on the chip; a click elsewhere too.
  await pop.getByTestId('data-refresh-vdoc').focus();
  await pressHandled(app, 'Escape');
  assert.equal(await pop.isVisible(), false);
  assert.equal(await chip().getAttribute('aria-expanded'), 'false');
  assert.equal(await app.evaluate(() => document.activeElement?.dataset.testid), 'data-chip');
  await chip().click();
  await pop.waitFor();
  // A press on Home's date line, outside the pop: never a link or a tile, whatever the fonts and scroll make of the page.
  await app.getByTestId('home-date').dispatchEvent('pointerdown');
  assert.equal(await pop.isVisible(), false);
  // In French.
  await app.getByTestId('lang-fr').click();
  await app.waitForFunction(() => /^Données lues/.test(document.querySelector('[data-testid="data-chip-age"]')?.textContent || ''), null, { timeout: 10000 });
  await app.getByTestId('lang-en').click();
  assert.deepEqual(scriptErrors, []);
});

test('for every role, at start: what to check again today first, the pinned views, and the counts as last read, "as of" their time', async () => {
  // A PO to look at again today, and a pinned view (as Team and Purchase orders keep them).
  await app.evaluate(async (today) => {
    await chrome.storage.local.set({ poFollowups: { '999001|95990': { chases: [], next: today, note: 'Ask for the timesheet', at: Date.now() } } });
    await window.__poBoost.saveSettings({ savedViews: [{ id: 'v_month1', name: 'Month-end', pinned: true, state: { stage: 'active', filter: 'due' } }] });
  }, localDay());
  assert.equal((await stored(['settings'])).settings.role ?? null, null, 'I create and receive (the default)');
  // The lists as PO Boost kept them (ui/last-lists.js, a moment after each read).
  await until(async () => !!(await stored(['listSnapshot'])).listSnapshot, { what: 'the lists kept' });
  // Talentia not answering yet, as PO Boost opens: Home counts from the lists as last read.
  // PO Boost opened on Home, as it starts.
  await app.getByTestId('nav-home').click();
  await app.getByTestId('home-own').waitFor();
  const release = mock.hold(() => true);
  try {
    await app.reload();
    await app.getByTestId('home-own').waitFor();
    assert.equal(await app.getByTestId('session-pill').getAttribute('data-status'), 'connecting');
    const order = await app.locator('[data-testid="home-followups"], [data-testid="home-own"], [data-testid="home-views"]').evaluateAll((els) => els.map((e) => e.dataset.testid));
    assert.deepEqual(order, ['home-followups', 'home-own', 'home-views'], 'to check again first, the views after the counts');
    assert.equal(await app.getByTestId('fu-item').getAttribute('data-po'), '95990');
    assert.equal(await app.getByTestId('fu-open').count(), 0, 'not opened from the lists as last read');
    assert.match(await app.getByTestId('home-view').getAttribute('href'), /^#orders\?stage=active&filter=due&view=v_month1$/);
    assert.equal(await app.getByTestId('home-tile-receive').getAttribute('data-count'), '2', 'at once, without waiting for Talentia');
    const asOf = app.getByTestId('home-own').getByTestId('home-as-of');
    assert.match(await asOf.innerText(), /^as of \d\d:\d\d$/);
    assert.ok(Number(await asOf.getAttribute('data-at')) > 0);
    assert.deepEqual(await unnamed(), []);
    await shot('05-home-as-of');
    // A user who monitors: the same, the month across people counted from them too.
    await app.evaluate(() => window.__poBoost.saveSettings({ role: 'monitor' }));
    await app.getByTestId('home-monitor').waitFor();
    assert.deepEqual(await app.locator('[data-testid="home-followups"], [data-testid="home-monitor"], [data-testid="home-own"]').evaluateAll((els) => els.map((e) => e.dataset.testid)),
      ['home-followups', 'home-monitor', 'home-own']);
    await app.waitForFunction(() => Number(document.querySelector('[data-testid="home-team"]')?.dataset.all) >= 4, null, { timeout: 10000 });
    await app.getByTestId('home-monitor').getByTestId('home-as-of').waitFor();
    assert.deepEqual(await unnamed(), []);
  } finally {
    release();
  }
  // Read live: no "as of" left.
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  await app.waitForFunction(() => !document.querySelector('[data-testid="home-as-of"]'), null, { timeout: 30000 });
  assert.ok(Number(await app.getByTestId('home-team').getAttribute('data-all')) >= 4);
  await app.evaluate(() => window.__poBoost.saveSettings({ role: null, savedViews: null }));
  assert.deepEqual(scriptErrors, []);
});

test('a search without result cleared in one click; a refresh that failed said until one succeeds; Talentia not answering: Retry on each page, never "sign in"', async () => {
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  const row = app.locator('[data-testid="talentia-table"] tr[data-po="95990"]');
  await row.waitFor({ timeout: 30000 });
  await app.getByTestId('orders-filter').fill('nothing like it');
  await app.getByTestId('search-clear-empty').click();
  await row.waitFor();
  assert.equal(await app.getByTestId('orders-filter').inputValue(), '');

  // The button says "Refresh" again as soon as the read ends, read or failed: not at the next half minute.
  const refresh = app.getByTestId('orders-refresh');
  const readEnds = async (state) => {
    await app.waitForFunction(() => { const b = document.querySelector('[data-testid="orders-refresh"]'); return b.dataset.busy !== '1' && !b.disabled; }, null, { timeout: 30000 });
    await app.waitForFunction((want) => document.querySelector('[data-testid="orders-refresh"]').dataset.state === want, state, { timeout: 2000 });
    assert.match(await refresh.innerText(), /^Refresh/);
    assert.equal(await refresh.getAttribute('aria-busy'), 'false');
  };
  await refresh.click();
  await readEnds('fresh');
  const failed = app.getByTestId('orders-refresh-failed');
  assert.equal(await failed.count(), 0);
  await mock.setScenario({ listFailures: { ENRDE: 999, ENGDE: 999 } });
  try {
    await refresh.click();
    await failed.waitFor({ timeout: 30000 });
    await readEnds('fresh');
    assert.match(await failed.innerText(), /^The last refresh failed at \d\d:\d\d\.\s+Retry$/);
    assert.doesNotMatch(await app.locator('body').innerText(), /HTTP/);
    await shot('06-refresh-failed');
    // PO Boost opened while Talentia is down.
    await app.reload();
    await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'error', null, { timeout: 30000 });
    for (const [page, id] of [['home', 'home'], ['team', 'team'], ['person', 'person']]) {
      await app.evaluate((hash) => { location.hash = hash; }, page === 'person' ? '#person?login=asmith' : `#${page}`);
      await app.getByTestId(`${id}-unreachable`).waitFor();
      assert.match(await app.getByTestId(`${id}-unreachable`).innerText(), /Talentia isn't answering\. Try again in a few minutes\./, page);
      assert.equal(await app.getByTestId(`${id}-retry`).count(), 1, page);
      assert.equal(await app.getByTestId(`${id}-signin`).count(), 0, page);
      await shot(`07-unreachable-${page}`);
    }
    await app.getByTestId('nav-orders').click();
    await app.waitForFunction(() => /isn't answering/.test(document.querySelector('#content')?.innerText || ''));
    assert.doesNotMatch(await app.locator('#content').innerText(), /Sign in/);
    await shot('07-unreachable-orders');
  } finally {
    await mock.setScenario({ listFailures: null });
  }
  await app.getByTestId('nav-home').click();
  await app.getByTestId('home-retry').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  await app.getByTestId('home-unreachable').waitFor({ state: 'detached' });
  await app.getByTestId('nav-orders').click();
  await row.waitFor({ timeout: 30000 });
  assert.equal(await failed.count(), 0);
});

// The drafts counted on Home, on the Drafts tab (the number and the list) and in the search box.
const draftCounts = async (n) => {
  await app.getByTestId('nav-home').click();
  await app.locator(`[data-testid="home-tile-drafts"][data-count="${n}"]`).waitFor();
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-drafts').click();
  if (n) await app.locator('[data-testid="drafts-table"] tbody tr').nth(n - 1).waitFor();
  else await app.getByTestId('drafts-new').waitFor();
  assert.equal(await app.locator('[data-testid="drafts-table"] tbody tr').count(), n);
  await app.waitForFunction((want) => (document.querySelector('[data-testid="stage-drafts"] .count')?.textContent || '0') === want, String(n));
  await app.keyboard.press('Control+k');
  const input = app.getByTestId('palette-input');
  await input.fill('draft');
  await app.getByTestId('palette-list').waitFor();
  if (n) await app.locator('[data-testid="palette-option"][data-kind="draft"]').nth(n - 1).waitFor();
  assert.equal(await app.locator('[data-testid="palette-option"][data-kind="draft"]').count(), n);
  await pressHandled(app, 'Escape');
  await app.getByTestId('palette').waitFor({ state: 'detached' });
};
const current = () => app.evaluate(() => window.__poBoost.draft);
const allDrafts = () => app.evaluate(async () => (await chrome.storage.local.get('drafts')).drafts || {});

test('drafts: the one being filled in is counted and listed everywhere, opens as left, and a sent one is not a draft', async () => {
  await app.getByTestId('nav-new').click();
  await app.getByTestId('start-blank').click();
  await app.getByTestId('wizard-step-order').click();
  await app.getByTestId('description').fill('Made-up draft being filled in');
  const { id } = await current();
  // Left at once, before the delayed save: counted anyway.
  await draftCounts(1);
  const row = app.locator(`[data-testid="drafts-table"] tr[data-draft="${id}"]`);
  assert.equal(await row.getByTestId('draft-current').innerText(), 'Being filled in');
  // A filter set on another tab narrows nothing here: no Reset filters.
  await app.getByTestId('stage-active').click();
  await app.getByTestId('scope-all').click();
  await app.getByTestId('orders-reset-filters').waitFor();
  await app.getByTestId('stage-drafts').click();
  await row.waitFor();
  assert.equal(await app.getByTestId('orders-reset-filters').isHidden(), true);
  await app.getByTestId('stage-active').click();
  await app.getByTestId('scope-mine').click();
  await app.getByTestId('stage-drafts').click();
  // Its row opens it where it was left: the same draft, nothing said about a draft kept.
  await row.locator('.desc-cell').click();
  await app.getByTestId('wizard-step-order').waitFor();
  assert.match(await app.evaluate(() => location.hash), /^#new/);
  assert.equal(await app.getByTestId('description').inputValue(), 'Made-up draft being filled in');
  assert.equal((await current()).id, id);
  assert.equal(await app.locator('.toast', { hasText: 'kept' }).count(), 0);
  // Just sent (in the history, the form still on it): not a draft; an unknown result is to check.
  await app.evaluate(async (draftId) => chrome.storage.local.set({
    history: [{ id: 'h_test', draftId, poNumber: null, sentAt: Date.now(), draft: {}, amount: 0, phase: 'needs_attention', reason: 'after_header' }],
  }), id);
  await draftCounts(0);
  await app.getByTestId('nav-home').click();
  await app.locator('[data-testid="home-tile-check"][data-count="1"]').waitFor();
  // Cut short before any record: still listed, said so; finished: not listed.
  await app.evaluate(async (draftId) => chrome.storage.local.set({ history: [], journals: { [draftId]: { draftId, phase: 'needs_attention', history: [], updatedAt: Date.now() } } }), id);
  await draftCounts(1);
  await row.getByTestId('draft-sent').waitFor();
  // Dated as every journal is: the start's clean-up drops a finished one that looks old.
  await app.evaluate(async (draftId) => chrome.storage.local.set({ journals: { [draftId]: { draftId, phase: 'done', history: [], updatedAt: Date.now() } } }), id);
  await draftCounts(0);
  // Deleted from its menu: gone everywhere, and a new, empty one in the form.
  await app.evaluate(async () => chrome.storage.local.set({ journals: {} }));
  await draftCounts(1);
  await row.getByTestId('draft-menu').click();
  await app.getByTestId('draft-menu-delete').click();
  await app.getByTestId('confirm-ok').click();
  await draftCounts(0);
  assert.notEqual((await current()).id, id);
  assert.equal((await allDrafts())[id], undefined);
  await app.getByTestId('nav-new').click();
  await app.getByTestId('start-blank').waitFor();
  assert.equal(await app.getByTestId('start-continue').count(), 0);
});

test('a start (1.100): the old data is cleaned up once, after the first screen; what is saved meanwhile is kept', async () => {
  // When the clean-up reads everything it looks after, against when the menu was drawn.
  await app.addInitScript(() => {
    const local = globalThis.chrome?.storage?.local;
    if (!local) return;
    const get = local.get.bind(local);
    window.__cleanUps = [];
    window.__drawn = 0;
    local.get = (keys, ...rest) => {
      if (Array.isArray(keys) && keys.includes('companionExportCache') && keys.includes('listSnapshotFull')) window.__cleanUps.push(performance.now());
      return get(keys, ...rest);
    };
    new MutationObserver((_, observer) => {
      if (!document.querySelector('[data-testid="nav-orders"]')) return;
      window.__drawn = performance.now();
      observer.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  await app.reload();
  await app.getByTestId('nav-orders').waitFor();
  await app.evaluate(() => chrome.storage.local.set({ poNotes: { '999001|999001': { text: 'Made-up note kept', at: Date.now() } } }));
  await until(async () => (await app.evaluate(() => window.__cleanUps.length)) > 0, { what: 'the clean-up', timeout: 30000 });
  await app.waitForTimeout(1000);
  const { cleanUps, drawn } = await app.evaluate(() => ({ cleanUps: window.__cleanUps, drawn: window.__drawn }));
  assert.equal(cleanUps.length, 1, 'cleaned up once');
  assert.ok(drawn > 0 && cleanUps[0] - drawn > 2000, `after the first screen (drawn ${Math.round(drawn)} ms, cleaned ${Math.round(cleanUps[0])} ms)`);
  const notes = await app.evaluate(async () => (await chrome.storage.local.get('poNotes')).poNotes);
  assert.equal(notes['999001|999001']?.text, 'Made-up note kept');
  assert.deepEqual(scriptErrors, []);
});

test('a start that cannot read the data kept (1.100): said, with Reload, and nothing saved over it', async () => {
  await app.addInitScript(() => {
    const local = globalThis.chrome?.storage?.local;
    if (!local || !sessionStorage.getItem('failRead')) return;
    const get = local.get.bind(local);
    local.get = (keys, ...rest) => (Array.isArray(keys) && keys.includes('settings') ? Promise.reject(new Error('made-up read failure')) : get(keys, ...rest));
  });
  const read = () => app.evaluate(async () => Object.assign({}, ...await Promise.all(['settings', 'drafts', 'activeDraft'].map((k) => chrome.storage.local.get(k)))));
  const before = await read();
  await app.evaluate(() => sessionStorage.setItem('failRead', '1'));
  await app.reload();
  await app.getByTestId('data-unread').waitFor({ timeout: 10000 });
  await app.waitForTimeout(500);
  assert.deepEqual(await read(), before, 'nothing saved over it');
  assert.ok(scriptErrors.some((e) => e.includes('made-up read failure')));
  scriptErrors.splice(0);
  await app.evaluate(() => sessionStorage.removeItem('failRead'));
  await app.getByTestId('data-unread-reload').click();
  await app.getByTestId('nav-orders').waitFor();
  assert.deepEqual(scriptErrors, []);
});
