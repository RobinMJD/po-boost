// End-to-end test of the demo (1.64): from the setup, PO Boost runs against its built-in copy of Talentia and VDoc with
// made-up purchase orders; nothing is asked of the browser and no request leaves it. As released: no organization built
// in, no mock server.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openPoBoost, localDay, until, pickFrom } from '../helpers/e2e.mjs';

let context;
let app;
let extId;
let closeBrowser;
const scriptErrors = [];
const outside = [];
const shots = process.env.E2E_SHOTS;
const shot = async (name) => { if (shots) await app.screenshot({ path: path.join(shots, `${name}.png`) }); };

before(async () => {
  // A build for an address nothing listens on: the demo must not need one.
  ({ context, app, extId, close: closeBrowser } = await openPoBoost({
    // orgNotice: nothing is seeded into the storage this test checks.
    name: 'demo', build: { base: 'http://127.0.0.1:9', org: null }, errors: scriptErrors, orgNotice: true,
    ready: (browser) => browser.route((url) => !url.protocol.startsWith('chrome-extension'), (route) => { outside.push(route.request().url()); return route.abort(); }),
  }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
});

after(async () => {
  await closeBrowser?.();
});

// What happens around a shared note's save, noted in the page from now on: the messages shown and gone, the presses, the
// editor taken out of the page or put back, the service's calls and what the demo's Talentia answered. Read by whySaved().
const watchSave = () => app.evaluate(() => {
  const { service } = window.__poBoost;
  const seen = [];
  const note = (what, more = '') => { seen.push(`${Math.round(performance.now())} ${what}${more ? ` ${more}` : ''}`); };
  const isEditor = (n) => n.nodeType === 1 && (n.matches('[data-testid="po-shared-editor"]') || n.querySelector('[data-testid="po-shared-editor"]'));
  new MutationObserver((list) => {
    for (const { addedNodes, removedNodes } of list) {
      for (const [nodes, how] of [[removedNodes, 'gone'], [addedNodes, 'shown']]) {
        for (const n of nodes) {
          if (n.nodeType === 1 && n.matches('.toast')) note(`message ${how}:`, n.dataset.message);
          else if (isEditor(n)) note(`editor ${how === 'gone' ? 'taken out' : 'put in'}`);
        }
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
  for (const type of ['pointerdown', 'pointerup', 'click']) {
    document.addEventListener(type, (e) => note(type, `on ${e.target.closest?.('[data-testid]')?.dataset.testid || e.target.nodeName}`), true);
  }
  for (const name of ['sharedNotes', 'saveSharedNote', 'openSession', 'loadReceptionOrders', 'loadClosedOrders', 'refreshOrders']) {
    const call = service[name];
    service[name] = async function watched(...args) {
      note(`service.${name}`, 'begins');
      try {
        const out = await call.apply(this, args);
        note(`service.${name}`, 'ends');
        return out;
      } catch (err) {
        note(`service.${name}`, `fails: ${err?.message}`);
        throw err;
      }
    };
  }
  const answer = service.fetchImpl;
  service.fetchImpl = async (url, init) => {
    const what = `${init?.method || 'GET'} ${new URL(String(url)).pathname.split('/').pop()}`;
    try {
      const res = await answer(url, init);
      note('Talentia', `${what} ${res.status}`);
      return res;
    } catch (err) {
      note('Talentia', `${what} fails: ${err?.message}`);
      throw err;
    }
  };
  window.__e2eSave = { seen, note };
});
// Waits for the message `text`; when it does not come, says what happened instead.
const whySaved = async (text) => {
  try {
    await app.locator('.toasts .toast', { hasText: text }).waitFor({ timeout: 30000 });
  } catch (cause) {
    const found = await app.evaluate(() => {
      const { seen } = window.__e2eSave;
      const from = seen.findLastIndex((x) => / the save is pressed$/.test(x));
      const save = document.querySelector('[data-testid="po-shared-save"]');
      const problem = document.querySelector('[data-testid="po-shared-problem"]');
      const calls = /^\d+ (service\.|Talentia )/;
      return {
        now: Math.round(performance.now()),
        messages: seen.slice(from).filter((x) => /^\d+ message /.test(x)),
        saveCalled: seen.slice(from).some((x) => / service\.saveSharedNote begins$/.test(x)),
        editor: save ? { busy: save.dataset.busy === '1', disabled: save.disabled, label: save.textContent, problem: problem.hidden ? null : problem.textContent, title: document.querySelector('[data-testid="po-shared-title"]').value } : null,
        notes: document.querySelector('[data-testid="po-shared-notes"]')?.innerText.slice(0, 600) ?? null,
        before: seen.slice(0, from).filter((x) => !calls.test(x)).slice(-6),
        sinceThePress: seen.slice(from).filter((x) => !calls.test(x)).slice(0, 20),
        callsBefore: seen.slice(0, from).filter((x) => calls.test(x)).slice(-8),
        callsSince: seen.slice(from).filter((x) => calls.test(x)).slice(0, 15),
        lastCalls: seen.filter((x) => calls.test(x)).slice(-15),
        lastRequests: window.__poBoost.httpLog.slice(-10).map((x) => [x.label, x.status, x.error].filter(Boolean).join(' ')),
      };
    });
    throw new Error(`"${text}" was not shown: ${JSON.stringify(found, null, 1)}`, { cause });
  }
};

test('the demo: made-up purchase orders from the built-in copy of Talentia and VDoc, said everywhere, nothing sent anywhere', async () => {
  const setup = app.getByTestId('setup');
  await setup.waitFor();
  // In sight on a small window, in both languages, nothing opened nor scrolled; outside "Other ways", once.
  const start = setup.getByTestId('setup-choice-demo');
  await app.setViewportSize({ width: 1280, height: 720 });
  for (const [lang, label] of [['fr', 'Lancer la démo'], ['en', 'Start the demo']]) {
    await setup.getByTestId(`setup-lang-${lang}`).click();
    await start.filter({ hasText: label }).waitFor();
    assert.equal(await setup.getByTestId('setup-other').evaluate((e) => e.open), false);
    assert.equal(await setup.evaluate((e) => (e.closest('.modal') || e).scrollTop), 0);
    const box = await start.boundingBox();
    assert.ok(box.y > 0 && box.y + box.height <= 720, `${lang}: ${JSON.stringify(box)}`);
  }
  // The language chosen above, not kept: what the demo itself stores is checked below.
  await app.evaluate(() => chrome.storage.local.remove('settings'));
  assert.equal(await start.count(), 1);
  assert.equal(await setup.getByTestId('setup-other').getByTestId('setup-choice-demo').count(), 0);
  // One press, from the keyboard (the link's field, Continue, the demo): it starts, nothing to review in between.
  await app.evaluate(() => {
    new MutationObserver(() => { if (document.querySelector('[data-testid="setup-review"]')) sessionStorage.setItem('e2eReviewed', '1'); }).observe(document.body, { childList: true, subtree: true });
  });
  await setup.getByTestId('setup-url').focus();
  await app.keyboard.press('Tab');
  await app.keyboard.press('Tab');
  assert.equal(await app.evaluate(() => document.activeElement?.dataset.testid), 'setup-choice-demo');
  await app.keyboard.press('Enter');
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  assert.equal(await app.evaluate(() => sessionStorage.getItem('e2eReviewed')), null);
  await app.setViewportSize({ width: 1440, height: 1000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  assert.match(await app.getByTestId('demo-chip').innerText(), /Demo/);
  // Its purchase orders: in approval (with VDoc's levels), to receive.
  await app.getByTestId('nav-orders').click();
  // Talentia's full list read by itself once connected, after the approved POs (1.66): there before All is opened.
  await app.waitForFunction(() => window.__poBoost.service.closedOrders?.ok === true && !document.querySelector('[data-testid^="stage-wait-"]'), null, { timeout: 30000 });
  assert.equal(await app.getByTestId('stage-active').getAttribute('aria-selected'), 'true');
  await app.getByTestId('stage-all').click();
  const table = app.getByTestId('talentia-table');
  await table.locator('tr[data-po="95984"]').waitFor({ timeout: 30000 });
  await table.locator('tr[data-po="90100"]').waitFor({ timeout: 30000 });
  // Talentia's full list too (its "Tous", 1.65): its POs received in full and closed ones, this year's and last year's.
  await table.locator('tr[data-po="95946"]').waitFor({ timeout: 30000 });
  await table.locator('tr[data-po="95851"]').waitFor({ timeout: 30000 });
  await app.waitForFunction(() => document.querySelector('[data-testid="vdoc-status"]')?.dataset.status === 'ok', null, { timeout: 30000 });
  await shot('92-demo-orders');
  // A PO's page, its shared note from the demo's Talentia.
  await table.locator('tr[data-po="90100"]').getByTestId('po-open').click();
  const page = app.getByTestId('po-details');
  await page.waitFor();
  await app.waitForFunction(() => document.querySelector('[data-testid="pd-tab-notes-count"]')?.dataset.shared === '1', null, { timeout: 30000 });
  await app.keyboard.press('Escape');
  // A link into the demo's Talentia leads nowhere: said, not opened.
  const before = context.pages().length;
  await app.evaluate(() => { const a = document.createElement('a'); a.href = 'https://talentia.demo.invalid/talentiafinance/'; a.target = '_blank'; a.textContent = 'x'; a.id = 'demo-link'; document.body.append(a); });
  await app.locator('#demo-link').click();
  await app.locator('.toasts .toast', { hasText: 'In the demo, this leads nowhere' }).waitFor();
  assert.equal(context.pages().length, before);
  // What PO Boost writes, the demo's Talentia keeps: this month's receipts, a shared note, a file.
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await table.locator('tr[data-po="90100"]').waitFor({ timeout: 30000 });
  // Refresh in the head (1.74), named, beside Receive this month, with the list's age; the toolbar in groups.
  const refresh = app.locator('.orders-head').getByTestId('orders-refresh');
  await app.setViewportSize({ width: 1440, height: 1000 });
  await app.waitForFunction(() => document.querySelector('[data-testid="orders-refresh"]')?.dataset.state === 'fresh', null, { timeout: 30000 });
  assert.match(await refresh.innerText(), /^Refresh(\s+Data (just read|\d+ min old))?$/);
  assert.match(await refresh.getAttribute('title'), /Read Talentia's lists again · Data (just read|\d+ min old)/);
  assert.equal(await app.locator('.toolbar [data-testid="orders-refresh"]').count(), 0);
  // The view tools in one group (1.74.1), Import receipt plan in the head.
  assert.equal(await app.locator('[data-testid="orders-toolbar"] .tb-tools [data-testid="orders-columns"]').count(), 1);
  assert.equal(await app.locator('.orders-head [data-testid="plan-import"]').count(), 1);
  // The demo service's sample receipt plan (1.69, 1.74): its chips, and a PO the lists do not show.
  await app.getByTestId('plan-banner').getByTestId('plan-not-found').waitFor({ timeout: 30000 });
  assert.equal(await table.locator('tr[data-po="90100"]').getByTestId('plan-chip').innerText(), '8 days approved');
  assert.match(await table.locator('tr[data-po="90100"] [data-testid="plan-chip"]').evaluate((e) => e.title || e.dataset.tip || ''), /^From Demo consumption tracker/);
  // Receive this month opens the plan's review first (1.74): every state of it; this month's screen one click away.
  await app.getByTestId('orders-receive-month').click();
  const planReview = app.getByTestId('review-dialog');
  await planReview.getByTestId('rv-review').waitFor({ timeout: 60000 });
  assert.deepEqual(await planReview.getByTestId('rv-line').evaluateAll((els) => els.map((e) => [e.dataset.ref, e.dataset.state])), [
    ['rp_demo_1', 'ready'], ['rp_demo_6', 'ready'], ['rp_demo_7', 'check'], ['rp_demo_2', 'blocked'], ['rp_demo_8', 'blocked'], ['rp_demo_9', 'blocked'],
  ]);
  assert.deepEqual(await planReview.locator('[data-testid="rv-line"][data-state="blocked"] [data-testid="rv-reason-text"]').evaluateAll((els) => els.map((e) => e.dataset.reason)),
    ['rpr.b.over', 'rpr.b.stale', 'rpr.b.unit']);
  for (const id of ['waiting', 'attention', 'not-found']) await planReview.getByTestId(`rv-${id}`).waitFor();
  await shot('92b-demo-review');
  await planReview.getByTestId('rv-without').click();
  const batch = app.getByTestId('batch-dialog');
  const cards = batch.getByTestId('rb-card');
  await cards.first().getByTestId('rb-qty').waitFor({ timeout: 30000 });
  const due = await cards.evaluateAll((els) => els.map((e) => e.dataset.po));
  assert.ok(due.length >= 2, `due this month: ${due}`);
  for (const po of due) await batch.locator(`[data-testid="rb-card"][data-po="${po}"]`).getByTestId('rb-qty').fill('1');
  await batch.getByTestId('rb-book').click();
  assert.match(await app.locator('.modal', { has: app.getByTestId('confirm-ok') }).innerText(), /This is the demo: nothing is sent to Talentia/);
  await app.getByTestId('confirm-ok').click();
  await batch.getByTestId('rb-report').waitFor({ timeout: 60000 });
  assert.deepEqual(await batch.getByTestId('rb-outcome').evaluateAll((els) => [...new Set(els.map((e) => e.dataset.state))]), ['booked']);
  await shot('93-demo-received');
  await batch.getByTestId('rb-close').click();
  await watchSave();
  await table.locator('tr[data-po="90100"]').getByTestId('po-open').click();
  await page.waitFor();
  await page.getByTestId('pd-tab-notes').click();
  const shared = page.getByTestId('po-shared-notes');
  await shared.getByTestId('po-shared-add').click();
  await shared.getByTestId('po-shared-title').fill('Next review');
  await shared.getByTestId('po-shared-input').fill('Monday 10:00');
  await app.evaluate(() => window.__e2eSave.note('the save is pressed'));
  await shared.getByTestId('po-shared-save').click();
  await whySaved('Note added to PO 90100 in the demo: nothing was sent to Talentia');
  await app.keyboard.press('Escape');
  await app.getByTestId('stage-approval').click();
  await table.locator('tr[data-po="95980"]').getByTestId('po-open').click();
  await page.waitFor();
  await page.getByTestId('pd-tab-files').click();
  const files = page.getByTestId('po-attachments');
  await files.getByTestId('attachments-add').waitFor({ timeout: 30000 });
  await files.getByTestId('attachments-input').setInputFiles([{ name: 'Quote.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 quote') }]);
  // Added once agreed; the demo does not say it is shared with anyone.
  assert.match(await app.locator('.modal', { has: app.getByTestId('confirm-ok') }).innerText(), /made-up PO 95980 only\. Nothing is sent to Talentia/);
  await app.getByTestId('confirm-ok').click();
  await files.locator('[data-state="kept"]').first().waitFor({ timeout: 30000 });
  await app.keyboard.press('Escape');

  // A new PO, on one page with the demo's live lists, created in the demo's Talentia.
  const pick = async (testId, query, code) => {
    const box = app.getByTestId(testId);
    const input = box.getByTestId(`${testId}-input`);
    await input.click();
    if (query) await input.fill(query);
    await box.locator(`.combo-opt[data-code="${code}"]`).click({ timeout: 15000 });
    await box.getByTestId(`${testId}-selected`).waitFor();
  };
  await app.getByTestId('nav-new').click();
  await app.getByTestId('create-mode-page').click();
  await app.getByTestId('supplier').waitFor();
  await pick('supplier', 'north', 'SUP-TEST-1');
  await app.getByTestId('description').fill('PRJ-01004 - Data Engineer - Q1');
  await app.getByTestId('realizationDate').fill(localDay());
  await pick('department', 'entity', 'TEST-ENTITY');
  await pick('nature', '', 'AUTRE');
  await pick('category', '', 'HONORAIRE');
  await pick('subcategory', '', 'HONO_IT');
  await pick('item', '', 'TEST-CATEGORY');
  await app.getByTestId('copy-description').click();
  await app.getByTestId('quantity').fill('60');
  await pick('unit', '', 'J');
  await app.getByTestId('unitPrice').fill('720');
  await app.getByTestId('unitPrice').blur();
  await app.waitForFunction(() => !document.querySelector('[data-testid="review-button"]')?.disabled, null, { timeout: 30000 });
  await app.getByTestId('review-button').click();
  const sendBox = app.getByTestId('review-modal');
  await sendBox.waitFor();
  // It says it is the demo, as information: the warning of a real purchase order is an organization's only.
  const said = sendBox.getByTestId('review-warning');
  assert.match(await said.innerText(), /This is the demo: the purchase order is made up and nothing is sent to Talentia/);
  assert.deepEqual(await said.evaluate((e) => [e.classList.contains('info'), e.classList.contains('warn')]), [true, false]);
  assert.doesNotMatch(await sendBox.innerText(), /real purchase order|cannot undo/);
  await sendBox.getByTestId('confirm-checkbox').check();
  await app.waitForFunction(() => !document.querySelector('[data-testid="dup-checking"]'), null, { timeout: 30000 });
  if (await sendBox.getByTestId('duplicate-ack').count()) await sendBox.getByTestId('duplicate-ack').check();
  await sendBox.getByTestId('send-button').click();
  await sendBox.getByTestId('send-result').waitFor({ timeout: 60000 });
  assert.match((await sendBox.getByTestId('po-number').innerText()).trim(), /^\d{5}$/);
  await shot('94-demo-created');
  await app.keyboard.press('Escape');

  // A price with more decimals than Talentia takes stays as typed (1.93.1), never shown rounded beside its message.
  await app.getByTestId('nav-new').click();
  await pick('supplier', 'north', 'SUP-TEST-1');
  await pick('department', 'entity', 'TEST-ENTITY');
  await app.getByTestId('unitPrice').fill('12.345');
  await app.getByTestId('unitPrice').blur();
  assert.equal(await app.getByTestId('unitPrice').inputValue(), '12.345');
  // Codes filled under a nature do not follow another one, even when the nature is cleared first (1.93.1).
  await pick('nature', '', 'AUTRE');
  await pick('category', '', 'HONORAIRE');
  await app.getByTestId('nature').getByRole('button', { name: 'Change' }).click();
  await pick('nature', '', 'LOYER');
  assert.equal(await app.evaluate(() => window.__poBoost.draft.lines[0].category), null);

  // Settings: the demo, and the way to the organization's own settings.
  await app.goto(`chrome-extension://${extId}/app.html#settings?tab=org`);
  const card = app.getByTestId('org-card');
  await card.waitFor();
  assert.match(await card.innerText(), /Demo: made-up purchase orders/);
  assert.equal(await card.getByTestId('org-change').innerText(), 'Set up your organization');
  assert.equal(await card.getByTestId('org-export').count(), 0);
  // Nothing went out, and nothing of the demo went into this browser's own storage.
  assert.deepEqual(outside, []);
  const local = await app.evaluate(() => chrome.storage.local.get(null));
  assert.deepEqual(Object.keys(local).sort(), ['orgSettings']);
  // Opened in the language chosen on the first setup screen.
  await app.evaluate(async () => { await chrome.storage.session.clear(); await chrome.storage.local.set({ settings: { lang: 'fr' } }); });
  await app.reload();
  await app.getByTestId('demo-chip').waitFor({ timeout: 20000 });
  assert.equal(await app.evaluate(() => document.documentElement.lang), 'fr');
  assert.deepEqual(scriptErrors, []);
});

test('the demo: an e-mail not sent yet is kept while its window is closed, in this page only', async () => {
  // Reloaded above: its welcome again.
  await app.getByTestId('welcome-advanced').click();
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-all').click();
  const action = app.getByTestId('talentia-table').locator('tr[data-po="95986"]').getByTestId('lc-next');
  await action.click({ timeout: 30000 });
  await app.getByTestId('mail-message').waitFor({ timeout: 30000 });
  await app.getByTestId('mail-message').fill('Made-up words kept for later. 95986');
  await app.waitForTimeout(500);
  await app.getByTestId('mail-close').click();
  await app.getByTestId('mail-dialog').waitFor({ state: 'detached' });
  await action.click();
  await app.getByTestId('mail-draft').waitFor({ timeout: 30000 });
  assert.equal(await app.getByTestId('mail-message').inputValue(), 'Made-up words kept for later. 95986');
  const session = await app.evaluate(() => chrome.storage.session.get(null));
  assert.deepEqual(Object.keys(session).filter((k) => k.startsWith('vdocMailDraft')), []);
  await app.getByTestId('mail-close').click();
  assert.deepEqual(outside, []);
  assert.deepEqual(scriptErrors, []);
});

test('the demo early in a year: its budget lines follow the fiscal year start chosen in Settings (1.101.1)', async () => {
  await app.clock.setFixedTime(new Date(2027, 0, 2, 10));
  await app.reload();
  await app.getByTestId('demo-chip').waitFor({ timeout: 20000 });
  // Once the list is read in full: one line over its budget, one near it, as on any other day.
  const believable = async (when) => {
    await app.getByTestId('nav-budgets').click();
    const level = async (key) => app.getByTestId('budgets').locator(`[data-testid="bb-row"][data-key="${key}"]`).getAttribute('data-level', { timeout: 1000 }).catch(() => null);
    let seen = null;
    await until(async () => {
      const read = await app.evaluate(() => !!window.__poBoost.service.closedOrders);
      seen = [Number(await app.getByTestId('bl-kpi-ordered').getAttribute('data-value', { timeout: 1000 }).catch(() => -1)) > 0, await level('BL-00019'), await level('BL-00011')];
      return read && seen.join() === 'true,over,alert';
    }, { what: when, timeout: 60000 }).catch((err) => { throw new Error(`${err.message}: ${seen}; ${scriptErrors.join(' ')}`); });
  };
  await believable('January');
  await app.getByTestId('nav-settings').click();
  await app.getByTestId('settings-tab-receipts').click();
  await pickFrom(app.getByTestId('pref-fy-start'), '4');
  await believable('the fiscal year from April');
  assert.deepEqual(outside, []);
  assert.deepEqual(scriptErrors, []);
});
