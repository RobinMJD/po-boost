// End-to-end test of a PO's page after a write from it (1.77, views/po-details.js refreshAfterWrite), and of its Refresh
// in its top bar (1.83), with its star and tags there: the PO read again
// from Talentia and its page drawn again in place, saying what was done at its top; "Updating from Talentia…" with the old
// figures grayed while it is read; the list behind it following; not read, the page closed and the user told to open it
// again. Against the local Talentia mock (signed in), in Chrome for Testing; made-up POs.
// Run: node --test --test-concurrency=1 tests/e2e/po-refresh.e2e.test.mjs   (from po-boost/dev). Screenshots go to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { openPoBoost, until } from '../helpers/e2e.mjs';
import { todayIso } from '../../../extension/lib/format.js';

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

const daysAgo = (n) => todayIso(new Date(Date.now() - n * 864e5));
// 20 days at 800: 5 received and invoiced, 15 left (made-up figures).
const consultant = (n) => ({
  numeroEngagement: n, fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'NORTHWIND IT', dateEngagement: daysAgo(120), statusEngagement: '2',
  libelle: 'Data engineer - support', montantEngage: 16000, montantReception: 4000, montantFacture: 4000, dateReception: daysAgo(20), receptionBy: 'jdoe',
  receipts: [{ amount: 4000, date: daysAgo(20), by: 'jdoe' }],
  lines: [{ libelle: 'Consultant - days', quantite: 20, prixUnitaire: 800, montantHT: 16000, fkUniteOeuvre: 'J', montantReceptionne: 4000, quantiteReceptionne: 5 }],
});
const ORDERS = [consultant('97821'), consultant('97822'), consultant('97823'), consultant('97824'), consultant('97825'), consultant('97826'),
  consultant('97831'), consultant('97832'),
  // In approval, its period in its description.
  { ...consultant('97827'), libelle: `Data engineer - support Jan-Dec ${new Date().getFullYear()}`, statusEngagement: '8', montantReception: 0, montantFacture: 0, dateReception: '', receipts: [] }];
const activeRow = (n) => app.getByTestId('talentia-table').locator(`tr[data-po="${n}"]`);

async function openPo(n) {
  await app.getByTestId('po-details').waitFor({ state: 'detached', timeout: 20000 });
  await activeRow(n).getByTestId('po-open').click();
  const page = app.getByTestId('po-details');
  await page.getByTestId('po-lines-table').waitFor({ state: 'attached', timeout: 30000 });
  return page;
}
async function receive(page, quantity) {
  await page.getByTestId('po-receive').click();
  const dialog = app.getByTestId('receipt-dialog');
  await dialog.getByTestId('rd-lines').waitFor({ timeout: 20000 });
  await dialog.getByTestId('rd-qty').fill(quantity);
  await dialog.getByTestId('rd-line-ok').waitFor();
  await dialog.getByTestId('rd-submit').click();
  await app.getByTestId('confirm-ok').click();
  return dialog;
}
// Talentia's answer to the PO's read again, held until released (or failing): its page's state while it waits.
const holdReread = (fail = false) => app.evaluate((fail) => {
  const service = window.__poBoost.service;
  const reread = service.rereadOrder;
  window.__reread = { calls: 0 };
  service.rereadOrder = async function held(...args) {
    window.__reread.calls += 1;
    await new Promise((resolve) => { window.__reread.release = resolve; });
    service.rereadOrder = reread;
    if (fail) throw new Error('Talentia did not answer');
    return reread.apply(this, args);
  };
}, fail);

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS });
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'po-refresh', build: { base: mock.url }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await activeRow('97821').waitFor({ timeout: 30000 });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('received from its page: "Updating from Talentia…" with the old figures grayed, then the same page with the new ones and what was done', async () => {
  const page = await openPo('97821');
  assert.match(await page.getByTestId('po-fact-received').innerText(), /€4,000\.00/);
  const receiptsTab = async () => (await page.getByTestId('pd-tab-receipts').innerText()).replace(/\s+/g, ' ');
  const tabBefore = await receiptsTab();
  await page.evaluate((el) => { el.dataset.same = 'yes'; });
  await holdReread();
  const dialog = await receive(page, '2');
  await dialog.getByTestId('rd-booked').waitFor({ timeout: 20000 });
  // Read again: said so, the figures grayed and never shown as current.
  await until(async () => (await app.evaluate(() => window.__reread.calls)) === 1, { what: 'the PO read again' });
  const updating = page.getByTestId('po-updating');
  assert.equal(await updating.isVisible(), true);
  assert.equal(await updating.innerText(), 'Updating from Talentia…');
  assert.equal(await page.locator('.pd').getAttribute('aria-busy'), 'true');
  assert.match(await page.locator('.pd').getAttribute('class'), /pd-stale/);
  assert.equal(await page.getByTestId('po-write-done').isVisible(), false);
  await dialog.getByTestId('rd-close').click();
  await dialog.waitFor({ state: 'detached' });
  await shot('v177-po-updating');
  await app.evaluate(() => window.__reread.release());
  // The same page, drawn again in place: what was done at its top, its new figures.
  const done = page.getByTestId('po-write-done');
  await done.waitFor({ timeout: 20000 });
  assert.match(await done.innerText(), /^Received 2 days on .+ · 13 days left$/);
  await updating.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.pd').getAttribute('aria-busy'), null);
  assert.doesNotMatch(await page.locator('.pd').getAttribute('class'), /pd-stale/);
  assert.equal(await page.getAttribute('data-same'), 'yes', 'never closed nor opened again');
  await until(async () => /€5,600\.00/.test(await page.getByTestId('po-fact-received').innerText()), { what: 'its new figures' });
  await until(async () => (await receiptsTab()) !== tabBefore, { what: 'its receipts read again' });
  await shot('v177-po-refreshed');
  // The list behind it follows.
  await until(async () => /5,600\.00/.test(await activeRow('97821').innerText()), { what: 'the list behind' });
  await page.getByTestId('po-details-close').click();
  await page.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});

