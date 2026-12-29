// End-to-end test of POs' attributes (1.97, views/attributes.js, ui/attributes.js, lib/talentia/attributes.js): set on a
// PO's page and written in its texts; two people changing the same one; an answer that is not known; a PO in approval;
// several POs tagged together; read in the background, stopped; columns, sort, filter and export; suggestions; import;
// one the user adds; texts changed by hand. Against the local Talentia mock (signed in), in Chrome for Testing.
// Run: node --test --test-concurrency=1 tests/e2e/attributes.e2e.test.mjs   (from po-boost/dev). Screenshots go to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { openPoBoost, until, pickFrom, localDay } from '../helpers/e2e.mjs';
import { saved, csvLines } from '../helpers/exports.mjs';
import { mockOrganization } from '../../../extension/lib/demo/organization.js';
import { DEMO_ATTRIBUTES } from '../../../extension/lib/org-config.js';
import { ATTRIBUTES_TITLE, attributeTexts, attributeNotesOf } from '../../../extension/lib/po-attributes.js';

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

const approved = (n, libelle, fields = {}) => ({
  numeroEngagement: n, libelle, statusEngagement: '2', fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'NORTHWIND IT', fkCodeService: 'TEST-ENTITY', fkNature: 'AUTRE',
  montantEngage: 7000, montantReception: 0, lines: [{ libelle, quantite: 10, prixUnitaire: 700, fkUniteOeuvre: 'J' }], ...fields,
});
const ORDERS = [
  approved('97601', 'Consulting 2027 - PRJ-01001'),
  approved('97602', 'Licences Q4 2026 - CT-1027'),
  approved('97603', 'Office chairs'),
  approved('97604', 'Run 2026 - backup'),
  approved('97605', 'Design tools'),
  approved('97606', 'Subscription 2027', { statusEngagement: '8' }),
];
const T = (id) => app.getByTestId(id);
const raw = (po) => mock.state.orders.find((o) => o.raw.numeroEngagement === po);
const texts = (po) => (raw(po).texts || []).filter((x) => x.name.startsWith(ATTRIBUTES_TITLE));
const COMPANY = '999001';
// What a PO holds in Talentia, read as PO Boost reads it: { key: value }, null when nothing.
const held = async (po) => {
  const found = await attributeNotesOf(texts(po).map((x) => ({ id: x.id, title: x.name, text: x.textAttachment })), { company: COMPANY, number: po });
  return found.state === 'ok' ? Object.fromEntries(found.entries.map((e) => [e.key, e.value])) : found.state;
};
const DEFS = Object.fromEntries(DEMO_ATTRIBUTES.list.map((d) => [d.key, d]));
// A colleague's change, made in Talentia behind PO Boost's back: their values in the text the PO has.
async function colleague(po, values) {
  const { texts: [next] } = await attributeTexts({ company: COMPANY, number: po }, { entries: Object.entries(values).map(([key, value]) => ({ key, kind: DEFS[key].kind, name: DEFS[key].name, value })), by: { login: 'jroe', name: 'Jane ROE' }, on: '2026-12-01' });
  const text = texts(po)[0];
  Object.assign(text, { name: next.title, textAttachment: next.text.replace(/\r?\n/g, '\r\n') });
}
async function openPo(po, stage = 'active') {
  await T('nav-orders').click();
  await T(`stage-${stage}`).click();
  const row = T('talentia-table').locator(`tr[data-po="${po}"]`);
  await row.waitFor({ timeout: 30000 });
  await row.getByTestId('po-open').click();
  await T('po-details').waitFor();
  await T('pd-tab-attributes').click();
  await T('po-attributes').waitFor();
  return T('po-attributes');
}
async function closeAll() {
  for (let i = 0; i < 6 && await app.locator('.modal-backdrop').count(); i++) {
    await app.keyboard.press('Escape');
    await app.waitForTimeout(150);
  }
}
const valueOf = (panel, key) => panel.locator(`.at-row[data-key="${key}"]`).getByTestId('at-value');
async function edit(panel) {
  await panel.getByTestId('at-edit').click();
  const dialog = T('at-edit-dialog');
  await dialog.getByTestId('at-field-team').waitFor({ timeout: 20000 });
  return dialog;
}
const textId = (po) => texts(po)[0]?.id;
// No reading of texts in the background from here on: nothing puts a PO's attributes back once taken out. (Not waited
// for: that the scan read a given PO, which it may not have, one try each per connection.)
const scanStopped = async () => {
  await app.evaluate(() => window.__poBoost.ownership.stop());
  await until(() => app.evaluate(() => !window.__poBoost.ownership.scanning.running), { timeout: 30000 });
};
// As if `po` had never been read here: from storage too, which every write reloads the cache from.
async function forget(po) {
  const key = `${COMPANY}|${po}`;
  await app.evaluate(async (k) => {
    const { poAttributeCache = {} } = await chrome.storage.local.get('poAttributeCache');
    delete poAttributeCache[k];
    await chrome.storage.local.set({ poAttributeCache });
  }, key);
  await until(() => app.evaluate((k) => !window.__poBoost.attributes.cache[k], key));
}

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS });
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'attributes', build: { base: mock.url, org: mockOrganization(mock.url, { attributes: DEMO_ATTRIBUTES }) }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  app.setDefaultTimeout(20000);
  await T('welcome').waitFor();
  await T('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected' && window.__poBoost.service.closedOrders?.ok, null, { timeout: 30000 });
});
after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('the Attributes page: the organization\'s attributes, nothing read yet and said so', async () => {
  await T('nav-attributes').click();
  await T('at-defs').waitFor();
  assert.deepEqual(await T('at-def').evaluateAll((els) => els.map((e) => [e.dataset.key, e.dataset.source])), DEMO_ATTRIBUTES.list.map((d) => [d.key, 'org']));
  await T('at-read-state').waitFor();
  await T('at-tab-groups').click();
  await T('at-groups').locator('tr[data-value="unread"]').waitFor();
  assert.deepEqual(scriptErrors, []);
});

