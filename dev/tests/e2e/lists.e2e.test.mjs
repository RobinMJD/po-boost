// End-to-end test of PO Boost's own list (1.97, ui/list-field.js): typing, the keyboard, several values, a text with
// suggestions; in a dialog that scrolls, near the bottom of the window, in a narrow one. The component on a page of its
// own data, in Chrome for Testing.
// Run: node --test --test-concurrency=1 tests/e2e/lists.e2e.test.mjs   (from po-boost/dev).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openPoBoost, until } from '../helpers/e2e.mjs';

let app;
let closeBrowser;
const errors = [];
const T = (id) => app.getByTestId(id);
const key = (k) => app.keyboard.press(k);
const type = (s) => app.keyboard.type(s);
const focused = () => app.evaluate(() => document.activeElement?.dataset.testid || document.activeElement?.tagName);
const shown = (id) => T(`${id}-list`).locator('[role="option"]').evaluateAll((els) => els.map((el) => el.dataset.value));
const active = (id) => app.evaluate((x) => {
  const at = document.activeElement?.getAttribute('aria-activedescendant');
  const el = at && document.getElementById(at);
  return el && document.querySelector(`[data-testid="${x}-list"]`).contains(el) ? el.dataset.value : null;
}, id);
const value = (id) => T(id).getAttribute('data-value');
const got = () => app.evaluate(() => window.__lists.got.splice(0));

before(async () => {
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'lists', build: { base: 'http://127.0.0.1:9', org: null }, errors }));
  await T('setup').waitFor();
});
after(() => closeBrowser?.());

// A dialog with a list of each sort, new for each test.
async function build() {
  await app.evaluate(async () => {
    window.__lists?.modal.close();
    const { pickList, textList } = await import(chrome.runtime.getURL('ui/list-field.js'));
    const { openModal } = await import(chrome.runtime.getURL('ui/components.js'));
    const { h } = await import(chrome.runtime.getURL('ui/dom.js'));
    const names = ['Équipe Alpha', 'Team Beta', 'Équipe Gamma', 'Œuvre commune'];
    const many = Array.from({ length: 300 }, (_, i) => ({ value: `V-${i}`, label: i < 4 ? names[i] : `Service ${i}`, code: `CC-TEST-${i}`, group: i < 150 ? 'First half' : 'Second half', disabled: i === 1 }));
    const out = { got: [] };
    const say = (what) => (v) => out.got.push([what, v]);
    const field = (name, list) => h('div', { class: 'field' }, h('label', { for: (list.field || list.input).id }, name), list.el);
    const one = pickList({ testId: 'one', options: many, placeholder: 'Choose', clearable: true, onChange: say('one') });
    const short = pickList({ testId: 'short', options: [{ value: 'a', label: 'Apple' }, { value: 'b', label: 'Banana' }, { value: 'c', label: 'Cherry' }], value: 'b', onChange: say('short') });
    const several = pickList({ testId: 'several', multiple: true, options: many.slice(0, 12), onChange: say('several') });
    const free = textList({ testId: 'free', options: ['ACME', 'Acme North', 'Contoso'].map((x) => ({ value: x, label: x })) });
    out.modal = openModal({ title: 'Lists', testId: 'lists', content: h('div', null, field('One', one), field('Short', short), field('Several', several), field('Free', free), h('div', { style: { height: '900px' } }), field('Low', pickList({ testId: 'low', options: many }))), footer: [h('button', { type: 'button', class: 'btn primary', 'data-testid': 'done' }, 'Done')] });
    window.__lists = out;
  });
  await T('lists').waitFor();
  await app.waitForTimeout(450);
}

