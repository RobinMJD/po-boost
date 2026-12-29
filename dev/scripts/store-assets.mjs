// Store images of PO Boost (Edge Add-ons), taken from the real extension against the mock Talentia and VDoc: synthetic
// data only. Writes po-boost/store/assets/: per language (en, fr) the six screenshots of 1280 × 800 the store takes, the
// small promotional tile (440 × 280) and the large one (1400 × 560, 1.64.4); the Edge logo (300 × 300) and the store icon
// (128 × 128).
// Usage (from po-boost/dev): node scripts/store-assets.mjs
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMockTalentia } from '../mock-talentia/server.mjs';
import { buildDevExtension } from './build-dev.mjs';
import { launchChromium, launchWithExtension } from './chromium.mjs';
import { logoSvg } from './make-icons.mjs';
import { demoOrders, DEMO_TEMPLATES } from '../../extension/lib/demo/scenario.js';
import { ORG_ITEMS } from '../../extension/lib/org-status.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '../../store/assets');
const VIEWPORT = { width: 1280, height: 800 };
const TAGLINE = { en: 'The same work, just faster and nicer', fr: 'Le même travail, en plus rapide et plus beau' };
// What the large promotional tile says PO Boost does, in a few words each.
const POINTS = {
  en: ['Purchase orders with live checks', 'Approvals followed from VDoc', 'Month-end receipts in one screen'],
  fr: ['Des commandes contrôlées en direct', 'Les validations suivies depuis VDoc', 'Les réceptions du mois en un écran'],
};

// The demo's purchase orders and templates (extension/lib/demo/scenario.js): made up, the same the demo shows.
const ORDERS = demoOrders();
const TEMPLATES = DEMO_TEMPLATES;

const status = (page, s) => page.waitForFunction((x) => document.querySelector('[data-testid="session-pill"]')?.dataset.status === x, s, { timeout: 30000 });

async function pick(page, testId, query, code) {
  const box = page.getByTestId(testId);
  const selected = box.getByTestId(`${testId}-selected`);
  if (await selected.count()) await selected.click();
  const input = box.getByTestId(`${testId}-input`);
  await input.click();
  if (query) await input.fill(query);
  await box.locator(`.combo-opt[data-code="${code}"]`).click({ timeout: 15000 });
  await box.getByTestId(`${testId}-selected`).waitFor();
}

async function screenshot(page, file) {
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  await page.mouse.move(VIEWPORT.width - 2, VIEWPORT.height - 2);
  await page.waitForTimeout(400);
  await page.screenshot({ path: file, animations: 'disabled' });
}

