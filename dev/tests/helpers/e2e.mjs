// What the end-to-end tests share: PO Boost built for the tests and opened in Chrome for Testing, its script errors
// collected, everything removed once closed; a key the page has handled; days as the browser counts them.
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildDevExtension } from '../../scripts/build-dev.mjs';
import { launchWithExtension } from '../../scripts/chromium.mjs';

// A development build (`build`: buildDevExtension's base and org) in a new temporary folder, opened in Chrome for Testing
// with a profile of its own there (`launch`: more of launchWithExtension's options). `ready(context)` runs once the
// browser is up, before PO Boost's page is looked for. Every script error of that page goes to `errors`. Resolves to
// { context, app (PO Boost's page), extId, close() (the browser closed, the temporary folder removed) }.
export async function openPoBoost({ name, build, launch = {}, errors, ready = null }) {
  const tmp = await mkdtemp(path.join(os.tmpdir(), `po-boost-${name}-`));
  let context = null;
  const close = async () => {
    await context?.close();
    await rm(tmp, { recursive: true, force: true });
  };
  try {
    const extDir = await buildDevExtension({ ...build, out: path.join(tmp, 'ext') });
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
    return { context, app, extId, close };
  } catch (err) {
    await close().catch(() => {});
    throw err;
  }
}

// Presses `key`, then waits until the page has handled it: its keyup seen, and the task after it run (a check that
// nothing happened then holds).
export async function pressHandled(page, key) {
  await page.evaluate(() => {
    window.__e2eKeyHandled = new Promise((resolve) => window.addEventListener('keyup', () => setTimeout(resolve), { once: true, capture: true }));
  });
  await page.keyboard.press(key);
  await page.evaluate(() => window.__e2eKeyHandled);
}

const two = (n) => String(n).padStart(2, '0');
// `d`'s day (YYYY-MM-DD) and month (YYYY-MM), in this computer's time zone, as PO Boost counts them.
export const localDay = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
export const localMonth = (d = new Date()) => localDay(d).slice(0, 7);