test('not read again: the page closes once the dialog over it is, and the user is told to open it again', async () => {
  const page = await openPo('97822');
  await holdReread(true);
  const dialog = await receive(page, '1');
  await dialog.getByTestId('rd-booked').waitFor({ timeout: 20000 });
  await until(async () => (await app.evaluate(() => window.__reread.calls)) === 1, { what: 'the PO read again' });
  await app.evaluate(() => window.__reread.release());
  // Never shown as current, nor taken from under the receipt's own dialog.
  await app.waitForTimeout(300);
  assert.equal(await page.isVisible(), true);
  await dialog.getByTestId('rd-close').click();
  await page.waitFor({ state: 'detached', timeout: 20000 });
  await app.locator('.toast').filter({ hasText: 'Open the PO again to see its new figures.' }).waitFor();
  assert.match(await app.locator('.toast').filter({ hasText: 'Open the PO again' }).innerText(), /Received 1 day on .+\. Open the PO again to see its new figures\./);
  assert.deepEqual(scriptErrors, []);
});

test('Refresh in its top bar: the PO read again from Talentia, the page and the list row follow; one at a time', async () => {
  const page = await openPo('97823');
  const top = page.getByTestId('po-top');
  for (const id of ['po-favorite', 'po-tags', 'po-read-ago', 'po-refresh-btn']) assert.equal(await top.getByTestId(id).count(), 1, id);
  assert.match(await top.getByTestId('po-read-ago').innerText(), /^Read (just now|\d+ min ago)$/);
  await page.evaluate((el) => { el.dataset.same = 'yes'; });
  // Changed in Talentia meanwhile.
  const changed = mock.state.orders.find((o) => o.raw.numeroEngagement === '97823');
  changed.raw.libelle = 'Data engineer - renamed';
  changed.lines[0].libelle = 'Consultant - days renamed';
  await holdReread();
  const refresh = top.getByTestId('po-refresh-btn');
  await refresh.click();
  await until(async () => (await app.evaluate(() => window.__reread.calls)) === 1, { what: 'the PO read again' });
  assert.equal(await page.getByTestId('po-updating').innerText(), 'Reading this PO again from Talentia…');
  assert.equal(await refresh.getAttribute('aria-disabled'), 'true');
  // Clicked again meanwhile (offered as not available, still clickable for its focus): not read twice.
  await refresh.click({ force: true });
  await app.waitForTimeout(200);
  assert.equal(await app.evaluate(() => window.__reread.calls), 1);
  await shot('v183-po-refreshing');
  await app.evaluate(() => window.__reread.release());
  await page.getByTestId('po-updating').waitFor({ state: 'hidden', timeout: 20000 });
  await until(async () => (await page.getByTestId('po-lines-table').innerText()).includes('Consultant - days renamed'), { what: 'its lines read again' });
  assert.match(await page.innerText(), /Data engineer - renamed/);
  assert.equal(await page.getAttribute('data-same'), 'yes', 'drawn again in place');
  assert.equal(await page.getByTestId('po-refresh-failed').isVisible(), false);
  assert.equal(await top.getByTestId('po-read-ago').innerText(), 'Read just now');
  await until(async () => (await refresh.getAttribute('aria-disabled')) === 'false', { what: 'Refresh offered again' });
  await shot('v183-po-refreshed');
  // Its row in the list behind follows, without the lists being read again.
  await until(async () => /Data engineer - renamed/.test(await activeRow('97823').innerText()), { what: 'the list row' });
  await page.getByTestId('po-details-close').click();
  await page.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});