async function screens() {
  const mock = await startMockTalentia({ port: 0 });
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'po-boost-store-'));
  let context;
  try {
    // As the store shows it: no development label.
    const ext = await buildDevExtension({ base: mock.url, out: path.join(tmp, 'ext'), environment: 'production' });
    context = await launchWithExtension(ext, path.join(tmp, 'profile'), { viewport: VIEWPORT, deviceScaleFactor: 1 });
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent('serviceworker');
    const extId = new URL(worker.url()).host;
    // The settings not set up count as seen, as in the tests: no popup over the screenshots (1.95).
    await worker.evaluate((ids) => chrome.storage.local.set({ orgNoticeSeen: ids, orgPrompts: { at: Date.now() } }), ORG_ITEMS.map((x) => x.id));
    const app = context.pages().find((p) => p.url().includes(extId)) || await context.newPage();
    // Loaded unpacked here, installed from the store there: no "Local" mark (ui/install-mark.js).
    await context.addInitScript(() => {
      if (globalThis.chrome?.management) globalThis.chrome.management.getSelf = async () => ({ installType: 'normal' });
    });
    if (!app.url().includes(extId)) await app.goto(`chrome-extension://${extId}/app.html`);
    else await app.reload();
    await app.waitForSelector('[data-testid="session-pill"]');
    // The first start asks for a view: the advanced one shows everything.
    await app.getByTestId('welcome-advanced').click();
    await app.getByTestId('welcome').waitFor({ state: 'detached' });
    await mock.setScenario({ latencyMs: 0, vdoc: 'ok', orders: ORDERS });

    await status(app, 'signed_out');
    const popup = context.waitForEvent('page');
    await app.getByTestId('signin-button').click();
    await (await popup).locator('#mock-signin').click();
    await status(app, 'connected');
    await app.evaluate((templates) => chrome.storage.local.set({ templates }), TEMPLATES);

    // VDoc: its own sign-in, in a tab that closes by itself.
    await app.getByTestId('nav-orders').click();
    await app.getByTestId('stage-all').click();
    await app.getByTestId('orders-refresh').click();
    const table = app.getByTestId('talentia-table');
    await table.locator('tr[data-po="95984"]').waitFor({ timeout: 30000 });
    const connect = app.getByTestId('vdoc-banner').getByTestId('vdoc-connect');
    if (await connect.waitFor({ timeout: 15000 }).then(() => true, () => false)) {
      const tab = context.waitForEvent('page');
      await connect.click();
      await (await tab).waitForEvent('close', { timeout: 30000 });
    }
    await app.waitForFunction(() => document.querySelector('[data-testid="vdoc-status"]')?.dataset.status === 'ok', null, { timeout: 30000 });

    // The PO form, all on one page, filled with Talentia's live lists.
    await app.getByTestId('nav-new').click();
    await app.getByTestId('create-mode-page').click();
    await app.getByTestId('supplier').waitFor();
    await pick(app, 'supplier', 'north', 'SUP-TEST-1');
    await app.getByTestId('description').fill('PRJ-01004 - Data Engineer - Q1 2027');
    await app.getByTestId('realizationDate').fill('2027-03-31');
    await pick(app, 'department', 'entity', 'TEST-ENTITY');
    await pick(app, 'nature', '', 'AUTRE');
    await pick(app, 'category', '', 'HONORAIRE');
    await pick(app, 'subcategory', '', 'HONO_IT');
    await pick(app, 'item', '', 'TEST-CATEGORY');
    await app.getByTestId('copy-description').click();
    await app.getByTestId('quantity').fill('60');
    await pick(app, 'unit', '', 'J');
    await app.getByTestId('unitPrice').fill('720');
    await app.getByTestId('unitPrice').blur();

    for (const lang of ['en', 'fr']) {
      const dir = path.join(out, lang);
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true });
      await app.getByTestId(`lang-${lang}`).click();
      await app.waitForFunction((l) => document.documentElement.lang === l, lang);

      await app.getByTestId('nav-orders').click();
      await app.getByTestId('stage-all').click();
      await table.locator('tr[data-po="95984"]').waitFor({ timeout: 30000 });
      await app.waitForFunction(() => document.querySelector('[data-testid="vdoc-status"]')?.dataset.status === 'ok', null, { timeout: 30000 });
      await screenshot(app, path.join(dir, '1-purchase-orders.png'));

      await table.locator('tr[data-po="95984"]').getByTestId('po-open').click();
      const details = app.getByTestId('po-details');
      await details.getByTestId('po-facts').waitFor();
      await app.waitForFunction(() => document.querySelector('[data-testid="po-approval"]')?.dataset.status === 'ok', null, { timeout: 30000 }).catch(() => {});
      await screenshot(app, path.join(dir, '2-po-page.png'));
      await app.keyboard.press('Escape');
      await details.waitFor({ state: 'detached' });

      await app.getByTestId('stage-active').click();
      await app.getByTestId('orders-receive-month').click();
      const batch = app.getByTestId('batch-dialog');
      await batch.getByTestId('rb-qty').first().waitFor({ timeout: 30000 });
      await batch.getByTestId('rb-qty').first().fill('3');
      await screenshot(app, path.join(dir, '3-receive-this-month.png'));
      await app.keyboard.press('Escape');
      await batch.waitFor({ state: 'detached' });

      await app.getByTestId('nav-new').click();
      await app.getByTestId('summary-total').waitFor();
      await screenshot(app, path.join(dir, '4-new-purchase-order.png'));

      await app.getByTestId('nav-overview').click();
      await app.locator('.kpis').first().waitFor({ timeout: 30000 });
      await screenshot(app, path.join(dir, '5-finance-overview.png'));

      // Home: what needs the user, each count leading to its list.
      await app.getByTestId('nav-home').click();
      await app.waitForFunction(() => [...document.querySelectorAll('[data-testid^="home-tile-"][data-count]')].some((el) => el.dataset.count !== ''), null, { timeout: 30000 });
      await app.waitForFunction(() => !document.querySelector('[data-testid="home-tile-wait"]'), null, { timeout: 30000 });
      await screenshot(app, path.join(dir, '6-home.png'));
    }
  } finally {
    await context?.close();
    await mock.close();
    await rm(tmp, { recursive: true, force: true });
  }
}

