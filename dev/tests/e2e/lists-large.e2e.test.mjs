// End-to-end test of Talentia's lists read in full however large (1.79, lib/talentia/engde.js, lib/list-reads.js,
// ui/list-reads.js): a full list ("Tous") of 15,000 POs over three companies (more than the 10,000 rows read before
// 1.79, sorted by company: the last company's POs were cut in silence), read one company at a time, with Talentia capping
// its pages (the page size falls back); every PO of the last company there. Then one company's full list failing: an
// amber banner on Purchase orders and Home, the data chip, Settings & help → Data's diagnostics (counts only), and Read
// again. Against the local Talentia mock (signed in), in Chrome for Testing; made-up POs.
// Run: node --test --test-concurrency=1 tests/e2e/lists-large.e2e.test.mjs   (from po-boost/dev).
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
  await app.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  await app.screenshot({ path: path.join(shots, `${name}.png`) });
};

const COMPANIES = ['999001', '999002', '999003'];
const PER_COMPANY = Number(process.env.PER || 5000);
const daysAgo = (n) => todayIso(new Date(Date.now() - n * 864e5));
// Received in full, each company's: 5,000 (15,000 in all), and one to receive.
const ORDERS = COMPANIES.flatMap((company, c) => [
  ...Array.from({ length: PER_COMPANY }, (_, i) => ({
    numeroEngagement: String(300000 + c * 100000 + i), fkSociete: company, libelle: `Service ${company}-${i}`, statusEngagement: '3', valueSatut: 'Réceptionné',
    montantEngage: 1000, montantReception: 1000, montantFacture: 1000, dateEngagement: i % 2 ? daysAgo(100) : daysAgo(1200), dateReception: daysAgo(30), receptionBy: 'jdoe',
  })),
  { numeroEngagement: String(290000 + c), fkSociete: company, libelle: `Open ${company}`, statusEngagement: '2', montantEngage: 5000, montantReception: 0 },
]);
const LAST_OF_LAST = String(300000 + 2 * 100000 + PER_COMPANY - 1);
const service = (fn, arg) => app.evaluate(fn, arg);
const closedCount = (company) => service((c) => (window.__poBoost.service.closedOrders?.orders || []).filter((o) => o.company === c).length, company).catch(() => 0);

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  // Talentia answering at most 300 rows a page, whatever is asked: PO Boost falls back to 200.
  await mock.setScenario({ orders: ORDERS, companyChoices: COMPANIES, listPageMax: 300 });
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'lists-large', build: { base: mock.url }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 60000 });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('a full list of 15,000 POs over three companies: read one company at a time to its total; every PO of the last company there', async () => {
  try {
    await until(async () => (await closedCount('999003')) === PER_COMPANY, { what: 'the last company read in full', timeout: 180000 });
  } catch (err) {
    console.log(await service(() => { const s = window.__poBoost.service; return JSON.stringify({ st: s.state.status, scope: s.scope, loading: !!s.closedLoading, pending: s.closedPending, closed: s.closedOrders && { n: s.closedOrders.orders.length, ok: s.closedOrders.ok, complete: s.closedOrders.complete, err: String(s.closedOrders.error || ''), parts: s.closedOrders.parts }, orders: (s.orders || []).length }); }));
    throw err;
  }
  const closed = await service(() => {
    const c = window.__poBoost.service.closedOrders;
    return { n: c.orders.length, complete: c.complete, parts: c.parts.map((p) => [p.list, p.companies.join(), p.total, p.read, p.complete]) };
  });
  assert.deepEqual(closed.n, 3 * PER_COMPANY, 'received in full: every one (the one to receive is in the usual lists)');
  assert.equal(closed.complete, true);
  assert.deepEqual(closed.parts, COMPANIES.map((c) => ['all', c, PER_COMPANY + 1, PER_COMPANY + 1, true]));
  // One company per criteria selection for it; pages of 200 after Talentia's cap.
  const takes = mock.state.requests.filter((r) => r.path.includes('/listviews/finance/functions/')).map((r) => { try { return JSON.parse(r.body).take; } catch { return null; } }).filter(Boolean);
  assert.ok(takes.includes('1000') && takes.includes('200'), `asked ${[...new Set(takes)].join(', ')}`);
  // In Closed: the last company's last PO found.
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-closed').click();
  await app.getByTestId('orders-filter').fill(LAST_OF_LAST);
  await app.getByTestId('talentia-table').locator(`tr[data-po="${LAST_OF_LAST}"]`).waitFor({ timeout: 30000 });
  await app.getByTestId('orders-filter').fill('');
  assert.equal(await app.getByTestId('orders-lists-partial').count(), 0, 'read in full: nothing to say');
  assert.equal(await app.getByTestId('data-chip').getAttribute('data-partial'), 'false');
  assert.deepEqual(scriptErrors, []);
});