test('set on a PO\'s page: written in its texts, with a period from its two months, and shown', async () => {
  const panel = await openPo('97601');
  const dialog = await edit(panel);
  assert.equal(await dialog.getByTestId('at-save').isDisabled(), true, 'nothing to save yet');
  await pickFrom(dialog.getByTestId('at-field-purchase-type'), 'Consulting');
  await pickFrom(dialog.getByTestId('at-field-team'), 'Team Alpha');
  await dialog.getByTestId('at-field-period-from').fill('2026-09');
  await dialog.getByTestId('at-field-period-to').fill('2027-03');
  assert.equal(await dialog.getByTestId('at-field-period-said').innerText(), '= 2026\u00a0Sept\u00a0→\u00a02027\u00a0Mar');
  // Several values: one ticked, one typed and left there (added when the list closes).
  await dialog.getByTestId('at-field-project').click();
  await app.keyboard.type('01001');
  await app.keyboard.press('Enter');
  await T('at-field-project-find').fill('PRJ-01003');
  await app.keyboard.press('Enter');
  await app.keyboard.press('Escape');
  assert.equal(await dialog.getByTestId('at-field-project').getAttribute('data-n'), '2');
  await dialog.getByTestId('at-save').click();
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(await held('97601'), { 'purchase-type': 'Consulting', period: '2026 Sep - 2027 Mar', team: 'Team Alpha', project: 'PRJ-01001; PRJ-01003' });
  await until(async () => (await valueOf(panel, 'team').innerText()) === 'Team Alpha');
  assert.equal(await T('pd-tab-attributes-count').innerText(), '4');
  // A range: its first period above its last one, each on one line, read aloud as a sentence.
  const period = valueOf(panel, 'period').getByTestId('period');
  assert.equal((await period.textContent()).replace(/\u00a0/g, ' '), '2026 Sept to 2027 Mar');
  const ends = await period.locator('.period-end').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, lines: e.getClientRects().length }; }));
  assert.ok(ends.length === 2 && ends[1].top >= ends[0].bottom - 1 && Math.abs(ends[0].left - ends[1].left) < 1 && ends.every((e) => e.lines === 1), JSON.stringify(ends));
  await shot('n1-po-attributes');
  // A technical text: hidden in the Notes tab.
  await T('pd-tab-notes').click();
  assert.equal(await T('po-shared-note').count(), 0);
  await closeAll();
});

