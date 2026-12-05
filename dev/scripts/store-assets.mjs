// Store images of PO Boost (Chrome Web Store, Edge Add-ons), taken from the real extension against the mock Talentia and
// VDoc: synthetic data only. Writes po-boost/store/assets/: per language (en, fr) five screenshots of 1280 × 800; the small
// promotional tile (440 × 280, per language), the Edge logo (300 × 300) and the store icon (128 × 128).
// Usage (from po-boost/dev): node scripts/store-assets.mjs
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMockTalentia } from '../mock-talentia/server.mjs';
import { buildDevExtension } from './build-dev.mjs';
import { launchChromium, launchWithExtension } from './chromium.mjs';
import { logoSvg } from './make-icons.mjs';
import { demoOrders, DEMO_TEMPLATES } from '../../extension/lib/demo/scenario.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '../../store/assets');
const VIEWPORT = { width: 1280, height: 800 };
const TAGLINE = { en: 'The same work, just faster and nicer', fr: 'Le même travail, en plus rapide et plus beau' };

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
    const app = context.pages().find((p) => p.url().includes(extId)) || await context.newPage();
    if (!app.url().includes(extId)) await app.goto(`chrome-extension://${extId}/app.html`);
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
    await pick(app, 'supplier', 'north', 'F900607');
    await app.getByTestId('description').fill('PRJ-01004 - Data Engineer - Q1 2027');
    await pick(app, 'department', 'digital', 'IT_DIGITAL');
    await pick(app, 'nature', '', 'AUTRE');
    await pick(app, 'category', '', 'HONORAIRE');
    await pick(app, 'subcategory', '', 'HONO_IT');
    await pick(app, 'item', '', 'HONORAIREINFORMATIQUE');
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
        background:linear-gradient(135deg,#4b30a6,#25135f);font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
        <div style="flex:none;width:112px;height:112px">${logoSvg({ size: 112 })}</div>
        <div><div style="color:#fff;font-size:44px;font-weight:750;letter-spacing:-0.5px">PO Boost</div>
        <div style="margin-top:8px;color:#ddd4f5;font-size:19px;line-height:1.3">${TAGLINE[lang]}</div></div></body></html>`,
      { width: 440, height: 280 }, path.join(out, lang, 'promo-440x280.png'));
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
