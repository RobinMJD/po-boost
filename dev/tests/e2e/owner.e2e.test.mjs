// End-to-end test of PO owners (1.66): the owner picked from a list (searched, or with the keyboard; everyone Talentia
// names once loaded, when it shares them; someone typed in) is saved as the PO's Talentia text once the user read that
// everyone reads it, and counts everywhere Mine does; one read from Talentia in the background makes a colleague's PO the
// user's; the Owner column; a PO in approval, or a text Talentia refuses, keeps its owner in this browser only; several
// POs at once. Against the local Talentia mock (signed in), in Chrome for Testing; made-up POs and people.
// Run: node --test --test-concurrency=1 tests/e2e/owner.e2e.test.mjs   (from po-boost/dev; E2E_MOTION=1 with motion).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { openPoBoost, pressHandled, localDay } from '../helpers/e2e.mjs';
import { ownerText, OWNER_TITLE } from '../../../extension/lib/owner.js';

let mock;
let app;
let closeBrowser;
const scriptErrors = [];
const shots = process.env.E2E_SHOTS;
const shot = async (name) => {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await app.screenshot({ path: path.join(shots, `${name}.png`) });
};

const today = localDay();
const po = (n, extra) => ({ numeroEngagement: n, libelle: `Owner ${n}`, statusEngagement: '2', montantEngage: 6000, montantReception: 0, dateValidation: today, ...extra });
const colleague = (code) => ({ fkDemandeur: code, createdBy: code.toUpperCase(), fkEmetteur: code });
const textsOf = (n) => mock.state.orders.find((o) => o.raw.numeroEngagement === n).texts;

async function closeDialogs() {
  for (let i = 0; i < 5 && await app.locator('.modal-backdrop').count(); i++) await pressHandled(app, 'Escape');
}
const row = (n) => app.getByTestId('talentia-table').locator(`tr[data-po="${n}"]`);
const toastSaying = (text) => app.locator('.toasts .toast', { hasText: text }).waitFor({ timeout: 20000 });
async function list(stage, scope) {
  await closeDialogs();
  await app.getByTestId('nav-orders').click();
  await app.getByTestId(`stage-${stage}`).click();
  await app.getByTestId(`scope-${scope}`).click();
  await app.waitForFunction(() => !document.querySelector('[data-testid^="stage-wait-"]'), null, { timeout: 30000 });
}
const options = (dialog) => dialog.getByTestId('owner-option').evaluateAll((els) => els.map((e) => [e.dataset.login, e.getAttribute('aria-selected')]));
const saveState = async (dialog) => [await dialog.getByTestId('owner-save').innerText(), await dialog.getByTestId('owner-save').isDisabled()];
const noBadToast = () => app.evaluate(() => !document.querySelector('.toasts .toast[data-kind="bad"]'));
const shown = (n) => app.evaluate((po) => !!document.querySelector(`[data-testid="talentia-table"] tr[data-po="${po}"]`), n);
async function openPo(n) {
  await row(n).waitFor({ timeout: 30000 });
  await row(n).getByTestId('po-open').click();
  const page = app.getByTestId('po-details');
  await page.waitFor();
  return page;
}

