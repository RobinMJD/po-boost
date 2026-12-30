// End-to-end test of the PO's e-mail to the supplier sent from PO Boost (1.101, ui/vdoc-mail.js): the window, the one
// confirmation, the only post, a send with no answer, and the draft kept while the window is closed. Against the local
// Talentia and VDoc mock (signed in), in Chrome for Testing; made-up POs, contacts and messages.
// Run: node --test --test-concurrency=1 tests/e2e/vdoc-mail.e2e.test.mjs   (from po-boost/dev). Screenshots go to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { VDOC_STATES, MAIL_STEP } from '../../mock-talentia/vdoc.mjs';
import { openPoBoost, until } from '../helpers/e2e.mjs';

let mock;
let app;
let closeBrowser;
const scriptErrors = [];
const shots = process.env.E2E_SHOTS || '';
const po = (n, libelle) => ({
  numeroEngagement: n, libelle, statusEngagement: '0', fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'ACME',
  vdoc: { state: VDOC_STATES.mail, step: MAIL_STEP, waitingFor: ['John DOE'] },
});
const row = (n) => app.getByTestId('talentia-table').locator(`tr[data-po="${n}"]`);
const dialog = () => app.getByTestId('mail-dialog');
const stateIs = (state) => app.waitForFunction((s) => document.querySelector('[data-testid="mail-dialog"]')?.dataset.state === s, state, { timeout: 30000 });
const sends = () => mock.state.requests.filter((r) => r.method === 'POST' && r.path === '/vdoc/navigation' && r.body.includes('WID=WID_S_')).length;

// The window in both themes.
async function shot(name) {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  for (const scheme of ['light', 'dark']) {
    await app.emulateMedia({ colorScheme: scheme });
    await app.screenshot({ path: path.join(shots, `${name}-${scheme}.png`), animations: 'disabled' });
  }
  await app.emulateMedia({ colorScheme: null });
}

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: [po('96001', 'Made-up chairs'), po('96002', 'Made-up desks')] });
  const org = mockOrganization(mock.url);
  org.vdoc = {
    ...org.vdoc,
    mail: {
      translation: { name: 'Example translator', url: 'https://translate.example.com/' },
      templates: [{ lang: 'de', message: 'Guten Tag,\n\nanbei unsere Bestellung {po}.\n\n{signature}' }],
    },
  };
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'vdoc-mail', build: { base: mock.url, org }, errors: scriptErrors }));
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.getByTestId('welcome').waitFor({ state: 'detached' });
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  await app.evaluate(() => { location.hash = '#orders?stage=all'; });
  await row('96001').waitFor({ timeout: 20000 });
  await until(async () => (await app.getByTestId('orders-refresh').getAttribute('aria-busy')) === 'false', 'the lists read');
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('the next action of a PO to e-mail opens the window; the message changed is sent once, then the next PO is offered', async () => {
  const action = row('96001').getByTestId('lc-next');
  await action.waitFor({ timeout: 30000 });
  assert.equal(await action.evaluate((e) => e.tagName), 'BUTTON');
  assert.match(await action.innerText(), /Send to supplier/);
  await action.click();
  await stateIs('form');
  await app.getByTestId('mail-direct').waitFor();
  assert.equal(await app.getByTestId('mail-translate-link').getAttribute('href'), 'https://translate.example.com/');
  assert.equal(await app.getByTestId('mail-contact').count(), 3, 'no empty or repeated contact');
  assert.equal(await app.getByTestId('mail-review').isDisabled(), true, 'no contact chosen for the user');
  await app.getByTestId('mail-contact').filter({ hasText: 'Sales team' }).click();
  const original = await app.getByTestId('mail-message').inputValue();
  await app.getByTestId('mail-template-de').click();
  assert.match(await app.getByTestId('mail-message').inputValue(), /anbei unsere Bestellung 96001\./);
  await app.getByTestId('mail-restore').click();
  assert.equal(await app.getByTestId('mail-message').inputValue(), original);
  await app.getByTestId('mail-message').fill(`${original}\nThank you for the delivery date.`);
  await shot('mail-dialog');

  await app.getByTestId('mail-review').click();
  await stateIs('confirm');
  assert.match(await app.getByTestId('mail-recipients').innerText(), /sales@supplier\.example\.com/);
  assert.equal(sends(), 0);
  await shot('mail-confirm');
  await app.getByTestId('mail-send').click();
  await stateIs('sent');
  assert.equal(sends(), 1);
  await app.getByTestId('mail-ok').waitFor();
  assert.match(await app.getByTestId('mail-sum-message').innerText(), /Thank you for the delivery date/);
  assert.equal((await app.getByTestId('mail-me').getAttribute('href')).startsWith('mailto:?subject='), true);
  await shot('mail-sent');

  // The next PO of the same supplier: the contact used last is chosen, and marked so.
  await app.getByTestId('mail-next').click();
  await stateIs('form');
  assert.equal(await app.getByTestId('mail-contacts').locator('input:checked').getAttribute('value'), '1');
  await app.getByTestId('mail-contacts').getByText(/Used last|used last/).waitFor();
  assert.equal(sends(), 1, 'nothing sent without its own confirmation');
});

test('a draft is kept while the window is closed; a send without an answer blocks sending again', async () => {
  await app.getByTestId('mail-message').fill('Bitte liefern Sie bis Freitag. 96002');
  await app.waitForTimeout(500);
  await app.getByTestId('mail-close').click();
  await dialog().waitFor({ state: 'detached' });

  await row('96002').getByTestId('lc-next').click();
  await stateIs('form');
  await app.getByTestId('mail-draft').waitFor();
  assert.equal(await app.getByTestId('mail-message').inputValue(), 'Bitte liefern Sie bis Freitag. 96002');

  await mock.setScenario({ vdocMail: 'dropped' });
  await app.getByTestId('mail-review').click();
  await stateIs('confirm');
  await app.getByTestId('mail-send').click();
  await stateIs('uncertain');
  const posted = sends();
  await shot('mail-uncertain');
  await app.getByTestId('mail-check').click();
  await stateIs('uncertain');
  await app.getByTestId('mail-close').click();
  await dialog().waitFor({ state: 'detached' });
  await row('96002').getByTestId('lc-next').click();
  await stateIs('uncertain');
  assert.equal(sends(), posted, 'never posted again');
  await app.getByTestId('mail-close').click();
});

test('no script error', () => {
  assert.deepEqual(scriptErrors, []);
});