test('one company\'s full list failing: said on Purchase orders, Home, the data chip and Settings → Data (counts only); Read again', async () => {
  await mock.setScenario({ listFailCompanies: ['999002'] });
  await app.getByTestId('data-chip').click();
  await app.getByTestId('data-refresh-full').click();
  const banner = app.getByTestId('orders-lists-partial');
  await banner.waitFor({ timeout: 120000 });
  assert.deepEqual(await banner.getByTestId('lists-partial-item').evaluateAll((els) => els.map((e) => [e.dataset.list, e.dataset.company, e.dataset.reason])), [['all', '999002', 'failed']]);
  assert.equal(await banner.getByTestId('lists-partial-item').innerText(), "Talentia's full list could not be read for 999002: POs received in full or closed may be missing.");
  // The others read in full, kept.
  assert.equal(await closedCount('999003'), PER_COMPANY);
  await app.keyboard.press('Escape');
  assert.equal(await app.getByTestId('data-chip').getAttribute('data-partial'), 'true');
  assert.match(await app.getByTestId('data-chip').getAttribute('title'), /Read in part:\nTalentia's full list could not be read for 999002/);
  await shot('v179-lists-partial');
  await app.getByTestId('nav-home').click();
  await app.getByTestId('home-lists-partial').waitFor();
  // Settings & help → Data: each read, and diagnostics of counts only.
  await app.getByTestId('nav-settings').click();
  await app.getByTestId('settings-tab-data').click();
  const card = app.getByTestId('list-reads');
  await card.waitFor();
  const rows = await card.getByTestId('lr-row').evaluateAll((els) => els.map((e) => [e.dataset.list, e.dataset.company, e.dataset.state]));
  assert.deepEqual(rows.filter((r) => r[0] === 'all'), [['all', '999001', 'complete'], ['all', '999002', 'partial'], ['all', '999003', 'complete']]);
  await app.evaluate(() => { window.__copied = []; navigator.clipboard.writeText = async (text) => { window.__copied.push(text); }; });
  await card.getByTestId('lr-copy').click();
  const [text] = await (await app.waitForFunction(() => window.__copied.length && window.__copied)).jsonValue();
  assert.match(text, /all · 999002 · Talentia total \? · read 0 · PARTIAL \(failed\)/);
  assert.match(text, new RegExp(`all · 999003 · Talentia total ${PER_COMPANY + 1} · read ${PER_COMPANY + 1} · complete`));
  assert.equal(/Service|Open |jdoe|1000\.00/.test(text), false, 'counts only');
  await shot('v179-lists-diagnostics');
  // Read again, Talentia answering: said no more.
  await mock.setScenario({ listFailCompanies: null });
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('orders-lists-partial-again').click();
  await app.getByTestId('orders-lists-partial').waitFor({ state: 'detached', timeout: 120000 });
  assert.equal(await closedCount('999002'), PER_COMPANY);
  assert.deepEqual(scriptErrors, []);
});