// What a dialog (`testId`) holds that is not accessible.
async function auditUi(testId) {
  return app.evaluate((id) => {
    const root = document.querySelector(`[data-testid="${id}"]`);
    const problems = [];
    const show = (el) => el.outerHTML.replace(/\s+/g, ' ').slice(0, 140);
    for (const b of root.querySelectorAll('button')) {
      if (b.getAttribute('type') !== 'button') problems.push(`type: ${show(b)}`);
      if (!(b.textContent || '').trim() && !(b.getAttribute('aria-label') || '').trim()) problems.push(`no name: ${show(b)}`);
    }
    const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
    for (const id of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) problems.push(`duplicate id: ${id}`);
    for (const el of root.querySelectorAll('input, select')) {
      if (el.type === 'hidden' || el.closest('.sr-only')) continue;
      const named = el.labels?.length || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby');
      if (!named) problems.push(`no label: ${show(el)}`);
    }
    return problems;
  }, testId);
}

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  // 97404: Bob's PO, given to the user by a text PO Boost wrote; found by the background scan.
  const given = await ownerText({ company: '999001', number: '97404' }, { login: 'jdoe', name: 'John DOE', by: { login: 'bdurand', name: 'Bob DURAND' }, on: today });
  await mock.setScenario({ orders: [
    po('97401'),
    po('97402', colleague('asmith')),
    po('97403', { statusEngagement: '8', dateValidation: '' }),
    po('97404', { ...colleague('bdurand'), texts: [{ name: given.title, text: given.text, from: today }] }),
    // A colleague whose login is longer than Talentia's lists keep: its requester cut to 10 characters, who entered it whole.
    po('97405', { fkDemandeur: 'mvanderber', createdBy: 'MVANDERBERG', fkEmetteur: 'mvanderber' }),
  ] });
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'owner', build: { base: mock.url }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('an owner picked by searching the list, saved in Talentia once said for everyone; the PO leaves Mine; a PO given to the user, read in the background, joins it', async () => {
  await list('active', 'mine');
  await row('97401').waitFor({ timeout: 30000 });
  assert.equal(await shown('97402'), false, 'a colleague\'s');
  // Read in the background: Bob's PO is the user's. Its text read from the receipts list's "Textes" only: its view never
  // opened, which would have moved its texts to its working copy.
  await row('97404').waitFor({ timeout: 40000 });
  const given = mock.state.orders.find((o) => o.raw.numeroEngagement === '97404');
  assert.equal(mock.state.requests.some((r) => /initSaisie/.test(r.path) && new URL(r.path, mock.url).searchParams.get('id') === given.raw.id), false);
  assert.deepEqual(given.texts.map((x) => x.entityType), ['EngEngagementEntete']);
  // Talentia's users read once the lists are there (1.66, lib/people.js): names shown "First LAST".
  await app.waitForFunction(() => Object.keys(window.__poBoost.people || {}).length > 5, null, { timeout: 30000 });
  const page = await openPo('97401');
  const panel = page.getByTestId('po-owner');
  assert.equal(await panel.getAttribute('data-source'), 'requester');
  assert.equal(await panel.getByTestId('po-owner-name').innerText(), 'John DOE (you)');
  assert.equal(await panel.getByTestId('po-owner-change').innerText(), 'Set owner…');
  await panel.getByTestId('po-owner-change').click();
  const dialog = app.getByTestId('owner-dialog');
  await dialog.waitFor();
  // What it is now; the user, then the colleagues the lists show, the current one picked; nothing to save yet.
  assert.match(await dialog.getByTestId('owner-now').innerText(), /^Now:\s*the requester, John DOE \(you\)\s*Requester$/);
  // One row per person (1.67): the long login, written cut and whole by the lists, once, whole.
  assert.deepEqual(await options(dialog), [['jdoe', 'true'], ['asmith', 'false'], ['mvanderberg', 'false']]);
  assert.match(await dialog.getByTestId('owner-option').nth(2).innerText(), /Marie VAN DER BERG\s+mvanderberg\s+requester of 1 PO$/);
  assert.match(await dialog.getByTestId('owner-option').first().innerText(), /John DOE\s+jdoe\s+you · current owner/);
  assert.match(await dialog.getByTestId('owner-option').nth(1).innerText(), /Anna SMITH\s+asmith\s+requester of 1 PO/);
  assert.deepEqual(await saveState(dialog), ['Save in Talentia', true]);
  assert.equal(await dialog.getByTestId('owner-login').isDisabled(), true, 'grayed until someone not in the list is asked for');
  assert.equal(await dialog.getByTestId('owner-name').isDisabled(), true);
  assert.equal(await dialog.getByTestId('owner-people-count').innerText(), '3 people from Talentia\'s lists');
  assert.equal(await dialog.getByTestId('owner-shared-warning').innerText(), 'Saved as a text of PO 97401 in Talentia: everyone who opens the PO reads it, and every PO Boost user sees this owner.');
  // The search box first.
  await app.waitForFunction(() => document.activeElement?.dataset.testid === 'owner-search', null, { timeout: 5000 });
  // Found by first name, accents and case aside.
  await dialog.getByTestId('owner-search').fill('ÄNNA');
  assert.deepEqual(await options(dialog), [['asmith', 'false']]);
  await dialog.getByTestId('owner-search').fill('zz');
  await dialog.getByTestId('owner-none').waitFor();
  await dialog.getByTestId('owner-search').fill('smi');
  await dialog.getByTestId('owner-option').first().click();
  assert.deepEqual(await options(dialog), [['asmith', 'true']]);
  assert.deepEqual([await dialog.getByTestId('owner-login').inputValue(), await dialog.getByTestId('owner-name').inputValue(), await dialog.getByTestId('owner-login').isDisabled()],
    ['asmith', 'Anna SMITH', true], 'filled, still grayed');
  assert.deepEqual(await saveState(dialog), ['Save in Talentia', false]);
  await dialog.getByTestId('owner-search').fill('');
  assert.deepEqual(await auditUi('owner-dialog'), [], 'the owner dialog');
  await shot('owner-dialog');
  const writes = () => mock.state.requests.filter((r) => /saveTextAttachment/.test(r.path)).length;
  const before = writes();
  await dialog.getByTestId('owner-save').click();
  await toastSaying('Owner of PO 97401 saved in Talentia: Anna SMITH (asmith).');
  assert.equal(writes() - before, 1, 'one text');
  assert.deepEqual(textsOf('97401').map((x) => x.name), [OWNER_TITLE]);
  assert.match(textsOf('97401')[0].textAttachment, /^Responsable \/ Owner : Anna SMITH \(asmith\)\r\nDéfini par \/ Set by : .*\(jdoe\), \d{4}-\d{2}-\d{2}\r\nGéré par PO Boost : modifiez-le depuis PO Boost\. \/ Managed by PO Boost: change it from PO Boost\.\r\n/);
  await app.waitForFunction(() => document.querySelector('[data-testid="po-owner"]')?.dataset.source === 'talentia', null, { timeout: 20000 });
  assert.equal(await panel.getByTestId('po-owner-name').innerText(), 'Anna SMITH (asmith)');
  assert.equal(await panel.getByTestId('owner-source').innerText(), 'Talentia, verified');
  assert.match(await panel.getByTestId('po-owner-by').innerText(), /^Set by John DOE \(you\) on /);
  // Its creator beside its owner (1.67.0).
  assert.equal(await panel.getByTestId('po-owner-creator').innerText(), 'Created by John DOE (you)');
  // Among its shared notes: the owner text, verified, changed from the owner only; a technical note, hidden until
  // Show technical notes is ticked (1.70).
  await page.getByTestId('pd-tab-notes').click();
  await page.getByTestId('po-shared-technical-toggle').check({ timeout: 20000 });
  const ownerNote = page.getByTestId('po-shared-notes').getByTestId('po-shared-owner');
  await ownerNote.waitFor({ timeout: 20000 });
  assert.equal(await ownerNote.getAttribute('data-verified'), 'true');
  assert.equal(await page.getByTestId('po-shared-note').getByTestId('po-shared-edit').count(), 0);
  // Opened again: what it is now, and the same owner cannot be saved again.
  await panel.getByTestId('po-owner-change').click();
  await dialog.waitFor();
  assert.match(await dialog.getByTestId('owner-now').innerText(), /^Now:\s*Anna SMITH \(asmith\) set by John DOE \(you\) on [^\n]+\s+Talentia, verified$/);
  assert.deepEqual((await options(dialog)).find(([login]) => login === 'asmith'), ['asmith', 'true']);
  assert.deepEqual(await saveState(dialog), ['Save in Talentia', true]);
  await closeDialogs();
  // Anna's now: not Mine any more; Everyone's says whose.
  await app.waitForFunction(() => !document.querySelector('[data-testid="talentia-table"] tr[data-po="97401"]'), null, { timeout: 20000 });
  await list('active', 'all');
  // 1.86: no longer the user's, said plainly beside it.
  assert.match(await row('97401').getByTestId('po-whose').innerText(), /^Not yours\s+by John DOE \(you\) · owner Anna SMITH$/, 'its creator and its owner (1.67.0)');
  assert.equal(await row('97401').getByTestId('not-mine-tag').count(), 1);
  assert.equal(await app.evaluate(() => window.__poBoost.service.orders.find((o) => o.number === '97401').mine), false);
});

