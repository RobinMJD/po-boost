// End-to-end test of the Guide (1.78, views/guide.js): in the menu under Help; its chapters, each with diagrams drawn in
// code and Previous / Next; deep links (#guide?c=&s=) and the "?" beside screens; the search; "Do it now" links; the print
// view (one chapter or all); the organization's timings from the settings now; dark theme and French. Against the local
// Talentia mock (signed in), in Chrome for Testing. Run: node --test --test-concurrency=1 tests/e2e/guide.e2e.test.mjs
// (from po-boost/dev). Screenshots go to $E2E_SHOTS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { openPoBoost, until, pickFrom } from '../helpers/e2e.mjs';
import { CHAPTER_IDS } from '../../../extension/lib/guide.js';

let mock;
let app;
let closeBrowser;
const scriptErrors = [];
const shots = process.env.E2E_SHOTS;
const shot = async (name, target = app) => {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await app.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  await target.screenshot({ path: path.join(shots, `${name}.png`) });
};
const hash = () => app.evaluate(() => location.hash);
const chapter = () => app.getByTestId('guide-chapter').getAttribute('data-chapter');
async function openChapter(id) {
  await app.getByTestId(`guide-toc-${id}`).click();
  await until(async () => (await chapter()) === id, { what: `chapter ${id}` });
  await app.evaluate(() => window.scrollTo(0, 0));
}

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'guide', build: { base: mock.url }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

test('in the menu under Help: every chapter on its start, each opened with its diagrams, Previous and Next', async () => {
  await app.locator('.nav-group[data-group="help"]').waitFor();
  await app.getByTestId('nav-guide').click();
  await app.getByTestId('guide-home').waitFor();
  assert.equal(await hash(), '#guide');
  assert.deepEqual(await app.locator('[data-testid^="guide-card-"]').evaluateAll((els) => els.map((e) => e.dataset.testid.slice(11))), CHAPTER_IDS);
  await shot('v178-guide-home');
  await app.getByTestId('guide-card-big-picture').click();
  await until(async () => (await chapter()) === 'big-picture');
  assert.equal(await hash(), '#guide?c=big-picture');
  const lifecycle = app.locator('[data-testid="guide-diagram"][data-id="lifecycle"]');
  assert.equal(await lifecycle.locator('svg[role="img"]').count(), 1);
  assert.ok((await lifecycle.locator('svg title').textContent()).length > 5, 'the diagram is named');
  assert.equal(await lifecycle.locator('[style]').count(), 0, 'classes only: no inline style');
  await shot('v178-guide-bigpicture');
  // Next, then Previous.
  await app.getByTestId('guide-next').click();
  await until(async () => (await chapter()) === 'before');
  await app.getByTestId('guide-prev').click();
  await until(async () => (await chapter()) === 'big-picture');
  assert.equal(await app.getByTestId('guide-prev').count(), 0, 'nothing before the first');
  // Every chapter draws, every diagram has its text version; no placeholder left unfilled.
  for (const id of CHAPTER_IDS) {
    await openChapter(id);
    const text = await app.getByTestId('guide-chapter').innerText();
    assert.doesNotMatch(text, /\{[a-zA-Z]+\}|undefined|null/, id);
    for (const d of await app.getByTestId('guide-diagram').all()) assert.ok(await d.locator('details.gd-alt li').count() > 0, `${id}: text version`);
  }
  assert.equal(await app.getByTestId('guide-next').count(), 0, 'nothing after the last');
  await openChapter('receiving');
  await shot('v178-guide-receiving');
  await app.locator('[data-testid="guide-diagram"][data-id="lock"]').scrollIntoViewIfNeeded();
  await shot('v178-guide-lock-diagram', app.locator('[data-testid="guide-diagram"][data-id="lock"]'));
  await openChapter('ending');
  await shot('v178-guide-endings');
  await openChapter('roles');
  await shot('v178-guide-roles');
  assert.deepEqual(scriptErrors, []);
});

test('the timings come from the settings now', async () => {
  await openChapter('timings');
  assert.match(await app.locator('[data-section="year"]').innerText(), /Finance books them on day 1 of the next month/);
  await app.getByTestId('nav-settings').click();
  await app.getByTestId('settings-tab-receipts').click();
  await pickFrom(app.getByTestId('pref-validation-day'), '5');
  await app.getByTestId('nav-guide').click();
  await app.getByTestId('guide-toc-timings').click();
  await until(async () => /Finance books them on day 5 of the next month/.test(await app.locator('[data-section="year"]').innerText()), { what: 'day 5' });
  await app.evaluate(() => window.scrollTo(0, 0));
  await shot('v178-guide-timings');
  assert.deepEqual(scriptErrors, []);
});