test('a period being edited stays as typed when the PO is read again (1.100.1)', async () => {
  const page = await openPo('97824');
  const card = page.getByTestId('po-received');
  await card.locator('[data-testid="pace-change"], [data-testid="pace-set"]').click();
  const end = card.getByTestId('pace-end');
  await end.fill('2031-03-31');
  await end.focus();
  const editor = await card.getByTestId('pace-editor').elementHandle();
  // Changed in Talentia meanwhile: the card around the editor follows.
  const changed = mock.state.orders.find((o) => o.raw.numeroEngagement === '97824');
  changed.raw.montantEngage += 1234;
  await page.getByTestId('po-refresh-btn').click();
  await until(async () => (await page.getByTestId('po-read-ago').innerText()) === 'Read just now'
    && (await page.getByTestId('po-refresh-btn').getAttribute('aria-disabled')) === 'false', { what: 'the refresh done', timeout: 30000 });
  assert.equal(await editor.evaluate((el) => el.isConnected), true, 'the same editor, still there');
  assert.equal(await end.inputValue(), '2031-03-31');
  assert.equal(await card.getByTestId('pace-editor').count(), 1);
  await until(async () => /€4,000\.00\s+23%/.test(await card.innerText()), { what: 'the figures around it (25% before)' });
  await card.getByTestId('pace-cancel').click();
  await page.getByTestId('po-details-close').click();
  await page.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});

const periodKey = (n) => app.evaluate((n) => {
  const o = window.__poBoost.service.orders.find((x) => x.number === n);
  return `${o.company}|${o.number}`;
}, n);
const putPeriod = (key, period) => app.evaluate(async ([key, period]) => {
  const all = (await chrome.storage.local.get('poPeriods')).poPeriods || {};
  if (period) all[key] = period; else delete all[key];
  await chrome.storage.local.set({ poPeriods: all });
}, [key, period]);
const keptPeriod = (key) => app.evaluate(async (key) => (await chrome.storage.local.get('poPeriods')).poPeriods?.[key] || null, key);
const refreshPage = async (page) => {
  await page.getByTestId('po-refresh-btn').click();
  await until(async () => (await page.getByTestId('po-read-ago').innerText()) === 'Read just now'
    && (await page.getByTestId('po-refresh-btn').getAttribute('aria-disabled')) === 'false', { what: 'the refresh done', timeout: 30000 });
};