test('the Owner column: its owner, where it is kept, else its requester', async () => {
  await list('active', 'all');
  await app.getByTestId('orders-columns').click();
  const cols = app.getByTestId('columns-dialog');
  await cols.getByTestId('col-owner').check();
  await cols.getByTestId('columns-done').click();
  const cell = (n) => row(n).getByTestId('owner-cell');
  await cell('97401').waitFor();
  assert.deepEqual([await cell('97401').innerText(), await cell('97401').getAttribute('data-source')], ['Anna SMITH (asmith)\nCreated by John DOE (you)', 'talentia'], 'its creator below (1.67.0)');
  assert.deepEqual([await cell('97402').innerText(), await cell('97402').getAttribute('data-source')], ['Anna SMITH (asmith)', 'requester']);
  assert.deepEqual([await cell('97404').innerText(), await cell('97404').getAttribute('data-source')], ['John DOE (you)\nCreated by Bruno DURAND (bdurand)', 'talentia'], 'a colleague\'s PO the user owns: its creator below');
  await shot('66-owner-column');
});

test('a PO in approval: said kept in this browser only; everyone Talentia names loaded, one picked with the keyboard', async () => {
  await list('approval', 'mine');
  const page = await openPo('97403');
  await page.getByTestId('po-owner-change').click();
  const dialog = app.getByTestId('owner-dialog');
  await dialog.waitFor();
  assert.match(await dialog.getByTestId('owner-local-warning').innerText(), /Talentia keeps texts only for the POs its receipts list holds \(approved\): the owner of PO 97403 can be kept in this browser only/);
  assert.deepEqual(await saveState(dialog), ['Keep in this browser', true]);
  // Everyone Talentia names: loaded when asked, counted.
  const more = dialog.getByTestId('owner-more');
  assert.equal(await more.innerText(), 'Load more');
  await more.click();
  await dialog.getByTestId('owner-option').filter({ hasText: 'cleroy' }).waitFor({ timeout: 30000 });
  assert.equal(await more.isVisible(), false);
  const count = Number((await dialog.getByTestId('owner-people-count').innerText()).match(/^(\d+) people$/)?.[1]);
  assert.ok(count > 5 && count === (await options(dialog)).length, `${count} people`);
  assert.deepEqual((await options(dialog)).slice(0, 2).map(([login]) => login), ['jdoe', 'asmith'], 'the user and those the lists show first');
  // The keyboard: typing filters, arrows move, Enter picks, Escape clears the search (the dialog stays).
  const search = dialog.getByTestId('owner-search');
  await search.focus();
  await app.keyboard.type('le');
  const found = (await options(dialog)).map(([login]) => login);
  assert.ok(found.includes('cleroy') && found.length < count, found.join());
  await app.keyboard.press('ArrowDown');
  await app.keyboard.press('ArrowUp');
  const target = found.indexOf('cleroy');
  for (let i = 0; i < target; i++) await app.keyboard.press('ArrowDown');
  assert.equal(await search.getAttribute('aria-activedescendant'), await dialog.getByTestId('owner-option').nth(target).getAttribute('id'));
  await app.keyboard.press('Enter');
  assert.equal(await dialog.getByTestId('owner-option').nth(target).getAttribute('aria-selected'), 'true');
  assert.equal(await dialog.getByTestId('owner-name').inputValue(), 'Claire LEROY');
  await pressHandled(app, 'Escape');
  assert.equal(await search.inputValue(), '');
  assert.equal(await dialog.isVisible(), true, 'Escape cleared the search, the dialog stays');
  assert.deepEqual(await saveState(dialog), ['Keep in this browser', false]);
  // This PO's texts never asked of Talentia (the background scan may read other POs' meanwhile).
  const reads = mock.state.textReadsOf?.['97403'] || 0;
  await dialog.getByTestId('owner-save').click();
  await toastSaying('Owner of PO 97403 kept in this browser only: Claire LEROY (cleroy).');
  assert.equal((mock.state.textReadsOf?.['97403'] || 0) - reads, 0, 'nothing asked of Talentia');
  await app.waitForFunction(() => document.querySelector('[data-testid="po-owner"]')?.dataset.source === 'local', null, { timeout: 20000 });
  assert.equal(await page.getByTestId('owner-source').innerText(), 'Only in this browser');
  await closeDialogs();
  await app.waitForFunction(() => !document.querySelector('[data-testid="talentia-table"] tr[data-po="97403"]'), null, { timeout: 20000 });
  assert.equal(await app.evaluate(() => window.__poBoost.owners['999001|97403']?.source), 'local');
});