test('two people: a change to another attribute is kept, the same one is asked about with both values', async () => {
  const panel = await openPo('97601');
  // Another attribute: both kept, nothing asked.
  let dialog = await edit(panel);
  await colleague('97601', { 'purchase-type': 'Licences', period: '2026 Sep - 2027 Mar', team: 'Team Alpha', project: 'PRJ-01001; PRJ-01003' });
  await dialog.getByTestId('at-field-contract').fill('CT-1234');
  await dialog.getByTestId('at-save').click();
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(await held('97601'), { 'purchase-type': 'Licences', period: '2026 Sep - 2027 Mar', team: 'Team Alpha', project: 'PRJ-01001; PRJ-01003', contract: 'CT-1234' });
  // The same one: asked. Canceled, then saved again: asked again, nothing written over in between.
  dialog = await edit(panel);
  await colleague('97601', { team: 'Team Beta', contract: 'CT-1234' });
  await pickFrom(dialog.getByTestId('at-field-team'), 'Team Gamma');
  await dialog.getByTestId('at-save').click();
  const ask = T('at-conflict-dialog');
  await ask.waitFor();
  assert.equal(await ask.getByTestId('at-conflict-mine-value').innerText(), 'Team Gamma');
  assert.equal(await ask.getByTestId('at-conflict-theirs-value').innerText(), 'Team Beta');
  assert.match(await ask.innerText(), /Jane ROE/);
  assert.equal(await ask.getByTestId('at-conflict-save').isDisabled(), true, 'no choice made for the user');
  assert.equal(await ask.getByTestId('at-conflict-others').count(), 0, 'the user changed nothing else');
  await shot('n2-conflict');
  await ask.getByTestId('at-conflict-cancel').click();
  await ask.waitFor({ state: 'detached' });
  assert.equal((await held('97601')).team, 'Team Beta');
  await dialog.getByTestId('at-save').click();
  await ask.waitFor();
  await ask.getByTestId('at-conflict-theirs').check();
  await ask.getByTestId('at-conflict-save').click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal((await held('97601')).team, 'Team Beta', 'theirs kept');
  dialog = await edit(panel);
  await colleague('97601', { team: 'Team Alpha', contract: 'CT-1234' });
  await pickFrom(dialog.getByTestId('at-field-team'), 'Team Gamma');
  await dialog.getByTestId('at-save').click();
  await ask.waitFor();
  await ask.getByTestId('at-conflict-mine').check();
  await ask.getByTestId('at-conflict-save').click();
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(await held('97601'), { team: 'Team Gamma', contract: 'CT-1234' }, 'mine written, the rest left');
  await closeAll();
});

test('an answer that is not known: said, kept, never sent again by itself', async () => {
  const panel = await openPo('97605');
  const dialog = await edit(panel);
  await pickFrom(dialog.getByTestId('at-field-team'), 'Team Beta');
  mock.state.scenario.textSave = 'lost';
  mock.state.scenario.textForm500 = false;
  await dialog.getByTestId('at-save').click();
  await dialog.waitFor({ state: 'detached' });
  mock.state.scenario.textSave = null;
  const count = texts('97605').length;
  assert.equal(count <= 1, true);
  await app.waitForTimeout(500);
  assert.equal(texts('97605').length, count, 'not sent twice');
  // Read again: what Talentia holds is what was asked, so nothing waits any more.
  await until(async () => {
    const state = await app.evaluate(() => Object.values(window.__poBoost.attributes.waiting).map((w) => w.state));
    if (state.length) await panel.getByTestId('at-wait-retry').click().catch(() => {});
    return !state.length;
  }, { timeout: 30000 });
  assert.deepEqual(await held('97605'), { team: 'Team Beta' });
  assert.equal(texts('97605').length, 1);
  await closeAll();
});

test('a PO in approval: its values wait here, are shown as waiting, and are written once it is approved', async () => {
  let panel = await openPo('97606', 'approval');
  const dialog = await edit(panel);
  await pickFrom(dialog.getByTestId('at-field-team'), 'Team Alpha');
  await dialog.getByTestId('at-field-period-from').fill('2026-10');
  await dialog.getByTestId('at-field-period-to').fill('2027-03');
  await dialog.getByTestId('at-save').click();
  await dialog.waitFor({ state: 'detached' });
  await panel.locator('[data-testid="at-panel-state"][data-state="waiting-approval"]').waitFor();
  assert.equal(await valueOf(panel, 'team').locator('.chip.wait').count(), 1);
  assert.equal(texts('97606').length, 0);
  await shot('n3-waiting');
  await closeAll();
  await T('nav-attributes').click();
  await T('at-waiting').waitFor();
  raw('97606').raw.statusEngagement = '2';
  await T('nav-orders').click();
  await T('orders-refresh').first().click();
  await until(async () => (await held('97606'))?.team === 'Team Alpha', { timeout: 40000 });
  await until(() => app.evaluate(() => !Object.keys(window.__poBoost.attributes.waiting).length));
});