test('a period saved elsewhere while one is edited is said, never written over unasked (1.100.1)', async () => {
  const page = await openPo('97831');
  const card = page.getByTestId('po-received');
  const key = await periodKey('97831');
  const first = { start: '2030-01-01', end: '2030-06-30', at: 1, desc: 'Data engineer - support' };
  await putPeriod(key, first);
  await until(async () => (await card.getByTestId('pace-period').getAttribute('data-source')) === 'saved', { what: 'the saved period shown' });
  await card.getByTestId('pace-change').click();
  await card.getByTestId('pace-start').fill('2030-02-01');
  const newer = { ...first, end: '2030-09-30', at: 2 };
  await putPeriod(key, newer);
  await refreshPage(page);
  await card.getByTestId('pace-save').click();
  await card.getByTestId('pace-error').filter({ hasText: 'period changed meanwhile' }).waitFor();
  assert.deepEqual(await keptPeriod(key), newer);
  assert.equal(await card.getByTestId('pace-start').inputValue(), '2030-02-01');
  // Saved again on purpose.
  await card.getByTestId('pace-save').click();
  await card.getByTestId('pace-editor').waitFor({ state: 'detached' });
  assert.deepEqual([(await keptPeriod(key)).start, (await keptPeriod(key)).end], ['2030-02-01', '2030-06-30']);

  // Remove too: never what was saved since it opened.
  await card.getByTestId('pace-change').click();
  const last = { ...first, end: '2030-12-31', at: 3 };
  await putPeriod(key, last);
  await card.getByTestId('pace-remove').click();
  await card.getByTestId('pace-error').filter({ hasText: 'Nothing was removed' }).waitFor();
  assert.deepEqual(await keptPeriod(key), last);
  await card.getByTestId('pace-cancel').click();
  await putPeriod(key, null);
  await page.getByTestId('po-details-close').click();
  await page.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});

test('a period being edited goes on when Refresh lays the page out anew (1.100.1)', async () => {
  const page = await openPo('97832');
  const card = page.getByTestId('po-received');
  await card.locator('[data-testid="pace-change"], [data-testid="pace-set"]').click();
  await card.getByTestId('pace-start').fill('2031-01-01');
  await card.getByTestId('pace-end').fill('2031-03-31');
  const before = await page.elementHandle();
  // Received in full in Talentia meanwhile: the page is opened again, laid out for it.
  const changed = mock.state.orders.find((o) => o.raw.numeroEngagement === '97832');
  Object.assign(changed.raw, { statusEngagement: '3', montantReception: 16000, dateReception: todayIso() });
  await page.getByTestId('po-refresh-btn').click();
  await until(async () => !(await before.evaluate((el) => el.isConnected)), { what: 'the page opened again', timeout: 30000 });
  const again = app.getByTestId('po-details').getByTestId('po-received');
  await again.getByTestId('pace-editor').waitFor({ timeout: 30000 });
  assert.equal(await again.getByTestId('pace-start').inputValue(), '2031-01-01');
  assert.equal(await again.getByTestId('pace-end').inputValue(), '2031-03-31');
  await again.getByTestId('pace-cancel').click();
  // Sent back to approval, where no period shows: said not saved.
  Object.assign(changed.raw, { statusEngagement: '2', montantReception: 4000 });
  await refreshPage(app.getByTestId('po-details'));
  await again.locator('[data-testid="pace-change"], [data-testid="pace-set"]').click();
  await again.getByTestId('pace-end').fill('2031-04-30');
  Object.assign(changed.raw, { statusEngagement: '8', montantReception: 0, montantFacture: 0 });
  // VDoc no longer says it approved.
  await app.evaluate(() => {
    const { vdoc } = window.__poBoost;
    window.__approval = vdoc.approval;
    vdoc.approval = (number, company) => (number === '97832' ? null : window.__approval.call(vdoc, number, company));
  });
  await app.getByTestId('po-details').getByTestId('po-refresh-btn').click();
  await app.locator('.toast').filter({ hasText: 'The period you were editing was not saved' }).waitFor({ timeout: 30000 });
  await app.evaluate(() => { window.__poBoost.vdoc.approval = window.__approval; });
  await app.getByTestId('po-details').getByTestId('po-details-close').click();
  await app.getByTestId('po-details').waitFor({ state: 'detached' });
  Object.assign(changed.raw, { statusEngagement: '2', montantReception: 4000, montantFacture: 4000 });
  assert.deepEqual(scriptErrors, []);
});

