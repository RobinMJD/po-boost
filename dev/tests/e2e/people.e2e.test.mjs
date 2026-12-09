// End-to-end test of colleagues' names for an account Talentia refuses its USERS list, as most are (1.66, lib/people.js),
// its user lookup refused too: a PO's view names its requester once opened, VDoc's creator names a requester only when
// they created their own PO, the login otherwise. The refusal is kept for the account, without any name, and USERS not
// asked again within the week; never a sign-out nor an error shown. Against the local Talentia mock, in Chrome for
// Testing; made-up people.
// Run: node --test --test-concurrency=1 tests/e2e/people.e2e.test.mjs   (from po-boost/dev). Screenshots go to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { openPoBoost, localDay, until } from '../helpers/e2e.mjs';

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
const now = new Date();
const dayOf = (months, day) => localDay(new Date(now.getFullYear(), now.getMonth() - months, day));
const waiting = (n, libelle, who) => ({
  numeroEngagement: n, libelle, statusEngagement: '8', montantEngage: 800, dateEngagement: dayOf(0, 1), creationDate: `${dayOf(0, 1)} 10:00:00`,
  fkDemandeur: who, createdBy: who.toUpperCase(), vdoc: { step: 'Validation Niveau 1', waitingFor: ['Jane ROE'], circuit: ['Jane ROE'] },
});

// asmith's PO was created by cleroy for her; bdurand and cleroy created their own, waiting for approval in VDoc.
const ORDERS = [
  { numeroEngagement: '97801', libelle: 'Names - consulting', statusEngagement: '2', montantEngage: 2000, montantReception: 0, dateReception: '', dateEngagement: dayOf(1, 5), dateValidation: dayOf(1, 6), fkDemandeur: 'asmith', createdBy: 'CLEROY' },
  waiting('97802', 'Names - audit', 'bdurand'),
  waiting('97803', 'Names - travel', 'cleroy'),
];
const people = () => app.evaluate(() => window.__poBoost.people);
const stored = (key) => app.evaluate((k) => chrome.storage.local.get(k).then((v) => v[k]), key);
const usersAsked = () => mock.state.requests.filter((r) => r.path.includes('function=USERS')).length;
// This account's read, as kept (Talentia's address and the user's login).
const accountRead = async () => Object.entries((await stored('peopleRead')) || {}).find(([k]) => k.endsWith('|jdoe'))?.[1];
// The account's read moved `days` back, as if it happened then.
const daysAgo = (days) => app.evaluate((ms) => chrome.storage.local.get('peopleRead').then(({ peopleRead }) => {
  for (const r of Object.values(peopleRead)) Object.assign(r, { tried: r.tried - ms, ...(r.at ? { at: r.at - ms } : {}), ...(r.usersDenied ? { usersDenied: r.usersDenied - ms } : {}) });
  return chrome.storage.local.set({ peopleRead });
}), days * 864e5);
const nameShown = (login) => app.locator(`[data-testid="team-person-row"][data-login="${login}"] [data-testid="team-person-open"]`).innerText();

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: ORDERS, usersDenied: true, userLookup: 'refused' });
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'people', build: { base: mock.url }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  if (await app.getByTestId('welcome-role-both').count()) await app.getByTestId('welcome-role-both').click();
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('USERS refused: VDoc names who created their own PO, a PO\'s view its requester once opened, the login otherwise', async () => {
  // USERS refused (Talentia's access-denied page), the lookup too: kept for the account, with no name in it.
  await until(async () => (await accountRead())?.reason === 'unavailable', { timeout: 30000, what: 'USERS refused' });
  const read = await accountRead();
  assert.deepEqual(Object.keys(read).sort(), ['at', 'complete', 'count', 'ok', 'reason', 'source', 'tried', 'usersDenied']);
  assert.ok(read.usersDenied > 0 && read.ok === false && read.count === 0);
  assert.equal(usersAsked(), 1);
  assert.ok(!mock.state.requests.some((r) => r.path.includes('users/listview')), 'its list never asked');
  // Never a sign-out, never an error shown.
  assert.equal(await app.getByTestId('session-pill').getAttribute('data-status'), 'connected');
  assert.equal(await app.locator('.toast.error, .toast[data-kind="error"]').count(), 0);
  await app.getByTestId('nav-team').click();
  await app.getByTestId('team-scope-all').click();
  await app.getByTestId('team-tab-approvals').click();
  await app.waitForFunction(() => window.__poBoost.people.bdurand?.source === 'vdoc', null, { timeout: 30000 });
  const known = await people();
  assert.equal(known.cleroy?.first, 'Claire', 'created her own PO: VDoc names her');
  assert.equal(known.asmith, undefined, 'her PO was created by cleroy: VDoc\'s creator is not her');
  assert.equal(known.jdoe?.source, 'talentia', 'the user, as Talentia names them');
  await app.waitForFunction(() => document.querySelector('[data-testid="team-approver"][data-name="Jane ROE"] [data-po="97802"] td:nth-child(3)')?.textContent === 'Bruno DURAND', null, { timeout: 20000 });
  // asmith: her login, until her PO's view is opened.
  await app.getByTestId('team-tab-month').click();
  assert.equal(await nameShown('asmith'), 'asmith');
  await app.locator('[data-testid="team-person-row"][data-login="asmith"] [data-testid="team-person-open"]').click();
  await app.getByTestId('team-person').getByTestId('po-open').click();
  await app.getByTestId('po-details').waitFor();
  await app.waitForFunction(() => window.__poBoost.people.asmith?.source === 'talentia', null, { timeout: 30000 });
  for (let i = 0; i < 4 && await app.locator('.modal-backdrop').count(); i++) await app.locator('.modal-backdrop').last().getByTestId('modal-close').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="team-person-row"][data-login="asmith"] [data-testid="team-person-open"]')?.textContent === 'Anna SMITH', null, { timeout: 20000 });
  await shot('people-fallbacks');
  assert.deepEqual(scriptErrors, []);
});

