// End-to-end test of the Attributes page's "Missing values" tab (1.100, ui/attribute-missing.js): the read POs without a value
// for the attributes chosen (never the unread or unverified ones), filled in on their rows and saved together. Against the
// local Talentia mock (signed in), in Chrome for Testing.
// Run: node --test --test-concurrency=1 tests/e2e/attributes-missing.e2e.test.mjs   (from po-boost/dev). Screenshots go to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { openPoBoost, until, pickFrom } from '../helpers/e2e.mjs';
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

const COMPANY = '999001';
const DEFS = Object.fromEntries(DEMO_ATTRIBUTES.list.map((d) => [d.key, d]));
const textsOf = async (po, values) => (await attributeTexts({ company: COMPANY, number: po }, { entries: Object.entries(values).map(([key, value]) => ({ key, kind: DEFS[key].kind, name: DEFS[key].name, value })), by: { login: 'jroe', name: 'Jane ROE' }, on: '2026-12-01' })).texts
  .map((x) => ({ name: x.title, text: x.text.replace(/\r?\n/g, '\r\n') }));
const approved = (n, libelle, fields = {}) => ({
  numeroEngagement: n, libelle, statusEngagement: '2', fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'NORTHWIND IT', fkCodeService: 'TEST-ENTITY', fkNature: 'AUTRE',
  montantEngage: 7000, montantReception: 0, lines: [{ libelle, quantite: 10, prixUnitaire: 700, fkUniteOeuvre: 'J' }], ...fields,
});

const T = (id) => app.getByTestId(id);
const raw = (po) => mock.state.orders.find((o) => o.raw.numeroEngagement === po);
const texts = (po) => (raw(po).texts || []).filter((x) => x.name.startsWith(ATTRIBUTES_TITLE));
const held = async (po) => {
  const found = await attributeNotesOf(texts(po).map((x) => ({ id: x.id, title: x.name, text: x.textAttachment })), { company: COMPANY, number: po });
  return found.state === 'ok' ? Object.fromEntries(found.entries.map((e) => [e.key, e.value])) : found.state;
};
const listed = () => T('at-miss-row').evaluateAll((els) => els.map((e) => e.dataset.po).sort());
const listedAre = (numbers) => until(async () => (await listed()).join() === numbers, { what: `listed: ${numbers}` });
const row = (po) => T('at-missing').locator(`tr[data-po="${po}"]`);

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  const hand = await textsOf('97706', { team: 'Team Alpha' });
  await mock.setScenario({ orders: [
    approved('97701', 'Licences Q4 2026 - CT-1027'),
    approved('97702', 'Office chairs', { texts: await textsOf('97702', { team: 'Team Alpha' }) }),
    approved('97703', 'Run 2026 - backup', { texts: await textsOf('97703', { team: 'Team Beta', contract: 'CT-1000' }) }),
    approved('97704', 'Design tools'),
    approved('97705', 'Travel expenses', { statusEngagement: '8' }),
    // Changed by hand in Talentia: not verified.
    approved('97706', 'Courier', { texts: hand.map((x) => ({ ...x, text: x.text.replace('Team Alpha', 'Team Other') })) }),
  ] });
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'attributes-missing', build: { base: mock.url, org: mockOrganization(mock.url, { attributes: DEMO_ATTRIBUTES }) }, errors: scriptErrors }));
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

