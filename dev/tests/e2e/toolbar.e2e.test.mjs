// End-to-end test of Purchase orders' toolbar (1.74.1): the filters on one row with the view tools grouped at its right
// (one View menu on a narrower list), the chips on one row scrolled sideways, the actions in the page head; colleagues by
// name in the chips. At several widths, in the demo (made-up data), as released. On wide screens (1.86.1), the pages take
// the width there is.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openPoBoost } from '../helpers/e2e.mjs';

let app;
let closeBrowser;
const scriptErrors = [];
const shots = process.env.E2E_SHOTS;
const shot = async (name) => { if (shots) await app.screenshot({ path: path.join(shots, `${name}.png`) }); };

before(async () => {
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'toolbar', build: { base: 'http://127.0.0.1:9', org: null }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.setViewportSize({ width: 1600, height: 1000 });
  const setup = app.getByTestId('setup');
  await setup.getByTestId('setup-choice-demo').click();
  await setup.getByTestId('setup-use').click();
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  // Covering for a colleague: the chip shows.
  await app.evaluate(() => window.__poBoost.saveSettings({ covering: ['asmith'] }));
  await app.waitForFunction(() => !document.querySelector('.toasts .toast'), null, { timeout: 30000 });
});

after(async () => {
  await closeBrowser?.();
});

// The rows the toolbar's controls sit on (their tops, a few pixels apart counted as one), and their heights.
const layout = () => app.evaluate(() => {
  const els = [...document.querySelectorAll('[data-testid="orders-toolbar"] :is(button, input, select)')]
    .filter((e) => e.offsetParent && e.getBoundingClientRect().width && !e.closest('.menu'));
  const rows = [];
  for (const e of els) {
    const r = e.getBoundingClientRect();
    const mid = r.top + r.height / 2;
    if (!rows.some((m) => Math.abs(m - mid) < 8)) rows.push(mid);
  }
  const chips = document.querySelector('[data-testid="orders-chips"]');
  const chipRows = [];
  for (const b of [...chips.querySelectorAll('button')].filter((x) => x.offsetParent && !x.closest('.menu'))) {
    const r = b.getBoundingClientRect();
    const mid = r.top + r.height / 2;
    if (!chipRows.some((m) => Math.abs(m - mid) < 8)) chipRows.push(mid);
  }
  return { rows: rows.length, heights: [...new Set(els.filter((e) => !e.closest('.seg')).map((e) => Math.round(e.getBoundingClientRect().height)))], chipRows: chipRows.length };
});

test('the toolbar at 1280, 1600 and 2560 px: at most two rows, one height, the chips on one line, the actions in the head; colleagues by name', async () => {
  await app.getByTestId('nav-orders').click();
  await app.getByTestId('stage-active').click();
  await app.getByTestId('talentia-table').locator('tbody tr').first().waitFor({ timeout: 30000 });
  // The colleague covered for, by name (the login on hover).
  const chip = app.getByTestId('filter-covered');
  await chip.waitFor();
  assert.match(await chip.innerText(), /For Anna SMITH/);
  assert.match(await chip.getAttribute('title'), /asmith/);
  // Covering inside the whose control; Import receipt plan in the head.
  assert.equal(await app.locator('[data-testid="orders-scope"] [data-testid="orders-cover"]').count(), 1);
  assert.match(await app.getByTestId('orders-cover').innerText(), /Covering \(1\)/);
  assert.equal(await app.locator('.orders-head [data-testid="plan-import"]').count(), 1);
  assert.equal(await app.locator('[data-testid="orders-toolbar"] [data-testid="plan-import"]').count(), 0);
  for (const width of [1280, 1600, 2560]) {
    await app.setViewportSize({ width, height: 1000 });
    await app.waitForFunction((w) => window.innerWidth === w, width);
    await app.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const l = await layout();
    assert.ok(l.rows <= 2, `${width} px: the toolbar on ${l.rows} rows`);
    assert.ok(l.heights.every((x) => x >= 36 && x <= 38), `${width} px: heights ${l.heights}`);
    assert.equal(l.chipRows, 1, `${width} px: the chips on one line`);
    // The view tools grouped, or one View menu on a narrower list.
    const menu = await app.getByTestId('orders-view-menu').isVisible();
    assert.equal(menu, width <= 1280, `${width} px: View menu`);
    assert.equal(await app.getByTestId('orders-columns').isVisible(), width > 1280);
    await shot(`v1741-toolbar-${width}`);
  }
  // The View menu: the columns, the export and the views in one place.
  await app.setViewportSize({ width: 1280, height: 1000 });
  await app.getByTestId('orders-view-menu').click();
  for (const id of ['view-menu-columns', 'view-menu-export', 'views-save', 'views-manage']) await app.getByTestId(id).waitFor();
  await app.keyboard.press('Escape');
  await app.setViewportSize({ width: 1600, height: 1000 });
  // Team.
  await app.getByTestId('nav-team').click();
  await app.waitForFunction(() => !!document.querySelector('.team-toolbar'), null, { timeout: 30000 });
  await shot('v1741-team-toolbar');
  assert.deepEqual(scriptErrors, []);
});

