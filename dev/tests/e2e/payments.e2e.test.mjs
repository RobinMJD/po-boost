// End-to-end test of the invoice payments (1.98): nothing of them until turned on in Settings (and no read of VDoc's
// invoice table), then each invoice's state on the PO, the invoices to check, the payment delays by supplier, and Budgets'
// invoiced and paid amounts. Against the local mock. Screenshots go to $E2E_SHOTS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { openPoBoost, until, pickFrom } from '../helpers/e2e.mjs';
import { todayIso } from '../../../extension/lib/format.js';

const shots = process.env.E2E_SHOTS;
const shot = async (page, name) => {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await page.evaluate?.(() => document.querySelectorAll('.toasts .toast, [data-testid="tooltip"]').forEach((el) => { el.hidden = true; }));
  await page.screenshot({ path: path.join(shots, `${name}.png`) });
};

// Local days, as PO Boost counts them.
const day = (n) => {
  const at = new Date();
  at.setDate(at.getDate() + n);
  return todayIso(at);
};
const year = String(new Date().getFullYear());
const ORDERS = [{
  numeroEngagement: '95990', libelle: 'Made-up consulting', raisonSocialeTiers: 'SUP-TEST-1', statusEngagement: '2',
  montantEngage: 12000, montantReception: 6000, lines: [{ referenceExterne: 'BL-00001', quantite: 1, prixUnitaire: 12000 }],
  receipts: [{ amount: 6000, date: day(-60), by: 'SYSTEM' }],
  invoices: [
    { number: 'INV-TEST-1', date: day(-60), amount: 1000, due: day(-30), receipt: 1 },
    { number: 'INV-TEST-2', date: day(-70), amount: 2000, due: day(-40), paid: day(-30), receipt: 1 },
  ],
  vdocInvoices: [{ number: 'INV-TEST-3', date: day(-20), amount: 3000, due: day(5) }],
}];
const connected = (page) => page.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });

