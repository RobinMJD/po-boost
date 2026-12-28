// End-to-end test of the organization settings not set up (1.95): a popup once per set of missing settings, after
// Talentia is connected and never over another dialog; Settings → Organization's card of what each setting turns on. EN
// and FR. Against the local mock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { openPoBoost, until } from '../helpers/e2e.mjs';

const shots = process.env.E2E_SHOTS;
const shot = async (page, name) => {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) });
};
const ORDERS = [{ numeroEngagement: '95990', libelle: 'Made-up consulting', statusEngagement: '2', montantEngage: 12000, montantReception: 0 }];
const connected = (page) => page.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
const afterALook = () => new Promise((resolve) => setTimeout(resolve, 4000));
const ids = (popup) => popup.locator('.orgn-list li').evaluateAll((els) => els.map((e) => e.dataset.testid.replace('org-notice-', '')));
const statuses = (card) => card.locator('[data-status]').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.dataset.testid.replace('orgst-', ''), e.dataset.status])));

async function withPoBoost(org, run) {
  const scriptErrors = [];
  const mock = await startMockTalentia({ port: 0, autoSignedIn: true, orders: ORDERS });
  let close = null;
  try {
    const po = await openPoBoost({ name: 'org-notice', build: { base: mock.url, org: org(mock.url) }, errors: scriptErrors, orgNotice: true });
    close = po.close;
    await po.app.emulateMedia({ colorScheme: 'light', reducedMotion: process.env.E2E_MOTION ? 'no-preference' : 'reduce' });
    await run(po.app, mock);
    assert.deepEqual(scriptErrors, []);
  } finally {
    await close?.();
    await mock.close();
  }
}

// Settings without invoice links, article guide or VDoc's task table and approved step.
const partial = (url) => {
  const org = mockOrganization(url);
  const { tasksBlock, tasksTitle, approvedState, mailWord, ...vdoc } = org.vdoc;
  const { invoiceLinks, ...rest } = org;
  return { ...rest, vdoc };
};

test('the popup waits for the welcome screen, is shown once, again for a setting never announced, and leads to the card in Settings', async () => {
  await withPoBoost(partial, async (app) => {
    const popup = app.getByTestId('org-notice');
    await app.getByTestId('welcome-advanced').waitFor({ timeout: 20000 });
    await connected(app);
    await afterALook();
    assert.equal(await popup.count(), 0, 'not over the welcome screen');
    await app.getByTestId('welcome-advanced').click();
    await popup.waitFor({ timeout: 10000 });
    assert.deepEqual(await ids(popup), ['vdocTasks', 'vdocMail', 'vdocInvoices', 'vdocPayments', 'budgetIds', 'invoiceLinks', 'articleGuide', 'attributes']);
    assert.match(await popup.innerText(), /New options to set up[\s\S]*ask whoever manages PO Boost in your organization\./);
    assert.equal(await popup.getByTestId('org-notice-check').count(), 0, 'no link to read again');
    await shot(app, 'org-notice-en');
    await popup.getByTestId('org-notice-close').click();
    await app.reload();
    await connected(app);
    await afterALook();
    assert.equal(await popup.count(), 0, 'once');

    // French, and a setting missing that was never announced: shown again.
    await app.getByTestId('lang-fr').click();
    await until(async () => (await app.evaluate(async () => (await chrome.storage.local.get('settings')).settings?.lang)) === 'fr');
    // (A day later: 1.96 shows no two popups about the settings within a day.)
    await app.evaluate(() => chrome.storage.local.set({ orgNoticeSeen: ['vdocTasks', 'vdocMail', 'vdocInvoices', 'vdocPayments', 'budgetIds', 'invoiceLinks'], orgPrompts: { at: Date.now() - 25 * 3600e3 } }));
    await app.reload();
    await popup.waitFor({ timeout: 20000 });
    assert.match(await popup.innerText(), /pas encore configurées ici[\s\S]*personne qui gère PO Boost dans votre organisation/);
    await shot(app, 'org-notice-fr');
    await popup.getByTestId('org-notice-open').click();
    const card = app.getByTestId('org-status-card');
    await card.waitFor();
    assert.equal(await popup.count(), 0);
    assert.deepEqual(await statuses(card), {
      vdoc: 'on', vdocTasks: 'limited', vdocMail: 'limited', vdocInvoices: 'limited', vdocPayments: 'off', budgetIds: 'limited', invoiceLinks: 'off', articleGuide: 'off', attributes: 'limited', receipts: 'default', lineLists: 'on',
    });
    assert.equal(await card.getByTestId('orgst-vdoc-hand').count(), 0, 'addresses typed would replace the settings');
    assert.equal(await card.getByTestId('orgst-receipts-hand').count(), 1);
    // The window made tall enough for the whole card, clear of the sticky top bar.
    const size = app.viewportSize();
    if (shots) await app.setViewportSize({ width: size.width, height: 1500 });
    const centre = () => card.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await centre();
    await shot(card, 'org-settings-fr');
    await app.getByTestId('lang-en').click();
    await card.getByText('What your settings turn on').waitFor();
    await centre();
    await shot(card, 'org-settings-en');
    if (shots) await app.setViewportSize(size);
  });
});

test('with Talentia’s address alone: worded as nothing new, and VDoc can be typed in', async () => {
  await withPoBoost((url) => {
    const { format, version, talentia } = mockOrganization(url);
    return { format, version, talentia };
  }, async (app) => {
    await app.getByTestId('welcome-advanced').click({ timeout: 20000 });
    const popup = app.getByTestId('org-notice');
    await popup.waitFor({ timeout: 20000 });
    assert.deepEqual(await ids(popup), ['vdoc', 'budgetIds', 'invoiceLinks', 'articleGuide', 'attributes']);
    assert.doesNotMatch(await popup.innerText(), /New options/);
    await shot(app, 'org-notice-address-only-en');
    await popup.getByTestId('org-notice-open').click();
    const card = app.getByTestId('org-status-card');
    await card.waitFor();
    await card.getByTestId('orgst-vdoc-hand').click();
    const setup = app.getByTestId('setup');
    await setup.getByTestId('setup-form').waitFor();
    assert.equal(await setup.locator('.setup-vdoc').evaluate((e) => e.open), true);
    assert.match(await setup.getByTestId('setup-f-talentia').inputValue(), /^http:\/\/127\.0\.0\.1:\d+/);
  });
});