test('wide screens (1.86.1): lists take all the width, a PO list of many columns fits; settings keep a reading width; a PO wider', async () => {
  await app.evaluate(() => window.__poBoost.saveSettings({ columns: { all: ['number', 'description', 'supplier', 'amount', 'date', 'status', 'received', 'remaining', 'invoiced'] } }));
  const widthOf = () => app.evaluate(() => {
    const c = document.getElementById('content').getBoundingClientRect();
    const scroll = document.querySelector('[data-testid="talentia-table"]')?.closest('.table-scroll');
    return { content: Math.round(c.width), right: Math.round(innerWidth - c.right), scrolls: scroll ? scroll.scrollWidth > scroll.clientWidth + 1 : null };
  });
  try {
    for (const width of [1920, 2560]) {
      await app.setViewportSize({ width, height: 1000 });
      await app.waitForFunction((w) => window.innerWidth === w, width);
      await app.getByTestId('nav-orders').click();
      await app.getByTestId('stage-all').click();
      await app.getByTestId('talentia-table').locator('tbody tr').first().waitFor({ timeout: 30000 });
      await app.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const list = await widthOf();
      // The whole room beside the menu (252 px): no empty band on the right, nothing to scroll sideways.
      assert.equal(list.content, width - 252, `${width} px: Purchase orders ${list.content} px wide`);
      assert.equal(list.right, 0, `${width} px: Purchase orders ends ${list.right} px before the right edge`);
      assert.equal(list.scrolls, false, `${width} px: the PO list scrolls sideways`);
      await shot(`v1861-orders-${width}`);
      await app.getByTestId('nav-settings').click();
      await app.locator('.settings-page').waitFor();
      assert.equal((await widthOf()).content, 1320, `${width} px: Settings keeps its reading width`);
    }
    await app.getByTestId('nav-orders').click();
    await app.getByTestId('talentia-table').locator('tbody tr .po-num').first().click();
    const dialog = app.getByTestId('po-details');
    await dialog.waitFor();
    assert.equal(Math.round((await dialog.boundingBox()).width), 1480);
    await app.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    // Laptop widths as before: the PO dialog at 1140 px.
    await app.setViewportSize({ width: 1440, height: 1000 });
    await app.getByTestId('talentia-table').locator('tbody tr .po-num').first().click();
    await dialog.waitFor();
    assert.equal(Math.round((await dialog.boundingBox()).width), 1140);
    await app.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
  } finally {
    await app.evaluate(() => window.__poBoost.saveSettings({ columns: undefined }));
    await app.setViewportSize({ width: 1600, height: 1000 });
  }
  assert.deepEqual(scriptErrors, []);
});
