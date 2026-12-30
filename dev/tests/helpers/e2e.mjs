// What the end-to-end tests share: PO Boost built for the tests and opened in Chrome for Testing, its script errors
// collected, everything removed once closed; a key the page has handled; a state waited for; days as the browser counts
// them.
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildDevExtension } from '../../scripts/build-dev.mjs';
import { launchWithExtension } from '../../scripts/chromium.mjs';
import { ORG_ITEMS } from '../../../extension/lib/org-status.js';

// A dialog left open blocks the next click: named on its backdrop, so Playwright's log says which one.
function nameDialogs() {
  const label = (node) => {
    if (node.classList?.contains('modal-backdrop')) node.dataset.dialog = node.firstElementChild?.dataset.testid || '';
  };
  const watch = () => {
    new MutationObserver((list) => list.forEach((m) => m.addedNodes.forEach(label))).observe(document.body, { childList: true });
    document.body.childNodes.forEach(label);
  };
  if (document.body) watch();
  else addEventListener('DOMContentLoaded', watch, { once: true });
}

// A development build (`build`: buildDevExtension's base and org) in a new temporary folder, opened in Chrome for Testing
// with a profile of its own there (`launch`: more of launchWithExtension's options). `ready(context)` runs once the
// browser is up, before PO Boost's page is looked for; `adjust(extDir)`, once the copy is built, before it is loaded (1.66: a
// copy given a permission upfront). Every script error of that page goes to `errors`. The popup about organization settings
// not set up (1.95) is taken as seen, unless `orgNotice`. Resolves to
// { context, app (PO Boost's page), extId, close() (the browser closed, the temporary folder removed) }.
export async function openPoBoost({ name, build, launch = {}, errors, ready = null, adjust = null, orgNotice = false }) {
  const tmp = await mkdtemp(path.join(os.tmpdir(), `po-boost-${name}-`));
  let context = null;
  const close = async () => {
    await context?.close();
    await rm(tmp, { recursive: true, force: true });
  };
  try {
    const extDir = await buildDevExtension({ ...build, out: path.join(tmp, 'ext') });
    await adjust?.(extDir);
    context = await launchWithExtension(extDir, path.join(tmp, 'profile'), { viewport: { width: 1440, height: 1000 }, ...launch });
    await ready?.(context);
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent('serviceworker');
    const extId = new URL(worker.url()).host;
    const app = context.pages().find((p) => p.url().includes(extId)) || await context.newPage();
    app.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    app.on('console', (msg) => {
      // Chrome logs every HTTP error answer (the mock answers 500 like production); only script errors count.
      if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(`console: ${msg.text()}`);
    });
    if (!app.url().includes(extId)) await app.goto(`chrome-extension://${extId}/app.html`);
    // This page as it is now, and as loaded again.
    await app.addInitScript(nameDialogs);
    await app.evaluate(nameDialogs);
    // Seeded once the page is open: before, it changes which tab is taken and left active.
    if (!orgNotice) await worker.evaluate((ids) => chrome.storage.local.set({ orgNoticeSeen: ids, orgPrompts: { at: Date.now() } }), ORG_ITEMS.map((x) => x.id));
    return { context, app, extId, close };
  } catch (err) {
    await close().catch(() => {});
    throw err;
  }
}

// The setup's "Other ways" (1.96), open: a file, copied text, the addresses typed in.
export async function otherWays(setup) {
  await setup.getByTestId('setup-other').waitFor();
  if (!(await setup.getByTestId('setup-other').evaluate((e) => e.open))) await setup.getByTestId('setup-other-toggle').click();
  return setup;
}
// Settings given as text, up to their review.
export async function pasteSettings(setup, settings) {
  await otherWays(setup);
  await setup.getByTestId('setup-paste').fill(typeof settings === 'string' ? settings : JSON.stringify(settings));
  await setup.getByTestId('setup-paste-next').click();
  await setup.getByTestId('setup-review').waitFor();
}

// Runs `act` (keys pressed or let go), then waits until the page has handled its last key: its keyup seen, and the task
// after it run (a check that nothing happened then holds).
export async function keyHandled(page, act) {
  await page.evaluate(() => {
    window.__e2eKeyHandled = new Promise((resolve) => window.addEventListener('keyup', () => setTimeout(resolve), { once: true, capture: true }));
  });
  await act();
  await page.evaluate(() => window.__e2eKeyHandled);
}
export const pressHandled = (page, key) => keyHandled(page, () => page.keyboard.press(key));

// Waits until `check()` (async or not) gives a truthy value, for a state only a check from here can see (the mock's, the
// browser's storage, what the page logged): checked every 100 ms, `timeout` ms at most.
export async function until(check, { timeout = 20000, what = String(check) } = {}) {
  const end = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`still false after ${timeout} ms: ${what.slice(0, 160)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

// Chooses in a list of PO Boost (ui/list-field.js; no native list in it) as a person does: opens `field` (its locator), types when the list has a
// search box (or `type` says what to type), clicks each of `values` (a value, or { label }); a list of several is closed
// with Escape.
export async function pickFrom(field, values, { type = null } = {}) {
  const page = field.page();
  await field.click();
  const list = page.locator(`[id="${await field.getAttribute('aria-controls')}"]`);
  await list.waitFor();
  if (type != null) await page.keyboard.type(type);
  for (const v of [values].flat()) {
    const options = list.locator('[role="option"]');
    await (v?.label ? options.filter({ has: page.locator('.lp-l', { hasText: new RegExp(`^${v.label.replace(/[^\w\s]/g, '\\$&')}$`) }) }) : options.and(page.locator(`[data-value="${v}"]`))).click();
  }
  if (Array.isArray(values)) await page.keyboard.press('Escape');
  await list.waitFor({ state: 'hidden' });
}
// The options of a list as it offers them ([value, count, disabled]), opened then closed.
export async function optionsOf(field) {
  const page = field.page();
  await field.click();
  const list = page.locator(`[id="${await field.getAttribute('aria-controls')}"]`);
  await list.waitFor();
  const out = await list.locator('[role="option"]').evaluateAll((els) => els.map((el) => ({ value: el.dataset.value, text: el.querySelector('.lp-l').textContent, count: el.querySelector('.lp-n')?.textContent ?? null, disabled: el.getAttribute('aria-disabled') === 'true' })));
  await page.keyboard.press('Escape');
  await list.waitFor({ state: 'hidden' });
  return out;
}

const two = (n) => String(n).padStart(2, '0');
// `d`'s day (YYYY-MM-DD) and month (YYYY-MM), in this computer's time zone, as PO Boost counts them.
// When a test receipt plan was made: `minutes` before now, never in the future, whatever the time of day the tests run.
export const planGeneratedAt = (minutes = 30) => `${new Date(Date.now() - minutes * 60e3).toISOString().slice(0, 19)}Z`;

export const localDay = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
export const localMonth = (d = new Date()) => localDay(d).slice(0, 7);

// The dialog in front of a copy or a renewal (ui/carry-over.js), as it opens: a copy's line descriptions unticked
// unless `lineDescriptions` asks for the old ones.
export async function confirmCopy(page, { lineDescriptions = false } = {}) {
  const dialog = page.getByTestId('carry-dialog');
  if (lineDescriptions) await dialog.getByTestId('carry-detail-description').check();
  await dialog.getByTestId('carry-create').click();
}