test('missing values: read POs without a value for the attributes chosen, filled in and saved together', async () => {
  await T('nav-attributes').click();
  await T('at-tab-missing').click();
  await T('at-miss-nochoice').waitFor();
  await shot('miss-1-empty');
  await pickFrom(T('at-miss-keys'), ['team', 'contract']);
  await until(() => app.evaluate(() => !window.__poBoost.ownership.scanning.running && !!window.__poBoost.attributes.cache['999001|97704']), { timeout: 30000 });
  // Missing any of them; the one in approval and the one not verified left out.
  await listedAre('97701,97702,97704');
  await T('at-miss-every').click();
  await listedAre('97701,97704');
  await T('at-miss-any').click();
  await T('at-miss-approval').check();
  await T('at-miss-approvalText').waitFor();
  await listedAre('97701,97702,97704,97705');
  await T('at-miss-approval').uncheck();
  await listedAre('97701,97702,97704');
  // One not read yet: not counted missing, said apart, and read from there.
  await app.evaluate(async (k) => {
    const { poAttributeCache = {} } = await chrome.storage.local.get('poAttributeCache');
    delete poAttributeCache[k];
    await chrome.storage.local.set({ poAttributeCache });
  }, `${COMPANY}|97704`);
  await listedAre('97701,97702');
  assert.match(await T('at-miss-unread').innerText(), /1 PO not read yet/);
  await T('at-miss-read').click();
  await T('at-read-start').click();
  await T('at-job-close').click({ timeout: 60000 });
  await listedAre('97701,97702,97704');

  // One field per missing attribute; a suggestion is only used when asked.
  assert.equal(await row('97701').locator('[data-key][data-state="missing"]').count(), 2);
  assert.equal(await row('97702').locator('[data-key="team"]').getAttribute('data-state'), 'value');
  assert.equal(await row('97702').getByTestId('at-field-team').count(), 0);
  assert.equal(await row('97701').getByTestId('at-field-contract').inputValue(), '');
  await row('97701').getByTestId('at-miss-offer').waitFor();
  assert.equal(await T('at-miss-save').isDisabled(), true);
  await pickFrom(row('97701').getByTestId('at-field-team'), 'Team Gamma');
  await row('97701').getByTestId('at-miss-offer').click();
  assert.equal(await row('97701').getByTestId('at-field-contract').inputValue(), 'CT-1027');
  await row('97702').getByTestId('at-field-contract').fill('CT-2000');
  await pickFrom(row('97704').getByTestId('at-field-team'), 'Team Beta');
  await until(async () => (await T('at-miss-save').innerText()) === 'Save 3 POs…');
  await shot('miss-2-rows');
  // Meanwhile a colleague gives PO 97702 its contract: that value stays. The first write fails.
  raw('97702').texts[0] = { ...raw('97702').texts[0], textAttachment: (await textsOf('97702', { team: 'Team Alpha', contract: 'CT-9999' }))[0].text };
  const failAt = (mock.state.textWrites || 0) + 1;
  Object.defineProperty(mock.state.scenario, 'textSave', { configurable: true, enumerable: true, get: () => (mock.state.textWrites === failAt ? 'fail' : null) });
  await T('at-miss-save').click();
  const review = T('at-review-dialog');
  await review.waitFor();
  // One line per PO and attribute.
  assert.equal(await review.locator('tbody tr').count(), 4);
  await review.getByTestId('at-review-save').click();
  await T('at-job-close').waitFor({ timeout: 60000 });
  const states = Object.fromEntries(await T('at-job-results').locator('li').evaluateAll((els) => els.map((e) => [e.dataset.po, e.dataset.state])));
  await T('at-job-close').click();
  Object.defineProperty(mock.state.scenario, 'textSave', { configurable: true, enumerable: true, writable: true, value: null });
  assert.equal((await held('97702')).contract, 'CT-9999');
  // Saved: the colleague's PO gone from the list, the others still there for what they lack; what was typed for the one
  // that failed kept.
  assert.equal(states['97704'], 'saved');
  assert.notEqual(states['97701'], 'saved');
  await listedAre('97701,97704');
  assert.equal(await held('97701'), 'none');
  assert.deepEqual(await held('97704'), { team: 'Team Beta' });
  assert.equal(await row('97704').locator('[data-key="team"]').getAttribute('data-state'), 'value');
  assert.equal(await row('97701').getByTestId('at-field-contract').inputValue(), 'CT-1027');

  await T('at-miss-export').click();
  const lines = await csvLines(await saved(app, () => app.locator('[role="menuitem"]', { hasText: 'CSV' }).click()));
  assert.match(lines[0], /Team.*Contract reference.*Missing/);
  assert.equal(lines.length - 1, 2);
  assert.deepEqual(scriptErrors, []);
});
