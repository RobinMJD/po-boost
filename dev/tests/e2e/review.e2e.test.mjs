// End-to-end test of connected services (1.74): the services of the organization's settings in Settings & help (each value
// and its source), new settings pasted and shown before and after (the sensitive changes in red), and a service's receipt
// plan reviewed line by line (ready, to check, blocked, not received now), a quantity lowered with its reason, never raised,
// by keyboard too, confirmed, entered one PO at a time, its results copied and exported. Against the local Talentia mock
// (signed in), in Chrome for Testing; made-up POs dated from today.
// Run: node --test --test-concurrency=1 tests/e2e/review.e2e.test.mjs   (from po-boost/dev). Screenshots go to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { openPoBoost, localDay, localMonth, until, planGeneratedAt } from '../helpers/e2e.mjs';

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

const now = new Date();
const today = localDay(now);
const month = localMonth(now);
const lastMonthDay = localDay(new Date(now.getFullYear(), now.getMonth(), 0));
const SERVICE = {
  id: 'example-tracker', name: { en: 'Example tracker', fr: 'Suivi exemple' }, origin: 'https://tracker.example.com', manifest: '/api/po-boost/v1/manifest',
  channel: 'companion/1', auth: 'session', features: { receivePlan: 'allow', sendReceipts: 'allow', peopleNames: 'allow' }, scope: { companies: ['999001'], suppliers: ['SUP-TEST-1'] },
};
const approved = (n, fields) => ({ numeroEngagement: n, libelle: `Plan ${n}`, statusEngagement: '2', fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'NORTHWIND IT', dateEngagement: lastMonthDay, ...fields });
const ORDERS = [
  // Two day lines: the first with 5 days received.
  approved('97601', { montantEngage: 30000, montantReception: 4000, dateReception: lastMonthDay, receptionBy: 'jdoe',
    lines: [{ libelle: 'Engineer - days', quantite: 20, prixUnitaire: 800, fkUniteOeuvre: 'J', montantReceptionne: 4000, quantiteReceptionne: 5 },
      { libelle: 'Architect - days', quantite: 17.5, prixUnitaire: 800, fkUniteOeuvre: 'J', montantHT: 14000 }] }),
  // A receipt already this month: to check.
  approved('97610', { montantEngage: 16000, montantReception: 4000, dateReception: today, receptionBy: 'jdoe',
    receipts: [{ amount: 2400, date: lastMonthDay, by: 'jdoe' }, { amount: 1600, date: today, by: 'jdoe' }],
    lines: [{ libelle: 'Consultant - days', quantite: 20, prixUnitaire: 800, fkUniteOeuvre: 'J', montantReceptionne: 4000, quantiteReceptionne: 5 }] }),
  // Half a day left: 2 days are more than that.
  approved('97620', { montantEngage: 6500, montantReception: 6000, dateReception: lastMonthDay, receptionBy: 'jdoe',
    lines: [{ libelle: 'Change manager - days', quantite: 6.5, prixUnitaire: 1000, fkUniteOeuvre: 'J', montantReceptionne: 6000, quantiteReceptionne: 6 }] }),
  approved('97630', { montantEngage: 8000, lines: [{ libelle: 'Analyst - days', quantite: 10, prixUnitaire: 800, fkUniteOeuvre: 'J' }] }),
];
const orderOf = (po) => mock.state.orders.find((o) => o.raw.numeroEngagement === po);
const lineOf = (po, i = 0) => String(orderOf(po).lines[i].id);