test('the owner dialog starts in its search box, unless the user is already typing a code', async () => {
  await list('active', 'all');
  await openPo('97402');
  const focusAfter = (first) => app.evaluate(async (id) => {
    document.querySelector('[data-testid="po-owner-change"]').click();
    while (!document.querySelector('[data-testid="owner-dialog"]')) await new Promise((r) => setTimeout(r, 0));
    if (id) document.querySelector(`[data-testid="${id}"]`).click();
    await new Promise((r) => setTimeout(r, 200));
    return document.activeElement?.dataset.testid;
  }, first);
  assert.equal(await focusAfter(null), 'owner-search');
  await app.getByTestId('owner-cancel').click();
  await app.getByTestId('owner-dialog').waitFor({ state: 'detached' });
  assert.equal(await focusAfter('owner-manual'), 'owner-login', 'the code being typed keeps the focus');
  await closeDialogs();
});

test('Talentia refusing the owner text (no right): said, kept in this browser when asked; a code typed proposes the person it is; the PO joins Mine', async () => {
  await mock.setScenario({ textSave: 'denied' });
  try {
    await list('active', 'all');
    const page = await openPo('97402');
    await page.getByTestId('po-owner-change').click();
    const dialog = app.getByTestId('owner-dialog');
    await dialog.waitFor();
    // Someone not in the list: the fields open; a known code proposes its person.
    await dialog.getByTestId('owner-manual').click();
    // The dialog redraws after each step: wait for the state before asserting it.
    const loginOn = (on) => app.waitForFunction((want) => document.querySelector('[data-testid="owner-dialog"] [data-testid="owner-login"]')?.disabled === !want, on, { timeout: 10000 });
    await loginOn(true);
    assert.equal(await dialog.getByTestId('owner-login').isDisabled(), false);
    assert.deepEqual((await options(dialog)).filter(([, on]) => on === 'true'), [], 'nobody picked meanwhile');
    assert.deepEqual(await saveState(dialog), ['Save in Talentia', true]);
    await dialog.getByTestId('owner-login').fill('not a code');
    await dialog.getByTestId('owner-problem').waitFor({ state: 'visible', timeout: 10000 });
    await dialog.getByTestId('owner-login').fill('JDOE');
    assert.match(await dialog.getByTestId('owner-suggest').innerText(), /^John DOE \(jdoe\) is in the list\.\s*Pick$/);
    await dialog.getByTestId('owner-suggest-use').click();
    await loginOn(false);
    assert.equal(await dialog.getByTestId('owner-login').isDisabled(), true);
    assert.deepEqual((await options(dialog)).filter(([, on]) => on === 'true'), [['jdoe', 'true']]);
    assert.deepEqual(await saveState(dialog), ['Save in Talentia', false]);
    await dialog.getByTestId('owner-save').click();
    const refused = dialog.getByTestId('owner-refused');
    await refused.waitFor({ timeout: 20000 });
    assert.match(await refused.innerText(), /^Talentia did not keep the note of PO 97402: .*pas les droits.* You may not have the right to change this PO's texts\. You can keep the owner in this browser only\.$/s);
    assert.deepEqual(await saveState(dialog), ['Keep in this browser', false], 'what is left: this browser');
    assert.deepEqual(textsOf('97402'), []);
    await shot('66-owner-refused');
    await dialog.getByTestId('owner-save').click();
    await toastSaying('Owner of PO 97402 kept in this browser only: John DOE (jdoe).');
    await app.waitForFunction(() => document.querySelector('[data-testid="po-owner"]')?.dataset.source === 'local', null, { timeout: 20000 });
    await closeDialogs();
    await list('active', 'mine');
    await row('97402').waitFor({ timeout: 20000 });
  } finally {
    await mock.setScenario({ textSave: null });
  }
});

test('Talentia not sharing its users with this account: "Load more" says so quietly and stays off, no error', async () => {
  await mock.setScenario({ usersDenied: true, userLookup: 'refused' });
  try {
    // As if never read for this account: read again when asked.
    await app.evaluate(() => chrome.storage.local.remove('peopleRead'));
    await list('active', 'all');
    const page = await openPo('97401');
    await page.getByTestId('po-owner-change').click();
    const dialog = app.getByTestId('owner-dialog');
    await dialog.waitFor();
    const more = dialog.getByTestId('owner-more');
    if (await more.getAttribute('data-state') === 'idle') await more.click();
    await app.waitForFunction(() => document.querySelector('[data-testid="owner-more"]')?.dataset.state === 'moreUnavailable', null, { timeout: 30000 });
    assert.equal(await more.innerText(), 'Talentia does not share its full user list with your account');
    assert.equal(await more.isDisabled(), true);
    assert.equal(await noBadToast(), true, 'never an error');
    assert.match(await dialog.getByTestId('owner-people-count').innerText(), /people from Talentia's lists$/);
    await closeDialogs();
  } finally {
    await mock.setScenario({ usersDenied: false, userLookup: null });
  }
});

test('several POs at once: one dialog saying how many go where, someone typed in; their Talentia texts written (the one kept in this browser replaced)', async () => {
  await list('active', 'all');
  for (const n of ['97401', '97402']) await row(n).getByTestId('select-row').check();
  await app.getByTestId('bulk-owner').click();
  const dialog = app.getByTestId('owner-dialog');
  await dialog.waitFor();
  assert.equal((await dialog.getByTestId('owner-split').innerText()).replace(/\s+/g, ' '), '2 ticked POs: 2 go to Talentia');
  assert.match(await dialog.getByTestId('owner-shared-warning').innerText(), /each of the 2 approved POs/);
  assert.deepEqual(await saveState(dialog), ['Save in Talentia', true], 'nobody picked yet');
  await dialog.getByTestId('owner-manual').click();
  await dialog.getByTestId('owner-login').fill('mpoe');
  await dialog.getByTestId('owner-name').fill('Max POE');
  assert.equal(await dialog.getByTestId('owner-suggest').isVisible(), false, 'nobody known by that code');
  assert.deepEqual(await auditUi('owner-dialog'), [], 'the owner dialog, several POs');
  await dialog.getByTestId('owner-save').click();
  await toastSaying('Owner saved in Talentia for 2 POs: Max POE (mpoe).');
  assert.equal(textsOf('97401').length, 1, 'its owner text changed, not another one');
  assert.match(textsOf('97401')[0].textAttachment, /^Responsable \/ Owner : Max POE \(mpoe\)/);
  assert.match(textsOf('97402')[0].textAttachment, /^Responsable \/ Owner : Max POE \(mpoe\)/);
  await app.waitForFunction(() => window.__poBoost.owners['999001|97402']?.source === 'talentia', null, { timeout: 20000 });
  assert.deepEqual(scriptErrors, []);
});

test('several POs, not all saved (1.98): the dialog stays and says what became of each; stopped once signed out, nothing sent again', async () => {
  const outcomes = (dialog) => dialog.getByTestId('owner-results').locator('li').evaluateAll((els) => els.map((e) => [e.dataset.po, e.dataset.state]));
  const open = async (login) => {
    await closeDialogs();
    await app.getByTestId('bulk-owner').click();
    const dialog = app.getByTestId('owner-dialog');
    await dialog.getByTestId('owner-manual').click();
    await dialog.getByTestId('owner-login').fill(login);
    await dialog.getByTestId('owner-save').click();
    await dialog.getByTestId('owner-results').waitFor({ timeout: 30000 });
    return dialog;
  };
  await list('active', 'all');
  for (const n of ['97401', '97402']) if (!(await row(n).getByTestId('select-row').isChecked())) await row(n).getByTestId('select-row').check();
  try {
    // The answer lost: never said saved.
    await mock.setScenario({ textSave: 'cut' });
    let dialog = await open('nlow');
    assert.deepEqual((await outcomes(dialog)).map(([, s]) => s), ['unknown', 'unknown']);
    assert.match(await dialog.getByTestId('owner-results-said').innerText(), /^Owner set for 0 POs of 2: nlow\. See the others below\.$/);
    assert.deepEqual(await auditUi('owner-dialog'), []);
    await shot('v198-owner-results');
    // No right: kept in this browser when asked.
    await mock.setScenario({ textSave: 'denied' });
    dialog = await open('nlow');
    assert.deepEqual((await outcomes(dialog)).map(([, s]) => s), ['denied', 'denied']);
    await dialog.getByTestId('owner-results-keep').click();
    await toastSaying('Owner of 2 POs kept in this browser only: nlow.');
    assert.deepEqual((await outcomes(dialog)).map(([, s]) => s), ['local', 'local']);
    await dialog.getByTestId('owner-results-close').click();
    // Signed out: the rest not tried.
    await mock.setScenario({ textSave: null, autoSignedIn: false });
    mock.expire('all');
    const writes = mock.state.textWrites;
    dialog = await open('zlow');
    assert.deepEqual((await outcomes(dialog)).map(([, s]) => s), ['failed', 'notTried']);
    assert.match(await dialog.getByTestId('owner-results-said').innerText(), /Stopped: /);
    assert.equal(mock.state.textWrites, writes);
  } finally {
    await mock.setScenario({ textSave: null, autoSignedIn: true });
  }
  await closeDialogs();
  assert.deepEqual(scriptErrors, []);
});

test('the owner dialog at a narrow width and at 125% zoom: nothing cut or overflowing', async () => {
  await list('active', 'all');
  const sizes = [['narrow', { width: 400, height: 860 }, 1], ['zoom-125', { width: 1440, height: 1000 }, 1.25]];
  try {
    for (const [name, size, zoom] of sizes) {
      await app.setViewportSize(size);
      await app.evaluate((z) => { document.documentElement.style.zoom = String(z); }, zoom);
      await closeDialogs();
      for (const n of ['97401', '97402']) await row(n).getByTestId('select-row').check();
      await app.getByTestId('bulk-owner').click();
      const dialog = app.getByTestId('owner-dialog');
      await dialog.waitFor();
      const overflow = await app.evaluate(() => {
        const d = document.querySelector('[data-testid="owner-dialog"]');
        const out = [];
        for (const el of [d, ...d.querySelectorAll('*')]) {
          if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'hidden' && !el.matches('.pk-name, .pk-login, input')) out.push(el.className || el.tagName);
        }
        const r = d.getBoundingClientRect();
        if (r.left < 0 || r.right > window.innerWidth / (parseFloat(document.documentElement.style.zoom) || 1) + 1) out.push('dialog outside the window');
        return out;
      });
      assert.deepEqual(overflow, [], name);
      await shot(`owner-dialog-${name}`);
      await closeDialogs();
      for (const n of ['97401', '97402']) await row(n).getByTestId('select-row').uncheck();
    }
  } finally {
    await app.evaluate(() => { document.documentElement.style.zoom = ''; });
    await app.setViewportSize({ width: 1440, height: 1000 });
  }
});

