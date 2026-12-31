// End-to-end test of the Team page (1.66, views/team.js): the month-end board person by person and department by department
// (Home's rules), a person's POs, chase messages copied (and their e-mail draft), follow-ups recorded on each PO and back on
// Home when their check date comes, the approvals board by approver (VDoc), the receipt calendar and its export, and a
// person's printable summary. Against the local Talentia mock (signed in), in Chrome for Testing; made-up POs and people.
// Run: node --test --test-concurrency=1 tests/e2e/team.e2e.test.mjs   (from po-boost/dev). Screenshots go to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { unzip } from '../helpers/unzip.mjs';
import { openPoBoost, localDay, until, pickFrom } from '../helpers/e2e.mjs';
import { closingOf } from '../../../extension/lib/team.js';

let mock;
let app;
let closeBrowser;
const scriptErrors = [];
const shots = process.env.E2E_SHOTS;
const shot = async (name) => {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await app.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  await app.screenshot({ path: path.join(shots, `${name}.png`) });
};

// Days as PO Boost counts them (this computer's time zone).
const now = new Date();
const today = localDay(now);
const dayOf = (months, day) => localDay(new Date(now.getFullYear(), now.getMonth() - months, day));
const ago = (n) => localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n));
const ym = (months) => dayOf(months, 1).slice(0, 7);
const plusDays = (n) => localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));

