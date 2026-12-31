// End-to-end test of the owner of what this browser keeps (1.100, lib/data-owner.js): data of an earlier version is its
// user's without a word; another person signed in to Talentia, with access to POs or without, gets the locked page alone,
// in every tab, the popup and on the icon; the owner signed in again finds everything as they left it; "Delete the saved
// data and start with mine" leaves only the other person's, sync paused. Against the local mock, made-up people and POs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { openPoBoost, until, localDay } from '../helpers/e2e.mjs';

const shots = process.env.E2E_SHOTS;
const shot = async (page, name) => {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true });
};
const ADA = { id: 'JDOE', name: 'DOE John' };
const BEN = { id: 'BSAMPLE', name: 'SAMPLE Ben' };
const ADAS = [{ numeroEngagement: '95990', libelle: 'Secret consulting', raisonSocialeTiers: 'SUP-ADA-1', statusEngagement: '2', montantEngage: 12000, montantReception: 0,
  vdocInvoices: [{ number: 'INV-ADA-1', date: localDay(), amount: 3000, due: localDay() }] }];
const BENS = [{ numeroEngagement: '95880', libelle: 'Other licences', raisonSocialeTiers: 'SUP-TEST-2', statusEngagement: '2', montantEngage: 700, montantReception: 0 }];
const OF_ADA = /Secret consulting|95990|SUP-ADA-1|INV-ADA-1|Ask the supplier/;

const id = (page, name) => page.getByTestId(name);
const connected = (page) => page.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
const stored = (page, key) => page.evaluate(async (k) => (await chrome.storage.local.get(k))[k], key);

async function opened({ more = {} } = {}) {
  const errors = [];
  const mock = await startMockTalentia({ port: 0, autoSignedIn: true, orders: ADAS, person: ADA, ...more });
  // Each sign-in gives the browser another session cookie, as Talentia does: PO Boost tells sessions apart by it. The mock
  // answers a value it doesn't know with the person signed in now.
  const newCookie = (context) => context.addCookies([{ name: 'MOCK_SESSION', value: randomUUID(), url: mock.url, httpOnly: true }]);
  const po = await openPoBoost({ name: 'data-owner', build: { base: mock.url, org: mockOrganization(mock.url, { invoices: true }) }, errors, ready: newCookie }).catch(async (err) => { await mock.close(); throw err; });
  await po.app.emulateMedia({ reducedMotion: process.env.E2E_MOTION ? 'no-preference' : 'reduce' });
  const sessionMark = () => po.app.evaluate(async (base) => (await import('./lib/talentia/session-mark.js')).sessionMarkOf(chrome.cookies, base), mock.url);
  // No request is answered while the cookie and the person change: never the new person's answer under the old cookie.
  const signedInAs = async (person, more_ = {}) => {
    const release = mock.hold(() => true);
    try {
      const before = await sessionMark();
      await newCookie(po.context);
      const after = await sessionMark();
      assert.ok(before && after && before !== after, 'PO Boost sees another session');
      mock.expire('all');
      mock.setScenario({ person, vdocUser: person === BEN ? 'Ben SAMPLE' : 'John DOE', orders: person === BEN ? BENS : ADAS, autoSignedIn: true, access: true, receptionAccess: true, ...more_ });
    } finally {
      release();
    }
  };
  return { ...po, mock, errors, signedInAs, close: async () => { await po.close(); await mock.close(); } };
}
async function firstUse(app) {
  await id(app, 'welcome-advanced').click({ timeout: 20000 });
  // Closed once the choice is saved: settings written or the page reloaded before would lose it, and the welcome come back.
  await id(app, 'welcome').waitFor({ state: 'detached', timeout: 20000 });
  await connected(app);
  await until(async () => !!(await stored(app, 'dataOwner')), { what: 'the owner kept' });
}
// The locked page, and nothing of Ada's anywhere in the page.
async function isLockedPage(page) {
  await id(page, 'locked-page').waitFor({ timeout: 30000 });
  assert.doesNotMatch(await page.evaluate(() => document.documentElement.innerText + document.title), OF_ADA);
  assert.equal(await page.locator('#nav a, #nav button').count(), 0);
}