async function artwork() {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    const shot = async (html, size, file) => {
      await page.setViewportSize(size);
      await page.setContent(html);
      await page.screenshot({ path: file, omitBackground: !html.includes('background:') });
    };
    await shot(`<html><body style="margin:0">${logoSvg({ size: 300 })}</body></html>`, { width: 300, height: 300 }, path.join(out, 'logo-300.png'));
    for (const lang of ['en', 'fr']) {
      await shot(`<html><body style="margin:0;width:440px;height:280px;display:flex;align-items:center;gap:22px;padding:0 34px;box-sizing:border-box;
        background:radial-gradient(circle at 18% 20%,#5b3cc4 0,#3a2390 45%,#1d0f52 100%);font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
        <div style="flex:none;width:112px;height:112px">${logoSvg({ size: 112 })}</div>
        <div><div style="color:#fff;font-size:44px;font-weight:750;letter-spacing:-0.5px">PO Boost</div>
        <div style="margin-top:8px;color:#ddd4f5;font-size:19px;line-height:1.3">${TAGLINE[lang]}</div></div></body></html>`,
      { width: 440, height: 280 }, path.join(out, lang, 'promo-440x280.png'));
      // The large tile: what PO Boost is, beside its purchase orders as this language's first screenshot shows them.
      const list = (await readFile(path.join(out, lang, '1-purchase-orders.png'))).toString('base64');
      const points = POINTS[lang].map((p) => `<li style="display:flex;align-items:center;gap:12px;margin-top:14px">
        <span style="flex:none;width:26px;height:26px;border-radius:50%;background:#20c9a6;display:flex;align-items:center;justify-content:center">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#12073f" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span>
        <span>${p}</span></li>`).join('');
      await shot(`<html><body style="margin:0;width:1400px;height:560px;overflow:hidden;position:relative;
        background:radial-gradient(circle at 18% 20%,#5b3cc4 0,#3a2390 38%,#1d0f52 100%);font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
        <div style="position:absolute;left:70px;top:0;bottom:0;width:560px;display:flex;flex-direction:column;justify-content:center">
          <div style="display:flex;align-items:center;gap:24px"><div style="flex:none;width:104px;height:104px">${logoSvg({ size: 104 })}</div>
          <div style="color:#fff;font-size:64px;font-weight:780;letter-spacing:-1px">PO Boost</div></div>
          <div style="margin-top:18px;color:#e4dcfb;font-size:28px;line-height:1.3">${TAGLINE[lang]}</div>
          <ul style="list-style:none;margin:16px 0 0;padding:0;color:#fff;font-size:22px;font-weight:550">${points}</ul>
        </div>
        <div style="position:absolute;left:690px;top:64px;width:900px;border-radius:14px;overflow:hidden;
          box-shadow:0 30px 70px rgba(8,2,30,.55),0 0 0 1px rgba(255,255,255,.18)">
          <div style="height:30px;background:#ece9f6;display:flex;align-items:center;gap:8px;padding-left:14px">
            <span style="width:11px;height:11px;border-radius:50%;background:#f26d6d"></span><span style="width:11px;height:11px;border-radius:50%;background:#f5c04d"></span>
            <span style="width:11px;height:11px;border-radius:50%;background:#5ccf6b"></span></div>
          <img src="data:image/png;base64,${list}" style="display:block;width:900px;height:562px">
        </div></body></html>`,
      { width: 1400, height: 560 }, path.join(out, lang, 'promo-1400x560.png'));
    }
  } finally {
    await browser.close();
  }
  await copyFile(path.resolve(here, '../../extension/icons/icon128.png'), path.join(out, 'icon-128.png'));
}

await mkdir(path.join(out, 'en'), { recursive: true });
await mkdir(path.join(out, 'fr'), { recursive: true });
await screens();
await artwork();
console.log(`Store images written to ${out}`);
