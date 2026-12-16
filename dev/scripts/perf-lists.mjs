// How PO Boost copes with a very large full list (1.79): 60,000 POs over three companies in the local Talentia mock,
// read by PO Boost in Chrome for Testing; prints the time to read them, the page's JavaScript memory, what is kept in
// the browser, and the time to show Closed and All and to search them. Made-up POs; nothing is written anywhere else.
// Run: node scripts/perf-lists.mjs [total=60000]   (from po-boost/dev)
import '../mock-talentia/fixtures.mjs';
import { startMockTalentia } from '../mock-talentia/server.mjs';
import { openPoBoost, until } from '../tests/helpers/e2e.mjs';
import { todayIso } from '../../extension/lib/format.js';

const TOTAL = Number(process.argv[2] || 60000);
const COMPANIES = ['999001', '999002', '999003'];
const per = Math.ceil(TOTAL / COMPANIES.length);
const daysAgo = (n) => todayIso(new Date(Date.now() - n * 864e5));
const orders = COMPANIES.flatMap((company, c) => Array.from({ length: per }, (_, i) => {
  const old = i % 5 !== 0;
  return {
    numeroEngagement: String(300000 + c * 100000 + i), fkSociete: company, libelle: `Service ${company}-${i} - made-up`, statusEngagement: '3', valueSatut: 'Réceptionné',
    isSolde: i % 3 === 0 ? 'true' : 'false', montantEngage: 1000 + (i % 50), montantReception: 1000 + (i % 50), montantFacture: 1000, dateEngagement: daysAgo(old ? 1100 + (i % 300) : 60 + (i % 200)),
    dateReception: daysAgo(old ? 1000 : 30), receptionBy: 'jdoe',
  };
}));
const ms = (t) => `${Math.round(performance.now() - t)} ms`;
const errors = [];
let t = performance.now();
const mock = await startMockTalentia({ port: 0, autoSignedIn: true, orders, companyChoices: COMPANIES });
console.log(`mock with ${orders.length} POs: ${ms(t)}`);
const { app, close } = await openPoBoost({ name: 'perf-lists', build: { base: mock.url }, errors });
try {
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  t = performance.now();
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 120000 });
  await until(() => app.evaluate(() => { const c = window.__poBoost.service.closedOrders; return !!c && !window.__poBoost.service.closedLoading; }), { timeout: 600000, what: 'full list read' });
  console.log(`connected and full list read: ${ms(t)}`);
  const closed = await app.evaluate(() => ({ n: window.__poBoost.service.closedOrders.orders.length, complete: window.__poBoost.service.closedOrders.complete }));
  console.log(`full list: ${closed.n} POs, complete ${closed.complete}`);
  // What follows a read (the ledger, the lists kept, the owners' check) let finish first.
  await app.waitForTimeout(20000);
  const heap = await app.evaluate(() => performance.memory?.usedJSHeapSize || 0);
  console.log(`page JS heap: ${(heap / 1e6).toFixed(0)} MB`);
  const bytes = await app.evaluate(async () => ({ snapshot: await chrome.storage.local.getBytesInUse(['listSnapshot', 'listSnapshotFull']), ledger: await chrome.storage.local.getBytesInUse('ledger'), all: await chrome.storage.local.getBytesInUse(null) }));
  console.log(`kept: list snapshot ${(bytes.snapshot / 1e6).toFixed(1)} MB, ledger ${(bytes.ledger / 1e6).toFixed(1)} MB, all ${(bytes.all / 1e6).toFixed(1)} MB`);
  for (const stage of ['closed', 'all', 'closed', 'all']) {
    t = performance.now();
    await app.getByTestId('nav-orders').click();
    await app.getByTestId(`stage-${stage}`).click();
    await app.getByTestId('talentia-table').locator('tr[data-po]').first().waitFor({ timeout: 120000 });
    console.log(`${stage}: first rows shown in ${ms(t)}`);
    const last = String(300000 + 2 * 100000 + per - 1);
    t = performance.now();
    await app.getByTestId('orders-filter').fill(last);
    await app.getByTestId('talentia-table').locator(`tr[data-po="${last}"]`).waitFor({ timeout: 120000 });
    console.log(`${stage}: search for the last PO answered in ${ms(t)}`);
    await app.getByTestId('orders-filter').fill('');
  }
  t = performance.now();
  await app.getByTestId('nav-overview').click();
  await app.getByTestId('ov-kpi-ordered').waitFor({ timeout: 120000 });
  console.log(`Finance overview shown in ${ms(t)}`);
  console.log(errors.length ? `script errors: ${errors.join(' | ')}` : 'no script error');
} finally {
  await close();
  await mock.close();
}