test('several POs tagged together: checked first, then one after another with a result each', async () => {
  await T('nav-orders').click();
  await T('stage-active').click();
  for (const po of ['97601', '97603', '97604']) await T('talentia-table').locator(`tr[data-po="${po}"] input[type=checkbox]`).check();
  await T('bulk-attributes').click();
  await pickFrom(T('at-field-team'), 'Team Alpha');
  await pickFrom(T('at-field-run-project'), 'Run');
  await T('at-tag-next').click();
  const review = T('at-review-dialog');
  await review.waitFor();
  assert.equal(await review.locator('tbody tr').count(), 6);
  assert.equal(await review.locator('tr[data-po="97601"][data-key="team"]').getAttribute('data-what'), 'replace');
  assert.doesNotMatch(await review.innerText(), /\bnull\b/);
  await shot('n4-tag-review');
  await review.getByTestId('at-review-keep').check();
  assert.equal(await review.locator('tr[data-po="97601"][data-key="team"]').getAttribute('data-what'), 'kept');
  await review.locator('tr[data-po="97604"][data-key="run-project"]').getByTestId('at-review-row').uncheck();
  await review.getByTestId('at-review-save').click();
  await T('at-job-close').waitFor({ timeout: 60000 });
  await shot('n5-tag-results');
  assert.deepEqual(await T('at-job-results').locator('li').evaluateAll((els) => els.map((e) => [e.dataset.po, e.dataset.state]).sort()), [['97601', 'saved'], ['97603', 'saved'], ['97604', 'saved']]);
  await T('at-job-close').click();
  assert.deepEqual([await held('97601'), await held('97603'), await held('97604')], [
    { team: 'Team Gamma', contract: 'CT-1234', 'run-project': 'Run' }, { team: 'Team Alpha', 'run-project': 'Run' }, { team: 'Team Alpha' }]);
});