test('USERS refused: not asked again within the week, the lists read again meanwhile; then asked again, quietly', async () => {
  const lookups = () => mock.state.requests.filter((r) => r.path.includes('/services/private/api/dropdowns') && /_Utilisateur/.test(r.body || '')).length;
  const [users, looked] = [usersAsked(), lookups()];
  // The lists read again: nothing asked.
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('orders-refresh').click();
  await app.waitForTimeout(3500);
  await app.evaluate(() => window.__poBoost.readPeopleDirectory());
  assert.deepEqual([usersAsked(), lookups()], [users, looked], 'at once');
  await daysAgo(2);
  await app.evaluate(() => window.__poBoost.readPeopleDirectory());
  assert.deepEqual([usersAsked(), lookups()], [users, looked], 'two days later');
  await daysAgo(4);
  await app.evaluate(() => window.__poBoost.readPeopleDirectory());
  assert.deepEqual([usersAsked(), lookups()], [users, looked], 'six days later');
  // A week on: asked again, refused again, quietly.
  await daysAgo(1);
  await app.evaluate(() => window.__poBoost.readPeopleDirectory());
  assert.deepEqual([usersAsked(), lookups()], [users + 1, looked + 1]);
  assert.equal((await accountRead()).reason, 'unavailable');
  assert.equal(await app.getByTestId('session-pill').getAttribute('data-status'), 'connected');
  assert.equal(await app.locator('.toast.error, .toast[data-kind="error"]').count(), 0);
  // A picker's "Load more" (lib/people.js loadDirectory): refused for the week, said so, nothing asked.
  assert.deepEqual(await app.evaluate(() => window.__poBoost.loadPeopleDirectory({ force: true })), { ok: false, count: 0, reason: 'denied' });
  assert.deepEqual([usersAsked(), lookups()], [users + 1, looked + 1]);
  // Settings' diagnostics can say where names come from; nothing else does.
  assert.deepEqual(await app.evaluate(() => window.__poBoost.peopleStatus()).then(({ source, usersRefused }) => ({ source, usersRefused })), { source: '', usersRefused: true });
  // Only the PO, receipt and USERS functions were ever opened.
  const opened = new Set(mock.state.requests.filter((r) => r.path.includes('dashboardFunction.action')).map((r) => new URL(r.path, mock.url).searchParams.get('function')));
  assert.deepEqual([...opened].sort(), ['ENGDE', 'ENRDE', 'USERS']);
  assert.deepEqual(scriptErrors, []);
});
