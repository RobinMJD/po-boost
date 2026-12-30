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
  numeroEngagement: n, libelle, statusEngagement: '2', fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'ACME',
  // Not sent yet: the history holds no send (the mock's default one for an approved PO does).
  vdoc: {
    state: VDOC_STATES.mail, step: MAIL_STEP, waitingFor: ['John DOE'],
    history: [{ decision: 'Demande de validation', by: 'System Administrator', at: '01/12/2026 09:00', as: 'Utilisateur' }],
  },
});
const row = (n) => app.getByTestId('talentia-table').locator(`tr[data-po="${n}"]`);
const dialog = () => app.getByTestId('mail-dialog');
// When the window does not get there, what it says instead.
const stateIs = (state) => app.waitForFunction((s) => document.querySelector('[data-testid="mail-dialog"]')?.dataset.state === s, state, { timeout: 30000 })
  .catch(async (cause) => {
    const said = await app.evaluate(() => {
      const modal = document.querySelector('[data-testid="mail-dialog"]');
      return modal ? `${modal.dataset.state}: ${modal.innerText.slice(0, 400)}` : 'no window';
    });
    throw new Error(`the window is not "${state}" but ${said}`, { cause });
  });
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
  await mock.setScenario({ orders: [po('96001', 'Made-up chairs'), po('96002', 'Made-up desks')], companyChoices: ['999001', '999002'] });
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
  await app.getByTestId('mail-contacts').getByText('Last used').waitFor();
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

// Which element of the window has the focus: '' when it is outside it.
const focused = () => app.evaluate(() => {
  const at = document.activeElement;
  const modal = document.querySelector('[data-testid="mail-dialog"]');
  return modal && modal.contains(at) ? at.dataset.testid || at.className || at.nodeName : '';
});
// The dialog ignores a key's activation just after it opened.
const keysTaken = () => app.waitForFunction(() => Date.now() >= Number(document.querySelector('[data-testid="mail-dialog"]')?.dataset.keysFrom));
const press = async (locator, key = 'Enter') => {
  await locator.focus();
  await app.keyboard.press(key);
};