test('typing finds a word of the name or the code, accents and case aside, marked, in the closed list too', { timeout: 60000 }, async () => {
  await build();
  await T('one').click();
  assert.equal(await T('one-find').isVisible(), true, 'the search box of a long list is there from the start');
  assert.equal((await shown('one')).length, 200, 'the first ones only are drawn');
  await type('EQUIPE');
  assert.deepEqual(await shown('one'), ['V-0', 'V-2']);
  assert.deepEqual(await T('one-list').locator('mark').allInnerTexts(), ['Équipe', 'Équipe']);
  await T('one-find').fill('gam test');
  assert.deepEqual(await shown('one'), ['V-2'], 'a word of the name and one of the code');
  await T('one-find').fill('oeuvre');
  assert.deepEqual(await shown('one'), ['V-3']);
  await T('one-find').fill('second alpha');
  assert.deepEqual(await shown('one'), []);
  await T('one-find').fill('second 299');
  assert.deepEqual(await T('one-list').locator('.lp-group-t mark').allTextContents(), ['Second'], 'a word of the group is marked in its title');
  await T('one-find').fill('nothing like it');
  assert.match(await T('one-list').innerText(), /nothing like it/);
  assert.deepEqual(await shown('one'), []);
  await T('one-find').fill('cc-test-299');
  await key('Enter');
  assert.equal(await value('one'), 'V-299');
  assert.equal(await focused(), 'one');
  assert.deepEqual(await got(), [['one', 'V-299']]);
  // A short list: no search box until something is typed, which is then seen.
  await T('short').focus();
  await key('Enter');
  assert.equal(await T('short-panel').locator('.lp-search').evaluate((el) => el.classList.contains('quiet')), true);
  await type('ch');
  assert.equal(await T('short-panel').locator('.lp-search').evaluate((el) => el.classList.contains('quiet')), false);
  assert.equal(await T('short-find').inputValue(), 'ch');
  await key('Escape');
  await type('app');
  assert.equal(await T('short-find').inputValue(), 'app', 'typed on the closed field');
  await key('Tab');
  assert.equal(await value('short'), 'a', 'Tab keeps what was typed for');
  assert.equal(await focused(), 'several');
});

test('the keyboard: arrows, Home, End, a disabled option passed over, Escape for the list then for the dialog', { timeout: 60000 }, async () => {
  await build();
  await T('one').focus();
  await key('ArrowDown');
  assert.equal(await active('one'), 'V-0');
  await key('ArrowDown');
  assert.equal(await active('one'), 'V-2', 'the disabled one is passed over');
  await key('End');
  assert.equal(await active('one'), 'V-299', 'the last one, drawn then');
  await key('Home');
  assert.equal(await active('one'), 'V-0');
  await key('PageDown');
  assert.equal(await active('one'), 'V-10');
  await key('Escape');
  assert.equal(await T('one-panel').isVisible(), false);
  assert.equal(await T('lists').isVisible(), true, 'the dialog stays');
  assert.equal(await focused(), 'one');
  assert.equal(await value('one'), '', 'nothing chosen');
  await T('one').click();
  await T('one-list').locator('[data-value="V-1"]').click({ force: true });
  assert.equal(await T('one-panel').isVisible(), true, 'a disabled one cannot be chosen');
  await key('ArrowDown');
  await key('Enter');
  assert.equal(await value('one'), 'V-2');
  await key('Delete');
  assert.equal(await value('one'), '');
  await key('Escape');
  await T('lists').waitFor({ state: 'detached' });
});

test('several values: ticked, all those found at once, cleared, said in the field', { timeout: 60000 }, async () => {
  await build();
  await T('several').click();
  await type('service');
  await T('several-all').click();
  await got();
  assert.equal(await T('several').getAttribute('data-n'), '8');
  await T('several-find').fill('');
  await T('several-list').locator('[data-value="V-0"]').click();
  assert.equal(await T('several').getAttribute('data-n'), '9');
  assert.equal(await T('several-list').locator('[aria-selected="true"]').count(), 9);
  await T('several-find').fill('service');
  await T('several-none').click();
  assert.equal(await T('several').getAttribute('data-n'), '1', 'only those found are cleared');
  await key('Escape');
  assert.equal(await T('several').locator('.lf-text').innerText(), 'Équipe Alpha');
  assert.equal(await focused(), 'several');
});