function planFile() {
  const item = (ref, po, fields) => ({ ref, revision: 1, company: '999001', poNumber: po, lineId: lineOf(po), unit: 'day', lineReceivedAtPlan: 0, ...fields });
  return {
    schema: 'companion.receipt-plan', version: 1, month, generatedAt: planGeneratedAt(),
    items: [
      item('rp_a', '97601', { status: 'approved', quantity: 6, lineReceivedAtPlan: 5, people: [{ ref: 'p_1', name: 'Alex MARTIN' }] }),
      item('rp_b', '97601', { status: 'approved', quantity: 4, lineId: lineOf('97601', 1), people: [{ ref: 'p_2', name: 'Sam LEE' }] }),
      item('rp_c', '97610', { status: 'approved', quantity: 3, lineReceivedAtPlan: 5 }),
      item('rp_d', '97620', { status: 'approved', quantity: 2, lineReceivedAtPlan: 6 }),
      item('rp_e', '97630', { status: 'confirmed', quantity: 8 }),
      { ref: 'rp_f', revision: 1, status: 'approved', company: '999002', poNumber: '97699', lineId: '1', unit: 'day', quantity: 2, lineReceivedAtPlan: 0 },
    ],
  };
}

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS });
  // No year-end deadline (yearEndDay 0): this month's plan stays open whatever today's date (December after the 15th too).
  ({ app, close: closeBrowser } = await openPoBoost({
    name: 'review', build: { base: mock.url, org: mockOrganization(mock.url, { services: [SERVICE], revision: 4, receipts: { askReason: true, yearEndDay: 0 } }) }, launch: { acceptDownloads: true }, errors: scriptErrors,
  }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('Settings & help → Services: each value and where it comes from; its site not allowed yet', async () => {
  await app.getByTestId('nav-settings').click();
  await app.getByTestId('settings-tab-org').click();
  const card = app.getByTestId('services-card');
  await card.waitFor();
  const svc = card.locator('[data-testid="service"][data-id="example-tracker"]');
  assert.equal(await svc.getByTestId('svc-name').innerText(), 'Example tracker');
  assert.match(await svc.getByTestId('svc-status').innerText(), /Works through its own site: allow PO Boost there, then sign in on it\./);
  // 1.75: its connection, not allowed until the user allows it (nothing asked meanwhile).
  assert.equal(await svc.getByTestId('svc-conn-state').getAttribute('data-state'), 'notAllowed');
  assert.equal(await svc.getByTestId('svc-allow').innerText(), 'Allow PO Boost on tracker.example.com');
  const value = (field) => svc.getByTestId(`svc-example-tracker-${field}`);
  assert.equal(await value('origin').getAttribute('data-source'), 'org');
  assert.match(await value('features.receivePlan').innerText(), /^Allowed Organization settings \(rev 4\)$/);
  assert.equal(await value('features.settingsRefresh').getAttribute('data-source'), 'builtin');
  assert.match(await value('features.settingsRefresh').innerText(), /^Not allowed Built-in$/);
  assert.match(await value('scope').innerText(), /1 company · 1 supplier/);
  // No access asked for the service's site.
  const granted = await app.evaluate(() => chrome.permissions.getAll());
  assert.equal((granted.origins || []).some((o) => o.includes('tracker.example.com')), false);
  await shot('s1-services');
  assert.deepEqual(scriptErrors, []);
});

test('new settings pasted (Replace all): refused when not understood; shown before and after, the service\'s address and scope in red', async () => {
  await app.getByTestId('nav-settings').click();
  await app.getByTestId('settings-tab-org').click();
  const card = app.getByTestId('org-card');
  // Replace all, from pasted text (1.74: the guided setup).
  await card.getByTestId('org-change').click();
  const setup = app.getByTestId('setup');
  await setup.getByTestId('setup-action-replace').click();
  await setup.getByTestId('setup-choice-org').click();
  await setup.getByTestId('setup-how-paste').click();
  assert.match(await setup.getByTestId('setup-paste').locator('xpath=..').innerText(), /Copy settings for PO Boost/);
  await setup.getByTestId('setup-paste').fill('{ not json');
  await setup.getByTestId('setup-next').click();
  assert.match(await setup.getByTestId('setup-problems').innerText(), /JSON|read/i);
  const changed = mockOrganization(mock.url, {
    revision: 5, services: [{ ...SERVICE, origin: 'https://tracker2.example.com', features: { ...SERVICE.features, settingsRefresh: 'allow' }, scope: { companies: ['999001', '999002'], suppliers: ['SUP-TEST-1'] } }],
  });
  await setup.getByTestId('setup-paste').fill(JSON.stringify(changed));
  await setup.getByTestId('setup-next').click();
  await setup.getByTestId('setup-review').waitFor();
  const row = setup.getByTestId('setup-r-service-example-tracker');
  assert.equal(await row.getAttribute('data-changed'), 'true');
  const change = (field) => row.locator(`[data-testid="svc-change"][data-field="${field}"]`);
  assert.equal(await change('origin').getAttribute('data-sensitive'), 'true');
  assert.match(await change('origin').innerText(), /Address: https:\/\/tracker\.example\.com → https:\/\/tracker2\.example\.com/);
  assert.equal(await change('scope.companies').getAttribute('data-sensitive'), 'true');
  assert.equal(await change('features.settingsRefresh').getAttribute('data-sensitive'), 'false');
  assert.equal(await setup.getByTestId('setup-r-revision').getAttribute('data-changed'), 'true');
  await shot('s2-paste-review');
  // Kept as they are.
  await setup.getByTestId('setup-keep').click();
  await setup.waitFor({ state: 'detached' });
  assert.equal(await app.evaluate(async () => (await chrome.storage.local.get('orgSettings')).orgSettings?.services?.[0]?.origin ?? null), null, 'the build\'s settings, untouched');
  // The source says pasted.
  await card.getByTestId('org-change').click();
  await setup.getByTestId('setup-action-replace').click();
  await setup.getByTestId('setup-choice-org').click();
  await setup.getByTestId('setup-how-paste').click();
  await setup.getByTestId('setup-paste').fill(JSON.stringify(changed));
  await setup.getByTestId('setup-next').click();
  await setup.getByTestId('setup-review').waitFor();
  assert.match(await setup.getByTestId('setup-r-source').textContent(), /^1\. Base: pasted text · /);
  await setup.getByTestId('modal-close').click();
  await setup.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});

test('a plan file reviewed: ready lines ticked, one to check unticked, one blocked; lowered with a reason, never raised; by keyboard; entered and summed up', async () => {
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('talentia-table').locator('tr[data-po="97601"]').waitFor({ timeout: 30000 });
  await app.getByTestId('plan-file-input').setInputFiles([{ name: 'december-plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(planFile())) }]);
  const review = app.getByTestId('review-dialog');
  await review.getByTestId('rv-review').waitFor({ timeout: 30000 });
  const line = (ref) => review.locator(`[data-testid="rv-line"][data-ref="${ref}"]`);
  const check = (ref) => line(ref).getByTestId('rv-line-check');
  const qty = (ref) => line(ref).getByTestId('rv-qty');
  // Defaults, by state.
  assert.deepEqual(await review.getByTestId('rv-line').evaluateAll((els) => els.map((e) => [e.dataset.ref, e.dataset.state])),
    [['rp_a', 'ready'], ['rp_b', 'ready'], ['rp_c', 'check'], ['rp_d', 'blocked']]);
  assert.deepEqual([await check('rp_a').isChecked(), await check('rp_b').isChecked(), await check('rp_c').isChecked(), await check('rp_c').isDisabled(), await check('rp_d').isDisabled()],
    [true, true, false, false, true]);
  assert.match(await line('rp_a').innerText(), /Alex MARTIN/, 'names: the service may send them');
  assert.match(await line('rp_c').getByTestId('rv-checks').innerText(), new RegExp(`already entered this month, on ${today} by John DOE \\(2 days\\)`));
  assert.match(await line('rp_d').getByTestId('rv-checks').innerText(), /More than is left on the line \(0\.5 left\)/);
  assert.match(await review.getByTestId('rv-waiting').innerText(), /Waiting for approval in Example tracker: PO 97630/);
  assert.match(await review.getByTestId('rv-not-found').innerText(), /PO 97699 \(company 999002\)/);
  assert.equal(await review.getByTestId('rv-send-next').innerText(), 'Send results to Example tracker\nReport blocked lines');
  assert.equal(await review.getByTestId('rv-report-blocked').isChecked(), false, 'blocked lines reported only when asked');
  assert.equal(await review.getByTestId('rv-send').isChecked(), true, 'ticked unless unticked');
  assert.equal(await app.evaluate(() => document.activeElement?.dataset.testid), 'rv-cancel', 'Cancel has the focus');
  const totals = () => review.getByTestId('rv-totals').innerText();
  assert.equal(await totals(), `Selected: 1 PO · 2 lines · 10 days · dated ${today}`);
  await shot('s3-review');

  // Raised: refused and said; nothing can be received meanwhile.
  await qty('rp_a').fill('7');
  assert.match(await line('rp_a').getByTestId('rv-qty-error').innerText(), /Never more than the plan: 6 at most/);
  assert.equal(await review.getByTestId('rv-receive').isDisabled(), true);
  await qty('rp_a').fill('6');
  assert.equal(await review.getByTestId('rv-receive').isDisabled(), false);
  // Lowered: says why (partial by default).
  await qty('rp_b').fill('3.5');
  const reason = line('rp_b').getByTestId('rv-reason');
  assert.equal(await reason.inputValue(), 'partial');
  await reason.selectOption('correction');
  assert.match(await line('rp_b').getByTestId('rv-qty-note').innerText(), /Lowered from 4/);
  // By keyboard: the arrows step by quarter days, never above the plan; Space ticks.
  await qty('rp_a').focus();
  await app.keyboard.press('ArrowUp');
  assert.equal(await qty('rp_a').inputValue(), '6', 'never above the plan');
  await app.keyboard.press('ArrowDown');
  assert.equal(await qty('rp_a').inputValue(), '5.75');
  await line('rp_a').getByTestId('rv-reason').waitFor();
  await app.keyboard.press('ArrowUp');
  assert.equal(await qty('rp_a').inputValue(), '6');
  assert.equal(await line('rp_a').getByTestId('rv-reason').count(), 0);
  // Keys right after the dialog opened are not taken (a key still down from what opened it): past that, Space ticks.
  await app.waitForFunction(() => Date.now() > Number(document.querySelector('[data-testid="review-dialog"]')?.dataset.keysFrom));
  await check('rp_c').focus();
  await app.keyboard.press('Space');
  assert.equal(await check('rp_c').isChecked(), true);
  await app.keyboard.press('Space');
  assert.equal(await check('rp_c').isChecked(), false);
  assert.equal(await totals(), `Selected: 1 PO · 2 lines · 9.5 days · dated ${today}`);
  await shot('s4-review-lowered');

  // The last confirmation lists the receipts; Back returns to the review.
  await review.getByTestId('rv-receive').click();
  assert.deepEqual(await app.getByTestId('rv-confirm-list').locator('li').allInnerTexts(),
    [`PO 97601 · Engineer - days · 6 days · ${today}`, `PO 97601 · Architect - days · 3.5 days · ${today}`]);
  await app.getByTestId('confirm-cancel').click();
  await review.getByTestId('rv-review').waitFor();
  assert.equal(await qty('rp_b').inputValue(), '3.5', 'as left');
  await review.getByTestId('rv-receive').click();
  await app.getByTestId('confirm-ok').click();
  await review.getByTestId('rv-done').waitFor({ timeout: 60000 });
  assert.equal(await review.getByTestId('rv-summary').innerText(), '2 received · 9.5 days · 1 skipped · 1 blocked');
  assert.deepEqual(await review.getByTestId('rv-result').evaluateAll((els) => els.map((e) => [e.dataset.ref, e.dataset.outcome])),
    [['rp_a', 'received'], ['rp_b', 'received'], ['rp_c', 'skipped'], ['rp_d', 'blocked']]);
  const po = orderOf('97601');
  assert.deepEqual([po.lines[0].quantiteReceptionne, po.lines[1].quantiteReceptionne, po.raw.montantReception], [11, 3.5, 11600], 'one receipt, by quantity');
  await shot('s5-review-done');

  // Copy summary: plain text, numeric dates.
  await app.evaluate(() => {
    window.__copied = [];
    navigator.clipboard.writeText = async (text) => { window.__copied.push(text); };
  });
  await review.getByTestId('rv-copy').click();
  const [copied] = await app.evaluate(() => window.__copied);
  assert.equal(copied.split('\n')[0], `Receipts from the plan of Example tracker, ${month}, dated ${today}`);
  assert.match(copied, /PO 97601 \(999001\) · Architect - days · 3\.5 days · Received: checked in Talentia/);
  assert.match(copied, /PO 97620 \(999001\) · Change manager - days · — · Blocked: More than is left/);
  // Export: a sheet of the results.
  const [download] = await Promise.all([app.waitForEvent('download'), review.getByTestId('rv-export-csv').click()]);
  assert.match(download.suggestedFilename(), new RegExp(`^PO Boost - Receipts from the plan ${month}_\\d{4}-\\d{2}-\\d{2}_\\d{2}-\\d{2}-\\d{2}\\.csv$`));
  const csv = await readFile(await download.path(), 'utf8');
  const row = csv.split(/\r?\n/).find((l) => l.includes('Architect - days'));
  assert.match(row, /^97601[,;]999001[,;]Architect - days[,;]\d+[,;]day[,;]4(\.00?)?[,;]3[.,]50?[,;]Received[,;]checked in Talentia[,;]Correction$/);
  // The receipt Talentia confirmed waits in this browser for the service (its site not allowed: no tab), days only.
  assert.equal(await review.getByTestId('rv-sent').getAttribute('data-state'), 'stopped');
  assert.equal(await review.getByTestId('rv-sent').getAttribute('data-key'), 'svc.err.noTab');
  const outbox = await app.evaluate(async () => (await chrome.storage.local.get('serviceOutbox')).serviceOutbox);
  assert.deepEqual(outbox.map((e) => [e.kind, e.status, e.service, e.body.poNumber, e.body.reason, e.body.lines.map((l) => [l.planRef, l.quantity])]),
    [['receipt', 'waiting', 'example-tracker', '97601', 'correction', [['rp_a', 6], ['rp_b', 3.5]]]]);
  assert.match(outbox[0].key, new RegExp(`^999001:97601:r\\d+:${today}:[0-9a-f]{12}$`));
  assert.equal(/amount|price/i.test(JSON.stringify(outbox)), false);
  await review.getByTestId('rv-done-close').click();
  await review.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});
