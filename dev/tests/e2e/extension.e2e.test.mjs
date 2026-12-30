// End-to-end test: the real extension in Chrome for Testing against the local Talentia mock.
// Run: node --test tests/e2e   (from po-boost/dev). Screenshots go to $E2E_SHOTS (optional).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { unprotectBackup } from '../../../extension/lib/protect.js';
import { daysLeftUntil, alertLevel, dayTimeLeft, receiptDueDay } from '../../../extension/lib/receipt-months.js';
import { unzip } from '../helpers/unzip.mjs';
import { openPoBoost, localDay, localMonth, keyHandled, pressHandled, until, pickFrom, optionsOf, confirmCopy } from '../helpers/e2e.mjs';
import { EARLIER_FORMATS } from '../../../extension/lib/backup.js';

let mock;
let context;
let extId;
let app;
let closeBrowser;
const shots = process.env.E2E_SHOTS || '';
// Every script error of the PO Boost page during the whole run (checked by the last test).
const scriptErrors = [];

async function shot(page, name) {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: false });
}

// The mock's control endpoints, with this run's secret.
const control = (name, init = {}) => fetch(`${mock.url}/__mock/${name}`, { ...init, headers: { ...init.headers, 'x-mock-secret': mock.secret } });

async function mockState() {
  return (await control('state')).json();
}

async function mockRequests() {
  return (await control('requests')).json();
}

async function pick(page, testId, query, code) {
  const box = page.getByTestId(testId);
  const selected = box.getByTestId(`${testId}-selected`);
  if (await selected.count()) await selected.click();
  const input = box.getByTestId(`${testId}-input`);
  await input.click();
  if (query) await input.fill(query);
  const option = box.locator(`.combo-opt[data-code="${code}"]`);
  await option.waitFor({ timeout: 15000 });
  await option.click();
  await box.getByTestId(`${testId}-selected`).waitFor();
}

// Start over: an empty draft (or one already sent) is replaced without a question, any other one after a confirmation.
// Done once another draft is the one edited.
async function startOver(page) {
  const draft = await page.evaluate(() => window.__poBoost.draft.id);
  await page.getByTestId('clear-draft').click();
  await page.waitForFunction((id) => document.querySelector('[data-testid="confirm-ok"]') || window.__poBoost.draft.id !== id, draft);
  if (await page.getByTestId('confirm-ok').count()) await page.getByTestId('confirm-ok').click();
  await page.waitForFunction((id) => window.__poBoost.draft.id !== id, draft);
}

// Leaves no dialog open (a failed test must not block the next ones).
async function closeDialogs(page) {
  for (let i = 0; i < 5 && await page.locator('.modal-backdrop').count(); i++) await pressHandled(page, 'Escape');
}

// A PO's page shows one section at a time (1.62): its tab, chosen.
async function poTab(scope, id) {
  const tab = scope.getByTestId(`pd-tab-${id}`);
  await tab.click();
  await scope.getByTestId(`pd-panel-${id}`).waitFor();
}

async function pillStatus(page) {
  return page.getByTestId('session-pill').getAttribute('data-status');
}

async function waitStatus(page, status, timeout = 20000) {
  await page.waitForFunction((s) => document.querySelector('[data-testid="session-pill"]')?.dataset.status === s, status, { timeout });
}

// The "PO Boost" tab group of the sign-in tabs (1.44): how many tabs it holds, its title, whether it is collapsed, and
// whether PO Boost's own tab is the active one.
async function authGroup(page) {
  return page.evaluate(async () => {
    const grouped = (await chrome.tabs.query({})).filter((t) => t.groupId >= 0);
    const group = grouped.length ? await chrome.tabGroups.get(grouped[0].groupId) : null;
    return { tabs: grouped.length, title: group?.title ?? null, collapsed: group?.collapsed ?? null, poBoostActive: (await chrome.tabs.getCurrent()).active };
  });
}

// One loading animation at a time (1.44.3): every endless animation running on a visible element of PO Boost's page is
// sampled every 50 ms. A placeholder's bars count as one; a PO's state shown as moving (a due month's dot, the approval
// step running, the timeline's current step) is not a wait and is left out, nor are the small icons marking where data
// is still on its way (1.49, .data-wait: one was asked for at each place). Each set of two or more waits is recorded
// once, with the test and the page it was on; the last test says them all.
const SPINNER_WATCH = `(() => {
  if (window.__spinWatch) return;
  window.__spinWatch = true;
  const STATE = /(^|\\s)(lc-dot|lc-seg|tl-pulse)(\\s|$)/;
  const where = (el) => {
    const owner = el.closest('[data-testid]');
    return [owner?.dataset.testid || el.tagName.toLowerCase(), typeof el.className === 'string' ? el.className.split(' ')[0] : ''].filter(Boolean).join('.');
  };
  setInterval(() => {
    let running = [];
    try { running = document.getAnimations(); } catch { return; }
    const units = new Map();
    for (const a of running) {
      if (a.playState !== 'running' || a.effect?.getTiming().iterations !== Infinity) continue;
      const el = a.effect.target;
      if (!el?.isConnected || typeof el.className !== 'string' || STATE.test(el.className) || el.closest('.data-wait')) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.bottom < 0 || r.top > innerHeight || getComputedStyle(el).visibility === 'hidden') continue;
      const unit = el.classList.contains('skeleton') ? el.parentElement : el;
      units.set(unit, where(el) + (a.effect.pseudoElement || ''));
    }
    if (units.size < 2) return;
    const key = [...units.values()].sort().join(' + ');
    const all = JSON.parse(localStorage.getItem('__spin') || '{}');
    if (!all[key]) all[key] = { test: localStorage.getItem('__spinTest') || '', page: location.hash };
    localStorage.setItem('__spin', JSON.stringify(all));
  }, 50);
})();`;

before(async () => {
  mock = await startMockTalentia({ port: 0 });
  ({ context, app, extId, close: closeBrowser } = await openPoBoost({ name: 'e2e', build: { base: mock.url }, errors: scriptErrors }));
  await app.waitForSelector('[data-testid="session-pill"]');
  // Once PO Boost is open (it would otherwise open a tab of its own as it installs). E2E_MOTION=1: animations as on most
  // computers (headless Chromium may ask for reduced motion).
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.addInitScript(SPINNER_WATCH);
  await app.evaluate(SPINNER_WATCH);
});

beforeEach(async (t) => {
  if (app) await app.evaluate((name) => localStorage.setItem('__spinTest', name), t.name).catch(() => {});
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

const paths = (requests) => requests.map((r) => r.path.split('?')[0]);

test('first start: PO Boost asks once for the simplified or the advanced view, in the language chosen there', async () => {
  const welcome = app.getByTestId('welcome');
  await welcome.waitFor();
  // Nothing closes it but a choice.
  await app.keyboard.press('Escape');
  await app.mouse.click(4, 4);
  assert.equal(await welcome.count(), 1, 'still asking');
  assert.equal(await welcome.getByTestId('modal-close').isVisible(), false, 'no close button');
  // In French, then in English again: the dialog and the page behind it follow.
  await welcome.getByTestId('welcome-lang-fr').click();
  await welcome.getByText('Bienvenue dans PO Boost').waitFor();
  assert.equal(await app.getByTestId('nav-home').innerText(), 'Accueil');
  await welcome.getByTestId('welcome-lang-en').click();
  await welcome.getByText('Welcome to PO Boost').waitFor();
  assert.match(await welcome.locator('[data-view="advanced"]').innerText(), /Templates[\s\S]*Approvals in VDoc[\s\S]*Favorites and tags[\s\S]*Received against time/);
  assert.match(await welcome.locator('[data-view="simple"]').innerText(), /New purchase order[\s\S]*Purchase orders: approvals, receipts[\s\S]*Backups/);
  assert.deepEqual(await auditUi(app), [], 'welcome');
  await shot(app, '00-welcome');
  await welcome.getByTestId('welcome-advanced').click();
  await welcome.waitFor({ state: 'detached' });
  assert.equal((await storage(app, ['settings'])).settings.view, 'advanced');
  await app.reload();
  // Started (the welcome is opened, or not, before connecting).
  await waitStatus(app, 'signed_out');
  assert.equal(await app.getByTestId('welcome').count(), 0, 'asked once');
});

test('signed out at first, then signs in through the SSO tab (a "PO Boost" tab group, in the background) and the portal\'s Finance tile', async () => {
  await waitStatus(app, 'signed_out');
  assert.equal(await app.getByTestId('nav-home').getAttribute('aria-current'), 'page', 'PO Boost opens on Home');
  await app.getByTestId('home-signed-out').waitFor();
  assert.equal(await app.getByTestId('home-tile-approval').getAttribute('data-count'), '', 'not known before signing in');
  await shot(app, '01-signed-out');
  const popupPromise = context.waitForEvent('page');
  await app.getByTestId('signin-button').click();
  const popup = await popupPromise;
  await popup.waitForLoadState();
  // A tab of a collapsed "PO Boost" group, in the background: PO Boost keeps the focus.
  assert.deepEqual(await authGroup(app), { tabs: 1, title: 'PO Boost', collapsed: true, poBoostActive: true });
  // Microsoft (the mock's page) waits for the user: the tab comes forward, and PO Boost says what to do there.
  await app.locator('[data-testid="signin-progress"][data-shown="true"]').waitFor({ timeout: 15000 });
  assert.match(await app.getByTestId('signin-progress').innerText(), /Microsoft asks you something in the Talentia tab/);
  assert.deepEqual(await authGroup(app), { tabs: 1, title: 'PO Boost', collapsed: false, poBoostActive: false });
  const closed = popup.waitForEvent('close', { timeout: 30000 });
  await popup.locator('#mock-signin').click();
  await waitStatus(app, 'connected', 30000);
  await closed;
  await waitUntil(app, async () => (await chrome.tabs.getCurrent()).active);
  const seen = paths(await mockRequests());
  for (const step of ['/talentiaAuth/callback', '/talentiaAdmin/MyApps', '/talentiaAdmin/SSOServlet']) assert.ok(seen.includes(step), step);
  // "Talentia" in the pill opens Talentia Finance in a new tab.
  const link = app.getByTestId('open-talentia-link');
  assert.equal(await link.innerText(), 'Talentia');
  const talentiaTab = context.waitForEvent('page');
  await link.click();
  const opened = await talentiaTab;
  assert.match(new URL(opened.url()).pathname, /^\/talentiafinance\//);
  await opened.close();
  await app.bringToFront();
  await waitStatus(app, 'connected');
});

test('the page builds its DOM without markup: no inline handler accepted, icons made of SVG elements', async () => {
  const out = await app.evaluate(async () => {
    const { h, icon } = await import(chrome.runtime.getURL('ui/dom.js'));
    let refused = false;
    try {
      h('div', { onclick: 'alert(1)' });
    } catch (err) {
      refused = err instanceof TypeError;
    }
    const svg = icon('check').querySelector('svg');
    return { refused, ns: svg?.namespaceURI, shapes: svg?.children.length > 0 };
  });
  assert.deepEqual(out, { refused: true, ns: 'http://www.w3.org/2000/svg', shapes: true });
});

test('the page runs under its security policy: other servers and markup are refused', async () => {
  const from = scriptErrors.length;
  const out = await app.evaluate(async () => {
    const seen = new Set();
    let reported;
    const both = new Promise((resolve) => { reported = resolve; });
    const note = (e) => {
      seen.add(e.effectiveDirective);
      if (seen.size === 2) reported();
    };
    document.addEventListener('securitypolicyviolation', note);
    const fetched = await fetch('https://example.invalid/').then(() => 'loaded', (err) => err.name);
    let markup = 'assigned';
    try {
      document.createElement('div').innerHTML = '<b>x</b>';
    } catch (err) {
      markup = err.name;
    }
    // Each refusal is reported as an event, after it: both are waited for (5 s at most, then what came is said).
    await Promise.race([both, new Promise((resolve) => setTimeout(resolve, 5000))]);
    document.removeEventListener('securitypolicyviolation', note);
    return { fetched, markup, violations: [...seen].sort() };
  });
  // Chrome reports both refusals on the console too, a moment after: expected here, so they are not script errors.
  const expected = (e) => /example\.invalid|TrustedHTML/.test(e);
  await until(() => [/example\.invalid/, /TrustedHTML/].every((re) => scriptErrors.slice(from).some((e) => re.test(e))), { timeout: 10000, what: 'both refusals on the console' });
  scriptErrors.splice(from, scriptErrors.length - from, ...scriptErrors.slice(from).filter((e) => !expected(e)));
  assert.deepEqual(out, { fetched: 'TypeError', markup: 'TypeError', violations: ['connect-src', 'require-trusted-types-for'] });
});

test('guided creation: a start, then one step at a time saying what is left; the steps in any order; One page remembered', async () => {
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  await app.getByTestId('nav-new').click();
  const start = app.getByTestId('np-start');
  await start.waitFor();
  assert.equal(await app.evaluate(() => location.hash), '#new?step=start', 'an empty draft opens on the start');
  assert.equal(await app.getByTestId('nav-new').getAttribute('aria-current'), 'page');
  assert.equal(await app.locator('#nav a').first().getAttribute('data-testid'), 'nav-new', 'the button above the menu');
  await start.getByTestId('start-templates').getByText(/None yet|Aucun pour/).waitFor();
  await start.getByTestId('start-orders').waitFor();
  assert.equal(await app.getByTestId('start-continue').count(), 0, 'nothing to continue');
  await app.waitForFunction(() => document.activeElement?.dataset.testid === 'start-search');
  assert.deepEqual(await auditUi(app), [], 'start');
  await shot(app, '01b-start');
  // A search narrows what can be reused; Escape clears it; Enter on an empty search starts from scratch.
  const search = app.getByTestId('start-search');
  await search.fill('zzzz nothing');
  await start.getByTestId('start-no-match').waitFor();
  await search.press('Escape');
  assert.equal(await search.inputValue(), '');
  await search.press('Enter');
  await app.waitForFunction(() => location.hash === '#new?step=supplier');
  // The page follows its address on hashchange, a moment after it.
  await app.waitForFunction(() => document.querySelector('[data-testid="wizard-step-supplier"]')?.getAttribute('aria-current') === 'step');
  assert.equal(await app.getByTestId('description').isVisible(), false, 'one step at a time');
  assert.equal(await app.getByTestId('wizard-step-send').isDisabled(), false, 'Review & send leads to what is missing');
  // Next with nothing chosen: what is left is said, and the step stays.
  await app.getByTestId('wizard-next').click();
  await app.getByTestId('wizard-left').getByText(/1 thing left|Encore 1 élément/).waitFor();
  assert.equal(await app.evaluate(() => location.hash), '#new?step=supplier');
  await pick(app, 'supplier', 'north', 'SUP-TEST-1');
  await app.getByTestId('wizard-left').getByText(/1 thing left|Encore 1 élément/).waitFor({ state: 'detached' });
  await app.getByTestId('wizard-next').click();
  await app.waitForFunction(() => location.hash === '#new?step=order');
  await app.getByTestId('wizard-guide').getByText(/Approvers read|Les approbateurs/).waitFor();
  await app.waitForFunction(() => document.activeElement?.dataset.testid === 'description');
  assert.equal(await app.getByTestId('wizard-step-supplier').locator('xpath=..').getAttribute('data-state'), 'done');
  await app.getByTestId('description').fill('E2E guided');
  // Ctrl+Enter goes on once the step is complete; until then it says what is left.
  await app.keyboard.press('Control+Enter');
  await app.getByTestId('wizard-left').getByText(/things left|éléments à remplir/).waitFor();
  assert.equal(await app.evaluate(() => location.hash), '#new?step=order');
  // The steps open in any order; a step left with something to do says how much.
  await app.getByTestId('wizard-step-lines').click();
  await app.waitForFunction(() => location.hash === '#new?step=lines');
  await app.getByTestId('wizard-left-order').waitFor();
  assert.equal(await app.getByTestId('wizard-step-order').locator('xpath=..').getAttribute('data-state'), 'todo');
  // No article guide in the organization's file (1.88): no Budget categories, nothing under the item.
  assert.equal(await app.getByTestId('ag-open').isVisible(), false);
  assert.equal(await app.getByTestId('item-guide').isVisible(), false);
  assert.deepEqual(await auditUi(app), [], 'a step');
  await shot(app, '01c-step-lines');
  // Review & send first goes to what is missing, on its step.
  await app.getByTestId('wizard-step-send').click();
  await app.waitForFunction(() => location.hash === '#new?step=order');
  assert.equal(await app.getByTestId('review-modal').count(), 0, 'not reviewed while something is missing');
  // Back on the start, the draft being filled in can be continued.
  await app.getByTestId('wizard-back').click();
  await app.getByTestId('wizard-back').click();
  await app.waitForFunction(() => location.hash === '#new?step=start');
  await app.getByTestId('start-continue').getByText('E2E guided').waitFor();
  await app.getByTestId('start-continue').click();
  await app.waitForFunction(() => location.hash === '#new?step=order');
  // A reload keeps the step.
  await waitUntil(app, async () => Object.values((await chrome.storage.local.get('drafts')).drafts || {}).some((d) => d.description === 'E2E guided'));
  await app.reload();
  await app.waitForSelector('[data-testid="session-pill"]');
  await app.getByTestId('wizard-guide').getByText(/Approvers read|Les approbateurs/).waitFor();
  assert.equal(await app.getByTestId('description').inputValue(), 'E2E guided');
  await waitStatus(app, 'connected', 30000);
  // One page: the whole form, and the choice is remembered.
  await app.getByTestId('create-mode-page').click();
  await app.waitForFunction(() => location.hash === '#new');
  await app.getByTestId('start-from').waitFor();
  assert.deepEqual([await app.getByTestId('wizard-steps').isVisible(), await app.getByTestId('supplier').isVisible(), await app.getByTestId('description').isVisible()],
    [false, true, true]);
  assert.equal((await storage(app, ['settings'])).settings.createMode, 'page');
  assert.equal(await app.getByTestId('create-mode-page').getAttribute('aria-pressed'), 'true');
  await startOver(app);
  await app.waitForFunction(() => !window.__poBoost.draft.description && !window.__poBoost.draft.supplier);
  assert.equal(await app.getByTestId('np-start').isVisible(), false, 'one page: no start screen');
});

test('fills a purchase order with live Talentia lookups', async () => {
  await app.bringToFront();
  await app.getByTestId('nav-new').click();
  await pick(app, 'supplier', 'north', 'SUP-TEST-1');
  await app.getByTestId('supplier-address').getByText('1, rue de la Gare').waitFor();
  await app.getByTestId('description').fill('TEST-002 - Data Engineer - A. MARTIN');
  // The expected delivery date is the user's to choose (1.97): empty until then.
  assert.equal(await app.getByTestId('realizationDate').inputValue(), '');
  await app.getByTestId('realizationDate').fill(localDay());
  await pick(app, 'department', 'entity', 'TEST-ENTITY');
  await app.getByTestId('department-axes').getByText('CC-TEST').waitFor();
  await pick(app, 'nature', '', 'AUTRE');
  await app.getByTestId('nature-info').getByText(/Manual receipt|Réception manuelle/).waitFor();
  await pick(app, 'category', '', 'HONORAIRE');
  await pick(app, 'subcategory', '', 'HONO_IT');
  await pick(app, 'item', '', 'TEST-CATEGORY');
  await app.getByTestId('copy-description').click();
  await app.getByTestId('quantity').fill('27');
  await pick(app, 'unit', '', 'J');
  await app.getByTestId('unitPrice').fill('720');
  await app.getByTestId('unitPrice').blur();
  await app.getByTestId('summary-total').getByText(/19[\s\u202f\u00a0,.]?440/).waitFor();
  // One line: the external reference is the item's name, automatic; written over, it can go back to automatic.
  const reference = app.getByTestId('reference');
  assert.equal(await reference.inputValue(), 'Prestations informatiques');
  await app.getByTestId('reference-auto').waitFor();
  await reference.fill('Licences SAP');
  await app.getByTestId('reference-reset').click();
  assert.equal(await reference.inputValue(), 'Prestations informatiques');
  await app.getByTestId('reference-auto').waitFor();
  // Each field's name explains it when the pointer rests on it.
  await app.getByTestId('tip-lines.0.reference').hover();
  const tooltip = app.getByTestId('tooltip');
  await tooltip.waitFor();
  assert.match(await tooltip.innerText(), /accounting/);
  assert.equal(await reference.getAttribute('aria-describedby'), 'tip-lines-0-reference', 'read with the field by screen readers');
  await shot(app, '02-tooltip');
  await app.mouse.move(0, 0);
  await tooltip.waitFor({ state: 'hidden' });
  if (await app.getByTestId('review-button').isDisabled()) {
    await shot(app, '02-debug');
    const todo = await app.getByTestId('checklist').locator('li.todo').allInnerTexts();
    const draft = await app.evaluate(() => JSON.stringify(window.__poBoost.draft));
    assert.fail(`review disabled; todo=${JSON.stringify(todo)} status=${await pillStatus(app)} draft=${draft}`);
  }
  await shot(app, '02-form-filled');
});

test('review shows a possible duplicate and sends after explicit confirmations', async () => {
  await app.getByTestId('review-button').click();
  const modal = app.getByTestId('review-modal');
  await modal.waitFor();
  await modal.getByTestId('duplicate-warning').waitFor({ timeout: 20000 });
  // The warning of a real purchase order, with an organization's settings: the demo's own words stay in the demo (1.96).
  const warning = modal.getByTestId('review-warning');
  assert.equal(await warning.innerText(), 'This creates a real purchase order in Talentia and sends it to the approval workflow. PO Boost cannot undo it.');
  assert.deepEqual(await warning.evaluate((e) => [e.classList.contains('info'), e.classList.contains('warn')]), [false, true]);
  await shot(app, '03-review-duplicate');
  assert.equal(await modal.getByTestId('send-button').isDisabled(), true);
  // What is missing said next to the disabled button, whatever is in sight.
  const missing = modal.getByTestId('review-missing');
  assert.ok(await missing.getAttribute('data-need'));
  await modal.getByTestId('confirm-checkbox').check();
  assert.equal(await modal.getByTestId('send-button').isDisabled(), true, 'duplicate must be acknowledged');
  await missing.getByTestId('review-missing-show').click();
  assert.equal(await app.evaluate(() => document.activeElement?.dataset.testid), 'duplicate-ack');
  await modal.getByTestId('duplicate-ack').check();
  assert.equal(await missing.count(), 0);
  await modal.getByTestId('send-button').click();
  await modal.getByTestId('send-progress').waitFor();
  await modal.getByTestId('send-result').waitFor({ timeout: 60000 });
  // What happens next, step by step: created and submitted; the approval is under way and, VDoc being signed out, the
  // step says how to see who approves.
  const next = modal.getByTestId('next-timeline');
  assert.deepEqual(await next.locator('li.tl-step').evaluateAll((els) => els.map((e) => [e.dataset.step, e.dataset.status])),
    [['created', 'done'], ['submitted', 'done'], ['approval', 'current'], ['email', 'upcoming'], ['receipt', 'upcoming']]);
  await modal.getByTestId('next-connect').waitFor({ timeout: 20000 });
  assert.match(await next.locator('li[data-step="approval"]').innerText(), /Connect to VDoc|Connectez-vous à VDoc/);
  await shot(app, '04-success');
  const po = (await modal.getByTestId('po-number').innerText()).trim();
  assert.match(po, /^95962/);
  const state = await mockState();
  const order = state.orders.find((o) => String(o.numeroEngagement ?? o.number) === '95962');
  assert.ok(order, 'order created in mock');
  assert.equal(String(order.statusEngagement ?? order.status), '8');
  const reqs = await mockRequests();
  const header = reqs.find((r) => r.path.includes('createEntete.action'));
  assert.ok(header, 'header posted');
  const xhr = reqs.find((r) => r.path.includes('/services/private/api/'));
  assert.equal((xhr.headers.origin || '').replace(/\/$/, ''), mock.url.replace(/\/$/, ''), 'Origin rewritten to Talentia by the DNR rule');
  await modal.getByTestId('new-po-after-send').click();
});

test('sent PO is listed in Talentia\'s list, tagged PO Boost, and can be reused with duplicate protection', async () => {
  await app.getByTestId('nav-orders').click();
  assert.equal(await app.getByTestId('stage-active').getAttribute('aria-selected'), 'true', 'active POs first');
  const approvalTab = await app.getByTestId('stage-approval').elementHandle();
  await app.getByTestId('stage-approval').click();
  await app.waitForFunction(() => location.hash === '#orders?stage=approval');
  assert.equal(await approvalTab.evaluate((b) => b.isConnected && b.getAttribute('aria-selected')), 'true', 'the tabs stay across repaints: a click is not lost');
  const row = app.getByTestId('talentia-table').locator('tr[data-po="95962"]');
  await row.waitFor({ timeout: 30000 });
  await row.getByTestId('poboost-tag').waitFor();
  assert.equal(await row.getByTestId('lc').getAttribute('data-phase'), 'approval');
  await shot(app, '05-orders');
  await app.getByTestId('nav-new').click();
  await app.getByTestId('start-from').click();
  // Each PO once, as in My purchase orders: the one sent with PO Boost is Talentia's, tagged.
  const menu = app.locator('.menu[role="menu"]:not([hidden])');
  const sent = menu.locator('.menu-item').filter({ hasText: '95962' });
  await sent.first().waitFor();
  assert.equal(await sent.count(), 1, 'listed once');
  assert.equal(await sent.getByTestId('poboost-tag').count(), 1, 'with the PO Boost tag, as in the list');
  const groups = await menu.locator('.combo-group').allInnerTexts();
  assert.ok(!groups.some((g) => /\bPOS\b/.test(g)), `no "POS" in the headings, as shown in capitals: ${JSON.stringify(groups)}`);
  await shot(app, '05-start-from');
  await sent.click();
  await confirmCopy(app);
  await app.getByTestId('copied-banner').getByText(/PO 95962/).waitFor();
  assert.equal(await app.locator('.toast').filter({ hasText: /Reading PO 95962|Lecture de la commande 95962/ }).count(), 0, 'exactly what was sent: nothing read from Talentia');
  assert.equal(await app.getByTestId('description').inputValue(), 'TEST-002 - Data Engineer - A. MARTIN');
  // All but its expected delivery date, which the new PO asks for (1.97), and its line descriptions, left unticked: both
  // said missing at once (1.100).
  assert.equal(await app.getByTestId('realizationDate').inputValue(), '');
  assert.equal(await app.getByTestId('lineDescription').inputValue(), '');
  await app.locator('.field.invalid').filter({ has: app.getByTestId('lineDescription') }).waitFor();
  assert.equal(await app.getByTestId('review-button').isDisabled(), true);
  await app.getByTestId('realizationDate').fill(localDay());
  assert.equal(await app.getByTestId('review-button').isDisabled(), true, 'not without the line description');
  await app.getByTestId('lineDescription').fill('Days of the new period');
  await app.getByTestId('review-button').click();
  await app.getByTestId('review-modal').getByTestId('duplicate-warning').waitFor({ timeout: 20000 });
  await app.keyboard.press('Escape');
});

test('expired session is detected and the draft survives re-authentication', async () => {
  await control('expire', { method: 'POST' });
  await app.getByTestId('supplier-selected').click();
  await app.getByTestId('supplier-input').fill('alp');
  await waitStatus(app, 'expired', 20000);
  await shot(app, '06-expired');
  const popupPromise = context.waitForEvent('page');
  await app.getByTestId('signin-button').click();
  const popup = await popupPromise;
  await popup.locator('#mock-signin').click();
  await waitStatus(app, 'connected', 30000);
  assert.equal(await app.getByTestId('description').inputValue(), 'TEST-002 - Data Engineer - A. MARTIN');
});

async function signInAgainAfterReload() {
  await app.reload();
  await waitStatus(app, 'signed_out');
  const popupPromise = context.waitForEvent('page');
  await app.getByTestId('signin-button').click();
  return popupPromise;
}

test('only Finance expired: signing in again reopens Finance from the portal with no Microsoft step', async () => {
  await control('expire', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scope: 'finance' }) });
  const from = (await mockRequests()).length;
  const popup = await signInAgainAfterReload();
  await popup.waitForEvent('close', { timeout: 30000 });
  await waitStatus(app, 'connected', 30000);
  const seen = paths((await mockRequests()).slice(from));
  assert.ok(seen.includes('/talentiaAdmin/authentification.jsf') && seen.includes('/talentiaAdmin/SSOServlet'), seen.join(' '));
  assert.ok(!seen.includes('/talentiaAuth/callback'), 'no Microsoft step');
});

test('when the Finance tile does not open Finance, PO Boost explains the last step first; the tab comes forward when asked for', async () => {
  await mock.setScenario({ financeSso: 'refused' });
  await control('expire', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scope: 'finance' }) });
  const popup = await signInAgainAfterReload();
  const help = app.getByTestId('signin-manual');
  await help.waitFor({ timeout: 30000 });
  assert.equal(await help.getAttribute('data-reason'), 'finance_login');
  assert.match(await help.innerText(), /FINANCE_MOCK_PROD/);
  assert.equal(popup.isClosed(), false, 'the sign-in tab stays open');
  assert.equal((await authGroup(app)).poBoostActive, true, 'said here first: the tab stays in the background');
  assert.equal(await pillStatus(app), 'waiting');
  assert.equal(await app.getByTestId('session-banner').count(), 0, 'one explanation at a time');
  await shot(app, '07-signin-last-step');
  await app.getByTestId('signin-check').click();
  await app.locator('.toast').getByText(/not open yet/).waitFor({ timeout: 20000 });
  assert.equal(await app.getByTestId('signin-manual').count(), 1, 'still waiting for Finance');
  // The user opens Finance from the portal in that window (the tile opens a new tab, as in production).
  await mock.setScenario({ financeSso: 'tile' });
  await app.getByTestId('signin-show-portal').click();
  await popup.waitForURL(/\/talentiaAdmin\/pages\/index\.jsf/);
  await waitUntil(app, async () => !(await chrome.tabs.getCurrent()).active);
  const financeTab = context.waitForEvent('page');
  await popup.locator('a[data-app="TFIN3"]').click();
  const finance = await financeTab;
  await waitStatus(app, 'connected', 30000);
  await help.waitFor({ state: 'detached' });
  await popup.waitForEvent('close', { timeout: 10000 }).catch(() => {});
  assert.equal(popup.isClosed(), true);
  await waitUntil(app, async () => (await chrome.tabs.getCurrent()).active);
  await finance.close();
});

test('header rejected by Talentia: nothing created, draft unlocked', async () => {
  await mock.setScenario({ headerReject: 'Le fournisseur est bloqué' });
  await app.getByTestId('description').fill('TEST-003 - rejected');
  await app.getByTestId('review-button').click();
  const modal = app.getByTestId('review-modal');
  await modal.getByTestId('confirm-checkbox').check();
  const ack = modal.getByTestId('duplicate-ack');
  await app.waitForFunction(() => !document.querySelector('[data-testid="dup-checking"]'));
  if (await ack.count()) await ack.check();
  await modal.getByTestId('send-button').click();
  await modal.getByTestId('send-result-error').waitFor({ timeout: 60000 });
  await modal.getByText('Le fournisseur est bloqué').waitFor();
  await shot(app, '07-rejected');
  await app.keyboard.press('Escape');
  await mock.setScenario({ headerReject: null });
  assert.equal(await app.getByTestId('locked-banner').count(), 0);
});

test('validation failure after the header: draft locked, attention shown', async () => {
  await mock.setScenario({ validateResponse: 'fail' });
  await app.getByTestId('description').fill('TEST-004 - validation fails');
  await app.getByTestId('review-button').click();
  const modal = app.getByTestId('review-modal');
  await modal.getByTestId('confirm-checkbox').check();
  await app.waitForFunction(() => !document.querySelector('[data-testid="dup-checking"]'));
  const ack = modal.getByTestId('duplicate-ack');
  if (await ack.count()) await ack.check();
  await modal.getByTestId('send-button').click();
  await modal.getByTestId('send-result-attention').waitFor({ timeout: 60000 });
  await shot(app, '08-attention');
  await app.keyboard.press('Escape');
  const banner = app.getByTestId('locked-banner');
  await banner.waitFor();
  // Not "already sent": the PO exists but is not validated, and checking it comes first.
  assert.equal(await banner.getAttribute('data-phase'), 'needs_attention');
  assert.match(await banner.innerText(), /not confirmed/);
  assert.match(await app.getByTestId('locked-check').getAttribute('class'), /primary/);
  await mock.setScenario({ validateResponse: '500' });
});

test('a header Talentia never confirmed: the POs that could be it are shown, and only the one named is checked', async () => {
  await app.getByTestId('locked-banner').getByRole('button', { name: /Make a copy|Faire une copie/ }).click();
  await confirmCopy(app, { lineDescriptions: true });
  await app.getByTestId('copied-banner').waitFor();
  await app.getByTestId('description').fill('TEST-004b - header not confirmed');
  await app.getByTestId('realizationDate').fill(localDay());
  await mock.setScenario({ headerOutcome: '500' });
  await app.getByTestId('review-button').click();
  const modal = app.getByTestId('review-modal');
  await modal.getByTestId('confirm-checkbox').check();
  await app.waitForFunction(() => !document.querySelector('[data-testid="dup-checking"]'));
  const ack = modal.getByTestId('duplicate-ack');
  if (await ack.count()) await ack.check();
  await modal.getByTestId('send-button').click();
  await modal.getByTestId('send-result-attention').waitFor({ timeout: 60000 });
  await mock.setScenario({ headerOutcome: null });
  await modal.getByTestId('result-check-again').click();
  const choose = app.getByTestId('candidates-modal');
  await choose.waitFor({ timeout: 30000 });
  const offered = await choose.getByTestId('candidate').evaluateAll((els) => els.map((el) => el.dataset.po));
  assert.equal(offered.length, 1, offered.join());
  await shot(app, '08b-which-po');
  await choose.getByTestId('candidate-confirm').click();
  await choose.waitFor({ state: 'detached' });
  // Named by the user, then checked like any PO: not submitted, so still to check, never "sent".
  await modal.getByTestId('po-number').filter({ hasText: offered[0] }).waitFor({ timeout: 30000 });
  assert.equal(await modal.getByTestId('send-result-attention').count(), 1);
  await app.keyboard.press('Escape');
  assert.match(await app.getByTestId('locked-banner').innerText(), new RegExp(offered[0]));
});

test('a second PO Boost tab locks the draft as soon as the first tab sends it', async () => {
  await app.getByTestId('locked-banner').getByRole('button', { name: /Make a copy|Faire une copie/ }).click();
  await confirmCopy(app, { lineDescriptions: true });
  await app.getByTestId('copied-banner').waitFor();
  await app.getByTestId('description').fill('TEST-005 - two tabs');
  await app.getByTestId('realizationDate').fill(localDay());
  // Saved (a moment after typing), as the draft being edited: what the second tab opens.
  await waitUntil(app, async () => {
    const { drafts = {}, activeDraftId } = await chrome.storage.local.get(['drafts', 'activeDraftId']);
    return drafts[activeDraftId]?.description === 'TEST-005 - two tabs';
  });
  const second = await context.newPage();
  await second.goto(`chrome-extension://${extId}/app.html#new`);
  await waitStatus(second, 'connected', 30000);
  assert.equal(await second.getByTestId('description').inputValue(), 'TEST-005 - two tabs');
  assert.equal(await second.getByTestId('locked-banner').count(), 0);

  await app.bringToFront();
  await app.getByTestId('review-button').click();
  const modal = app.getByTestId('review-modal');
  await modal.getByTestId('confirm-checkbox').check();
  await app.waitForFunction(() => !document.querySelector('[data-testid="dup-checking"]'));
  const ack = modal.getByTestId('duplicate-ack');
  if (await ack.count()) await ack.check();
  await modal.getByTestId('send-button').click();
  await modal.getByTestId('send-result').waitFor({ timeout: 60000 });

  await second.getByTestId('locked-banner').waitFor({ timeout: 10000 });
  assert.equal(await second.getByTestId('review-button').isDisabled(), true);
  await shot(second, '09-second-tab-locked');
  await second.close();
  await modal.getByTestId('new-po-after-send').click();
});

test('without a PO to view, line pickers offer the lists last seen in Talentia', async () => {
  const orders = [...mock.state.orders];
  mock.state.orders.length = 0;
  const page = await context.newPage();
  try {
    await page.goto(`chrome-extension://${extId}/app.html#new`);
    await waitStatus(page, 'connected', 30000);
    await pick(page, 'department', 'entity', 'TEST-ENTITY');
    await pick(page, 'nature', '', 'AUTRE');
    const category = page.getByTestId('category');
    if (await category.getByTestId('category-selected').count()) await category.getByTestId('category-selected').click();
    await category.getByTestId('category-input').click();
    // Never picked before, so it can only come from the cached/seeded Talentia list, not from recent values.
    await category.locator('.combo-opt[data-code="VOYAGEDEPL"]').waitFor({ timeout: 15000 });
    await page.getByText(/lists last seen in Talentia|dernières listes vues dans Talentia/).waitFor();
    await pick(page, 'category', 'honor', 'HONORAIRE');
    await pick(page, 'subcategory', '', 'HONO_IT');
    await pick(page, 'item', '', 'TEST-CATEGORY');
    await pick(page, 'unit', '', 'J');
    await shot(page, '10-cached-line-lists');
  } finally {
    await page.close();
    mock.state.orders.push(...orders);
  }
});

test('diagnostics pass every read-only check and write nothing', async () => {
  await app.bringToFront();
  await openSettings(app, 'help');
  await waitStatus(app, 'connected', 30000);
  const before = mock.state.requests.length;
  await app.getByTestId('diag-run').click();
  await app.waitForFunction(() => {
    const items = document.querySelectorAll('[data-testid="diag-list"] li');
    return items.length >= 15 && !document.querySelector('[data-testid="diag-run"]').disabled;
  }, null, { timeout: 60000 });
  const steps = await app.getByTestId('diag-list').locator('li').allInnerTexts();
  const failed = await app.getByTestId('diag-list').locator('li:has(.bad)').allInnerTexts();
  await shot(app, '11-diagnostics');
  assert.deepEqual(failed, [], steps.join('\n'));
  // The copied report (for support) says how each step went, never who or what.
  await app.evaluate(() => {
    window.__copied = [];
    navigator.clipboard.writeText = async (text) => { window.__copied.push(text); };
  });
  await app.getByTestId('diag-copy').click();
  const copied = await (await app.waitForFunction(() => window.__copied?.[0])).jsonValue();
  const report = JSON.parse(copied);
  assert.ok(report.steps.length >= 15 && report.steps.every((s) => s.step && s.ok === true && Number.isFinite(s.ms)), copied);
  assert.ok(report.requests.length > 0);
  assert.ok(report.sessionMarks?.length > 0 && report.sessionMarks.every((e) => ['first', 'same', 'changed', 'none'].includes(e.change)), 'whether the session digest changed, never the digest');
  for (const leak of ['sessionId', 'jdoe', 'JDOE', 'DOE John', 'F900', 'NORTHWIND', 'TEST-ENTITY', '/talentia', 'Mozilla/']) {
    assert.ok(!copied.includes(leak), `no ${leak} in the copied report`);
  }
  const writes = mock.state.requests.slice(before).filter((r) => /createEntete\.action|engEngagementLigne\/table\.action/.test(r.path));
  assert.deepEqual(writes, []);
});

test('approved POs from the receipts list show in Purchase orders, Active; colleagues\' POs with Everyone\'s', async () => {
  await mock.setScenario({ orders: [
    { numeroEngagement: '95950', libelle: 'My approved PO', statusEngagement: '2', montantEngage: 1000, montantReception: 250 },
    { numeroEngagement: '95951', libelle: 'Colleague approved PO', statusEngagement: '2', montantEngage: 2000, montantReception: 0, createdBy: 'ASMITH', fkDemandeur: 'asmith' },
  ] });
  await app.bringToFront();
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-all').click();
  await app.getByTestId('orders-refresh').click();
  const table = app.getByTestId('talentia-table');
  await table.locator('tr[data-po="95950"]').waitFor({ timeout: 20000 });
  assert.equal(await app.locator('.orders-head a, .orders-head .btn:not([data-testid="orders-receive-month"]):not([data-testid="orders-refresh"])').count(), 0, 'the title and the stages, Refresh (1.74) and Active\'s Receive this month (1.66): New purchase order is the menu\'s');
  assert.equal(await app.locator('.orders-head [data-testid="orders-refresh"]').count(), 1, 'Refresh in the head (1.74)');
  assert.equal(await app.getByTestId('orders-receive-month').isVisible(), false, 'Receive this month: in Active only');
  assert.equal(await table.locator('tr[data-po="95951"]').count(), 0);
  await app.getByTestId('scope-all').click();
  await table.locator('tr[data-po="95951"]').getByText(/(by|par) (ASMITH|Anna SMITH)/).waitFor();
  await shot(app, '12-orders-colleagues');
  await app.getByTestId('scope-mine').click();
  await app.getByTestId('stage-active').click();
  const receipts = app.getByTestId('talentia-table');
  await receipts.locator('tr[data-po="95950"]').getByTestId('receipt-open').waitFor({ timeout: 10000 });
  assert.equal(await receipts.locator('tr[data-po="95951"]').count(), 0);
  assert.match(await receipts.locator('tr[data-po="95950"] [data-testid="lc"]').innerText(), /No receipt yet|Last receipt/);
  await shot(app, '13-receipts');
});

test('POs Talentia no longer lists are under Closed, saying how they ended; a send to check is In approval', async () => {
  await closeDialogs(app);
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-closed').click();
  const table = app.getByTestId('talentia-table');
  const row = table.locator('tr[data-po="95962"]');
  await row.waitFor({ timeout: 20000 });
  assert.equal(await row.getAttribute('data-kind'), 'ledger', 'what Talentia\'s lists said of it, kept');
  assert.equal(await row.getByTestId('lc').getAttribute('data-state'), 'beforeApproval');
  assert.match(await row.getByTestId('lc-note').innerText(), /No longer listed since/);
  assert.match(await row.getByTestId('lc').getAttribute('data-tip'), /before it was approved/);
  await row.getByTestId('poboost-tag').waitFor();
  await app.getByTestId('closed-note').waitFor();
  await shot(app, '13-closed');
  await app.getByTestId('stage-approval').click();
  const check = table.locator('tr', { hasText: '95963' });
  assert.equal(await check.getByTestId('lc').getAttribute('data-phase'), 'attention');
  assert.match(await check.getByTestId('lc-next').innerText(), /Check status|Vérifier/, 'asking Talentia is the next step');
  await app.getByTestId('stage-drafts').click();
  await app.locator('[data-testid="drafts-table"], [data-testid="drafts-new"]').first().waitFor();
  assert.equal(await app.getByTestId('stage-help').count(), 0, 'what each stage is for: its tab\'s tooltip, no line of its own');
  assert.match(await app.getByTestId('stage-drafts').getAttribute('title'), /\w/);
  await app.getByTestId('stage-closed').click();
  // A double click on its number opens one dialog, and the second click does not close it.
  await row.getByTestId('po-open').dblclick();
  const details = app.getByTestId('po-details');
  // Both clicks are handled as they come (the dialog opens on the first, nothing waits before it): what they did shows
  // once the dialog has read its PO.
  await details.getByTestId('po-timeline').waitFor();
  assert.equal(await app.locator('[data-testid="po-details"]').count(), 1);
  // Closed: how it ended and its amounts first.
  assert.equal(await details.locator('.pd').getAttribute('data-stage'), 'closed');
  assert.match(await details.getByTestId('po-fact-ended').innerText(), /Left before approval|Sortie avant validation/);
  // Its sections in tabs (1.62), its progress first; nothing read from Talentia (it would not find it).
  assert.deepEqual(await details.getByTestId('pd-tabs').getByRole('tab').evaluateAll((els) => els.map((e) => e.dataset.testid)), ['pd-tab-overview', 'pd-tab-details', 'pd-tab-notes', 'pd-tab-lines', 'pd-tab-attributes', 'pd-tab-links']);
  assert.equal(await details.getByTestId('pd-tab-overview').getAttribute('aria-selected'), 'true');
  assert.deepEqual(await details.locator('li.tl-step').evaluateAll((els) => els.map((e) => [e.dataset.step, e.dataset.status])),
    [['created', 'done'], ['submitted', 'done'], ['approval', 'unknown'], ['email', 'unknown'], ['receipt', 'unknown']]);
  await poTab(details, 'details');
  await details.getByTestId('po-save-template').waitFor();
  await poTab(details, 'lines');
  await details.getByTestId('po-lines-table').waitFor();
  assert.equal(await details.getByTestId('pd-tab-lines-count').innerText(), String(await details.getByTestId('po-lines-table').locator('tbody tr').count()));
  await shot(app, '13-record-details');
  await app.keyboard.press('Escape');
});

test('a chosen department is readable at 1280 px, and shown in full on hover and focus when it cannot fit', async () => {
  await app.bringToFront();
  const size = app.viewportSize();
  await app.setViewportSize({ width: 1280, height: 720 });
  await app.getByTestId('nav-new').click();
  await startOver(app);
  await pick(app, 'department', 'entity', 'TEST-ENTITY');
  const chosen = app.getByTestId('department-selected');
  const name = chosen.locator('.lbl');
  assert.ok(await name.evaluate((el) => el.textContent === 'TEST ENTITY SERVICES' && el.scrollWidth <= el.clientWidth), 'the whole name');

  await app.getByTestId('department').evaluate((el) => { el.style.width = '170px'; });
  assert.ok(await name.evaluate((el) => el.scrollWidth > el.clientWidth), 'no room for it here');
  const full = app.getByTestId('tooltip').getByText(/^TEST ENTITY SERVICES \(TEST-ENTITY\) · /);
  await chosen.hover();
  await full.waitFor();
  await app.mouse.move(0, 0);
  await full.waitFor({ state: 'hidden' });
  await app.getByTestId('description').click();
  for (let i = 0; i < 6 && !(await chosen.evaluate((el) => el === document.activeElement)); i += 1) await app.keyboard.press('Tab');
  await full.waitFor();

  await app.getByTestId('department').evaluate((el) => { el.style.width = ''; });
  await app.setViewportSize(size);
});

test('Department shows the list at the first click, the recently used first; past one page too, and said when partial (1.100)', async () => {
  await app.bringToFront();
  await app.getByTestId('nav-new').click();
  await startOver(app);
  const box = app.getByTestId('department');
  const codes = () => box.locator('.combo-opt').evaluateAll((els) => els.map((e) => e.dataset.code));
  await app.getByTestId('department-input').click();
  await box.locator('.combo-opt[data-code="RH_PAIE"]').waitFor();
  assert.deepEqual((await codes()).slice(0, 1), ['TEST-ENTITY'], 'the recently used one first');
  assert.equal((await codes()).length, 4, 'each once');
  assert.equal(await box.locator('.combo-group').count(), 2);
  assert.equal(await box.locator('.combo-note').count(), 0);
  // The keyboard moves through both groups.
  await app.keyboard.press('ArrowDown');
  await app.keyboard.press('ArrowDown');
  await app.keyboard.press('Enter');
  await app.getByTestId('department-selected').waitFor();
  assert.notEqual(await app.getByTestId('department-selected').locator('.code').innerText(), 'TEST-ENTITY');
  await mock.setScenario({ moreDepartments: 400 });
  await app.reload();
  await waitStatus(app, 'connected', 30000);
  await app.getByTestId('nav-new').click();
  await startOver(app);
  await app.getByTestId('department-input').click();
  await box.locator('.combo-note').getByText(/300.*404/).waitFor({ timeout: 30000 });
  assert.equal((await codes()).filter((c) => c.startsWith('SVC-')).length, 296);
  await app.getByTestId('department-input').fill('SVC-399');
  await box.locator('.combo-opt[data-code="SVC-399"]').click();
  await app.getByTestId('department-selected').waitFor();
  await mock.setScenario({ moreDepartments: 0 });
  await app.reload();
  await waitStatus(app, 'connected', 30000);
  await app.getByTestId('nav-new').click();
  await startOver(app);
});

test('a purchase order with two lines: add a line, review both and send', async () => {
  await mock.setScenario({ orders: [] });
  await app.bringToFront();
  await app.getByTestId('nav-new').click();
  await startOver(app);
  await pick(app, 'supplier', 'north', 'SUP-TEST-1');
  await app.getByTestId('description').fill('TEST-006 - two lines');
  await app.getByTestId('realizationDate').fill(localDay());
  await pick(app, 'department', 'entity', 'TEST-ENTITY');
  // The line lists take their time to open: said above the lines, its animation still while the list open shows its own.
  await app.evaluate(() => {
    const { service } = window.__poBoost;
    const opens = service.ensureLineLookups;
    const held = new Promise((resolve) => { window.__openLines = resolve; });
    service.ensureLineLookups = async (...args) => { await held; delete service.ensureLineLookups; return opens.apply(service, args); };
  });
  await pick(app, 'nature', '', 'AUTRE');
  const moving = () => app.evaluate(() => document.getAnimations()
    .filter((a) => a.effect.target?.matches('.spinner') && a.effect.target.checkVisibility())
    .map((a) => a.effect.target.closest('[data-testid]').dataset.testid));
  const note = app.getByTestId('line-lookups-note');
  await note.getByText(/Loading line lists/).waitFor();
  assert.deepEqual(await moving(), ['line-lookups-note']);
  await app.getByTestId('category-input').click();
  await app.locator('[data-testid="category-list"] .spinner').waitFor();
  assert.deepEqual([await moving(), await note.locator('.spinner').isVisible()], [['category-list'], true]);
  await app.keyboard.press('Escape');
  assert.deepEqual(await moving(), ['line-lookups-note']);
  await app.evaluate(() => window.__openLines());
  await note.getByText(/Loading line lists/).waitFor({ state: 'detached' });
  await pick(app, 'category', 'honor', 'HONORAIRE');
  await pick(app, 'subcategory', '', 'HONO_IT');
  await pick(app, 'item', '', 'TEST-CATEGORY');
  await app.getByTestId('copy-description').click();
  await app.getByTestId('quantity').fill('10');
  await pick(app, 'unit', '', 'J');
  await app.getByTestId('unitPrice').fill('700');
  await app.getByTestId('add-line').click();
  // The new line copies the classification of the line above. A second line first asks why the PO has several.
  await app.getByTestId('item-1-selected').waitFor();
  const split = app.getByTestId('lines-split');
  await split.waitFor();
  assert.equal(await app.evaluate(() => document.activeElement?.dataset.testid), 'lines-split-year', 'the question has the focus');
  await app.getByTestId('lineDescription-1').fill('TEST-006 - second line');
  await app.getByTestId('quantity-1').fill('2');
  await app.getByTestId('unitPrice-1').fill('450');
  await app.getByTestId('unitPrice-1').blur();
  await app.getByTestId('summary-total').getByText(/7[\s\u202f\u00a0,.]?900/).waitFor();
  assert.equal(await app.getByTestId('review-button').isDisabled(), true, 'not before the question is answered');
  assert.match(await app.getByTestId('summary-note').innerText(), /^1 thing left to fill in$/);
  assert.match(await app.getByTestId('checklist').locator('li.todo').first().innerText(), /Why several lines/);
  assert.equal(await app.getByTestId('budget-year').isVisible(), false);
  await split.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  assert.ok(await split.evaluate((el) => el.getBoundingClientRect().top >= document.querySelector('.topbar').getBoundingClientRect().bottom), 'not under the top bar');
  await shot(app, '14-why-several-lines');
  // Several resources: no year; two lines named the same are flagged at once, until one gets its own name.
  await app.getByTestId('lines-split-resource').check();
  const same = app.locator('[data-field="lines.1.reference"] .warn');
  await same.getByText(/Same reference as line 1/).waitFor();
  assert.equal(await app.getByTestId('reference-1').inputValue(), 'Prestations informatiques');
  await app.locator('[data-field="lines.1.reference"]').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot(app, '14-same-reference');
  await app.getByTestId('reference-1').fill('Data Engineer - A. MARTIN');
  await same.waitFor({ state: 'hidden' });
  // One line per budget year: each line's reference starts with its year, this year then the next.
  const year = new Date().getFullYear();
  await app.getByTestId('lines-split-year').check();
  assert.deepEqual([await app.getByTestId('budget-year').getAttribute('data-value'), await app.getByTestId('budget-year-1').getAttribute('data-value')], [String(year), String(year + 1)]);
  assert.match(await app.getByTestId('line-year-1').innerText(), new RegExp(`Budget ${year + 1}`));
  assert.equal(await app.getByTestId('reference-1').inputValue(), 'Data Engineer - A. MARTIN', 'the name stays; the year is beside it');
  assert.equal(await app.getByTestId('review-button').isDisabled(), false);
  assert.deepEqual(await auditUi(app), [], 'form with two lines');
  await app.getByTestId('line-cards').locator('.line-card').nth(1).evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await shot(app, '14-two-lines');
  await app.getByTestId('review-button').click();
  const modal = app.getByTestId('review-modal');
  await modal.getByTestId('review-lines').waitFor();
  assert.equal(await modal.getByTestId('review-lines').locator('tbody tr').count(), 2);
  assert.deepEqual((await modal.getByTestId('review-reference').allInnerTexts()).map((x) => x.trim()),
    [`${year} - Prestations informatiques · Automatic`, `${year + 1} - Data Engineer - A. MARTIN`]);
  assert.match(await modal.getByTestId('review-split').innerText(), /One line per budget year/);
  await modal.getByTestId('review-lines').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot(app, '14-review-references');
  await modal.getByTestId('confirm-checkbox').check();
  await app.waitForFunction(() => !document.querySelector('[data-testid="dup-checking"]'));
  await acknowledgeReview(modal);
  await modal.getByTestId('send-button').click();
  await modal.getByTestId('send-result').waitFor({ timeout: 60000 });
  const po = (await modal.getByTestId('po-number').innerText()).trim();
  const order = mock.state.orders.find((o) => o.raw.numeroEngagement === po);
  assert.deepEqual(order.lines.map((l) => [l.libelle, Number(l.montantHT), l.referenceExterne]),
    [['TEST-006 - two lines', 7000, `${year} - Prestations informatiques`], ['TEST-006 - second line', 900, `${year + 1} - Data Engineer - A. MARTIN`]]);

  // Attachments, right after sending. Talentia says "uploaded" even for a file it leaves out (an Outlook .msg): a file is
  // called added only once Talentia's own list shows it, otherwise the user is told why and what to do.
  // Talentia's list is read once more a moment after the last upload before a file is called not kept (12 s): shorter here.
  await app.evaluate(() => { window.__poBoost.service.attachmentRecheckMs = 300; });
  await modal.getByTestId('add-attachments-after-send').click();
  const details = app.getByTestId('po-details');
  const attachments = details.getByTestId('po-attachments');
  await attachments.getByTestId('attachments-add').waitFor();
  assert.match(await attachments.innerText(), /No attachment yet/);
  // A file dropped beside the drop zone (here on the block) is not opened in place of PO Boost, nor sent.
  assert.equal(await attachments.evaluate((el) => {
    const data = new DataTransfer();
    data.items.add(new File(['%PDF'], 'Stray.pdf', { type: 'application/pdf' }));
    const drop = new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true });
    el.querySelector('.att-head').dispatchEvent(drop);
    return drop.defaultPrevented;
  }), true);
  // Files chosen are sent once the user agrees, as Talentia shows them to everyone who can open the PO (1.64.1): Cancel
  // sends nothing.
  const uploads = () => mock.state.requests.filter((r) => r.path.includes('attachment/upload')).length;
  const confirmBox = app.locator('.modal', { has: app.getByTestId('confirm-ok') });
  const choose = async (files) => {
    await attachments.getByTestId('attachments-input').setInputFiles(files);
    await confirmBox.waitFor();
    const asked = await confirmBox.innerText();
    for (const f of files) assert.ok(asked.includes(f.name), `${f.name} named before it is sent`);
  };
  await choose([{ name: 'Quote.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 quote') }]);
  await confirmBox.getByTestId('confirm-cancel').click();
  await confirmBox.waitFor({ state: 'detached' });
  assert.equal(uploads(), 0, 'nothing sent when canceled');
  assert.match(await attachments.innerText(), /No attachment yet/);
  await mock.setScenario({ latencyMs: 250 });
  await choose([
    { name: 'Quote.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 quote') },
    { name: 'Validation manager.msg', mimeType: 'application/vnd.ms-outlook', buffer: Buffer.alloc(3000, 1) },
    { name: 'Screenshot.png', mimeType: 'image/png', buffer: Buffer.alloc(800, 2) },
  ]);
  assert.equal(await confirmBox.locator('h2').textContent(), `Add 3 files to PO ${po}?`);
  assert.deepEqual(await confirmBox.getByTestId('attachments-confirm-list').locator('li').allInnerTexts(), ['Quote.pdf · 14 B', 'Validation manager.msg · 3 KB', 'Screenshot.png · 800 B']);
  await confirmBox.getByTestId('confirm-ok').click();
  // A batch has ended once the block is no longer busy.
  const settled = () => app.waitForFunction(() => {
    const block = document.querySelector('[data-testid="po-attachments"]');
    return block && !block.hasAttribute('aria-busy') && block.querySelector('[data-testid="attachments-add"]');
  }, null, { timeout: 30000 });
  const statesIn = (testId) => attachments.getByTestId(testId).locator('[data-state]').evaluateAll((els) => els.map((el) => el.dataset.state));
  const leaving = () => app.evaluate(() => {
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });
  const stored = () => mock.state.orders.find((o) => o.raw.numeroEngagement === po).attachments.map((a) => a.name);
  // While files are being sent nothing closes the dialog (it would lose what Talentia kept): not Escape, not its buttons;
  // leaving the page asks first.
  await app.waitForFunction(() => document.querySelector('[data-testid="po-details-close"]')?.disabled === true);
  assert.equal(await details.getByTestId('modal-close').isDisabled(), true);
  await app.keyboard.press('Escape');
  assert.equal(await details.isVisible(), true);
  assert.equal(await leaving(), true, 'leaving while files are sent asks first');
  await mock.setScenario({ latencyMs: 0 });
  await settled();
  assert.equal(await details.getByTestId('po-details-close').isDisabled(), false);
  assert.equal(await leaving(), false);
  // Each file once: the added ones in Talentia's list, marked; below, only the one left out, with why and what to do.
  assert.deepEqual(await attachments.getByTestId('attachments-list').locator('.att-name').allInnerTexts(), ['Quote.pdf', 'Screenshot.png']);
  assert.deepEqual(await statesIn('attachments-list'), ['kept', 'kept']);
  assert.deepEqual(await attachments.getByTestId('attachments-sent').locator('.att-name').allInnerTexts(), ['Validation manager.msg']);
  assert.deepEqual(await statesIn('attachments-sent'), ['refused']);
  assert.match(await attachments.getByTestId('attachment-why').innerText(), /does not accept Outlook messages \(\.msg\)\. Save the e-mail as PDF/);
  assert.deepEqual(stored(), ['Quote.pdf', 'Screenshot.png']);
  assert.deepEqual(await auditUi(app), [], 'PO details with attachments');
  await attachments.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot(app, '57-attachments');
  await app.locator('.toast').filter({ hasText: new RegExp(`2 files added to PO ${po}\\. 1 file not kept by Talentia`) }).click();

  // The same file again (same name and size) is not sent twice.
  await choose([{ name: 'Quote.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 quote') }]);
  await confirmBox.getByTestId('confirm-ok').click();
  await attachments.getByTestId('attachments-sent').locator('[data-state="duplicate"]').waitFor();
  await settled();
  assert.deepEqual(await statesIn('attachments-sent'), ['duplicate']);
  assert.match(await attachments.getByTestId('attachment-why').innerText(), /already has a file of this name and size: not sent again/);
  assert.deepEqual(stored(), ['Quote.pdf', 'Screenshot.png']);
  await app.locator('.toast').filter({ hasText: '1 file already attached: not sent again.' }).click();

  // The file Talentia left out, chosen again: not sent again unasked (Talentia may still list it), sent on the user's word.
  await choose([{ name: 'Validation manager.msg', mimeType: 'application/vnd.ms-outlook', buffer: Buffer.alloc(3000, 1) }]);
  await confirmBox.getByTestId('confirm-ok').click();
  await attachments.getByTestId('attachments-sent').locator('[data-state="recent"]').waitFor();
  await settled();
  assert.deepEqual(await statesIn('attachments-sent'), ['recent']);
  assert.match(await attachments.getByTestId('attachment-why').innerText(), /^Sent on .+ and not listed by Talentia yet: it may still be, and sending it again could add it twice\. Send it again$/);
  assert.equal(mock.state.requests.filter((r) => r.path.includes('attachment/upload')).length, 3, 'not sent again unasked');
  await app.locator('.toast').filter({ hasText: '1 file sent before and not listed yet: not sent again.' }).click();
  // Sent again on the user's word: not asked again.
  await attachments.getByTestId('attachment-send-again').click();
  await attachments.getByTestId('attachments-sent').locator('[data-state="refused"]').waitFor();
  await settled();
  assert.equal(await confirmBox.count(), 0);
  assert.deepEqual(await statesIn('attachments-sent'), ['refused']);
  assert.equal(mock.state.requests.filter((r) => r.path.includes('attachment/upload')).length, 4, 'sent again on the user\'s word');
  await app.locator('.toast').filter({ hasText: '1 file not kept by Talentia' }).click();

  // Sending stops once the file is sent (Talentia's list cannot be read, twice): "not checked", never "not sent" (adding it
  // again could add it twice). Nothing more is added until Talentia's list is read.
  await mock.setScenario({ attachmentCheckFailures: 2 });
  await choose([{ name: 'Delivery note.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 note') }]);
  await confirmBox.getByTestId('confirm-ok').click();
  await attachments.getByTestId('attachments-sent').locator('[data-state="unconfirmed"]').waitFor({ timeout: 30000 });
  await settled();
  assert.deepEqual(await statesIn('attachments-sent'), ['unconfirmed']);
  // In one line; Talentia's error page text stays one click away.
  const stopped = attachments.getByTestId('attachments-stopped');
  assert.match(await stopped.innerText(), /^Sending stopped: Talentia answered with an error \(HTTP 500\)\s+Talentia's message\s+Check again$/);
  await stopped.locator('summary').click();
  assert.match(await stopped.innerText(), /JBossWeb/);
  await stopped.locator('summary').click();
  assert.match(await attachments.getByTestId('attachment-why').innerText(), /could not check whether Talentia kept it/);
  assert.equal(await attachments.getByTestId('attachments-add').isDisabled(), true);
  assert.match(await attachments.getByTestId('attachments-drop').innerText(), /Check again first/);
  await attachments.getByTestId('attachments-input').setInputFiles([{ name: 'Delivery note.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 note') }]);
  await app.locator('.toast').filter({ hasText: /^Check again first/ }).waitFor();
  assert.equal(mock.state.requests.filter((r) => r.path.includes('attachment/upload')).length, 5, 'nothing more sent (the duplicate was never sent)');
  assert.deepEqual(await auditUi(app), [], 'attachments: sending stopped');
  await attachments.getByTestId('attachments-sent').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot(app, '58-attachments-not-checked');
  // Closing the dialog forgets nothing: opened again, Talentia's list settles that file first.
  await app.keyboard.press('Escape');
  await details.waitFor({ state: 'detached' });
  await modal.getByTestId('add-attachments-after-send').click();
  await attachments.getByTestId('attachments-list').locator('[data-state="kept"]').waitFor({ timeout: 30000 });
  assert.deepEqual(await attachments.getByTestId('attachments-list').locator('.att-name').allInnerTexts(), ['Quote.pdf', 'Screenshot.png', 'Delivery note.pdf']);
  assert.deepEqual(await statesIn('attachments-list'), ['kept'], 'the file settled is marked');
  assert.equal(await attachments.getByTestId('attachments-sent').count(), 0);
  assert.equal(await attachments.getByTestId('attachments-stopped').count(), 0);
  assert.equal(await attachments.getByTestId('attachments-add').isDisabled(), false);
  assert.deepEqual(stored(), ['Quote.pdf', 'Screenshot.png', 'Delivery note.pdf'], 'sent once');
  // Nothing left to check; what Talentia never listed stays recorded (hidden): credited if listed later, never sent twice unasked.
  const checks = await app.evaluate(() => chrome.storage.local.get('attachmentChecks').then((r) => r.attachmentChecks));
  assert.deepEqual(Object.values(checks).flat().map((e) => [e.name, e.state]), [['Validation manager.msg', 'refused'], ['Validation manager.msg', 'refused']]);
  await app.locator('.toast').filter({ hasText: new RegExp(`1 file added to PO ${po}\\.`) }).click();

  // A file Talentia holds opens in a new tab when the browser can show it (a PDF, an image), and downloads with its
  // button. Both only read Talentia: the file is ticked alone in its list, downloaded, then unticked.
  const held = attachments.getByTestId('attachments-list');
  const uploadsBefore = mock.state.requests.filter((r) => r.path.includes('attachment/upload')).length;
  const tabOpened = context.waitForEvent('page');
  await held.getByTestId('attachment-open').filter({ hasText: 'Quote.pdf' }).click();
  const tab = await tabOpened;
  await tab.waitForURL(/^blob:chrome-extension:\/\//);
  assert.equal(await app.evaluate((u) => fetch(u).then((r) => r.text()), tab.url()), '%PDF-1.4 quote', 'the file itself');
  await tab.close();
  await app.bringToFront();
  const [savedFile, ...more] = await downloadsOf(app, () => held.locator('li').filter({ hasText: 'Screenshot.png' }).getByTestId('attachment-save').dblclick(), { settle: SECOND_DOWNLOAD_MS });
  assert.equal(more.length, 0, 'a double click downloads once');
  assert.equal(savedFile.suggestedFilename(), 'Screenshot.png');
  assert.deepEqual(await readFile(await savedFile.path()), Buffer.alloc(800, 2));
  const ticks = mock.state.requests.filter((r) => r.path.includes('manageAttachment/checkboxSelect.jsp')).map((r) => /checked=(\w+)/.exec(r.body)?.[1]);
  assert.deepEqual(ticks, ['true', 'false', 'true', 'false']);
  assert.equal(mock.state.requests.filter((r) => r.path.includes('attachment/upload')).length, uploadsBefore, 'nothing written');
  assert.deepEqual(await auditUi(app), [], 'attachments to open');
  // A file chosen while another is being fetched is kept (1.93.1): asked about, then sent once the fetch ended. Here it
  // is one the PO holds already, so nothing is written.
  const letGo = mock.hold((r) => r.path.includes('attachment/download/multiple/selection'));
  const [later] = await downloadsOf(app, async () => {
    await held.locator('li').filter({ hasText: 'Screenshot.png' }).getByTestId('attachment-save').click();
    await attachments.getByTestId('attachments-input').setInputFiles([{ name: 'Quote.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 quote') }]);
    await app.getByTestId('confirm-ok').click();
    letGo();
  }, { settle: 0 });
  assert.equal(later.suggestedFilename(), 'Screenshot.png');
  await attachments.getByTestId('attachments-sent').locator('[data-state="duplicate"]').waitFor({ timeout: 30000 });
  assert.equal(mock.state.requests.filter((r) => r.path.includes('attachment/upload')).length, uploadsBefore, 'nothing written');
  // The file's state shows a moment before the send is over, and the dialog stays open until then.
  await app.locator('[data-testid="po-attachments"]:not([aria-busy])').waitFor();
  // Read again (Refresh), the list stays with its buttons: a click pressed on one meanwhile is not lost (1.100.1).
  await app.evaluate(() => {
    const service = window.__poBoost.service;
    const open = service.openAttachments;
    service.openAttachments = async function held(...args) {
      await new Promise((resolve) => { window.__releaseList = resolve; });
      service.openAttachments = open;
      return open.apply(this, args);
    };
  });
  const buttons = [await held.getByTestId('attachment-open').first().elementHandle(), await attachments.getByTestId('attachments-add').elementHandle()];
  await details.getByTestId('po-refresh-btn').click();
  await app.waitForFunction(() => window.__releaseList);
  const connected = () => Promise.all(buttons.map((b) => b.evaluate((el) => el.isConnected)));
  assert.deepEqual(await connected(), [true, true], 'while read again');
  assert.equal(await attachments.getByTestId('attachments-loading').count(), 0);
  await app.evaluate(() => window.__releaseList());
  await app.locator('[data-testid="po-attachments"]:not([aria-busy])').waitFor();
  assert.deepEqual(await connected(), [true, true], 'read again, unchanged');
  await app.keyboard.press('Escape');
  await details.waitFor({ state: 'detached' });
  await modal.getByTestId('new-po-after-send').click();
});

test('PO details show the lines Talentia offers to view, read-only', async () => {
  await mock.setScenario({ receptionActions: 'receipt', orders: [
    { numeroEngagement: '95970', libelle: 'Entry PO with two lines', statusEngagement: '8', montantEngage: 1100,
      lines: [{ libelle: 'Part A', quantite: 2, prixUnitaire: 500, montantHT: 1000 }, { libelle: 'Part B', quantite: 1, prixUnitaire: 100, montantHT: 100 }] },
    { numeroEngagement: '95971', libelle: 'Approved PO', statusEngagement: '2', montantEngage: 300, montantReception: 0 },
  ] });
  const before = mock.state.requests.length;
  await app.bringToFront();
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-all').click();
  await app.getByTestId('orders-refresh').click();
  const table = app.getByTestId('talentia-table');
  await table.locator('tr[data-po="95970"]').getByTestId('po-open').click();
  const details = app.getByTestId('po-details');
  await poTab(details, 'lines');
  await details.getByTestId('po-lines-table').waitFor({ timeout: 20000 });
  assert.equal(await details.getByTestId('po-lines-table').locator('tbody tr').count(), 2);
  await shot(app, '15-po-details');
  await app.keyboard.press('Escape');
  await table.locator('tr[data-po="95971"]').getByTestId('po-open').click();
  await poTab(app.getByTestId('po-details'), 'lines');
  await app.getByTestId('po-details').getByTestId('po-lines-none').waitFor({ timeout: 20000 });
  const receiptPages = () => mock.state.requests.slice(before).filter((r) => r.path.includes('FROM_MENU_RECEPTION')).length;
  assert.equal(receiptPages(), 0, 'showing a PO never opens its receipt page');
  // Copying an approved PO Talentia offers no view of: its lines as its receipt page shows them, nothing entered there.
  await app.getByTestId('po-details').getByTestId('po-details-use').click();
  await confirmCopy(app);
  await app.getByTestId('copied-banner').waitFor({ timeout: 20000 });
  await app.waitForFunction(() => window.__poBoost.draft?.description === 'Approved PO' && window.__poBoost.draft.lines[0]?.unitPrice != null, null, { timeout: 20000 });
  assert.equal(await app.getByTestId('copied-banner').getByTestId('copied-missing').count(), 0, 'nothing missing');
  assert.equal(receiptPages(), 1);
  const seen = mock.state.requests.slice(before);
  assert.ok(seen.some((r) => r.path.includes('initSaisie.action')), 'the entry PO was viewed');
  assert.equal(seen.filter((r) => /createEntete|table\.action|tableENRDE|ligneEng\/updates|receptionAnnulation|engEngagementReception/.test(r.path)).length, 0, 'read-only');
});

// ---------------------------------------------------------------- interface consistency: every click does one thing, once

// Rules every screen must follow: explicit type="button" (no accidental form submit), an accessible name, a tooltip on
// icon-only buttons, safe new-tab links, unique ids.
// One action of a list row's ⋮ menu (the menu opens in <body>, beside its button).
async function rowAction(row, id, menu = 'row-menu') {
  await row.getByTestId(menu).click();
  await app.getByTestId(`${menu}-list`).waitFor();
  await app.getByTestId(`${menu}-${id}`).click();
}

// Waits until `fn`, run in the page (async or not), gives a truthy value. page.waitForFunction takes the promise an async
// function returns for a truthy value, and returns at once: an async check needs this.
// Forgets the ledger (1.66: kept in buckets, poLedger:<n> and poLedger:meta, by lib/store.js; an earlier version's single key).
const forgetLedger = (page) => page.evaluate(async () => chrome.storage.local.remove(Object.keys(await chrome.storage.local.get(null))
  .filter((k) => k === 'poLedger' || k.startsWith('poLedger:'))));

// Forgets choices of the lists, for this tab and as remembered across sessions (1.66, lib/prefs-memory.js).
const forgetChoices = (page, keys) => page.evaluate((list) => {
  for (const k of list) sessionStorage.removeItem(k);
  const kept = JSON.parse(localStorage.getItem('poBoost.prefs') || '{}');
  for (const k of list) delete kept[k];
  localStorage.setItem('poBoost.prefs', JSON.stringify(kept));
}, keys);
// As when PO Boost never read the lists in this browser (1.66, ui/last-lists.js: none shown before they are read).
// Its full list then not known to be recent either (1.66: the ledger's time of it, as seen when PO Boost connected).
const forgetKeptLists = (page) => page.evaluate(() => {
  window.__poBoost.keptLists = { v: 1, origin: '', companies: {} };
  window.__poBoost.ledgerFullAt = {};
});
const recalled = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem('poBoost.prefs') || '{}')[k] ?? null, key);

async function waitUntil(page, fn, arg, { timeout = 20000 } = {}) {
  await until(() => page.evaluate(fn, arg), { timeout, what: `waitUntil: ${String(fn)}` });
}

// Its words are written a frame after the list is drawn (fitHead): waited for, not read at once.
const receiveMonthSays = (page, count) => waitUntil(page,
  (words) => document.querySelector('[data-testid="orders-receive-month"]')?.innerText.includes(words),
  `Receive this month (${count})`, { timeout: 5000 });

// The window `width` px wide, the page laid out for it (its resize observers run, a frame drawn).
async function resizeTo(page, width) {
  await page.setViewportSize({ width, height: 1000 });
  await page.waitForFunction((w) => window.innerWidth === w, width);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

// Settings & help, on one of its tabs (you, org, features, orders, receipts, finance, data, help; 1.74: general and lists
// are you and orders).
async function openSettings(page, asked = 'you') {
  const tab = { general: 'you', lists: 'orders' }[asked] || asked;
  await page.getByTestId('nav-settings').click();
  await page.getByTestId(`settings-tab-${tab}`).click();
  await page.getByTestId(`settings-${tab}`).waitFor();
}

async function auditUi(page) {
  return page.evaluate(() => {
    const problems = [];
    const show = (el) => el.outerHTML.replace(/\s+/g, ' ').slice(0, 140);
    for (const b of document.querySelectorAll('button')) {
      if (b.getAttribute('type') !== 'button') problems.push(`type: ${show(b)}`);
      const text = (b.textContent || '').trim();
      if (!text && !(b.getAttribute('aria-label') || '').trim()) problems.push(`no name: ${show(b)}`);
      if (!text && b.classList.contains('btn') && !b.title) problems.push(`no tooltip: ${show(b)}`);
    }
    for (const a of document.querySelectorAll('a[target="_blank"]')) if (!/noopener/.test(a.rel)) problems.push(`rel: ${show(a)}`);
    const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
    for (const id of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) problems.push(`duplicate id: ${id}`);
    return problems;
  });
}

// Templates are reached from New purchase order (the one-page form's Start from menu), and lead back to it.
async function openTemplates(page) {
  await page.getByTestId('nav-new').click();
  await page.getByTestId('start-from').click();
  await page.getByTestId('sf-manage-templates').click();
  await page.waitForFunction(() => location.hash === '#templates');
  await page.getByTestId('templates').waitFor();
  assert.equal(await page.getByTestId('nav-new').getAttribute('aria-current'), 'page', 'part of New purchase order');
  assert.equal(await page.getByTestId('templates-back').getAttribute('href'), '#new');
}

async function storage(page, keys) {
  return page.evaluate((k) => chrome.storage.local.get(k), keys);
}

// A complete draft, copied from the first PO sent with PO Boost.
async function draftFromSentPo() {
  await app.bringToFront();
  await closeDialogs(app);
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-all').click();
  await app.locator('[data-testid="talentia-table"], .orders-body .empty').first().waitFor({ timeout: 30000 });
  // The first PO sent with PO Boost, wherever it stands (a send record keeps what was sent).
  await app.waitForFunction(() => document.querySelector('[data-testid="talentia-table"] tr[data-poboost="1"]'), null, { timeout: 20000 }).catch(() => {});
  await rowAction(app.locator('[data-testid="talentia-table"] tr[data-poboost="1"]').first(), 'use');
  await confirmCopy(app, { lineDescriptions: true });
  await app.waitForFunction(() => location.hash === '#new');
  const review = app.getByTestId('review-button');
  await app.getByTestId('realizationDate').fill(localDay());
  await app.waitForFunction(() => !document.querySelector('[data-testid="review-button"]')?.disabled, null, { timeout: 30000 });
  return review;
}

// Waits until the duplicate and code checks are over (the Send button lists what still blocks it), then gives every
// acknowledgment the dialog asks for.
async function acknowledgeReview(modal) {
  await modal.page().waitForFunction(() => {
    const blockers = document.querySelector('[data-testid="send-button"]')?.dataset.blockers;
    return blockers != null && !blockers.split(' ').some((b) => b === 'duplicates' || b === 'codes');
  }, null, { timeout: 30000 });
  for (const id of ['duplicate-ack', 'ack-unverified', 'dup-incomplete-ack']) {
    const box = modal.getByTestId(id);
    if (await box.count()) await box.check();
  }
  await modal.getByTestId('confirm-checkbox').check();
}

test('every button on every screen and dialog has a type, a name and, when icon-only, a tooltip', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  const found = [];
  const audit = async (where) => found.push(...(await auditUi(app)).map((p) => `${where}: ${p}`));
  // What each page shows first, once drawn (New purchase order: its start, or its form).
  const drawn = { home: '[data-testid="home-tiles"]', new: '[data-testid="np-start"], [data-testid="supplier"]', settings: '[data-testid="settings-tabs"]' };
  for (const route of ['home', 'new', 'templates', 'settings']) {
    if (route === 'templates') await openTemplates(app);
    else {
      await app.getByTestId(`nav-${route}`).click();
      await app.locator(drawn[route]).first().waitFor({ state: 'attached' });
    }
    await audit(route);
  }
  await app.getByTestId('nav-orders').click();
  for (const stage of ['drafts', 'approval', 'active', 'closed', 'all']) {
    await app.getByTestId(`stage-${stage}`).click();
    // The stage chosen, its list (or that it has none) drawn, nothing still on its way (Closed reads Talentia's lists of
    // its own).
    await app.waitForFunction((s) => document.querySelector(`[data-testid="stage-${s}"]`)?.getAttribute('aria-selected') === 'true'
      && document.querySelector('.orders-body > *') && !document.querySelector('[data-testid="orders-progress"], [data-testid="closed-wait"]'), stage, { timeout: 30000 });
    await audit(`orders/${stage}`);
  }
  await app.getByTestId('talentia-table').getByTestId('po-open').first().click();
  // Each of its tabs (1.62).
  const poPage = app.getByTestId('po-details');
  await poTab(poPage, 'lines');
  await app.locator('[data-testid="po-details"] [data-testid="po-lines-table"], [data-testid="po-details"] [data-testid="po-lines-none"]').first().waitFor({ timeout: 20000 });
  for (const id of await poPage.getByTestId('pd-tabs').getByRole('tab').evaluateAll((els) => els.map((e) => e.dataset.testid.replace('pd-tab-', '')))) {
    await poTab(poPage, id);
    await audit(`po details/${id}`);
  }
  await app.keyboard.press('Escape');
  await app.getByTestId('stage-closed').click();
  await rowAction(app.getByTestId('talentia-table').locator('tbody tr').first(), 'details');
  await app.getByTestId('po-details').getByTestId('po-timeline').waitFor();
  await audit('closed details');
  await app.keyboard.press('Escape');
  await app.getByTestId('nav-new').click();
  await app.getByTestId('start-from').click();
  await app.locator('.menu-item').first().waitFor();
  await audit('start from menu');
  await app.keyboard.press('Escape');
  assert.deepEqual(found, []);
});

test('Escape and a click outside close only the dialog on top', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await app.evaluate(async () => {
    const { openModal } = await import(chrome.runtime.getURL('ui/components.js'));
    openModal({ title: 'Below', testId: 'stack-below' });
    openModal({ title: 'Above', testId: 'stack-above' });
  });
  await app.keyboard.press('Escape');
  await app.getByTestId('stack-above').waitFor({ state: 'detached' });
  assert.equal(await app.getByTestId('stack-below').count(), 1, 'the dialog below stays open');
  await app.keyboard.press('Escape');
  await app.getByTestId('stack-below').waitFor({ state: 'detached' });
});

test('double clicks open one review and create exactly one purchase order', async () => {
  const review = await draftFromSentPo();
  await review.dblclick();
  const modal = app.getByTestId('review-modal');
  await modal.waitFor();
  // Review & send runs once at a time: done once its button is no longer busy, a second run would have opened its dialog.
  await app.waitForFunction(() => !document.querySelector('[data-testid="review-button"][data-busy]'));
  assert.equal(await app.getByTestId('review-modal').count(), 1, 'one review dialog');
  await acknowledgeReview(modal);
  await modal.getByTestId('codes-ok').waitFor({ timeout: 30000 });
  assert.deepEqual(await auditUi(app), [], 'review dialog');
  const before = (await mockRequests()).filter((r) => r.path.includes('createEntete')).length;
  await modal.getByTestId('send-button').dblclick();
  await modal.getByTestId('send-result').waitFor({ timeout: 60000 });
  const created = (await mockRequests()).filter((r) => r.path.includes('createEntete')).length - before;
  assert.equal(created, 1, 'one header written');
  assert.equal(await app.locator('.toast').filter({ hasText: /Another PO Boost tab/ }).count(), 0, 'no false "another tab" warning');
  await modal.getByTestId('new-po-after-send').click();
});

test('the review follows the session: Send waits for a sign-in, then comes back', async () => {
  const review = await draftFromSentPo();
  await review.click();
  const modal = app.getByTestId('review-modal');
  await acknowledgeReview(modal);
  await control('expire', { method: 'POST' });
  await app.evaluate(() => window.__poBoost.service.keepAlive());
  await modal.getByTestId('review-signed-out').waitFor({ timeout: 20000 });
  assert.equal(await modal.getByTestId('send-button').isDisabled(), true);
  await shot(app, '08-review-signed-out');
  const popupPromise = context.waitForEvent('page');
  await modal.getByTestId('review-signin').click();
  const popup = await popupPromise;
  await popup.locator('#mock-signin').click();
  await waitStatus(app, 'connected', 30000);
  await modal.getByTestId('review-signed-out').waitFor({ state: 'detached' });
  await app.waitForFunction(() => document.querySelector('[data-testid="send-button"]')?.dataset.blockers === '', null, { timeout: 15000 })
    .catch(async () => assert.fail(`Send still blocked by: ${await modal.getByTestId('send-button').getAttribute('data-blockers')}`));
  assert.equal(await modal.getByTestId('send-button').isDisabled(), false, 'Send is offered again, acknowledgments kept');
  await modal.getByTestId('review-cancel').click();
});

test('the review shows Talentia\'s names and refuses codes Talentia does not accept, before anything is written', async () => {
  await draftFromSentPo();
  await app.evaluate(() => {
    const ctx = window.__poBoost;
    const d = structuredClone(ctx.draft);
    d.supplier = { code: d.supplier.code, label: 'ACME Office Supplies (fake)' };
    d.lines[0].item = { code: 'RETIREDITEM', label: 'Retired item' };
    ctx.saveDraft(d);
    ctx.rerenderRoute();
  });
  await app.waitForFunction(() => !document.querySelector('[data-testid="review-button"]')?.disabled, null, { timeout: 30000 });
  const before = (await mockRequests()).filter((r) => r.path.includes('createEntete')).length;
  await app.getByTestId('review-button').click();
  const modal = app.getByTestId('review-modal');
  const refused = modal.getByTestId('codes-refused');
  await refused.waitFor({ timeout: 30000 });
  assert.match(await refused.innerText(), /RETIREDITEM/);
  assert.match(await modal.getByTestId('supplier-name-differs').innerText(), /ACME Office Supplies \(fake\)/);
  assert.match(await modal.locator('.kv').first().innerText(), /NORTHWIND IT \(SUP-TEST-1\)/);
  await acknowledgeReview(modal);
  assert.equal(await modal.getByTestId('send-button').isDisabled(), true, 'no send with a refused code');
  await shot(app, '14-review-codes-refused');
  await modal.getByTestId('review-cancel').click();
  assert.equal((await mockRequests()).filter((r) => r.path.includes('createEntete')).length, before);
});

test('a duplicate check that failed needs an explicit acknowledgment, and can be run again', async () => {
  const review = await draftFromSentPo();
  await mock.setScenario({ listFailures: { ENGDE: 99 } });
  await review.click();
  const modal = app.getByTestId('review-modal');
  await modal.getByTestId('dup-error').waitFor({ timeout: 30000 });
  await mock.setScenario({ listFailures: null });
  // The code check runs alongside: its outcome decides which acknowledgments exist, so wait for it.
  await app.waitForFunction(() => !(document.querySelector('[data-testid="send-button"]')?.dataset.blockers ?? 'codes').split(' ').includes('codes'), null, { timeout: 30000 });
  await modal.getByTestId('confirm-checkbox').check();
  if (await modal.getByTestId('ack-unverified').count()) await modal.getByTestId('ack-unverified').check();
  assert.equal(await modal.getByTestId('send-button').isDisabled(), true, 'not without the acknowledgment');
  await modal.getByTestId('dup-incomplete-ack').check();
  assert.equal(await modal.getByTestId('send-button').isDisabled(), false, `blocked by: ${await modal.getByTestId('send-button').getAttribute('data-blockers')}`);
  await shot(app, '09-dup-check-failed');
  await modal.getByTestId('dup-retry').click();
  await modal.getByTestId('dup-error').waitFor({ state: 'detached', timeout: 30000 });
  await modal.getByTestId('dup-checking').waitFor({ state: 'detached', timeout: 30000 });
  assert.equal(await modal.getByTestId('dup-incomplete-ack').count(), 0, 'complete check: no such acknowledgment');
  await modal.getByTestId('review-cancel').click();
});

test('a page left never writes its draft back: a PO used as a starting point stays the draft shown and saved', async () => {
  await draftFromSentPo();
  // A draft whose supplier details the New PO page reads a moment after it opens; Talentia answers slowly.
  const left = await app.evaluate(() => {
    const ctx = window.__poBoost;
    const d = structuredClone(ctx.draft);
    delete d.supplier.details;
    d.description = 'TEST-STALE - page left';
    ctx.saveDraft(d);
    ctx.rerenderRoute();
    return ctx.draft.id;
  });
  // Every draft saved from now on: the page left must save none (even one the next page saves over a moment later).
  await app.evaluate(() => {
    const ctx = window.__poBoost;
    ctx.saveDraftUnwatched = ctx.saveDraft;
    ctx.savedIds = [];
    ctx.saveDraft = (d) => {
      ctx.savedIds.push(d.id);
      return ctx.saveDraftUnwatched(d);
    };
  });
  await mock.setScenario({ latencyMs: 700 });
  try {
    await draftFromSentPo();
    const started = await app.evaluate(() => window.__poBoost.draft.id);
    assert.notEqual(started, left);
    // Long enough for the page left to have read the supplier and written back, if it could: a sleep, as what must not
    // happen (that page writing, if it reads at all once left) is the subject, and has no sign of its own.
    await app.waitForTimeout(2000);
    assert.ok(!(await app.evaluate(() => window.__poBoost.savedIds)).includes(left), 'the page left wrote its draft back');
    assert.equal(await app.evaluate(() => window.__poBoost.draft.id), started);
    assert.notEqual(await app.getByTestId('description').inputValue(), 'TEST-STALE - page left');
    assert.equal(await app.evaluate(() => chrome.storage.local.get('activeDraftId').then((r) => r.activeDraftId)), started);
  } finally {
    await mock.setScenario({ latencyMs: 0 });
    await app.evaluate(() => {
      const ctx = window.__poBoost;
      ctx.saveDraft = ctx.saveDraftUnwatched;
      delete ctx.saveDraftUnwatched;
      delete ctx.savedIds;
    });
  }
});

test('drafts begun before 1.97 open without the date they started with, any other date stays; opening writes none of them', async () => {
  const today = localDay();
  const before = await app.evaluate(async (day) => {
    const { drafts = {}, activeDraftId } = await chrome.storage.local.get(['drafts', 'activeDraftId']);
    const { dateOwn, ...draft } = { ...window.__poBoost.draft, description: 'E2E old draft', createdAt: Date.now(), realizationDate: day };
    const added = { d_old: { ...draft, id: 'd_old' }, d_dated: { ...draft, id: 'd_dated', realizationDate: '2027-03-31' } };
    await chrome.storage.local.set({ drafts: { ...drafts, ...added } });
    return { added, dateOwn, activeDraftId };
  }, today);
  assert.equal(before.dateOwn, true, 'a draft of this version is marked');
  // As the draft being edited, at start: its date in the page, and what is stored then.
  const start = async (id) => {
    await app.evaluate((activeDraftId) => chrome.storage.local.set({ activeDraftId }), id);
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extId}/app.html#home`);
    await page.waitForSelector('[data-testid="session-pill"]');
    const date = await page.evaluate(() => window.__poBoost.draft.realizationDate);
    await page.close();
    return date;
  };
  assert.deepEqual([await start('d_old'), await start('d_dated')], ['', '2027-03-31']);
  // Written by nobody: the sync would take it for a change newer than another computer's.
  const { d_old, d_dated } = await app.evaluate(async () => (await chrome.storage.local.get('drafts')).drafts);
  assert.deepEqual({ d_old, d_dated }, before.added);
  // That very day, picked by the user since: theirs, at the next start too.
  await app.evaluate(async () => {
    const { drafts } = await chrome.storage.local.get('drafts');
    drafts.d_old.dateOwn = true;
    await chrome.storage.local.set({ drafts });
  });
  assert.equal(await start('d_old'), today);
  await app.evaluate(async (activeDraftId) => {
    const { drafts } = await chrome.storage.local.get('drafts');
    delete drafts.d_old;
    delete drafts.d_dated;
    await chrome.storage.local.set({ drafts, activeDraftId });
  }, before.activeDraftId);
  await app.bringToFront();
});

test('the same draft in two tabs: changed or deleted in one, closing the other never brings the old one back', async () => {
  await closeDialogs(app);
  const id = await app.evaluate(async () => (await window.__poBoost.startNewDraft(null, { notifyKept: false })).id);
  const stored = () => app.evaluate(async (d) => (await chrome.storage.local.get('drafts')).drafts[d]?.description ?? null, id);
  await app.evaluate(() => { location.hash = '#home'; });
  const open = async () => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extId}/app.html#new?step=order`);
    await page.getByTestId('description').waitFor();
    return page;
  };
  const [one, two] = [await open(), await open()];
  await one.getByTestId('description').fill('TEST-TABS - first');
  await waitUntil(two, () => window.__poBoost.draft.description === 'TEST-TABS - first' && document.querySelector('[data-testid="description"]').value === 'TEST-TABS - first');
  // Closed right after typing: what was typed is saved on the way out.
  await one.getByTestId('description').fill('TEST-TABS - second');
  await one.close({ runBeforeUnload: true });
  await waitUntil(app, async (d) => (await chrome.storage.local.get('drafts')).drafts[d]?.description === 'TEST-TABS - second', id);
  await two.close({ runBeforeUnload: true });
  await app.waitForTimeout(500);
  assert.equal(await stored(), 'TEST-TABS - second');

  const three = await open();
  await app.evaluate((d) => window.__poBoost.deleteDraft(d), id);
  await three.close({ runBeforeUnload: true });
  await app.waitForTimeout(500);
  assert.equal(await stored(), null, 'deleted, then back');

  // Typed in after that: kept as another draft, and said.
  const id2 = await app.evaluate(async () => {
    const { id } = await window.__poBoost.startNewDraft(null, { notifyKept: false });
    await window.__poBoost.setActiveDraft({ ...window.__poBoost.draft, description: 'TEST-TABS - third' });
    return id;
  });
  const four = await open();
  await app.evaluate((d) => window.__poBoost.deleteDraft(d), id2);
  await four.getByTestId('description').fill('TEST-TABS - fourth');
  await four.getByText('kept as a new draft').waitFor();
  assert.equal(await four.getByTestId('description').inputValue(), 'TEST-TABS - fourth');
  const other = await four.evaluate(() => window.__poBoost.draft.id);
  assert.equal(await app.evaluate(async (d) => (await chrome.storage.local.get('drafts')).drafts[d] === undefined, id2), true, 'the one deleted stays so');
  assert.equal(await app.evaluate(async (d) => (await chrome.storage.local.get('drafts')).drafts[d]?.description, other), 'TEST-TABS - fourth');
  await four.close();
  await app.evaluate(async (d) => {
    await window.__poBoost.startNewDraft(null, { notifyKept: false });
    await window.__poBoost.deleteDraft(d);
  }, other);
  await app.bringToFront();
});

test('a page whose draft was replaced (Start over) writes nothing more before it is drawn again: the new draft stays', async () => {
  await closeDialogs(app);
  await app.getByTestId('nav-new').click();
  await app.evaluate(() => { location.hash = '#new?step=order'; });
  await app.getByTestId('description').waitFor();
  await app.getByTestId('description').fill('TEST-OLD - replaced');
  // The new draft is set; an edit of the page still showing the old one (a field left as the question opened, a lookup
  // answering) lands before the page is drawn again.
  const out = await app.evaluate(async () => {
    const ctx = window.__poBoost;
    const field = document.querySelector('[data-testid="description"]');
    const fresh = await ctx.startNewDraft(null, { notifyKept: false });
    field.value = 'TEST-OLD - late edit';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    field.dispatchEvent(new Event('blur'));
    return { fresh: fresh.id, now: ctx.draft.id, description: ctx.draft.description };
  });
  assert.deepEqual([out.now, out.description], [out.fresh, ''], 'the old draft came back');
  await app.evaluate(() => window.__poBoost.rerenderRoute());
  assert.equal(await app.getByTestId('description').inputValue(), '');
});

test('Active says when the receipts list failed, and Retry reloads it', async () => {
  await closeDialogs(app);
  // A refused read is read once more from a new window: here Talentia refuses every read of the list, until Retry.
  await mock.setScenario({ listFailures: { ENRDE: 1000 } });
  await app.evaluate(() => window.__poBoost.service.refreshOrders().catch(() => {}));
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('orders-partial').waitFor({ timeout: 30000 });
  await shot(app, '13-receipts-failed');
  // The lists stay shown while read again (1.100): the page's own read has ended first, else it succeeds by itself.
  await app.locator('[data-testid="orders-refresh"][aria-busy="false"]').waitFor({ timeout: 30000 });
  await mock.setScenario({ listFailures: null });
  await app.getByTestId('orders-partial-retry').click();
  await app.getByTestId('orders-partial').waitFor({ state: 'detached', timeout: 30000 });
});

test('a sent draft is marked, deleting it keeps its send record, and Check always answers', async () => {
  await closeDialogs(app);
  await app.evaluate(async () => {
    const line = { category: null, subcategory: null, item: null, description: 'x', quantity: 1, unit: null, unitPrice: 10 };
    const { drafts = {}, journals = {}, history = [] } = await chrome.storage.local.get(['drafts', 'journals', 'history']);
    drafts.d_e2e_sent = { id: 'd_e2e_sent', company: '999001', description: 'E2E sent draft', lines: [line], updatedAt: Date.now() };
    journals.d_e2e_sent = { draftId: 'd_e2e_sent', phase: 'needs_attention', reason: 'after_header', poNumber: '95999' };
    history.unshift({ id: 'h_e2e_norecord', draftId: 'd_e2e_gone', poNumber: null, phase: 'needs_attention', reason: 'after_header', sentAt: Date.now(), amount: 0, draft: { description: 'E2E no record', lines: [line] } });
    await chrome.storage.local.set({ drafts, journals, history });
  });
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-drafts').click();
  const row = app.locator('tr[data-draft="d_e2e_sent"]');
  assert.match(await row.getByTestId('draft-sent').innerText(), /95999/);
  await shot(app, '10-drafts-sent');
  await rowAction(row, 'delete', 'draft-menu');
  const ok = app.getByTestId('confirm-ok');
  await ok.waitFor();
  assert.match(await app.locator('.modal').last().innerText(), /95999/);
  assert.match(await ok.getAttribute('class'), /danger/);
  await shot(app, '11-confirm-delete-sent');
  await ok.click();
  await row.waitFor({ state: 'detached' });
  assert.ok((await storage(app, ['journals'])).journals.d_e2e_sent, 'the send record survives');
  await app.getByTestId('stage-approval').click();
  await app.getByTestId('talentia-table').locator('tr', { hasText: 'E2E no record' }).getByTestId('lc-next').click();
  await app.locator('.toast').filter({ hasText: /no send record/ }).waitFor({ timeout: 15000 });
});

test('Start over asks only when something would be lost, with a danger confirmation', async () => {
  await closeDialogs(app);
  await app.getByTestId('nav-new').click();
  await app.getByTestId('description').fill('E2E start over');
  await app.getByTestId('clear-draft').click();
  await app.getByTestId('confirm-ok').waitFor();
  assert.match(await app.getByTestId('confirm-ok').getAttribute('class'), /danger/);
  await app.getByTestId('confirm-ok').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="description"]')?.value === '', null, { timeout: 10000 });
  const empty = await app.evaluate(() => window.__poBoost.draft.id);
  await app.getByTestId('clear-draft').click();
  await app.waitForFunction((id) => window.__poBoost.draft.id !== id, empty);
  assert.equal(await app.getByTestId('confirm-ok').count(), 0, 'an empty draft is replaced without a question');
});

// ----- Backups and shared templates

const jsonFile = (name, data) => ({ name, mimeType: 'application/json', buffer: Buffer.from(typeof data === 'string' ? data : JSON.stringify(data)) });

// The downloads `act` starts: once the first one came (10 s at most), and `settle` ms more where a second one must not
// come (a double click).
// (1.91) A report of POs asks PO only or PO with lines before it saves: PO only, as before.
async function poOnly(page, button) {
  await button.click();
  const dialog = page.getByTestId('rp-export-dialog');
  await dialog.getByTestId('xc-what-po').check();
  await dialog.getByTestId('rp-xl-go').click();
}
async function downloadsOf(page, act, { settle = 0 } = {}) {
  const seen = [];
  const onDownload = (d) => seen.push(d);
  page.on('download', onDownload);
  try {
    const first = page.waitForEvent('download', { timeout: 10000 }).catch(() => null);
    await act();
    await first;
    if (settle) await page.waitForTimeout(settle);
  } finally {
    page.off('download', onDownload);
  }
  return seen;
}
// Long enough for the download of a second click to start: a sleep, as no second download (nothing to wait for) is what
// these checks are about.
const SECOND_DOWNLOAD_MS = 1500;
const contentOf = async (download) => JSON.parse(await readFile(await download.path(), 'utf8'));

const BACKUP_PASSWORD = 'blue truck orders';

// Settings → Export a backup, through its dialog, protected by `password` (`double`: every click a double click).
// Resolves to the downloads it started.
async function exportBackup(page, { password = BACKUP_PASSWORD, double = false } = {}) {
  const click = (locator) => (double ? locator.dblclick() : locator.click());
  return downloadsOf(page, async () => {
    await click(page.getByTestId('data-export'));
    const dialog = page.getByTestId('backup-dialog');
    await dialog.waitFor();
    await dialog.getByTestId('backup-password').fill(password);
    await dialog.getByTestId('backup-password-confirm').fill(password);
    await click(dialog.getByTestId('backup-go'));
    await dialog.waitFor({ state: 'detached', timeout: 20000 });
  }, { settle: double ? SECOND_DOWNLOAD_MS : 0 });
}

// A saved backup: the protected file, and the backup it holds (opened here as PO Boost opens it).
async function backupOf(download, password = BACKUP_PASSWORD) {
  const locked = await contentOf(download);
  return { locked, backup: await unprotectBackup(locked, password) };
}

// Settings → Import a file, with a protected backup: its password given, then on to the import dialog.
async function importBackup(page, name, locked, password = BACKUP_PASSWORD) {
  await page.getByTestId('data-import-input').setInputFiles(jsonFile(name, locked));
  const unlock = page.getByTestId('unlock-dialog');
  await unlock.waitFor();
  await unlock.getByTestId('unlock-password').fill(password);
  await unlock.getByTestId('unlock-go').click();
  await unlock.waitFor({ state: 'detached', timeout: 20000 });
}

let sharedFile = null;

test('templates: Export says what the file holds, then saves one clean file named after the template and the date, once per click', async () => {
  await closeDialogs(app);
  await app.evaluate(async () => {
    const { templates = [] } = await chrome.storage.local.get('templates');
    const line = {
      category: { code: 'HONORAIRE', label: 'Honoraires' }, subcategory: { code: 'HONO_IT', label: 'Honoraires IT' },
      item: { code: 'TEST-CATEGORY', label: 'Prestations informatiques' }, description: 'Licences', quantity: 2, unit: { code: 'J', label: 'Jour' }, unitPrice: 150,
    };
    templates.unshift({
      id: 't_e2e_share', name: 'E2E share: Licenses 2026/2027', createdAt: Date.now(), draft: {
        id: 'd_tpl_share', company: '999001', supplier: { code: 'SUP-TEST-1', label: 'NORTHWIND IT', details: { address: ['1, rue de la Gare'] } }, description: 'E2E licences',
        department: { code: 'TEST-ENTITY', label: 'TEST ENTITY SERVICES', axes: [{ code: 'CC-TEST' }] }, nature: { code: 'AUTRE', label: 'Autre', manualReceipt: true },
        realizationDate: '2026-11-27', headerNote: 'Contract 2026-17', lines: [{ ...line, reference: 'Licences SAP' }],
      },
    });
    await chrome.storage.local.set({ templates });
  });
  await openTemplates(app);
  const card = app.getByTestId('template-card').filter({ hasText: 'E2E share' });
  await card.waitFor();
  assert.deepEqual(await auditUi(app), [], 'templates page');
  const dialog = app.getByTestId('templates-export-dialog');
  const [download, ...more] = await downloadsOf(app, async () => {
    await card.getByTestId('template-export').dblclick();
    await dialog.waitFor();
    assert.equal(await dialog.count(), 1, 'a double click opens one dialog');
    assert.equal(await dialog.getByTestId('templates-export-prices').isChecked(), true, 'and changes nothing in it');
    assert.match(await dialog.getByTestId('templates-export-holds').innerText(), /supplier|fournisseur/);
    assert.match(await dialog.getByTestId('templates-export-plain').innerText(), /not encrypted|pas chiffré/);
    assert.deepEqual(await auditUi(app), [], 'template export dialog');
    await shot(app, '28-export-template');
    await dialog.getByTestId('templates-export-go').dblclick();
    await dialog.waitFor({ state: 'detached' });
  }, { settle: SECOND_DOWNLOAD_MS });
  assert.ok(download, 'a file was saved');
  assert.equal(more.length, 0, 'a double click saves one file');
  assert.match(download.suggestedFilename(), new RegExp(`^E2E share - Licenses 2026-2027_${localDay()}_\\d{2}-\\d{2}-\\d{2}\\.json$`), 'the date, then the time to the second');
  sharedFile = await contentOf(download);
  assert.deepEqual([sharedFile.format, sharedFile.formatVersion, sharedFile.templates.map((x) => x.name)], ['po-boost-templates', 1, ['E2E share: Licenses 2026/2027']]);
  const text = JSON.stringify(sharedFile);
  for (const local of ['999001', 'company', 't_e2e_share', 'd_tpl_share', 'rue de la Gare', 'CC-TEST', 'manualReceipt']) assert.ok(!text.includes(local), local);
  const sharedPo = sharedFile.templates[0].purchaseOrder;
  assert.deepEqual([sharedPo.headerNote, sharedPo.lines[0].externalReference, sharedPo.lines[0].unitPrice], ['Contract 2026-17', 'Licences SAP', 150], 'all of it, unless unticked');
  await card.getByTestId('template-export').waitFor({ state: 'visible' });
  assert.equal(await card.getByTestId('template-export').isEnabled(), true, 'the button comes back');

  // Prices, the lines' own references and the header note: left out when unticked.
  const [lean] = await downloadsOf(app, async () => {
    await card.getByTestId('template-export').click();
    await dialog.waitFor();
    // The second click of a double click, landing on a box of the dialog just opened: ignored.
    await dialog.getByTestId('templates-export-prices').dispatchEvent('click', { detail: 2 });
    assert.equal(await dialog.getByTestId('templates-export-prices').isChecked(), true, 'the second click of a double click');
    for (const key of ['prices', 'references', 'note']) await dialog.getByTestId(`templates-export-${key}`).uncheck();
    await dialog.getByTestId('templates-export-go').click();
    await dialog.waitFor({ state: 'detached' });
  });
  const leanText = JSON.stringify(await contentOf(lean));
  for (const left of ['unitPrice', 'externalReference', 'headerNote', 'Contract 2026-17', 'Licences SAP']) assert.ok(!leanText.includes(left), left);
});

test('templates: a shared file adds each template once, numbered when its name is taken, for the importer\'s company', async () => {
  await closeDialogs(app);
  await openTemplates(app);
  const input = app.getByTestId('templates-import-input');
  const dialog = app.getByTestId('import-dialog');
  // The same file again: already there.
  await input.setInputFiles(jsonFile('same.json', sharedFile));
  await dialog.getByTestId('import-nothing').waitFor();
  assert.equal(await dialog.getByTestId('import-template').getAttribute('data-status'), 'present');
  assert.equal(await dialog.getByTestId('import-go').count(), 0, 'nothing to import: only Close');
  await dialog.getByTestId('import-close').click();
  await dialog.waitFor({ state: 'detached' });
  // A colleague's version at another price, one more template, and that one twice.
  const theirs = structuredClone(sharedFile);
  theirs.templates[0].purchaseOrder.lines[0].unitPrice = 175;
  const second = structuredClone(theirs.templates[0]);
  second.name = 'E2E second';
  second.purchaseOrder.description = 'E2E second';
  theirs.templates.push(second, structuredClone(second));
  await input.setInputFiles(jsonFile('E2E share - Licenses 2026-2027_2026-11-27.json', theirs));
  await dialog.waitFor();
  assert.deepEqual(await dialog.getByTestId('import-template').evaluateAll((els) => els.map((e) => e.dataset.status)), ['new', 'new', 'repeat']);
  assert.match(await dialog.getByTestId('import-renamed').innerText(), /E2E share: Licenses 2026\/2027 \(2\)/);
  assert.match(await dialog.getByTestId('import-source').innerText(), /Shared templates|Modèles partagés/);
  assert.deepEqual(await auditUi(app), [], 'import dialog');
  await shot(app, '28-import-templates');
  const boxes = dialog.getByTestId('import-template-box');
  await boxes.nth(1).uncheck();
  assert.equal(await dialog.getByTestId('import-templates-box').evaluate((b) => b.indeterminate), true);
  await boxes.nth(0).uncheck();
  assert.equal(await dialog.getByTestId('import-go').isDisabled(), true, 'nothing chosen, nothing to import');
  await dialog.getByTestId('import-templates-box').check();
  assert.equal(await boxes.nth(1).isChecked(), true);
  await dialog.getByTestId('import-go').dblclick();
  await dialog.waitFor({ state: 'detached' });
  await app.locator('.toast').filter({ hasText: /Imported: 2 templates|Importé : 2 modèles/ }).waitFor();
  assert.equal(await app.locator('[data-testid="template-card"].just-imported').count(), 2);
  const { templates } = await storage(app, ['templates']);
  const imported = templates.filter((x) => x.importedAt);
  assert.deepEqual(imported.map((x) => x.name), ['E2E share: Licenses 2026/2027 (2)', 'E2E second'], 'added once, in the file\'s order');
  assert.deepEqual(imported.map((x) => [x.draft.company, x.draft.supplier]), [['', { code: 'SUP-TEST-1', label: 'SUP-TEST-1' }], ['', { code: 'SUP-TEST-1', label: 'SUP-TEST-1' }]]);
  const secondCard = app.getByTestId('template-card').filter({ hasText: 'E2E second' });
  assert.equal(await secondCard.getByTestId('template-imported').count(), 1);
  await shot(app, '29-templates-imported');
  // Used, a shared template takes the company the user works in.
  await secondCard.getByTestId('template-use').click();
  await app.waitForFunction(() => location.hash === '#new');
  assert.equal(await app.evaluate(() => window.__poBoost.draft.company), '999001');
});

test('a backup holds only what PO Boost keeps in this browser, and importing it again adds nothing', async () => {
  await closeDialogs(app);
  await openSettings(app, 'data');
  await app.getByTestId('backup-card').scrollIntoViewIfNeeded();
  await shot(app, '30-settings-backup');
  const [download, ...more] = await exportBackup(app, { double: true });
  assert.ok(download, 'a file was saved');
  assert.equal(more.length, 0, 'a double click saves one file');
  assert.match(download.suggestedFilename(), new RegExp(`^(PO Boost backup|Sauvegarde PO Boost)_${localDay()}_\\d{2}-\\d{2}-\\d{2}\\.json$`));
  const { locked, backup } = await backupOf(download);
  assert.deepEqual(Object.keys(locked), ['format', 'formatVersion', 'protected'], 'always protected');
  assert.deepEqual(Object.keys(backup), ['format', 'formatVersion', 'exportedAt', 'exportedWith', 'templates', 'drafts', 'sentPurchaseOrders', 'poMarks', 'recentValues', 'preferences', 'pageChoices']);
  assert.match(backup.exportedWith, /^PO Boost \d+\.\d+\.\d+$/);
  const stored = await storage(app, null);
  assert.ok(stored.lineLists && stored.journals, 'this browser does hold Talentia line lists and send records');
  const text = JSON.stringify(backup);
  for (const leak of ['lineLists', 'vdocDocs', 'journals', 'activeDraftId', '"axes"', '"details"', 'rue de la Gare']) assert.ok(!text.includes(leak), leak);
  assert.ok(backup.sentPurchaseOrders.some((e) => e.poNumber === '95962'), 'the POs sent with PO Boost');
  assert.ok(backup.templates.some((x) => x.name === 'E2E second' && x.importedAt));
  await importBackup(app, download.suggestedFilename(), locked);
  const dialog = app.getByTestId('import-dialog');
  await dialog.getByTestId('import-nothing').waitFor();
  assert.match(await dialog.getByTestId('import-source').innerText(), /PO Boost backup|Sauvegarde PO Boost/);
  assert.deepEqual(await auditUi(app), [], 'import dialog with nothing to import');
  await shot(app, '31-import-nothing');
  await dialog.getByTestId('import-close').click();
  await dialog.waitFor({ state: 'detached' });
  // All else here already: budgets the file holds and this browser lacks are still offered.
  await app.evaluate(async () => chrome.storage.local.set({ budgetBook: { v: 1, lines: [{ id: 'BL-00001', name: 'ACME run', costCenter: 'CC-TEST', years: { 2026: { budget: 1000 } } }] } }));
  const [withBudget] = await exportBackup(app);
  const { locked: budgetLocked } = await backupOf(withBudget);
  await app.evaluate(() => chrome.storage.local.remove('budgetBook'));
  await importBackup(app, withBudget.suggestedFilename(), budgetLocked);
  await dialog.getByTestId('import-budgets-box').waitFor();
  await dialog.getByTestId('import-go').click();
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual((await storage(app, ['budgetBook'])).budgetBook.lines.map((l) => l.id), ['BL-00001']);
  await app.evaluate(() => chrome.storage.local.remove('budgetBook'));
});

test('a backup is always protected by a password: nothing in it can be read, and only that password opens it', async () => {
  await closeDialogs(app);
  await openSettings(app, 'data');
  // The password asked twice, said when too short or different, never kept.
  await app.getByTestId('data-export').click();
  const exporting = app.getByTestId('backup-dialog');
  await exporting.waitFor();
  assert.match(await exporting.getByTestId('backup-protected').innerText(), /encrypted|chiffré/);
  const go = exporting.getByTestId('backup-go');
  assert.equal(await go.isDisabled(), true, 'no backup without a password');
  await exporting.getByTestId('backup-password').fill('too short');
  await exporting.getByTestId('backup-password-confirm').focus();
  assert.match(await exporting.getByTestId('backup-password-error').innerText(), /12 characters|12 caractères/);
  assert.equal(await go.isDisabled(), true);
  await exporting.getByTestId('backup-password').fill('blue truck orders');
  await exporting.getByTestId('backup-password-confirm').fill('blue truck order!');
  assert.match(await exporting.getByTestId('backup-password-error').innerText(), /do not match|ne correspondent pas/);
  await exporting.getByTestId('backup-password-confirm-show').click();
  assert.equal(await exporting.getByTestId('backup-password-confirm').getAttribute('type'), 'text', 'shown on demand');
  assert.deepEqual(await auditUi(app), [], 'export dialog');
  await shot(app, '54-export-protected');
  await exporting.getByTestId('backup-cancel').click();
  await exporting.waitFor({ state: 'detached' });

  const [download, ...more] = await exportBackup(app, { double: true });
  assert.equal(more.length, 0, 'one file');
  const locked = await contentOf(download);
  assert.deepEqual(Object.keys(locked), ['format', 'formatVersion', 'protected']);
  assert.deepEqual(Object.keys(locked.protected), ['cipher', 'kdf', 'iterations', 'salt', 'iv', 'data']);
  // Readable: the method only. Salt, iv and data are random or encrypted bytes in base64url, where a short word may show
  // by chance: checked as bytes, which hold no text of the backup.
  for (const part of ['salt', 'iv', 'data']) assert.match(locked.protected[part], /^[A-Za-z0-9_-]+$/, part);
  const readable = JSON.stringify({ ...locked, protected: { ...locked.protected, salt: '', iv: '', data: '' } });
  for (const leak of ['95962', 'E2E second', 'NORTHWIND', 'SUP-TEST-1', '999001', 'Data Engineer']) assert.ok(!readable.includes(leak), leak);
  const bytes = Buffer.from(locked.protected.data, 'base64url');
  for (const leak of ['po-boost-backup', 'sentPurchaseOrders', 'E2E second', 'NORTHWIND IT']) assert.ok(!bytes.includes(leak), `${leak} (bytes)`);
  assert.ok(!JSON.stringify(await storage(app, null)).includes('blue truck'), 'the password is never kept');

  // Import: the password asked for; a wrong one says so and lets the user try again.
  await app.getByTestId('data-import-input').setInputFiles(jsonFile(download.suggestedFilename(), locked));
  const unlock = app.getByTestId('unlock-dialog');
  await unlock.waitFor();
  await unlock.getByTestId('unlock-password').fill('blue truck order');
  await unlock.getByTestId('unlock-go').click();
  await unlock.getByTestId('unlock-error').waitFor();
  assert.match(await unlock.getByTestId('unlock-error').innerText(), /Wrong password|Mot de passe incorrect/);
  assert.deepEqual(await auditUi(app), [], 'unlock dialog');
  await shot(app, '55-unlock');
  await unlock.getByTestId('unlock-password').fill('blue truck orders');
  await unlock.getByTestId('unlock-password').press('Enter');
  await unlock.waitFor({ state: 'detached' });
  const dialog = app.getByTestId('import-dialog');
  await dialog.getByTestId('import-nothing').waitFor();
  await dialog.getByTestId('import-close').click();
  await dialog.waitFor({ state: 'detached' });

  // Canceled, nothing happens; damaged settings are refused before any password is asked.
  await app.getByTestId('data-import-input').setInputFiles(jsonFile('again.json', locked));
  await unlock.waitFor();
  await unlock.getByTestId('unlock-cancel').click();
  await unlock.waitFor({ state: 'detached' });
  assert.equal(await app.getByTestId('import-dialog').count(), 0);
  await app.getByTestId('data-import-input').setInputFiles(jsonFile('damaged.json', { ...locked, protected: { ...locked.protected, iterations: 10 } }));
  await app.locator('.toast').filter({ hasText: /damaged|endommagé/ }).waitFor();
  assert.equal(await unlock.count(), 0);
});

test('a backup without a password is never imported, plain or from PO Boost 1.0 to 1.5, not even its templates; nothing is written', async () => {
  await closeDialogs(app);
  const line = { category: null, subcategory: null, item: null, description: 'x', quantity: 1, unit: null, unitPrice: 10 };
  const earlier = {
    app: EARLIER_FORMATS.app, version: 'e2e', data: {
      templates: [{ id: 't_e2e_import', name: 'E2E imported', createdAt: Date.now(), draft: { id: 'tpl', description: 'E2E', lines: [line] } }],
      drafts: { d_e2e_plain: { id: 'd_e2e_plain', description: 'Plain', lines: [line] } },
    },
  };
  const plain = {
    format: 'po-boost-backup', formatVersion: 1, exportedAt: new Date().toISOString(),
    templates: [{ name: 'E2E plain', purchaseOrder: { description: 'E2E plain', lines: [{ description: 'x', quantity: 1, unitPrice: 10 }] } }],
  };
  const keys = ['templates', 'drafts', 'history', 'recentValues', 'poMarks'];
  const before = await storage(app, keys);
  const refused = app.locator('.toast').filter({ hasText: /not protected by a password|pas protégée par un mot de passe/ });
  for (const [page, input, name, content] of [['settings', 'data-import-input', 'po-boost.json', earlier], ['settings', 'data-import-input', 'plain.json', plain],
    ['templates', 'templates-import-input', 'plain.json', plain]]) {
    if (page === 'settings') await openSettings(app, 'data');
    else await openTemplates(app);
    // The same message replaces the one shown: each file's own is waited for.
    await app.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
    await app.getByTestId(input).setInputFiles(jsonFile(name, content));
    await refused.first().waitFor();
    assert.equal(await app.getByTestId('import-dialog').count(), 0, `${page}: ${name}`);
  }
  await shot(app, '12-import-refused');
  assert.deepEqual(await storage(app, keys), before, 'nothing written');
});

test('a file that is not a PO Boost file is refused with a clear message, and nothing is written', async () => {
  await closeDialogs(app);
  await openSettings(app, 'data');
  const keys = ['templates', 'drafts', 'recentValues'];
  const before = await storage(app, keys);
  for (const [name, content, message] of [
    ['notes.json', '{ not json', /not JSON|pas du JSON/],
    ['other.json', { hello: 'world' }, /not a PO Boost file\. Nothing|n’est pas un fichier PO Boost\. Rien/],
    ['newer.json', { format: 'po-boost-templates', formatVersion: 99, templates: [] }, /newer PO Boost|plus récente/],
    ['damaged.json', { format: 'po-boost-templates', formatVersion: 1, templates: [{ name: 'x', purchaseOrder: { lines: [] } }] }, /damaged \(template 1\)|endommagé \(modèle 1\)/],
  ]) {
    await app.getByTestId('data-import-input').setInputFiles(jsonFile(name, content));
    await app.locator('.toast').filter({ hasText: message }).waitFor();
    assert.equal(await app.getByTestId('import-dialog').count(), 0, name);
  }
  assert.deepEqual(await storage(app, keys), before, 'nothing written');
});

test('waiting for Talentia shows each step live, the time spent and placeholder rows, then the list', async () => {
  await closeDialogs(app);
  await mock.setScenario({ latencyMs: 300 });
  // Rows already read live stay shown while read again (1.100): the panel is for lists not read yet, as a company's first.
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-all').click();
  await app.locator('[data-testid="orders-refresh"][aria-busy="false"]').waitFor({ timeout: 30000 });
  await app.evaluate(() => { window.__poBoost.service.ordersScope = null; });
  await app.getByTestId('orders-refresh').click();
  const panel = app.getByTestId('orders-progress');
  await panel.waitFor({ timeout: 10000 });
  await panel.locator('li[data-step="entry"][data-status="running"]').waitFor({ timeout: 20000 });
  assert.equal(await panel.locator('li[data-step="window"]').getAttribute('data-status'), 'done');
  assert.equal(await panel.locator('.pp-row').count(), 4, 'placeholder rows');
  await app.waitForFunction(() => /^[1-9]\d* s$/.test(document.querySelector('[data-testid="orders-progress-clock"]')?.textContent || ''), null, { timeout: 5000 });
  await shot(app, '15-orders-loading');
  await panel.locator('li[data-step="reception"][data-status="running"]').waitFor({ timeout: 20000 });
  assert.match(await panel.locator('li[data-step="entry"]').innerText(), /found/);
  await app.getByTestId('talentia-table').waitFor({ timeout: 30000 });
  await mock.setScenario({ latencyMs: 0 });
});

// ---------------------------------------------------------------- approvals from VDoc

test('a PO\'s own PDF from VDoc (1.95): from its page or its ⋮ menu, any stage, read on click; signed out, VDoc\'s sign-in first; said when VDoc has none', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await mock.setScenario({ latencyMs: 0, vdoc: 'ok', orders: [
    { numeroEngagement: '97701', libelle: 'Received in full', statusEngagement: '3', valueSatut: 'Réceptionné', montantEngage: 2400, montantReception: 2400 },
    { numeroEngagement: '97702', libelle: 'Not in VDoc', statusEngagement: '2', montantEngage: 900, montantReception: 0, vdoc: null },
  ] });
  mock.expire('vdoc');
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-all').click();
  await app.getByTestId('orders-refresh').click();
  const table = app.getByTestId('talentia-table');
  const row = (po) => table.locator(`tr[data-po="${po}"]`);
  await row('97701').waitFor({ timeout: 20000 });
  // PDFs asked of the browser are recorded, not opened; VDoc's own sign-in tab opens as usual.
  await app.evaluate(() => {
    window.__opened = [];
    window.__create = chrome.tabs.create;
    chrome.tabs.create = (options) => (options.url.includes('DownloadDBFile') ? (window.__opened.push(options.url), Promise.resolve({ id: 0 })) : window.__create.call(chrome.tabs, options));
  });
  const opened = (n) => app.waitForFunction((count) => window.__opened.length === count, n, { timeout: 30000 })
    .then(() => app.evaluate(() => window.__opened.at(-1)));
  const pdfUrl = (po) => `${mock.url}/vdoc/navigation?Controller=DownloadDBFile&key=${mock.state.orders.find((o) => o.raw.numeroEngagement === po).docId}:-mockpdf${po}&inline=true`;
  try {
    await row('97701').getByTestId('po-open').click();
    const details = app.getByTestId('po-details');
    await details.getByTestId('po-pdf').click();
    assert.equal(await opened(1), pdfUrl('97701'));
    await shot(app, '28-po-pdf');
    await app.keyboard.press('Escape');
    await rowAction(row('97701'), 'po-pdf');
    assert.equal(await opened(2), pdfUrl('97701'));
    await row('97702').getByTestId('po-open').click();
    await details.getByTestId('po-pdf').click();
    await app.locator('.toast').filter({ hasText: /VDoc[\s\S]*97702|97702[\s\S]*VDoc/ }).waitFor({ timeout: 20000 });
    assert.equal(await app.evaluate(() => window.__opened.length), 2, 'no file rather than a wrong one');
    await app.keyboard.press('Escape');
  } finally {
    await app.evaluate(() => { chrome.tabs.create = window.__create; });
  }
});

const cell = (table, po) => table.locator(`tr[data-po="${po}"]`).getByTestId('lc');
const docPath = (po) => `/vdoc/easysite/workplace/applications/purchase-orders-1/PurchaseProcess/edit-document/${mock.state.orders.find((o) => o.raw.numeroEngagement === po).docId}`;
// The user's task on a PO, as VDoc's task list links it (the mock's activity ids: 700000 + document id).
const taskPath = (po) => {
  const { docId } = mock.state.orders.find((o) => o.raw.numeroEngagement === po);
  return `/vdoc/easysite/workplace/plugin:sys.process/edit-document/${docId}?activity=${700000 + Number(docId)}`;
};
const stepsOf = (timeline) => timeline.locator('li.tl-step').evaluateAll((els) => els.map((e) => [e.dataset.step, e.dataset.status]));
async function waitChip(page, status) {
  await page.waitForFunction((s) => document.querySelector('[data-testid="vdoc-status"]')?.dataset.status === s, status, { timeout: 20000 });
}
async function waitApproval(page, status) {
  await page.waitForFunction((s) => document.querySelector('[data-testid="po-approval"]')?.dataset.status === s, status, { timeout: 20000 });
}

test('VDoc: signed out at first, connects through VDoc\'s own sign-in, then shows each PO\'s progress and who it waits for', async () => {
  await closeDialogs(app);
  const day = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date());
  await mock.setScenario({ latencyMs: 0, vdoc: 'ok', orders: [
    { numeroEngagement: '95980', libelle: 'Waiting for my manager', statusEngagement: '8', montantEngage: 21850 },
    { numeroEngagement: '95982', libelle: 'Over its category budget', statusEngagement: '8', montantEngage: 1000,
      vdoc: { budget: { global: [{ name: 'CC-TEST-1 / PRJ-TEST', budget: 500000, committed: 470000 }], categories: [{ name: '7) Honoraires', budget: 100000, committed: 104000 }] } } },
    { numeroEngagement: '95983', libelle: 'Sent long ago', statusEngagement: '2', montantEngage: 300 },
    { numeroEngagement: '95985', libelle: 'Not in VDoc', statusEngagement: '2', montantEngage: 200, vdoc: null },
    { numeroEngagement: '95984', libelle: 'Two approval levels', statusEngagement: '8', montantEngage: 64000,
      vdoc: {
        circuit: ['Jane ROE', 'Max POE'], step: 'Validation Niveau 2', waitingFor: ['Max POE'], comments: { 1: 'OK for the first quarter' },
        history: [
          { decision: 'Demande de validation', by: 'System Administrator', at: `${day} 17:24`, as: 'Utilisateur' },
          { decision: 'Valider', by: 'Jane ROE', at: `${day} 18:05`, as: 'Valideur Niveau 1' },
        ],
      } },
  ] });
  mock.expire('vdoc');
  await app.bringToFront();
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-all').click();
  await app.getByTestId('orders-refresh').click();
  const table = app.getByTestId('talentia-table');
  await table.locator('tr[data-po="95980"]').waitFor({ timeout: 20000 });
  const banner = app.getByTestId('vdoc-banner');
  await banner.getByTestId('vdoc-connect').waitFor({ timeout: 20000 });
  await waitChip(app, 'signed_out');
  // Without VDoc: where each PO is, and why who approves it is not known.
  assert.equal(await cell(table, '95980').getAttribute('data-phase'), 'approval');
  assert.match(await cell(table, '95980').getByTestId('lc-note').innerText(), /Connect to VDoc|Connectez-vous à VDoc/);
  await shot(app, '20-vdoc-signed-out');

  // VDoc's own sign-in opens in a background tab, which closes by itself once VDoc answers (Microsoft signs in without a
  // page, as observed on a company device).
  const signInFrom = mock.state.requests.length;
  const opened = context.waitForEvent('page');
  await banner.getByTestId('vdoc-connect').click();
  const tab = await opened;
  await tab.waitForEvent('close', { timeout: 30000 });
  const signIn = (await mockRequests()).slice(signInFrom).map((r) => r.path.split('?')[0]);
  for (const step of ['/vdoc/navigation/openid-connect-auth', '/__idp/authorize', '/vdoc/navigation/openid-connect-redirect']) assert.ok(signIn.includes(step), step);
  assert.ok(!signIn.includes('/talentiaAdmin/SSOServlet'), 'not through the Talentia portal');
  await waitChip(app, 'ok');
  assert.equal(await banner.isHidden(), true);
  await cell(table, '95980').getByTestId('lc-who').getByText(/Waiting for Jane\sROE|En attente de Jane\sROE/).waitFor({ timeout: 10000 });
  assert.match(await cell(table, '95980').getAttribute('data-tip'), /Attente Validation Direct Report/, 'VDoc\'s own words on hover');
  // Two levels: the first approved, the second waiting for its approver.
  const two = cell(table, '95984');
  await two.getByText(/level 2 of 2|niveau 2 sur 2/).waitFor({ timeout: 10000 });
  assert.match(await two.getByTestId('lc-who').innerText(), /Max\sPOE/);
  assert.deepEqual(await two.locator('.lc-group .lc-seg').evaluateAll((els) => els.map((e) => e.className.replace('lc-seg', '').trim())), ['done', 'current']);
  // Approved but never shown by VDoc: approved, and the supplier e-mail said unknown rather than guessed.
  assert.equal(await cell(table, '95985').getAttribute('data-phase'), 'approved');
  // Already sent, in another group of VDoc's list than the one it showed (1.100): read too, the group put back after.
  assert.equal(await cell(table, '95983').getAttribute('data-phase'), 'receipt');
  assert.ok((await mockRequests()).some((r) => r.method === 'POST' && r.path === '/vdoc/navigation'), 'switched from the extension page');
  await shot(app, '21-vdoc-progress');

  // 95980 is approved in VDoc (as observed on PO 96001: state "Commande validée", step "Commande"), Talentia not yet:
  // sending it to the supplier is now the creator's turn.
  mock.state.orders.find((o) => o.raw.numeroEngagement === '95980').vdoc = { state: 'Commande validée', step: 'Commande', waitingFor: ['John DOE'] };
  await app.getByTestId('orders-refresh').click();
  await app.waitForFunction(() => document.querySelector('tr[data-po="95980"] [data-testid="lc"]')?.dataset.tone === 'you', null, { timeout: 30000 });
  const mine = cell(table, '95980');
  assert.equal(await mine.getAttribute('data-phase'), 'email');
  await mine.getByText(/your turn|à vous/i).waitFor();
  // PO Boost sends it itself (1.101); VDoc's own task stays one click away in the PO window.
  const send = mine.getByTestId('lc-next');
  assert.equal(await send.evaluate((e) => e.tagName), 'BUTTON');
  assert.match(await send.innerText(), /Send to supplier|Envoyer au fournisseur/);
  assert.equal(await cell(table, '95982').getAttribute('data-phase'), 'approval', 'read from its own page now');
  await shot(app, '22-vdoc-your-turn');

  // PO Boost's VDoc requests (the order list and order pages; the tabs' own page loads aside) were reads, with VDoc's
  // own Origin and Referer (header rule 2).
  const vdocReqs = (await mockRequests()).filter((r) => r.path.startsWith('/vdoc/easysite/workplace/applications/purchase-orders-1/') && r.headers.referer);
  assert.ok(vdocReqs.length > 0);
  for (const r of vdocReqs.filter((x) => x.headers.referer.includes('block=OrdersList'))) {
    assert.equal(r.method, 'GET', r.path);
    assert.equal((r.headers.origin || '').replace(/\/$/, ''), mock.url.replace(/\/$/, ''), r.path);
  }
  assert.ok(vdocReqs.every((r) => r.method === 'GET'));
});

test('Home: where the POs stand, each count opening its stage and filter in Purchase orders; each card opening its page', async () => {
  await closeDialogs(app);
  await app.getByTestId('nav-home').click();
  const tiles = app.getByTestId('home-tiles');
  await app.waitForFunction(() => document.querySelector('[data-testid="home-tile-you"]')?.dataset.count === '1', null, { timeout: 20000 });
  const count = async (id) => Number(await tiles.getByTestId(`home-tile-${id}`).getAttribute('data-count'));
  assert.ok(await count('approval') >= 2, 'yours in approval (95982, 95984)');
  assert.ok(await count('receive') >= 1, 'approved, still to receive');
  assert.deepEqual(await app.locator('#nav .nav-group').evaluateAll((els) => els.map((e) => e.dataset.group)), ['purchasing', 'monitoring', 'finance', 'help']);
  assert.deepEqual(await auditUi(app), [], 'Home');
  await shot(app, '20-home');
  // "Your turn" opens Purchase orders In approval, on that filter alone, and the address keeps it.
  await tiles.getByTestId('home-tile-you').click();
  await app.waitForFunction(() => location.hash === '#orders?stage=approval&filter=you');
  const table = app.getByTestId('talentia-table');
  await table.locator('tr[data-po="95980"]').waitFor({ timeout: 20000 });
  assert.equal(await app.getByTestId('quick-you').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await table.locator('tbody tr').evaluateAll((rows) => rows.map((r) => r.dataset.po)), ['95980']);
  // In approval: the levels, who it waits for; the tooltip says each level, nothing of receipts.
  const cell = table.locator('tr[data-po="95980"] [data-testid="lc"]');
  assert.match(await cell.getAttribute('class'), /lc-approval/);
  assert.match(await cell.getAttribute('data-tip'), /Level 1: /);
  assert.doesNotMatch(await cell.getAttribute('data-tip'), /receiv/i);
  await shot(app, '20-orders-your-turn');
  await app.getByTestId('quick-all').click();
  await app.waitForFunction(() => location.hash === '#orders?stage=approval');
  assert.ok(await table.locator('tbody tr').count() > 1, 'all of them again');
  await app.getByTestId('quick-waiting').click();
  assert.ok(await table.locator('tbody tr').evaluateAll((rows) => rows.every((r) => r.querySelector('[data-testid="lc"]')?.dataset.phase === 'approval')));
  await app.reload();
  await app.waitForSelector('[data-testid="session-pill"]');
  await waitStatus(app, 'connected', 30000);
  await app.getByTestId('quick-waiting').waitFor({ timeout: 20000 });
  assert.equal(await app.getByTestId('quick-waiting').getAttribute('aria-pressed'), 'true', 'kept by a reload');
  // An address of an earlier version opens the matching stage.
  await app.evaluate(() => { location.hash = '#receipts'; });
  await app.waitForFunction(() => location.hash === '#orders?stage=active');
  await app.waitForFunction(() => document.querySelector('[data-testid="stage-active"]')?.getAttribute('aria-selected') === 'true');
  // A card opens its page.
  await app.getByTestId('nav-home').click();
  await app.getByTestId('home-cap-new').waitFor();
  assert.equal(await app.getByTestId('home-cap-templates').count(), 0, 'templates are part of New purchase order');
  await app.getByTestId('home-cap-new').click();
  await app.waitForFunction(() => location.hash === '#new');
  await app.waitForFunction(() => document.querySelector('[data-testid="nav-new"]')?.getAttribute('aria-current') === 'page');
});

test('rows: a click opens a PO; its ⋮ menu copies its number, a summary or an Excel row, stars it, and narrows the list to its supplier', async () => {
  await closeDialogs(app);
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-all').click();
  const table = app.getByTestId('talentia-table');
  const row = table.locator('tr[data-po="95984"]');
  await row.waitFor({ timeout: 20000 });
  await row.getByTestId('lc-who').waitFor({ timeout: 20000 });
  // A click on the row (its description) opens the PO.
  await row.locator('td.desc-cell').click();
  const details = app.getByTestId('po-details');
  await details.waitFor();
  assert.match(await details.locator('h2').first().innerText(), /95984/);
  // In approval, the page leads with who it waits for and since when; nothing to receive yet.
  assert.equal(await details.locator('.pd').getAttribute('data-stage'), 'approval');
  await details.getByTestId('po-fact-waiting').waitFor({ timeout: 20000 });
  assert.match(await details.getByTestId('po-fact-waiting').locator('.v').innerText(), /^[A-Z]/, 'the names alone, under "Waiting for"');
  assert.doesNotMatch(await details.getByTestId('po-fact-waiting').innerText(), /-\d/, 'never a negative number of days');
  assert.equal(await details.getByTestId('po-receive').count(), 0);
  // Its sections in tabs (1.62): in approval, its progress first (with VDoc's budget); no receipts yet. Its follow-up
  // (chasing its approvers) in a tab of its own (1.66).
  assert.deepEqual(await details.getByTestId('pd-tabs').getByRole('tab').evaluateAll((els) => els.map((e) => e.dataset.testid.replace('pd-tab-', ''))),
    ['overview', 'details', 'files', 'notes', 'lines', 'followup', 'attributes', 'links']);
  // By keyboard: the arrows go from tab to tab, Home and End to the first and the last.
  await details.getByTestId('pd-tab-overview').focus();
  await app.keyboard.press('ArrowRight');
  assert.equal(await details.getByTestId('pd-tab-details').getAttribute('aria-selected'), 'true');
  assert.equal(await app.evaluate(() => document.activeElement?.dataset.testid), 'pd-tab-details');
  assert.equal(await details.getByTestId('pd-panel-overview').isHidden(), true);
  await app.keyboard.press('End');
  assert.equal(await app.evaluate(() => document.activeElement?.dataset.testid), 'pd-tab-links');
  await app.keyboard.press('Home');
  assert.equal(await app.evaluate(() => document.activeElement?.dataset.testid), 'pd-tab-overview');
  await app.keyboard.press('ArrowLeft');
  assert.equal(await details.getByTestId('pd-tab-links').getAttribute('aria-selected'), 'true');
  await app.keyboard.press('ArrowRight');
  assert.equal(await details.getByTestId('pd-tab-overview').getAttribute('aria-selected'), 'true');
  await app.keyboard.press('Escape');
  await details.waitFor({ state: 'detached' });
  // The menu: by keyboard, Escape gives the focus back to its button.
  const kebab = row.getByTestId('row-menu');
  assert.equal(await kebab.getAttribute('aria-haspopup'), 'menu');
  await kebab.click();
  const list = app.getByTestId('row-menu-list');
  await list.waitFor();
  assert.deepEqual(await list.locator('[role="menuitem"]').evaluateAll((els) => els.map((e) => e.dataset.testid.replace('row-menu-', ''))),
    ['details', 'chase-approve', 'use', 'copy-number', 'copy-summary', 'copy-row', 'export', 'favorite', 'attachments', 'po-pdf', 'vdoc', 'supplier', 'spend']);
  assert.equal(await app.evaluate(() => document.activeElement?.dataset.testid), 'row-menu-details', 'the first action has the focus');
  await app.keyboard.press('ArrowUp');
  assert.equal(await app.evaluate(() => document.activeElement?.dataset.testid), 'row-menu-spend', 'up from the first: the last');
  assert.deepEqual(await auditUi(app), [], 'row menu');
  await shot(app, '21-row-menu');
  await app.keyboard.press('Escape');
  await list.waitFor({ state: 'detached' });
  assert.equal(await app.evaluate(() => document.activeElement?.dataset.testid), 'row-menu', 'focus back on ⋮');
  // Copies: the number, a summary to paste in an e-mail, a row (with its header) to paste in a spreadsheet.
  await app.evaluate(() => {
    window.__copied = [];
    navigator.clipboard.writeText = async (text) => { window.__copied.push(text); };
  });
  for (const id of ['copy-number', 'copy-summary', 'copy-row']) await rowAction(row, id);
  const [number, summary, table2] = await (await app.waitForFunction(() => window.__copied.length === 3 && window.__copied)).jsonValue();
  assert.equal(number, '95984');
  assert.match(summary, /^(PO|Commande) 95984 · Two approval levels$/m);
  assert.match(summary, /NORTHWIND IT \(SUP-TEST-1\)/);
  assert.match(summary, /64[\s\u202f\u00a0,.]?000/);
  const [header, values] = table2.split('\n').map((l) => l.split('\t'));
  assert.equal(header.length, 12);
  assert.equal(values.length, 12);
  assert.deepEqual([values[0], values[2]], ['95984', 'SUP-TEST-1']);
  assert.match(values[7], /^64000[.,]00$/);
  // A star from the menu, as from the star itself.
  await rowAction(row, 'favorite');
  await row.locator('[data-testid="po-favorite"][aria-pressed="true"]').waitFor();
  await rowAction(row, 'favorite');
  await row.locator('[data-testid="po-favorite"][aria-pressed="false"]').waitFor();
  // Its supplier's POs: the list narrowed to them.
  await rowAction(row, 'supplier');
  assert.equal(await app.getByTestId('orders-filter').inputValue(), 'NORTHWIND IT');
  assert.ok(await table.locator('tbody tr').evaluateAll((rows) => rows.every((r) => /NORTHWIND IT/.test(r.innerText))));
  await app.getByTestId('orders-filter').fill('');
  await app.getByTestId('orders-filter').dispatchEvent('input');
  // A draft opens in the form with a click on its row.
  await app.getByTestId('stage-drafts').click();
  const drafts = app.getByTestId('drafts-table');
  if (await drafts.count()) {
    const first = drafts.locator('tbody tr').first();
    const id = await first.getAttribute('data-draft');
    await first.locator('td').first().click();
    await app.waitForFunction(() => location.hash === '#new');
    assert.equal(await app.evaluate(() => window.__poBoost.draft.id), id);
  }
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-all').click();
  await table.locator('tr[data-po="95984"]').waitFor({ timeout: 20000 });
});

test('VDoc: PO details show the whole timeline: each approval level with its comments, the budget and the PDF; signed out, a way to connect', async () => {
  await closeDialogs(app);
  const table = app.getByTestId('talentia-table');
  await table.locator('tr[data-po="95984"]').getByTestId('po-open').click();
  let details = app.getByTestId('po-details');
  await waitApproval(app, 'ok');
  const timeline = details.getByTestId('po-timeline');
  assert.deepEqual(await stepsOf(timeline), [['created', 'done'], ['submitted', 'done'], ['approval', 'current'], ['email', 'upcoming'], ['receipt', 'upcoming']]);
  const levels = timeline.getByTestId('tl-levels');
  assert.deepEqual(await levels.locator('li').evaluateAll((els) => els.map((e) => [e.dataset.level, e.dataset.status])), [['1', 'done'], ['2', 'current']]);
  assert.match(await levels.locator('li[data-level="1"]').innerText(), /Jane ROE[\s\S]*(Approved|Validé)[\s\S]*OK for the first quarter/);
  assert.match(await levels.locator('li[data-level="2"]').innerText(), /Max POE[\s\S]*(Waiting since|En attente depuis)/);
  assert.equal(await details.getByTestId('po-phase').getAttribute('data-phase'), 'approval');
  await shot(app, '23-vdoc-two-levels');
  await app.keyboard.press('Escape');

  await table.locator('tr[data-po="95982"]').getByTestId('po-open').click();
  details = app.getByTestId('po-details');
  await waitApproval(app, 'ok');
  await details.getByTestId('po-approval-over-budget').getByText(/7\) Honoraires/).waitFor();
  assert.equal(await details.getByTestId('po-approval-categories').locator('tr.over').count(), 1);
  const docId = mock.state.orders.find((o) => o.raw.numeroEngagement === '95982').docId;
  assert.equal(await details.getByTestId('po-approval-open').getAttribute('href'), `${mock.url}${docPath('95982')}`);
  // The PO's own PDF, not the annex before it (1.95): shown in a tab, from the page VDoc was just read on.
  const pdfUrl = `${mock.url}/vdoc/navigation?Controller=DownloadDBFile&key=${docId}:-mockpdf95982&inline=true`;
  await app.evaluate(() => {
    window.__opened = [];
    window.__create = chrome.tabs.create;
    chrome.tabs.create = (options) => { window.__opened.push(options.url); return Promise.resolve({ id: 0 }); };
  });
  const from = mock.state.requests.length;
  await details.getByTestId('po-pdf').click();
  await until(() => app.evaluate(() => window.__opened.length > 0), { timeout: 15000, what: 'the PDF opened' });
  assert.deepEqual(await app.evaluate(() => { chrome.tabs.create = window.__create; return window.__opened; }), [pdfUrl]);
  // The PO's page is read again on the click (1.98), the order list is not.
  assert.deepEqual(mock.state.requests.slice(from).filter((r) => r.path.startsWith('/vdoc/')).map((r) => r.path),
    [new URL(docPath('95982'), mock.url).pathname]);
  assert.equal(await details.getByTestId('po-approval-open').getAttribute('rel'), 'noopener');
  await shot(app, '24-vdoc-budget');
  await app.keyboard.press('Escape');

  // Signed out of VDoc: the page and the details say so, each with a way to connect.
  mock.expire('vdoc');
  await app.getByTestId('orders-refresh').click();
  await waitChip(app, 'signed_out');
  await app.getByTestId('vdoc-banner').getByTestId('vdoc-connect').waitFor();
  await table.locator('tr[data-po="95980"]').getByTestId('po-open').click();
  await waitApproval(app, 'signed_out');
  await app.getByTestId('po-approval').getByTestId('po-approval-connect').waitFor();
  await shot(app, '25-vdoc-details-signed-out');
  // Signed in to VDoc elsewhere (VDoc opened in another tab): the open details read VDoc again by themselves.
  for (const s of mock.state.sessions.values()) s.vdoc = true;
  const other = await context.newPage();
  await other.goto(`${mock.url}/vdoc/easysite/workplace`);
  await waitApproval(app, 'ok');
  const email = app.getByTestId('po-timeline').locator('li[data-step="email"]');
  assert.equal(await email.getAttribute('data-status'), 'current');
  await email.getByText(/Your turn|À vous/).waitFor();
  assert.equal(await email.getByTestId('po-next').evaluate((e) => e.tagName), 'BUTTON');
  const link = email.getByTestId('po-next-vdoc');
  assert.equal(await link.getAttribute('href'), `${mock.url}${taskPath('95980')}`, 'the user\'s own task in VDoc, opened directly');
  assert.equal(await link.getAttribute('rel'), 'noopener');
  await waitChip(app, 'ok');
  await other.close();
  await app.bringToFront();
  await shot(app, '26-vdoc-details-your-turn');
  // A double click opens VDoc once: its first click opens the tab, the second one is refused (its default prevented).
  const pagesBefore = context.pages().length;
  await app.evaluate(() => {
    window.__linkClicks = [];
    window.__onLinkClick = (e) => { if (e.target.closest?.('[data-testid="po-next-vdoc"]')) window.__linkClicks.push(e.defaultPrevented); };
    document.addEventListener('click', window.__onLinkClick);
  });
  const tabOpened = context.waitForEvent('page');
  await link.dblclick();
  const vdocTab = await tabOpened;
  assert.deepEqual(await app.evaluate(() => {
    document.removeEventListener('click', window.__onLinkClick);
    return window.__linkClicks;
  }), [false, true], 'the second click opens nothing');
  assert.equal(context.pages().length, pagesBefore + 1, 'one VDoc tab');
  await vdocTab.close();
  await app.bringToFront();
  await app.keyboard.press('Escape');
});

test('VDoc: not available is said with its reason, the last read stays marked as such, and Try again recovers', async () => {
  await closeDialogs(app);
  await mock.setScenario({ vdoc: 'down' });
  const banner = app.getByTestId('vdoc-banner');
  await app.getByTestId('orders-refresh').click();
  await waitChip(app, 'unavailable');
  await banner.getByText(/HTTP 503/).waitFor();
  assert.equal(await banner.getByTestId('vdoc-connect').count(), 0, 'connecting would not help');
  const who = app.getByTestId('talentia-table').locator('tr[data-po="95982"]').getByTestId('lc-who');
  assert.match(await who.getAttribute('class'), /\bstale\b/, 'the last read stays, marked as such');
  assert.match(await who.getAttribute('title'), /As VDoc showed it|Selon VDoc/);
  await shot(app, '27-vdoc-unavailable');
  // Home keeps the last count VDoc gave, as the list does (1.100).
  const back = await app.evaluate(() => location.hash);
  await app.getByTestId('nav-home').click();
  await app.waitForFunction(() => Number(document.querySelector('[data-testid="home-tile-you"]')?.dataset.count) >= 1, null, { timeout: 20000 });
  await app.evaluate((hash) => { location.hash = hash; }, back);
  await who.waitFor();
  // Coming back reads VDoc again: let it end while VDoc is still down, so that Try again is what recovers.
  await app.waitForFunction(() => !window.__poBoost.vdoc.loading, null, { timeout: 20000 });
  await mock.setScenario({ vdoc: 'ok' });
  await banner.getByTestId('vdoc-check').click();
  await waitChip(app, 'ok');
  assert.equal(await banner.isHidden(), true);
  assert.doesNotMatch(await who.getAttribute('class'), /\bstale\b/);
});

// ----- Received against time

const dayIn = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return localDay(d);
};
const frDay = (iso) => iso.split('-').reverse().join('/');
// Screenshots without the messages earlier tests left on screen.
const shotQuiet = async (name) => {
  await app.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  await shot(app, name);
};

test('received against time: each PO\'s bar with today on its period, the numbers and what they mean; a period set by hand', async () => {
  await closeDialogs(app);
  // A period of 91 days, 60 gone (66 %): 30 % received is behind, 80 % ahead; the second PO names no period.
  const [from, to] = [dayIn(-60), dayIn(30)];
  await mock.setScenario({ receptionActions: 'view', orders: [
    { numeroEngagement: '95991', libelle: `PRJ-01006 - ${frDay(from)} - ${frDay(to)}`, statusEngagement: '2', montantEngage: 49920, montantReception: 14820, montantFacture: 14820,
      lines: [{ libelle: 'Data Engineer', quantite: 64, prixUnitaire: 780, montantHT: 49920, montantReceptionne: 14820, quantiteReceptionne: 19 }] },
    { numeroEngagement: '95992', libelle: 'Data Engineer - no period', statusEngagement: '2', montantEngage: 10000, montantReception: 2500, montantFacture: 0,
      dateEngagement: dayIn(-40), dateRealisation: dayIn(-40) },
    { numeroEngagement: '95993', libelle: `Run ${frDay(from)} - ${frDay(to)}`, statusEngagement: '2', montantEngage: 1000, montantReception: 800, montantFacture: 800 },
  ] });
  const before = mock.state.requests.length;
  await app.bringToFront();
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-all').click();
  await app.getByTestId('orders-refresh').click();
  const table = app.getByTestId('talentia-table');
  const meter = (po, status = '') => table.locator(`tr[data-po="${po}"] [data-testid="pace-meter"]${status ? `[data-status="${status}"]` : ''}`);
  await meter('95991').waitFor({ timeout: 20000 });
  assert.deepEqual(await Promise.all(['95991', '95992', '95993'].map((po) => meter(po).getAttribute('data-status'))), ['behind', 'noPeriod', 'ahead']);
  assert.match(await meter('95991').getAttribute('title'), /30\s?%.*66\s?%/);
  await shotQuiet('16-orders-received-bars');

  // The PO in details: its key figures, then beside its progress the time gone, the bar with today's mark, what is
  // invoiced, the meaning, the period and its source (what is received only once: a key figure, 1.62); its line.
  await table.locator('tr[data-po="95991"]').getByTestId('po-open').click();
  const details = app.getByTestId('po-details');
  const card = details.locator('[data-testid="po-received"][data-status="behind"]');
  await card.waitFor({ timeout: 10000 });
  assert.equal(await card.getAttribute('data-tone'), 'warn');
  assert.match(await details.getByTestId('po-fact-received').innerText(), /30% received/);
  assert.equal(await card.getByTestId('pace-kpi-received').count(), 0, 'not said twice');
  // Its amount beside its share, as invoiced is (1.77).
  assert.match(await card.getByTestId('pace-received').innerText(), /€14,820\.00\s+30\s?%$/);
  assert.match(await card.getByTestId('pace-invoiced').innerText(), /€14,820\.00/);
  assert.match(await card.getByTestId('pace-kpi-time').locator('.v').innerText(), /^66\s?%$/);
  assert.equal(await card.getByTestId('pace-now').evaluate((el) => el.style.left), `${((60 / 91) * 100).toFixed(2)}%`);
  assert.equal(await card.getByTestId('pace-bar').locator('.fill').evaluate((el) => el.style.width), `${((14820 / 49920) * 100).toFixed(2)}%`);
  assert.match(await card.getByTestId('pace-why').innerText(), /less than expected by today|de moins qu’attendu à ce jour/);
  assert.equal(await card.getByTestId('pace-period').getAttribute('data-source'), 'description');
  await shotQuiet('16-received-vs-time');
  await poTab(details, 'lines');
  const line = details.getByTestId('po-lines-table').getByTestId('line-meter');
  await line.waitFor({ timeout: 20000 });
  assert.equal(await line.getAttribute('data-status'), 'behind');
  assert.match(await line.getAttribute('title'), /19 (of|sur) 64 days/);
  // Every column of the lines fits (no sideways scroll), also in a narrow window: quantity × unit price go under the texts.
  const linesFit = () => details.getByTestId('po-lines-table').evaluate((el) => {
    const box = el.closest('.table-scroll');
    return box.scrollWidth <= box.clientWidth;
  });
  assert.ok(await linesFit(), 'lines fit at 1440 px');
  assert.ok(!(await details.locator('.pd-line-qty').first().isVisible()), 'quantity and unit price in their columns');
  try {
    await resizeTo(app, 960);
    assert.ok(await linesFit(), 'lines fit at 960 px');
    // Their tab has the page's width (1.62): their columns stay, down to a narrow window.
    await resizeTo(app, 700);
    assert.ok(await linesFit(), 'lines fit at 700 px');
    assert.ok(await details.locator('.pd-line-qty').first().isVisible(), 'quantity × unit price under the texts');
  } finally {
    await app.setViewportSize({ width: 1440, height: 1000 });
  }
  assert.deepEqual(await auditUi(app), [], 'PO details with what is received');
  await app.keyboard.press('Escape');

  // No period: set one. The last day is to choose, checked as typed; Escape cancels the edit, not the dialog.
  await table.locator('tr[data-po="95992"]').getByTestId('po-open').click();
  const none = details.locator('[data-testid="po-received"][data-status="noPeriod"]');
  await none.waitFor({ timeout: 10000 });
  await none.getByTestId('pace-set').click();
  const editor = details.getByTestId('pace-editor');
  assert.equal(await editor.getByTestId('pace-start').inputValue(), dayIn(-40), 'from the PO date');
  assert.equal(await editor.getByTestId('pace-end').inputValue(), '');
  assert.ok(await editor.getByTestId('pace-save').isDisabled());
  await editor.getByTestId('pace-end').fill(dayIn(-45));
  await editor.getByTestId('pace-error').waitFor();
  assert.ok(await editor.getByTestId('pace-save').isDisabled(), 'a last day before the first cannot be saved');
  assert.deepEqual(await auditUi(app), [], 'period editor');
  await shotQuiet('16-period-editor');
  await editor.getByTestId('pace-end-of-year').click();
  assert.equal(await editor.getByTestId('pace-end').inputValue(), `${new Date().getFullYear()}-12-31`, 'End of year: 31 December of this year');
  assert.ok(await editor.getByTestId('pace-error').isHidden());
  assert.ok(await editor.getByTestId('pace-save').isEnabled());
  await editor.getByTestId('pace-end').press('Escape');
  await none.getByTestId('pace-set').waitFor();
  assert.equal(await app.getByTestId('po-details').count(), 1, 'the dialog stays open');
  await none.getByTestId('pace-set').click();
  await editor.getByTestId('pace-start').fill(dayIn(-30));
  await editor.getByTestId('pace-end').fill(dayIn(60));
  await editor.getByTestId('pace-end').press('Enter');
  const onPace = details.locator('[data-testid="po-received"][data-status="onPace"]');
  await onPace.waitFor({ timeout: 10000 });
  assert.equal(await onPace.getByTestId('pace-period').getAttribute('data-source'), 'saved');
  const savedPeriod = (await storage(app, ['poPeriods'])).poPeriods['999001|95992'];
  assert.deepEqual(savedPeriod, { start: dayIn(-30), end: dayIn(60), at: savedPeriod.at, desc: 'Data Engineer - no period' }, 'with the description, for backups');
  await meter('95992', 'onPace').waitFor({ timeout: 5000 });
  await shotQuiet('16-period-saved');

  // Removed: back to what PO Boost finds by itself (here, nothing).
  await onPace.getByTestId('pace-change').click();
  await editor.getByTestId('pace-remove').click();
  await none.waitFor({ timeout: 10000 });
  assert.equal((await storage(app, ['poPeriods'])).poPeriods['999001|95992'], undefined);
  await app.keyboard.press('Escape');
  await meter('95992', 'noPeriod').waitFor({ timeout: 5000 });

  await app.getByTestId('stage-active').click();
  await table.locator('tr[data-po="95991"] [data-testid="pace-meter"][data-status="behind"]').waitFor({ timeout: 20000 });
  const writes = mock.state.requests.slice(before).filter((r) => /createEntete|table\.action|engEngagementReception/.test(r.path));
  assert.deepEqual(writes, [], 'read-only');
});

// ----- Favorites, tags and the start page

test('favorites and tags: a colleague\'s PO followed, tagged and filtered; in backups as fingerprints only, found again on import', async () => {
  await closeDialogs(app);
  const morgan = { createdBy: 'MORGAN', fkDemandeur: 'morgan' };
  await mock.setScenario({ orders: [
    { numeroEngagement: '90100', libelle: 'PRJ-01001 - Data Engineer - A. MARTIN', statusEngagement: '2', montantEngage: 19440, montantReception: 0 },
    { numeroEngagement: '95890', libelle: 'FIN-IT-00042 - Fabrikam - Conseils IT et M&A', statusEngagement: '2', montantEngage: 30000, montantReception: 0, ...morgan },
  ] });
  await app.bringToFront();
  await app.evaluate(() => chrome.storage.local.remove(['poMarks']));
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-all').click();
  await app.getByTestId('scope-mine').click();
  await app.getByTestId('orders-refresh').click();
  const table = app.getByTestId('talentia-table');
  const row = (po) => table.locator(`tr[data-po="${po}"]`);
  await row('90100').waitFor({ timeout: 20000 });
  assert.equal(await row('95890').count(), 0, 'a colleague\'s PO: not listed');
  // Starred from the colleagues' view, it then shows without it. The list is drawn again once saved: the focus stays on
  // the star.
  await app.getByTestId('scope-all').click();
  const star = await row('95890').getByTestId('po-favorite').elementHandle();
  await row('95890').getByTestId('po-favorite').click();
  // Something else read or saved meanwhile draws it again too, its star still being saved: the saved one is waited for.
  await app.waitForFunction((el) => !el.isConnected && !!document.querySelector('tr[data-po="95890"] [data-testid="po-favorite"][aria-pressed="true"]:not([aria-busy])'), star, { timeout: 5000 });
  assert.equal(await app.evaluate(() => `${document.activeElement?.closest('tr')?.dataset.po}:${document.activeElement?.dataset.testid}`), '95890:po-favorite');
  // The second click of a double click does not undo the first.
  await row('90100').getByTestId('po-favorite').click();
  await app.waitForFunction(() => {
    const el = document.querySelector('tr[data-po="90100"] [data-testid="po-favorite"]');
    return el?.getAttribute('aria-pressed') === 'true' && el.getAttribute('aria-busy') !== 'true';
  });
  // The star answers a click at once: one it took would be saving (busy) as the event returns.
  assert.equal(await row('90100').getByTestId('po-favorite').evaluate((el) => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 }));
    return el.getAttribute('aria-busy');
  }), null, 'the second click is not taken');
  assert.equal(await row('90100').getByTestId('po-favorite').getAttribute('aria-pressed'), 'true');
  assert.equal((await storage(app, ['poMarks'])).poMarks.pos['999001|90100']?.fav, true);
  await row('90100').getByTestId('po-favorite').click();
  await app.waitForFunction(() => document.querySelector('tr[data-po="90100"] [data-testid="po-favorite"]')?.getAttribute('aria-pressed') === 'false');
  await app.getByTestId('scope-mine').click();
  await row('95890').waitFor();
  assert.equal(await row('95890').getByTestId('po-favorite').getAttribute('aria-pressed'), 'true');

  // Typing in the search box goes on while the list is drawn again (something saved meanwhile, here a period).
  const search = app.getByTestId('orders-filter');
  const periodsBefore = (await storage(app, ['poPeriods'])).poPeriods;
  await search.click();
  await search.pressSequentially('901');
  const listed = await table.elementHandle();
  await app.evaluate((p) => chrome.storage.local.set({ poPeriods: { ...p, '999001|99999': { start: '2026-10-01', end: '2026-12-31', at: Date.now() } } }), periodsBefore || {});
  await app.waitForFunction((el) => !el.isConnected, listed, { timeout: 5000 });
  await app.keyboard.type('00');
  assert.equal(await search.inputValue(), '90100', 'not one key lost');
  await search.fill('');
  await app.evaluate((p) => (p ? chrome.storage.local.set({ poPeriods: p }) : chrome.storage.local.remove('poPeriods')), periodsBefore);
  await row('95890').waitFor();

  // Tagged from its details, with a new tag typed by its name.
  await row('95890').getByTestId('po-open').click();
  const tags = app.getByTestId('po-details').getByTestId('po-tags');
  await tags.getByTestId('po-tag-add').click();
  await tags.getByTestId('po-tag-input').fill('Morgan');
  await tags.getByTestId('po-tag-input').press('Enter');
  await tags.getByTestId('po-tag').filter({ hasText: 'Morgan' }).waitFor();
  assert.equal(await tags.getByTestId('po-favorite').getAttribute('aria-pressed'), 'true', 'its star there too');
  assert.deepEqual(await auditUi(app), [], 'PO details with its tags');
  await shot(app, '50-po-tags');
  await app.keyboard.press('Escape');
  await row('95890').getByTestId('po-tag').filter({ hasText: 'Morgan' }).waitFor({ timeout: 5000 });

  // Show only favorites, only a tag, then all.
  await app.getByTestId('filter-favorites').click();
  await row('90100').waitFor({ state: 'detached' });
  assert.equal(await row('95890').count(), 1);
  await app.getByTestId('filter-favorites').click();
  await app.getByTestId('mark-filters').getByTestId('filter-tag').filter({ hasText: 'Morgan' }).click();
  await row('90100').waitFor({ state: 'detached' });
  await shot(app, '51-filter-by-tag');
  await app.getByTestId('filter-clear').click();
  await row('90100').waitFor();
  // A tag no PO holds: deleted from its chip at once (1.66); a tag in use has no such button.
  await app.evaluate(async () => {
    const { poMarks } = await chrome.storage.local.get('poMarks');
    await chrome.storage.local.set({ poMarks: { ...poMarks, tags: [...poMarks.tags, { id: 'g_unused0000000001', name: 'Unused', color: 'teal' }] } });
  });
  const unused = app.getByTestId('mark-filters').locator('[data-testid="filter-tag-delete"][data-tag="g_unused0000000001"]');
  await unused.waitFor({ timeout: 5000 });
  assert.equal(await app.getByTestId('mark-filters').locator('[data-testid="filter-tag-delete"]').count(), 1, 'only the unused tag offers it');
  await unused.click();
  await app.getByTestId('mark-filters').locator('[data-tag="g_unused0000000001"]').first().waitFor({ state: 'detached' });
  assert.equal((await app.evaluate(async () => (await chrome.storage.local.get('poMarks')).poMarks.tags.map((tg) => tg.name))).includes('Unused'), false);
  assert.deepEqual(await auditUi(app), [], 'tag filters');
  await app.getByTestId('stage-active').click();
  await app.getByTestId('talentia-table').locator('tr[data-po="95890"] [data-testid="po-favorite"][aria-pressed="true"]').waitFor({ timeout: 20000 });

  // A backup holds them as fingerprints: no PO number, no description.
  await openSettings(app, 'lists');
  const card = app.getByTestId('tags-card');
  await card.getByTestId('tag-row').filter({ hasText: 'Morgan' }).waitFor();
  assert.match(await card.getByTestId('tag-row').innerText(), /1 purchase order|1 commande/);
  // Only the favorite here: the receipts month by month kept for approved POs travel the same way (tested on their own).
  await app.evaluate(() => chrome.storage.local.remove('receiptMonths'));
  await openSettings(app, 'data');
  const [download] = await exportBackup(app);
  const { locked, backup } = await backupOf(download);
  const marksText = JSON.stringify(backup.poMarks);
  for (const leak of ['95890', 'Fabrikam', 'FIN-IT']) assert.ok(!marksText.includes(leak), `no ${leak} in the file`);
  assert.deepEqual([backup.poMarks.tags.map((tg) => tg.name), backup.poMarks.items.length], [['Morgan'], 1]);

  // Another computer, nothing followed: the file finds the PO in Talentia's lists by its fingerprint.
  await app.evaluate(() => chrome.storage.local.remove(['poMarks']));
  await openSettings(app, 'lists');
  await card.getByTestId('tags-none').waitFor();
  await openSettings(app, 'data');
  await importBackup(app, download.suggestedFilename(), locked);
  const dialog = app.getByTestId('import-dialog');
  const part = dialog.getByTestId('import-marks');
  await part.waitFor();
  assert.match(await part.innerText(), /1 found in Talentia|1 trouvée dans Talentia/);
  await shot(app, '52-import-marks');
  await dialog.getByTestId('import-go').click();
  await dialog.waitFor({ state: 'detached' });
  await openSettings(app, 'lists');
  await card.getByTestId('tag-row').filter({ hasText: 'Morgan' }).waitFor();
  const restored = (await storage(app, ['poMarks'])).poMarks;
  assert.deepEqual(Object.entries(restored.pos).map(([key, m]) => [key, m.fav, m.tags.length]), [['999001|95890', true, 1]]);

  // Deleting the tag takes it off the PO; the star stays.
  await card.getByTestId('tag-row').filter({ hasText: 'Morgan' }).getByTestId('tag-delete').click();
  await app.getByTestId('confirm-ok').click();
  await card.getByTestId('tags-none').waitFor();
  assert.deepEqual(Object.values((await storage(app, ['poMarks'])).poMarks.pos).map((m) => [m.fav, m.tags.length]), [[true, 0]]);
  assert.deepEqual(await auditUi(app), [], 'Settings with its tags card');
});

test('start page: Home by default; another one chosen in Settings; a link to a page still opens that page', async () => {
  await closeDialogs(app);
  await openSettings(app, 'general');
  const select = app.getByTestId('start-page-select');
  assert.equal(await select.getAttribute('data-value'), 'home');
  assert.equal((await optionsOf(select)).filter((o) => o.value === 'templates').length, 0, 'Templates is part of New purchase order');
  await pickFrom(select, 'reports');
  await waitUntil(app, async () => (await chrome.storage.local.get('settings')).settings?.startPage === 'reports');
  await shot(app, '53-start-page');
  const base = app.url().split('#')[0];
  const current = () => app.evaluate(() => document.querySelector('[data-testid^="nav-"][aria-current="page"]')?.dataset.testid);
  try {
    await app.goto(base);
    await app.waitForSelector('[data-testid="session-pill"]');
    assert.equal(await current(), 'nav-reports', 'opens on the chosen page');
    await app.goto(`${base}#new`);
    await app.reload();
    await app.waitForSelector('[data-testid="session-pill"]');
    assert.equal(await current(), 'nav-new', 'a link to a page opens that page');
  } finally {
    await openSettings(app, 'general');
    await pickFrom(app.getByTestId('start-page-select'), 'home');
    await waitUntil(app, async () => (await chrome.storage.local.get('settings')).settings?.startPage === 'home');
    await waitStatus(app, 'connected', 30000);
  }
});

test('views: the simplified view keeps what creating and receiving POs needs; the advanced view hides each feature unticked, its data kept', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  const nav = () => app.locator('#nav a').evaluateAll((links) => links.map((a) => a.dataset.testid.replace('nav-', '')));
  // A PO with a period (received behind time), and a colleague's PO followed only by its star (starred above).
  const [from, to] = [dayIn(-60), dayIn(30)];
  await mock.setScenario({ orders: [
    { numeroEngagement: '95991', libelle: `PRJ-01006 - ${frDay(from)} - ${frDay(to)}`, statusEngagement: '2', montantEngage: 49920, montantReception: 14820, montantFacture: 14820 },
    { numeroEngagement: '95890', libelle: 'FIN-IT-00042 - Fabrikam - Conseils IT et M&A', statusEngagement: '2', montantEngage: 30000, montantReception: 0, createdBy: 'MORGAN', fkDemandeur: 'morgan' },
  ] });
  const kept = ['templates', 'poMarks', 'periods'];
  const before = await storage(app, kept);
  assert.ok(before.templates?.length && before.poMarks?.pos?.['999001|95890']?.fav, 'templates and a favorite to keep');
  await openSettings(app, 'features');
  const card = app.getByTestId('interface-card');
  assert.equal(await card.getByTestId('view-advanced').isChecked(), true);
  for (const id of ['templates', 'approvals', 'marks', 'pace']) assert.equal(await card.getByTestId(`feature-${id}`).isChecked(), true, id);
  assert.deepEqual(await auditUi(app), [], 'Settings in tabs');
  await shot(app, '60-settings-interface');
  const settingsNow = () => app.evaluate(async () => (await chrome.storage.local.get('settings')).settings);
  try {
    // Simplified: the menu and Home keep what creating and receiving POs needs; the choice keeps the focus.
    await card.getByTestId('view-simple').click();
    await app.waitForFunction(() => !document.querySelector('[data-testid="nav-overview"]'));
    assert.deepEqual(await nav(), ['new', 'home', 'orders', 'guide', 'settings']);
    assert.equal((await settingsNow()).view, 'simple');
    assert.ok(await card.getByTestId('feature-templates').isDisabled(), 'features are the advanced view\'s');
    assert.equal(await app.evaluate(() => document.activeElement?.dataset.testid), 'view-simple');
    await app.getByTestId('nav-home').click();
    await app.getByTestId('home-view-note').waitFor();
    assert.deepEqual([await app.getByTestId('home-tile-you').count(), await app.getByTestId('home-cap-templates').count()], [0, 0]);
    await shot(app, '61-home-simple');
    // A link to a page turned off opens the start page instead, and says why.
    await app.evaluate(() => { location.hash = '#templates'; });
    await app.locator('.toast').filter({ hasText: /The Templates page is turned off|La page Modèles est désactivée/ }).waitFor();
    assert.equal(await app.evaluate(() => location.hash), '#home');

    // The lists: no star, tag or VDoc; a colleague's PO followed only by its star leaves the list; bars without a period.
    await app.getByTestId('nav-orders').click();
    await app.getByTestId('stage-all').click();
    // Its own scope, whatever an earlier test left chosen.
    await app.getByTestId('scope-mine').click();
    const table = app.getByTestId('talentia-table');
    const row = (po) => table.locator(`tr[data-po="${po}"]`);
    await app.getByTestId('orders-refresh').click();
    await row('95991').waitFor({ timeout: 20000 });
    assert.equal(await row('95890').count(), 0, 'followed only by its star: not listed');
    for (const id of ['po-favorite', 'mark-filters']) assert.equal(await app.getByTestId(id).count(), 0, id);
    assert.equal(await app.getByTestId('vdoc-status').isVisible(), false);
    const meter = row('95991').getByTestId('pace-meter');
    assert.notEqual(await meter.getAttribute('data-status'), 'behind');
    assert.equal(await meter.locator('.tick').count(), 0, 'no period mark');
    await row('95991').getByTestId('row-menu').click();
    const items = await app.getByTestId('row-menu-list').locator('[role="menuitem"]').evaluateAll((els) => els.map((e) => e.dataset.testid.replace('row-menu-', '')));
    assert.ok(items.includes('attachments') && !items.includes('favorite') && !items.includes('vdoc'), items.join());
    await app.keyboard.press('Escape');
    await shot(app, '62-orders-simple');
    // PO details: what is received, without a period; no favorite or tags.
    await row('95991').getByTestId('po-open').click();
    const details = app.getByTestId('po-details');
    await details.getByTestId('pace-bar').waitFor({ timeout: 10000 });
    for (const id of ['pace-kpi-time', 'pace-period', 'pace-why', 'po-tags', 'po-favorite']) assert.equal(await details.getByTestId(id).count(), 0, id);
    await app.keyboard.press('Escape');
    await details.waitFor({ state: 'detached' });
    // The form: no template to save, none to start from.
    await app.getByTestId('nav-new').click();
    await app.getByTestId('start-from').click();
    await app.locator('.menu-item').first().waitFor();
    assert.deepEqual([await app.getByTestId('save-template').count(), await app.getByTestId('sf-template').count(), await app.getByTestId('sf-manage-templates').count()], [0, 0, 0]);
    await app.keyboard.press('Escape');

    // Advanced again: each feature unticked hides itself only.
    await openSettings(app, 'features');
    await card.getByTestId('view-advanced').click();
    await app.getByTestId('nav-overview').waitFor();
    await card.getByTestId('feature-templates').click();
    await waitUntil(app, async () => (await chrome.storage.local.get('settings')).settings.features?.templates === false);
    await card.getByTestId('feature-marks').click();
    await waitUntil(app, async () => Object.keys((await chrome.storage.local.get('settings')).settings.features || {}).length === 2);
    assert.deepEqual((await settingsNow()).features, { templates: false, marks: false });
    await openSettings(app, 'lists');
    assert.equal(await app.getByTestId('tags-card').isVisible(), false, 'tags go with favorites');
    await app.getByTestId('nav-orders').click();
    await row('95991').waitFor({ timeout: 20000 });
    assert.equal(await app.getByTestId('vdoc-status').isVisible(), true, 'approvals still shown');
    assert.equal(await app.getByTestId('po-favorite').count(), 0);
    assert.equal(await row('95991').getByTestId('pace-meter').getAttribute('data-status'), 'behind', 'received against time still shown');
  } finally {
    // Everything back.
    await openSettings(app, 'features');
    if (!(await card.getByTestId('view-advanced').isChecked())) await card.getByTestId('view-advanced').click();
    for (const id of ['templates', 'approvals', 'marks', 'pace']) {
      await app.waitForFunction(() => !document.querySelector('[data-testid="interface-card"] [aria-busy="true"]'));
      if (!(await card.getByTestId(`feature-${id}`).isChecked())) await card.getByTestId(`feature-${id}`).click();
    }
    await waitUntil(app, async () => {
      const { settings } = await chrome.storage.local.get('settings');
      return settings?.view === 'advanced' && !Object.keys(settings.features || {}).length;
    });
  }
  // Nothing turned off was lost.
  await app.getByTestId('nav-overview').waitFor();
  assert.deepEqual(await storage(app, kept), before);
});

test('settings: eight tabs, each setting in one; each choice says its default and each card goes back to its defaults; the fiscal year with the receipts; Organization has the connection, Help shortcuts and what is new', async () => {
  await closeDialogs(app);
  await openSettings(app, 'general');
  assert.deepEqual(await app.getByTestId('settings-tabs').getByRole('tab').allInnerTexts(),
    ['You', 'Purchase orders', 'Receipts', 'Finance', 'Pages & features', 'Organization', 'Data & backups', 'Help']);
  // General: the default said; changed, its tab offers to go back.
  const start = app.getByTestId('start-page-select');
  assert.equal((await optionsOf(start)).find((o) => o.value === 'home').text, 'Home (default)');
  const reset = app.getByTestId('settings-reset-general');
  // Kept as an earlier test set it, for those after.
  const createMode = await app.getByTestId('pref-create-mode').getAttribute('data-value');
  await pickFrom(start, 'orders');
  await reset.waitFor();
  // Amounts hidden for a demo: here and the ghost of the menu, each following the other.
  await app.getByTestId('pref-demo').check();
  assert.equal(await app.getByTestId('money-mask').getAttribute('aria-pressed'), 'true');
  await app.getByTestId('money-mask').click();
  assert.equal(await app.getByTestId('pref-demo').isChecked(), false);
  await app.getByTestId('pref-demo').check();
  assert.deepEqual(await auditUi(app), [], 'General');
  await reset.click();
  await reset.waitFor({ state: 'hidden' });
  assert.deepEqual([await start.getAttribute('data-value'), await app.getByTestId('pref-demo').isChecked(), await app.getByTestId('money-mask').getAttribute('aria-pressed')], ['home', false, 'false']);
  assert.equal(await app.evaluate(async () => (await chrome.storage.local.get('settings')).settings?.startPage ?? null), 'home');
  assert.equal(await app.getByTestId('pref-create-mode').getAttribute('data-value'), 'guided');
  if (createMode !== 'guided') {
    await pickFrom(app.getByTestId('pref-create-mode'), createMode);
    await waitUntil(app, async (m) => (await chrome.storage.local.get('settings')).settings?.createMode === m, createMode);
  }
  // The fiscal year: with the receipts, said in Finance with a way there.
  await openSettings(app, 'finance');
  assert.match(await app.getByTestId('fin-fy-note').innerText(), /^The fiscal year starts in January\. Change it in Receipts$/);
  assert.equal((await optionsOf(app.getByTestId('pref-fin-scope'))).find((o) => o.value === 'mine').text, 'Mine (default)');
  await app.getByTestId('fin-fy-link').click();
  await app.getByTestId('settings-receipts').waitFor();
  assert.equal(await app.evaluate(() => document.activeElement?.dataset.testid), 'settings-tab-receipts');
  assert.equal((await optionsOf(app.getByTestId('pref-fy-start'))).find((o) => o.value === '1').text, 'January (default)');
  assert.deepEqual(await auditUi(app), [], 'Receipts');
  await shot(app, '81-settings-receipts');
  // Lists: colleagues' POs, compact rows and tags.
  await openSettings(app, 'lists');
  await app.getByTestId('pref-colleagues').waitFor();
  assert.equal(await app.getByTestId('settings-orders').getByTestId('tags-card').count(), 1);
  // Organization: Talentia and VDoc (1.74); Help: diagnostics, shortcuts, what is new.
  await openSettings(app, 'org');
  assert.match(await app.getByTestId('st-vdoc').innerText(), /\S/);
  assert.deepEqual(await auditUi(app), [], 'Organization');
  await openSettings(app, 'help');
  assert.match(await app.getByTestId('shortcuts-card').innerText(), /Ctrl\+K[\s\S]*Search a PO/);
  assert.match(await app.getByTestId('settings-whats-new').innerText(), /^New in PO Boost \d+\.\d+\.\d+/);
  // The versions first published with this one show with it, the earlier ones folded.
  const { WHATS_NEW } = await import('../../../extension/lib/whats-new.js');
  assert.deepEqual(await app.getByTestId('settings-whats-new').locator('> .wn-earlier').evaluateAll((els) => els.map((el) => el.dataset.version)),
    WHATS_NEW.filter((e) => e.within === WHATS_NEW[0].version).map((e) => e.version));
  assert.deepEqual(await auditUi(app), [], 'Help');
  // An earlier address opens its tab (Data & backups, as before).
  await app.evaluate(() => { location.hash = '#settings?tab=data'; });
  await app.getByTestId('settings-data').waitFor();
  assert.equal(await app.getByTestId('settings-data').getByTestId('tags-card').count(), 0, 'tags in Purchase orders');
});

test('settings: lists can open with colleagues\' POs and compact rows, kept in backups with the view; Settings tabs keep their address', async () => {
  await closeDialogs(app);
  // The box above the lists was used in this tab: the preference applies once it is forgotten.
  await forgetChoices(app, ['orders.colleagues', 'orders.scope']);
  const rowHeight = () => app.getByTestId('talentia-table').locator('tbody tr').first().evaluate((tr) => tr.getBoundingClientRect().height);
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-all').click();
  await app.getByTestId('talentia-table').waitFor({ timeout: 20000 });
  // Its own scope, whatever an earlier test left chosen (this tab's memory keeps a choice, lib/prefs-memory.js).
  await app.getByTestId('scope-mine').click();
  assert.equal(await app.getByTestId('scope-mine').getAttribute('aria-pressed'), 'true');
  const comfortable = await rowHeight();
  try {
    await openSettings(app, 'lists');
    await app.getByTestId('pref-colleagues').click();
    await app.getByTestId('pref-dense').click();
    await waitUntil(app, async () => {
      const { settings } = await chrome.storage.local.get('settings');
      return settings?.colleagues === true && settings?.dense === true;
    });
    await app.getByTestId('nav-orders').click();
    await app.getByTestId('talentia-table').waitFor({ timeout: 20000 });
    assert.equal(await app.getByTestId('scope-all').getAttribute('aria-pressed'), 'true', 'colleagues\' POs when the list opens');
    assert.ok(await rowHeight() < comfortable, `compact rows (${await rowHeight()} < ${comfortable} px)`);
    await shot(app, '63-orders-compact');
    // The tab is in the address: a reload shows it again.
    await openSettings(app, 'help');
    assert.equal(await app.evaluate(() => location.hash), '#settings?tab=help');
    await app.reload();
    await app.waitForSelector('[data-testid="session-pill"]');
    await app.getByTestId('diag-run').waitFor();
    assert.equal(await app.getByTestId('settings-tab-help').getAttribute('aria-selected'), 'true');
    // Arrow keys move between the tabs.
    await app.getByTestId('settings-tab-help').focus();
    await app.keyboard.press('ArrowLeft');
    assert.equal(await app.getByTestId('settings-tab-data').getAttribute('aria-selected'), 'true');
    assert.equal(await app.evaluate(() => document.activeElement?.dataset.testid), 'settings-tab-data');
    // In a backup with the view; offered by an import, unticked here (a view was chosen).
    const [download] = await exportBackup(app);
    const { locked, backup } = await backupOf(download);
    assert.deepEqual(backup.preferences, { language: 'en', startPage: 'home', view: 'advanced', featuresOff: [], includeColleagues: true, compactLists: true, createMode: 'page' });
    await openSettings(app, 'lists');
    await app.getByTestId('pref-dense').click();
    await waitUntil(app, async () => (await chrome.storage.local.get('settings')).settings?.dense === false);
    await openSettings(app, 'data');
    await importBackup(app, download.suggestedFilename(), locked);
    const dialog = app.getByTestId('import-dialog');
    const part = dialog.getByTestId('import-interface');
    await part.waitFor();
    assert.equal(await part.getByTestId('import-interface-box').isChecked(), false, 'a view was chosen here: not ticked');
    assert.match(await part.innerText(), /Advanced · every feature · Colleagues' POs shown · Compact lists/);
    await part.getByTestId('import-interface-box').check();
    await dialog.getByTestId('import-go').click();
    await dialog.waitFor({ state: 'detached' });
    await app.waitForFunction(() => document.querySelector('.app').classList.contains('dense'));
  } finally {
    await openSettings(app, 'lists');
    for (const id of ['colleagues', 'dense']) if (await app.getByTestId(`pref-${id}`).isChecked()) await app.getByTestId(`pref-${id}`).click();
    await waitUntil(app, async () => {
      const { settings } = await chrome.storage.local.get('settings');
      return settings?.colleagues === false && settings?.dense === false;
    });
    await forgetChoices(app, ['orders.colleagues', 'orders.scope']);
    await waitStatus(app, 'connected', 30000);
  }
});

test('receipts: entered without opening anything in Talentia, more than expected said at once; Receive enters and books once, after a confirmation; received meanwhile, nothing is booked', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  await mock.setScenario({ orders: [
    { numeroEngagement: '94726', libelle: 'Run 2026 - SOC monitoring', statusEngagement: '2', montantEngage: 97000, montantReception: 94000,
      lines: [{ libelle: 'SOC monitoring - days', quantite: 97, prixUnitaire: 1000, montantHT: 97000 }] },
    { numeroEngagement: '90100', libelle: 'PRJ-01001 - Data Engineer - A. MARTIN', statusEngagement: '2', montantEngage: 19440, montantReception: 0,
      lines: [{ quantite: 27, prixUnitaire: 720, montantHT: 19440 }] },
  ] });
  const writes = () => mock.state.requests.filter((r) => r.path.includes('tableENRDE.action')).length;
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-all').click();
  await app.getByTestId('orders-refresh').click();
  // The earlier rows stay shown meanwhile: this scenario's are acted on once read.
  await app.locator('[data-testid="orders-refresh"][aria-busy="false"]').waitFor({ timeout: 30000 });
  const orders = app.getByTestId('talentia-table');
  await orders.locator('tr[data-po="90100"]').waitFor({ timeout: 20000 });
  // From My purchase orders too: the ⋮ menu of an approved PO still to receive.
  await rowAction(orders.locator('tr[data-po="90100"]'), 'receive');
  const dialog = app.getByTestId('receipt-dialog');
  await dialog.getByTestId('rd-lines').waitFor({ timeout: 20000 });
  assert.equal(await dialog.getByTestId('rd-total-expected').locator('.v').innerText(), '€19,440.00');
  await app.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  // Its page, once active: what is received and still to receive first, then the receipts; Receive right there, on top.
  await orders.locator('tr[data-po="90100"]').getByTestId('po-open').click();
  const page = app.getByTestId('po-details');
  await page.getByTestId('po-facts').waitFor();
  assert.equal(await page.locator('.pd').getAttribute('data-stage'), 'active');
  assert.match(await page.getByTestId('po-fact-received').innerText(), /€0\.00/);
  assert.match(await page.getByTestId('po-fact-remaining').innerText(), /€19,440\.00/);
  assert.match(await page.getByTestId('po-fact-last').innerText(), /Last receipt\s+No receipt yet/i);
  assert.deepEqual(await page.getByTestId('pd-tabs').getByRole('tab').evaluateAll((els) => els.map((e) => e.dataset.testid.replace('pd-tab-', ''))),
    ['overview', 'details', 'files', 'notes', 'lines', 'receipts', 'followup', 'attributes', 'links']);
  await page.getByTestId('pd-panel-overview').getByTestId('po-received').waitFor();
  assert.deepEqual(await auditUi(app), [], 'an active PO\'s page');
  await shot(app, '72-po-active');
  await page.getByTestId('po-receive').click();
  await dialog.getByTestId('rd-lines').waitFor({ timeout: 20000 });
  await app.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await page.isVisible(), true, 'the PO\'s page stays open under it');
  await app.keyboard.press('Escape');
  await page.waitFor({ state: 'detached' });

  await app.getByTestId('stage-active').click();
  const row = app.getByTestId('talentia-table').locator('tr[data-po="94726"]');
  await row.getByTestId('receipt-open').click();
  await dialog.getByTestId('rd-lines').waitFor({ timeout: 20000 });
  const total = (id) => dialog.getByTestId(`rd-total-${id}`).locator('.v').innerText();
  assert.deepEqual([await total('before'), await total('expected'), await total('received')], ['€94,000.00', '€3,000.00', '€0.00']);
  assert.equal(await dialog.getByTestId('rd-date').inputValue(), localDay());
  // Nothing opens in Talentia while entering: its receipt page would lock the PO (1.36).
  const opened = () => mock.state.requests.filter((r) => r.path.includes('FROM_MENU_RECEPTION_PARTIELLE')).length;
  const opensBefore = opened();
  // Above what is still expected: PO Boost says so at once; nothing can be booked.
  const qty = dialog.getByTestId('rd-qty');
  await qty.fill('100');
  await dialog.getByTestId('rd-over').waitFor();
  assert.match(await dialog.getByTestId('rd-over').innerText(), /More than still expected \(3\)|Plus que ce qui reste attendu \(3\)/);
  assert.equal(await dialog.getByTestId('rd-submit').isDisabled(), true);
  assert.match(await total('remaining'), /97,000\.00/);
  assert.match(await dialog.getByTestId('rd-why').innerText(), /Correct|Corrigez/);
  await shot(app, '70-receipt-refused');
  // Talentia takes three decimals at most.
  await qty.fill('1.5555');
  await dialog.getByTestId('rd-invalid').getByText(/Three decimals at most|Trois décimales au plus/).waitFor();
  assert.equal(await dialog.getByTestId('rd-submit').isDisabled(), true);
  await qty.fill('2');
  await dialog.getByTestId('rd-line-ok').waitFor();
  assert.equal(await dialog.getByTestId('rd-amount').innerText(), '€2,000.00');
  assert.equal(await total('received'), '€2,000.00');
  assert.deepEqual([opened(), writes()], [opensBefore, 0], 'nothing opened nor booked while entering');
  // Meanwhile, more was received in Talentia (there, by a colleague, in another tab): what was planned no longer holds.
  // At Receive, nothing is entered nor booked, the PO is left unlocked, the dialog says what Talentia's list says now and
  // only closes; the list is read again.
  const po = mock.state.orders.find((o) => o.raw.numeroEngagement === '94726');
  po.raw.montantReception = 95000;
  await dialog.getByTestId('rd-submit').click();
  await app.getByTestId('confirm-ok').click();
  await dialog.getByTestId('rd-changed').waitFor({ timeout: 20000 });
  assert.equal(await dialog.getByTestId('rd-changed').getAttribute('data-reason'), 'received');
  assert.match(await dialog.getByTestId('rd-changed').innerText(), /PO 94726 changed in Talentia since this list was read: €95,000\.00 received now[\s\S]*Nothing was booked/);
  assert.deepEqual([writes(), mock.state.locks.size, opened(), await dialog.getByTestId('rd-back').count()], [0, 0, opensBefore + 1, 0]);
  await dialog.getByTestId('rd-close').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="talentia-table"] tr[data-po="94726"]')?.innerText.includes('95,000.00'), null, { timeout: 20000 });
  // Opened again on what Talentia says now: a double click books once, after a confirmation.
  await row.getByTestId('receipt-open').click();
  await dialog.getByTestId('rd-lines').waitFor({ timeout: 20000 });
  assert.equal(await total('expected'), '€2,000.00');
  await dialog.getByTestId('rd-qty').fill('1');
  await dialog.getByTestId('rd-line-ok').waitFor();
  // Enter held on Receive opens the confirmation, and never answers it (a dialog ignores the keyboard in its first 400 ms:
  // waited here, as a quantity is typed first; a sleep, as that time is the guard's own).
  await app.waitForTimeout(450);
  await dialog.getByTestId('rd-submit').focus();
  await app.keyboard.down('Enter');
  await app.getByTestId('confirm-ok').waitFor();
  await app.waitForFunction(() => document.activeElement?.dataset.testid === 'confirm-ok');
  for (let i = 0; i < 3; i++) await app.keyboard.down('Enter');
  // Answered, the confirmation would close as the key is handled.
  await keyHandled(app, () => app.keyboard.up('Enter'));
  assert.deepEqual([await app.getByTestId('confirm-ok').isVisible(), writes()], [true, 0], 'still asked, nothing booked');
  await app.getByTestId('confirm-cancel').click();
  await app.getByTestId('confirm-ok').waitFor({ state: 'detached' });
  await dialog.getByTestId('rd-submit').dblclick();
  await app.getByTestId('confirm-ok').click();
  await dialog.getByTestId('rd-booked').waitFor({ timeout: 20000 });
  assert.equal(writes(), 1, 'booked once');
  assert.match(await dialog.getByTestId('rd-booked').innerText(), /€1,000\.00[\s\S]*jdoe[\s\S]*€96,000\.00 received of €97,000\.00/);
  assert.deepEqual(await auditUi(app), [], 'receipt dialog');
  await shot(app, '71-receipt-booked');
  await dialog.getByTestId('rd-close').click();
  // The list follows Talentia's.
  await app.waitForFunction(() => document.querySelector('[data-testid="talentia-table"] tr[data-po="94726"]')?.innerText.includes('96,000.00'), null, { timeout: 20000 });
  assert.equal(mock.state.requests.filter((r) => r.path.includes('receptionAnnulation')).length, 0, 'never a cancellation');
});

test('receipts by amount: a PO of licenses or fixed-price work is received by the amount of each line, checked by PO Boost, then by Talentia, and booked once', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  // As observed: a first line received in full, then two lines of quantity 0, received by amount.
  await mock.setScenario({ receptionActions: 'view', orders: [
    { numeroEngagement: '91548', libelle: 'Licences - Engagement 36 mois', statusEngagement: '2', montantEngage: 295000, montantReception: 145000, lines: [
      { libelle: 'Licences 2026', referenceExterne: '2026', quantite: 0, prixUnitaire: 0, montantHT: 120000, montantReceptionne: 120000 },
      { libelle: 'Licences 2027', referenceExterne: '2027', quantite: 0, prixUnitaire: 0, montantHT: 150000, montantReceptionne: 25000 },
      { libelle: 'Licences 2028', referenceExterne: '2028', quantite: 0, prixUnitaire: 0, montantHT: 25000 },
    ] },
  ] });
  const writes = () => mock.state.requests.filter((r) => r.path.includes('tableENRDE.action')).length;
  const opened = () => mock.state.requests.filter((r) => r.path.includes('FROM_MENU_RECEPTION_PARTIELLE')).length;
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('orders-refresh').click();
  const row = app.getByTestId('talentia-table').locator('tr[data-po="91548"]');
  await row.waitFor({ timeout: 20000 });
  const [writesBefore, opensBefore] = [writes(), opened()];
  await row.getByTestId('receipt-open').click();
  const dialog = app.getByTestId('receipt-dialog');
  await dialog.getByTestId('rd-lines').waitFor({ timeout: 20000 });
  const inputs = dialog.getByTestId('rd-qty');
  assert.deepEqual(await inputs.evaluateAll((els) => els.map((e) => [e.dataset.mode, e.disabled])), [['amount', true], ['amount', false], ['amount', false]], 'the line received in full takes nothing');
  assert.deepEqual(await dialog.getByTestId('rd-expected').allInnerTexts(), ['€0.00', '€125,000.00', '€25,000.00']);
  // More than still expected on a line: said at once.
  await inputs.nth(2).fill('50000');
  await dialog.getByTestId('rd-over').waitFor();
  assert.equal(await dialog.getByTestId('rd-submit').isDisabled(), true);
  await inputs.nth(2).fill('20000');
  await inputs.nth(1).fill('10000.50');
  await dialog.getByTestId('rd-line-ok').nth(1).waitFor();
  assert.equal(await dialog.getByTestId('rd-total-received').locator('.v').innerText(), '€30,000.50');
  assert.equal(opened(), opensBefore, 'nothing opened in Talentia while entering');
  assert.deepEqual(await auditUi(app), [], 'receipt by amount');
  await shot(app, '73-receipt-by-amount');
  await dialog.getByTestId('rd-submit').click();
  await app.getByTestId('confirm-ok').click();
  await dialog.getByTestId('rd-booked').waitFor({ timeout: 20000 });
  assert.equal(writes(), writesBefore + 1, 'booked once');
  assert.equal(Number(mock.state.orders.find((o) => o.raw.numeroEngagement === '91548').raw.montantReception), 175000.5);
  assert.equal(mock.state.locks.size, 0);
  await dialog.getByTestId('rd-close').click();
});

test('a PO locked in Talentia: said in the list, on its page and in its receipt, with why and what to do, until a receipt page opens again; its page counts in units', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  const today = localDay();
  await mock.setScenario({ orders: [
    { numeroEngagement: '97201', libelle: 'Consulting Q4 - days', statusEngagement: '2', montantEngage: 9500, montantReception: 1900, dateReception: today, receptionBy: 'adam',
      lines: [{ libelle: 'Consulting - days', quantite: 10, prixUnitaire: 950, montantHT: 9500, fkUniteOeuvre: 'J' }] },
  ] });
  const written = mock.state.requests.filter((r) => r.path.includes('tableENRDE.action')).length;
  const writes = () => mock.state.requests.filter((r) => r.path.includes('tableENRDE.action')).length - written;
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('orders-refresh').click();
  const row = app.getByTestId('talentia-table').locator('tr[data-po="97201"]');
  await row.waitFor({ timeout: 20000 });
  assert.equal(await row.getByTestId('lc-locked').count(), 0);
  // Someone else's receipt page holds it.
  const po = mock.state.orders.find((o) => o.raw.numeroEngagement === '97201');
  mock.state.locks.set(po.raw.id, 'someone else');
  const dialog = app.getByTestId('receipt-dialog');
  const page = app.getByTestId('po-details');
  try {
    await row.getByTestId('receipt-open').click();
    await dialog.getByTestId('rd-lines').waitFor({ timeout: 20000 });
    assert.equal(await dialog.getByTestId('rd-locked').count(), 0, 'not known yet');
    await dialog.getByTestId('rd-qty').fill('1');
    await dialog.getByTestId('rd-line-ok').waitFor();
    await dialog.getByTestId('rd-submit').click();
    await app.getByTestId('confirm-ok').click();
    await dialog.getByTestId('rd-failed').waitFor({ timeout: 20000 });
    assert.match(await dialog.getByTestId('rd-failed').innerText(),
      /PO 97201 is locked in Talentia[\s\S]*nothing was entered[\s\S]*someone is entering a receipt of it right now, or a receipt page of it was left open[\s\S]*within 24 hours[\s\S]*contact the team that manages Talentia/);
    assert.equal(writes(), 0);
    // Back to the receipt: said first.
    await dialog.getByTestId('rd-back').click();
    await dialog.getByTestId('rd-locked').waitFor();
    assert.match(await dialog.getByTestId('rd-locked').innerText(), /Locked in Talentia since \d\d:\d\d[\s\S]*Two possible reasons/);
    await app.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    // The list says it, explained on hover.
    const mark = row.getByTestId('lc-locked');
    await mark.waitFor({ timeout: 10000 });
    assert.equal(await mark.innerText(), 'Locked in Talentia');
    assert.match(await mark.getAttribute('data-tip'), /^Locked in Talentia since \d\d:\d\d\. [\s\S]*Talentia releases it by itself within 24 hours\. If it is urgent, contact the team that manages Talentia\.$/);
    // Its page too, above its figures, which count in units (every line in days at one price).
    await row.getByTestId('po-open').click();
    await page.getByTestId('po-locked').waitFor({ timeout: 10000 });
    await app.waitForFunction(() => /10 days/.test(document.querySelector('[data-testid="po-fact-ordered"]')?.innerText || ''), null, { timeout: 20000 });
    assert.match(await page.getByTestId('po-fact-received').innerText(), /€1,900\.00\s+20% received \/ 2 days/);
    assert.match(await page.getByTestId('po-fact-remaining').innerText(), /€7,600\.00\s+80% left \/ 8 days/);
    assert.match(await page.getByTestId('po-fact-last').innerText(), /by (adam|Paul ADAM)/, 'received in Talentia: no units known');
    // The rate behind its days, on request (1.59): its lines' unit price, Talentia's.
    const showRate = page.getByTestId('po-rate-show');
    assert.deepEqual([await showRate.innerText(), await showRate.getAttribute('aria-expanded'), await page.getByTestId('po-rate-value').count()], ['Rate', 'false', 0]);
    await showRate.click();
    assert.equal((await page.getByTestId('po-rate-value').innerText()).replace(/\s+/g, ' '), '€950.00 per day unit price of its lines in Talentia');
    assert.equal(await page.getByTestId('po-rate-change').count(), 0, 'Talentia\'s: not changed here');
    assert.equal(await page.getByTestId('po-rate-show').getAttribute('aria-expanded'), 'true');
    assert.equal(await app.evaluate(() => document.activeElement?.dataset.testid), 'po-rate-show', 'the focus stays on it');
    assert.deepEqual(await auditUi(app), [], 'a locked PO\'s page');
    await shot(app, '73-po-locked');
    await page.getByTestId('po-rate-show').click();
    await page.getByTestId('po-rate-value').waitFor({ state: 'detached' });
  } finally {
    // Released: the next receipt opens, books, and nothing says it is locked any more.
    mock.state.locks.delete(po.raw.id);
  }
  await page.getByTestId('po-receive').click();
  await dialog.getByTestId('rd-locked').waitFor({ timeout: 20000 });
  await dialog.getByTestId('rd-qty').fill('1');
  await dialog.getByTestId('rd-line-ok').waitFor();
  await dialog.getByTestId('rd-submit').click();
  await app.getByTestId('confirm-ok').click();
  await dialog.getByTestId('rd-booked').waitFor({ timeout: 20000 });
  assert.equal(writes(), 1);
  await dialog.getByTestId('rd-close').click();
  await page.getByTestId('po-locked').waitFor({ state: 'detached', timeout: 10000 });
  // Booked with PO Boost: the last receipt in units.
  await app.waitForFunction(() => /1 day · by (jdoe|John DOE)/.test(document.querySelector('[data-testid="po-fact-last"]')?.innerText || ''), null, { timeout: 20000 });
  assert.match(await page.getByTestId('po-fact-received').innerText(), /€2,850\.00\s+30% received \/ 3 days/);
  await app.keyboard.press('Escape');
  await page.waitFor({ state: 'detached' });
  await row.getByTestId('lc-locked').waitFor({ state: 'detached', timeout: 10000 });
  assert.deepEqual(await app.evaluate(() => chrome.storage.local.get('receiptLocks').then((r) => r.receiptLocks)), {});
});

test('a PO said locked is checked again: by itself as its page opens (still locked: said when, quietly), with Check again (free: its banner goes, said once, Receive in focus) and as Talentia\'s list is read; each receipt page opened to check is left at once', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  const today = localDay();
  const order = (number) => ({ numeroEngagement: number, libelle: `Consulting ${number}`, statusEngagement: '2', montantEngage: 9500, montantReception: 1900, dateReception: today, receptionBy: 'adam',
    lines: [{ libelle: 'Consulting - days', quantite: 10, prixUnitaire: 950, montantHT: 9500, fkUniteOeuvre: 'J' }] });
  await mock.setScenario({ orders: [order('97210'), order('97211'), order('97212')] });
  const count = (part) => mock.state.requests.filter((r) => r.path.includes(part)).length;
  const [written, abandoned] = [count('tableENRDE.action'), count('abandonENDRE.action')];
  const idOf = (number) => mock.state.orders.find((o) => o.raw.numeroEngagement === number).raw.id;
  // Said locked a while ago (a receipt tried then); someone's receipt page still holds it.
  const saidLocked = (numbers) => app.evaluate(async ({ numbers, since }) => chrome.storage.local.set({
    receiptLocks: Object.fromEntries(numbers.map((n) => [`999001|${n}`, { since, seen: since }])),
  }), { numbers, since: Date.now() - 10 * 60e3 });
  const toasts = (text) => app.locator('.toasts .toast', { hasText: text });
  try {
    await app.getByTestId('nav-orders').click();
    await app.getByTestId('stage-active').click();
    await app.getByTestId('orders-refresh').click();
    const row = (n) => app.getByTestId('talentia-table').locator(`tr[data-po="${n}"]`);
    await row('97210').waitFor({ timeout: 20000 });
    mock.state.locks.set(idOf('97210'), 'someone else');
    await saidLocked(['97210']);
    await row('97210').getByTestId('lc-locked').waitFor({ timeout: 10000 });

    // Its page opens: asked by itself, still locked; said when, without a message.
    await row('97210').getByTestId('po-open').click();
    const page = app.getByTestId('po-details');
    const banner = page.getByTestId('po-locked');
    const checked = banner.getByTestId('po-locked-checked');
    await checked.waitFor({ timeout: 20000 });
    assert.match(await checked.innerText(), /^Still locked when checked at \d\d:\d\d\.$/);
    // Said 10 minutes ago: the day is said too just after midnight.
    assert.match(await banner.innerText(), /^Locked in Talentia since (\d{1,2} \w+, )?\d\d:\d\d/);
    assert.equal(await toasts('still locked').count(), 0, 'by itself: quietly');
    assert.deepEqual([...mock.state.locks.values()], ['someone else'], 'a locked PO opens nothing');
    const check = banner.getByTestId('po-locked-check');
    assert.equal(await check.innerText(), 'Check again');
    assert.match(await check.getAttribute('title'), /opens its receipt page and, if it opens, leaves it at once \(Abandonner\), entering nothing/);
    assert.deepEqual(await auditUi(app), [], 'a locked PO, checked');
    await shot(app, '74-po-lock-checked');

    // Released: Check again. Its banner goes, said once; Receive takes the focus.
    mock.state.locks.delete(idOf('97210'));
    await check.click();
    await banner.waitFor({ state: 'detached', timeout: 20000 });
    await toasts('PO 97210 is no longer locked in Talentia: you can receive it.').waitFor();
    await app.waitForFunction(() => document.activeElement?.dataset.testid === 'po-receive', null, { timeout: 5000 });
    assert.equal(mock.state.locks.size, 0, 'the receipt page opened to check was left');
    assert.deepEqual([count('tableENRDE.action') - written, count('abandonENDRE.action') - abandoned], [0, 1]);
    assert.deepEqual(await app.evaluate(() => chrome.storage.local.get('receiptLocks').then((r) => r.receiptLocks)), {});
    await app.keyboard.press('Escape');
    await page.waitFor({ state: 'detached' });
    await row('97210').getByTestId('lc-locked').waitFor({ state: 'detached', timeout: 10000 });

    // Talentia's list read: each PO said locked asked by itself; those free said in one message, the other still marked.
    mock.state.locks.set(idOf('97212'), 'someone else');
    await saidLocked(['97210', '97211', '97212']);
    await row('97211').getByTestId('lc-locked').waitFor({ timeout: 10000 });
    await app.getByTestId('orders-refresh').click();
    await toasts('2 POs are no longer locked in Talentia').waitFor({ timeout: 30000 });
    assert.match(await toasts('2 POs are no longer locked').innerText(), /2 POs are no longer locked in Talentia: (97210, 97211|97211, 97210)\. You can receive them\./);
    await row('97210').getByTestId('lc-locked').waitFor({ state: 'detached', timeout: 10000 });
    await row('97211').getByTestId('lc-locked').waitFor({ state: 'detached', timeout: 10000 });
    assert.equal(await row('97212').getByTestId('lc-locked').count(), 1);
    const kept = await app.evaluate(() => chrome.storage.local.get('receiptLocks').then((r) => r.receiptLocks));
    assert.deepEqual(Object.keys(kept), ['999001|97212']);
    assert.ok(kept['999001|97212'].seen - kept['999001|97212'].since > 5 * 60e3, 'said locked again just now');
    assert.equal(count('tableENRDE.action') - written, 0, 'nothing entered');
    assert.deepEqual([...mock.state.locks.values()], ['someone else'], 'every receipt page opened to check was left');

    // Asked on its page: still locked, said so. Not asked again by itself (just checked).
    const asked = count('abandonENDRE.action');
    await row('97212').getByTestId('po-open').click();
    await banner.getByTestId('po-locked-checked').waitFor({ timeout: 10000 });
    await banner.getByTestId('po-locked-check').click();
    await toasts('PO 97212 is still locked in Talentia (checked just now).').waitFor({ timeout: 20000 });
    assert.equal(count('abandonENDRE.action'), asked);
    await app.keyboard.press('Escape');
    await page.waitFor({ state: 'detached' });
  } finally {
    mock.state.locks.clear();
    await app.evaluate(() => chrome.storage.local.remove('receiptLocks'));
    await closeDialogs(app);
  }
});

test('this month\'s receipt goes from green to yellow, orange and red as it falls due, saying the days left and what to do; the fiscal year\'s last month is due by the 15th, overdue after; the days are the user\'s to change', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  // December, the fiscal year's last month (it starts in January by default): due by the 15th.
  const y = Number(localDay().slice(0, 4));
  await mock.setScenario({ orders: [
    { numeroEngagement: '97230', libelle: 'Consulting - monthly time', statusEngagement: '2', montantEngage: 12000, montantReception: 2000, dateReception: `${y}-11-20`, receptionBy: 'jdoe' },
  ] });
  // Settings: 15, 10 and 5 days by default; December due by the 15th.
  await openSettings(app, 'receipts');
  const days = (level) => app.getByTestId(`pref-remind-${level}`);
  assert.deepEqual(await Promise.all(['prepare', 'soon', 'urgent'].map((l) => days(l).inputValue())), ['15', '10', '5']);
  assert.equal(await app.getByTestId('settings-reset-receipts').isVisible(), false, 'all as by default');
  assert.match(await app.getByTestId('receipts-summary').innerText(), /due by the end of/);
  const yearEnd = app.getByTestId('pref-year-end');
  assert.equal(await yearEnd.getAttribute('data-value'), '15');
  assert.equal(await app.locator('label[for="pref-year-end"]').innerText(), 'Fiscal year\'s last month (December): receipts due by');

  // Another PO Boost tab, its date moved to December: in that page only (Playwright's clock would move every page of the
  // browser, this one too).
  const errors = [];
  const tab = await context.newPage();
  tab.on('pageerror', (err) => errors.push(err.message));
  const at = (day) => new Date(y, 11, day, 10, 0, 0);
  const saved = (key) => app.evaluate(async (k) => (await chrome.storage.local.get('settings')).settings?.[k] ?? null, key);
  try {
    await tab.addInitScript((offset) => {
      const Real = Date;
      window.__dateOffset = offset;
      globalThis.Date = class extends Real {
        constructor(...args) {
          if (args.length) super(...args);
          else super(Real.now() + window.__dateOffset);
        }

        static now() { return Real.now() + window.__dateOffset; }
      };
    }, at(3).getTime() - Date.now());
    await tab.goto(app.url().replace(/#.*$/, ''));
    await waitStatus(tab, 'connected', 30000);
    await tab.getByTestId('nav-orders').click();
    await tab.getByTestId('stage-active').click();
    const cell = tab.getByTestId('talentia-table').locator('tr[data-po="97230"] [data-testid="lc"]');
    await cell.waitFor({ timeout: 20000 });
    const seen = async () => [await cell.getAttribute('data-tone'), await cell.getByTestId('lc-badge').count() ? await cell.getByTestId('lc-badge').innerText() : null];
    const shows = async (day, tone) => {
      await tab.evaluate((offset) => { window.__dateOffset = offset; }, at(day).getTime() - Date.now());
      await tab.getByTestId('orders-refresh').click();
      await tab.waitForFunction((t) => document.querySelector('tr[data-po="97230"] [data-testid="lc"]')?.dataset.tone === t, tone, { timeout: 20000 });
      return seen();
    };
    // 3 December, 13 days left: yellow, make sure each external resource knows how to report their time by the 15th.
    assert.deepEqual(await shows(3, 'caution'), ['caution', '13 days left']);
    assert.match(await cell.getAttribute('data-tip'), /due by the end of 15 Dec \(23:59, Paris time\), earlier than other months: the fiscal year ends this month/);
    assert.equal(await cell.getAttribute('data-tip-advice'), 'Make sure each external resource knows how to report their time by 15 Dec.');
    await cell.locator('xpath=ancestor::tr').getByTestId('po-open').click();
    const advice = tab.getByTestId('po-details').getByTestId('rm-advice');
    await advice.waitFor({ timeout: 20000 });
    assert.deepEqual([await advice.getAttribute('data-level'), await advice.innerText()], ['prepare', 'Make sure each external resource knows how to report their time by 15 Dec.']);
    assert.equal(await tab.getByTestId('po-details').getByTestId('po-phase').innerText(), 'To receive · Dec · 13 days left');
    assert.deepEqual(await auditUi(tab), [], 'a receipt due in 13 days');
    await shot(tab, '75-receipt-yellow');
    await tab.keyboard.press('Escape');
    // 8 days left: orange, ask for it now; 3: red, urgent.
    assert.deepEqual(await shows(8, 'warn'), ['warn', '8 days left']);
    assert.equal(await cell.getAttribute('data-tip-advice'), 'Ask each external resource for their time now, so this receipt is entered by 15 Dec.');
    assert.deepEqual(await shows(13, 'bad'), ['bad', '3 days left']);
    assert.equal(await cell.getAttribute('data-tip-advice'), 'Urgent: get each external resource\'s time today and enter this receipt by the end of 15 Dec (23:59, Paris time): finance closes the fiscal year early, so this month\'s receipts are due that day.');
    // The pointer on it: the state in its color, what it means, the latest receipt, what to do (1.61).
    await cell.hover();
    const tooltip = tab.getByTestId('tooltip');
    await tooltip.waitFor();
    // A login shows as its name once PO Boost knows it (1.66, ui/people.js).
    assert.deepEqual([await tooltip.locator('.tooltip-title').innerText(), (await tooltip.locator('.tooltip-meta').innerText()).replace('John DOE', 'jdoe'), await tooltip.locator('.tooltip-advice').innerText()],
      ['To receive · Dec · 3 days left', `Last receipt on 20 Nov ${y}, by jdoe.`, 'Urgent: get each external resource\'s time today and enter this receipt by the end of 15 Dec (23:59, Paris time): finance closes the fiscal year early, so this month\'s receipts are due that day.']);
    assert.match(await tooltip.locator('.tooltip-body').innerText(), /^Approved and running: nothing received yet for December, due by the end of 15 Dec/);
    assert.match(await tooltip.getAttribute('class'), /\brich\b.*\btone-bad\b/);
    await shot(tab, '82-tooltip-rich');
    await tab.mouse.move(0, 0);
    await tab.getByTestId('nav-home').click();
    assert.match(await tab.getByTestId('home-tile-receive').getAttribute('class'), /\bbad\b/, 'Home in the color of the most pressing');
    assert.match(await tab.getByTestId('home-tile-receive').innerText(), /by 15 Dec/);
    await tab.getByTestId('nav-orders').click();
    await cell.waitFor({ timeout: 20000 });
    // The 16th: overdue, red, to enter at once.
    assert.deepEqual(await shows(16, 'bad'), ['bad', 'overdue · due 15 Dec']);
    assert.match(await cell.getAttribute('data-tip'), /were due by the end of 15 Dec \(23:59, Paris time\)/);
    assert.equal(await cell.getAttribute('data-tip-advice'), 'Past the year-end deadline: enter this receipt as soon as possible, and tell finance it is late.');
    // The 1st: green, 15 days left, nothing more to say.
    assert.deepEqual(await shows(1, 'ok'), ['ok', null]);
    assert.equal(await cell.getAttribute('data-tip-advice'), null, 'nothing to do yet');

    // The year's last month as any month: the 16th has 16 days left, green.
    await pickFrom(yearEnd, '0');
    await waitUntil(app, async () => (await chrome.storage.local.get('settings')).settings?.receiptYearEndDay === 0);
    assert.deepEqual(await shows(16, 'ok'), ['ok', null], 'the other tab follows');
    await pickFrom(yearEnd, '15');
    await waitUntil(app, async () => (await chrome.storage.local.get('settings')).settings?.receiptYearEndDay === 15);

    // The user's own days: one that makes no sense is said and not saved; orange from 20 days left is.
    assert.deepEqual(await shows(6, 'caution'), ['caution', '10 days left']);
    await days('soon').fill('20');
    await days('soon').press('Tab');
    await app.getByTestId('pref-remind-error').waitFor();
    assert.equal(await app.getByTestId('pref-remind-error').innerText(), 'Not saved: each from 2 to 31, yellow above orange, orange above red.');
    assert.equal(await saved('receiptAlertDays'), null);
    await days('prepare').fill('31');
    await days('prepare').press('Tab');
    await waitUntil(app, async () => JSON.stringify((await chrome.storage.local.get('settings')).settings?.receiptAlertDays) === '{"prepare":31,"soon":20,"urgent":5}');
    assert.equal(await app.getByTestId('pref-remind-error').isVisible(), false);
    assert.equal(await app.getByTestId('settings-reset-receipts').innerText(), 'Back to defaults');
    assert.deepEqual(await auditUi(app), [], 'receipt reminders set');
    assert.deepEqual(await shows(6, 'warn'), ['warn', '10 days left'], 'the other tab follows');
    await app.getByTestId('settings-reset-receipts').click();
    await waitUntil(app, async () => (await chrome.storage.local.get('settings')).settings?.receiptAlertDays === null);
    // The fields are drawn again just after the save.
    await app.waitForFunction(() => document.querySelector('[data-testid="pref-remind-prepare"]')?.value === '15');
    assert.deepEqual(await Promise.all(['prepare', 'soon', 'urgent'].map((l) => days(l).inputValue())), ['15', '10', '5']);
    assert.deepEqual(await shows(6, 'caution'), ['caution', '10 days left']);
    assert.deepEqual(errors, []);
  } finally {
    await tab.close();
    await app.evaluate(async () => {
      const { settings = {} } = await chrome.storage.local.get('settings');
      delete settings.receiptAlertDays;
      delete settings.receiptYearEndDay;
      await chrome.storage.local.set({ settings });
    });
  }
});

test('a PO\'s receipts on its page: the latest one canceled (Talentia takes back the latest only), a validated month grayed; data on its way marked where it will show', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  const today = localDay();
  const [y, m] = today.split('-').map(Number);
  const old = new Date(y, m - 3, 28);
  const oldDay = `${localMonth(old)}-28`;
  await mock.setScenario({ orders: [
    { numeroEngagement: '97301', libelle: 'Consulting - receipts', statusEngagement: '2', montantEngage: 7200, montantReception: 1440, dateReception: oldDay, receptionBy: 'adam',
      lines: [{ libelle: 'Consulting - days', quantite: 10, prixUnitaire: 720, montantHT: 7200, fkUniteOeuvre: 'J' }] },
  ] });
  const cancels = () => mock.state.receiptCancels || 0;
  const cancelsBefore = cancels();
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('orders-refresh').click();
  const row = app.getByTestId('talentia-table').locator('tr[data-po="97301"]');
  await row.waitFor({ timeout: 20000 });
  // While its lines are read, a small turning icon where their units will show; gone once read.
  await mock.setScenario({ latencyMs: 1500 });
  await row.getByTestId('po-open').click();
  const page = app.getByTestId('po-details');
  await page.getByTestId('po-fact-wait').first().waitFor({ timeout: 10000 });
  assert.match(await page.getByTestId('po-fact-wait').first().getAttribute('aria-label'), /Reading the lines from Talentia/);
  await mock.setScenario({ latencyMs: 0 });
  await app.waitForFunction(() => /10 days/.test(document.querySelector('[data-testid="po-fact-ordered"]')?.innerText || ''), null, { timeout: 20000 });
  assert.equal(await page.getByTestId('po-fact-wait').count(), 0);
  // Its receipts: received in Talentia months ago, its month past finance's day; the latest, it is still offered (finance
  // locks a month by an action: Talentia says if it did, 1.61.1), said on its button.
  await poTab(page, 'receipts');
  const receipts = page.getByTestId('po-receipts');
  await receipts.getByTestId('rh-row').first().waitFor({ timeout: 10000 });
  assert.equal(await receipts.innerText().then((x) => /Received in all/.test(x)), false, 'what is received in all: the key figure, not said again');
  await app.waitForFunction(() => document.querySelector('[data-testid="pd-tab-receipts-count"]')?.textContent === '1', null, { timeout: 10000 });
  assert.match(await receipts.getByTestId('rh-row').first().innerText(), /adam|Paul ADAM/);
  const offered = receipts.getByTestId('rh-cancel');
  await offered.waitFor({ timeout: 10000 });
  assert.equal(await offered.getAttribute('data-may-be-booked'), '1');
  assert.match(await offered.getAttribute('data-tip'), /Finance may already have booked \w+ \(around .*\): if so, Talentia refuses and says why\./);
  assert.equal(await receipts.getByTestId('rh-validated').count(), 0);
  // Received today with PO Boost: it is the latest, and can be canceled.
  await page.getByTestId('po-receive').click();
  const dialog = app.getByTestId('receipt-dialog');
  await dialog.getByTestId('rd-lines').waitFor({ timeout: 20000 });
  await dialog.getByTestId('rd-qty').fill('2');
  await dialog.getByTestId('rd-line-ok').waitFor();
  await dialog.getByTestId('rd-submit').click();
  await app.getByTestId('confirm-ok').click();
  await dialog.getByTestId('rd-booked').waitFor({ timeout: 20000 });
  await dialog.getByTestId('rd-close').click();
  // The earlier one, no longer the latest: grayed, said why.
  const validated = receipts.getByTestId('rh-validated');
  await validated.waitFor({ timeout: 20000 });
  assert.match(await validated.getAttribute('data-tip'), /Talentia cancels a PO's latest receipt only\./);
  assert.equal(await validated.getAttribute('aria-disabled'), 'true');
  await receipts.getByTestId('rh-cancel').waitFor({ timeout: 20000 });
  const rows = () => receipts.getByTestId('rh-row').evaluateAll((els) => els.map((e) => `${e.dataset.day}:${e.dataset.state}`));
  assert.deepEqual(await rows(), [`${today}:booked`, `${oldDay}:booked`]);
  assert.match(await receipts.getByTestId('rh-row').first().innerText(), /€1,440\.00\s+2 days[\s\S]*(jdoe|John DOE), with PO Boost/);
  assert.deepEqual(await auditUi(app), [], 'a PO\'s receipts');
  await shot(app, '74-po-receipts');
  // Canceled after a confirmation that says what Talentia does; kept in the list, said canceled; the one before it is
  // now the latest, offered again.
  await receipts.getByTestId('rh-cancel').click();
  const confirm = app.getByTestId('confirm-ok');
  await confirm.waitFor();
  assert.equal(await app.getByTestId('confirm-cancel').innerText(), 'Keep it');
  assert.match(await app.locator('.modal').last().innerText(), /Talentia cancels PO 97301's latest receipt at once: €1,440\.00 dated/);
  await confirm.click();
  await receipts.getByTestId('rh-cancelled').waitFor({ timeout: 20000 });
  assert.match(await app.locator('.toasts .toast', { hasText: 'Receipt canceled' }).innerText(), /Receipt canceled: €1,440\.00 taken back from PO 97301\. Received in all: €1,440\.00; its latest receipt is now the one of .*, by adam\./);
  // Talentia's history is read again after the cancellation; until it comes, the one shown before stays (by design).
  const afterCancel = [`${today}:cancelled`, `${oldDay}:booked`];
  await app.waitForFunction((want) => JSON.stringify([...document.querySelectorAll('[data-testid="po-receipts"] [data-testid="rh-row"]')]
    .map((e) => `${e.dataset.day}:${e.dataset.state}`)) === want, JSON.stringify(afterCancel), { timeout: 10000 }).catch(() => {});
  assert.deepEqual(await rows(), afterCancel);
  assert.equal(cancels() - cancelsBefore, 1);
  assert.equal(Number(mock.state.orders.find((o) => o.raw.numeroEngagement === '97301').raw.montantReception), 1440);
  await app.waitForFunction(() => /€1,440\.00/.test(document.querySelector('[data-testid="po-fact-received"]')?.innerText || ''), null, { timeout: 20000 });
  await shot(app, '75-po-receipt-canceled');
  await offered.waitFor({ timeout: 20000 });
  assert.equal(await offered.getAttribute('data-may-be-booked'), '1');
  // Finance closed its month: Talentia refuses, says why; grayed with its words, yet it can be tried again.
  await mock.setScenario({ receiptCancel: 'closed' });
  await offered.click();
  await confirm.waitFor();
  await confirm.click();
  const refused = receipts.getByTestId('rh-refused');
  await refused.waitFor({ timeout: 20000 });
  assert.match(await app.locator('.toasts .toast', { hasText: 'did not cancel' }).innerText(), /Talentia did not cancel the receipt of PO 97301: “Annulation impossible, période comptable clôturée”\. Nothing changed\./);
  assert.equal(await refused.innerText(), 'Refused by Talentia');
  assert.match(await refused.getAttribute('data-tip'), /^Talentia refused to cancel it on .+: “Annulation impossible, période comptable clôturée”$/);
  assert.equal(await refused.getAttribute('data-tip-foot'), 'Click to try again, if finance reopened the month.');
  assert.equal(await receipts.getByTestId('rh-cancel').count(), 0);
  assert.equal(cancels() - cancelsBefore, 2);
  assert.equal(Number(mock.state.orders.find((o) => o.raw.numeroEngagement === '97301').raw.montantReception), 1440);
  assert.deepEqual(await auditUi(app), [], 'a refused cancellation');
  await shot(app, '75b-po-receipt-refused');
  // Tried again: the same confirmation, Talentia asked again; kept back here.
  await refused.click();
  await confirm.waitFor();
  await app.getByTestId('confirm-cancel').click();
  await confirm.waitFor({ state: 'detached' });
  assert.equal(cancels() - cancelsBefore, 2);
  await mock.setScenario({ receiptCancel: null });
  await app.keyboard.press('Escape');
  await page.waitFor({ state: 'detached' });
  // Opened again while Talentia is slow: its units, remembered, show at once (Talentia's lines are read again behind).
  await mock.setScenario({ latencyMs: 1500 });
  await row.getByTestId('po-open').click();
  await page.getByTestId('po-facts').waitFor();
  assert.match(await page.getByTestId('po-fact-ordered').innerText(), /10 days/);
  assert.equal(await page.getByTestId('po-fact-wait').count(), 0);
  await mock.setScenario({ latencyMs: 0 });
  await poTab(page, 'lines');
  await page.getByTestId('po-lines').locator('tbody tr').first().waitFor({ timeout: 20000 });
  await app.keyboard.press('Escape');
  await page.waitFor({ state: 'detached' });
});

test('a PO without days in Talentia (a line entered as an amount) is counted in estimated days at the day rate the user enters, until it is removed', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  const old = new Date();
  old.setMonth(old.getMonth() - 2, 28);
  const oldDay = `${localMonth(old)}-28`;
  // As observed: consulting days entered as one amount (quantity 0), received in Talentia by a colleague.
  await mock.setScenario({ orders: [
    { numeroEngagement: '97302', libelle: 'Consulting Q4 - one amount', statusEngagement: '2', montantEngage: 55000, montantReception: 19000, dateReception: oldDay, receptionBy: 'kmiller',
      lines: [{ libelle: 'Consulting Q4', quantite: 0, prixUnitaire: 0, montantHT: 55000, montantReceptionne: 19000 }] },
  ] });
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('orders-refresh').click();
  const row = app.getByTestId('talentia-table').locator('tr[data-po="97302"]');
  await row.waitFor({ timeout: 20000 });
  await row.getByTestId('po-open').click();
  const page = app.getByTestId('po-details');
  const fact = async (id) => (await page.getByTestId(`po-fact-${id}`).innerText()).replace(/\s+/g, ' ');
  // No units in its lines: percentages only, and counting it in days offered under its ordered amount.
  const set = page.getByTestId('po-rate-set');
  await set.waitFor({ timeout: 20000 });
  assert.match(await set.getAttribute('data-tip'), /no number of days in Talentia/);
  assert.match(await fact('received'), /35% received$/);
  await set.click();
  const dialog = app.getByTestId('day-rate');
  await dialog.waitFor();
  const rate = dialog.getByTestId('dr-rate');
  await rate.fill('0');
  await dialog.getByTestId('dr-problem').waitFor();
  assert.equal(await dialog.getByTestId('dr-save').isDisabled(), true);
  await rate.fill('950');
  assert.equal(await dialog.getByTestId('dr-preview').innerText(), '€55,000.00 ordered ≈ 57.89 days');
  assert.equal(await dialog.getByTestId('dr-remove').count(), 0, 'nothing to remove yet');
  assert.deepEqual(await auditUi(app), [], 'day rate dialog');
  await shot(app, '76-day-rate');
  await dialog.getByTestId('dr-save').click();
  await dialog.waitFor({ state: 'detached' });
  assert.match(await app.locator('.toasts .toast', { hasText: 'counted in days' }).innerText(), /PO 97302 is counted in days at €950\.00 a day \(an estimate\)\./);
  assert.match(await fact('ordered'), /€55,000\.00 ≈ 57\.89 days Rate$/);
  // Its rate in one click (1.59): the user's, changed from there.
  await page.getByTestId('po-rate-show').click();
  assert.equal((await page.getByTestId('po-rate-value').innerText()).replace(/\s+/g, ' '), '€950.00 per day your day rate (an estimate) Change');
  await page.getByTestId('po-rate-change').click();
  await dialog.waitFor();
  assert.equal(await rate.inputValue(), '950');
  await dialog.getByTestId('dr-cancel').click();
  await dialog.waitFor({ state: 'detached' });
  assert.match(await fact('received'), /35% received \/ ≈ 20 days$/);
  assert.match(await fact('remaining'), /65% left \/ ≈ 37\.89 days$/);
  assert.match(await page.getByTestId('po-rate-edit').getAttribute('data-tip'), /your day rate of €950\.00/);
  assert.equal(await page.getByTestId('po-rate-set').count(), 0);
  // Received in days (1.53): the line, by amount in Talentia, takes days at the rate; its amount follows (days × rate), and
  // that amount is what is entered in Talentia. Its figures say the days they come to.
  await page.getByTestId('po-receive').click();
  const receipt = app.getByTestId('receipt-dialog');
  await receipt.getByTestId('rd-lines').waitFor({ timeout: 20000 });
  assert.match(await receipt.getByTestId('rd-total-expected').innerText(), /€36,000\.00\s+≈ 37\.89 days/);
  assert.match(await receipt.getByTestId('rd-expected').innerText(), /€36,000\.00\s+≈ 37\.89 days/);
  assert.match(await receipt.getByTestId('rd-days').getAttribute('title'), /day rate of €950\.00/);
  await receipt.getByTestId('rd-days').fill('x');
  assert.match(await receipt.getByTestId('rd-invalid').innerText(), /Not a number of days/);
  assert.equal(await receipt.getByTestId('rd-submit').isDisabled(), true);
  await receipt.getByTestId('rd-days').fill('2');
  assert.equal(await receipt.getByTestId('rd-qty').inputValue(), '1900');
  await receipt.getByTestId('rd-line-ok').waitFor();
  assert.match(await receipt.getByTestId('rd-amount').innerText(), /€1,900\.00\s+≈ 2 days/);
  assert.match(await receipt.getByTestId('rd-total-received').innerText(), /€1,900\.00\s+≈ 2 days/);
  // An amount typed: its days follow.
  await receipt.getByTestId('rd-qty').fill('2470');
  assert.equal(await receipt.getByTestId('rd-days').inputValue(), '2.6');
  await receipt.getByTestId('rd-days').fill('2');
  assert.deepEqual(await auditUi(app), [], 'a receipt in days');
  await shot(app, '80-receipt-in-days');
  await receipt.getByTestId('rd-submit').click();
  await app.getByTestId('confirm-ok').click();
  await receipt.getByTestId('rd-booked').waitFor({ timeout: 20000 });
  await receipt.getByTestId('rd-close').click();
  await poTab(page, 'receipts');
  await app.waitForFunction(() => /€1,900\.00\s+≈ 2 days/.test(document.querySelector('[data-testid="po-receipts"] [data-testid="rh-row"]')?.innerText || ''), null, { timeout: 20000 });
  await app.waitForFunction(() => /≈ 2 days · by (jdoe|John DOE)/.test(document.querySelector('[data-testid="po-fact-last"]')?.innerText || ''), null, { timeout: 20000 });
  assert.match(await fact('received'), /38% received \/ ≈ 22 days$/);
  await shot(app, '77-po-days-estimated');
  await app.keyboard.press('Escape');
  await page.waitFor({ state: 'detached' });
  // Opened again while Talentia is slow: counted in days at once.
  await mock.setScenario({ latencyMs: 1500 });
  await row.getByTestId('po-open').click();
  await page.getByTestId('po-facts').waitFor();
  assert.match(await fact('ordered'), /≈ 57\.89 days Rate €950\.00 per day your day rate \(an estimate\) Change$/, 'still shown, on the next PO page');
  await page.getByTestId('po-rate-show').click();
  await page.getByTestId('po-rate-value').waitFor({ state: 'detached' });
  assert.equal(await page.getByTestId('po-fact-wait').count(), 0);
  await mock.setScenario({ latencyMs: 0 });
  // Days counted in quarters (1.94.1): a quarter day received is €250 at €1,000, and days show two decimals.
  await page.getByTestId('po-rate-edit').click();
  await dialog.waitFor();
  await rate.fill('1000');
  await dialog.getByTestId('dr-save').click();
  await dialog.waitFor({ state: 'detached' });
  await page.getByTestId('po-receive').click();
  await receipt.getByTestId('rd-lines').waitFor({ timeout: 20000 });
  await receipt.getByTestId('rd-days').fill('0.25');
  assert.equal(await receipt.getByTestId('rd-qty').inputValue(), '250');
  await receipt.getByTestId('rd-line-ok').waitFor();
  assert.match(await receipt.getByTestId('rd-amount').innerText(), /€250\.00\s+≈ 0\.25 days/);
  await receipt.getByTestId('rd-submit').click();
  await app.getByTestId('confirm-ok').click();
  await receipt.getByTestId('rd-booked').waitFor({ timeout: 20000 });
  await receipt.getByTestId('rd-close').click();
  await app.waitForFunction(() => /≈ 0\.25 days/.test(document.querySelector('[data-testid="po-write-done"]')?.innerText || ''), null, { timeout: 20000 });
  await poTab(page, 'receipts');
  await app.waitForFunction(() => /€250\.00\s+≈ 0\.25 days/.test(document.querySelector('[data-testid="po-receipts"]')?.innerText || ''), null, { timeout: 20000 });
  assert.match(await page.getByTestId('po-receipts').innerText(), /€1,900\.00\s+≈ 1\.9 days/);
  assert.match(await fact('received'), /38% received \/ ≈ 21\.15 days$/);
  assert.match(await fact('remaining'), /62% left \/ ≈ 33\.85 days$/);
  assert.match(await fact('last'), /≈ 0\.25 days · by (jdoe|John DOE)/);
  // Removed: percentages only again, and counting in days offered again.
  await page.getByTestId('po-rate-edit').click();
  await dialog.waitFor();
  assert.equal(await rate.inputValue(), '1,000');
  await dialog.getByTestId('dr-remove').click();
  await dialog.waitFor({ state: 'detached' });
  await page.getByTestId('po-rate-set').waitFor({ timeout: 20000 });
  assert.match(await fact('received'), /38% received$/);
  await poTab(page, 'receipts');
  assert.doesNotMatch(await page.getByTestId('po-receipts').innerText(), /≈/);
  await app.keyboard.press('Escape');
  await page.waitFor({ state: 'detached' });
});

test('a PO\'s receipts as Talentia keeps them (its Révision), each with the invoices matched to it; an invoice opens in the capture service the settings name, in a new tab', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  const today = localDay();
  const [y, m] = today.split('-').map(Number);
  const day = (back, d) => localDay(new Date(y, m - 1 - back, d));
  // As observed on a PO: receipts month after month by colleagues, two invoices on the first one, the last one not invoiced yet.
  await mock.setScenario({ orders: [
    { numeroEngagement: '97303', libelle: 'Managed SOC - monthly', statusEngagement: '2', montantEngage: 118000, montantReception: 37200.8, montantFacture: 23200.75,
      dateReception: day(0, 1), receptionBy: 'tnguyen',
      receipts: [{ amount: 23200.8, date: day(2, 24), by: 'kmiller' }, { amount: 14000, date: day(0, 1), by: 'tnguyen' }],
      invoices: [{ number: '0000999003', date: day(1, 7), amount: 1200.5, receipt: 1 }, { number: '0000999002', date: day(1, 7), amount: 22000.25, receipt: 1, link: null }] },
  ] });
  // The tab PO Boost opens (chrome.tabs.create) is recorded, not opened: nothing is asked of the invoice service itself.
  await app.evaluate(() => {
    window.__opened = [];
    chrome.tabs.create = (options) => { window.__opened.push(options); return Promise.resolve({ id: 0 }); };
  });
  const opened = () => app.evaluate(() => window.__opened);
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('orders-refresh').click();
  const row = app.getByTestId('talentia-table').locator('tr[data-po="97303"]');
  await row.waitFor({ timeout: 20000 });
  const readsBefore = mock.state.revisionReads || 0;
  const writes = () => mock.state.requests.filter((r) => /deleteAttachment|checkboxSelect|receptionAnnulation|tableENRDE|FROM_MENU_RECEPTION/.test(r.path)).length;
  const writesBefore = writes();
  await row.getByTestId('po-open').click();
  const page = app.getByTestId('po-details');
  await poTab(page, 'receipts');
  const receipts = page.getByTestId('po-receipts');
  await receipts.getByTestId('rh-row').first().waitFor({ timeout: 20000 });
  assert.equal((mock.state.revisionReads || 0) - readsBefore, 1, 'Talentia\'s history read once');
  assert.deepEqual(await receipts.getByTestId('rh-row').evaluateAll((els) => els.map((e) => `${e.dataset.n}:${e.dataset.day}`)), [`2:${day(0, 1)}`, `1:${day(2, 24)}`]);
  assert.match(await receipts.getByTestId('rh-row').nth(0).innerText(), /Receipt 2 · latest[\s\S]*€14,000\.00[\s\S]*(tnguyen|Tam NGUYEN)/);
  assert.match(await receipts.getByTestId('rh-row').nth(1).innerText(), /Receipt 1[\s\S]*€23,200\.80/);
  assert.match(await receipts.getByTestId('rh-invoiced-all').innerText(), /^Invoiced in all: €23,200\.75$/);
  assert.equal(await page.getByTestId('pd-tab-receipts-count').innerText(), '2');
  const invoices = receipts.getByTestId('rh-invoice');
  assert.deepEqual(await invoices.evaluateAll((els) => els.map((e) => e.dataset.number)), ['0000999003', '0000999002'], 'under the receipt they are matched to');
  assert.match(await invoices.nth(0).innerText(), /Invoice 0000999003[\s\S]*€1,200\.50/);
  assert.equal(await invoices.nth(1).getByTestId('rh-invoice-nofile').count(), 1, 'no file in Talentia: said so');
  assert.equal(await receipts.getByTestId('rh-history-failed').count(), 0);
  assert.deepEqual(await auditUi(app), [], 'receipts and invoices');
  await receipts.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot(app, '78-po-receipts-invoices');
  assert.match(await invoices.nth(0).getByTestId('rh-invoice-open').innerText(), /^Open in Demo invoices$/);
  // Opened in the invoice service: Talentia's list of the invoice's files read now, its one link opened in a new tab.
  const piecesBefore = mock.state.requests.filter((r) => r.path.includes('entityName=PieceComptable')).length;
  await invoices.nth(0).getByTestId('rh-invoice-open').click();
  await app.waitForFunction(() => window.__opened.length === 1, null, { timeout: 20000 });
  const [tab] = await opened();
  assert.match(tab.url, /^https:\/\/invoices\.demo\.invalid\/document\/view\/[A-Za-z0-9+=_-]+$/);
  assert.equal(tab.active, true);
  assert.equal(mock.state.requests.filter((r) => r.path.includes('entityName=PieceComptable')).length - piecesBefore, 1, 'its files read when asked');
  // A second time: the link known, Talentia not read again.
  await invoices.nth(0).getByTestId('rh-invoice-open').click();
  await app.waitForFunction(() => window.__opened.length === 2, null, { timeout: 20000 });
  assert.equal(mock.state.requests.filter((r) => r.path.includes('entityName=PieceComptable')).length - piecesBefore, 1);
  assert.equal(writes() - writesBefore, 0, 'reads only: nothing written, no receipt page opened');
  // Talentia refusing its history: what PO Boost knows, said so.
  await app.keyboard.press('Escape');
  await page.waitFor({ state: 'detached' });
  await mock.setScenario({ revision: 'fail' });
  await row.getByTestId('po-open').click();
  await poTab(page, 'receipts');
  await receipts.getByTestId('rh-history-failed').waitFor({ timeout: 20000 });
  assert.match(await receipts.getByTestId('rh-row').first().innerText(), /tnguyen|Tam NGUYEN/);
  await mock.setScenario({ revision: null });
  await app.keyboard.press('Escape');
  await page.waitFor({ state: 'detached' });
});

test('Closed: Talentia\'s POs received in full and closed POs, read from its own lists; the latest receipt of one received in full canceled (to receive again), never an invoiced one', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  const today = localDay();
  const [y, m] = today.split('-').map(Number);
  const day = (back, d) => localDay(new Date(y, m - 1 - back, d));
  await mock.setScenario({ orders: [
    // As observed on a PO: received in full, its first receipt invoiced, its latest one not.
    { numeroEngagement: '97401', libelle: 'Data run - received in full', statusEngagement: '3', valueSatut: 'Réceptionné', montantEngage: 11400, montantReception: 11400, montantFacture: 8930,
      dateReception: day(0, 1), receptionBy: 'jdoe', receipts: [{ amount: 8930, date: day(1, 30), by: 'kmiller' }, { amount: 2470, date: day(0, 1), by: 'jdoe' }],
      invoices: [{ number: '0000999007', date: day(1, 26), amount: 8930, receipt: 1 }], lines: [{ libelle: 'Data run', quantite: 0, prixUnitaire: 0, montantHT: 11400 }] },
    { numeroEngagement: '97402', libelle: 'Licences - closed', statusEngagement: '3', valueSatut: 'Réceptionné', isSolde: 'true', dateSolde: day(0, 1), montantEngage: 9135, montantReception: 9135, dateReception: day(1, 12), receptionBy: 'kmiller' },
    // As observed on a PO: to receive, its latest receipt invoiced (Talentia refuses to cancel it).
    { numeroEngagement: '97403', libelle: 'Consulting - invoiced', statusEngagement: '2', montantEngage: 9500, montantReception: 3800, dateReception: day(0, 1), receptionBy: 'jdoe',
      receipts: [{ amount: 1330, date: day(0, 1), by: 'jdoe' }, { amount: 2470, date: day(0, 1), by: 'jdoe' }],
      invoices: [{ number: '0000999010', date: day(0, 1), amount: 1330, receipt: 1 }, { number: '0000999010', date: day(0, 1), amount: 2470, receipt: 2 }] },
    // As observed: no invoice matched to its latest receipt, but more of it invoiced than would stay received (refused).
    { numeroEngagement: '97404', libelle: 'Data advisor - invoiced beyond', statusEngagement: '2', montantEngage: 45000, montantReception: 33375, montantFacture: 22500,
      dateReception: day(0, 1), receptionBy: 'jdoe',
      receipts: [{ amount: 5250, date: day(3, 24), by: 'kmiller' }, { amount: 9750, date: day(2, 5), by: 'kmiller' }, { amount: 7125, date: day(1, 28), by: 'kmiller' }, { amount: 11250, date: day(0, 1), by: 'jdoe' }],
      invoices: [{ number: '0000999001', date: day(2, 1), amount: 5625, receipt: 1 }, { number: '0000999004', date: day(1, 2), amount: 9750, receipt: 2 }, { number: '0000999008', date: day(0, 1), amount: 7125, receipt: 3 }] },
  ] });
  const cancels = () => mock.state.requests.filter((r) => r.path.includes('receptionAnnulation')).length;
  const cancelsBefore = cancels();
  const modeLists = () => mock.state.requests.filter((r) => /method=(receptAction|soldeAction)/.test(r.path)).length;
  const modeListsBefore = modeLists();
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-closed').click();
  await app.getByTestId('orders-refresh').click();
  const table = app.getByTestId('talentia-table');
  const full = table.locator('tr[data-po="97401"]');
  await full.waitFor({ timeout: 20000 });
  // Read from Talentia's full list (its "Tous", 1.65): its "Réceptionnés" and "Soldés" lists are not needed.
  assert.equal(await app.evaluate(() => window.__poBoost.service.closedOrders?.via), 'all');
  assert.equal(modeLists() - modeListsBefore, 0);
  assert.equal(await full.getByTestId('lc').getAttribute('data-state'), 'received');
  assert.match(await full.getByTestId('lc-note').innerText(), /^Last receipt /);
  assert.match(await full.getByTestId('lc').getAttribute('data-tip'), /Talentia lists it as received in full/);
  const closed = table.locator('tr[data-po="97402"]');
  assert.equal(await closed.getByTestId('lc').getAttribute('data-state'), 'closed');
  assert.match(await closed.getByTestId('lc-note').innerText(), /^Closed on /);
  assert.equal(await table.locator('tr[data-po="97403"]').count(), 0, 'to receive: in Active');
  assert.deepEqual(await auditUi(app), [], 'closed, from Talentia');
  await shot(app, '79-closed-from-talentia');
  // Its page, read from Talentia: lines, receipts and invoices; its latest receipt (not invoiced) can be canceled.
  await full.getByTestId('po-open').click();
  const page = app.getByTestId('po-details');
  await poTab(page, 'lines');
  await page.getByTestId('po-lines-table').waitFor({ timeout: 20000 });
  assert.equal(await page.locator('.pd').getAttribute('data-stage'), 'closed');
  assert.match(await page.getByTestId('po-fact-ended').innerText(), /Received in full[\s\S]*Last receipt/);
  await poTab(page, 'receipts');
  const receipts = page.getByTestId('po-receipts');
  await receipts.getByTestId('rh-row').first().waitFor({ timeout: 20000 });
  assert.deepEqual(await receipts.getByTestId('rh-row').evaluateAll((els) => els.map((e) => e.dataset.n)), ['2', '1']);
  assert.equal(await receipts.getByTestId('rh-invoice').count(), 1);
  await receipts.getByTestId('rh-cancel').click();
  await app.getByTestId('confirm-ok').click();
  // Canceled (its toast is the 1.49 test's): sent once, and the PO is to receive again: its page opens again as an
  // active PO's.
  await app.waitForFunction(() => document.querySelector('[data-testid="po-details"] .pd')?.dataset.stage === 'active', null, { timeout: 30000 });
  assert.equal(cancels() - cancelsBefore, 1);
  assert.match(await page.getByTestId('po-fact-received').innerText(), /€8,930\.00/);
  await app.keyboard.press('Escape');
  await page.waitFor({ state: 'detached' });
  await app.getByTestId('stage-active').click();
  await table.locator('tr[data-po="97401"]').waitFor({ timeout: 20000 });
  // An invoiced latest receipt: never offered, said why.
  await table.locator('tr[data-po="97403"]').getByTestId('po-open').click();
  await poTab(page, 'receipts');
  await receipts.getByTestId('rh-row').first().waitFor({ timeout: 20000 });
  assert.equal(await receipts.getByTestId('rh-cancel').count(), 0);
  const off = receipts.getByTestId('rh-row').first().getByTestId('rh-invoiced');
  assert.equal(await off.getAttribute('data-reason'), 'invoiced');
  assert.equal(await off.innerText(), 'Invoiced');
  assert.match(await off.getAttribute('data-tip'), /does not cancel a receipt already invoiced/);
  assert.equal(cancels() - cancelsBefore, 1, 'nothing more sent');
  await app.keyboard.press('Escape');
  await page.waitFor({ state: 'detached' });
  // No invoice under its latest receipt, but more of the PO invoiced than would stay received: Talentia refuses it, said
  // with its figures (1.61.1); never offered.
  await table.locator('tr[data-po="97404"]').getByTestId('po-open').click();
  await poTab(page, 'receipts');
  await receipts.getByTestId('rh-row').first().waitFor({ timeout: 20000 });
  const beyond = receipts.getByTestId('rh-row').first().getByTestId('rh-invoiced');
  await beyond.waitFor({ timeout: 20000 });
  assert.equal(await receipts.getByTestId('rh-row').first().getByTestId('rh-invoice').count(), 0);
  assert.equal(await beyond.getAttribute('data-tip'), 'Talentia refuses to cancel it: €22,500.00 of this PO is invoiced, and canceling this receipt (€11,250.00) would leave €22,125.00 received.');
  assert.equal(await receipts.getByTestId('rh-cancel').count(), 0);
  assert.equal(cancels() - cancelsBefore, 1, 'nothing more sent');
  await beyond.scrollIntoViewIfNeeded();
  await beyond.hover();
  await app.locator('.tooltip', { hasText: 'would leave €22,125.00 received' }).waitFor({ timeout: 5000 });
  await shot(app, '75c-po-receipt-invoiced-beyond');
  await app.mouse.move(0, 0);
  await app.keyboard.press('Escape');
  await page.waitFor({ state: 'detached' });
});

test('Closed and All: Talentia\'s full list ("Tous"), its POs received in full and closed ones too; quick filters by how each ended or where it stands, and a period by its date, kept for the tab and in the address', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  const today = localDay();
  // Dated three years ago: in no period but All.
  const old = `${Number(today.slice(0, 4)) - 3}-03-15`;
  await mock.setScenario({ orders: [
    { numeroEngagement: '97601', libelle: 'Tous - to receive', statusEngagement: '2', dateEngagement: today, montantEngage: 1200, montantReception: 0 },
    { numeroEngagement: '97602', libelle: 'Tous - received in full', statusEngagement: '3', valueSatut: 'Réceptionné', dateEngagement: today, montantEngage: 2400, montantReception: 2400,
      dateReception: today, receptionBy: 'jdoe' },
    { numeroEngagement: '97603', libelle: 'Tous - closed long ago', statusEngagement: '2', isSolde: 'true', dateSolde: old, dateEngagement: old, montantEngage: 3600, montantReception: 1800,
      dateReception: old, receptionBy: 'jdoe' },
    { numeroEngagement: '97604', libelle: 'Tous - in approval', statusEngagement: '8', dateEngagement: today, montantEngage: 600 },
  ] });
  const modeLists = () => mock.state.requests.filter((r) => /method=(receptAction|soldeAction)/.test(r.path)).length;
  const modeListsBefore = modeLists();
  // Only these POs: the ledger forgets those of the tests before (Purchase orders opened afterward reads it anew).
  await app.getByTestId('nav-home').click();
  await app.waitForFunction(() => !window.__poBoost.service.closedLoading, null, { timeout: 30000 });
  await forgetLedger(app);
  await forgetChoices(app, ['orders.period']);
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('orders-refresh').click();
  const table = app.getByTestId('talentia-table');
  await table.locator('tr[data-po="97601"]').waitFor({ timeout: 20000 });
  await app.waitForFunction(() => !document.querySelector('[data-testid="orders-progress"]') && !window.__poBoost.service.closedLoading, null, { timeout: 30000 });
  assert.equal(await app.getByTestId('orders-period').count(), 0, 'Active: no period');
  // All reads Talentia's full list itself (one list, "Tous") when not read in the last 6 hours (1.66: none known here
  // now), then shows its POs received in full and closed ones too.
  await forgetKeptLists(app);
  await app.evaluate(() => { window.__poBoost.service.closedOrders = null; });
  await app.getByTestId('stage-all').click();
  await table.locator('tr[data-po="97602"]').waitFor({ timeout: 20000 });
  await table.locator('tr[data-po="97603"]').waitFor();
  assert.equal(await app.evaluate(() => window.__poBoost.service.closedOrders?.via), 'all');
  assert.equal(modeLists() - modeListsBefore, 0, 'no "Réceptionnés" or "Soldés" list of its own');
  await app.waitForFunction(() => !document.querySelector('[data-testid="closed-wait"]'), null, { timeout: 30000 });
  const shown = () => table.locator('tbody tr').evaluateAll((trs) => trs.map((tr) => tr.dataset.po));
  const chip = (id) => app.getByTestId(`quick-${id}`);
  // Its quick filters: where each PO stands, each with how many it holds.
  assert.deepEqual(await app.getByTestId('orders-filters').locator('.show-chip').evaluateAll((els) => els.map((e) => e.dataset.filter)),
    ['all', 'inApproval', 'toReceive', 'inFull', 'closedOut']);
  await chip('toReceive').click();
  await table.locator('tr[data-po="97602"]').waitFor({ state: 'detached' });
  assert.ok((await shown()).includes('97601'));
  assert.ok(!(await shown()).includes('97604'));
  await chip('inFull').click();
  await table.locator('tr[data-po="97602"]').waitFor();
  assert.deepEqual(await shown(), ['97602']);
  assert.equal(await chip('inFull').locator('.n').innerText(), '1');
  assert.equal(await app.evaluate(() => location.hash), '#orders?stage=all&filter=inFull');
  await chip('inApproval').click();
  await table.locator('tr[data-po="97604"]').waitFor();
  assert.ok(!(await shown()).includes('97601'));
  await chip('all').click();
  // The period (Closed and All): the POs dated in it; undated ones under All periods only.
  const period = app.getByTestId('orders-period');
  assert.equal(await period.getAttribute('data-value'), 'all');
  assert.deepEqual((await optionsOf(period)).map((o) => o.value), ['fy', 'lastFy', '12m', 'all']);
  assert.match((await optionsOf(period)).find((o) => o.value === 'fy').text, /^This fiscal year \(\d{4}(\/\d{2})?\)$/);
  await pickFrom(period, 'fy');
  await table.locator('tr[data-po="97603"]').waitFor({ state: 'detached' });
  assert.ok((await shown()).includes('97602'));
  assert.equal(await chip('closedOut').count(), 0, 'its count follows: none left in the period');
  assert.equal(await recalled(app, 'orders.period'), 'fy', 'remembered across sessions (1.66)');
  // Closed: the same period, kept for the tab; what the period hides is said, All periods one click away.
  await app.getByTestId('stage-closed').click();
  await table.locator('tr[data-po="97602"]').waitFor({ timeout: 20000 });
  assert.equal(await period.getAttribute('data-value'), 'fy');
  assert.equal(await table.locator('tr[data-po="97603"]').count(), 0);
  await app.getByTestId('orders-filter').fill('closed long ago');
  await app.getByTestId('period-all-empty').click();
  await table.locator('tr[data-po="97603"]').waitFor();
  assert.equal(await period.getAttribute('data-value'), 'all');
  await app.getByTestId('orders-filter').fill('');
  // Its quick filters: how each PO ended, said by Talentia's full list.
  await chip('closedOut').click();
  await table.locator('tr[data-po="97602"]').waitFor({ state: 'detached' });
  assert.deepEqual(await shown(), ['97603']);
  assert.equal(await table.locator('tr[data-po="97603"]').getByTestId('lc').getAttribute('data-state'), 'closed');
  assert.equal(await app.evaluate(() => location.hash), '#orders?stage=closed&filter=closedOut');
  await chip('inFull').click();
  await table.locator('tr[data-po="97602"]').waitFor();
  assert.deepEqual(await shown(), ['97602']);
  assert.equal(await table.locator('tr[data-po="97602"]').getByTestId('lc').getAttribute('data-state'), 'received');
  assert.match(await app.getByTestId('closed-note').innerText(), /Talentia's full list \(its “Tous”\) gives as received in full or closed \(its Réceptionnés and Soldés\)/);
  assert.deepEqual(await auditUi(app), [], 'Closed, its quick filters and period');
  await shot(app, '79b-closed-full-list');
  // The address opens a stage on its quick filter.
  await app.evaluate(() => { location.hash = '#orders?stage=all&filter=toReceive'; });
  await app.waitForFunction(() => document.querySelector('[data-testid="quick-toReceive"]')?.getAttribute('aria-pressed') === 'true', null, { timeout: 20000 });
  assert.equal(await app.getByTestId('stage-all').getAttribute('aria-selected'), 'true');
  await chip('all').click();
});

test('notes on a PO: written on its page (Ctrl+Enter saves) and kept as written; text not saved yet kept while the tab is open; the list\'s mark shows it on hover; cleared after asking; in backups unless unticked', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  await mock.setScenario({ orders: [
    { numeroEngagement: '97320', libelle: 'Consulting - followed with notes', statusEngagement: '2', montantEngage: 20000, montantReception: 0,
      lines: [{ libelle: 'Consulting', quantite: 0, prixUnitaire: 0, montantHT: 20000, montantReceptionne: 0 }] },
  ] });
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('orders-refresh').click();
  const row = app.getByTestId('talentia-table').locator('tr[data-po="97320"]');
  await row.waitFor({ timeout: 20000 });
  assert.equal(await row.getByTestId('po-note-flag').count(), 0, 'no note yet');
  await row.getByTestId('po-open').click();
  const page = app.getByTestId('po-details');
  await poTab(page, 'notes');
  const notes = page.getByTestId('po-notes');
  await notes.getByTestId('po-note-empty').waitFor();
  // Said for whom: only you, in this browser.
  assert.equal(await notes.getByTestId('po-note-badge').innerText(), 'Only you');
  const text = 'Asked the supplier for the March invoice.\n\n  - 12 days used\n  - 8 left';
  await notes.getByTestId('po-note-add').click();
  const input = notes.getByTestId('po-note-input');
  await app.waitForFunction(() => document.activeElement?.dataset.testid === 'po-note-input', null, { timeout: 5000 });
  assert.deepEqual(await notes.evaluate((el) => [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent)), [], 'nothing but the field, its buttons and help (no stray "null")');
  await input.fill(`${text}\n\n`);
  await input.press('Control+Enter');
  await notes.getByTestId('po-note-text').waitFor();
  assert.equal(await notes.getByTestId('po-note-text').textContent(), text, 'as written, without the trailing blank lines');
  assert.match(await notes.getByTestId('po-note-when').innerText(), /^Saved on /);
  await app.locator('.toasts .toast', { hasText: 'Note saved for PO 97320.' }).waitFor();
  assert.deepEqual(Object.keys(await app.evaluate(async () => (await chrome.storage.local.get('poNotes')).poNotes)), ['999001|97320']);
  assert.equal(await page.getByTestId('pd-tab-notes-count').getAttribute('data-mine'), '1', 'the tab says there is one');
  assert.deepEqual(await auditUi(app), [], 'a PO with a note');
  await shot(app, '78-po-note');
  // Text not saved yet is kept while the tab is open: the PO's page shows it again, said not saved.
  await notes.getByTestId('po-note-edit').click();
  await input.fill('Half written');
  await closeDialogs(app);
  await row.getByTestId('po-open').click();
  await poTab(page, 'notes');
  await notes.getByTestId('po-note-draft').waitFor();
  assert.ok(!/\bnull\b/.test(await notes.innerText()));
  assert.equal(await input.inputValue(), 'Half written');
  await notes.getByTestId('po-note-cancel').click();
  assert.equal(await notes.getByTestId('po-note-text').textContent(), text, 'Cancel keeps the saved note');
  await closeDialogs(app);
  // The list's mark: the note on hover, as written (line breaks, blank lines, indents).
  const flag = row.getByTestId('po-note-flag');
  await flag.waitFor();
  await flag.hover();
  const tooltip = app.getByTestId('tooltip');
  await tooltip.waitFor();
  assert.match(await tooltip.locator('.tooltip-title').innerText(), /^My note · /);
  const body = tooltip.locator('.tooltip-body');
  assert.equal(await body.textContent(), text);
  assert.equal(await body.evaluate((el) => getComputedStyle(el).whiteSpace), 'pre-wrap', 'indents kept');
  await shot(app, '79-po-note-tooltip');
  await app.mouse.move(0, 0);

  // Backups: with the notes unless unticked.
  await openSettings(app, 'data');
  const [without] = await downloadsOf(app, async () => {
    await app.getByTestId('data-export').click();
    const dialog = app.getByTestId('backup-dialog');
    await dialog.waitFor();
    assert.equal(await dialog.getByTestId('backup-notes-row').innerText().then((x) => x.split('\n')[0]), 'Include my note on 1 PO');
    assert.equal(await dialog.getByTestId('backup-notes').isChecked(), true, 'in backups by default');
    await dialog.getByTestId('backup-notes').uncheck();
    await dialog.getByTestId('backup-password').fill(BACKUP_PASSWORD);
    await dialog.getByTestId('backup-password-confirm').fill(BACKUP_PASSWORD);
    await dialog.getByTestId('backup-go').click();
    await dialog.waitFor({ state: 'detached', timeout: 20000 });
  });
  assert.ok(!('poNotes' in (await backupOf(without)).backup), 'left out when unticked');
  // A follow-up of this PO travels with the notes, and the import writes it (1.93.1: it was left out of the write).
  await app.evaluate(() => chrome.storage.local.set({ poFollowups: { '999001|97320': { chases: [], next: '2031-01-15', at: Date.now() } } }));
  const [download] = await exportBackup(app);
  const { locked, backup } = await backupOf(download);
  assert.deepEqual(backup.poNotes.map((n) => [n.company, n.number, n.text]), [['999001', '97320', text]]);

  // Cleared after asking: its mark goes; the backup brings it back.
  await app.getByTestId('nav-orders').click();
  await row.getByTestId('po-open').click();
  await poTab(page, 'notes');
  await notes.getByTestId('po-note-clear').click();
  const confirm = app.locator('.modal', { has: app.getByTestId('confirm-ok') });
  await confirm.waitFor();
  assert.match(await confirm.innerText(), /Clear the note on PO 97320\?/);
  await confirm.getByTestId('confirm-ok').click();
  await notes.getByTestId('po-note-empty').waitFor();
  await closeDialogs(app);
  await row.getByTestId('po-note-flag').waitFor({ state: 'detached' });
  await app.evaluate(() => chrome.storage.local.remove('poFollowups'));
  await openSettings(app, 'data');
  await importBackup(app, download.suggestedFilename(), locked);
  const dialog = app.getByTestId('import-dialog');
  const part = dialog.getByTestId('import-notes');
  await part.waitFor();
  assert.equal(await part.getByTestId('import-notes-box').isChecked(), true);
  assert.match(await part.innerText(), /Notes on POs\s+1 to add/);
  for (const id of ['templates', 'drafts', 'sent', 'marks', 'recent']) {
    const box = dialog.getByTestId(`import-${id}-box`);
    if (await box.count() && await box.isChecked()) await box.uncheck();
  }
  await dialog.getByTestId('import-go').click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await app.evaluate(async () => (await chrome.storage.local.get('poFollowups')).poFollowups?.['999001|97320']?.next), '2031-01-15', 'the follow-up is back');
  await app.evaluate(() => chrome.storage.local.remove('poFollowups'));
  await app.getByTestId('nav-orders').click();
  await row.getByTestId('po-note-flag').waitFor();
  await app.evaluate(() => chrome.storage.local.remove('poNotes'));
  await row.getByTestId('po-note-flag').waitFor({ state: 'detached' });
});

test('connecting, the approved POs read in the background: Active says they are on their way, never that there are none, then lists them', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  await mock.setScenario({ orders: [
    { numeroEngagement: '97500', libelle: 'Run - approved, read in the background', statusEngagement: '2', montantEngage: 5000, montantReception: 0 },
  ] });
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('orders-refresh').click();
  const row = app.getByTestId('talentia-table').locator('tr[data-po="97500"]');
  await row.waitFor({ timeout: 20000 });
  // Connected again (as when PO Boost opens), Talentia slow to list the approved POs: its answers held until checked.
  // Never read in this browser: nothing to show meanwhile (the lists as last read: the next test).
  await forgetKeptLists(app);
  const release = mock.hold(({ method, fn }) => method === 'POST' && fn === 'ENRDE');
  const progress = app.getByTestId('orders-progress');
  try {
    await app.evaluate(() => { window.__poBoost.service.connect(); });
    await app.waitForFunction(() => window.__poBoost.service.state.status === 'connected' && window.__poBoost.service.receptionLoading === true, null, { timeout: 20000 });
    await progress.waitFor({ timeout: 10000 });
    assert.match(await progress.innerText(), /Approved purchase orders still to receive/);
    assert.equal(await progress.locator('li[data-step="entry"]').getAttribute('data-status'), 'done');
    assert.doesNotMatch(await app.locator('body').innerText(), /No PO to receive/);
    assert.doesNotMatch(await app.getByTestId('stage-active').innerText(), /\d/, 'no count until they are read');
    // Each tab waiting for them says so (1.66): Active and All; Closed for Talentia's full list, read after them.
    assert.deepEqual(await app.locator('[data-testid^="stage-wait-"]').evaluateAll((els) => els.map((e) => e.dataset.testid)),
      ['stage-wait-active', 'stage-wait-closed', 'stage-wait-all']);
    assert.equal(await app.getByTestId('stage-wait-active').getAttribute('aria-label'), 'Reading Talentia\'s approved POs still to receive…');
    assert.equal(await app.getByTestId('quick-all').count(), 0, 'no filter counts either');
    assert.equal(await app.getByTestId('orders-receive-month').isVisible(), false, 'nor a count of POs to receive');
    await shot(app, '15b-orders-approved-loading');
    // Home neither: the PO to receive are being counted.
    await app.getByTestId('nav-home').click();
    assert.equal(await app.getByTestId('home-tile-receive').getAttribute('data-count'), '');
    assert.equal(await app.getByTestId('home-tile-receive').getAttribute('aria-busy'), 'true');
  } finally {
    release();
  }
  await app.getByTestId('nav-orders').click();
  // Read: listed.
  await row.waitFor({ timeout: 20000 });
  assert.equal(await progress.count(), 0);
  assert.match(await app.getByTestId('stage-active').innerText(), /\d/);
  await app.getByTestId('stage-wait-active').waitFor({ state: 'detached' });
});

test('connecting, Talentia\'s full list read by itself after the approved POs (1.66): Active listed meanwhile, Closed and All marked until it is there; read once, Closed opened meanwhile following it', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  await mock.setScenario({ orders: [
    { numeroEngagement: '97510', libelle: 'Run - to receive, listed first', statusEngagement: '2', montantEngage: 5000, montantReception: 0 },
    { numeroEngagement: '97511', libelle: 'Licences - received in full, in the full list', statusEngagement: '3', valueSatut: 'Réceptionné', montantEngage: 2400, montantReception: 2400,
      dateEngagement: localDay(), dateReception: localDay(), receptionBy: 'jdoe' },
  ] });
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.waitForFunction(() => !window.__poBoost.service.closedLoading, null, { timeout: 30000 });
  // As when PO Boost first opens: its full list never read (1.66: so read as it connects); Talentia slow to give it (10 s
  // observed 2026-12-08).
  await forgetKeptLists(app);
  await app.evaluate(() => {
    const service = window.__poBoost.service;
    service.closedOrders = null;
    window.__wantsFullList = service.wantsFullList;
    service.wantsFullList = null;
  });
  const pressed = () => mock.state.requests.filter((r) => /method=allAction/.test(r.path)).length;
  const before = pressed();
  await mock.setScenario({ allListDelayMs: 4000 });
  const table = app.getByTestId('talentia-table');
  const waits = () => app.locator('[data-testid^="stage-wait-"]').evaluateAll((els) => els.map((e) => e.dataset.testid));
  try {
    // Connecting, the entry list held: every Talentia stage waits, In approval for it.
    const release = mock.hold(({ fn }) => fn === 'ENGDE');
    try {
      await app.evaluate(() => { window.__poBoost.service.connect(); });
      await app.getByTestId('stage-wait-approval').waitFor({ timeout: 10000 });
      assert.deepEqual(await waits(), ['stage-wait-approval', 'stage-wait-active', 'stage-wait-closed', 'stage-wait-all']);
      assert.equal(await app.getByTestId('stage-wait-approval').getAttribute('aria-label'), 'Reading Talentia\'s POs being entered or awaiting approval…');
    } finally {
      release();
    }
    await table.locator('tr[data-po="97510"]').waitFor({ timeout: 20000 });
    await app.waitForFunction(() => window.__poBoost.service.closedLoading && document.querySelector('[data-testid="stage-wait-all"]'), null, { timeout: 10000 });
    assert.deepEqual(await waits(), ['stage-wait-closed', 'stage-wait-all']);
    assert.match(await app.getByTestId('stage-active').innerText(), /\d/);
    for (const id of ['closed', 'all']) assert.doesNotMatch(await app.getByTestId(`stage-${id}`).innerText(), /\d/, `${id}: no count until it is read`);
    assert.equal(await app.getByTestId('stage-wait-closed').getAttribute('aria-label'), 'Reading Talentia\'s full list (received in full and closed POs included)…');
    assert.deepEqual(await auditUi(app), [], 'its tabs marked');
    await app.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
    await shot(app, '15c-orders-full-list-loading');
    // Closed opened meanwhile: what PO Boost kept shows, the read on its way followed.
    await app.getByTestId('stage-closed').click();
    await app.getByTestId('closed-note').getByTestId('closed-wait').waitFor();
    assert.ok(await app.evaluate(() => !!window.__poBoost.service.closedLoading), 'still on its way');
    await table.locator('tr[data-po="97511"]').waitFor({ timeout: 20000 });
    await app.getByTestId('stage-wait-closed').waitFor({ state: 'detached' });
    assert.deepEqual(await waits(), []);
    for (const id of ['closed', 'all']) assert.match(await app.getByTestId(`stage-${id}`).innerText(), /\d/);
    assert.equal(await app.getByTestId('closed-wait').count(), 0);
    assert.equal(pressed() - before, 1, 'read once');
  } finally {
    await mock.setScenario({ allListDelayMs: 0 });
    await app.evaluate(() => { window.__poBoost.service.wantsFullList = window.__wantsFullList; });
  }
});

test('instant start (1.66): PO Boost opening shows the lists as last read at once, "as of" their time and without a receipt, until read live; the full list read again as it connects only when due; shown again after a while, the lists read once', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  const today = localDay();
  await mock.setScenario({ orders: [
    { numeroEngagement: '97520', libelle: 'Run - kept, shown at once', statusEngagement: '2', montantEngage: 3000, montantReception: 0 },
    { numeroEngagement: '97521', libelle: 'Licences - received in full, kept', statusEngagement: '3', valueSatut: 'Réceptionné', montantEngage: 1200, montantReception: 1200,
      dateEngagement: today, dateReception: today, receptionBy: 'jdoe' },
  ] });
  const table = app.getByTestId('talentia-table');
  const pressed = () => mock.state.requests.filter((r) => /method=allAction/.test(r.path)).length;
  await app.getByTestId('nav-orders').click();
  // The POs of earlier tests leave the usual lists first: a full list read while they do is read again at next start.
  await app.getByTestId('stage-active').click();
  await app.getByTestId('orders-refresh').click();
  await table.locator('tr[data-po="97520"]').waitFor({ timeout: 20000 });
  await app.locator('[data-testid="orders-refresh"][aria-busy="false"]').waitFor({ timeout: 30000 });
  await app.evaluate(() => window.__poBoost.ledgerWrite);
  await app.getByTestId('stage-closed').click();
  await app.getByTestId('orders-refresh').click();
  await table.locator('tr[data-po="97521"]').waitFor({ timeout: 20000 });
  await app.waitForFunction(() => !window.__poBoost.service.closedLoading, null, { timeout: 30000 });
  await app.getByTestId('stage-active').click();
  await table.locator('tr[data-po="97520"]').waitFor({ timeout: 20000 });
  // Kept in the browser a moment after each read, by company: the usual lists and the full list.
  await waitUntil(app, async () => {
    const got = await chrome.storage.local.get(['listSnapshot', 'listSnapshotFull']);
    const c = got.listSnapshot?.companies?.['999001'];
    const full = got.listSnapshotFull?.companies?.['999001'];
    return c?.orders?.some((o) => o.number === '97520') && !c.closed && full?.orders?.some((o) => o.number === '97521');
  });
  const before = pressed();
  // PO Boost opened again, Talentia slow to answer: its lists at once, as last read.
  const release = mock.hold(({ fn }) => fn === 'ENGDE');
  try {
    await app.reload();
    await app.waitForSelector('[data-testid="session-pill"]');
    const row = table.locator('tr[data-po="97520"]');
    await row.waitFor({ timeout: 10000 });
    assert.equal(await app.getByTestId('session-pill').getAttribute('data-status'), 'connecting');
    assert.equal(await row.getAttribute('data-stale'), '1');
    const asOf = app.getByTestId('orders-as-of');
    assert.equal(await asOf.getAttribute('data-why'), 'ls.connecting');
    assert.match(await asOf.getByTestId('orders-as-of-time').innerText(), /^as of \d\d:\d\d$/);
    assert.equal(await row.getByTestId('receipt-open').count(), 0, 'no receipt from what is kept');
    assert.equal(await row.getByTestId('receipt-wait').isDisabled(), true);
    assert.equal(await app.getByTestId('stage-active').locator('.count').getAttribute('data-stale'), '1');
    assert.equal(await app.getByTestId('orders-receive-month').isVisible(), false);
    assert.deepEqual(await auditUi(app), [], 'the lists as last read');
    await app.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
    await shot(app, '15d-orders-as-of');
  } finally {
    release();
  }
  // Read live: they replace what was kept, receipts offered again.
  await waitStatus(app, 'connected', 30000);
  await table.locator('tr[data-po="97520"]:not([data-stale])').getByTestId('receipt-open').waitFor({ timeout: 20000 });
  assert.equal(await app.getByTestId('orders-as-of').count(), 0);
  // Its full list read minutes ago and no PO left the lists: not read again as PO Boost connects, nor as Closed or a
  // Finance page opens (under 6 hours old): shown as last read, "as of" its time. Refresh reads it.
  await app.waitForFunction(() => { const s = window.__poBoost.service; return !s.receptionLoading && !s.closedPending && !s.closedLoading; }, null, { timeout: 20000 });
  assert.equal(pressed() - before, 0, 'not read again as PO Boost connects');
  await app.getByTestId('stage-closed').click();
  await table.locator('tr[data-po="97521"]').waitFor({ timeout: 20000 });
  assert.match(await app.getByTestId('closed-as-of').innerText(), /^as of \d\d:\d\d$/);
  assert.equal(await table.locator('tr[data-po="97521"]').getAttribute('data-stale'), '1');
  await app.getByTestId('nav-overview').click();
  await app.getByTestId('ov-coverage').waitFor({ timeout: 20000 });
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-closed').click();
  await table.locator('tr[data-po="97521"]').waitFor({ timeout: 20000 });
  assert.equal(pressed() - before, 0, 'Closed and the overview opened: not read again');
  await app.getByTestId('orders-refresh').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="talentia-table"] tr[data-po="97521"]')?.dataset.stale !== '1' && !window.__poBoost.service.closedLoading, null, { timeout: 30000 });
  assert.equal(pressed() - before, 1, 'Refresh: read');
  // The usual lists are read beside the full one: over too before they change below.
  await app.locator('[data-testid="orders-refresh"][aria-busy="false"]').waitFor({ timeout: 30000 });
  // A PO left the usual lists since: read again as PO Boost connects.
  await mock.setScenario({ orders: [
    { numeroEngagement: '97521', libelle: 'Licences - received in full, kept', statusEngagement: '3', valueSatut: 'Réceptionné', montantEngage: 1200, montantReception: 1200,
      dateEngagement: today, dateReception: today, receptionBy: 'jdoe' },
  ] });
  await app.getByTestId('stage-active').click();
  await app.evaluate(() => { window.__poBoost.service.connect(); });
  await app.waitForFunction(() => { const s = window.__poBoost.service; return s.state.status === 'connected' && !s.receptionLoading && !s.closedPending && !s.closedLoading; }, null, { timeout: 30000 });
  assert.equal(pressed() - before, 2, '97520 left the lists: read as PO Boost connects');
  // Hidden, then shown again with lists older than 10 minutes: read once.
  const reads = () => mock.state.requests.filter((r) => r.path.includes('criteresENGDE.action')).length;
  await app.evaluate(() => {
    window.__poBoost.service.ordersAt = Date.now() - 11 * 60e3;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const was = reads();
  await app.evaluate(() => {
    delete document.visibilityState;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await until(() => reads() > was, { timeout: 20000, what: 'the lists read as the tab shows again' });
  await app.waitForFunction(() => !window.__poBoost.service.receptionLoading && Date.now() - window.__poBoost.service.ordersAt < 60e3, null, { timeout: 20000 });
});

test('a long list (1.66): its first 100 rows drawn, more as it scrolls or all at once; search, selection and counts cover every PO; a row the pointer rests on read ahead without opening its view; a PO page opened again shows its lines at once', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  await mock.setScenario({ orders: Array.from({ length: 230 }, (_, i) => ({
    numeroEngagement: String(98000 + i), libelle: `Long list ${i}`, statusEngagement: '2', montantEngage: 100 + i, montantReception: 0,
  })) });
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await forgetChoices(app, ['orders.scope']);
  await app.getByTestId('scope-mine').click();
  await app.getByTestId('orders-refresh').click();
  const table = app.getByTestId('talentia-table');
  await app.waitForFunction(() => document.querySelector('[data-testid="talentia-table"]')?.dataset.rows === '230', null, { timeout: 30000 });
  const drawnRows = () => table.locator('tbody tr[data-key]').count();
  assert.equal(await drawnRows(), 100);
  assert.equal(await app.getByTestId('orders-more-text').innerText(), '100 of 230 POs shown');
  assert.match(await app.getByTestId('stage-active').locator('.count').innerText(), /^230/);
  // Search finds a PO not drawn yet.
  await app.getByTestId('orders-filter').fill('Long list 229');
  await table.locator('tr[data-po="98229"]').waitFor();
  await app.getByTestId('orders-filter').fill('');
  await app.waitForFunction(() => document.querySelectorAll('[data-testid="talentia-table"] tbody tr[data-key]').length === 100);
  // Every PO ticked, drawn or not.
  await app.getByTestId('select-all').check();
  await app.getByTestId('bulk-host').getByTestId('bulk-count').filter({ hasText: /230 ticked/ }).waitFor();
  await app.getByTestId('bulk-host').getByTestId('bulk-clear').click();
  // More as the list scrolls to its end; then all. Scrolled to in the page, in one step: the list is drawn again when what
  // was read is saved (its rows replaced, as many shown), which can be between finding this row and scrolling to it.
  await app.evaluate(() => document.querySelector('[data-testid="orders-more"]').scrollIntoView());
  await app.waitForFunction(() => document.querySelectorAll('[data-testid="talentia-table"] tbody tr[data-key]').length >= 200, null, { timeout: 10000 });
  assert.deepEqual(await auditUi(app), [], 'a long list');
  await shot(app, '15e-orders-long-list');
  // Then all at once: pressed in the page, as the list may draw its next rows (or the rest) under the pointer while it is
  // still scrolled to its end on a slower machine.
  await app.evaluate(() => document.querySelector('[data-testid="orders-show-all"]')?.click());
  await app.getByTestId('orders-more').waitFor({ state: 'detached' });
  assert.equal(await drawnRows(), 230);
  // Read ahead while the pointer rests on a row: its receipts ("Révision"), never its view (opening it moves the PO's
  // texts, README §7.8: only the user does).
  await app.evaluate(() => window.scrollTo(0, 0));
  // This PO's views only: the background owner scan opens other POs' views on its own.
  const id = await app.evaluate(() => window.__poBoost.service.orders.find((o) => o.number === '98005').id);
  const views = () => mock.state.requests.filter((r) => r.path.includes('initSaisie') && new URL(r.path, mock.url).searchParams.get('id') === String(id)).length;
  const viewsBefore = views();
  const row = table.locator('tr[data-po="98005"]');
  await row.hover();
  const kept = (kind) => app.evaluate(([k, po]) => {
    const s = window.__poBoost.service;
    return s.cachedDetail(k, s.orders.find((o) => o.number === po)) !== undefined;
  }, [kind, '98005']);
  await until(() => kept('history'), { what: 'its receipts read ahead' });
  await new Promise((resolve) => setTimeout(resolve, 1000));
  assert.deepEqual([views() - viewsBefore, await kept('lines')], [0, false], 'a hover alone never opens its view');
  // Its page opened: its view read (the user's decision); opened again, its lines show at once while Talentia's view of
  // it is read again (held here).
  const page = app.getByTestId('po-details');
  await row.getByTestId('po-open').click();
  await poTab(page, 'lines');
  await page.getByTestId('po-lines-table').waitFor({ timeout: 20000 });
  assert.ok(views() - viewsBefore >= 1, 'its page opened: its view read');
  await app.keyboard.press('Escape');
  await page.waitFor({ state: 'detached' });
  const release = mock.hold(({ path }) => path.includes('listaction'));
  try {
    await row.getByTestId('po-open').click();
    await poTab(page, 'lines');
    await page.getByTestId('po-lines-table').waitFor({ timeout: 5000 });
  } finally {
    release();
  }
  await app.keyboard.press('Escape');
  await page.waitFor({ state: 'detached' });
});

test('saved views (1.66): a view of the list saved under a name, pinned in the menu, opened as saved (the address says it), renamed and deleted; the list\'s choices remembered across sessions, until Reset filters', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  const table = app.getByTestId('talentia-table');
  await table.waitFor({ timeout: 20000 });
  await app.getByTestId('scope-all').click();
  await app.getByTestId('orders-filter').fill('Long list 2');
  await app.getByTestId('orders-views').click();
  await app.getByTestId('views-save').click();
  await app.getByTestId('prompt-input').fill('Long ones');
  await app.getByTestId('prompt-save').click();
  const link = app.getByTestId('nav-view').filter({ hasText: 'Long ones' });
  await link.waitFor();
  await app.waitForFunction(() => /[?&]view=v_/.test(location.hash));
  assert.equal(await link.getAttribute('aria-current'), 'true');
  // Changed: no longer that view.
  await app.getByTestId('orders-filter').fill('');
  await app.waitForFunction(() => !/view=/.test(location.hash));
  await app.getByTestId('scope-mine').click();
  // Other columns since: opening the view brings its own back, and stays that view while they are saved.
  await app.getByTestId('orders-columns').click();
  await app.getByTestId('columns-dialog').getByTestId('col-remaining').check();
  await app.getByTestId('columns-dialog').getByTestId('columns-done').click();
  await app.getByTestId('columns-dialog').waitFor({ state: 'detached' });
  // Opened from the menu: as saved.
  await link.click();
  await app.waitForFunction(() => document.querySelector('[data-testid="orders-filter"]')?.value === 'Long list 2', null, { timeout: 10000 });
  await app.waitForFunction(async () => (await chrome.storage.local.get('settings')).settings.columns == null, null, { timeout: 10000 });
  await app.waitForTimeout(300);
  assert.equal(await app.getByTestId('nav-view').filter({ hasText: 'Long ones' }).getAttribute('aria-current'), 'true', 'still that view once its columns are saved');
  assert.equal(await app.getByTestId('scope-all').getAttribute('aria-pressed'), 'true');
  assert.match(await app.evaluate(() => location.hash), /^#orders\?stage=active&view=v_/);
  // Its menu: the view shown ticked, saving and managing.
  await app.getByTestId('orders-views').click();
  assert.equal(await app.getByTestId('views-item').filter({ hasText: 'Long ones' }).count(), 1);
  await shot(app, '15f-orders-views-menu');
  await app.getByTestId('views-manage').click();
  const dialog = app.getByTestId('views-dialog');
  await dialog.waitFor();
  assert.deepEqual(await auditUi(app), [], 'saved views');
  await dialog.getByTestId('views-rename').click();
  await app.getByTestId('prompt-input').fill('Long POs');
  await app.getByTestId('prompt-save').click();
  await app.getByTestId('nav-view').filter({ hasText: 'Long POs' }).waitFor();
  await shot(app, '15g-orders-views-manage');
  await dialog.getByTestId('views-pin').uncheck();
  await app.getByTestId('nav-view').waitFor({ state: 'detached' });
  await dialog.getByTestId('views-delete').click();
  await app.getByTestId('confirm-ok').click();
  await dialog.getByTestId('views-empty').waitFor();
  await dialog.getByTestId('views-done').click();
  assert.equal((await app.evaluate(async () => (await chrome.storage.local.get('settings')).settings.savedViews || [])).length, 0);
  // Remembered across sessions: Everyone's, until Reset filters.
  await app.reload();
  await app.waitForSelector('[data-testid="session-pill"]');
  await app.getByTestId('stage-active').waitFor();
  assert.equal(await app.getByTestId('scope-all').getAttribute('aria-pressed'), 'true');
  await app.getByTestId('orders-reset-filters').click();
  assert.equal(await app.getByTestId('scope-mine').getAttribute('aria-pressed'), 'true');
  assert.equal(await app.getByTestId('orders-filter').inputValue(), '');
  assert.equal(await recalled(app, 'orders.scope'), null);
  await app.getByTestId('orders-reset-filters').waitFor({ state: 'hidden' });
});

test('shared notes on a PO: Talentia\'s texts, read on its page beside the user\'s own, each said for whom; added, changed and deleted for everyone after saying so; none for a PO in approval', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  await mock.setScenario({ orders: [
    { numeroEngagement: '97330', libelle: 'Data advisor - shared notes', statusEngagement: '2', montantEngage: 45000, montantReception: 0,
      texts: [{ name: 'Suivi du projet', text: 'Phase 2\nrecette des rapports le 01/02/2027', from: localDay(), at: Date.now() - 86400000 }],
      lines: [{ libelle: 'Advisor', quantite: 60, prixUnitaire: 750, montantHT: 45000, montantReceptionne: 0 }] },
    { numeroEngagement: '97331', libelle: 'In approval - no shared notes yet', statusEngagement: '8', montantEngage: 1000, montantReception: 0 },
  ] });
  const writes = () => mock.state.requests.filter((r) => /saveTextAttachment|deleteTextAttachment/.test(r.path)).length;
  const writesBefore = writes();
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('orders-refresh').click();
  const row = app.getByTestId('talentia-table').locator('tr[data-po="97330"]');
  await row.waitFor({ timeout: 20000 });
  await row.getByTestId('po-open').click();
  const page = app.getByTestId('po-details');
  // Its notes tab says one shared note once Talentia is read; the shared column says it is shared, for whom.
  await app.waitForFunction(() => document.querySelector('[data-testid="pd-tab-notes-count"]')?.dataset.shared === '1', null, { timeout: 20000 });
  assert.match(await page.getByTestId('pd-tab-notes').getAttribute('aria-label'), /1 shared note/);
  await poTab(page, 'notes');
  const shared = page.getByTestId('po-shared-notes');
  assert.equal(await shared.getByTestId('po-shared-badge').innerText(), 'Shared');
  assert.match(await shared.innerText(), /In Talentia: everyone who opens this PO reads them/);
  assert.equal(await page.getByTestId('po-notes').getByTestId('po-note-badge').innerText(), 'Only you');
  const items = shared.getByTestId('po-shared-note');
  assert.equal(await items.count(), 1);
  assert.equal(await items.first().getByTestId('po-shared-text').textContent(), 'Phase 2\nrecette des rapports le 01/02/2027', 'as written, line breaks kept');
  // Added: said shared before it is sent, sent once, listed newest first.
  await shared.getByTestId('po-shared-add').click();
  const editor = shared.getByTestId('po-shared-editor');
  assert.match(await editor.getByTestId('po-shared-warning').innerText(), /Shared: everyone who opens PO 97330 in Talentia or PO Boost will read it\. Write nothing personal or confidential\./);
  assert.equal(await editor.getByTestId('po-shared-save').innerText(), 'Share in Talentia');
  await editor.getByTestId('po-shared-save').click();
  assert.equal(await editor.getByTestId('po-shared-problem').innerText(), 'Give the note a title.');
  await editor.getByTestId('po-shared-title').fill('Contact');
  await editor.getByTestId('po-shared-input').fill('Ask Jane on Teams\nnot by e-mail');
  assert.deepEqual(await auditUi(app), [], 'a shared note being written');
  await shot(app, '79b-shared-note-editor');
  // Sending takes a few seconds: the button spins and says so, the note locked meanwhile.
  await mock.setScenario({ textWriteDelayMs: 1500 });
  await editor.getByTestId('po-shared-input').press('Control+Enter');
  const sending = editor.getByTestId('po-shared-save');
  await app.waitForFunction(() => document.querySelector('[data-testid="po-shared-save"]')?.getAttribute('aria-busy') === 'true', null, { timeout: 5000 });
  assert.equal(await sending.innerText(), 'Sharing in Talentia…');
  assert.match(await sending.getAttribute('class'), /\bbusy\b/);
  assert.equal(await editor.getByTestId('po-shared-input').getAttribute('readonly'), '');
  assert.equal(await editor.getByTestId('po-shared-cancel').isDisabled(), true);
  await shot(app, '79b2-shared-note-sending');
  await app.locator('.toasts .toast', { hasText: 'Note shared in Talentia on PO 97330' }).waitFor({ timeout: 20000 });
  await app.waitForFunction(() => document.querySelectorAll('[data-testid="po-shared-note"]').length === 2, null, { timeout: 20000 });
  assert.equal(writes() - writesBefore, 1, 'sent once');
  assert.deepEqual(mock.state.orders.find((o) => o.raw.numeroEngagement === '97330').texts.map((x) => [x.name, x.textAttachment]),
    [['Suivi du projet', 'Phase 2\nrecette des rapports le 01/02/2027'], ['Contact', 'Ask Jane on Teams\r\nnot by e-mail']]);
  assert.equal(await items.first().getByTestId('po-shared-title-text').innerText(), 'Contact', 'newest first');
  assert.equal(await page.getByTestId('pd-tab-notes-count').getAttribute('data-shared'), '2');
  assert.deepEqual(await auditUi(app), [], 'shared notes');
  await shot(app, '79c-shared-notes');
  // Changed for everyone.
  await items.first().getByTestId('po-shared-edit').click();
  await shared.getByTestId('po-shared-editor').getByTestId('po-shared-input').fill('Ask Jane on Teams');
  assert.equal(await shared.getByTestId('po-shared-save').innerText(), 'Save for everyone');
  await shared.getByTestId('po-shared-save').click();
  await app.locator('.toasts .toast', { hasText: 'Shared note of PO 97330 changed in Talentia, for everyone.' }).waitFor({ timeout: 20000 });
  await app.waitForFunction(() => document.querySelector('[data-testid="po-shared-note"] [data-testid="po-shared-text"]')?.textContent === 'Ask Jane on Teams', null, { timeout: 20000 });
  // Deleted for everyone, after asking.
  await items.first().getByTestId('po-shared-delete').click();
  const confirm = app.locator('.modal', { has: app.getByTestId('confirm-ok') });
  await confirm.waitFor();
  assert.match(await confirm.innerText(), /Delete this shared note for everyone\?[\s\S]*“Contact” is deleted from Talentia for PO 97330/);
  assert.equal(await confirm.getByTestId('confirm-ok').innerText(), 'Delete for everyone');
  await confirm.getByTestId('confirm-ok').click();
  const deleting = items.first().getByTestId('po-shared-delete');
  await app.waitForFunction(() => document.querySelector('[data-testid="po-shared-delete"][aria-busy="true"]'), null, { timeout: 5000 });
  assert.equal(await deleting.innerText(), 'Deleting from Talentia…');
  await app.locator('.toasts .toast', { hasText: 'Shared note deleted from PO 97330, for everyone.' }).waitFor({ timeout: 20000 });
  await mock.setScenario({ textWriteDelayMs: 0 });
  await app.waitForFunction(() => document.querySelectorAll('[data-testid="po-shared-note"]').length === 1, null, { timeout: 20000 });
  assert.equal(writes() - writesBefore, 3);
  await closeDialogs(app);
  // Opened again: the view PO Boost opened for its lines moved its texts to the view's own list, as Talentia does
  // (observed 2026-12-04); both lists are read, so the note is still there.
  assert.deepEqual(mock.state.orders.find((o) => o.raw.numeroEngagement === '97330').texts.map((x) => x.entityType), ['EngEngagementEnteteTravail']);
  await row.getByTestId('po-open').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="pd-tab-notes-count"]')?.dataset.shared === '1', null, { timeout: 20000 });
  await poTab(page, 'notes');
  await app.waitForFunction(() => !document.querySelector('[data-testid="po-shared-wait"]'), null, { timeout: 20000 });
  assert.deepEqual(await shared.getByTestId('po-shared-title-text').allInnerTexts(), ['Suivi du projet']);
  await closeDialogs(app);
  // In approval: Talentia's receipts list does not hold it, nothing asked; said why.
  await app.getByTestId('stage-approval').click();
  const waiting = app.getByTestId('talentia-table').locator('tr[data-po="97331"]');
  await waiting.waitFor({ timeout: 20000 });
  const textReads = mock.state.textReads || 0;
  await waiting.getByTestId('po-open').click();
  await poTab(page, 'notes');
  await page.getByTestId('po-shared-unavailable').waitFor();
  assert.match(await page.getByTestId('po-shared-unavailable').innerText(), /once this PO is approved/);
  assert.equal((mock.state.textReads || 0) - textReads, 0);
  await closeDialogs(app);
});

test('shared notes: a read ending behind leaves the note being written alone: a click on Save or Cancel under way counts, once, and the typing goes on', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  const order = () => mock.state.orders.find((o) => o.raw.numeroEngagement === '97330');
  const writes = () => mock.state.requests.filter((r) => /saveTextAttachment/.test(r.path)).length;
  const page = app.getByTestId('po-details');
  const shared = page.getByTestId('po-shared-notes');
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  // Its page opened again: the notes known, and read again behind until `release()`; another note came in Talentia meanwhile.
  const openReading = async (name) => {
    await closeDialogs(app);
    order().texts.push({ ...order().texts[0], id: order().texts[0].id + 5000 + order().texts.length, name });
    const release = mock.hold(({ fn }) => fn === 'ENRDE');
    await app.getByTestId('talentia-table').locator('tr[data-po="97330"]').getByTestId('po-open').click();
    await poTab(page, 'notes');
    await shared.getByTestId('po-shared-wait').waitFor();
    await shared.getByTestId('po-shared-add').click();
    await app.waitForFunction(() => document.activeElement?.dataset.testid === 'po-shared-title', null, { timeout: 5000 });
    return async () => {
      release();
      // Read: the tab's count says one more, the note come meanwhile.
      await app.waitForFunction((n) => document.querySelector('[data-testid="pd-tab-notes-count"]')?.dataset.shared === String(n), order().texts.length, { timeout: 20000 });
    };
  };
  const press = async (testId) => {
    await shared.getByTestId(testId).scrollIntoViewIfNeeded();
    const box = await shared.getByTestId(testId).boundingBox();
    await app.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await app.mouse.down();
  };
  const titles = () => shared.getByTestId('po-shared-title-text').allInnerTexts();

  // Typing: the text, the focus and the caret stay; the note read shows once the editor is closed.
  let ended = await openReading('Lu pendant la frappe');
  await shared.getByTestId('po-shared-title').fill('Draft');
  await shared.getByTestId('po-shared-input').pressSequentially('one three');
  for (let i = 0; i < 5; i += 1) await app.keyboard.press('ArrowLeft');
  await ended();
  assert.equal((await titles()).includes('Lu pendant la frappe'), false, 'the list waits for the editor');
  await app.keyboard.type('two ');
  assert.equal(await shared.getByTestId('po-shared-input').inputValue(), 'one two three');
  await shared.getByTestId('po-shared-cancel').click();
  assert.equal((await titles()).includes('Lu pendant la frappe'), true);

  ended = await openReading('Lu pendant l\'abandon');
  await press('po-shared-cancel');
  await ended();
  await app.mouse.up();
  await shared.getByTestId('po-shared-editor').waitFor({ state: 'detached', timeout: 3000 });

  ended = await openReading('Lu pendant le clic');
  await shared.getByTestId('po-shared-title').fill('Written meanwhile');
  await shared.getByTestId('po-shared-input').fill('Saved by one click');
  const before = writes();
  await press('po-shared-save');
  await ended();
  await app.mouse.up();
  await app.locator('.toasts .toast', { hasText: 'Note shared in Talentia on PO 97330' }).waitFor({ timeout: 20000 });
  assert.equal(writes() - before, 1);
  assert.equal(order().texts.filter((x) => x.name === 'Written meanwhile').length, 1);
  assert.deepEqual((await titles()).filter((x) => /Written|clic/.test(x)).sort(), ['Lu pendant le clic', 'Written meanwhile']);
  await closeDialogs(app);
});

test('shared notes: deleting another note leaves the note being written where it is: typing, the caret and a click under way are kept (1.100.1)', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  const { texts } = mock.state.orders.find((o) => o.raw.numeroEngagement === '97330');
  // Listed newest first: the two deleted ones below the note edited, so that it does not move under the pointer.
  for (const [i, name] of ['Removed second', 'Removed first', 'Kept in edit'].entries()) texts.push({ ...texts[0], id: texts[0].id + 9000 + i, name, textAttachment: name });
  const page = app.getByTestId('po-details');
  const shared = page.getByTestId('po-shared-notes');
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('talentia-table').locator('tr[data-po="97330"]').getByTestId('po-open').click();
  await poTab(page, 'notes');
  const item = (title) => shared.getByTestId('po-shared-note').filter({ has: app.getByTestId('po-shared-title-text').getByText(title, { exact: true }) });
  await item('Removed second').waitFor({ timeout: 20000 });
  await app.waitForFunction(() => !document.querySelector('[data-testid="po-shared-wait"]'), null, { timeout: 20000 });
  await item('Kept in edit').getByTestId('po-shared-edit').click();
  const input = shared.getByTestId('po-shared-input');
  await app.waitForFunction(() => document.activeElement?.dataset.testid === 'po-shared-input', null, { timeout: 5000 });
  await mock.setScenario({ textWriteDelayMs: 1500 });
  const remove = async (title) => {
    await item(title).getByTestId('po-shared-delete').click();
    await app.getByTestId('confirm-ok').click();
    await app.waitForFunction(() => document.querySelector('[data-testid="po-shared-delete"][aria-busy="true"]'), null, { timeout: 5000 });
  };

  // Its Save waits for the delete: neither the key nor a click starts one, and what is typed stays.
  await app.evaluate(() => {
    const service = window.__poBoost.service;
    const save = service.saveSharedNote;
    window.__saves = 0;
    service.saveSharedNote = (...args) => { window.__saves += 1; return save.apply(service, args); };
    window.__restoreSave = () => { service.saveSharedNote = save; };
  });
  const saveBtn = shared.getByTestId('po-shared-save');
  await remove('Removed first');
  await input.fill('one three');
  for (let i = 0; i < 5; i += 1) await app.keyboard.press('ArrowLeft');
  assert.equal(await saveBtn.isDisabled(), true);
  await app.keyboard.press('Control+Enter');
  await saveBtn.click({ force: true });
  assert.equal(await app.evaluate(() => window.__saves), 0);
  await item('Removed first').waitFor({ state: 'detached', timeout: 20000 });
  await until(async () => !(await saveBtn.isDisabled()), { what: 'Save offered again' });
  await app.evaluate(() => window.__restoreSave());
  await input.focus();
  await app.keyboard.type('two ');
  assert.equal(await input.inputValue(), 'one two three');

  await remove('Removed second');
  const cancel = shared.getByTestId('po-shared-cancel');
  await cancel.scrollIntoViewIfNeeded();
  const box = await cancel.boundingBox();
  await app.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await app.mouse.down();
  await item('Removed second').waitFor({ state: 'detached', timeout: 20000 });
  await app.mouse.up();
  await shared.getByTestId('po-shared-editor').waitFor({ state: 'detached', timeout: 3000 });
  assert.equal(await item('Kept in edit').count(), 1);
  await mock.setScenario({ textWriteDelayMs: 0 });
  await closeDialogs(app);
});

test('lists: a header sorts by its column one way then the other; approved POs say where this month\'s receipt stands, with what it means on hover', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  const today = localDay();
  const lastMonth = (() => {
    const d = new Date();
    d.setDate(0);
    return localDay(d);
  })();
  const nextYear = new Date().getFullYear() + 1;
  await mock.setScenario({ orders: [
    { numeroEngagement: '96101', libelle: 'Alpha - Data Engineer', statusEngagement: '2', montantEngage: 12000, montantReception: 2000, dateReception: lastMonth, receptionBy: 'jdoe' },
    { numeroEngagement: '96102', libelle: 'Bravo - SOC monitoring', statusEngagement: '2', montantEngage: 30000, montantReception: 5000, dateReception: today, receptionBy: 'jdoe' },
    { numeroEngagement: '96103', libelle: 'Charlie - Pentest', statusEngagement: '2', montantEngage: 8000, montantReception: 0, isBloque: true },
    { numeroEngagement: '96104', libelle: `Delta - Run Q1 ${nextYear}`, statusEngagement: '2', montantEngage: 20000, montantReception: 0 },
  ] });
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('orders-refresh').click();
  const table = app.getByTestId('talentia-table');
  await table.locator('tr[data-po="96104"]').waitFor({ timeout: 20000 });
  const order = () => table.locator('tbody tr').evaluateAll((rows) => rows.map((r) => r.dataset.po));
  const cell = (po) => table.locator(`tr[data-po="${po}"] [data-testid="lc"]`);

  // This month's receipt: to receive (green at first, then yellow, orange and red as the month ends: 1.57), received
  // (green), blocked (red), not started yet (quiet).
  // Due by the month's last day, or the 15th in the fiscal year's last month (December by default, 1.58).
  const dueDay = receiptDueDay(today.slice(0, 7));
  const daysLeft = daysLeftUntil(today, dueDay);
  const level = daysLeft < 1 ? 'overdue' : alertLevel(daysLeft);
  const dueTone = { calm: 'ok', prepare: 'caution', soon: 'warn', urgent: 'bad', overdue: 'bad' }[level];
  assert.deepEqual(await Promise.all(['96101', '96102', '96103', '96104'].map(async (po) => [await cell(po).getAttribute('data-month'), await cell(po).getAttribute('data-tone')])),
    [['due', dueTone], ['received', 'ok'], ['blocked', 'bad'], ['notStarted', 'muted']]);
  assert.match(await cell('96101').locator('.lc-text').innerText(), /^To receive · \w+$/);
  assert.equal(await cell('96101').getByTestId('lc-badge').count(), level === 'calm' ? 0 : 1, 'the days left in a badge of their own, from yellow on');
  // On the day it is due: the hours left until its end (23:59, Paris time), then the minutes (1.54).
  const left = dayTimeLeft(dueDay);
  if (level !== 'calm') {
    assert.match(await cell('96101').getByTestId('lc-badge').innerText(), level === 'overdue' ? /^overdue · due \d+ \w+$/ : !left ? /^\d+ days? left$/
      : left.unit === 'hours' ? /^\d+ hours? left$/ : /^\d+ minutes? left$/);
  }
  // Receive: its truck alone, filled when this month's receipt is due.
  const receiveOf = (po) => table.locator(`tr[data-po="${po}"]`).getByTestId('receipt-open');
  assert.deepEqual([await receiveOf('96101').evaluate((b) => b.classList.contains('primary')), await receiveOf('96102').evaluate((b) => b.classList.contains('primary'))], [true, false]);
  assert.equal((await receiveOf('96101').innerText()).trim(), '', 'no label: its name on hover');
  assert.match(await cell('96101').getAttribute('data-tip'), /[Nn]othing received yet for \w+[\s\S]*€2,000\.00 of €12,000\.00/);
  assert.match(await cell('96101').getAttribute('data-tip-meta'), /^Last receipt on/);
  assert.match(await cell('96102').getAttribute('data-tip'), /^Received for \w+\. Finance books it around \d+ \w+\. €[\d,.]+ of €[\d,.]+ received so far\.$/);
  assert.match(await cell('96102').getAttribute('data-tip-meta'), /^Last receipt on .*, by (jdoe|John DOE)\.$/);
  assert.match(await cell('96103').getAttribute('data-tip'), /blocked/);
  assert.match(await cell('96101').locator('.sr-only').textContent(), /[Nn]othing received yet/, 'screen readers get it with the cell');
  assert.equal(await app.getByTestId('quick-due').locator('.n').innerText(), '1', 'one receipt due this month');
  assert.match(await cell('96102').getByTestId('lc-last').innerText(), /^Last: \d+ \w+ · (jdoe|John DOE)$/, 'short: no year this year');
  assert.match(await cell('96102').getByTestId('lc-last').getAttribute('title'), /^Last receipt .* · (jdoe|John DOE)$/);
  // The pointer on this month's receipt: what it means, and nothing of the approval it is past.
  await cell('96101').hover();
  const tip = app.getByTestId('tooltip');
  await tip.waitFor({ state: 'visible', timeout: 5000 });
  // Laid out (1.61): the state as its title, then what it means.
  assert.match(await tip.locator('.tooltip-title').innerText(), /^To receive · \w+/);
  // (Past the fiscal year's last month's deadline, from the 16th of December: Nothing received yet …, its receipts were due.)
  assert.match(await tip.locator('.tooltip-body').innerText(), level === 'overdue' ? /^Nothing received yet .*were due/ : /^Approved and running: nothing received yet/);
  assert.doesNotMatch(await tip.innerText(), /In Talentia: done|Approval/);
  await shot(app, '80-orders-this-month');
  await app.mouse.move(5, 5);
  await tip.waitFor({ state: 'hidden', timeout: 5000 });

  // Sorting: by amount, largest first, then the other way; by description A to Z; the header says how.
  await app.getByTestId('sort-amount').click();
  assert.deepEqual(await order(), ['96102', '96104', '96101', '96103']);
  assert.equal(await table.locator('th', { has: app.getByTestId('sort-amount') }).getAttribute('aria-sort'), 'descending');
  await app.getByTestId('sort-amount').click();
  assert.deepEqual(await order(), ['96103', '96101', '96104', '96102']);
  assert.equal(await app.getByTestId('sort-amount').getAttribute('data-dir'), 'asc');
  assert.equal(await app.evaluate(() => document.activeElement?.dataset.testid), 'sort-amount', 'the focus stays on the header');
  await app.keyboard.press('Shift+Tab');
  await app.getByTestId('sort-description').focus();
  await app.keyboard.press('Enter');
  assert.deepEqual(await order(), ['96101', '96102', '96103', '96104']);
  assert.equal(await table.locator('th[aria-sort]').count(), 1, 'one column says how the list is sorted');
  // By this month's receipt: what needs one first, received this month after, not started last.
  await app.getByTestId('sort-month').click();
  assert.deepEqual(await order(), ['96103', '96101', '96102', '96104']);
  assert.deepEqual(await auditUi(app), [], 'sortable headers');
  await shot(app, '81-orders-sorted');
  // Kept for this tab: another page, then back (on the same stage).
  await app.getByTestId('nav-home').click();
  await app.getByTestId('home-tiles').waitFor();
  await app.getByTestId('nav-orders').click();
  await table.locator('tr[data-po="96104"]').waitFor({ timeout: 20000 });
  assert.deepEqual(await order(), ['96103', '96101', '96102', '96104']);
  await app.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('sort.')).forEach((k) => sessionStorage.removeItem(k)));
});

test('columns: each stage shows the columns chosen, in the order chosen, each sortable; kept after a reload and in exports; back to the usual ones', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  const today = localDay();
  await mock.setScenario({ orders: [
    { numeroEngagement: '96151', libelle: 'Alpha', statusEngagement: '2', montantEngage: 12000, montantReception: 2000, dateReception: today, receptionBy: 'zoe', createdBy: 'JDOE' },
    { numeroEngagement: '96152', libelle: 'Bravo', statusEngagement: '2', montantEngage: 30000, montantReception: 5000, dateReception: today, receptionBy: 'adam', createdBy: 'JDOE' },
  ] });
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('orders-refresh').click();
  const table = app.getByTestId('talentia-table');
  await table.locator('tr[data-po="96152"]').waitFor({ timeout: 20000 });
  const headers = () => table.locator('thead .th-sort > span:first-child').evaluateAll((els) => els.map((el) => el.textContent.trim()));
  assert.deepEqual(await headers(), ['PO', 'Description', 'Supplier', 'Amount', 'Received', 'This month']);
  await app.getByTestId('orders-columns').click();
  const dialog = app.getByTestId('columns-dialog');
  await dialog.waitFor();
  assert.equal(await dialog.getByTestId('col-month').isDisabled(), true, 'where the PO stands: always shown');
  await dialog.getByTestId('col-lastReceiptBy').check();
  await dialog.getByTestId('col-remaining').check();
  await dialog.getByTestId('col-received').uncheck();
  await dialog.getByTestId('col-up-lastReceiptBy').click();
  await dialog.getByTestId('col-up-lastReceiptBy').click();
  assert.deepEqual(await auditUi(app), [], 'columns dialog');
  await shot(app, '82-columns');
  await dialog.getByTestId('columns-done').click();
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(await headers(), ['PO', 'Description', 'Supplier', 'Last receipt by', 'Amount', 'This month', 'Still to receive']);
  assert.match(await table.locator('tr[data-po="96152"]').innerText(), /(adam|Paul ADAM)[\s\S]*€25,000\.00/);
  // A chosen column sorts like the others.
  await app.getByTestId('sort-lastReceiptBy').click();
  assert.deepEqual(await table.locator('tbody tr').evaluateAll((rows) => rows.map((r) => r.dataset.po)), ['96152', '96151']);
  // Kept after a reload; another stage keeps its own.
  await app.reload();
  await app.waitForSelector('[data-testid="session-pill"]');
  await waitStatus(app, 'connected', 30000);
  await table.locator('tr[data-po="96152"]').waitFor({ timeout: 20000 });
  assert.deepEqual(await headers(), ['PO', 'Description', 'Supplier', 'Last receipt by', 'Amount', 'This month', 'Still to receive']);
  // Export saves the list as shown: its columns, in their order (the dialog's first choice until another is made).
  const [csv] = await downloadsOf(app, async () => {
    await app.getByTestId('orders-export').click();
    assert.equal(await app.getByTestId('xc-use-shown').isChecked(), true);
    await app.getByTestId('xc-csv').click();
  });
  await app.getByTestId('orders-export-dialog').waitFor({ state: 'detached' });
  assert.match(await readFile(await csv.path(), 'utf8'), /^\uFEFFPO,Description,Supplier,Last receipt by,Last receipt by \(name\),Amount,This month,Still to receive,Manual receipt\r\n96152,Bravo,NORTHWIND IT,adam,(Paul ADAM)?,/,
    'a login\'s column, its name beside it (1.66)');
  // In approval, its own columns: what it offers (days waiting, who it waits for), not what Active shows.
  await app.getByTestId('stage-approval').click();
  await app.getByTestId('orders-columns').click();
  await dialog.getByTestId('col-approval').waitFor();
  assert.equal(await dialog.getByTestId('col-lastReceiptBy').count(), 0, 'not offered in approval');
  assert.deepEqual([await dialog.getByTestId('col-waiting').isChecked(), await dialog.getByTestId('col-approval').isChecked()], [false, true]);
  await dialog.getByTestId('columns-done').click();
  // Back to the usual ones.
  await app.getByTestId('stage-active').click();
  await app.getByTestId('orders-columns').click();
  await dialog.getByTestId('columns-reset').click();
  await dialog.getByTestId('columns-done').click();
  assert.deepEqual(await headers(), ['PO', 'Description', 'Supplier', 'Amount', 'Received', 'This month']);
  assert.equal((await storage(app, ['settings'])).settings.columns, null);
  await app.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('sort.')).forEach((k) => sessionStorage.removeItem(k)));
});

test('export: the columns shown, or columns of the user\'s choice in the order ticked; kept per stage for the next export, after a reload; the ticked POs too', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  const today = localDay();
  await mock.setScenario({ orders: [
    { numeroEngagement: '96161', libelle: 'Alpha', statusEngagement: '2', montantEngage: 12000, montantReception: 2000, dateReception: today, receptionBy: 'zoe', createdBy: 'JDOE' },
    { numeroEngagement: '96162', libelle: 'Bravo', statusEngagement: '2', montantEngage: 30000, montantReception: 5000, dateReception: today, receptionBy: 'adam', createdBy: 'JDOE' },
  ] });
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('orders-refresh').click();
  const table = app.getByTestId('talentia-table');
  await table.locator('tr[data-po="96162"]').waitFor({ timeout: 20000 });
  await table.locator('tr[data-po="96161"]').waitFor();
  const dialog = app.getByTestId('orders-export-dialog');
  const positions = () => dialog.locator('.cols-item.on').evaluateAll((els) => els.map((el) => `${el.querySelector('.xc-pos').textContent}.${el.dataset.col}`));
  await app.getByTestId('orders-export').click();
  await dialog.waitFor();
  assert.match(await dialog.getByTestId('xc-lead').innerText(), /^2 POs, as the list shows them/);
  assert.equal(await dialog.getByTestId('xc-use-shown').isChecked(), true);
  assert.equal(await dialog.getByTestId('xc-text-shown').innerText(), 'As the list shows them: PO, Description, Supplier, Amount, Received, This month, Manual receipt.');
  assert.equal(await dialog.getByTestId('xc-picker').isVisible(), false);
  // Columns of my choice: starting from the columns shown, then ticked one by one in the order wanted, one moved.
  await dialog.getByTestId('xc-use-chosen').check();
  await dialog.getByTestId('xc-picker').waitFor();
  assert.equal(await dialog.getByTestId('xc-count').innerText(), '6 columns');
  await dialog.getByTestId('xc-clear').click();
  assert.equal(await dialog.getByTestId('xc-hint').innerText(), 'Tick at least one column.');
  assert.equal(await dialog.getByTestId('xc-xlsx').isDisabled(), true);
  for (const id of ['createdBy', 'number', 'remaining', 'lastReceiptBy']) await dialog.getByTestId(`xc-col-${id}`).check();
  await dialog.getByTestId('xc-up-remaining').click();
  assert.deepEqual(await positions(), ['1.createdBy', '2.remaining', '3.number', '4.lastReceiptBy']);
  assert.equal(await dialog.getByTestId('xc-up-createdBy').isDisabled(), true);
  assert.equal(await dialog.getByTestId('xc-hint').isVisible(), false);
  assert.deepEqual(await auditUi(app), [], 'export dialog');
  await shot(app, '83-export-columns');
  const [csv] = await downloadsOf(app, () => dialog.getByTestId('xc-csv').click());
  // A login's column, its name beside it once known (1.66, lib/people.js).
  const line = { 96161: 'JDOE,[^,\\r\\n]*,10000\\.00,96161,zoe,[^,\\r\\n]*', 96162: 'JDOE,[^,\\r\\n]*,25000\\.00,96162,adam,[^,\\r\\n]*' };
  const head = '\\uFEFFCreated by,Created by \\(name\\),Still to receive,PO,Last receipt by,Last receipt by \\(name\\)\\r\\n';
  const listed = await table.locator('tbody tr[data-po]').evaluateAll((rows) => rows.map((r) => r.dataset.po));
  assert.match(await readFile(await csv.path(), 'utf8'), new RegExp(`^${head}${listed.map((po) => `${line[po]}\\r\\n`).join('')}$`), 'in the list\'s order');
  await dialog.waitFor({ state: 'detached' });
  // Kept for the next export, even after a reload: it opens on them.
  assert.deepEqual((await storage(app, ['settings'])).settings.exportColumns, { active: { ids: ['createdBy', 'remaining', 'number', 'lastReceiptBy'], use: 'chosen' } });
  await app.reload();
  await app.waitForSelector('[data-testid="session-pill"]');
  await waitStatus(app, 'connected', 30000);
  await table.locator('tr[data-po="96162"]').waitFor({ timeout: 20000 });
  await app.getByTestId('orders-export').click();
  assert.equal(await dialog.getByTestId('xc-use-chosen').isChecked(), true);
  assert.equal(await dialog.getByTestId('xc-text-chosen').innerText(), 'Created by, Still to receive, PO, Last receipt by');
  assert.deepEqual(await positions(), ['1.createdBy', '2.remaining', '3.number', '4.lastReceiptBy']);
  await dialog.getByTestId('xc-cancel').click();
  // Another stage keeps its own.
  await app.getByTestId('stage-all').click();
  await table.locator('tr[data-po="96162"]').waitFor({ timeout: 20000 });
  await app.getByTestId('orders-export').click();
  assert.equal(await dialog.getByTestId('xc-use-shown').isChecked(), true);
  assert.equal(await dialog.getByTestId('xc-text-chosen').innerText(), 'Pick which columns, in which order. Kept for the next export.');
  await dialog.getByTestId('xc-cancel').click();
  // The POs ticked: the same choice.
  await app.getByTestId('stage-active').click();
  await table.locator('tr[data-po="96161"]').getByTestId('select-row').click();
  await app.getByTestId('bulk-export').click();
  await dialog.waitFor();
  assert.match(await dialog.locator('h2').innerText(), /Export the ticked POs/);
  assert.equal(await dialog.getByTestId('xc-lead').innerText(), '1 ticked PO.');
  const [ticked] = await downloadsOf(app, () => dialog.getByTestId('xc-csv').click());
  assert.match(ticked.suggestedFilename(), / - selection_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.csv$/);
  assert.match(await readFile(await ticked.path(), 'utf8'), new RegExp(`^${head}${line[96161]}\\r\\n$`));
  await app.getByTestId('bulk-clear').click();
  // Forgotten once none is ticked: the columns shown again.
  await app.getByTestId('orders-export').click();
  await dialog.getByTestId('xc-clear').click();
  await dialog.getByTestId('xc-use-shown').check();
  await dialog.getByTestId('xc-cancel').click();
  await waitUntil(app, () => chrome.storage.local.get('settings').then(({ settings }) => settings?.exportColumns === null));
  assert.equal((await storage(app, ['settings'])).settings.exportColumns, null);
});

test('Finance overview: ordered, received and still to receive by month, supplier and department; a PO received in full since stays counted; it only reads', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  const today = localDay();
  const po = (n, extra) => ({
    numeroEngagement: n, libelle: `Finance ${n}`, statusEngagement: '2', dateEngagement: today, fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'NORTHWIND IT',
    fkCodeService: 'TEST-ENTITY', montantReception: 0, montantFacture: '0', ...extra,
  });
  const orders = (done) => [
    po('96401', { montantEngage: 10000, montantReception: 4000, montantFacture: '1000', dateReception: today, receptionBy: 'jdoe' }),
    po('96402', { montantEngage: 6000, fkFournisseur: 'SUP-TEST-5', raisonSocialeTiers: 'CONTOSO', fkCodeService: 'IT_INFRA', isBloque: 'true' }),
    po('96403', { montantEngage: 3000, statusEngagement: '8' }),
    ...(done ? [] : [po('96404', { montantEngage: 2000, montantReception: 500, dateReception: today, receptionBy: 'jdoe' })]),
  ];
  const from = mock.state.requests.length;
  // Only these POs: the ledger forgets those of the tests before.
  await forgetLedger(app);
  await mock.setScenario({ orders: orders(false) });
  await app.getByTestId('nav-overview').click();
  // Nothing counted yet: it says how it will be.
  await app.getByTestId('ov-empty').waitFor({ timeout: 20000 });
  await app.getByTestId('ov-scope-mine').click();
  await app.getByTestId('ov-refresh').click();
  const kpi = (id) => app.getByTestId(`ov-kpi-${id}`).getAttribute('data-value');
  const kpis = async () => Object.fromEntries(await Promise.all(['ordered', 'received', 'toReceive', 'approval', 'invoiced', 'notInvoiced'].map(async (id) => [id, Number(await kpi(id))])));
  await waitUntil(app, () => document.querySelector('[data-testid="ov-kpi-ordered"]')?.dataset.value === '18000');
  assert.deepEqual(await kpis(), { ordered: 18000, received: 4500, toReceive: 13500, approval: 3000, invoiced: 1000, notInvoiced: 3500 });
  assert.match(await app.getByTestId('ov-kpi-ordered').innerText(), /€18,000\s+Ordered\s+3 approved POs/);
  // Received in full since: Talentia's receipts list no longer shows 96404; it stays ordered, now received in full.
  await mock.setScenario({ orders: orders(true) });
  await app.getByTestId('ov-refresh').click();
  await waitUntil(app, () => document.querySelector('[data-testid="ov-kpi-received"]')?.dataset.value === '6000');
  assert.deepEqual(await kpis(), { ordered: 18000, received: 6000, toReceive: 12000, approval: 3000, invoiced: 1000, notInvoiced: 3000 });
  assert.match(await app.getByTestId('ov-coverage').innerText(), /1 PO left Talentia's receipts list partly received: it counts as received in full \(€1,500\.00 more\)/);
  // By supplier and by department, largest first; the blocked PO to watch; the month's column says what it holds.
  assert.deepEqual(await app.getByTestId('ov-supplier').evaluateAll((rows) => rows.map((r) => [r.querySelector('.hb-label').textContent, r.querySelector('.hb-value').textContent])),
    [['NORTHWIND IT', '€15,000'], ['CONTOSO', '€6,000']]);
  await pickFrom(app.getByTestId('ov-dim'), 'department');
  assert.deepEqual(await app.getByTestId('ov-group').evaluateAll((rows) => rows.map((r) => r.dataset.key)), ['TEST-ENTITY', 'IT_INFRA']);
  assert.equal(await app.getByTestId('ov-watch-blocked').getAttribute('data-count'), '1');
  assert.equal(await app.getByTestId('ov-watch-blocked').getByTestId('ov-watch-row').getAttribute('data-po'), '96402');
  // Columns are drawn once the chart's width is known, a frame after the page.
  await app.getByTestId('chart-col').nth(11).waitFor();
  assert.equal(await app.getByTestId('chart-col').count(), 12, 'one column a month of the fiscal year');
  await app.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  await app.locator(`[data-testid="chart-col"][data-key="${today.slice(0, 7)}"] .ch-part`).last().hover();
  const tip = app.getByTestId('tooltip');
  await tip.waitFor({ state: 'visible', timeout: 5000 });
  assert.match(await tip.innerText(), /Received: €6,000\.00[\s\S]*Total: €21,000\.00 \(4 POs\)$/);
  await app.mouse.move(5, 5);
  assert.deepEqual(await auditUi(app), [], 'Finance overview');
  await shot(app, '82-overview');
  // The fiscal year can start in another month (Settings & help, Finance).
  await openSettings(app, 'receipts');
  await pickFrom(app.getByTestId('pref-fy-start'), '4');
  await app.getByTestId('nav-overview').click();
  assert.match((await optionsOf(app.getByTestId('ov-period'))).find((o) => o.value === 'fy').text, /\(\d{4}\/\d{2}\)/);
  await openSettings(app, 'receipts');
  await pickFrom(app.getByTestId('pref-fy-start'), '1');
  // Turned off (Settings & help, Interface): no Overview in the menu; with Spend analysis, supplier pages, department
  // scorecards (1.66), Budgets and Reports off too, no Finance section in the menu nor Finance tab.
  await openSettings(app, 'features');
  const FINANCE = ['overview', 'analysis', 'suppliers', 'departments', 'budgets', 'reports'];
  assert.deepEqual(await app.locator('.feature-group[data-group="finance"] .feature-opt').evaluateAll((els) => els.map((e) => e.dataset.feature)), FINANCE,
    'the Finance features together');
  await app.getByTestId('feature-overview').uncheck();
  await app.getByTestId('nav-overview').waitFor({ state: 'detached' });
  assert.equal(await app.getByTestId('settings-tab-finance').count(), 1, 'Spend analysis still uses it');
  await app.getByTestId('feature-analysis').uncheck();
  await app.getByTestId('nav-analysis').waitFor({ state: 'detached' });
  assert.equal(await app.getByTestId('settings-tab-finance').count(), 1, 'Budgets still uses it');
  await app.getByTestId('feature-budgets').uncheck();
  await app.getByTestId('feature-reports').uncheck();
  await app.getByTestId('nav-reports').waitFor({ state: 'detached' });
  assert.equal(await app.getByTestId('settings-tab-finance').count(), 1, 'the department scorecards still use it');
  assert.equal(await app.locator('#nav [data-group="finance"]').count(), 1, 'Departments still in it');
  await app.getByTestId('feature-departments').uncheck();
  await app.getByTestId('nav-departments').waitFor({ state: 'detached' });
  assert.equal(await app.locator('#nav [data-group="finance"]').count(), 0, 'no Finance section left: supplier pages are reached by links');
  assert.equal(await app.getByTestId('settings-tab-finance').count(), 1, 'supplier pages still use it');
  await app.getByTestId('feature-suppliers').uncheck();
  await app.getByTestId('settings-tab-finance').waitFor({ state: 'detached' });
  for (const id of FINANCE) await app.getByTestId(`feature-${id}`).check();
  await app.getByTestId('nav-overview').waitFor();
  await app.getByTestId('nav-departments').waitFor();
  await app.getByTestId('settings-tab-finance').waitFor();
  const writes = mock.state.requests.slice(from).filter((r) => /table(ENRDE)?\.action|createEntete|receptionAnnulation|ligneEng\/updates/.test(r.path));
  assert.deepEqual(writes.map((r) => r.path), [], 'the overview only reads');
});

test('Finance pages count Talentia\'s full list: a PO received in full PO Boost never saw open counts once it is read, as the figures say; a status filter narrows the overview, the analysis and the reports', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  const today = localDay();
  const po = (n, extra) => ({
    numeroEngagement: n, libelle: `Tous ${n}`, statusEngagement: '2', dateEngagement: today, fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'NORTHWIND IT',
    fkCodeService: 'TEST-ENTITY', montantReception: 0, montantFacture: '0', ...extra,
  });
  await mock.setScenario({ orders: [
    po('96901', { montantEngage: 10000, montantReception: 4000, dateReception: today, receptionBy: 'jdoe' }),
    // Received in full before PO Boost saw it: in Talentia's full list only.
    po('96902', { statusEngagement: '3', valueSatut: 'Réceptionné', montantEngage: 5000, montantReception: 5000, dateReception: today, receptionBy: 'jdoe' }),
    po('96903', { montantEngage: 3000, statusEngagement: '8' }),
  ] });
  const from = mock.state.requests.length;
  await forgetChoices(app, ['overview.state', 'analysis.state', 'reports.state']);
  // Nothing counted yet, Talentia's full list not read: it is read as the overview opens (held here, to see it said).
  await forgetLedger(app);
  await forgetKeptLists(app);
  await app.evaluate(() => { window.__poBoost.service.closedOrders = null; });
  const release = mock.hold(({ fn }) => fn === 'ENRDE');
  try {
    await app.getByTestId('nav-overview').click();
    await app.getByTestId('ov-empty').getByTestId('full-list-reading').waitFor({ timeout: 20000 });
    assert.match(await app.getByTestId('ov-empty').innerText(), /Reading Talentia's full list…/);
  } finally {
    release();
  }
  await app.getByTestId('ov-scope-mine').click();
  const kpi = (id) => app.getByTestId(`ov-kpi-${id}`).getAttribute('data-value');
  const kpis = async () => Object.fromEntries(await Promise.all(['ordered', 'received', 'toReceive', 'approval'].map(async (id) => [id, Number(await kpi(id))])));
  await waitUntil(app, () => document.querySelector('[data-testid="ov-kpi-received"]')?.dataset.value === '5000');
  assert.deepEqual(await kpis(), { ordered: 5000, received: 5000, toReceive: 0, approval: 0 });
  const coverage = app.getByTestId('ov-coverage');
  assert.match(await coverage.getByTestId('full-list-at').innerText(), /^Includes every PO Talentia lists you, received in full and closed ones too \(its full list, read .+\)\.$/);
  assert.equal(await coverage.getByTestId('full-list-reading').count(), 0);
  // Its usual lists read too (Refresh: both): every PO counted.
  await app.getByTestId('ov-refresh').click();
  await waitUntil(app, () => document.querySelector('[data-testid="ov-kpi-ordered"]')?.dataset.value === '15000');
  assert.deepEqual(await kpis(), { ordered: 15000, received: 9000, toReceive: 6000, approval: 3000 });
  // The status filter: the figures of the POs in one state; Spend analysis opened from here keeps it.
  const state = app.getByTestId('ov-state');
  assert.equal(await state.getAttribute('data-value'), 'all');
  assert.deepEqual((await optionsOf(state)).map((o) => o.text), ['All statuses', 'Being entered', 'Awaiting approval', 'Approved, to receive', 'Received or closed']);
  await pickFrom(state, 'completed');
  await waitUntil(app, () => document.querySelector('[data-testid="ov-kpi-ordered"]')?.dataset.value === '5000');
  assert.deepEqual(await kpis(), { ordered: 5000, received: 5000, toReceive: 0, approval: 0 });
  assert.match(await coverage.innerText(), /Status: only the POs “Received or closed”\./);
  await pickFrom(state, 'open');
  await waitUntil(app, () => document.querySelector('[data-testid="ov-kpi-ordered"]')?.dataset.value === '10000');
  assert.deepEqual(await kpis(), { ordered: 10000, received: 4000, toReceive: 6000, approval: 0 });
  assert.match(await app.getByTestId('ov-analyse-months').getAttribute('href'), /[?&]state=open(&|$)/);
  assert.equal(await recalled(app, 'overview.state'), 'open');
  assert.deepEqual(await auditUi(app), [], 'Finance overview, its status filter');
  await shot(app, '82b-overview-full-list');
  await pickFrom(state, 'all');
  await waitUntil(app, () => document.querySelector('[data-testid="ov-kpi-ordered"]')?.dataset.value === '15000');
  // Spend analysis: the same filter, in its address unless every status.
  await app.getByTestId('nav-analysis').click();
  await app.getByTestId('ana-scope-mine').click();
  await pickFrom(app.getByTestId('ana-period'), 'fy');
  const totals = () => app.getByTestId('ana-totals').locator('td').first().innerText();
  await app.getByTestId('ana-table').waitFor({ timeout: 20000 });
  assert.equal(await totals(), '3');
  await pickFrom(app.getByTestId('ana-state'), 'completed');
  await waitUntil(app, () => document.querySelector('[data-testid="ana-totals"] td')?.textContent === '1');
  assert.match(await app.evaluate(() => location.hash), /[?&]state=completed(&|$)/);
  assert.match(await app.getByTestId('ana-coverage').innerText(), /Includes every PO Talentia lists you/);
  assert.deepEqual(await auditUi(app), [], 'Spend analysis, its status filter');
  await pickFrom(app.getByTestId('ana-state'), 'all');
  await waitUntil(app, () => document.querySelector('[data-testid="ana-totals"] td')?.textContent === '3');
  assert.doesNotMatch(await app.evaluate(() => location.hash), /state=/);
  // Reports: each report of the POs in that state.
  await app.getByTestId('nav-reports').click();
  const page = app.getByTestId('reports');
  await page.getByTestId('rp-scope-mine').click();
  await pickFrom(page.getByTestId('rp-period'), 'fy');
  await page.getByTestId('rp-pos').waitFor({ timeout: 20000 });
  const count = (id) => page.getByTestId(`rp-${id}`).getAttribute('data-count');
  assert.deepEqual(await Promise.all(['pos', 'open', 'approval'].map(count)), ['3', '1', '1']);
  await pickFrom(page.getByTestId('rp-state'), 'completed');
  await waitUntil(app, () => document.querySelector('[data-testid="rp-pos"]')?.dataset.count === '1');
  assert.deepEqual(await Promise.all(['pos', 'open', 'approval'].map(count)), ['1', '0', '0']);
  assert.match(await page.getByTestId('rp-coverage').innerText(), /Includes every PO Talentia lists you, received in full and closed ones too[\s\S]*Status: only the POs “Received or closed”\./);
  assert.deepEqual(await auditUi(app), [], 'Reports, its status filter');
  await pickFrom(page.getByTestId('rp-state'), 'all');
  await waitUntil(app, () => document.querySelector('[data-testid="rp-pos"]')?.dataset.count === '3');
  const writes = mock.state.requests.slice(from).filter((r) => /table(ENRDE)?\.action|createEntete|receptionAnnulation|ligneEng\/updates/.test(r.path));
  assert.deepEqual(writes.map((r) => r.path), [], 'they only read');
});

test('Spend analysis: the POs grouped and split as chosen, a group opening its POs; the address keeps the view; a PO\'s menu and the overview lead there', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  const today = localDay();
  const po = (n, extra) => ({
    numeroEngagement: n, libelle: `Spend ${n}`, statusEngagement: '2', dateEngagement: today, fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'NORTHWIND IT',
    fkCodeService: 'TEST-ENTITY', montantReception: 0, montantFacture: '0', ...extra,
  });
  await forgetLedger(app);
  await mock.setScenario({ orders: [
    po('96501', { montantEngage: 10000, montantReception: 4000 }),
    po('96502', { montantEngage: 6000, fkFournisseur: 'SUP-TEST-5', raisonSocialeTiers: 'CONTOSO', fkCodeService: 'IT_INFRA' }),
    po('96503', { montantEngage: 3000, statusEngagement: '8' }),
  ] });
  await app.getByTestId('nav-analysis').click();
  await app.getByTestId('ana-empty').waitFor({ timeout: 20000 });
  await app.getByTestId('ana-scope-all').click();
  await app.getByTestId('ana-refresh').click();
  const table = app.getByTestId('ana-table');
  await table.waitFor({ timeout: 20000 });
  const rows = () => table.getByTestId('ana-row').evaluateAll((trs) => trs.map((tr) => [tr.dataset.key, tr.querySelector('[data-testid="ana-total"]').textContent]));
  // By supplier, what each one's amount is made of: largest first, with the whole.
  await pickFrom(app.getByTestId('ana-by'), 'supplier');
  await pickFrom(app.getByTestId('ana-split'), 'parts');
  await waitUntil(app, () => document.querySelectorAll('[data-testid="ana-row"]').length === 2);
  assert.deepEqual(await rows(), [['SUP-TEST-1', '€13,000'], ['SUP-TEST-5', '€6,000']]);
  // Received, still to receive, awaiting approval: parts holding nothing (closed, being entered) have no column.
  assert.match(await table.getByTestId('ana-totals').innerText(), /^All\s+3\s+€4,000\s+€12,000\s+€3,000\s+€19,000\s*$/);
  assert.equal(await app.getByTestId('ana-measure').count(), 0, 'the columns already say what the amount is made of');
  // By department, by fiscal quarter, what is received: the address keeps the view.
  await pickFrom(app.getByTestId('ana-by'), 'department');
  await pickFrom(app.getByTestId('ana-split'), 'quarter');
  await pickFrom(app.getByTestId('ana-measure'), 'received');
  assert.deepEqual(await rows(), [['TEST-ENTITY', '€4,000']], 'a department with nothing received is left out');
  assert.equal(await app.evaluate(() => location.hash), '#analysis?by=department&split=quarter&measure=received&scope=all&period=fy');
  await shot(app, '83-analysis');
  // A group opens its POs, largest first; a PO's number opens its details.
  await pickFrom(app.getByTestId('ana-by'), 'supplier');
  await pickFrom(app.getByTestId('ana-split'), 'parts');
  await table.locator('tr[data-key="SUP-TEST-1"]').getByTestId('ana-open').click();
  const drill = app.getByTestId('ana-drill');
  await drill.waitFor();
  assert.deepEqual(await drill.getByTestId('ana-po').evaluateAll((trs) => trs.map((tr) => tr.dataset.po)), ['96501', '96503']);
  assert.deepEqual(await auditUi(app), [], 'a group\'s POs');
  await drill.locator('tr[data-po="96501"]').getByTestId('po-open').click();
  await app.getByTestId('po-details').waitFor();
  await closeDialogs(app);
  assert.deepEqual(await auditUi(app), [], 'Spend analysis');
  // A PO's ⋮ menu: everyone's spend with its supplier this fiscal year, opened on its POs.
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-all').click();
  const row = app.getByTestId('talentia-table').locator('tr[data-po="96502"]');
  await row.waitFor({ timeout: 20000 });
  await rowAction(row, 'spend');
  await app.getByTestId('ana-drill').waitFor({ timeout: 20000 });
  assert.match(await app.evaluate(() => location.hash), /^#analysis\?by=supplier&split=quarter&measure=total&scope=all&period=fy&open=SUP-TEST-5$/);
  assert.deepEqual(await app.getByTestId('ana-drill').getByTestId('ana-po').evaluateAll((trs) => trs.map((tr) => tr.dataset.po)), ['96502']);
  await closeDialogs(app);
  // The overview's supplier card leads there too (its Analyze); a supplier's amount opens its POs, its name its page (1.66).
  await app.getByTestId('nav-overview').click();
  await app.getByTestId('ov-scope-all').click();
  await app.getByTestId('ov-supplier').filter({ hasText: 'CONTOSO' }).getByTestId('ov-supplier-open').click();
  await app.getByTestId('po-drill').waitFor({ timeout: 20000 });
  await closeDialogs(app);
  await app.getByTestId('ov-analyse-suppliers').click();
  assert.equal(await app.getByTestId('ana-split').getAttribute('data-value'), 'parts');
});

test('receipt months: received, to receive, last month missing, not required; marked from a PO\'s ⋮ menu or its page, out of the receipts to do', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  const today = localDay();
  const monthOf = (n) => {
    const [y, m] = today.split('-').map(Number);
    return localMonth(new Date(y, m - 1 + n, 1));
  };
  const longAgo = `${monthOf(-3)}-02`;
  await app.evaluate(() => chrome.storage.local.remove('receiptMonths'));
  await mock.setScenario({ orders: [
    { numeroEngagement: '96601', libelle: 'Alpha - monthly service', statusEngagement: '2', montantEngage: 10000, montantReception: 1000, dateReception: `${monthOf(-2)}-15`, receptionBy: 'jdoe', dateValidation: longAgo, dateEngagement: longAgo },
    { numeroEngagement: '96602', libelle: 'Bravo - monthly service', statusEngagement: '2', montantEngage: 8000, montantReception: 2000, dateReception: today, receptionBy: 'jdoe', dateValidation: longAgo, dateEngagement: longAgo },
    { numeroEngagement: '96603', libelle: 'Charlie - new service', statusEngagement: '2', montantEngage: 6000, montantReception: 0, dateValidation: today, dateEngagement: today },
  ] });
  // Finance books last month's receipts around the 28th here (the 1st by default): until then, one missing is said.
  await openSettings(app, 'receipts');
  await pickFrom(app.getByTestId('pref-validation-day'), '28');
  const window = Number(today.slice(8, 10)) <= 28;
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('orders-refresh').click();
  const table = app.getByTestId('talentia-table');
  await table.locator('tr[data-po="96603"]').waitFor({ timeout: 20000 });
  const cell = (po) => table.locator(`tr[data-po="${po}"] [data-testid="lc"]`);
  const states = async () => Promise.all(['96601', '96602', '96603'].map((po) => cell(po).getAttribute('data-month')));
  await waitUntil(app, () => document.querySelector('tr[data-po="96601"] [data-testid="lc"]')?.dataset.month);
  assert.deepEqual(await states(), [window ? 'missing' : 'due', 'received', 'due']);
  if (window) {
    assert.match(await cell('96601').locator('.lc-text').innerText(), /^\w+ missing$/);
    // Due by the day before finance's (the 28th here): never read as that whole day (1.61); the hover says what finance does.
    assert.match(await cell('96601').getByTestId('lc-badge').innerText(), Number(today.slice(8, 10)) > 27 ? /^overdue · due 27 \w+$/ : /^until 27 \w+$/);
    assert.match(await cell('96601').getAttribute('data-tip'), /^Nothing received for \w+\. Enter it, or mark \w+ not required: finance validates it around \d+ \w+/);
  }
  assert.match(await cell('96602').getAttribute('data-tip'), /Finance books it around \d+ \w+\./);
  const dueCount = async () => Number(await app.getByTestId('quick-due').locator('.n').innerText());
  assert.equal(await dueCount(), 2, 'the missing one and the one to receive');
  await shot(app, '84-receipt-months');
  // Not required this month (⋮): gray, out of the receipts to do; required again.
  await rowAction(table.locator('tr[data-po="96603"]'), 'not-required');
  await waitUntil(app, () => document.querySelector('tr[data-po="96603"] [data-testid="lc"]')?.dataset.month === 'notRequired');
  assert.match(await cell('96603').innerText(), /^Not required · \w+/);
  assert.equal(await dueCount(), 1);
  await rowAction(table.locator('tr[data-po="96603"]'), 'required');
  await waitUntil(app, () => document.querySelector('tr[data-po="96603"] [data-testid="lc"]')?.dataset.month === 'due');
  if (window) {
    // Last month not required (⋮, until finance validates it): this month's receipt is then the one to do.
    await rowAction(table.locator('tr[data-po="96601"]'), 'not-required-prev');
    await waitUntil(app, () => document.querySelector('tr[data-po="96601"] [data-testid="lc"]')?.dataset.month === 'due');
    // Its page: this month, the months before (two months ago received on the 15th, last month not required), and the way back.
    await table.locator('tr[data-po="96601"]').getByTestId('po-open').click();
    const box = app.getByTestId('po-details').getByTestId('rm-box');
    await box.waitFor();
    const strip = await box.getByTestId('rm-month').evaluateAll((els) => els.map((e) => [e.dataset.ym, e.dataset.kind]));
    assert.deepEqual(strip.slice(-3), [[monthOf(-2), 'received'], [monthOf(-1), 'notRequired'], [monthOf(0), 'current']]);
    assert.match(await box.locator(`[data-ym="${monthOf(-2)}"]`).innerText(), /15 \w+/);
    assert.deepEqual(await auditUi(app), [], 'receipt months on a PO\'s page');
    await shot(app, '85-receipt-months-po');
    await box.getByTestId('rm-required-prev').click();
    await app.getByTestId('po-details').locator('[data-testid="rm-box"][data-month="missing"]').waitFor();
    await closeDialogs(app);
    // Home: last month's receipts missing, counted apart.
    await app.getByTestId('nav-home').click();
    await app.getByTestId('home-tile-missing').waitFor({ timeout: 20000 });
    assert.equal(await app.getByTestId('home-tile-missing').getAttribute('data-count'), '1');
  }
  // Received this month: entering another receipt says so first.
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  const dialog = app.getByTestId('receipt-dialog');
  if (window) {
    // Last month still open: dated today, or its last day in one click, and back (1.37).
    const [y, m] = monthOf(-1).split('-').map(Number);
    const lastDay = localDay(new Date(y, m, 0));
    await app.locator('tr[data-po="96601"]').getByTestId('receipt-open').click();
    const switchTo = dialog.getByTestId('rd-last-month');
    await switchTo.waitFor({ timeout: 20000 });
    assert.equal(await dialog.getByTestId('rd-date').inputValue(), today);
    assert.match(await switchTo.innerText(), /^Last day of \w+$/);
    await switchTo.click();
    assert.equal(await dialog.getByTestId('rd-date').inputValue(), lastDay);
    assert.equal(await switchTo.innerText(), 'Back to today');
    assert.deepEqual(await auditUi(app), [], 'receipt dated last month');
    await shot(app, '86-receipt-last-month');
    await switchTo.click();
    assert.equal(await dialog.getByTestId('rd-date').inputValue(), today);
    await closeDialogs(app);
    // Receive this month: the same, for all of them, as one of them misses last month.
    await app.getByTestId('orders-receive-month').click();
    const batch = app.getByTestId('batch-dialog');
    await batch.getByTestId('rb-last-month').waitFor({ timeout: 20000 });
    await batch.getByTestId('rb-last-month').click();
    assert.equal(await batch.getByTestId('rb-date').inputValue(), lastDay);
    await closeDialogs(app);
  }
  await app.locator('tr[data-po="96602"]').getByTestId('receipt-open').click();
  await dialog.getByTestId('rd-already').waitFor({ timeout: 20000 });
  assert.match(await dialog.getByTestId('rd-already').innerText(), /Already received this month: on .*, by (jdoe|John DOE)\. A new receipt adds to it\./);
  assert.equal(await dialog.getByTestId('rd-last-month').count(), 0, 'its last month is not missing: today only');
  await closeDialogs(app);
  await openSettings(app, 'receipts');
  await pickFrom(app.getByTestId('pref-validation-day'), '1');
});

test('budgets: an earlier version\'s own line converted on start, measured on what is received, with its rule; the alert on Home, in the overview and at review; it only reads', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  const today = localDay();
  const po = (n, extra) => ({
    numeroEngagement: n, libelle: `Budget ${n}`, statusEngagement: '2', dateEngagement: today, fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'NORTHWIND IT',
    fkCodeService: 'TEST-ENTITY', fkAxe0: 'CC-TEST', fkAxe1: 'PRJ-TEST', montantReception: 0, montantFacture: '0', ...extra,
  });
  await mock.setScenario({ orders: [
    po('96701', { montantEngage: 9500, montantReception: 8460 }),
    po('96702', { montantEngage: 1500, statusEngagement: '8' }),
    po('96703', { montantEngage: 5000, fkAxe0: 'CC-TEST-99' }),
    // The first PO sent with PO Boost, still being entered here (no budget counts it): the review below starts from it.
    po('95962', { montantEngage: 19440, statusEngagement: '0' }),
  ] });
  await forgetLedger(app);
  // As 1.92 and before kept them: lines matched by a rule, and an imported budget.
  await app.evaluate(async (fy) => {
    await chrome.storage.local.remove(['budgetBook', 'budgetLinks', 'budgetPoLines']);
    await chrome.storage.local.set({
      budgetLines: { v: 1, lines: [{ id: 'b_digital', name: 'Digital services', fy, amount: 9000, dim: 'costCenter', values: ['CC-TEST'], pending: true, at: 1 }] },
      budgetFile: { v: 1, name: 'budget.csv', at: 1, year: fy, lines: [{ id: 'BL-00006', label: 'Data platform', amount: 36000 }] },
    });
  }, Number(today.slice(0, 4)));
  await app.reload();
  await waitStatus(app, 'connected', 30000);
  const from = mock.state.requests.length;
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-all').click();
  await app.getByTestId('orders-refresh').click();
  await app.getByTestId('talentia-table').locator('tr[data-po="96703"]').waitFor({ timeout: 20000 });
  await app.getByTestId('nav-budgets').click();
  const page = app.getByTestId('budgets');
  const row = page.locator('[data-testid="bb-row"][data-key="Digital services"]');
  await row.waitFor({ timeout: 20000 });
  assert.deepEqual(await page.getByTestId('bb-row').evaluateAll((els) => els.map((e) => e.querySelector('b').innerText)), ['Digital services', 'BL-00006'], 'both converted, the most used first');
  assert.match(await page.getByTestId('bb-notice').innerText(), /measured on what is received; before, on what was ordered/);
  // 8,460 received of 9,000: 94 %, past the 90 % alert; the PO awaiting approval is ordered too.
  await waitUntil(app, () => document.querySelector('[data-testid="bb-row"][data-level="alert"]')?.dataset.left === '540');
  assert.match(await row.innerText(), /€9,000[\s\S]*€9,500[\s\S]*\+ €1,500 awaiting approval[\s\S]*€2,000 over[\s\S]*€8,460[\s\S]*€540/);
  assert.deepEqual(await auditUi(app), [], 'Budgets');
  await shot(app, '86-budgets');
  await page.getByTestId('bb-notice-ok').click();
  await page.getByTestId('bb-notice').waitFor({ state: 'detached' });
  assert.equal((await storage(app, 'budgetLines')).budgetLines.lines.length, 1, 'the earlier version\'s own copy left as it was');
  // The alert level is the user's (Settings & help → Finance).
  await openSettings(app, 'finance');
  await pickFrom(app.getByTestId('pref-alert'), '95');
  await app.getByTestId('nav-budgets').click();
  await waitUntil(app, () => document.querySelector('[data-testid="bb-row"][data-key="Digital services"]')?.dataset.level === 'ok');
  await openSettings(app, 'finance');
  await pickFrom(app.getByTestId('pref-alert'), '90');
  // Home and the overview say so, each leading to Budgets.
  await app.getByTestId('nav-home').click();
  const tile = app.getByTestId('home-tile-budgets');
  await tile.waitFor({ timeout: 20000 });
  assert.equal(await tile.getAttribute('data-count'), '1');
  assert.match(await tile.innerText(), /1\s+Budget line to watch\s+Digital services: 94% received/);
  await app.getByTestId('nav-overview').click();
  const banner = app.getByTestId('ov-budgets');
  await banner.waitFor({ timeout: 20000 });
  assert.match(await banner.innerText(), /^1 budget line to watch: Digital services: 94% received/);
  await banner.click();
  await row.waitFor();

  // As a draft copied from a send with an older cost center: what Talentia says of the department at review wins.
  await app.evaluate(async () => {
    const all = await chrome.storage.local.get(null);
    const stale = (v) => {
      if (Array.isArray(v)) v.forEach(stale);
      else if (v && typeof v === 'object') {
        if (v.department?.axes) v.department.axes = [{ axis: 0, code: 'CC-TEST-OLD', label: '' }];
        Object.values(v).forEach(stale);
      }
    };
    stale(all);
    await chrome.storage.local.set(all);
  });
  const readsUntil = mock.state.requests.length;
  // Reviewing a PO on that cost center: what would then be ordered on the line, without stopping the send.
  const review = await draftFromSentPo();
  await review.click();
  const modal = app.getByTestId('review-modal');
  const impact = modal.getByTestId('budget-impact');
  await impact.waitFor({ timeout: 20000 });
  assert.match(await impact.innerText(), /^With this PO, €[\d,.]+ is ordered on budget line Digital services in \d{4}: €[\d,.]+ more than its €9,000\./);
  await closeDialogs(app);

  // The feature off hides the page and the Home tile.
  await openSettings(app, 'features');
  await app.getByTestId('feature-budgets').uncheck();
  await app.getByTestId('nav-budgets').waitFor({ state: 'detached' });
  await app.getByTestId('nav-home').click();
  await waitUntil(app, () => !document.querySelector('[data-testid="home-tile-budgets"]'));
  await openSettings(app, 'features');
  await app.getByTestId('feature-budgets').check();
  await app.getByTestId('nav-budgets').waitFor();
  const writes = mock.state.requests.slice(from, readsUntil).filter((r) => /table(ENRDE)?\.action|createEntete|receptionAnnulation|ligneEng\/updates/.test(r.path));
  assert.deepEqual(writes.map((r) => r.path), [], 'budgets only read');
  await app.evaluate(() => chrome.storage.local.remove(['budgetBook', 'budgetLines', 'budgetFile', 'budgetPoLines']));
});

test('reports: each report as Excel or CSV from the POs Talentia listed, the finance pack in one workbook, a PO with its lines and the list as shown; it only reads', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  const today = localDay();
  const po = (n, extra) => ({
    numeroEngagement: n, libelle: `Report ${n}`, statusEngagement: '2', dateEngagement: today, fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'NORTHWIND IT',
    fkCodeService: 'TEST-ENTITY', montantReception: 0, montantFacture: '0', ...extra,
  });
  await forgetLedger(app);
  // Talentia's receipts list offers no view of an approved PO here (its lines then cannot be read).
  await mock.setScenario({ receptionActions: 'receipt', orders: [
    po('96801', { montantEngage: 10000, montantReception: 4000, montantFacture: '1000', dateReception: today, receptionBy: 'jdoe' }),
    // A description a spreadsheet would run as a formula: CSV files guard it.
    po('96802', { montantEngage: 6000, fkFournisseur: 'SUP-TEST-5', raisonSocialeTiers: 'CONTOSO', libelle: '=HYPERLINK("https://example.org")' }),
    po('96803', { montantEngage: 3000, statusEngagement: '8' }),
  ] });
  const from = mock.state.requests.length;
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-all').click();
  await app.getByTestId('orders-refresh').click();
  const table = app.getByTestId('talentia-table');
  await table.locator('tr[data-po="96803"]').waitFor({ timeout: 20000 });
  // Each part read by a browser's XML parser, in a blank page (PO Boost's page allows no parsing of markup).
  const blank = await app.context().newPage();
  const xmlErrors = (files) => blank.evaluate((docs) => docs.filter(([, xml]) => new DOMParser().parseFromString(xml, 'application/xml').querySelector('parsererror'))
    .map(([name]) => name), Object.entries(files).filter(([name]) => /\.(xml|rels)$/.test(name)));
  const sheetsOf = (files) => [...files['xl/workbook.xml'].matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]);
  const workbook = async (download) => unzip(new Uint8Array(await readFile(await download.path())));

  await app.getByTestId('nav-reports').click();
  const page = app.getByTestId('reports');
  await page.getByTestId('rp-scope-mine').click();
  await page.getByTestId('rp-pos').waitFor({ timeout: 20000 });
  const count = (id) => page.getByTestId(`rp-${id}`).getAttribute('data-count');
  assert.deepEqual(await Promise.all(['pos', 'open', 'notInvoiced', 'approval', 'supplierMonths'].map(count)), ['3', '2', '1', '1', '2']);
  assert.equal(await page.getByTestId('rp-open').getByTestId('rp-meta').innerText(), '2 POs · €12,000');
  assert.deepEqual(await auditUi(app), [], 'Reports');
  await shot(app, '87-reports');
  // A report as Excel: one sheet, well-formed, its figures as numbers.
  const [open] = await downloadsOf(app, () => poOnly(app, page.getByTestId('rp-open-xlsx')));
  assert.match(open.suggestedFilename(), /^PO Boost - Open commitments_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.xlsx$/);
  const openFiles = await workbook(open);
  assert.deepEqual(await xmlErrors(openFiles), []);
  assert.deepEqual(sheetsOf(openFiles), ['Open commitments']);
  assert.match(openFiles['xl/worksheets/sheet1.xml'], /<t>96801<\/t>[\s\S]*<v>10000<\/v><\/c><c r="K\d" s="4"><v>4000<\/v><\/c><c r="L\d" s="4"><v>6000<\/v><\/c><c r="M\d" s="10"><v>0.4<\/v>/);
  // As CSV: English conventions, and the formula guarded.
  const [csv] = await downloadsOf(app, () => poOnly(app, page.getByTestId('rp-open-csv')));
  assert.match(csv.suggestedFilename(), /^PO Boost - Open commitments_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.csv$/);
  const text = await readFile(await csv.path(), 'utf8');
  assert.ok(text.startsWith('\uFEFFPO,Description,Supplier,Department,'), text.slice(0, 60));
  assert.match(text, /\r\n96802,"'=HYPERLINK\(""https:\/\/example\.org""\)",CONTOSO,TEST-ENTITY,/);
  assert.match(text, /\r\nTotal,,,,,,,,,16000\.00,4000\.00,12000\.00,25\.0%,,,\r\n$/);
  // The finance pack: every report, its summary first.
  const [pack] = await downloadsOf(app, () => page.getByTestId('rp-pack').click());
  assert.match(pack.suggestedFilename(), /^PO Boost - Finance pack \d{4}(-\d{2})?_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.xlsx$/);
  const packFiles = await workbook(pack);
  assert.deepEqual(await xmlErrors(packFiles), []);
  assert.deepEqual(sheetsOf(packFiles).slice(0, 6), ['Summary', 'POs', 'Open commitments', 'Received not invoiced', 'Awaiting approval', 'Suppliers by month']);
  assert.match(packFiles['xl/worksheets/sheet1.xml'], /<t>Ordered<\/t><\/is><\/c><c r="B\d+" s="4"><v>16000<\/v><\/c><c r="C\d+" s="8"><v>2<\/v>/);

  // A PO from its ⋮ menu: its header and its lines (an approved PO's from its receipt page, nothing entered there).
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-all').click();
  await table.locator('tr[data-po="96803"]').waitFor({ timeout: 20000 });
  const [one] = await downloadsOf(app, () => rowAction(table.locator('tr[data-po="96803"]'), 'export'));
  assert.match(one.suggestedFilename(), /^PO 96803_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.xlsx$/);
  const oneFiles = await workbook(one);
  assert.deepEqual(await xmlErrors(oneFiles), []);
  assert.deepEqual(sheetsOf(oneFiles), ['PO 96803', 'Lines']);
  assert.match(oneFiles['xl/worksheets/sheet2.xml'], /<row r="2"><c r="A2" s="8"><v>1<\/v><\/c>/);
  const [approvedPo] = await downloadsOf(app, () => rowAction(table.locator('tr[data-po="96801"]'), 'export'));
  assert.deepEqual(sheetsOf(await workbook(approvedPo)), ['PO 96801', 'Lines']);
  // My purchase orders: the list as shown, here narrowed to one supplier.
  await app.getByTestId('orders-filter').fill('CONTOSO');
  await table.locator('tr[data-po="96801"]').waitFor({ state: 'detached' });
  const [list] = await downloadsOf(app, async () => {
    await app.getByTestId('orders-export').click();
    await app.getByTestId('xc-xlsx').click();
  });
  const listSheet = (await workbook(list))['xl/worksheets/sheet1.xml'];
  assert.match(listSheet, /<t>96802<\/t>/);
  assert.doesNotMatch(listSheet, /<t>9680[13]<\/t>/);
  await app.getByTestId('orders-filter').fill('');
  // Spend analysis exports its table as shown; the Finance overview, the finance pack of its scope and period.
  await app.getByTestId('nav-analysis').click();
  await app.getByTestId('ana-scope-mine').click();
  await pickFrom(app.getByTestId('ana-by'), 'supplier');
  await pickFrom(app.getByTestId('ana-period'), 'fy');
  await pickFrom(app.getByTestId('ana-split'), 'none');
  await pickFrom(app.getByTestId('ana-measure'), 'total');
  const [ana] = await downloadsOf(app, async () => {
    await app.getByTestId('ana-export').click();
    await app.getByTestId('ana-export-csv').click();
  });
  assert.match(ana.suggestedFilename(), /^PO Boost - Spend by Supplier_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.csv$/);
  assert.match(await readFile(await ana.path(), 'utf8'), /^\uFEFFSupplier,POs,Total\r\nNORTHWIND IT,2,13000\.00\r\nCONTOSO,1,6000\.00\r\nTotal,3,19000\.00\r\n$/);
  await app.getByTestId('nav-overview').click();
  const [ov] = await downloadsOf(app, async () => {
    await app.getByTestId('ov-export').click();
    await app.getByTestId('ov-export-xlsx').click();
  });
  assert.equal(sheetsOf(await workbook(ov))[0], 'Summary');
  assert.equal(await app.getByTestId('ov-export-csv').count(), 0, 'several sheets: Excel only');
  await closeDialogs(app);
  // Turned off: no Reports page, no Export.
  await openSettings(app, 'features');
  await app.getByTestId('feature-reports').uncheck();
  await app.getByTestId('nav-reports').waitFor({ state: 'detached' });
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-all').click();
  await table.waitFor();
  assert.equal(await app.getByTestId('orders-export').count(), 0);
  await openSettings(app, 'features');
  await app.getByTestId('feature-reports').check();
  await app.getByTestId('nav-reports').waitFor();
  await blank.close();
  const writes = mock.state.requests.slice(from).filter((r) => /table(ENRDE)?\.action|createEntete|receptionAnnulation|ligneEng\/updates/.test(r.path));
  assert.deepEqual(writes.map((r) => r.path), [], 'reports only read');
});

// ----- Layout

test('selection: POs ticked at once (a range with Shift), starred, tagged and marked not required in one go, each undone from its message; nothing written to Talentia', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  await mock.setScenario({ orders: [
    { numeroEngagement: '96701', libelle: 'Sel A - Data', statusEngagement: '2', montantEngage: 1000, montantReception: 0 },
    { numeroEngagement: '96702', libelle: 'Sel B - SOC', statusEngagement: '2', montantEngage: 2000, montantReception: 0 },
    { numeroEngagement: '96703', libelle: 'Sel C - Pentest', statusEngagement: '2', montantEngage: 3000, montantReception: 0 },
  ] });
  const writes = () => mock.state.requests.filter((r) => r.method === 'POST' && /tableENRDE|table\.action|createEntete|attachment\/upload/.test(r.path)).length;
  const writesBefore = writes();
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('orders-refresh').click();
  const table = app.getByTestId('talentia-table');
  await table.locator('tr[data-po="96703"]').waitFor({ timeout: 20000 });
  await app.getByTestId('orders-filter').fill('Sel ');
  const order = await table.locator('tbody tr').evaluateAll((rows) => rows.map((r) => r.dataset.po));
  assert.equal(order.length, 3);
  const box = (po) => table.locator(`tr[data-po="${po}"]`).getByTestId('select-row');
  assert.equal(await app.getByTestId('bulk-bar').count(), 0, 'nothing ticked, no bar');
  // A box ticks its PO without opening it; Shift ticks every one in between.
  await box(order[0]).click();
  await box(order[2]).click({ modifiers: ['Shift'] });
  const bar = app.getByTestId('bulk-bar');
  await bar.getByTestId('bulk-count').filter({ hasText: /3 ticked/ }).waitFor();
  assert.equal(await app.getByTestId('po-details').count(), 0);
  assert.equal(await table.getByTestId('select-all').isChecked(), true);
  await box(order[1]).click();
  assert.equal(await table.getByTestId('select-all').evaluate((b) => b.indeterminate), true, 'some of them');
  await box(order[1]).click();
  assert.deepEqual(await auditUi(app), [], 'the bar');
  await shot(app, '90-selection');
  const marksOf = async () => (await storage(app, ['poMarks'])).poMarks;
  const keyOf = (po) => `999001|${po}`;

  // Starred in one go; Undo puts each back as it was.
  await bar.getByTestId('bulk-star').click();
  await app.locator('.toast').filter({ hasText: '3 POs starred.' }).waitFor();
  await waitUntil(app, (keys) => chrome.storage.local.get('poMarks').then(({ poMarks }) => keys.every((k) => poMarks?.pos?.[k]?.fav)), order.map(keyOf));
  await app.locator('.toast').filter({ hasText: '3 POs starred.' }).getByTestId('bulk-undo').click();
  await waitUntil(app, (keys) => chrome.storage.local.get('poMarks').then(({ poMarks }) => keys.every((k) => !poMarks?.pos?.[k]?.fav)), order.map(keyOf));
  // The bar drawn again with the stars undone (a menu opened before that would close with it).
  await app.waitForFunction(() => document.querySelector('[data-testid="bulk-star"] .lbl')?.textContent === 'Star');

  // A new tag, given to all three.
  await app.getByTestId('bulk-bar').getByTestId('bulk-tag').click();
  await app.getByTestId('bulk-tag-new').click();
  await app.getByTestId('prompt-input').fill('Q4 review');
  await app.getByTestId('prompt-save').click();
  await app.locator('.toast').filter({ hasText: '"Q4 review" added to 3 POs.' }).waitFor();
  const tagged = await marksOf();
  const tag = tagged.tags.find((x) => x.name === 'Q4 review');
  assert.ok(order.every((po) => tagged.pos[keyOf(po)].tags.includes(tag.id)));
  // The list drawn again with the tag (a menu opened before that would close with it).
  await app.waitForFunction((pos) => pos.every((po) => [...document.querySelectorAll(`[data-testid="talentia-table"] tr[data-po="${po}"] [data-testid="po-tag"]`)]
    .some((chip) => chip.textContent === 'Q4 review')), order);
  // Given to all of them, the same choice takes it off.
  await app.getByTestId('bulk-bar').getByTestId('bulk-tag').click();
  await app.getByTestId('bulk-tag-item').filter({ hasText: 'Q4 review' }).click();
  await app.locator('.toast').filter({ hasText: '"Q4 review" taken off 3 POs.' }).waitFor();

  // This month's receipts not required, in one save; required again with Undo.
  await app.getByTestId('bulk-bar').getByTestId('bulk-not-required').click();
  await waitUntil(app, () => [...document.querySelectorAll('[data-testid="talentia-table"] [data-testid="lc"]')].every((c) => c.dataset.month === 'notRequired'));
  assert.match(await app.getByTestId('bulk-bar').getByTestId('bulk-required').innerText(), /\(3\)/);
  await app.locator('.toast').filter({ hasText: /3 receipts marked not required/ }).getByTestId('bulk-undo').click();
  await waitUntil(app, () => [...document.querySelectorAll('[data-testid="talentia-table"] [data-testid="lc"]')].every((c) => c.dataset.month === 'due'));

  // Their numbers copied, one per line, in the list's order.
  await app.evaluate(() => {
    window.__copied = [];
    navigator.clipboard.writeText = async (text) => { window.__copied.push(text); };
  });
  await app.getByTestId('bulk-bar').getByTestId('bulk-copy-numbers').click();
  assert.equal(await (await app.waitForFunction(() => window.__copied.at(-1))).jsonValue(), order.join('\n'));
  // Unticked, or another stage: none ticked.
  await app.getByTestId('bulk-clear').click();
  assert.equal(await app.getByTestId('bulk-bar').count(), 0);
  await box(order[0]).click();
  await app.getByTestId('stage-all').click();
  await app.getByTestId('stage-active').click();
  assert.equal(await app.getByTestId('bulk-bar').count(), 0, 'a new stage starts with none');
  assert.equal(writes(), writesBefore, 'nothing written to Talentia');
  await app.getByTestId('orders-filter').fill('');
});

test('month-end receipts: this month\'s POs in one screen, checked by PO Boost as typed with nothing opened in Talentia, booked in turn after one confirmation; the first one not confirmed stops the rest', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  await mock.setScenario({ receiptResponse: '200', receptionActions: 'view', orders: [
    { numeroEngagement: '96801', libelle: 'Batch A - Data', statusEngagement: '2', montantEngage: 5000, montantReception: 0, lines: [{ libelle: 'Data - days', quantite: 10, prixUnitaire: 500, montantHT: 5000 }] },
    { numeroEngagement: '96802', libelle: 'Batch B - SOC', statusEngagement: '2', montantEngage: 2000, montantReception: 0, lines: [{ libelle: 'SOC - days', quantite: 20, prixUnitaire: 100, montantHT: 2000 }] },
    { numeroEngagement: '96803', libelle: 'Batch C - Audit', statusEngagement: '2', montantEngage: 3000, montantReception: 0, lines: [{ libelle: 'Audit - days', quantite: 3, prixUnitaire: 1000, montantHT: 3000 }] },
  ] });
  const writes = () => mock.state.requests.filter((r) => r.path.includes('tableENRDE.action')).length;
  const writesBefore = writes();
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('orders-refresh').click();
  await app.getByTestId('talentia-table').locator('tr[data-po="96803"]').waitFor({ timeout: 20000 });
  const go = app.getByTestId('orders-receive-month');
  await receiveMonthSays(app, 3);
  const opened = () => mock.state.requests.filter((r) => r.path.includes('FROM_MENU_RECEPTION_PARTIELLE')).length;
  const opensBefore = opened();
  await go.click();
  const dialog = app.getByTestId('batch-dialog');
  const cardOf = (po) => dialog.locator(`[data-testid="rb-card"][data-po="${po}"]`);
  for (const po of ['96801', '96802', '96803']) await cardOf(po).getByTestId('rb-qty').waitFor({ timeout: 30000 });
  // Above what is still expected: PO Boost says so at once; nothing can be booked.
  await cardOf('96801').getByTestId('rb-qty').fill('100');
  await cardOf('96801').getByTestId('rb-over').waitFor();
  assert.equal(await dialog.getByTestId('rb-book').isDisabled(), true);
  await cardOf('96801').getByTestId('rb-qty').fill('2');
  await cardOf('96802').getByTestId('rb-qty').fill('3');
  await cardOf('96801').getByTestId('rb-line-ok').waitFor();
  await cardOf('96802').getByTestId('rb-line-ok').waitFor();
  // The third one is not required this month: left out, marked in this browser.
  await cardOf('96803').getByTestId('rb-not-required').click();
  await cardOf('96803').getByTestId('rb-skipped').waitFor();
  assert.equal(opened(), opensBefore, 'no receipt page opened (and no PO locked) while entering');
  assert.match(await dialog.getByTestId('rb-summary').innerText(), /2 receipts ready · €1,300\.00/);
  assert.equal(writes(), writesBefore, 'nothing booked while entering');
  assert.deepEqual(await auditUi(app), [], 'month-end receipts');
  await shot(app, '92-month-end');
  // One confirmation, listing what will be booked; then each PO in turn, read back on Talentia's list.
  await dialog.getByTestId('rb-book').click();
  assert.deepEqual(await app.getByTestId('rb-confirm-list').locator('li').allInnerTexts(), ['PO 96801 · Batch A - Data · €1,000.00', 'PO 96802 · Batch B - SOC · €300.00']);
  await app.getByTestId('confirm-ok').click();
  await dialog.getByTestId('rb-report').waitFor({ timeout: 60000 });
  assert.deepEqual(await dialog.getByTestId('rb-outcome').evaluateAll((els) => els.map((e) => [e.dataset.po, e.dataset.state])), [['96801', 'booked'], ['96802', 'booked']]);
  assert.equal(writes(), writesBefore + 2, 'one write per PO');
  const received = (po) => Number(mock.state.orders.find((o) => o.raw.numeroEngagement === po).raw.montantReception);
  assert.deepEqual([received('96801'), received('96802'), received('96803')], [1000, 300, 0]);
  await dialog.getByTestId('rb-close').click();

  // Ticked POs, again: what was received last time is offered; Talentia not confirming the first stops the second.
  await app.getByTestId('stage-all').click();
  await app.getByTestId('stage-active').click();
  const table = app.getByTestId('talentia-table');
  await table.locator('tr[data-po="96801"]').waitFor({ timeout: 20000 });
  await table.locator('tr[data-po="96801"]').getByTestId('select-row').click();
  await table.locator('tr[data-po="96802"]').getByTestId('select-row').click();
  await app.getByTestId('bulk-bar').getByTestId('bulk-receive').click();
  await cardOf('96801').getByTestId('rb-same').waitFor({ timeout: 30000 });
  assert.match(await cardOf('96801').getByTestId('rb-same').innerText(), /Last time: 2/);
  await cardOf('96802').getByTestId('rb-same').waitFor({ timeout: 30000 });
  await dialog.getByTestId('rb-fill-all').click();
  await cardOf('96801').getByTestId('rb-line-ok').waitFor();
  await cardOf('96802').getByTestId('rb-line-ok').waitFor();
  assert.deepEqual([await cardOf('96801').getByTestId('rb-qty').inputValue(), await cardOf('96802').getByTestId('rb-qty').inputValue()], ['2', '3']);
  await mock.setScenario({ receiptResponse: 'fail' });
  const before2 = writes();
  await dialog.getByTestId('rb-book').click();
  await app.getByTestId('confirm-ok').click();
  await dialog.getByTestId('rb-report').waitFor({ timeout: 60000 });
  const states = await dialog.getByTestId('rb-outcome').evaluateAll((els) => els.map((e) => e.dataset.state));
  assert.equal(states.length, 2);
  assert.notEqual(states[0], 'booked');
  assert.equal(states[1], 'notSent', 'stopped: the next one is never sent');
  assert.equal(writes(), before2 + 1);
  assert.equal(mock.state.locks.size, 0, 'every receipt page opened was left');
  await shot(app, '93-month-end-stopped');
  await mock.setScenario({ receiptResponse: '200' });
  await dialog.getByTestId('rb-close').click();
  await app.getByTestId('bulk-clear').click().catch(() => {});
});

test('renew and like last time: a PO whose period ends soon is offered for renewal (Home, To renew, its page) and renewed as a draft for the next period; a supplier\'s last purchase fills a new PO in', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const now = new Date();
  const [y, m] = [now.getFullYear(), now.getMonth()];
  const nextMonth = m === 11 ? `${MON[0]} ${y + 1}` : `${MON[m + 1]} ${y}`;
  await mock.setScenario({ receptionActions: 'view', orders: [
    { numeroEngagement: '96901', libelle: `Run ${MON[m]} ${y} - Cloud`, statusEngagement: '2', montantEngage: 3000, montantReception: 0, lines: [{ libelle: 'Cloud - month', quantite: 1, prixUnitaire: 3000, montantHT: 3000 }] },
    { numeroEngagement: '96902', libelle: `Audit ${y + 1}`, statusEngagement: '2', montantEngage: 2000, montantReception: 0, lines: [{ libelle: 'Audit - days', quantite: 4, prixUnitaire: 500, montantHT: 2000 }] },
  ] });
  const writes = () => mock.state.requests.filter((r) => r.method === 'POST' && /tableENRDE|table\.action|createEntete|receptionAnnulation/.test(r.path)).length;
  const writesBefore = writes();
  const receiptPages = () => mock.state.requests.filter((r) => r.path.includes('FROM_MENU_RECEPTION')).length;
  const receiptPagesBefore = receiptPages();
  const table = app.getByTestId('talentia-table');
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('orders-refresh').click();
  await table.locator('tr[data-po="96902"]').waitFor({ timeout: 20000 });
  // Home: yours to renew, opening them in Purchase orders.
  await app.getByTestId('nav-home').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="home-tile-renew"]')?.dataset.count === '1', null, { timeout: 30000 });
  await app.getByTestId('home-tile-renew').click();
  await app.waitForFunction(() => location.hash === '#orders?stage=active&filter=renew');
  await table.locator('tr[data-po="96901"]').waitFor({ timeout: 20000 });
  assert.equal(await table.locator('tr[data-po="96902"]').count(), 0, 'a period ending next year is not to renew');
  assert.equal(await app.getByTestId('quick-renew').getAttribute('aria-pressed'), 'true');
  // Its page says why, and renews it: what was bought, for the next period, as a new draft.
  await table.locator('tr[data-po="96901"] td.desc-cell').click();
  const note = app.getByTestId('po-details').getByTestId('po-renew-note');
  await note.waitFor({ timeout: 20000 });
  assert.match(await note.innerText(), /Its period ends on .+ Renew it for .+\?/s);
  assert.deepEqual(await auditUi(app), [], 'renew on a PO page');
  await shot(app, '94-renew-note');
  // Remind me later (1.63): the day it comes back, picked; meanwhile not suggested (its page, To renew, Home).
  await note.getByTestId('po-renew-later').click();
  const later = app.getByTestId('renew-later');
  await later.waitFor();
  assert.equal(await later.getByTestId('renew-later-tomorrow').isChecked(), true, 'tomorrow, unless another is picked');
  assert.match(await later.innerText(), /Tomorrow[\s\S]*Next week[\s\S]*Next month[\s\S]*On a day of my choice/);
  await later.getByTestId('renew-later-day').fill(localDay());
  assert.equal(await later.getByTestId('renew-later-date').isChecked(), true, 'a day typed: that one');
  await later.getByTestId('renew-later-go').click();
  assert.equal(await later.getByTestId('renew-later-error').innerText(), 'Choose a day after today, within a year.');
  await later.getByTestId('renew-later-week').check();
  assert.deepEqual(await auditUi(app), [], 'remind me later');
  await shot(app, '94b-renew-later');
  await later.getByTestId('renew-later-go').click();
  await later.waitFor({ state: 'detached' });
  await app.locator('.toasts .toast', { hasText: 'Renewing PO 96901 will be suggested again on' }).waitFor();
  await note.waitFor({ state: 'detached' });
  await closeDialogs(app);
  // To renew holds it no more (still shown while chosen, with none).
  const noneToRenew = () => app.waitForFunction(() => (document.querySelector('[data-testid="quick-renew"] .n')?.textContent ?? '0') === '0', null, { timeout: 10000 });
  await noneToRenew();
  await table.locator('tr[data-po="96901"]').waitFor({ state: 'detached', timeout: 10000 });
  // Settings & help: one PO postponed, suggested again from there.
  await openSettings(app, 'lists');
  assert.equal(await app.getByTestId('renew-hidden-count').innerText(), '1 PO hidden or postponed from its page');
  await app.getByTestId('renew-unhide').click();
  await app.getByTestId('renew-hidden-none').waitFor();
  // Hide: for this PO, or for all of them (turned back on in Settings & help).
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('quick-renew').waitFor({ timeout: 20000 });
  await table.locator('tr[data-po="96901"] td.desc-cell').click();
  await note.waitFor({ timeout: 20000 });
  await note.getByTestId('po-renew-hide').click();
  const hide = app.getByTestId('renew-hide');
  await hide.waitFor();
  assert.equal(await hide.getByTestId('renew-hide-po').isChecked(), true, 'this PO, unless all are picked');
  assert.match(await hide.innerText(), /For this PO[\s\S]*For all POs[\s\S]*Either can be undone in Settings & help → Purchase orders → Renewals\./);
  await hide.getByTestId('renew-hide-all').check();
  assert.deepEqual(await auditUi(app), [], 'hide a renewal');
  await shot(app, '94c-renew-hide');
  await hide.getByTestId('renew-hide-go').click();
  await app.locator('.toasts .toast', { hasText: 'Renewals are no longer suggested.' }).waitFor();
  await note.waitFor({ state: 'detached' });
  await closeDialogs(app);
  await noneToRenew();
  await app.getByTestId('nav-home').click();
  await app.getByTestId('home-tile-renew').waitFor({ state: 'detached', timeout: 10000 });
  await openSettings(app, 'lists');
  assert.equal(await app.getByTestId('pref-renew').isChecked(), false);
  await app.getByTestId('pref-renew').check();
  await app.locator('.toasts .toast', { hasText: 'Saved' }).first().waitFor();
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('quick-renew').waitFor({ timeout: 20000 });
  await table.locator('tr[data-po="96901"] td.desc-cell').click();
  await note.waitFor({ timeout: 20000 });
  await note.getByTestId('po-renew').click();
  // The line descriptions ticked: carried over, moved to the new period (the dialog shows old → new).
  await confirmCopy(app, { lineDescriptions: true });
  await app.waitForFunction(() => window.__poBoost.draft?.copiedFrom?.kind === 'renewal', null, { timeout: 30000 });
  await app.getByTestId('copied-banner').waitFor();
  assert.equal(await app.getByTestId('copied-banner').getAttribute('data-kind'), 'renewal');
  assert.match(await app.getByTestId('copied-banner').innerText(), /Renewal of PO 96901 for .+ Its description says the new period/s);
  await app.waitForFunction((want) => document.querySelector('[data-testid="description"]')?.value === want, `Run ${nextMonth} - Cloud`);
  const d = await app.evaluate(() => window.__poBoost.draft);
  assert.deepEqual([d.copiedFrom.label, d.copiedFrom.text, d.supplier?.code, d.lines[0].description, d.lines[0].quantity, d.lines[0].unitPrice], ['PO 96901', 'updated', 'SUP-TEST-1', 'Cloud - month', 1, 3000]);
  assert.equal(await app.getByTestId('realizationDate').inputValue(), '', 'to be chosen, not moved with the period (1.97)');
  await shot(app, '95-renewed-draft');
  // Renewed: no longer to renew; any active PO with a period can still be renewed from its menu.
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await table.locator('tr[data-po="96902"]').waitFor({ timeout: 20000 });
  assert.equal(await app.getByTestId('quick-renew').count(), 0, 'renewed: nothing left to renew');
  await table.locator('tr[data-po="96902"]').getByTestId('row-menu').click();
  await app.getByTestId('row-menu-list').getByTestId('row-menu-renew').waitFor();
  await app.keyboard.press('Escape');

  // Like last time: a supplier picked on an empty PO offers its latest purchase, filling in all but the description, the
  // line descriptions and the quantities.
  await app.getByTestId('nav-new').click();
  await startOver(app);
  await app.waitForFunction(() => !window.__poBoost.draft.description && !window.__poBoost.draft.copiedFrom);
  await app.getByTestId('create-mode-page').click();
  await app.waitForFunction(() => location.hash === '#new');
  await pick(app, 'supplier', 'north', 'SUP-TEST-1');
  const like = app.getByTestId('like-last');
  await like.waitFor({ timeout: 20000 });
  assert.equal(await like.getAttribute('data-key'), 'o:96902', 'the latest PO from that supplier');
  assert.deepEqual(await auditUi(app), [], 'like last time');
  await shot(app, '96-like-last');
  await like.getByTestId('like-last-use').click();
  await app.waitForFunction(() => window.__poBoost.draft?.copiedFrom?.kind === 'like', null, { timeout: 30000 });
  await app.getByTestId('copied-banner').waitFor();
  const l = await app.evaluate(() => window.__poBoost.draft);
  assert.deepEqual([l.description, l.supplier?.code, !!l.department, !!l.nature, l.lines.length, l.lines[0].quantity, l.lines[0].unitPrice, l.copiedFrom.label],
    ['', 'SUP-TEST-1', true, true, 1, null, 500, 'PO 96902']);
  // Its line description is this purchase's to write, said missing at once (1.100).
  assert.equal(l.lines[0].description, '');
  await app.locator('.field.invalid').filter({ has: app.getByTestId('lineDescription') }).waitFor();
  assert.equal(await app.getByTestId('like-last').count(), 0, 'offered no more once filled in');
  assert.equal(writes(), writesBefore, 'nothing written to Talentia');
  assert.equal(receiptPages(), receiptPagesBefore, 'approved POs read through Visualiser, never their receipt page');
  await startOver(app);
});

test('the quote with the PO: chosen while creating it, listed in the review, attached right after Talentia creates the PO and found in its list', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  await app.getByTestId('nav-new').click();
  await startOver(app);
  await app.getByTestId('create-mode-page').click();
  await app.waitForFunction(() => location.hash === '#new' && !window.__poBoost.draft.copiedFrom);
  // A PO filled in like the supplier's last one (1.31), with its own description and quantity.
  await pick(app, 'supplier', 'north', 'SUP-TEST-1');
  // Storage slow: what is typed as soon as the PO is filled in stays with it, never back over it (1.100).
  await app.evaluate(() => {
    const set = chrome.storage.local.set;
    chrome.storage.local.set = async (...args) => { await new Promise((r) => setTimeout(r, 1500)); return set.apply(chrome.storage.local, args); };
    window.__restoreSet = () => { chrome.storage.local.set = set; };
  });
  await app.getByTestId('like-last').getByTestId('like-last-use').click();
  await app.waitForFunction(() => window.__poBoost.draft?.copiedFrom?.kind === 'like', null, { timeout: 30000 });
  await app.getByTestId('description').fill('E2E quote attached');
  await app.evaluate(() => window.__restoreSet());
  await app.getByTestId('copied-banner').waitFor();
  assert.deepEqual(await app.evaluate(() => { const d = window.__poBoost.draft; return [d.description, d.copiedFrom?.kind, !!d.department, !!d.nature, !!d.lines[0].item]; }),
    ['E2E quote attached', 'like', true, true, true]);
  await app.getByTestId('lineDescription').fill('Quoted hours');
  await app.getByTestId('realizationDate').fill(localDay());
  await app.getByTestId('quantity').fill('2');
  // The quote, chosen with the PO: listed, removable, and a file chosen twice is kept once.
  const quote = { name: 'Quote 2026-118.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 quote 2026-118') };
  await app.getByTestId('np-files-input').setInputFiles([quote, { name: 'Spec.png', mimeType: 'image/png', buffer: Buffer.alloc(600, 3) }]);
  await app.getByTestId('np-files-input').setInputFiles([quote]);
  const chosen = app.getByTestId('np-files').getByTestId('np-file');
  assert.deepEqual(await chosen.locator('.np-file-name').allInnerTexts(), ['Quote 2026-118.pdf', 'Spec.png']);
  await chosen.nth(1).getByTestId('np-file-remove').click();
  assert.deepEqual(await chosen.locator('.np-file-name').allInnerTexts(), ['Quote 2026-118.pdf']);
  assert.match(await app.getByTestId('np-files-note').innerText(), /Kept while PO Boost stays open/);
  assert.deepEqual(await auditUi(app), [], 'files chosen with the PO');
  await app.getByTestId('np-files-box').scrollIntoViewIfNeeded();
  await shot(app, '97-quote-chosen');
  // The review lists it: confirming covers it.
  await app.waitForFunction(() => !document.querySelector('[data-testid="review-button"]')?.disabled, null, { timeout: 30000 });
  await app.getByTestId('review-button').click();
  const modal = app.getByTestId('review-modal');
  await modal.getByTestId('review-files').waitFor();
  assert.match(await modal.getByTestId('review-files').innerText(), /Quote 2026-118\.pdf/);
  const uploads = () => mock.state.requests.filter((r) => r.path.includes('attachment/upload')).length;
  const uploadsBefore = uploads();
  await acknowledgeReview(modal);
  assert.equal(uploads(), uploadsBefore, 'nothing attached before the PO exists');
  // Talentia slow: once the PO is created, the review cannot be left until the quote is sent (1.67.0: it was dropped).
  await mock.setScenario({ latencyMs: 300 });
  await modal.getByTestId('send-button').click();
  await modal.getByTestId('send-result').waitFor({ timeout: 60000 });
  const block = modal.getByTestId('attach-chosen');
  if (!(await block.locator('[data-state="kept"]').count())) {
    assert.equal(await modal.getByTestId('new-po-after-send').isDisabled(), true, 'its files still to send');
    await pressHandled(app, 'Escape');
    assert.equal(await modal.isVisible(), true, 'Escape does not close it');
  }
  await mock.setScenario({ latencyMs: 0 });
  // Attached at once, then found in Talentia's list.
  await block.locator('[data-state="kept"]').waitFor({ timeout: 30000 });
  assert.equal(await app.getByTestId('confirm-ok').count(), 0, 'confirmed with the PO: not asked again');
  const po = (await modal.getByTestId('po-number').innerText()).trim();
  assert.deepEqual(mock.state.orders.find((o) => o.raw.numeroEngagement === po).attachments.map((a) => a.name), ['Quote 2026-118.pdf']);
  assert.equal(uploads(), uploadsBefore + 1, 'sent once');
  assert.equal(await modal.getByTestId('attach-after-send').count(), 0);
  assert.equal(await app.evaluate(() => window.__poBoost.pendingFiles.size), 0, 'nothing left waiting');
  assert.deepEqual(await auditUi(app), [], 'quote attached after the send');
  await shot(app, '98-quote-attached');
  await modal.getByTestId('new-po-after-send').click();
  await modal.waitFor({ state: 'detached' });
});

test('quick search: Ctrl+K from any page finds a PO by its number and opens it at its stage, a page by its name; the keyboard moves and Escape closes', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  await app.getByTestId('nav-home').click();
  await app.keyboard.press('Control+K');
  const palette = app.getByTestId('palette');
  await palette.waitFor();
  const input = palette.getByTestId('palette-input');
  await app.waitForFunction(() => document.activeElement?.dataset.testid === 'palette-input');
  // Before anything is typed: the actions first, the first one ready for Enter.
  await palette.locator('[data-testid="palette-option"][data-key="new"]').waitFor();
  assert.equal(await palette.getByTestId('palette-option').first().getAttribute('aria-selected'), 'true');
  assert.equal(await input.getAttribute('aria-activedescendant'), await palette.getByTestId('palette-option').first().getAttribute('id'));
  // A PO by its number: first, and Enter opens it on its page, at its stage.
  await input.fill('96902');
  const first = palette.getByTestId('palette-option').first();
  await app.waitForFunction(() => document.querySelector('[data-testid="palette-option"]')?.dataset.kind === 'po');
  assert.match(await first.innerText(), /96902/);
  assert.deepEqual(await auditUi(app), [], 'quick search');
  await shot(app, '99-quick-search');
  await input.press('Enter');
  await palette.waitFor({ state: 'detached' });
  const details = app.getByTestId('po-details');
  await details.waitFor({ timeout: 30000 });
  assert.match(await details.locator('h2').first().innerText(), /96902/);
  assert.equal(await app.evaluate(() => location.hash), '#orders?stage=active', 'the address keeps the stage, not the PO');
  await app.keyboard.press('Escape');
  await details.waitFor({ state: 'detached' });
  // From the top bar: a page by its name; the arrow keys move, Enter opens the one selected.
  await app.getByTestId('palette-open').click();
  await palette.waitFor();
  await input.fill('settings');
  await palette.locator('[data-testid="palette-option"][data-key="p:settings"]').waitFor();
  await input.press('Enter');
  await app.waitForFunction(() => location.hash.startsWith('#settings'));
  await app.keyboard.press('Control+K');
  await input.fill('orders');
  await app.waitForFunction(() => document.querySelectorAll('[data-testid="palette-option"]').length > 1);
  const second = await palette.getByTestId('palette-option').nth(1).getAttribute('data-key');
  await input.press('ArrowDown');
  assert.equal(await palette.getByTestId('palette-option').nth(1).getAttribute('aria-selected'), 'true');
  await input.press('ArrowUp');
  await input.press('ArrowUp');
  assert.equal(await palette.getByTestId('palette-option').last().getAttribute('aria-selected'), 'true', 'up from the first: the last');
  await input.press('ArrowDown');
  await input.press('ArrowDown');
  assert.equal(await palette.getByTestId('palette-option').nth(1).getAttribute('data-key'), second);
  // Nothing matching is said; Escape closes, and gives the page back.
  await input.fill('zzzz nothing');
  await palette.getByTestId('palette-none').waitFor();
  await app.keyboard.press('Escape');
  await palette.waitFor({ state: 'detached' });
  assert.ok((await app.evaluate(() => location.hash)).startsWith('#settings'));
});

test('covering for a colleague: chosen from the colleagues the lists show, their POs count as yours (Mine, receipts to do, Home) until stopped; kept in the settings', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  await mock.setScenario({ receptionActions: 'view', orders: [
    { numeroEngagement: '97001', libelle: 'Mine - monitoring', statusEngagement: '2', montantEngage: 1000, montantReception: 0 },
    { numeroEngagement: '97002', libelle: 'Smith - licences', statusEngagement: '2', montantEngage: 2000, montantReception: 0, fkDemandeur: 'asmith', createdBy: 'ASMITH' },
    { numeroEngagement: '97003', libelle: 'Durand - audit', statusEngagement: '2', montantEngage: 3000, montantReception: 0, fkDemandeur: 'bdurand', createdBy: 'BDURAND' },
  ] });
  const table = app.getByTestId('talentia-table');
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('scope-mine').click();
  await app.getByTestId('orders-refresh').click();
  await table.locator('tr[data-po="97001"]').waitFor({ timeout: 20000 });
  assert.equal(await table.locator('tr[data-po="97002"]').count(), 0, 'a colleague\'s PO is not in Mine');
  // The colleagues Talentia's lists show, to choose from.
  await app.getByTestId('orders-cover').click();
  const items = app.getByTestId('cover-item');
  await items.first().waitFor();
  assert.deepEqual(await items.evaluateAll((els) => els.map((e) => e.dataset.code)), ['asmith', 'bdurand']);
  assert.deepEqual(await auditUi(app), [], 'covering menu');
  await shot(app, '100-cover-menu');
  await items.filter({ hasText: 'asmith' }).click();
  // Their POs count as yours: in Mine, marked; in the receipts to do.
  const theirs = table.locator('tr[data-po="97002"]');
  await theirs.waitFor({ timeout: 10000 });
  assert.match(await theirs.getByTestId('cover-tag').innerText(), /for (asmith|Anna SMITH)/);
  assert.equal(await table.locator('tr[data-po="97003"]').count(), 0);
  assert.match(await app.getByTestId('orders-cover').innerText(), /Covering \(1\)/);
  assert.match(await app.getByTestId('orders-cover').getAttribute('title'), /Covering 1 colleague: (asmith|Anna SMITH)/);
  await receiveMonthSays(app, 2);
  assert.deepEqual(await app.evaluate(() => window.__poBoost.settings.covering), ['asmith']);
  await shot(app, '101-covering');
  // Show only, beside Managed by me: their POs. One colleague: one click.
  const pos = () => table.locator('tbody tr[data-po]').evaluateAll((rows) => rows.map((r) => r.dataset.po).sort());
  const coveredChip = app.getByTestId('filter-covered');
  assert.match(await coveredChip.innerText(), /For (asmith|Anna SMITH)\s*1/);
  await coveredChip.click();
  await table.locator('tr[data-po="97001"]').waitFor({ state: 'detached' });
  assert.deepEqual(await pos(), ['97002']);
  assert.equal(await coveredChip.getAttribute('aria-pressed'), 'true');
  await coveredChip.click();
  await table.locator('tr[data-po="97001"]').waitFor();
  // Several: a tick box for each, the menu staying open while the list follows.
  await app.getByTestId('orders-cover').click();
  await items.filter({ hasText: 'bdurand' }).click();
  await table.locator('tr[data-po="97003"]').waitFor({ timeout: 10000 });
  assert.match(await coveredChip.innerText(), /Colleagues covered\s*2/);
  await coveredChip.click();
  const ticks = app.getByTestId('filter-covered-item');
  const ticked = () => ticks.evaluateAll((els) => els.map((e) => `${e.dataset.code}:${e.getAttribute('aria-checked')}`));
  await ticks.first().waitFor();
  assert.deepEqual(await ticked(), ['asmith:false', 'bdurand:false']);
  await ticks.filter({ hasText: 'bdurand' }).click();
  await table.locator('tr[data-po="97002"]').waitFor({ state: 'detached' });
  assert.deepEqual(await pos(), ['97003']);
  assert.deepEqual(await ticked(), ['asmith:false', 'bdurand:true']);
  assert.equal(await app.getByTestId('filter-covered-all').getAttribute('aria-checked'), 'mixed');
  assert.match(await coveredChip.innerText(), /For (bdurand|Bruno DURAND)\s*1/);
  await ticks.filter({ hasText: 'asmith' }).click();
  await table.locator('tr[data-po="97002"]').waitFor();
  assert.deepEqual(await pos(), ['97002', '97003'], 'their POs, not the user\'s own');
  assert.equal(await app.getByTestId('filter-covered-all').getAttribute('aria-checked'), 'true');
  assert.match(await coveredChip.innerText(), /For (asmith|Anna SMITH), (bdurand|Bruno DURAND)\s*2/);
  assert.deepEqual(await auditUi(app), [], 'colleagues covered filter');
  await shot(app, '101b-covered-filter');
  await app.getByTestId('filter-covered-all').click();
  await table.locator('tr[data-po="97001"]').waitFor();
  assert.deepEqual(await ticked(), ['asmith:false', 'bdurand:false']);
  await app.keyboard.press('Escape');
  await app.getByTestId('orders-cover').click();
  await items.filter({ hasText: 'bdurand' }).click();
  await table.locator('tr[data-po="97003"]').waitFor({ state: 'detached' });
  assert.match(await coveredChip.innerText(), /For (asmith|Anna SMITH)\s*1/);
  // Home counts them too, says so, and stops in one click.
  await app.getByTestId('nav-home').click();
  const note = app.getByTestId('home-covering');
  await note.waitFor({ timeout: 20000 });
  assert.match(await note.innerText(), /Covering for asmith/);
  await app.waitForFunction(() => document.querySelector('[data-testid="home-tile-receive"]')?.dataset.count === '2', null, { timeout: 20000 });
  await note.getByTestId('home-cover-stop').click();
  await note.waitFor({ state: 'detached' });
  await app.waitForFunction(() => document.querySelector('[data-testid="home-tile-receive"]')?.dataset.count === '1', null, { timeout: 20000 });
  assert.deepEqual(await app.evaluate(() => window.__poBoost.settings.covering), []);
  await app.getByTestId('nav-orders').click();
  await table.locator('tr[data-po="97001"]').waitFor({ timeout: 20000 });
  assert.equal(await table.locator('tr[data-po="97002"]').count(), 0, 'no longer covering: Mine again');
});

test('managed by me: a colleague\'s PO marked one by one counts as yours (Mine, its chip, the filter, Home, receipts to do), their others do not; from its menu, ticked or its page', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  await mock.setScenario({ receptionActions: 'view', orders: [
    { numeroEngagement: '97001', libelle: 'Mine - monitoring', statusEngagement: '2', montantEngage: 1000, montantReception: 0 },
    { numeroEngagement: '97002', libelle: 'Smith - licences', statusEngagement: '2', montantEngage: 2000, montantReception: 0, fkDemandeur: 'asmith', createdBy: 'ASMITH' },
    { numeroEngagement: '97004', libelle: 'Smith - travel', statusEngagement: '2', montantEngage: 500, montantReception: 0, fkDemandeur: 'asmith', createdBy: 'ASMITH' },
    { numeroEngagement: '97003', libelle: 'Durand - audit', statusEngagement: '2', montantEngage: 3000, montantReception: 0, fkDemandeur: 'bdurand', createdBy: 'BDURAND' },
  ] });
  const table = app.getByTestId('talentia-table');
  const row = (po) => table.locator(`tr[data-po="${po}"]`);
  const managedStored = async () => Object.entries((await app.evaluate(() => chrome.storage.local.get('poMarks').then((r) => r.poMarks)))?.pos || {})
    .filter(([, m]) => m.managed).map(([key]) => key.split('|')[1]).sort();
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('scope-all').click();
  await app.getByTestId('orders-refresh').click();
  // Rows stay shown while read again: the mock gives new POs new ids, so wait for the read before acting on them.
  await app.locator('[data-testid="orders-refresh"][aria-busy="false"]').waitFor({ timeout: 20000 });
  await row('97002').waitFor({ timeout: 20000 });
  // Not offered for the user's own PO: it counts as Mine already.
  await row('97001').getByTestId('row-menu').click();
  await app.getByTestId('row-menu-list').waitFor();
  assert.equal(await app.getByTestId('row-menu-managed').count(), 0);
  await app.keyboard.press('Escape');
  // One of a colleague's POs, from its menu: what it does said before and after.
  await row('97002').getByTestId('row-menu').click();
  const item = app.getByTestId('row-menu-managed');
  assert.match(await item.getAttribute('title'), /count as yours in PO Boost/);
  assert.match(await item.innerText(), /Mark as managed by me/);
  await item.click();
  await row('97002').getByTestId('managed-tag').waitFor({ timeout: 10000 });
  assert.match(await row('97002').innerText(), /Managed by me\s*by (asmith|Anna SMITH)/i);
  assert.deepEqual(await managedStored(), ['97002']);
  // Mine: that PO, not the colleague's other one; and in the receipts to do.
  await app.getByTestId('scope-mine').click();
  await row('97001').waitFor({ timeout: 10000 });
  await row('97002').waitFor();
  assert.equal(await row('97004').count() + await row('97003').count(), 0, 'only the PO managed');
  await receiveMonthSays(app, 2);
  // Only those, with the filter.
  await app.getByTestId('filter-managed').click();
  await row('97001').waitFor({ state: 'detached' });
  assert.deepEqual(await table.locator('tbody tr[data-po]').evaluateAll((rows) => rows.map((r) => r.dataset.po)), ['97002']);
  assert.deepEqual(await auditUi(app), [], 'managed by me');
  await shot(app, '102-managed');
  await app.getByTestId('filter-managed').click();
  await row('97001').waitFor();
  // Covering's menu tells it apart.
  await app.getByTestId('orders-cover').click();
  assert.match(await app.getByTestId('cover-managed-note').innerText(), /Managed by me.*only they count as yours/);
  await app.keyboard.press('Escape');
  // Home counts it.
  await app.getByTestId('nav-home').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="home-tile-receive"]')?.dataset.count === '2', null, { timeout: 20000 });
  // Several ticked at once (the user's own left aside), and undone.
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('scope-all').click();
  await row('97004').waitFor({ timeout: 20000 });
  for (const po of ['97001', '97004', '97003']) await row(po).getByTestId('select-row').click();
  const bulk = app.getByTestId('bulk-managed');
  assert.match(await bulk.innerText(), /Mark as managed by me \(2\)/);
  await bulk.click();
  await row('97003').getByTestId('managed-tag').waitFor({ timeout: 10000 });
  assert.deepEqual(await managedStored(), ['97002', '97003', '97004']);
  await app.getByTestId('bulk-undo').click();
  await row('97003').getByTestId('managed-tag').waitFor({ state: 'detached', timeout: 10000 });
  assert.deepEqual(await managedStored(), ['97002']);
  await app.getByTestId('bulk-clear').click();
  // Its page: switched off there, and the list follows.
  await row('97002').getByTestId('po-open').click();
  const sw = app.getByTestId('po-managed');
  await sw.waitFor({ timeout: 10000 });
  await app.waitForFunction(() => document.querySelector('[data-testid="po-managed"]')?.getAttribute('aria-pressed') === 'true');
  await sw.click();
  await app.waitForFunction(() => document.querySelector('[data-testid="po-managed"]')?.getAttribute('aria-pressed') === 'false');
  await closeDialogs(app);
  await row('97002').getByTestId('managed-tag').waitFor({ state: 'detached', timeout: 10000 });
  assert.deepEqual(await managedStored(), []);
  await app.getByTestId('scope-mine').click();
  await row('97001').waitFor({ timeout: 10000 });
  assert.equal(await row('97002').count(), 0, 'no longer managed: not in Mine');
});

test('guided start: a template or a PO bought before, found with one search, opens on what usually changes; the draft left is kept', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  // From a new draft: the one shown may be a PO already sent, which shows on one page.
  await app.getByTestId('nav-new').click();
  await startOver(app);
  await app.waitForFunction(() => !window.__poBoost.draft.description);
  await app.getByTestId('create-mode-guided').click();
  await app.waitForFunction(() => location.hash === '#new?step=start');
  try {
    await app.getByTestId('wizard-step-start').click();
    const start = app.getByTestId('np-start');
    await start.waitFor();
    const search = app.getByTestId('start-search');
    // A template, found by its name: Enter uses the first match.
    await search.fill('e2e SECOND');
    await start.getByTestId('start-template').first().getByText('E2E second').waitFor();
    assert.equal(await start.getByTestId('start-templates-manage').getAttribute('href'), '#templates');
    await search.press('Enter');
    await app.waitForFunction(() => location.hash === '#new?step=order');
    await app.getByTestId('copied-banner').waitFor();
    assert.equal(await app.evaluate(() => window.__poBoost.draft.copiedFrom?.label), 'E2E second');
    // A PO sent before, found by its number: what was sent, opened on its order.
    await app.getByTestId('wizard-step-start').click();
    await search.fill('95962');
    const po = start.locator('[data-key]').filter({ hasText: '95962' }).first();
    await po.waitFor({ timeout: 20000 });
    await shot(app, '01d-start-search');
    await po.click();
    await confirmCopy(app);
    await app.waitForFunction(() => location.hash === '#new?step=order');
    // The PO's draft drawn (the template's, before it, has a description too).
    await app.getByTestId('copied-banner').filter({ hasText: '95962' }).waitFor();
    assert.equal(await app.getByTestId('description').inputValue(), 'TEST-002 - Data Engineer - A. MARTIN');
    // The draft left is kept: offered on the start.
    await app.getByTestId('wizard-step-start').click();
    await start.getByTestId('start-draft').filter({ hasText: 'E2E second' }).first().waitFor();
    assert.deepEqual(await auditUi(app), [], 'start with drafts');
    await app.getByTestId('start-continue').click();
    await app.waitForFunction(() => location.hash === '#new?step=order');
  } finally {
    await app.getByTestId('create-mode-page').click();
    await app.waitForFunction(() => location.hash === '#new');
  }
});

test('layout: lists keep to the screen at any width, the logo sits level with its name, the menu collapses to icons and stays so', async () => {
  await closeDialogs(app);
  const colleague = { createdBy: 'CLEROY', fkDemandeur: 'cleroy' };
  await mock.setScenario({ orders: [
    { numeroEngagement: '90100', libelle: 'PRJ-01001 - Data Engineer - A. MARTIN', statusEngagement: '2', montantEngage: 19440, montantReception: 0 },
    { numeroEngagement: '95872', libelle: 'PRJ-01071_DataEng_Contoso_Q4-26_Architecture', statusEngagement: '2', montantEngage: 23000, montantReception: 5000, raisonSocialeTiers: 'CONTOSO SECURITY', ...colleague },
    { numeroEngagement: '95837', libelle: 'PRJ-01019 - Security Lead Q4 2026', statusEngagement: '2', montantEngage: 25500, montantReception: 17000, raisonSocialeTiers: 'CONTOSO SECURITY', ...colleague },
  ] });
  await app.bringToFront();
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-all').click();
  await app.getByTestId('scope-all').click();
  await app.getByTestId('orders-refresh').click();
  await app.getByTestId('talentia-table').locator('tr[data-po="95837"]').waitFor({ timeout: 20000 });
  // Nothing past the screen's edge, no button cut by its list.
  const fits = () => app.evaluate(() => {
    const doc = document.documentElement;
    const card = document.querySelector('[data-testid="talentia-table"]').closest('.card');
    const edge = card.getBoundingClientRect().right;
    return { page: doc.scrollWidth <= doc.clientWidth, buttons: [...card.querySelectorAll('button')].every((b) => b.getBoundingClientRect().right <= edge + 0.5) };
  });
  const sidebarWidth = () => app.locator('.sidebar').evaluate((el) => Math.round(el.getBoundingClientRect().width));
  try {
    for (const stage of ['active', 'all']) {
      await app.getByTestId(`stage-${stage}`).click();
      await app.getByTestId('talentia-table').locator('tr[data-po="95837"]').waitFor({ timeout: 20000 });
      for (const width of [1440, 1100, 900]) {
        await resizeTo(app, width);
        assert.deepEqual(await fits(), { page: true, buttons: true }, `${stage}, ${width} px wide`);
        // This month's few words, and its badge, never break inside (a word alone on a line).
        const broken = await app.evaluate(() => [...document.querySelectorAll('.lc-month .lc-text, .lc-month .lc-badge, .lc-last > span')]
          .filter((el) => el.getClientRects().length > 1).map((el) => el.textContent));
        assert.deepEqual(broken, [], `${stage}, ${width} px wide: nothing broken inside`);
        if (width === 900) await shot(app, `40-orders-900px-${stage}`);
      }
    }
    const [name, row] = await app.getByTestId('talentia-table').locator('tr[data-po="95837"]').evaluate((tr) => [
      tr.querySelector('[data-testid="row-menu"]').getAttribute('aria-label'), getComputedStyle(tr.querySelector('.alt-date')).display]);
    assert.match(name, /Actions for PO 95837|Actions pour la commande 95837/, 'the ⋮ button names its PO');
    assert.equal(row, 'block', 'the date under the PO number when the list is narrow');

    // The logo sits level with its name and tagline (one line).
    const brand = await app.evaluate(() => {
      const box = (el) => el.getBoundingClientRect();
      const logo = box(document.querySelector('#brand .logo-mark'));
      const text = box(document.querySelector('#brand .brand-text'));
      const tagEl = document.querySelector('#brand .brand-tag');
      return { offset: Math.abs((logo.top + logo.bottom) / 2 - (text.top + text.bottom) / 2), tag: box(tagEl).height, cut: tagEl.scrollWidth > tagEl.clientWidth + 1 };
    });
    assert.ok(brand.offset <= 2, `logo centered on its text (${brand.offset} px off)`);
    assert.ok(brand.tag <= 36 && !brand.cut, `the tagline holds on two lines at most, never cut (${brand.tag} px high)`);
    // The tab's icon carries the version: a new logo is never hidden by what the browser kept. Loaded unpacked here: a
    // local copy's (1.66, ui/install-mark.js).
    const [version, icons] = await app.evaluate(() => [chrome.runtime.getManifest().version, [...document.querySelectorAll('link[rel~="icon"]')].map((l) => l.getAttribute('href'))]);
    assert.deepEqual(icons, [`icons/dev/icon16.png?v=${version}`, `icons/dev/icon32.png?v=${version}`]);

    // Icons only: more room for the list; every entry keeps its name; the choice outlives a reload.
    await app.setViewportSize({ width: 1440, height: 1000 });
    assert.equal(await sidebarWidth(), 252);
    const toggle = app.getByTestId('sidebar-toggle');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    await toggle.click();
    await app.waitForFunction(() => Math.round(document.querySelector('.sidebar').getBoundingClientRect().width) === 72);
    assert.equal(await app.getByTestId('sidebar-toggle').getAttribute('aria-expanded'), 'false');
    assert.equal(await app.getByTestId('nav-orders').getAttribute('title'), await app.getByTestId('nav-orders').innerText(), 'the name on hover');
    assert.match(await app.getByTestId('nav-new').getAttribute('title'), /New purchase order|Nouvelle commande/);
    assert.ok((await app.getByTestId('nav-new').boundingBox()).width <= 48, 'the button becomes its icon');
    assert.ok(!(await app.getByTestId('nav-orders').locator('.lbl').isVisible()) || (await app.getByTestId('nav-orders').locator('.lbl').boundingBox()).width <= 1, 'icons only');
    assert.deepEqual(await auditUi(app), [], 'collapsed menu');
    assert.deepEqual(await fits(), { page: true, buttons: true });
    await shot(app, '41-menu-collapsed');
    await app.reload();
    await app.waitForSelector('[data-testid="session-pill"]');
    assert.equal(await sidebarWidth(), 72, 'still collapsed after a reload');
    await app.getByTestId('sidebar-toggle').click();
    await app.waitForFunction(() => Math.round(document.querySelector('.sidebar').getBoundingClientRect().width) === 252);
    assert.equal(await app.evaluate(() => localStorage.getItem('poBoost.sidebar')), 'expanded');
    await waitStatus(app, 'connected', 30000);
  } finally {
    await app.setViewportSize({ width: 1440, height: 1000 });
  }
});

test('no receipt page left open in Talentia: every one PO Boost opened was left (Réceptionner or Abandonner), no PO locked', async () => {
  await closeDialogs(app);
  // A receipt page being left (Abandonner on its way) is given the time to be.
  await until(async () => !mock.state.locks.size && await app.evaluate(() => localStorage.getItem('po-boost.openReceipts')) === null,
    { timeout: 10000, what: 'no PO locked in the mock, no receipt page recorded as open' });
  assert.deepEqual([...mock.state.locks.keys()], []);
  assert.equal(await app.evaluate(() => localStorage.getItem('po-boost.openReceipts')), null, 'none recorded as open');
  // Which Finance session this is: a digest of its session cookie, read with the cookies permission (1.39), never kept. Finance's
  // address is the organization's (org.js), as PO Boost reads it.
  const mark = await app.evaluate(async () => (await import('./lib/talentia/session-mark.js')).sessionMarkOf(chrome.cookies, (await import('./org.js')).APP_CONFIG.baseUrl));
  assert.match(mark, /^[0-9a-f]{32}$/);
});

test('no script error on the PO Boost page during the whole run', () => {
  assert.deepEqual(scriptErrors, []);
});

test('amounts hidden for a demo: the ghost blurs every sum of money (lists, tooltips, fields, native tooltips), percentages and names staying clear; kept after a reload', async () => {
  await closeDialogs(app);
  await app.bringToFront();
  await waitStatus(app, 'connected', 30000);
  await mock.setScenario({ orders: [{ numeroEngagement: '97101', libelle: 'Demo licences', statusEngagement: '2', montantEngage: 24000, montantReception: 6000 }] });
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('scope-all').click();
  await app.getByTestId('orders-refresh').click();
  const row = app.getByTestId('talentia-table').locator('tr[data-po="97101"]');
  await row.waitFor({ timeout: 20000 });
  // Visible texts with an amount that no mark covers.
  const leaks = () => app.evaluate(() => {
    const out = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (/\d/.test(n.data) && /€|EUR/.test(n.data) && !n.parentElement.closest('.pb-money') && n.parentElement.getClientRects().length) out.push(n.data.trim());
    }
    return out;
  });
  assert.ok((await leaks()).length > 0, 'amounts in clear before');
  const ghost = app.getByTestId('money-mask');
  assert.equal(await ghost.getAttribute('aria-pressed'), 'false');
  assert.match(await ghost.getAttribute('title'), /Hide amounts for a demo/);
  const ghostName = await ghost.getAttribute('aria-label');
  await ghost.click();
  await app.waitForFunction(() => document.documentElement.classList.contains('pb-masked'));
  assert.equal(await app.getByTestId('money-mask').getAttribute('aria-pressed'), 'true');
  assert.equal(await app.getByTestId('money-mask').getAttribute('aria-label'), ghostName, 'one name, on or off');
  assert.equal(await app.evaluate(() => document.activeElement.dataset.testid), 'money-mask', 'the focus stays on it');
  assert.deepEqual(await leaks(), [], 'every amount on the page is blurred');
  const marks = await row.locator('.pb-money').evaluateAll((els) => els.map((el) => [el.textContent, getComputedStyle(el).filter]));
  assert.deepEqual([...new Set(marks.map(([text]) => text))].sort(), ['€24,000.00', '€6,000.00']);
  assert.ok(marks.every(([, filter]) => /blur/.test(filter)), JSON.stringify(marks));
  assert.match(await row.innerText(), /97101[\s\S]*Demo licences[\s\S]*25%/, 'number, description and percentage clear');
  // A tooltip's amounts too; a native tooltip's read •••, given back when shown again.
  await row.getByTestId('lc').hover();
  const tip = app.getByTestId('tooltip');
  await tip.waitFor();
  assert.ok(await tip.locator('.pb-money').count() > 0, await tip.innerText());
  await app.evaluate(() => {
    const b = document.createElement('button');
    b.id = 'mm-native';
    b.title = 'Total €1,200.00 (37%)';
    document.querySelector('.app').append(b);
  });
  await app.waitForFunction(() => document.getElementById('mm-native').title === 'Total ••• (37%)');
  // A name said to screen readers too (1.98).
  await app.evaluate(() => document.getElementById('mm-native').setAttribute('aria-label', '€1,200.00. Open the POs of ACME'));
  await app.waitForFunction(() => document.getElementById('mm-native').getAttribute('aria-label') === '•••. Open the POs of ACME');
  // A field taking an amount: its text blurred.
  await app.evaluate(() => { location.hash = '#new?step=lines'; });
  const price = app.getByTestId('unitPrice');
  await price.waitFor();
  assert.equal(await price.evaluate((el) => el.classList.contains('money-input') && getComputedStyle(el).color), 'rgba(0, 0, 0, 0)');
  // Kept after a reload (this browser), until the ghost is clicked again.
  await app.reload();
  await app.waitForSelector('[data-testid="session-pill"]');
  assert.equal(await app.evaluate(() => document.documentElement.classList.contains('pb-masked')), true);
  assert.equal(await app.getByTestId('money-mask').getAttribute('aria-pressed'), 'true');
  await app.evaluate(() => {
    const b = document.createElement('button');
    b.id = 'mm-native';
    b.title = 'Total €1,200.00 (37%)';
    document.querySelector('.app').append(b);
  });
  await app.waitForFunction(() => document.getElementById('mm-native').title === 'Total ••• (37%)');
  await shot(app, '120-amounts-hidden');
  await app.getByTestId('money-mask').click();
  assert.equal(await app.evaluate(() => document.documentElement.classList.contains('pb-masked')), false);
  assert.equal(await app.evaluate(() => document.getElementById('mm-native').title), 'Total €1,200.00 (37%)');
  assert.equal(await app.evaluate(() => localStorage.getItem('po-boost.hideMoney')), null);
  await app.evaluate(() => document.getElementById('mm-native').remove());
});

test('one loading animation at a time: no screen the tests went through ever showed two waits moving at once', async () => {
  const found = JSON.parse(await app.evaluate(() => localStorage.getItem('__spin')) || '{}');
  assert.deepEqual(Object.entries(found).map(([key, { test: name, page }]) => `${key} (${page || 'start'}, in "${name.slice(0, 60)}")`), []);
});
