// Alignment, spacing and scroll cues (1.98), measured in the demo: what the shared styles promise wherever it is used.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { openPoBoost } from '../helpers/e2e.mjs';

let app, close;
const errors = [];
before(async () => {
  ({ app, close } = await openPoBoost({ name: 'alignment', build: { base: 'http://127.0.0.1:9', org: null }, errors, orgNotice: true }));
  await app.getByTestId('setup-choice-demo').click();
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => window.__poBoost.service.closedOrders?.ok === true, null, { timeout: 30000 });
});
after(() => close?.());

const size = (width, height = 1000) => app.setViewportSize({ width, height });
async function go(route, ready) {
  await app.evaluate((r) => { location.hash = r; }, route);
  await app.getByTestId(ready).first().waitFor();
}
// Two frames: a size or a scroll position just set has been laid out, and what it drives has followed.
const settled = () => app.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 50)))));

test('Data & backups: icons on the first line of their text, notes clear of the buttons, cards even', async () => {
  await size(1440);
  await go('#settings?tab=data', 'settings-tab-data');
  await app.locator('.st-note:visible').first().waitFor();
  const found = await app.evaluate(() => {
    const shown = (e) => e && e.getClientRects().length > 0;
    // The first line of the text beside an icon: that of the first text in its parent, after the icon.
    const firstLine = (icon) => {
      const walk = document.createTreeWalker(icon.parentElement, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (!n.data.trim() || !(icon.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        const r = document.createRange();
        r.selectNodeContents(n);
        return r.getClientRects()[0];
      }
      return null;
    };
    const middle = (r) => r.top + r.height / 2;
    const icons = [...document.querySelectorAll('.st-card .bk-list li > .icon, .st-note > .icon')].filter(shown).map((i) => {
      const line = firstLine(i);
      return { text: i.parentElement.textContent.trim().slice(0, 40), off: Math.abs(middle(i.getBoundingClientRect()) - middle(line)), gap: line.left - i.getBoundingClientRect().right };
    });
    const notes = [...document.querySelectorAll('.st-note')].filter((n) => shown(n) && shown(n.previousElementSibling))
      .map((n) => ({ text: n.textContent.trim().slice(0, 40), space: n.getBoundingClientRect().top - n.previousElementSibling.getBoundingClientRect().bottom }));
    const cards = [...document.querySelectorAll('.st-card')].filter(shown).map((c) => {
      const box = c.getBoundingClientRect();
      const kids = [...c.children].filter(shown).map((k) => k.getBoundingClientRect()).filter((r) => r.height > 1);
      return { text: c.textContent.trim().slice(0, 40), top: Math.min(...kids.map((r) => r.top)) - box.top, bottom: box.bottom - Math.max(...kids.map((r) => r.bottom)) };
    });
    return { icons, notes, cards };
  });
  assert.ok(found.icons.length > 3 && found.notes.length && found.cards.length > 1, JSON.stringify(found));
  assert.deepEqual(found.icons.filter((x) => x.off > 1.5), [], 'icons on the first line');
  assert.ok(Math.max(...found.icons.map((x) => x.gap)) - Math.min(...found.icons.map((x) => x.gap)) <= 3, `the same space after every icon: ${JSON.stringify(found.icons)}`);
  assert.deepEqual(found.notes.filter((x) => x.space < 8), [], 'space above a note');
  assert.deepEqual(found.cards.filter((x) => Math.abs(x.top - x.bottom) > 3), [], 'as much space at the bottom of a card as at its top');
});

test('narrow window: nothing covers a PO\'s Close button', async () => {
  await size(420, 900);
  await app.getByTestId('lang-fr').click();
  await go('#orders', 'nav-orders');
  await app.locator('tr[data-po]').first().click({ position: { x: 200, y: 15 } });
  const modal = app.locator('.modal').last();
  await modal.locator('.pd-tab').first().waitFor();
  await modal.locator('.pd-top').getByText('Lu ').waitFor();
  await settled();
  // Everything of the bar beside or below everything else, inside it: the PO's tools were over the Close button.
  const over = await modal.locator('.modal-head').evaluate((head) => {
    const box = head.getBoundingClientRect();
    const parts = [head.querySelector('h2, .modal-title'), ...head.querySelectorAll('button, .pd-read-ago')].filter((e) => e?.getClientRects().length);
    const rects = parts.map((e) => [e.dataset.testid || e.tagName, e.getBoundingClientRect()]);
    const out = rects.filter(([, r]) => r.left < box.left || r.right > box.right + 0.5).map(([n]) => `${n} outside`);
    rects.forEach(([n, r], i) => rects.slice(i + 1).forEach(([m, q]) => {
      if (Math.min(r.right, q.right) - Math.max(r.left, q.left) > 1 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 1) out.push(`${n} over ${m}`);
    }));
    return out;
  });
  assert.deepEqual(over, []);
  await app.keyboard.press('Escape');
  await modal.waitFor({ state: 'detached' });
  await app.getByTestId('lang-en').click();
});

const nav = () => app.evaluate(() => {
  const n = document.getElementById('nav');
  const s = getComputedStyle(n);
  const box = n.getBoundingClientRect();
  const on = n.querySelector('[aria-current="page"]')?.getBoundingClientRect();
  return { hidden: n.scrollHeight - n.clientHeight, top: n.scrollTop, above: s.getPropertyValue('--cue-t'), below: s.getPropertyValue('--cue-b'), mask: s.maskImage !== 'none',
    active: on ? on.top >= box.top - 1 && on.bottom <= box.bottom + 1 : null };
});

test('left bar: whole at common heights; shorter, it shows there is more and keeps the current page in view', async () => {
  for (const height of [900, 800, 720]) {
    await size(1440, height);
    await settled();
    const s = await nav();
    assert.ok(s.hidden <= 0, `nothing to scroll at ${height}: ${JSON.stringify(s)}`);
    assert.equal(s.mask, false, `no cue without anything to scroll, at ${height}`);
  }
  await go('#home', 'nav-home');
  await size(1440, 560);
  await app.evaluate(() => { document.getElementById('nav').scrollTop = 0; });
  await settled();
  let s = await nav();
  assert.ok(s.hidden > 0);
  assert.deepEqual([s.above, s.below], ['0px', '40px'], 'only the lower edge fades');
  await app.evaluate(() => { document.getElementById('nav').scrollTop = 9999; });
  await settled();
  s = await nav();
  assert.deepEqual([s.above, s.below], ['40px', '0px'], 'only the upper edge fades');
  // A page opened from elsewhere: its entry comes into view, clear of the fade.
  await app.evaluate(() => { document.getElementById('nav').scrollTop = 0; });
  await go('#settings', 'settings-tab-data');
  await settled();
  s = await nav();
  assert.ok(s.top > 0 && s.active, JSON.stringify(s));
  // The keyboard: the entry it reaches is in view.
  await go('#home', 'nav-home');
  await app.locator('#nav a').first().focus();
  const count = await app.locator('#nav a').count();
  for (let i = 1; i < count; i += 1) await app.keyboard.press('Tab');
  await settled();
  assert.ok(await app.evaluate(() => {
    const [f, n] = [document.activeElement.getBoundingClientRect(), document.getElementById('nav').getBoundingClientRect()];
    return document.activeElement.closest('#nav') && f.top >= n.top - 1 && f.bottom <= n.bottom + 1;
  }));
  // Scrolled to its end, then with room for everything: the cue goes.
  await app.evaluate(() => { document.getElementById('nav').scrollTop = 9999; });
  await size(1440, 1000);
  await settled();
  assert.equal((await nav()).mask, false);
});

test('a wide table fades on the side where there is more', async () => {
  await size(420, 900);
  await go('#departments', 'dep-summary');
  const table = app.locator('.ana-card .table-scroll').first();
  await table.waitFor();
  // Rounded: scrolled to its end, the animation can leave a tiny fraction of a pixel.
  const cue = () => table.evaluate((e) => ['l', 'r'].map((x) => `${Math.round(parseFloat(getComputedStyle(e).getPropertyValue(`--cue-${x}`)))}px`));
  await settled();
  assert.deepEqual(await cue(), ['0px', '32px']);
  await table.evaluate((e) => { e.scrollLeft = 9999; });
  await settled();
  assert.deepEqual(await cue(), ['32px', '0px']);
});

test('the figures of a row are on the same line, whatever the length of their names', async () => {
  const uneven = (sel) => app.evaluate((q) => {
    const rows = new Map();
    for (const tile of document.querySelectorAll(q)) {
      if (!tile.getClientRects().length) continue;
      const row = Math.round(tile.getBoundingClientRect().top);
      rows.set(row, [...(rows.get(row) || []), Math.round(tile.querySelector('.tile-num').getBoundingClientRect().top)]);
    }
    return { rows: rows.size, off: [...rows.values()].filter((tops) => Math.max(...tops) - Math.min(...tops) > 1) };
  }, sel);
  await size(1440);
  for (const [route, ready, sel] of [['#home', 'nav-home', '.home-tiles .tile'], ['#budgets', 'nav-budgets', '.bl-kpi']]) {
    await go(route, ready);
    await app.locator(sel).first().waitFor();
    await settled();
    const r = await uneven(sel);
    assert.ok(r.rows > 0, route);
    assert.deepEqual(r.off, [], route);
  }
});

test('Orders: the bar of the ticked POs stays under the top bar; the row\'s buttons keep an edge while the list scrolls sideways', async () => {
  await size(1000, 600);
  await go('#orders?stage=active', 'talentia-table');
  await app.getByTestId('select-row').first().check();
  await app.getByTestId('bulk-bar').waitFor();
  await app.evaluate(() => window.scrollTo(0, document.querySelector('.orders-table').getBoundingClientRect().top + window.scrollY));
  await settled();
  const at = await app.evaluate(() => {
    const [bar, top] = [document.querySelector('.bulk-bar').getBoundingClientRect(), document.getElementById('topbar').getBoundingClientRect()];
    return { scrolled: window.scrollY > 200, gap: bar.top - top.bottom };
  });
  assert.equal(at.scrolled, true);
  assert.ok(Math.abs(at.gap - 8) <= 1, `gap ${at.gap}`);
  const edge = () => app.evaluate(() => {
    const c = getComputedStyle(document.querySelector('.orders-table td.actions'), '::before');
    return c.content !== 'none' && c.backgroundImage !== 'none' && c.opacity !== '0';
  });
  assert.equal(await edge(), true);
  await app.locator('.table-scroll:has(> .orders-table)').evaluate((e) => { e.scrollLeft = 9999; });
  await settled();
  assert.equal(await edge(), false, 'nothing more under it');
  await app.getByTestId('select-row').first().uncheck();
});

test('narrow windows: no page scrolls sideways, the search and the Demo chip are in view', async () => {
  for (const width of [420, 320]) {
    await size(width, 900);
    for (const [route, ready] of [['#home', 'nav-home'], ['#orders?stage=active', 'talentia-table'], ['#team', 'team-person-open'], ['#overview', 'ov-leadtimes'], ['#attributes', 'nav-attributes'], ['#settings?tab=data', 'settings-tab-data']]) {
      await go(route, ready);
      await settled();
      const r = await app.evaluate(() => ({
        extra: document.documentElement.scrollWidth - window.innerWidth,
        out: ['palette-open', 'demo-chip'].filter((id) => {
          const b = document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect();
          return !b || b.left < 0 || b.right > window.innerWidth;
        }),
      }));
      assert.deepEqual(r, { extra: 0, out: [] }, `${route} at ${width}`);
    }
  }
  assert.deepEqual(errors, []);
});