test('a text with suggestions: any text stays, one chosen fills it', { timeout: 60000 }, async () => {
  await build();
  await T('free').click();
  await type('acm');
  assert.deepEqual(await shown('free'), ['ACME', 'Acme North']);
  await key('Tab');
  assert.equal(await T('free').inputValue(), 'acm');
  await T('free').click();
  await key('ArrowDown');
  await key('ArrowDown');
  await key('Enter');
  assert.equal(await T('free').inputValue(), 'Acme North');
  assert.equal(await T('lists').isVisible(), true);
});

test('never cut: under its field or over it, inside the window, in a narrow one too; closed when its field scrolls away', { timeout: 60000 }, async () => {
  const inside = (id) => app.evaluate((x) => {
    const p = document.querySelector(`[data-testid="${x}-panel"]`).getBoundingClientRect();
    const f = document.querySelector(`[data-testid="${x}"]`).getBoundingClientRect();
    return { fits: p.left >= 0 && p.top >= 0 && p.right <= innerWidth + 0.5 && p.bottom <= innerHeight + 0.5, side: p.bottom <= f.top ? 'above' : p.top >= f.bottom ? 'below' : 'over' };
  }, id);
  const size = app.viewportSize();
  for (const view of [size, { width: 420, height: 640 }, { width: 640, height: 400 }]) {
    await app.setViewportSize(view);
    await build();
    await T('one').click();
    assert.equal((await inside('one')).fits, true, `${view.width} wide`);
    assert.notEqual((await inside('one')).side, 'over');
    await key('Escape');
    await T('low').scrollIntoViewIfNeeded();
    await T('low').click();
    const low = await inside('low');
    assert.equal(low.fits, true, `the low one, ${view.width} wide`);
    assert.equal(low.side, 'above');
    await app.evaluate(() => { document.querySelector('[data-testid="lists"]').querySelector('.modal-body')?.scrollTo(0, 0); document.querySelector('[data-testid="one"]').scrollIntoView(); });
    await until(async () => !(await T('low-panel').isVisible()), { what: 'closed once its field is out of sight' });
  }
  await app.setViewportSize(size);
  assert.deepEqual(errors, []);
});

test('a page drawn again while one of its lists is open: once it closes, once, with the latest; the focus stays on the list', { timeout: 60000 }, async () => {
  await app.evaluate(async () => {
    window.__lists?.modal.close();
    const { pickList } = await import(chrome.runtime.getURL('ui/list-field.js'));
    const { h, keepFocus } = await import(chrome.runtime.getURL('ui/dom.js'));
    const root = h('div', { 'data-testid': 'page' });
    const out = { drawn: 0, chosen: 'V-0', remove: () => root.remove() };
    const options = Array.from({ length: 20 }, (_, i) => ({ value: `V-${i}`, label: `Value ${i}` }));
    const draw = () => {
      out.drawn += 1;
      root.replaceChildren(pickList({ testId: 'again', options, value: out.chosen, onChange: (v) => { out.chosen = v; out.redraw(); } }).el);
    };
    out.redraw = () => keepFocus(root, draw);
    document.querySelector('[data-testid="setup"] .modal-body').prepend(root);
    draw();
    window.__again = out;
  });
  const drawn = () => app.evaluate(() => window.__again.drawn);
  await T('lists').waitFor({ state: 'detached' });
  await T('again').click();
  await type('value 1');
  await app.evaluate(() => { window.__again.redraw(); window.__again.redraw(); });
  assert.equal(await drawn(), 1, 'not under the user');
  assert.equal(await T('again-find').inputValue(), 'value 1');
  await key('Escape');
  await until(async () => (await drawn()) === 2, { what: 'drawn once it is closed' });
  assert.equal(await focused(), 'again');
  // A choice that draws the page again shows it, the focus back on the field.
  await key('Enter');
  await type('value 7');
  await key('Enter');
  await until(async () => (await value('again')) === 'V-7');
  assert.equal(await focused(), 'again');
  await app.evaluate(() => window.__again.remove());
  assert.deepEqual(errors, []);
});