test('by keyboard the focus stays in the window; a number used by two companies has both sent, one after the other', async () => {
  const lamps = { ...po('96003', 'Made-up lamps'), fkSociete: '999001', vdocMail: { messages: { 5: 'Made-up text for the orders desk. 96003' } } };
  await mock.setScenario({ vdocMail: null, orders: [lamps, { ...po('96003', 'Made-up shelves'), fkSociete: '999002' }] });
  await app.getByTestId('orders-refresh').click();
  const rows = row('96003').getByTestId('lc-next').filter({ hasText: 'Send to supplier' });
  await until(async () => (await rows.count()) === 2, 'both POs listed');
  // Every state the window goes through, and whether the focus was in it.
  await app.evaluate(() => {
    window.__focus = [];
    new MutationObserver(() => {
      const modal = document.querySelector('[data-testid="mail-dialog"]');
      const state = modal?.dataset.state;
      // A moment later (a window just opened takes the focus after 30 ms), and while it is still there.
      if (state && window.__focus.at(-1)?.[0] !== state) setTimeout(() => { if (modal.isConnected) window.__focus.push([state, modal.contains(document.activeElement)]); }, 60);
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state'] });
  });

  await press(rows.first());
  await stateIs('form');
  await keysTaken();
  assert.ok(await focused(), 'the focus is in the window once the text is read');
  // The text of the contact picked replaces an unchanged one only; a changed one stays, and the difference is said.
  const pick = async (name) => press(app.getByTestId('mail-contact').filter({ hasText: name }).locator('input'), 'Space');
  await pick('Sales team');
  await app.getByTestId('mail-message').fill('My own words for 96003.');
  await pick('Orders desk');
  await app.getByTestId('mail-text-note').filter({ hasText: 'differs' }).waitFor();
  assert.equal(await app.getByTestId('mail-message').inputValue(), 'My own words for 96003.');
  await press(app.getByTestId('mail-restore'));
  assert.equal(await app.getByTestId('mail-message').inputValue(), 'Made-up text for the orders desk. 96003');

  await until(async () => !(await app.getByTestId('mail-review').isDisabled()), 'the e-mail can be reviewed');
  await press(app.getByTestId('mail-review'));
  await stateIs('confirm');
  assert.equal(await focused(), 'mail-back');
  await until(async () => !(await app.getByTestId('mail-send').isDisabled()), 'Send is ready');
  const before = sends();
  await press(app.getByTestId('mail-send'));
  await stateIs('sent');
  assert.equal(sends(), before + 1);
  assert.ok(await focused(), 'the focus is in the window once sent');

  // The other company's PO of the same number is offered next.
  await press(app.getByTestId('mail-next'));
  await stateIs('form');
  assert.match(await app.getByTestId('mail-message').inputValue(), /96003/);
  await app.getByTestId('mail-close').click();
  await dialog().waitFor({ state: 'detached' });

  await mock.setScenario({ vdocMail: 'dropped' });
  const left = row('96003').getByTestId('lc-next').filter({ hasText: 'Send to supplier' });
  await until(async () => (await left.count()) === 1, 'the sent one is read again');
  await press(left);
  await stateIs('form');
  await keysTaken();
  await pick('Sales team');
  await until(async () => !(await app.getByTestId('mail-review').isDisabled()), 'the e-mail can be reviewed');
  await press(app.getByTestId('mail-review'));
  await stateIs('confirm');
  await until(async () => !(await app.getByTestId('mail-send').isDisabled()), 'Send is ready');
  await press(app.getByTestId('mail-send'));
  await stateIs('sending');
  assert.match(await focused(), /mail-wait/);
  for (const key of ['Shift+Tab', 'Shift+Tab', 'Tab', 'Tab']) {
    await app.keyboard.press(key);
    assert.ok(await focused(), `${key} stays in the window during a send`);
  }
  await stateIs('uncertain');
  assert.ok(await focused(), 'the focus is in the window when it cannot tell');
  const states = await app.evaluate(() => window.__focus);
  assert.ok(states.some(([s]) => s === 'sending'), JSON.stringify(states));
  assert.deepEqual(states.filter(([, held]) => !held), [], JSON.stringify(states));
  // Escape closes it and the focus goes back to what opened it.
  await app.keyboard.press('Escape');
  await dialog().waitFor({ state: 'detached' });
  await until(async () => app.evaluate(() => document.activeElement?.dataset.testid === 'lc-next'), 'the focus is back on the row');
});

test('the confirmation shows the contact entry that is posted, whole when it cannot be split for sure', async () => {
  const entries = { 1: 'A/B Sales / sales/eu@supplier.example.com', 2: 'North / South / desk@supplier.example.com' };
  await mock.setScenario({ vdocMail: null, orders: [{ ...po('96004', 'Made-up stools'), vdocMail: { contacts: entries } }] });
  await app.getByTestId('orders-refresh').click();
  await row('96004').getByTestId('lc-next').filter({ hasText: 'Send to supplier' }).click();
  await stateIs('form');
  const confirming = async (n) => {
    await app.getByTestId('mail-contacts').locator(`input[value="${n}"]`).check();
    await until(async () => !(await app.getByTestId('mail-review').isDisabled()), 'the e-mail can be reviewed');
    await app.getByTestId('mail-review').click();
    await stateIs('confirm');
    assert.equal(await app.getByTestId('mail-sum-to').innerText(), entries[n]);
    return (await app.getByTestId('mail-recipients').innerText()).split('\n').map((l) => l.trim()).filter(Boolean);
  };
  assert.deepEqual(await confirming(2), [entries[2]]);
  await app.getByTestId('mail-back').click();
  await stateIs('form');
  assert.deepEqual(await confirming(1), ['A/B Sales', 'sales/eu@supplier.example.com']);
  await app.getByTestId('mail-send').click();
  await stateIs('sent');
  const { body } = mock.state.requests.findLast((r) => r.body?.includes('WID=WID_S_'));
  assert.equal(new URLSearchParams(body).get('VDP10_text'), entries[1]);
  await app.getByTestId('mail-close').click();
  await dialog().waitFor({ state: 'detached' });
});

test('a send that cannot be told is checked for whoever sent it only: another VDoc account is shown none of it', async () => {
  await mock.setScenario({ vdocMail: 'dropped', orders: [po('96005', 'Made-up shades')] });
  await app.getByTestId('orders-refresh').click();
  await row('96005').getByTestId('lc-next').filter({ hasText: 'Send to supplier' }).click();
  await stateIs('form');
  await app.getByTestId('mail-contact').filter({ hasText: 'Sales team' }).click();
  await app.getByTestId('mail-message').fill('My words for 96005.');
  await until(async () => !(await app.getByTestId('mail-review').isDisabled()), 'the e-mail can be reviewed');
  await app.getByTestId('mail-review').click();
  await stateIs('confirm');
  await app.getByTestId('mail-send').click();
  await stateIs('uncertain');

  // VDoc then shows it sent, and is signed in as somebody else.
  const order = mock.state.orders.find((o) => o.raw.numeroEngagement === '96005');
  order.vdoc = { ...order.vdoc, state: VDOC_STATES.sent, step: 'Terminé', waitingFor: [] };
  order.vdocMail = { sent: { contact: 'Sales team / sales@supplier.example.com', subject: 'Order 96005', message: 'The text VDoc sent' } };
  await mock.setScenario({ vdocMail: null, vdocUser: 'Jane ROE' });
  const drafts = () => app.evaluate(async () => Object.entries(await chrome.storage.session.get()).filter(([key, copy]) => key.startsWith('vdocMailDraft:') && copy.value.message === 'My words for 96005.').length);
  assert.equal(await drafts(), 1);
  await app.evaluate(() => {
    window.__shown = [];
    new MutationObserver(() => {
      const text = document.querySelector('[data-testid="mail-dialog"]')?.textContent || '';
      if (/The text VDoc sent|sales@supplier/.test(text)) window.__shown.push(text);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  for (let i = 0; i < 3; i += 1) {
    await app.getByTestId('mail-check').click();
    await stateIs('uncertain');
  }
  assert.match(await app.getByTestId('mail-changed-hands').innerText(), /Jane ROE/);
  assert.deepEqual(await app.evaluate(() => window.__shown), []);
  assert.equal(await drafts(), 1, 'the draft is the sender’s');

  await mock.setScenario({ vdocUser: undefined });
  await app.getByTestId('mail-check').click();
  await stateIs('uncertain');
  await app.getByTestId('mail-check').click();
  await stateIs('sent');
  assert.equal(await app.getByTestId('mail-sum-message').innerText(), 'The text VDoc sent');
  assert.equal(await drafts(), 0);
  await app.getByTestId('mail-close').click();
  await dialog().waitFor({ state: 'detached' });
});

// The form of PO `n`, with `text` typed, reviewed: one press from being sent.
async function toConfirm(n, text) {
  await app.getByTestId('orders-refresh').click();
  await row(n).getByTestId('lc-next').filter({ hasText: 'Send to supplier' }).click();
  await stateIs('form');
  await app.getByTestId('mail-contact').filter({ hasText: 'Sales team' }).click();
  await app.getByTestId('mail-message').fill(text);
  await until(async () => !(await app.getByTestId('mail-review').isDisabled()), 'the e-mail can be reviewed');
  await app.getByTestId('mail-review').click();
  await stateIs('confirm');
}
const kept = (text) => app.evaluate(async (said) => {
  const drafts = Object.entries(await chrome.storage.session.get()).filter(([key, copy]) => key.startsWith('vdocMailDraft:') && copy.value.message === said);
  return [drafts.length, Object.keys((await chrome.storage.local.get('vdocMailSends')).vdocMailSends || {}).length];
}, text);

// VDoc shows the e-mail of PO `n` as sent.
const sentInVdoc = (n) => {
  const order = mock.state.orders.find((o) => o.raw.numeroEngagement === n);
  order.vdoc = { ...order.vdoc, state: VDOC_STATES.sent, step: 'Terminé', waitingFor: [] };
  order.vdocMail = { sent: { contact: 'Sales team / sales@supplier.example.com', subject: `Order ${n}`, message: 'The text VDoc sent' } };
};
const closeMail = async () => {
  await app.getByTestId('mail-close').click();
  await dialog().waitFor({ state: 'detached' });
};

test('a send that could not be told, then seen as sent as its e-mail is viewed or opened again: its draft goes with it', async () => {
  for (const [n, view] of [['96006', true], ['96007', false]]) {
    const text = `My words for ${n}.`;
    await mock.setScenario({ vdocMail: 'dropped', orders: [po(n, 'Made-up lamps')] });
    await toConfirm(n, text);
    const [, before] = await kept(text);
    await app.getByTestId('mail-send').click();
    await stateIs('uncertain');
    assert.deepEqual(await kept(text), [1, before + 1], n);
    await closeMail();

    sentInVdoc(n);
    await mock.setScenario({ vdocMail: null });
    await app.evaluate(([number, only]) => window.__poBoost.openMail(window.__poBoost.service.orders.find((o) => o.number === number), { view: only }), [n, view]);
    await stateIs('sent');
    assert.equal(await app.getByTestId('mail-sum-message').innerText(), 'The text VDoc sent');
    assert.deepEqual(await kept(text), [0, before], n);
    await closeMail();
  }
});

test('the e-mail of a PO sent in VDoc, only viewed: a draft typed for it stays', async () => {
  const text = 'My words for 96008.';
  await mock.setScenario({ orders: [po('96008', 'Made-up rugs')] });
  await toConfirm('96008', text);
  await app.keyboard.press('Escape');
  await dialog().waitFor({ state: 'detached' });
  sentInVdoc('96008');
  await app.evaluate(() => window.__poBoost.openMail(window.__poBoost.service.orders.find((o) => o.number === '96008'), { view: true }));
  await stateIs('sent');
  assert.equal((await kept(text))[0], 1);
  await closeMail();
});

// Another tab's "This is me" gives the owner another name in VDoc while a send is being marked in this one: this tab's
// VDoc session is then somebody else's.
test('"This is me" pressed in another tab as a send is marked: nothing is sent, no marker stays, the text is kept', async () => {
  const text = 'My words for 96009.';
  await mock.setScenario({ orders: [po('96009', 'Made-up clocks')] });
  await toConfirm('96009', text);
  const [, before] = await kept(text);
  const posted = sends();

  await mock.setScenario({ vdocUser: 'Jane ROE' });
  const other = await app.context().newPage();
  try {
    await other.goto(app.url());
    const thisIsMe = other.getByTestId('vdoc-banner').getByTestId('vdoc-this-is-me');
    await thisIsMe.waitFor({ timeout: 30000 });
    await mock.setScenario({ vdocUser: undefined });
    await app.bringToFront();

    // The marker's write is held: the name the other tab writes waits for it, and is written before the post may leave.
    await app.evaluate(() => {
      const { local } = chrome.storage;
      const set = local.set.bind(local);
      const go = new Promise((resolve) => { window.__resume = resolve; });
      local.set = async (values) => {
        if (values.vdocMailSends) {
          window.__marking = true;
          await go;
          local.set = set;
        }
        return set(values);
      };
    });
    await app.getByTestId('mail-send').click();
    await app.waitForFunction(() => window.__marking);
    await thisIsMe.evaluate((button) => button.click());
    await app.waitForFunction(async () => (await navigator.locks.query()).pending.some((l) => l.name === 'po-boost-data' && l.mode === 'exclusive'));
    await app.evaluate(() => window.__resume());

    await stateIs('other_user');
    assert.match(await app.getByTestId('mail-problem').innerText(), /Nothing was sent\.[\s\S]*John DOE/);
    assert.equal(sends(), posted);
    assert.deepEqual(await kept(text), [1, before]);
    assert.equal(await app.evaluate(async () => (await chrome.storage.local.get('dataOwner')).dataOwner.vdocName), 'Jane ROE');
  } finally {
    await other.close();
  }
  // The name is theirs again: the same step, with the text typed.
  await dialog().getByTestId('vdoc-this-is-me').click();
  await stateIs('form');
  assert.equal(await app.getByTestId('mail-message').inputValue(), text);
  assert.equal(sends(), posted);
  await closeMail();
});

// What is read may reach the window when VDoc's session is already another one: checked again as it arrives.
test('an e-mail read for somebody who is no longer there is not shown, nor taken as settled; for its sender it is, the window closed meanwhile or not', async () => {
  const seen = await app.evaluate(async () => {
    const { openMailDialog } = await import(chrome.runtime.getURL('ui/vdoc-mail.js'));
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const got = { status: 'sent', settled: true, docId: '1', url: '', who: {}, sent: { contact: 'Desk', subject: 'Private', message: 'Private', files: [] } };
    const open = async (load, view, own, closed = '') => {
      let settled = 0;
      const vdoc = Object.assign(new EventTarget(), { state: {}, stand: () => 'other', documentUrl: () => null, taskUrl: () => null, details: async () => { settled += 1; } });
      const ctx = { vdoc, settings: {}, service: { orders: [] }, vdocMail: { load: async () => (await wait(20), load), viewSent: async () => (await wait(20), load), check: async () => (await wait(20), got), same: () => true, isOwn: () => own } };
      const modal = openMailDialog(ctx, { number: '1' }, { view });
      if (closed === 'reading') modal.close();
      await wait(80);
      modal.el.querySelector('[data-testid="mail-check"]')?.click();
      if (closed === 'checking') modal.close();
      await wait(100);
      const said = [modal.el.dataset.state, modal.el.textContent.includes('Private'), settled];
      modal.close();
      return said;
    };
    const unknown = { status: 'unknown', docId: '1' };
    return [await open(unknown, false, false), await open(got, false, false), await open(got, true, false), await open(unknown, false, true),
      ...(await Promise.all([open(got, true, true, 'reading'), open(got, false, true, 'reading'), open(unknown, false, true, 'checking')])).map((said) => said[2])];
  });
  assert.deepEqual(seen, [['uncertain', false, 0], ['who-changed', false, 0], ['who-changed', false, 0], ['sent', true, 1], 1, 1, 1]);
});

// "Nothing was sent" is never put before an answer that says a send is there or under way; and a longer number is not the PO's.
test('after "Send now", what VDoc shows of another send is told as it is; a longer number does not name the PO', async () => {
  const said = await app.evaluate(async () => {
    const { openMailDialog } = await import(chrome.runtime.getURL('ui/vdoc-mail.js'));
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const run = async (answer, message) => {
      const contact = { key: '1', raw: 'Desk / desk@supplier.example.com', name: 'Desk', emails: ['desk@supplier.example.com'], people: 1 };
      const load = { status: 'ready', docId: '1', url: '', subject: 'Order', message, contacts: [contact], chosen: '1', textFor: '1', files: [], who: {} };
      const vdoc = Object.assign(new EventTarget(), { state: {}, stand: () => 'mine', documentUrl: () => null, taskUrl: () => null });
      const ctx = { vdoc, settings: {}, service: { orders: [] }, vdocMail: { load: async () => load, send: async () => answer, same: () => true, isOwn: () => true } };
      const modal = openMailDialog(ctx, { number: '777' });
      await wait(50);
      const press = (id) => modal.el.querySelector(`[data-testid="${id}"]`).click();
      const warned = modal.el.querySelector('[data-testid="mail-warnings"]').textContent.includes('777');
      press('mail-review');
      await wait(700);
      press('mail-send');
      await wait(50);
      const text = modal.el.querySelector('[data-testid="mail-problem"]').textContent;
      modal.close();
      return [answer.status, text.includes('Nothing was sent.'), warned];
    };
    return [await run({ status: 'already_sent' }, 'About 777.'), await run({ status: 'busy' }, 'About 17770'), await run({ status: 'changed', what: 'files' }, 'PO777')];
  });
  assert.deepEqual(said, [['already_sent', false, false], ['busy', false, true], ['changed', true, false]]);
});

// VDoc may answer before the window takes the focus: its form's main button is then disabled.
test('a window whose main button is not ready still takes the focus', async () => {
  const inside = await app.evaluate(async () => {
    const { openModal } = await import(chrome.runtime.getURL('ui/components.js'));
    document.querySelector('[data-testid="nav-orders"]').focus();
    const later = Object.assign(document.createElement('button'), { className: 'btn primary', disabled: true, textContent: 'Later' });
    const modal = openModal({ title: 'Made up', footer: [later] });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const held = modal.el.contains(document.activeElement);
    modal.close();
    return held;
  });
  assert.equal(inside, true);
});

// Whatever has the focus when Tab is pressed: a part focused by the page only, the dialog itself, or something outside.
test('Tab and Shift+Tab stay in the dialog on top, wherever the focus is', async () => {
  await app.evaluate(async () => {
    const { openModal } = await import(chrome.runtime.getURL('ui/components.js'));
    const make = (tag, props) => Object.assign(document.createElement(tag), props);
    window.__dialogs = { openModal, make, say: () => {
      const at = document.activeElement;
      return at === document.body ? 'body' : at.dataset.testid || at.id || at.className;
    } };
    const status = make('p', { id: 'tt-status', tabIndex: -1, textContent: 'Working' });
    const last = make('a', { id: 'tt-link', href: '#orders', textContent: 'Elsewhere' });
    window.__dialogs.modal = openModal({ title: 'Made up', testId: 'tt-dialog', content: status, footer: [make('button', { id: 'tt-first', textContent: 'One' }), last], dismissible: false });
  });
  // From `id` ('' for a control of the page behind), what each key reaches.
  const from = async (id, key) => {
    await app.evaluate((target) => (target ? document.getElementById(target) || document.querySelector(`[data-testid="${target}"]`) : document.querySelector('[data-testid="nav-orders"]')).focus(), id);
    await app.keyboard.press(key);
    return app.evaluate(() => window.__dialogs.say());
  };
  const reached = async (ids) => {
    const got = [];
    for (const id of ids) got.push([id, await from(id, 'Tab'), await from(id, 'Shift+Tab')]);
    return got;
  };
  assert.deepEqual(await reached(['tt-status', 'tt-first', 'tt-link', '']), [
    ['tt-status', 'tt-first', 'tt-link'], ['tt-first', 'tt-link', 'tt-link'], ['tt-link', 'tt-first', 'tt-first'], ['', 'tt-first', 'tt-link']]);

  // One opened over it, that cannot be closed and has nothing to press: it takes the focus and keeps it.
  await app.evaluate(() => {
    const { openModal, make } = window.__dialogs;
    window.__dialogs.top = openModal({ title: 'Made up too', testId: 'tt-top', content: make('p', { textContent: 'Working' }), dismissible: false });
  });
  await until(async () => (await app.evaluate(() => window.__dialogs.say())) === 'tt-top', 'the dialog on top takes the focus');
  assert.deepEqual(await reached(['tt-top', 'tt-first', '']), [['tt-top', 'tt-top', 'tt-top'], ['tt-first', 'tt-top', 'tt-top'], ['', 'tt-top', 'tt-top']]);
  // Closed: the one under it holds the focus again.
  await app.evaluate(() => window.__dialogs.top.close());
  assert.deepEqual(await reached(['']), [['', 'tt-first', 'tt-link']]);
  await app.evaluate(() => window.__dialogs.modal.close());
});

test('no script error', () => {
  assert.deepEqual(scriptErrors, []);
});