const ASMITH = { fkDemandeur: 'asmith', createdBy: 'ASMITH' };
const BDURAND = { fkDemandeur: 'bdurand', createdBy: 'BDURAND' };
const CLEROY = { fkDemandeur: 'cleroy', createdBy: 'CLEROY' };
const approved = (n, extra) => ({
  numeroEngagement: n, statusEngagement: '2', fkCodeService: 'TEST-ENTITY', montantReception: 0, dateReception: '', dateEngagement: dayOf(1, 5), dateValidation: dayOf(1, 6), ...extra,
});
const inApproval = (n, waitingFor, created, extra) => ({
  numeroEngagement: n, statusEngagement: '8', fkCodeService: 'TEST-ENTITY', montantEngage: 3000, dateEngagement: created, creationDate: `${created} 10:00:00`,
  vdoc: { step: 'Validation Niveau 1', waitingFor, circuit: ['Jane ROE', 'Max POE'] }, ...extra,
});
// Made-up POs: the user's own to receive; asmith's to receive, received this month and one received two months ago;
// bdurand's in another department; three waiting for an approver in VDoc.
const ORDERS = [
  approved('97601', { libelle: 'Team - own monitoring tool', montantEngage: 1500 }),
  approved('97602', { libelle: 'Team - consulting', montantEngage: 2000, ...ASMITH }),
  approved('97603', { libelle: 'Team - licences', montantEngage: 900, montantReception: 300, dateReception: today, receptionBy: 'asmith', ...ASMITH }),
  approved('97604', {
    libelle: 'Team - support', montantEngage: 6000, montantReception: 1000, dateEngagement: dayOf(3, 8), dateValidation: dayOf(3, 10), dateReception: dayOf(2, 12), receptionBy: 'asmith', ...ASMITH,
  }),
  approved('97605', { libelle: 'Team - audit', montantEngage: 3000, fkCodeService: 'IT_INFRA', ...BDURAND }),
  inApproval('97606', ['Jane ROE'], ago(4), { libelle: 'Team - new laptops', ...BDURAND }),
  inApproval('97607', ['Jane ROE'], ago(12), { libelle: 'Team - training', montantEngage: 1200, ...CLEROY }),
  inApproval('97608', ['Max POE'], ago(2), { libelle: 'Team - travel', montantEngage: 800, ...CLEROY }),
];
const closing = closingOf(today);
// On the 1st, last month's receipts can still be entered: the POs with none are missing then, and asked for by its last day.
const { prev } = closing;
const dueBy = prev ? prev.safe : closing.dueBy;
const money = (n) => `€${n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const waitUntil = (fn, arg, options) => until(() => app.evaluate(fn, arg), { what: String(fn), ...options });
const stored = (key) => app.evaluate((k) => chrome.storage.local.get(k).then((v) => v[k]), key);
const rows = (testId) => app.getByTestId(testId).locator('tbody tr').evaluateAll((trs) => trs.map((tr) => tr.dataset.login ?? tr.dataset.po ?? tr.dataset.dept));

async function auditUi() {
  return app.evaluate(() => {
    const problems = [];
    const show = (el) => el.outerHTML.replace(/\s+/g, ' ').slice(0, 140);
    for (const b of document.querySelectorAll('button')) {
      if (b.getAttribute('type') !== 'button') problems.push(`type: ${show(b)}`);
      if (!(b.textContent || '').trim() && !(b.getAttribute('aria-label') || '').trim()) problems.push(`no name: ${show(b)}`);
    }
    const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
    for (const id of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) problems.push(`duplicate id: ${id}`);
    for (const el of document.querySelectorAll('input, select, textarea')) {
      if (el.type === 'hidden' || el.hidden || el.closest('.sr-only')) continue;
      const named = el.labels?.length || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby');
      if (!named) problems.push(`no label: ${show(el)}`);
    }
    return problems;
  });
}

// What the page copies: kept here (rich text and plain).
const stubClipboard = () => app.evaluate(() => {
  window.__copied = [];
  navigator.clipboard.write = async (items) => {
    for (const item of items) window.__copied.push({ text: await (await item.getType('text/plain')).text(), html: await (await item.getType('text/html')).text() });
  };
  navigator.clipboard.writeText = async (text) => { window.__copied.push({ text }); };
});
const closeDialogs = async () => {
  for (let i = 0; i < 4 && await app.locator('.modal-backdrop').count(); i++) await app.locator('.modal-backdrop').last().getByTestId('modal-close').click();
};

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS });
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'team', build: { base: mock.url }, launch: { acceptDownloads: true }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  if (await app.getByTestId('welcome-role-both').count()) await app.getByTestId('welcome-role-both').click();
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  // Talentia's USERS list read once the lists are there (1.66): every colleague named, none of their POs opened.
  await app.waitForFunction(() => window.__poBoost?.people?.bdurand?.source === 'users', null, { timeout: 30000 });
  // A picker's "Load more" (lib/people.js loadDirectory): read a moment ago, not again; how many it named.
  const lists = () => mock.state.requests.filter((r) => r.path.includes('users/listview')).length;
  const listed = lists();
  const loaded = await app.evaluate(() => window.__poBoost.loadPeopleDirectory({ force: true }));
  assert.equal(loaded.ok, true);
  assert.ok(loaded.count >= 8, String(loaded.count));
  assert.equal(lists(), listed);
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('month-end board: the month being closed and its deadline, each person\'s receipts as Home counts them, by department; a person\'s POs open', async () => {
  // In the menu, under Monitoring.
  await app.locator('.nav-group[data-group="monitoring"]').waitFor();
  await app.getByTestId('nav-team').click();
  await app.getByTestId('team-panel-month').waitFor({ timeout: 30000 });
  assert.equal(await app.evaluate(() => location.hash), '#team');
  await app.getByTestId('team-scope-all').click();
  const closingCard = app.getByTestId('team-closing');
  assert.equal(await closingCard.getAttribute('data-month'), today.slice(0, 7));
  assert.equal(await app.getByTestId('team-left').getAttribute('data-days'), String(closing.daysLeft));
  assert.match(await closingCard.innerText(), new RegExp(`Receipts due by ${Number(closing.dueBy.slice(8))} [A-Z][a-z]{2}`));
  // Everyone's: four receipts to do (the user's, asmith's two, bdurand's), one received this month.
  await waitUntil(() => document.querySelector('[data-testid="team-kpi-todo"]')?.dataset.count === '4');
  assert.equal(await app.getByTestId('team-kpi-done').getAttribute('data-count'), '1');
  assert.equal(await app.getByTestId('team-kpi-toReceive').getAttribute('data-amount'), String(1500 + 2000 + 5000 + 3000));
  const people = await rows('team-people');
  assert.deepEqual(people.slice(0, 1), ['asmith'], 'the most to do first');
  assert.deepEqual([...people].sort(), ['asmith', 'bdurand', 'jdoe'].sort(), 'each PO under its owner; POs in approval are not on the board');
  const smith = app.locator('[data-testid="team-person-row"][data-login="asmith"]');
  // Each person by name (Talentia's user lookup), the login beside it.
  assert.equal(await smith.getByTestId('team-person-open').innerText(), 'Anna SMITH');
  assert.equal(await smith.locator('.sub').innerText(), 'asmith');
  assert.equal(await app.locator('[data-testid="team-person-row"][data-login="bdurand"] [data-testid="team-person-open"]').innerText(), 'Bruno DURAND');
  assert.deepEqual(await smith.locator('td.num').allInnerTexts(), ['2', '1', '0', prev ? '2' : '0', '0', '€7,000'], 'a total of several POs: whole euros');
  assert.match(await smith.locator('.team-progress-num').innerText(), /33\s?%/);
  assert.deepEqual(await rows('team-depts'), ['TEST-ENTITY', 'IT_INFRA']);
  // A figure opens the POs behind it.
  await app.getByTestId('team-kpi-todo').click();
  const drill = app.getByTestId('team-drill');
  await drill.waitFor();
  assert.equal(await drill.getByTestId('team-drill-totals').getAttribute('data-count'), '4');
  assert.equal(await drill.getByTestId('team-drill-totals').getAttribute('data-amount'), '11500');
  assert.deepEqual(await drill.getByTestId('team-drill-row').evaluateAll((trs) => trs.map((tr) => tr.dataset.po)), ['97604', '97605', '97602', '97601'], 'the most left first');
  await drill.getByTestId('team-drill-close').click();
  await drill.waitFor({ state: 'detached' });
  // Mine: the user's own, as Home counts them.
  await app.getByTestId('team-scope-mine').click();
  await waitUntil(() => document.querySelector('[data-testid="team-kpi-todo"]')?.dataset.count === '1');
  assert.equal(await app.evaluate(() => JSON.parse(localStorage.getItem('poBoost.prefs'))['team.scope']), 'mine', 'kept across sessions');
  await app.getByTestId('team-scope-all').click();
  // One department.
  await pickFrom(app.getByTestId('team-dept'), 'IT_INFRA');
  await waitUntil(() => document.querySelector('[data-testid="team-kpi-todo"]')?.dataset.count === '1');
  assert.deepEqual(await rows('team-people'), ['bdurand']);
  // Kept when coming back to the page (1.93.1).
  await app.evaluate(() => { location.hash = '#home'; });
  await app.getByTestId('team').waitFor({ state: 'detached' });
  await app.evaluate(() => { location.hash = '#team'; });
  await app.getByTestId('team-people').waitFor();
  assert.equal(await app.getByTestId('team-dept').getAttribute('data-value'), 'IT_INFRA');
  assert.deepEqual(await rows('team-people'), ['bdurand']);
  await pickFrom(app.getByTestId('team-dept'), '');
  await waitUntil(() => document.querySelector('[data-testid="team-kpi-todo"]')?.dataset.count === '4');
  assert.deepEqual(await auditUi(), [], 'month-end board');
  await shot('team-month');
  // In French.
  await app.getByTestId('lang-fr').click();
  await app.locator('.team .page-head h1', { hasText: 'Équipe' }).waitFor();
  assert.match(await app.getByTestId('team-closing').innerText(), /Clôture du mois\u00a0: \p{L}+/u);
  assert.match(await app.getByTestId('team-kpi-todo').innerText(), /Réceptions à faire/);
  await shot('team-month-fr');
  await app.getByTestId('lang-en').click();
  await app.locator('.team .page-head h1', { hasText: 'Team' }).waitFor();

  // A person's POs: what each one needs this month, each opened as Purchase orders opens it.
  await smith.getByTestId('team-person-open').click();
  const drawer = app.getByTestId('team-person');
  await drawer.waitFor();
  const toReceive = prev ? 'Missing last month' : 'To receive';
  assert.deepEqual(await drawer.getByTestId('team-person-po').evaluateAll((trs) => trs.map((tr) => [tr.dataset.po, tr.cells[tr.cells.length - 2].textContent])),
    [['97604', toReceive], ['97602', toReceive], ['97603', 'Received']]);
  assert.equal(await drawer.getByTestId('team-person-link').getAttribute('href'), '#person?login=asmith');
  await drawer.getByTestId('team-person-ask').waitFor();
  assert.deepEqual(await auditUi(), [], 'a person\'s POs');
  await shot('team-person');
  await drawer.locator('[data-po="97604"]').getByTestId('po-open').click();
  await app.getByTestId('po-details').waitFor();
  assert.match(await app.getByTestId('po-details').locator('h2').first().innerText(), /97604/);
  await closeDialogs();
  assert.deepEqual(scriptErrors, []);
});

test('chase: one message per person, in the app\'s language, copied for Teams or opened as an e-mail draft; each PO records the chase', async () => {
  await closeDialogs();
  await stubClipboard();
  const smith = app.locator('[data-testid="team-person-row"][data-login="asmith"]');
  await smith.getByTestId('team-person-chase').click();
  const dialog = app.getByTestId('chase');
  await dialog.waitFor();
  assert.match(await dialog.locator('h2').first().innerText(), /^Ask to receive · 1 person$/);
  const text = dialog.getByTestId('chase-text');
  const day = Number(dueBy.slice(8));
  const month = new Date(`${dueBy}T00:00:00`).toLocaleString('en-GB', { month: 'long' });
  // Finance's day passed (any day after it in the month): as soon as possible, never a day gone by.
  const late = dueBy < plusDays(0);
  const ask = late ? `as soon as possible? They were due on ${day} ${month}.` : `by ${day} ${month}?`;
  const intro = `Hello Anna,\n\nCould you enter the receipts of these 2 purchase orders in Talentia ${ask}\n\n• PO 97602 · Team - consulting · `;
  assert.ok((await text.inputValue()).startsWith(intro), await text.inputValue());
  // The name the greeting says, changed: the message follows.
  await dialog.getByTestId('chase-name').fill('Anna');
  assert.match(await text.inputValue(), /^Hello Anna,\n/);
  assert.match(await text.inputValue(), /PO 97604 · Team - support · .* · €5,000\.00 left to receive/);
  // The e-mail draft: no recipient, its subject and body.
  const href = await dialog.getByTestId('chase-mail').getAttribute('href');
  assert.ok(href.startsWith('mailto:?subject='), href);
  assert.match(decodeURIComponent(href), new RegExp(`subject=Receipts to enter in Talentia ${late ? 'as soon as possible' : `by ${day} ${month}`}&body=Hello Anna,\r\n`));
  assert.deepEqual(await auditUi(), [], 'chase dialog');
  await shot('team-chase');
  await dialog.getByTestId('chase-copy').click();
  await dialog.getByTestId('chase-done').waitFor();
  const [copied] = await (await app.waitForFunction(() => window.__copied.length && window.__copied)).jsonValue();
  assert.equal(copied.text, await text.inputValue());
  assert.match(copied.html, /<li>PO 97602 · Team - consulting · .*<\/li><li>PO 97604 · /);
  // Recorded on each PO: when, to whom, to receive; checked again three days later.
  const kept = await stored('poFollowups');
  const of = (po) => Object.entries(kept).find(([k]) => k.endsWith(`|${po}`))?.[1];
  for (const po of ['97602', '97604']) {
    assert.deepEqual(of(po).chases.map((c) => [c.to.login, c.kind]), [['asmith', 'receive']], po);
    assert.equal(of(po).next, plusDays(3));
  }
  assert.equal(of('97603'), undefined, 'received this month: not chased');
  await dialog.getByTestId('chase-close').click();

  // Several people ticked: one message each.
  await app.locator('[data-testid="team-person-row"][data-login="asmith"] [data-testid="team-select"]').check();
  await app.locator('[data-testid="team-person-row"][data-login="bdurand"] [data-testid="team-select"]').check();
  assert.match(await app.getByTestId('team-bulk').innerText(), /2 people selected/);
  await app.getByTestId('team-chase-selected').click();
  await dialog.waitFor();
  assert.deepEqual(await dialog.getByTestId('chase-person').evaluateAll((els) => els.map((e) => e.dataset.login)), ['asmith', 'bdurand']);
  await dialog.getByTestId('chase-close').click();
  await app.getByTestId('team-select-clear').click();

  // From Purchase orders: the ticked POs' owners, and a PO's ⋮ menu.
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('scope-all').click();
  const table = app.getByTestId('talentia-table');
  await table.locator('tr[data-po="97605"]').waitFor({ timeout: 20000 });
  // A colleague's PO says whose by name, its login on hover, though it was never opened.
  assert.match(await table.locator('tr[data-po="97605"]').innerText(), /by Bruno DURAND/);
  assert.match(await table.locator('tr[data-po="97605"] .sub[data-login]').first().getAttribute('title'), /^bdurand$/i);
  await table.locator('tr[data-po="97605"] [data-testid="select-row"]').check();
  await app.getByTestId('bulk-chase-receive').click();
  await dialog.waitFor();
  assert.deepEqual(await dialog.getByTestId('chase-person').evaluateAll((els) => els.map((e) => e.dataset.login)), ['bdurand']);
  await dialog.getByTestId('chase-close').click();
  await app.getByTestId('bulk-clear').click();
  await table.locator('tr[data-po="97605"]').getByTestId('row-menu').click();
  await app.getByTestId('row-menu-chase-receive').click();
  await dialog.waitFor();
  await dialog.getByTestId('chase-close').click();
  assert.deepEqual(scriptErrors, []);
});

test('chase: the messages include what is ticked, rebuilt at once; one edited by hand kept; the choice remembered after a reload', async () => {
  await closeDialogs();
  await stubClipboard();
  await app.getByTestId('nav-team').click();
  await app.getByTestId('team-tab-month').click();
  const chaseSmith = () => app.locator('[data-testid="team-person-row"][data-login="asmith"] [data-testid="team-person-chase"]').click();
  await chaseSmith();
  const dialog = app.getByTestId('chase');
  await dialog.waitFor();
  const include = dialog.getByTestId('chase-include');
  const ticked = () => include.locator('input[type="checkbox"]').evaluateAll((els) => els.filter((e) => e.checked).map((e) => e.dataset.field));
  const DEFAULTS = ['number', 'description', 'supplier', 'left', 'deadline', 'nothing'];
  assert.equal(await include.locator('legend').innerText(), 'Include:');
  assert.deepEqual(await ticked(), DEFAULTS, 'today\'s message');
  assert.equal(await dialog.getByTestId('chase-fields-default').isVisible(), false);
  const text = dialog.getByTestId('chase-text');
  const [, supplier] = /\n• PO 97602 · Team - consulting · (.+) · €[\d,.]+ left to receive\n/.exec(await text.inputValue()) || [];
  assert.ok(supplier, await text.inputValue());
  // Supplier and amount left unticked: every message rebuilt at once.
  await include.getByTestId('chase-field-supplier').uncheck();
  await include.getByTestId('chase-field-left').uncheck();
  assert.match(await text.inputValue(), /\n• PO 97602 · Team - consulting\n• PO 97604 · Team - support\n/);
  assert.equal(await dialog.getByTestId('chase-fields-default').isVisible(), true);
  // A PO stays named: the description unticked, the number cannot be.
  await include.getByTestId('chase-field-description').uncheck();
  assert.equal(await include.getByTestId('chase-field-number').isDisabled(), true);
  await include.getByTestId('chase-field-description').check();
  assert.equal(await include.getByTestId('chase-field-number').isDisabled(), false);
  assert.deepEqual(await auditUi(), [], 'chase dialog, its ticks');
  await shot('team-chase-include');
  // Copied as shown.
  await dialog.getByTestId('chase-copy').click();
  await dialog.getByTestId('chase-done').waitFor();
  const [copied] = await (await app.waitForFunction(() => window.__copied.length && window.__copied)).jsonValue();
  assert.equal(copied.text, await text.inputValue());
  assert.ok(!copied.html.includes('left to receive') && !copied.html.includes(supplier), copied.html);
  // Edited by hand: kept when a tick changes, "Rebuild message" offered.
  await text.fill('Hello Anna, my own words.');
  await dialog.getByTestId('chase-edited').waitFor();
  await include.getByTestId('chase-field-total').check();
  assert.equal(await text.inputValue(), 'Hello Anna, my own words.');
  await dialog.getByTestId('chase-rebuild').click();
  assert.match(await text.inputValue(), /\n\nTotal left to receive: €[\d,.]+\n/);
  assert.equal(await dialog.getByTestId('chase-edited').isVisible(), false);
  await include.getByTestId('chase-field-total').uncheck();
  await dialog.getByTestId('chase-close').click();
  // Remembered after a reload.
  await app.reload();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  await app.getByTestId('nav-team').click();
  await app.locator('[data-testid="team-person-row"][data-login="asmith"]').waitFor({ timeout: 30000 });
  await chaseSmith();
  await dialog.waitFor();
  assert.deepEqual(await ticked(), ['number', 'description', 'deadline', 'nothing']);
  assert.match(await text.inputValue(), /\n• PO 97602 · Team - consulting\n/);
  // Back to the defaults: nothing remembered.
  await dialog.getByTestId('chase-fields-default').click();
  assert.deepEqual(await ticked(), DEFAULTS);
  assert.equal(await app.evaluate(() => JSON.parse(localStorage.getItem('poBoost.prefs') || '{}')['chase.receive.fields']), undefined);
  await dialog.getByTestId('chase-close').click();
  assert.deepEqual(scriptErrors, []);
});

test('follow-up: chased when and to whom on the PO\'s page, its next check set there; back on Home when it comes, put off or done', async () => {
  await closeDialogs();
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  const table = app.getByTestId('talentia-table');
  await table.locator('tr[data-po="97602"]').waitFor({ timeout: 20000 });
  await table.locator('tr[data-po="97602"] td').nth(2).click();
  const details = app.getByTestId('po-details');
  await details.waitFor();
  // In a tab of its own (1.66), not under the PO's key figures.
  assert.equal(await details.locator('.pd > [data-testid="po-followup"]').count(), 0, 'not in the page\'s head');
  await details.getByTestId('pd-tab-followup').click();
  const block = details.getByTestId('po-followup');
  await block.waitFor();
  assert.match(await block.getByTestId('fu-last').innerText(), /^Chased \d{1,2} [A-Z][a-z]{2} · Anna SMITH \(to receive\) · 2 chases$/);
  assert.equal(await block.getByTestId('fu-next-input').inputValue(), plusDays(3));
  // Its receipt calendar, folded.
  await details.getByTestId('po-calendar').locator('summary').click();
  await details.getByTestId('po-calendar-table').waitFor();
  // Due today: back on Home.
  await block.getByTestId('fu-next-input').fill(today);
  await until(async () => Object.entries(await stored('poFollowups')).find(([k]) => k.endsWith('|97602'))?.[1].next === today, { what: 'next check today' });
  assert.deepEqual(await auditUi(), [], 'PO follow-up');
  await shot('team-po-followup');
  await closeDialogs();
  await app.getByTestId('nav-home').click();
  const card = app.getByTestId('home-followups');
  await card.locator('[data-testid="fu-item"][data-po="97602"]').waitFor({ timeout: 20000 });
  assert.deepEqual(await card.getByTestId('fu-item').evaluateAll((els) => els.map((e) => e.dataset.po)), ['97602']);
  assert.match(await card.innerText(), /To check again today[\s\S]*PO 97602 · Team - consulting[\s\S]*Chased .* · Anna SMITH \(to receive\) · to check today/);
  await shot('team-home-followups');
  // A cold start (1.93.1): Open there once Talentia's lists are read.
  await app.reload();
  await card.locator('[data-testid="fu-item"][data-po="97602"] [data-testid="fu-open"]').waitFor({ timeout: 20000 });
  // Put off three days: gone from Home until then.
  await card.getByTestId('fu-snooze').click();
  await card.locator('[data-testid="fu-item"]').first().waitFor({ state: 'detached' });
  assert.equal(Object.entries(await stored('poFollowups')).find(([k]) => k.endsWith('|97602'))[1].next, plusDays(3));
  assert.deepEqual(scriptErrors, []);
});

test('approvals board: the POs in approval by the approver VDoc says they wait for, the oldest wait first; each approver asked', async () => {
  await stubClipboard();
  await app.getByTestId('nav-team').click();
  await app.getByTestId('team-tab-approvals').click();
  assert.equal(await app.evaluate(() => location.hash), '#team?tab=approvals');
  await waitUntil(() => [...document.querySelectorAll('[data-testid="team-approver"]')].map((e) => e.dataset.name).join() === 'Jane ROE,Max POE', null, { timeout: 30000 });
  const janeCard = app.locator('[data-testid="team-approver"][data-name="Jane ROE"]');
  assert.deepEqual(await janeCard.getByTestId('team-approval-po').evaluateAll((trs) => trs.map((tr) => tr.dataset.po)), ['97607', '97606'], 'the oldest wait first');
  await waitUntil(() => /Level 1 of 2/.test(document.querySelector('[data-testid="team-approver"][data-name="Jane ROE"] [data-po="97607"]')?.textContent || ''), null, { timeout: 30000 });
  assert.equal(await janeCard.locator('[data-po="97607"] [data-testid="team-waiting"]').getAttribute('data-days'), '12');
  assert.match(await janeCard.locator('[data-po="97607"] [data-testid="team-waiting"]').innerText(), /≈ 12 days/);
  assert.deepEqual(await auditUi(), [], 'approvals board');
  await shot('team-approvals');
  await janeCard.getByTestId('team-approver-chase').click();
  const dialog = app.getByTestId('chase');
  await dialog.waitFor();
  const text = await dialog.getByTestId('chase-text').inputValue();
  assert.match(text, /^Hello Jane ROE,\n\nThese 2 purchase orders are waiting for your approval in VDoc:\n\n• PO 97607 · Team - training · .* · €1,200\.00 · waiting for 12 days\n• PO 97606 /);
  await dialog.getByTestId('chase-copy').click();
  await dialog.getByTestId('chase-done').waitFor();
  const kept = await stored('poFollowups');
  const of = (po) => Object.entries(kept).find(([k]) => k.endsWith(`|${po}`))?.[1];
  assert.deepEqual(of('97607').chases.map((c) => [c.to.name, c.kind]), [['Jane ROE', 'approve']]);
  await dialog.getByTestId('chase-close').click();
  assert.deepEqual(scriptErrors, []);
});

test('receipt calendar: each active PO\'s months by person, from its approval to this month, exported as month-end evidence', async () => {
  await app.getByTestId('team-tab-calendar').click();
  const cal = app.getByTestId('team-calendar');
  await cal.waitFor({ timeout: 20000 });
  assert.deepEqual(await cal.getByTestId('rc-group').evaluateAll((els) => els.map((e) => e.dataset.login)).then((l) => [...l].sort()), ['asmith', 'bdurand', 'jdoe']);
  const cells = await cal.locator('[data-testid="rc-row"][data-po="97604"] [data-testid="rc-cell"]').evaluateAll((els) => els.map((e) => [e.dataset.ym, e.dataset.kind]));
  assert.deepEqual(cells, [[ym(3), 'unknown'], [ym(2), 'received'], [ym(1), 'missing'], [ym(0), 'current']]);
  assert.match(await cal.locator(`[data-po="97604"] [data-ym="${ym(2)}"]`).getAttribute('data-tip'), /: Received on 12 [A-Z][a-z]{2}$/);
  await app.getByTestId('rc-legend').waitFor();
  assert.deepEqual(await auditUi(), [], 'calendar');
  await shot('team-calendar');
  // Exported: one row per PO, each month in words.
  await app.getByTestId('team-export').click();
  const [file] = await Promise.all([app.waitForEvent('download'), app.getByTestId('team-export-xlsx').click()]);
  assert.match(file.suggestedFilename(), /^Receipt calendar_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.xlsx$/);
  const book = unzip(new Uint8Array(await readFile(await file.path())));
  assert.match(book['xl/workbook.xml'], /<sheet name="Receipt calendar"/);
  const missing = prev ? 'Missing \\(can still be entered\\)' : 'Missing';
  assert.match(book['xl/worksheets/sheet1.xml'], new RegExp(`<t>97604</t>[\\s\\S]*?<t>Received on 12 [A-Z][a-z]{2} \\d{4}</t>[\\s\\S]*?<t>${missing}</t>[\\s\\S]*?<t>This month: to do</t>`));
  await app.getByTestId('team-export').click();
  const [csv] = await Promise.all([app.waitForEvent('download'), app.getByTestId('team-export-csv').click()]);
  assert.match(await readFile(await csv.path(), 'utf8'), /97604/);
  assert.deepEqual(scriptErrors, []);
});

test('person summary: their open POs, receipts due, approvals waiting, follow-ups and notes, on one printable page', async () => {
  // A note of the user's on one of asmith's POs.
  await app.evaluate(() => window.__poBoost.setPoNote(window.__poBoost.service.orders.find((o) => o.number === '97604'), 'Asked for the November time sheet.'));
  await app.getByTestId('team-tab-month').click();
  await app.locator('[data-testid="team-person-row"][data-login="asmith"] [data-testid="team-person-summary"]').click();
  const page = app.getByTestId('person');
  await page.waitFor();
  assert.equal(await app.evaluate(() => location.hash), '#person?login=asmith');
  assert.equal(await page.getByTestId('person-name').innerText(), 'Summary · Anna SMITH');
  await waitUntil(() => document.querySelector('[data-testid="person-kpi-todo"]')?.dataset.count === '2', null, { timeout: 20000 });
  assert.equal(await page.getByTestId('person-kpi-open').getAttribute('data-count'), '3');
  assert.deepEqual(await page.getByTestId('person-receive-table').locator('tbody tr').evaluateAll((trs) => trs.map((tr) => tr.dataset.po).sort()), ['97602', '97603', '97604']);
  assert.equal(await page.getByTestId('person-followups').getAttribute('data-count'), '2');
  assert.match(await page.getByTestId('person-notes').innerText(), /PO 97604[\s\S]*Asked for the November time sheet\./);
  assert.deepEqual(await auditUi(), [], 'person summary');
  await shot('team-person-summary');
  // Printed: the page alone, no menu nor buttons; "Print / Save as PDF" opens the browser's print.
  await app.emulateMedia({ media: 'print' });
  assert.equal(await app.locator('.sidebar').isVisible(), false);
  assert.equal(await page.getByTestId('person-print').isVisible(), false);
  assert.equal(await page.getByTestId('person-receive').isVisible(), true);
  await shot('team-person-print');
  await app.emulateMedia({ media: 'screen' });
  await app.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed += 1; }; });
  await page.getByTestId('person-print').click();
  assert.equal(await app.evaluate(() => window.__printed), 1);
  // Quick search finds them by name, their login beside it, and opens their summary (1.66).
  await app.getByTestId('nav-team').click();
  await app.keyboard.press('Control+K');
  const palette = app.getByTestId('palette');
  await palette.getByTestId('palette-input').fill('anna');
  const option = palette.locator('[data-testid="palette-option"][data-key="person:asmith"]');
  assert.match(await option.innerText(), /Anna SMITH\s+Person · asmith · \d+ POs/);
  await palette.getByTestId('palette-input').press('Enter');
  await page.getByTestId('person-name').filter({ hasText: 'Summary · Anna SMITH' }).waitFor();
  // In French.
  await app.getByTestId('lang-fr').click();
  await page.getByTestId('person-name').filter({ hasText: 'Synthèse · Anna SMITH' }).waitFor();
  await app.getByTestId('lang-en').click();
  await page.getByTestId('person-name').filter({ hasText: 'Summary · Anna SMITH' }).waitFor();
  assert.deepEqual(scriptErrors, []);
});