test('another person signed in: the locked page alone, everywhere; the owner back finds everything; starting afresh leaves only the other person\'s', { timeout: 240000 }, async () => {
  const w = await opened();
  try {
    const { app, context, extId, mock, signedInAs } = w;
    await firstUse(app);
    const url = `chrome-extension://${extId}/app.html`;
    assert.deepEqual([(await stored(app, 'dataOwner')).userId, (await stored(app, 'dataOwner')).name], ['jdoe', 'DOE John']);
    await app.evaluate(() => chrome.storage.local.set({ poNotes: { '999001|95990': { text: 'Ask the supplier', at: 1 } } }));
    await id(app, 'nav-orders').click();
    await app.locator('tr[data-po="95990"]').waitFor({ timeout: 20000 });
    await until(async () => !!(await app.evaluate(() => chrome.action.getBadgeText({}))), { what: 'the icon counts', timeout: 30000 });
    const second = await context.newPage();
    await second.goto(`${url}#orders`);
    await second.locator('tr[data-po="95990"]').waitFor({ timeout: 20000 });

    for (const access of [true, false]) {
      await signedInAs(BEN, { access, receptionAccess: access });
      await app.bringToFront();
      await app.reload();
      await isLockedPage(app);
      // The other tab leaves by itself.
      await isLockedPage(second);
      await until(async () => (await id(app, 'locked-page').getAttribute('data-who')) === 'other', { what: 'who is signed in' });
      assert.match(await id(app, 'locked-who').innerText(), /SAMPLE Ben/);
      for (const at of ['home', 'orders?po=95990', 'finance', 'invoices', 'budgets', 'settings?tab=data']) {
        await second.goto('about:blank');
        await second.goto(`${url}#${at}`);
        await isLockedPage(second);
        await second.keyboard.press('ControlOrMeta+k');
      }
      await isLockedPage(second);
      const popup = await context.newPage();
      await popup.goto(`chrome-extension://${extId}/popup.html`);
      await popup.getByText('Another person is signed in to Talentia').waitFor();
      assert.doesNotMatch(await popup.evaluate(() => document.body.innerText), OF_ADA);
      assert.deepEqual(await popup.locator('a, button').evaluateAll((els) => els.map((e) => e.dataset.testid)), ['pp-talentia', 'pp-app']);
      await popup.close();
      await until(async () => (await app.evaluate(() => chrome.action.getBadgeText({}))) === '', { what: 'the icon says nothing' });
      if (access) {
        await shot(app, 'locked-en');
        await id(app, 'lang-fr').click();
        await app.getByText('Ce navigateur contient').waitFor();
        await shot(app, 'locked-fr');
        await id(app, 'lang-en').click();
      }
      // Ada again: each tab where it was.
      await second.goto('about:blank');
      await second.goto(`${url}#orders?who=SAMPLE%20Ada`);
      await isLockedPage(second);
      // Its own check done first: one still running would find Ada and unlock before the button is clicked.
      await until(async () => (await id(second, 'locked-page').getAttribute('data-who')) === 'other', { what: 'who the second tab sees' });
      await signedInAs(ADA);
      await id(app, 'locked-check').click();
      await connected(app);
      await connected(second);
      assert.match(await second.evaluate(() => location.hash), /^#orders/);
      assert.equal((await stored(app, 'poNotes'))['999001|95990'].text, 'Ask the supplier');
      await id(app, 'nav-orders').click();
      await app.locator('tr[data-po="95990"]').waitFor({ timeout: 20000 });
    }

    // Found out by a tab at work, without a reload. Both tabs done reading first: one still at it would find Ben before
    // the click, and lock both.
    for (let last = -1; last !== mock.state.requests.length;) {
      last = mock.state.requests.length;
      await app.waitForTimeout(2000);
    }
    await signedInAs(BEN);
    await id(app, 'orders-refresh').click();
    await isLockedPage(app);
    await isLockedPage(second);
    assert.doesNotMatch(JSON.stringify(await app.evaluate(() => chrome.storage.local.get(null))), /Other licences|95880/, 'nothing of the other person saved with the owner\'s');

    // Refused while a send's outcome is not known.
    const key = await app.evaluate(async () => (await import('./lib/store.js')).KEYS.receipts);
    const receipts = await stored(app, key);
    await app.evaluate(([k, at]) => chrome.storage.local.set({ [k]: [{ id: 'r1', po: '95990', outcome: 'unknown', at }] }), [key, Date.now()]);
    await id(app, 'locked-fresh').click({ timeout: 20000 });
    await id(app, 'confirm-ok').click();
    await app.getByText('Nothing was deleted').waitFor();
    assert.ok(await stored(app, 'poNotes'));
    await app.evaluate(([k, v]) => (v === undefined ? chrome.storage.local.remove(k) : chrome.storage.local.set({ [k]: v })), [key, receipts]);

    // Both tabs on a page that names someone: Home for the next person.
    for (const page of [app, second]) await page.evaluate(() => { history.replaceState(null, '', '#orders?who=SAMPLE%20Ada'); });
    await id(app, 'locked-fresh').click();
    await shot(app, 'locked-confirm-en');
    await id(app, 'confirm-ok').click();
    await id(app, 'welcome-advanced').waitFor({ timeout: 30000 });
    for (const page of [app, second]) await until(async () => !/orders|who/.test(page.url()) && !(await id(page, 'locked-page').count()), { what: 'Home, not the last person\'s page' });
    await id(app, 'welcome-advanced').click();
    await connected(app);
    await until(async () => /95880/.test(JSON.stringify(await app.evaluate(() => chrome.storage.local.get(null)))), { what: 'the other person\'s list saved' });
    const all = await app.evaluate(async () => JSON.stringify([await chrome.storage.local.get(null), await chrome.storage.session.get(null), { ...localStorage }, { ...sessionStorage }]));
    assert.doesNotMatch(all, OF_ADA);
    assert.equal((await stored(app, 'dataOwner')).userId, 'bsample');
    assert.equal((await stored(app, 'profileSync')).paused, true);
    await id(app, 'nav-orders').click();
    await app.locator('tr[data-po="95880"]').waitFor({ timeout: 20000 });
    assert.equal(await app.locator('tr[data-po="95990"]').count(), 0);
    assert.equal(mock.state.requests.some((r) => /\/vdoc\//.test(r.path) && r.method === 'DELETE'), false);
    assert.deepEqual(w.errors, []);
  } finally {
    await w.close();
  }
});

test('data of an earlier version: its user\'s, without a word; the same person expired, offline or without access stays as before', { timeout: 120000 }, async () => {
  const w = await opened();
  try {
    const { app, mock, signedInAs } = w;
    await firstUse(app);
    await until(async () => /95990/.test(JSON.stringify(await stored(app, 'listSnapshot') || '')), { what: 'the lists kept' });
    await app.evaluate(async () => {
      await chrome.storage.local.set({ poNotes: { '999001|95990': { text: 'Ask the supplier', at: 1 } } });
      await chrome.storage.local.remove(['dataOwner', 'dataLock']);
    });
    await app.reload();
    await connected(app);
    await until(async () => (await stored(app, 'dataOwner'))?.userId === 'jdoe', { what: 'the owner known' });
    assert.equal((await stored(app, 'poNotes'))['999001|95990'].text, 'Ask the supplier');
    const stays = async (status) => {
      await app.reload();
      await app.waitForFunction((s) => document.querySelector('[data-testid="session-pill"]')?.dataset.status === s, status, { timeout: 30000 });
      assert.equal(await stored(app, 'dataLock'), undefined);
      await app.goto(`${app.url().split('#')[0]}#orders`);
      await app.locator('tr[data-po="95990"]').waitFor({ timeout: 20000 });
    };
    mock.expire('all');
    await stays('signed_out');
    await signedInAs({ id: ' jdoe ', name: 'DOE John' });
    await stays('connected');
    await signedInAs(ADA, { access: false, receptionAccess: false });
    await app.reload();
    await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'no_access', null, { timeout: 30000 });
    assert.equal(await stored(app, 'dataLock'), undefined);
    assert.equal(await id(app, 'locked-page').count(), 0);
    assert.deepEqual(w.errors, []);
  } finally {
    await w.close();
  }
});

test('a new user without access yet: the draft typed meanwhile is still there after a restart, nothing locked, and once access is given', { timeout: 120000 }, async () => {
  const none = { access: false, receptionAccess: false };
  const w = await opened({ more: none });
  try {
    const { app, signedInAs } = w;
    const status = (s) => app.waitForFunction((x) => document.querySelector('[data-testid="session-pill"]')?.dataset.status === x, s, { timeout: 30000 });
    await id(app, 'welcome-advanced').click({ timeout: 20000 });
    await status('no_access');
    await until(async () => (await stored(app, 'dataOwner'))?.userId === 'jdoe', { what: 'the owner known' });
    await id(app, 'nav-new').click();
    await id(app, 'wizard-step-order').click();
    await id(app, 'description').fill('Typed before access');
    await until(async () => /Typed before access/.test(JSON.stringify(await stored(app, 'drafts') || '')), { what: 'the draft saved' });
    for (const more of [none, {}]) {
      await signedInAs(ADA, more);
      await app.reload();
      await status(more === none ? 'no_access' : 'connected');
      assert.equal(await id(app, 'locked-page').count(), 0);
      assert.notEqual((await stored(app, 'dataLock'))?.locked, true);
      await id(app, 'nav-new').click();
      assert.equal(await id(app, 'description').inputValue(), 'Typed before access');
    }
    // Hers now: another person is locked out, without access either.
    await signedInAs(BEN, none);
    await app.reload();
    await isLockedPage(app);
    assert.deepEqual(w.errors, []);
  } finally {
    await w.close();
  }
});

test('VDoc signed in as somebody else: their invoices neither shown nor saved, the owner\'s with their date; "This is me"', { timeout: 180000 }, async () => {
  const w = await opened();
  try {
    const { app, mock } = w;
    const OF_BEN = /INV-BEN-1|SUP-BEN-1/;
    const vdocAs = async (vdocUser, theirs) => {
      mock.expire('vdoc');
      mock.setScenario({ vdocUser });
      mock.state.looseInvoices = theirs ? [{ number: 'INV-BEN-1', piece: '690001', date: localDay(), amount: 500, supplier: 'SUP-BEN-1', due: localDay() }] : [];
      for (const s of mock.state.sessions.values()) s.vdoc = true;
    };
    const all = () => app.evaluate(async () => JSON.stringify([await chrome.storage.local.get(null), await chrome.storage.session.get(null)]));
    const clean = async (what) => {
      assert.doesNotMatch(await app.evaluate(() => document.body.innerText), OF_BEN, `${what}: shown`);
      assert.doesNotMatch(await all(), OF_BEN, `${what}: saved`);
    };
    const page = `${app.url().split('#')[0]}#`;
    await firstUse(app);
    await app.evaluate(async () => {
      const { settings } = await chrome.storage.local.get('settings');
      await chrome.storage.local.set({ settings: { ...settings, features: { ...settings?.features, payStatus: true, payToCheck: true } } });
    });
    await app.reload();
    await connected(app);
    await id(app, 'nav-orders').click();
    await id(app, 'orders-invoices').click();
    await app.getByText('INV-ADA-1').first().waitFor({ timeout: 20000 });
    await until(async () => (await stored(app, 'dataOwner')).vdocName === 'John DOE', { what: 'the name in VDoc kept' });

    // Named: the notice, and the owner's saved invoices.
    await vdocAs('Ben SAMPLE', true);
    await id(app, 'pay-refresh').click();
    const notice = id(app, 'pay-other-user');
    await notice.waitFor({ timeout: 20000 });
    assert.match(await notice.innerText(), /VDoc is signed in as Ben SAMPLE[\s\S]*\d{4}-\d{2}-\d{2}/);
    assert.equal(await app.getByText('INV-ADA-1').count() > 0, true);
    await shot(app, 'vdoc-other-invoices-en');
    await clean('named');
    await app.goto(`${page}orders?stage=all`);
    await app.reload();
    await connected(app);
    const banner = id(app, 'vdoc-banner');
    await banner.getByTestId('vdoc-this-is-me').waitFor({ timeout: 20000 });
    await shot(app, 'vdoc-other-orders-en');
    await clean('named, on the orders');

    // Nobody named: their invoices alone while the page shows them, never kept.
    await vdocAs('', true);
    await app.evaluate(() => chrome.storage.session.remove('vdocInvoices'));
    await app.goto(`${page}invoices`);
    await app.reload();
    await connected(app);
    await id(app, 'pay-unnamed').waitFor({ timeout: 30000 });
    await shot(app, 'vdoc-unnamed-en');
    assert.doesNotMatch(await all(), OF_BEN, 'nobody named: saved');
    assert.equal(await app.getByText('INV-ADA-1').count() > 0, true);

    // Signed out: the owner's saved ones only.
    mock.expire('vdoc');
    await id(app, 'pay-refresh').click();
    await id(app, 'pay-signed-out').waitFor({ timeout: 20000 });
    assert.equal(await app.getByText('INV-ADA-1').count() > 0, true);
    await clean('signed out');

    // The same person, whose name changed in VDoc.
    await vdocAs('John OTHERNAME', false);
    await app.reload();
    await connected(app);
    await id(app, 'pay-other-user').getByTestId('vdoc-this-is-me').click({ timeout: 30000 });
    await id(app, 'pay-coverage').waitFor({ timeout: 20000 });
    await id(app, 'pay-other-user').waitFor({ state: 'detached' });
    assert.equal(await id(app, 'pay-unnamed').count(), 0);
    assert.equal((await stored(app, 'dataOwner')).vdocName, 'John OTHERNAME');
    await app.goto(`${page}orders?stage=all`);
    await app.locator('[data-testid="vdoc-banner"]').waitFor({ state: 'hidden' });
    assert.deepEqual(w.errors, []);
  } finally {
    await w.close();
  }
});

test('the data deleted for another person while a tab opens, on the application or on the locked page: started again, on Home; the owner back meanwhile keeps the address', { timeout: 180000 }, async () => {
  const w = await opened();
  try {
    const { app } = w;
    await firstUse(app);
    // The data as this tab reads it first, then changed elsewhere before the page it opens has started (once: window.name).
    await app.addInitScript(() => {
      const asked = globalThis.name && globalThis.chrome?.storage?.local ? JSON.parse(globalThis.name) : null;
      if (!asked) return;
      const { local } = chrome.storage;
      const get = local.get.bind(local);
      local.get = async (keys) => {
        const read = await get(keys);
        if (!globalThis.name || ![keys].flat().includes('dataLock')) return read;
        globalThis.name = '';
        // As it is read, or once the page chosen from it is being imported.
        if (asked.importing) setTimeout(() => local.set(asked.next));
        else await local.set(asked.next);
        return read;
      };
    });
    const lock = { generation: 'lock-1', locked: true, name: 'SAMPLE Ben', at: 1 };
    const fresh = (n) => ({ dataGeneration: `data-${n}`, dataLock: { ...lock, locked: false } });
    let loads = 0;
    app.on('domcontentloaded', () => { loads += 1; });
    const opens = async (now, next, importing) => {
      await app.evaluate(async ([values, asked]) => {
        history.replaceState(null, '', '#orders?who=SAMPLE%20Ada');
        sessionStorage.setItem('orders.advanced', 'SAMPLE');
        await chrome.storage.local.set(values);
        globalThis.name = JSON.stringify(asked);
      }, [now, { next, importing }]);
      loads = 0;
      await app.reload();
      await connected(app);
      const seen = await app.evaluate(() => [location.hash, sessionStorage.getItem('orders.advanced'), globalThis.name]);
      assert.equal(loads, 2, 'started again once');
      return seen;
    };
    let n = 0;
    for (const importing of [false, true]) {
      for (const was of [{ ...lock, locked: false }, lock]) {
        const [hash, filters] = await opens({ dataLock: was }, fresh(n += 1), importing);
        assert.doesNotMatch(hash, /who|orders/, `Home (${n})`);
        assert.equal(filters, null);
      }
      const [hash, filters] = await opens({ dataLock: lock }, { dataLock: { ...lock, locked: false } }, importing);
      assert.match(hash, /^#orders/);
      assert.equal(filters, 'SAMPLE');
    }
    assert.deepEqual(w.errors, []);
  } finally {
    await w.close();
  }
});

test('the data kept cannot be read as a tab opens, on the application or on the locked page: said, with Reload, the application not even loaded, and nothing deleted elsewhere comes back', { timeout: 180000 }, async () => {
  const w = await opened();
  try {
    const { app, context, extId } = w;
    await firstUse(app);
    // window.name: which read of the opening mark fails, once ('boot': the first; 'locked': the locked page's own).
    await app.addInitScript(() => {
      const failing = globalThis.name;
      if (!failing || !globalThis.chrome?.storage?.local) return;
      globalThis.name = '';
      const { local } = chrome.storage;
      const get = local.get.bind(local);
      const set = local.set.bind(local);
      let failed = false;
      globalThis.saved = 0;
      local.get = (keys, ...rest) => {
        if (failed || !Array.isArray(keys) || !keys.includes('dataLock') || keys.includes('settings') !== (failing === 'locked')) return get(keys, ...rest);
        failed = true;
        return Promise.reject(new Error('made-up read failure'));
      };
      local.set = (...args) => { globalThis.saved += 1; return set(...args); };
    });
    const other = await context.newPage();
    await other.goto(`chrome-extension://${extId}/popup.html`);
    const unread = async (failing) => {
      await app.evaluate((name) => { globalThis.name = name; }, failing);
      await app.reload();
      await id(app, 'data-unread').waitFor({ timeout: 10000 });
      const loaded = await app.evaluate(() => performance.getEntriesByType('resource').map((r) => new URL(r.name).pathname));
      assert.equal(loaded.includes('/app.js'), false, 'the application is not loaded');
      assert.equal(await app.evaluate(() => globalThis.saved), 0);
      assert.ok(w.errors.some((e) => e.includes('made-up read failure')));
      w.errors.splice(0);
    };
    // This page's choices, synced; then everything deleted elsewhere while the error is shown.
    await app.evaluate(() => {
      localStorage.setItem('po-boost.hideMoney', '1');
      return chrome.storage.local.set({ profileSync: { on: true }, profileSyncPage: { hideMoney: true, prefs: { 'orders.company': ['999001'] } } });
    });
    await unread('boot');
    await other.evaluate(async () => {
      localStorage.clear();
      await chrome.storage.local.set({ dataGeneration: 'data-2' });
      await chrome.storage.local.set({ profileSyncPage: { hideMoney: true, prefs: { 'orders.company': ['999001'] } } });
    });
    await app.waitForTimeout(500);
    assert.deepEqual(await app.evaluate(() => [localStorage.length, globalThis.saved]), [0, 0]);
    await other.evaluate(() => chrome.storage.local.remove(['profileSync', 'profileSyncPage']));
    await id(app, 'data-unread-reload').click();
    await connected(app);

    await w.signedInAs(BEN);
    await app.reload();
    await isLockedPage(app);
    await unread('locked');
    await id(app, 'data-unread-reload').click();
    await isLockedPage(app);
    assert.deepEqual(w.errors, []);
  } finally {
    await w.close();
  }
});