test('deep links and the "?" beside a screen open the right chapter at the right section', async () => {
  await app.evaluate(() => { location.hash = '#guide?c=receiving&s=lock'; });
  await until(async () => (await chapter()) === 'receiving');
  await app.locator('[data-section="lock"].guide-target').waitFor();
  // From New purchase order's title.
  await app.getByTestId('nav-new').click();
  const help = app.locator('.np-title [data-testid="guide-help"]');
  await help.waitFor();
  assert.equal(await help.getAttribute('target'), null, 'a page: the Guide opens in its place');
  await help.click();
  await until(async () => (await chapter()) === 'create');
  assert.equal(await hash(), '#guide?c=create&s=steps');
  await app.locator('[data-section="steps"].guide-target').waitFor();
  // From Team's title.
  await app.getByTestId('nav-team').click();
  await app.locator('.page-head [data-testid="guide-help"]').click();
  await until(async () => (await chapter()) === 'roles');
  assert.equal(await hash(), '#guide?c=roles&s=owners');
  assert.deepEqual(scriptErrors, []);
});

test('search: through every section, said when nothing matches; a "Do it now" link goes to its screen', async () => {
  const search = app.getByTestId('guide-search');
  await search.fill('lock');
  const results = app.getByTestId('guide-results');
  await results.waitFor();
  assert.ok(Number(await results.getAttribute('data-count')) >= 3);
  assert.ok((await app.getByTestId('guide-result').evaluateAll((els) => els.map((e) => e.dataset.chapter))).includes('receiving'));
  assert.equal(await app.getByTestId('guide').getAttribute('data-mode'), 'search');
  await app.evaluate(() => window.scrollTo(0, 0));
  await shot('v178-guide-search');
  await search.fill('zzzz nothing here');
  await until(async () => (await results.getAttribute('data-count')) === '0');
  assert.match(await app.getByTestId('guide-results-count').innerText(), /zzzz nothing here/);
  await search.fill('');
  await app.getByTestId('guide-chapter').waitFor();
  await openChapter('create');
  const go = app.locator('[data-testid="guide-do"][data-target="newPo"]');
  await go.click();
  await until(async () => (await hash()).startsWith('#new'), { what: 'New purchase order' });
  assert.deepEqual(scriptErrors, []);
});

test('print: this chapter, or every chapter one after the other, then back', async () => {
  await app.getByTestId('nav-guide').click();
  await app.getByTestId('guide-toc-ending').click();
  await until(async () => (await chapter()) === 'ending');
  await app.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed += 1; }; });
  await app.getByTestId('guide-print-chapter').click();
  await until(async () => (await app.evaluate(() => window.__printed)) === 1, { what: 'printed' });
  assert.equal(await app.getByTestId('guide-chapter').count(), 1);
  await app.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await app.getByTestId('guide-print-all').click();
  await until(async () => (await app.evaluate(() => window.__printed)) === 2, { what: 'printed all' });
  assert.equal(await app.getByTestId('guide').getAttribute('data-mode'), 'all');
  assert.equal(await app.getByTestId('guide-chapter').count(), CHAPTER_IDS.length);
  await app.emulateMedia({ media: 'print' });
  assert.equal(await app.locator('#nav').isVisible(), false, 'printed without the menu');
  assert.equal(await app.getByTestId('guide-toc').isVisible(), false, 'nor the contents');
  await app.emulateMedia({ media: 'screen' });
  await app.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await until(async () => (await app.getByTestId('guide').getAttribute('data-mode')) === 'chapter', { what: 'back' });
  assert.equal(await chapter(), 'ending');
  assert.deepEqual(scriptErrors, []);
});

test('dark theme: the diagrams follow it; in French', async () => {
  await app.getByTestId('guide-toc-big-picture').click();
  await until(async () => (await chapter()) === 'big-picture');
  const box = app.locator('[data-testid="guide-diagram"][data-id="lifecycle"] .gd-box').first();
  const light = await box.evaluate((el) => getComputedStyle(el).fill);
  await app.emulateMedia({ colorScheme: 'dark' });
  await until(async () => (await box.evaluate((el) => getComputedStyle(el).fill)) !== light, { what: 'dark fill' });
  const text = app.locator('[data-testid="guide-diagram"][data-id="lifecycle"] text').first();
  const [ink, bg] = await text.evaluate((el) => [getComputedStyle(el).fill, getComputedStyle(document.body).backgroundColor]);
  assert.notEqual(ink, bg, 'text readable');
  await app.emulateMedia({ colorScheme: 'light' });
  await app.getByTestId('lang-fr').click();
  await app.locator('.guide-head h1', { hasText: 'Guide' }).waitFor();
  await until(async () => /Vue d’ensemble|vue d’ensemble/i.test(await app.getByTestId('guide-toc').innerText()), { what: 'French contents' });
  assert.doesNotMatch(await app.getByTestId('guide-chapter').innerText(), /\{[a-zA-Z]+\}/);
  await app.evaluate(() => window.scrollTo(0, 0));
  await shot('v178-guide-fr');
  await app.getByTestId('lang-en').click();
  assert.deepEqual(scriptErrors, []);
});