// The Files block on its own, Talentia faked: the list read again waits for `release()`, or `fail()`.
async function filesBlock(items) {
  await app.evaluate(async (items) => {
    const { attachmentsBlock } = await import('/ui/attachments.js');
    const files = window.__files = { items, uploads: [], downloads: [], release: null, fail: null };
    let first = true;
    files.ctx = { service: {
      openAttachments: async () => {
        if (!first) await new Promise((resolve, reject) => { files.release = () => { files.release = null; resolve(); }; files.fail = () => { files.release = null; reject(new Error('Made-up list failure')); }; });
        first = false;
        return { available: true, items: files.items };
      },
      downloadAttachment: async (_order, a) => { files.downloads.push(a.id); throw new Error('Made-up download stopped'); },
      addAttachments: async (_order, chosen) => { files.uploads.push(chosen.map((f) => f.name)); return { items: files.items, results: [], stopped: null }; },
    } };
    files.block = attachmentsBlock(files.ctx, { company: '999001', number: '999003', id: 'made-up-files' });
    files.block.el.id = 'made-up-files';
    document.body.append(files.block.el);
  }, items);
  const block = app.locator('#made-up-files');
  await block.getByTestId('attachments-add').waitFor();
  return block;
}
const reload = () => app.evaluate(() => { window.__files.block.reload(); });
const state = () => app.evaluate(() => ({ attaching: window.__files.ctx.attaching || 0, busy: window.__files.block.busy, uploads: window.__files.uploads }));
const choose = (block, name) => block.getByTestId('attachments-input').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from('made up') });
const told = (text) => app.locator('.toast').filter({ hasText: text }).waitFor();
const removeBlock = () => app.evaluate(() => { window.__files.block.dispose(); window.__files.block.el.remove(); });

test('files confirmed while the list is read again are sent after it, or said not sent (1.100.1)', async () => {
  const block = await filesBlock([]);
  const add = block.getByTestId('attachments-add');
  // Chosen before the read, confirmed during it; a second choice meanwhile is said not attached, at once.
  await choose(block, 'first.txt');
  await reload();
  assert.equal(await add.isDisabled(), true, 'nothing new while the list is read');
  await app.getByTestId('confirm-ok').click();
  await until(async () => (await state()).attaching === 1, { what: 'the file waiting' });
  await choose(block, 'second.txt');
  await told('second.txt not attached to PO 999003');
  assert.equal((await state()).attaching, 1);
  await app.evaluate(() => window.__files.fail());
  await told('first.txt not attached to PO 999003');
  await until(async () => !(await state()).busy, { what: 'nothing waiting' });
  assert.deepEqual(await state(), { attaching: 0, busy: false, uploads: [] });

  // Read well: sent once, after it.
  await reload();
  await app.evaluate(() => window.__files.release());
  await add.waitFor();
  await choose(block, 'third.txt');
  await reload();
  await app.getByTestId('confirm-ok').click();
  await until(async () => (await state()).attaching === 1, { what: 'the file waiting' });
  await app.evaluate(() => window.__files.release());
  await until(async () => (await state()).uploads.length === 1 && !(await state()).busy, { what: 'the file sent' });
  assert.deepEqual(await state(), { attaching: 0, busy: false, uploads: [['third.txt']] });
  await removeBlock();
  assert.deepEqual(scriptErrors, []);
});

test('a file replaced in Talentia is never opened from the old row; one gone at the click is said (1.100.1)', async () => {
  const same = { name: 'sample.dat', size: 12, createdBy: 'Example', createdAt: '2026-12-01T10:00:00Z' };
  const block = await filesBlock([{ ...same, id: 'old' }]);
  const open = block.getByTestId('attachment-open');
  const row = await open.elementHandle();
  await app.evaluate((item) => { window.__files.items = [item]; }, { ...same, id: 'new' });
  await reload();
  await app.evaluate(() => window.__files.release());
  await until(async () => !(await row.evaluate((el) => el.isConnected)), { what: 'a new row for the new file' });
  await open.click();
  await until(async () => (await app.evaluate(() => window.__files.downloads.length)) === 1);
  assert.deepEqual(await app.evaluate(() => window.__files.downloads), ['new']);

  await reload();
  await open.click();
  await app.evaluate(() => { window.__files.items = []; window.__files.release(); });
  await told('is no longer in Talentia\'s list');
  assert.deepEqual(await app.evaluate(() => window.__files.downloads), ['new']);
  await removeBlock();
  assert.deepEqual(scriptErrors, []);
});