test('invoice payments: off until turned on, then on the PO, the invoices page and Budgets', async () => {
  const scriptErrors = [];
  const mock = await startMockTalentia({ port: 0, autoSignedIn: true, orders: ORDERS });
  mock.state.looseInvoices = [{ number: 'INV-TEST-9', piece: '690001', date: day(-10), amount: 500, supplier: 'SUP-TEST-2', due: day(40) }];
  const tableReads = () => mock.state.requests.filter((r) => r.path.startsWith('/vdoc/navigation/sql')).length;
  let close = null;
  try {
    const po = await openPoBoost({ name: 'payments', build: { base: mock.url, org: mockOrganization(mock.url, { invoices: true }) }, errors: scriptErrors });
    close = po.close;
    const app = po.app;
    await app.emulateMedia({ colorScheme: 'light', reducedMotion: process.env.E2E_MOTION ? 'no-preference' : 'reduce' });
    const id = (name) => app.getByTestId(name);
    await id('welcome-advanced').click({ timeout: 20000 });
    await connected(app);

    // Off: nothing of the options, and no read of the table.
    await id('nav-orders').click();
    const row = app.locator('tr[data-po="95990"]');
    await row.waitFor({ timeout: 20000 });
    assert.equal(await id('orders-invoices').count(), 0);
    await row.getByTestId('po-open').click();
    await id('po-details').getByTestId('po-sections').waitFor({ timeout: 20000 });
    assert.equal(await id('po-payments').count(), 0);
    assert.equal(tableReads(), 0, 'no read while off');
    await app.keyboard.press('Escape');

    // Budgets has no switch: its invoiced and paid amounts show with them off.
    await app.evaluate((y) => chrome.storage.local.set({ budgetBook: { v: 1, lines: [{ id: 'BL-00001', name: 'Made-up line', costCenter: '', years: { [y]: { budget: 20000 } } }], converted: {}, notice: false } }), year);
    await app.reload();
    await connected(app);
    await id('nav-budgets').click();
    const total = id('bb-invoiced-total');
    await total.waitFor({ timeout: 30000 });
    // The PO's lines say which budget line it goes to.
    await id('bb-read').click({ timeout: 30000 });
    await until(async () => (await total.getAttribute('data-invoiced')) === '6000', { what: 'the invoiced total', timeout: 30000 });
    assert.equal(await total.getAttribute('data-paid'), '2000');
    assert.equal(await id('bb-unmatched').locator('[data-why="noPo"]').getAttribute('data-count'), '1');
    await shot(app, 'pay-budgets-en');

    await app.goto(app.url().replace(/#.*$/, '#settings?tab=features'));
    const options = id('payment-options');
    await options.waitFor();
    await options.scrollIntoViewIfNeeded();
    await shot(app, 'pay-settings-off-en');
    for (const f of ['payStatus', 'payToCheck', 'payDelays']) {
      assert.equal(await id(`feature-${f}`).isChecked(), false, f);
      await id(`feature-${f}`).check();
      await until(async () => (await app.evaluate(async () => (await chrome.storage.local.get('settings')).settings?.features))?.[f] === true, { what: `${f} saved` });
    }
    await options.scrollIntoViewIfNeeded();
    await shot(app, 'pay-settings-en');

    await id('nav-orders').click();
    await row.waitFor();
    await id('orders-invoices').waitFor();
    await row.getByTestId('po-open').click();
    const block = id('po-payments');
    await block.getByTestId('pay-coverage').waitFor({ timeout: 20000 });
    const kinds = () => block.getByTestId('pay-state').evaluateAll((els) => els.map((e) => e.dataset.kind).sort());
    assert.deepEqual(await kinds(), ['due', 'overdue', 'paid']);
    assert.match(await block.innerText(), /Overdue by 30 days \(due \d{4}-\d{2}-\d{2}\)[\s\S]*Due \d{4}-\d{2}-\d{2}/);
    await block.scrollIntoViewIfNeeded();
    await shot(app, 'pay-po-en');
    await app.keyboard.press('Escape');

    await id('orders-invoices').click();
    const page = id('invoices');
    await page.getByTestId('pay-coverage').waitFor({ timeout: 20000 });
    const count = async (name) => Number(await id(`inv-${name}`).getAttribute('data-count'));
    assert.deepEqual([await count('overdue'), await count('due-soon'), await count('no-po')], [1, 1, 1]);
    assert.match(await id('inv-overdue-total').innerText(), /1,000/);
    await shot(app, 'pay-check-en');
    await id('inv-tab-delays').click();
    const delay = app.locator('[data-testid="inv-delay"][data-supplier="SUP-TEST-1"]');
    await delay.waitFor();
    assert.match(await delay.innerText(), /SUP-TEST-1\s+1\s+1\s+10 d late/);
    await shot(app, 'pay-delays-en');

    // The advanced filters, as on Purchase orders: by invoice number, on both tabs, the totals saying what they leave out.
    await id('inv-tab-check').click();
    await id('inv-advanced').click();
    await pickFrom(id('advanced-filters').locator('[data-testid="af-block"][data-field=""] [data-testid="af-field"]'), 'inv:number');
    await id('advanced-filters').getByTestId('af-text').fill('TEST-3');
    await id('af-apply').click();
    await id('advanced-filters').waitFor({ state: 'detached' });
    assert.deepEqual([await count('overdue'), await count('due-soon'), await count('no-po')], [0, 1, 0]);
    assert.equal(Number(await id('inv-hidden').getAttribute('data-count')) > 1, true);
    await shot(app, 'pay-filtered-en');
    await id('af-remove-inv:number').click();
    assert.deepEqual([await count('overdue'), await count('due-soon'), await count('no-po')], [1, 1, 1]);
    await id('inv-tab-delays').click();

    // French.
    await id('nav-budgets').click();
    await id('lang-fr').click();
    await until(async () => (await app.evaluate(async () => (await chrome.storage.local.get('settings')).settings?.lang)) === 'fr');
    await id('bb-invoiced-total').waitFor({ timeout: 30000 });
    await shot(app, 'pay-budgets-fr');
    await id('nav-orders').click();
    await id('orders-invoices').click();
    await page.getByTestId('pay-coverage').waitFor({ timeout: 20000 });
    await id('inv-tab-check').click();
    await shot(app, 'pay-check-fr');
    await id('inv-tab-delays').click();
    await delay.waitFor();
    await shot(app, 'pay-delays-fr');
    await id('inv-back').click();
    await row.getByTestId('po-open').click();
    await block.getByTestId('pay-coverage').waitFor({ timeout: 20000 });
    await block.scrollIntoViewIfNeeded();
    await shot(app, 'pay-po-fr');
    await app.keyboard.press('Escape');
    // Signed out of VDoc: the chips by the receipts' invoices come from the saved copy, and say its date.
    mock.expire('vdoc');
    await app.evaluate(() => chrome.storage.session.remove('vdocInvoices'));
    await app.reload();
    await connected(app);
    await id('nav-orders').click();
    await row.getByTestId('po-open').click();
    await id('po-payments').getByTestId('pay-signed-out').waitFor({ timeout: 20000 });
    await id('pd-tab-receipts').click();
    await id('pay-as-of').first().waitFor({ timeout: 20000 });
    assert.match(await id('pay-as-of').first().innerText(), /\d{4}-\d{2}-\d{2}$/);
    await app.keyboard.press('Escape');
    await app.goto(app.url().replace(/#.*$/, '#settings?tab=features'));
    await options.waitFor();
    await options.scrollIntoViewIfNeeded();
    await shot(app, 'pay-settings-fr');
    assert.deepEqual(scriptErrors, []);
  } finally {
    await close?.();
    await mock.close();
  }
});

test('invoice payments without their VDoc settings: the switches say so and do nothing', async () => {
  const scriptErrors = [];
  const mock = await startMockTalentia({ port: 0, autoSignedIn: true, orders: ORDERS });
  let close = null;
  try {
    const po = await openPoBoost({ name: 'payments-none', build: { base: mock.url, org: mockOrganization(mock.url) }, errors: scriptErrors });
    close = po.close;
    const app = po.app;
    const id = (name) => app.getByTestId(name);
    await id('welcome-advanced').click({ timeout: 20000 });
    await connected(app);
    await id('nav-settings').click();
    await app.goto(app.url().replace(/(#.*)?$/, '#settings?tab=features'));
    await id('payments-needs-settings').waitFor();
    for (const f of ['payStatus', 'payToCheck', 'payDelays']) assert.equal(await id(`feature-${f}`).isDisabled(), true, f);
    assert.deepEqual(scriptErrors, []);
  } finally {
    await close?.();
    await mock.close();
  }
});