test('lists: a column by attribute, the POs not read said, read after a warning, sorted, filtered and exported', async () => {
  await T('nav-orders').click();
  await T('stage-active').click();
  await T('orders-columns').click();
  await T('col-attr:team').check();
  await T('columns-done').click();
  const table = T('talentia-table');
  // One as not read yet, whatever was read on the way here (once no reading in the background can put it back).
  await scanStopped();
  await forget('97602');
  const cell = (po) => table.locator(`tr[data-po="${po}"] [data-testid="po-attribute"][data-attribute="team"]`);
  // The list repaints a moment later.
  await until(async () => (await cell('97602').getAttribute('data-state')) === 'unread');
  assert.match(await cell('97602').innerText(), /not read yet/);
  await T('orders-attributes-read').click();
  await T('at-read-dialog').waitFor();
  await shot('n6-warning');
  await T('at-read-start').click();
  await T('at-job-close').click({ timeout: 60000 });
  await until(async () => (await cell('97602').getAttribute('data-state')) === 'none');
  assert.equal(await T('orders-attributes-unread').count(), 0);
  // Sorted by it: those without a value last.
  await table.locator('th', { hasText: 'Team' }).getByRole('button').first().click();
  const order = () => table.locator('tbody tr[data-po]').evaluateAll((els) => els.map((e) => e.dataset.po));
  await until(async () => (await order()).at(-1) === '97602');
  await T('orders-advanced').click();
  await pickFrom(T('af-field'), 'attr:team');
  await pickFrom(T('af-values'), ['Team Alpha']);
  await T('af-apply').click();
  await until(async () => (await order()).sort().join() === '97603,97604,97606');
  await shot('n7-list');
  await T('orders-export').click();
  const xc = T('orders-export-dialog');
  await xc.waitFor();
  const lines = await csvLines(await saved(app, () => xc.getByTestId('xc-csv').click()));
  assert.equal(lines.length, 4);
  assert.match(lines[0], /Team/);
  assert.ok(lines.slice(1).every((l) => l.includes('Team Alpha')));
  await closeAll();
  await T('af-remove-attr:team').click();
  // A period in a filter: on one line, the year first.
  await T('orders-advanced').click();
  await pickFrom(T('af-field'), 'attr:period');
  await pickFrom(T('af-op'), 'in');
  await pickFrom(T('af-values'), ['2026 Q4 - 2027 Q1']);
  await T('af-apply').click();
  await until(async () => /2026 Q4 → 2027 Q1/.test((await app.locator('[data-testid="af-chip"][data-field="attr:period"]').textContent()).replace(/\u00a0/g, ' ')));
  assert.deepEqual(await order(), ['97606']);
  // Compared with other periods, or with today's: each value with the POs it finds, another one typed.
  await T('af-edit-attr:period').click();
  await pickFrom(T('af-op'), 'within');
  await T('af-values-clear').click();
  await pickFrom(T('af-values'), ['2027 Q1'], { type: '2027 q1' });
  await until(async () => (await T('af-count').getAttribute('data-n')) === '0');
  await pickFrom(T('af-values'), ['2026 Q4'], { type: 'q4 2026' });
  await until(async () => (await T('af-count').getAttribute('data-n')) === '1');
  await shot('n8-period-filter');
  await pickFrom(T('af-op'), 'touch');
  await T('af-values-clear').click();
  await pickFrom(T('af-values'), ['@year', '@year+1']);
  await T('af-apply').click();
  const today = Number(localDay().slice(0, 4));
  assert.match((await app.locator('[data-testid="af-chip"][data-field="attr:period"]').textContent()).replace(/\u00a0/g, ' '), new RegExp(`^Period covered includes this year \\(${today}\\) or next year \\(${today + 1}\\)`));
  await T('af-remove-attr:period').click();
});

test('grouped by a value on the Attributes page, a group opened in the list', async () => {
  await T('nav-attributes').click();
  await T('at-tab-groups').click();
  await pickFrom(T('at-group-by'), 'team');
  await until(async () => (await T('at-group').evaluateAll((els) => els.map((e) => e.dataset.value))).join() === 'Team Alpha,Team Beta,Team Gamma,empty');
  await T('at-groups').locator('tr[data-value="Team Beta"]').getByTestId('at-group-show').click();
  await until(async () => (await T('talentia-table').locator('tbody tr[data-po]').evaluateAll((els) => els.map((e) => e.dataset.po))).join() === '97605');
  await T('af-remove-attr:team').click();
});

test('suggestions from the descriptions: checked before anything is saved, a value already there stays', async () => {
  await T('nav-attributes').click();
  await T('at-tab-suggest').click();
  const found = await T('at-suggestions').locator('tbody tr').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.dataset.key, Number(e.dataset.found)])));
  assert.ok(found.period >= 3 && found.contract === 1 && !('run-project' in found), JSON.stringify(found));
  await T('at-suggest-review').click();
  const review = T('at-review-dialog');
  await review.waitFor();
  await shot('n8-suggestions');
  assert.equal(await review.locator('tr[data-po="97602"][data-key="contract"] b').last().innerText(), 'CT-1027');
  assert.equal(texts('97602').length, 0, 'nothing written yet');
  await review.getByTestId('at-review-all').uncheck();
  for (const key of ['contract', 'period']) await review.locator(`tr[data-po="97602"][data-key="${key}"]`).getByTestId('at-review-row').check();
  await review.getByTestId('at-review-save').click();
  await T('at-job-close').click({ timeout: 60000 });
  assert.deepEqual(await held('97602'), { period: '2026 Q4', contract: 'CT-1027' });
});