test('Refresh not read: the page stays as it was, and says what failed', async () => {
  const page = await openPo('97824');
  const received = await page.getByTestId('po-fact-received').innerText();
  await holdReread(true);
  await page.getByTestId('po-refresh-btn').click();
  await until(async () => (await app.evaluate(() => window.__reread.calls)) === 1, { what: 'the PO read again' });
  await app.evaluate(() => window.__reread.release());
  const failed = page.getByTestId('po-refresh-failed');
  await failed.waitFor({ timeout: 20000 });
  assert.match(await failed.innerText(), /^Not read again from Talentia: .*Talentia did not answer.* What is shown is as it was read before\.$/s);
  assert.equal(await page.getByTestId('po-updating').isVisible(), false);
  assert.doesNotMatch(await page.locator('.pd').getAttribute('class'), /pd-stale/);
  assert.equal(await page.getByTestId('po-fact-received').innerText(), received);
  assert.equal(await page.getByTestId('po-refresh-btn').getAttribute('aria-disabled'), 'false');
  await shot('v183-po-refresh-failed');
  await page.getByTestId('po-details-close').click();
  await page.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});

test('its star and tags in the top bar: saved as before; tags that do not fit fold into "+N"', async () => {
  const page = await openPo('97825');
  const top = page.getByTestId('po-top');
  const marks = () => app.evaluate(async () => (await chrome.storage.local.get('poMarks')).poMarks);
  const mark = async () => Object.entries((await marks())?.pos || {}).find(([k]) => k.endsWith('|97825'))?.[1];
  const star = top.getByTestId('po-favorite');
  assert.equal(await star.innerText(), '', 'the star alone');
  await star.click();
  await top.locator('[data-testid="po-favorite"][aria-pressed="true"]').waitFor();
  await until(async () => (await mark())?.fav === true, { what: 'its star saved' });
  const names = ['TAG-TEST-1', 'TAG-TEST-2', 'TAG-TEST-3', 'TAG-TEST-4', 'TAG-TEST-5', 'TAG-TEST-6'];
  for (const name of names) {
    await top.getByTestId('po-tag-add').click();
    await top.getByTestId('po-tag-input').fill(name);
    await top.getByTestId('po-tag-input').press('Enter');
    await top.getByTestId('po-tag').filter({ hasText: name }).waitFor();
  }
  await until(async () => (await mark())?.tags?.length === names.length, { what: 'its tags saved' });
  assert.equal(await page.locator('.pd [data-testid="po-tags"]').count(), 0, 'no row of their own under the figures');
  await until(async () => (await activeRow('97825').getByTestId('po-tag').count()) > 0, { what: 'the list row\'s tags' });
  // A narrow window: those that do not fit are "+N", which shows them all.
  const size = app.viewportSize();
  await app.setViewportSize({ width: 720, height: size.height });
  const more = top.getByTestId('po-tags-more');
  await more.waitFor({ timeout: 5000 });
  const folded = Number((await more.innerText()).replace('+', ''));
  assert.ok(folded >= 1 && folded < names.length, `+${folded}`);
  assert.equal(await top.locator('[data-testid="po-tag"]:visible').count(), names.length - folded);
  assert.match(await more.getAttribute('aria-label'), new RegExp(`^${folded} more tags?: `));
  await shot('v183-po-tags-folded');
  await more.click();
  assert.equal(await more.getAttribute('aria-expanded'), 'true');
  assert.equal(await top.locator('[data-testid="po-tag"]:visible').count(), names.length);
  await more.click();
  await app.setViewportSize(size);
  await until(async () => !(await more.isVisible()), { what: 'all of them on the line again' });
  // Removed from the top bar.
  await top.getByTestId('po-tag').filter({ hasText: 'TAG-TEST-6' }).getByTestId('po-tag-remove').click();
  await top.getByTestId('po-tag').filter({ hasText: 'TAG-TEST-6' }).waitFor({ state: 'detached' });
  await until(async () => (await mark())?.tags?.length === names.length - 1, { what: 'the tag removed' });
  await star.click();
  await until(async () => !(await mark())?.fav, { what: 'its star removed' });
  await page.getByTestId('po-details-close').click();
  await page.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});

test('received, its lines then not read: what was done said, and that they were not (1.93.1)', async () => {
  const page = await openPo('97826');
  await app.evaluate(() => {
    const service = window.__poBoost.service;
    const reread = service.rereadOrder;
    service.rereadOrder = async function once(...args) {
      service.rereadOrder = reread;
      const out = await reread.apply(this, args);
      const lines = service.orderLines;
      service.orderLines = async () => { service.orderLines = lines; throw new Error('Talentia did not answer'); };
      return out;
    };
  });
  const dialog = await receive(page, '1');
  await dialog.getByTestId('rd-booked').waitFor({ timeout: 20000 });
  await dialog.getByTestId('rd-close').click();
  await page.getByTestId('po-write-done').waitFor({ timeout: 20000 });
  const failed = page.getByTestId('po-refresh-failed');
  await failed.waitFor({ timeout: 20000 });
  assert.match(await failed.innerText(), /except: its lines \(.*Talentia did not answer/);
  await page.getByTestId('po-details-close').click();
  await page.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});

// `n` leaves the lists PO Boost holds while its full list, read "after" that, does not hold it: its ledger copy is what
// PO Boost has (as when a PO leaves and the full list was not read since). `change`: what Talentia says of it now.
async function leftLists(n, change) {
  await app.getByTestId('stage-active').click();
  await activeRow(n).waitFor({ timeout: 30000 });
  await app.evaluate(() => {
    const ctx = window.__poBoost;
    ctx.keptLists = { v: 1, origin: '', companies: {} };
    ctx.service.closedOrders = { company: ctx.service.scope, at: Date.now() + 3600e3, ok: true, complete: true, orders: [] };
  });
  change(mock.state.orders.find((o) => o.raw.numeroEngagement === n));
  await app.evaluate(() => window.__poBoost.service.refreshOrders());
  await activeRow(n).waitFor({ state: 'detached', timeout: 30000 });
  await app.getByTestId('stage-closed').click();
  const row = app.getByTestId('talentia-table').locator(`tr[data-po="${n}"]`);
  await row.and(app.locator('[data-kind="ledger"]')).waitFor({ timeout: 30000 });
  return row;
}
const receivedInFull = (o) => Object.assign(o.raw, { statusEngagement: '3', valueSatut: 'Réceptionné', montantReception: 16000, montantFacture: 16000, dateReception: daysAgo(0) });

test('left the lists (1.95): its saved copy at once, said as such, then its normal page once Talentia is asked', async () => {
  const row = await leftLists('97826', receivedInFull);
  await holdReread();
  await row.getByTestId('po-open').click();
  const page = app.getByTestId('po-details');
  const saved = page.getByTestId('po-saved');
  await until(async () => (await saved.getAttribute('data-state')) === 'reading', { what: 'being looked for' });
  assert.match(await saved.innerText(), /PO Boost's saved copy, from \d{4}-\d{2}-\d{2}|PO Boost's saved copy, from \d{2} \w{3} \d{4}/);
  assert.equal(await page.getByTestId('po-refresh-btn').count(), 0);
  await shot('v195-po-saved-reading');
  await app.evaluate(() => window.__reread.release());
  await page.getByTestId('po-refresh-btn').waitFor({ timeout: 30000 });
  await page.getByTestId('pd-tab-receipts').waitFor();
  await page.getByTestId('pd-tab-files').waitFor();
  assert.equal(await page.getByTestId('po-saved').count(), 0);
  await page.getByTestId('po-details-close').click();
  await page.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});

test('left the lists (1.95), something typed on its saved copy: not drawn over, shown when asked, the text kept', async () => {
  const row = await leftLists('97825', receivedInFull);
  await holdReread();
  await row.getByTestId('po-open').click();
  const page = app.getByTestId('po-details');
  await page.getByTestId('pd-tab-notes').click();
  await page.getByTestId('po-note-add').click();
  await page.getByTestId('po-note-input').fill('TEST - kept while looked for');
  await until(async () => (await app.evaluate(() => window.__reread.calls)) === 1, { what: 'looked for' });
  await app.evaluate(() => window.__reread.release());
  await until(async () => (await page.getByTestId('po-saved').getAttribute('data-state')) === 'ready', { what: 'found, not shown' });
  assert.equal(await page.getByTestId('po-note-input').inputValue(), 'TEST - kept while looked for');
  assert.equal(await page.getByTestId('po-refresh-btn').count(), 0);
  await page.getByTestId('po-saved-show').click();
  await page.getByTestId('po-refresh-btn').waitFor({ timeout: 30000 });
  assert.equal(await page.getByTestId('pd-tab-notes').getAttribute('aria-selected'), 'true');
  assert.equal(await page.getByTestId('po-note-input').inputValue(), 'TEST - kept while looked for');
  await page.getByTestId('po-note-cancel').click();
  await page.getByTestId('po-details-close').click();
  await page.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});

test('left the lists (1.95), held by no list, not read, or signed out: each said on its saved copy, with a way to try again', async () => {
  const row = await leftLists('97824', (o) => { mock.state.orders.splice(mock.state.orders.indexOf(o), 1); });
  const open = async () => {
    await row.getByTestId('po-open').click();
    return app.getByTestId('po-details');
  };
  let page = await open();
  const state = () => page.getByTestId('po-saved').getAttribute('data-state');
  await until(async () => (await state()) === 'missing', { what: 'no list holds it' });
  assert.match(await page.getByTestId('po-saved').innerText(), /None of Talentia's lists holds this PO\./);
  assert.match(await page.getByTestId('po-saved').innerText(), /its amounts may have changed since/);
  await shot('v195-po-saved-missing');
  await app.evaluate(() => {
    const service = window.__poBoost.service;
    window.__find = service.findOrder;
    service.findOrder = async () => { throw new Error('TEST - Talentia did not answer'); };
  });
  await page.getByTestId('po-saved-retry').click();
  await until(async () => (await state()) === 'failed', { what: 'not read' });
  assert.match(await page.getByTestId('po-saved').innerText(), /could not be read/);
  await app.evaluate(() => { window.__poBoost.service.findOrder = window.__find; });
  await page.getByTestId('po-saved-retry').click();
  await until(async () => (await state()) === 'missing', { what: 'tried again' });
  await page.getByTestId('po-details-close').click();
  await page.waitFor({ state: 'detached' });
  await app.evaluate(() => window.__poBoost.changeLanguage('fr'));
  page = await open();
  await until(async () => (await state()) === 'missing', { what: 'no list holds it (FR)' });
  assert.match(await page.getByTestId('po-saved').innerText(), /Aucune liste de Talentia ne contient cette commande\./);
  await shot('v195-po-saved-missing-fr');
  await page.getByTestId('po-details-close').click();
  await page.waitFor({ state: 'detached' });
  await app.evaluate(() => window.__poBoost.changeLanguage('en'));
  await app.evaluate(() => window.__poBoost.service.setState({ status: 'signed_out' }));
  page = await open();
  await until(async () => (await state()) === 'signedOut', { what: 'signed out' });
  await page.getByTestId('po-saved-signin').waitFor();
  await app.evaluate(() => window.__poBoost.service.setState({ status: 'connected' }));
  await until(async () => (await state()) === 'missing', { what: 'looked for once signed in again' });
  await page.getByTestId('po-details-close').click();
  await page.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});

test('approved while its page is open: after Refresh, Renew offered (1.93.1)', async () => {
  await app.getByTestId('stage-approval').click();
  await app.getByTestId('talentia-table').locator('tr[data-po="97827"]').getByTestId('po-open').click();
  const page = app.getByTestId('po-details');
  await page.getByTestId('po-approval').waitFor({ timeout: 20000 });
  assert.equal(await page.getByTestId('po-details-renew').count(), 0);
  mock.state.orders.find((o) => o.raw.numeroEngagement === '97827').raw.statusEngagement = '2';
  await page.getByTestId('po-refresh-btn').click();
  await app.getByTestId('po-details-renew').waitFor({ timeout: 30000 });
  await app.getByTestId('po-details-close').click();
  await app.getByTestId('po-details').waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});