test('import: the template, a file read and mapped, what is wrong said, the rest checked and saved', async () => {
  await T('nav-attributes').click();
  await T('at-import').click();
  const dialog = T('at-import-dialog');
  await dialog.waitFor();
  const head = (await csvLines(await saved(app, () => dialog.getByTestId('at-tpl-csv').click())))[0];
  for (const name of ['PO', 'Type of purchase', 'Period covered', 'Team']) assert.match(head, new RegExp(name));
  await dialog.getByTestId('at-import-file').setInputFiles({
    name: 'attributes.csv', mimeType: 'text/csv',
    buffer: Buffer.from(['PO;Team;Period covered;Type of purchase', '97602;Team Beta;Q1 2027;Licences', '97603;Team Nowhere;2027;', '12345;Team Beta;2027;'].join('\r\n')),
  });
  const counts = dialog.getByTestId('at-import-counts');
  await counts.waitFor();
  assert.deepEqual([await counts.getAttribute('data-pos'), await counts.getAttribute('data-values'), await counts.getAttribute('data-skipped')], ['2', '4', '2']);
  await shot('n9-import');
  await dialog.getByTestId('at-import-next').click();
  const review = T('at-review-dialog');
  await review.waitFor();
  assert.equal(await review.locator('tr[data-po="97602"][data-key="period"]').getAttribute('data-what'), 'kept', 'Talentia\'s value stays unless asked');
  await review.getByTestId('at-review-save').click();
  await T('at-job-close').click({ timeout: 60000 });
  assert.deepEqual(await held('97602'), { period: '2026 Q4', contract: 'CT-1027', team: 'Team Beta', 'purchase-type': 'Licences' });
  assert.equal((await held('97603')).period, '2027');
  await closeAll();
});

test('an attribute the user adds: set on a PO, readable in Talentia without PO Boost, edited and removed', async () => {
  await T('nav-attributes').click();
  await T('at-tab-defs').click();
  await T('at-add').click();
  await T('at-own-name').fill('Cost review done');
  await pickFrom(T('at-own-kind'), 'yesno');
  await T('at-own-save').click();
  await T('attributes').locator('[data-testid="at-def"][data-source="own"]').waitFor();
  const panel = await openPo('97604');
  const dialog = await edit(panel);
  await pickFrom(dialog.getByTestId('at-field-x-cost-review-done'), 'yes');
  await dialog.getByTestId('at-save').click();
  await dialog.waitFor({ state: 'detached' });
  assert.match(texts('97604')[0].textAttachment, /Cost review done \[x-cost-review-done, yesno\] : Oui \/ Yes/);
  await closeAll();
  await T('nav-attributes').click();
  await T('at-def-remove').click();
  await T('confirm-ok').click();
  // Removed from the user's list; the PO that has it still shows it.
  await T('attributes').locator('[data-testid="at-def"][data-key="x-cost-review-done"][data-source="seen"]').waitFor();
});

test('a text changed by hand in Talentia: not verified, its values not used, saved over only when accepted', async () => {
  const id = textId('97603');
  texts('97603')[0].textAttachment = texts('97603')[0].textAttachment.replace('Team Alpha', 'Team Other');
  let panel = await openPo('97603');
  await panel.locator('[data-testid="at-panel-state"][data-state="unverified"]').waitFor({ timeout: 30000 });
  assert.match(await valueOf(panel, 'team').innerText(), /not verified/);
  // Tagging several: it is shown, and not touched.
  await closeAll();
  for (const po of ['97603', '97605']) await T('talentia-table').locator(`tr[data-po="${po}"] input[type=checkbox]`).check();
  await T('bulk-attributes').click();
  await pickFrom(T('at-field-team'), 'Team Gamma');
  await T('at-tag-next').click();
  assert.equal(await T('at-review-dialog').locator('tr[data-po="97603"]').getAttribute('data-what'), 'unverified');
  assert.equal(await T('at-review-save').innerText(), 'Save 1 PO');
  await closeAll();
  await T('nav-attributes').click();
  await T('at-tab-groups').click();
  await pickFrom(T('at-group-by'), 'team');
  assert.equal(await T('at-groups').locator('tr[data-value="unverified"]').getByTestId('at-group-show').innerText(), '1');
  assert.equal(await T('at-group-unread').count(), 0);
  panel = await openPo('97603');
  const dialog = await edit(panel);
  await pickFrom(dialog.getByTestId('at-field-team'), 'Team Beta');
  assert.equal(await dialog.getByTestId('at-save').isDisabled(), true);
  await dialog.getByTestId('at-accept').check();
  await dialog.getByTestId('at-save').click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal((await held('97603')).team, 'Team Beta');
  assert.equal(texts('97603').length, 1);
  assert.ok(id);
  await closeAll();
  assert.deepEqual(scriptErrors, []);
});
