// End-to-end test of a click on the Purchase orders list while part of it is drawn again (1.100.2, ui/dom.js keepFocus):
// VDoc's answers, the half-minute countdown of a receipt due day and Refresh's age wait for the press to end. Against the
// local Talentia mock (signed in), in Chrome for Testing; made-up POs and VDoc answers.
// Run: node --test --test-concurrency=1 tests/e2e/press.e2e.test.mjs   (from po-boost/dev).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { openPoBoost, until } from '../helpers/e2e.mjs';
import { todayIso } from '../../../extension/lib/format.js';

let mock;
let app;
let closeBrowser;
const scriptErrors = [];
const daysAgo = (n) => todayIso(new Date(Date.now() - n * 864e5));
const po = (n, libelle) => ({
  numeroEngagement: n, libelle, statusEngagement: '8', fkFournisseur: 'SUP-TEST-1', raisonSocialeTiers: 'ACME', montantReception: 0,
  dateEngagement: daysAgo(10), montantEngage: 100, vdoc: null,
});

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true });
  await mock.setScenario({ orders: [po('97610', 'Made-up waiting'), po('97611', 'Made-up to send')] });
  // With the invoice list, for the invoices page.
  ({ app, close: closeBrowser } = await openPoBoost({ name: 'press', build: { base: mock.url, org: mockOrganization(mock.url, { invoices: true }) }, errors: scriptErrors }));
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.getByTestId('welcome').waitFor({ state: 'detached' });
  // A receipt due day (January's last one), so the countdown runs; the page's half-minute timers are called by hand.
  await app.clock.setFixedTime(new Date(2027, 0, 31, 10, 0, 0));
  await app.addInitScript(() => {
    const real = window.setInterval.bind(window);
    window.every30 = [];
    window.setInterval = (fn, ms, ...args) => {
      if (ms === 30000) window.every30.push(fn);
      return real(fn, ms, ...args);
    };
  });
  await app.reload();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  await app.evaluate(() => { location.hash = '#orders?stage=all'; });
  await row('97610').waitFor({ timeout: 20000 });
  await until(async () => (await app.getByTestId('orders-refresh').getAttribute('aria-busy')) === 'false', 'the lists read');
  // No read of the mock VDoc from here on, once the one in progress ends: it knows none of these POs, so its answer would
  // take away what vdocSays sets. The list asks for one by itself when the last is over a minute old.
  await app.evaluate(async () => {
    const v = window.__poBoost.vdoc;
    Object.assign(v, { refresh: async () => v.state, details: async () => ({ status: 'ok', found: false }) });
    await v.loading;
  });
  // What is clicked. The links and buttons that would leave the page or read again stop here.
  await app.evaluate(() => {
    window.clicks = [];
    const note = (e) => {
      const id = e.target.closest('[data-testid]')?.dataset.testid;
      window.clicks.push(id);
      if (['lc-next', 'vdoc-check', 'orders-refresh', 'po-approval-connect', 'po-approval-retry'].includes(id)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener('click', note, true);
    document.addEventListener('auxclick', note, true);
  });
});

after(async () => {
  await closeBrowser?.();
  await mock?.close();
});

const row = (n) => app.getByTestId('talentia-table').locator(`tr[data-po="${n}"]`);
const whoIs = (n, name) => row(n).getByTestId('lc-who').filter({ hasText: name });

// What VDoc says: 97610 waits for `name`'s approval, 97611's supplier e-mail is still to send. `tell`: the page is told.
const vdocSays = (name, { status = 'ok', tell = true } = {}) => app.evaluate(([who, st, told]) => {
  const v = window.__poBoost.vdoc;
  v.approvals.set('97610', { poNumber: '97610', company: '999001', state: 'Validation', step: 'Validation Niveau 1', waitingFor: [who] });
  v.approvals.set('97611', { poNumber: '97611', company: '999001', state: 'Commande validée', step: 'Commande', waitingFor: ['John DOE'] });
  if (told) v.changed({ status: st });
}, [name, status, tell]);

const halfMinute = async (part) => {
  const called = await app.evaluate((text) => {
    const found = window.every30.filter((fn) => String(fn).includes(text));
    for (const fn of found) fn();
    return found.length;
  }, part);
  assert.ok(called, `a half-minute timer calling ${part}`);
};

// Presses `target` (with `button`), does `meanwhile`, releases: what got clicked.
const press = async (target, meanwhile, button = 'left') => {
  await target.hover();
  await app.evaluate(() => { window.clicks.length = 0; });
  await app.mouse.down({ button });
  await meanwhile();
  await app.waitForTimeout(100);
  await app.mouse.up({ button });
  await app.waitForTimeout(100);
  return app.evaluate(() => window.clicks.slice());
};

const openedThenClosed = async () => {
  await app.getByTestId('po-details').waitFor();
  await app.keyboard.press('Escape');
  await app.getByTestId('po-details').waitFor({ state: 'detached' });
};

test('a VDoc answer under a press on a row: the click is made, then the cells say it', async () => {
  await vdocSays('Aaron EXAMPLE');
  await whoIs('97610', 'Aaron').waitFor();

  await press(row('97610').getByTestId('lc-who'), () => vdocSays('Berta EXAMPLE'));
  await openedThenClosed();
  await whoIs('97610', 'Berta').waitFor();

  assert.deepEqual(await press(row('97611').getByTestId('lc-next'), () => vdocSays('Carla EXAMPLE')), ['lc-next']);
  await whoIs('97610', 'Carla').waitFor();

  // A middle click (the link in a new tab).
  assert.deepEqual(await press(row('97611').getByTestId('lc-next'), () => vdocSays('Dora EXAMPLE'), 'middle'), ['lc-next']);
  await whoIs('97610', 'Dora').waitFor();
});

test('a VDoc answer under a press on its banner: the button is clicked, then the banner follows', async () => {
  await vdocSays('Aaron EXAMPLE', { status: 'signed_out' });
  await app.getByTestId('vdoc-check').waitFor();

  assert.deepEqual(await press(app.getByTestId('vdoc-check'), () => vdocSays('Aaron EXAMPLE')), ['vdoc-check']);
  await app.getByTestId('vdoc-check').waitFor({ state: 'detached' });
});

test('the countdown of a receipt due day under a press on a row: the click is made, then the cells are drawn', async () => {
  await vdocSays('Aaron EXAMPLE');
  await whoIs('97610', 'Aaron').waitFor();

  // Changed without telling the page: only the timer draws it.
  assert.deepEqual(await press(row('97611').getByTestId('lc-next'), async () => {
    await vdocSays('Dario EXAMPLE', { tell: false });
    await halfMinute('whenShown');
  }), ['lc-next']);
  await whoIs('97610', 'Dario').waitFor();

  await press(row('97610').getByTestId('lc-who'), async () => {
    await vdocSays('Elisa EXAMPLE', { tell: false });
    await halfMinute('whenShown');
  });
  await openedThenClosed();
  await whoIs('97610', 'Elisa').waitFor();
});

test('Refresh\'s age drawn again under a press on its icon: the button is clicked, then the age is said', async () => {
  const refresh = app.getByTestId('orders-refresh');
  const before = await refresh.getAttribute('aria-label');

  assert.deepEqual(await press(refresh.locator('svg').first(), async () => {
    await app.clock.setFixedTime(new Date(2027, 0, 31, 10, 5, 0));
    await halfMinute('drawRefresh');
  }), ['orders-refresh']);
  await until(async () => (await refresh.getAttribute('aria-label')) !== before, 'the age said again');

  assert.deepEqual(scriptErrors, []);
});

test('a list open elsewhere on the page does not hold the cells back, and keeps its text and the focus (1.100.2)', async () => {
  await vdocSays('Aaron EXAMPLE');
  await whoIs('97610', 'Aaron').waitFor();
  await app.getByTestId('orders-period').click();
  await app.keyboard.type('20');
  const find = app.getByTestId('orders-period-find');
  const asTyped = async () => {
    assert.equal(await find.inputValue(), '20');
    assert.equal(await find.evaluate((el) => el === document.activeElement), true);
  };
  await asTyped();

  // The half-minute timer, then VDoc's answer.
  await vdocSays('Fay EXAMPLE', { tell: false });
  await halfMinute('whenShown');
  await whoIs('97610', 'Fay').waitFor({ timeout: 5000 });
  await asTyped();
  await vdocSays('Gil EXAMPLE');
  await whoIs('97610', 'Gil').waitFor({ timeout: 5000 });
  await asTyped();
  await app.keyboard.press('Escape');
  await find.waitFor({ state: 'hidden' });
});

test('long lists: a press holds them once per table, and the focus stays in its own cell (1.100.2)', async () => {
  // Two tables of 1,500 cells or so, 97611 first and last in the first one.
  await app.evaluate(async () => {
    const { lifecycleCell, redrawLifecycleCells } = await import('/ui/lifecycle.js');
    const ctx = window.__poBoost;
    const [waiting, toSend] = ['97610', '97611'].map((n) => ctx.service.orders.find((o) => String(o.number) === n));
    const tableOf = (orders) => {
      const table = document.createElement('table');
      const rows = table.createTBody();
      for (const order of orders) {
        const tr = rows.insertRow();
        tr.dataset.po = order.number;
        tr.insertCell().append(lifecycleCell(ctx, { order }));
      }
      return table;
    };
    const many = Array(1499).fill(waiting);
    const place = document.createElement('div');
    place.id = 'long-lists';
    place.append(tableOf([toSend, ...many, toSend]), tableOf([...many, toSend]));
    document.body.append(place);
    // Redraws them, and how many entries the lists filtered meanwhile held.
    window.redrawLong = () => {
      const { filter } = Array.prototype;
      let seen = 0;
      Array.prototype.filter = function (...args) {
        seen += this.length;
        return filter.apply(this, args);
      };
      try { redrawLifecycleCells(ctx, place); } finally { Array.prototype.filter = filter; }
      return seen;
    };
  });
  const long = app.locator('#long-lists');
  const named = (name) => app.evaluate((who) => [...document.querySelectorAll('#long-lists [data-testid="lc-who"]')].filter((el) => el.textContent.includes(who)).length, name);
  await vdocSays('Aaron EXAMPLE');
  await app.evaluate(() => window.redrawLong());
  const all = await named('Aaron');
  assert.ok(all >= 2998, String(all));

  let seen;
  await press(app.getByTestId('session-pill'), async () => {
    await vdocSays('Hugo EXAMPLE', { tell: false });
    seen = await app.evaluate(() => window.redrawLong());
    assert.equal(await named('Hugo'), 0);
  });
  assert.ok(seen < 100, `${seen} entries looked at for 3,002 cells`);
  await until(async () => (await named('Hugo')) === all, 'every cell drawn after the press');

  // The same PO number twice in a table, as for two companies: another next action drawn in place of the one focused
  // gets the focus, not the first one of that number.
  const last = long.locator('table').first().locator('tr').last().getByTestId('lc-next');
  await last.evaluate((el) => {
    window.focusedNext = el;
    el.focus();
    const v = window.__poBoost.vdoc;
    v.isMe = () => true;
    v.approvals.set('97611', { ...v.approvals.get('97611'), state: 'Validation', step: 'Validation Niveau 1' });
    window.redrawLong();
    delete v.isMe;
  });
  assert.deepEqual(await last.evaluate((el) => [el !== window.focusedNext, el === document.activeElement]), [true, true]);
  await app.evaluate(() => { document.getElementById('long-lists').remove(); });
});

// VDoc signed in as somebody else, as the page is told: the owner is Ada. What "This is me" keeps is noted. For the last
// tests: it stays so.
const someoneElse = async () => {
  await vdocSays('Aaron EXAMPLE', { tell: false });
  await app.evaluate(() => {
    const v = window.__poBoost.vdoc;
    window.kept = [];
    v.owner = () => ({ known: true, names: [], vdocName: 'Ada EXAMPLE' });
    v.confirm = async (name) => { window.kept.push(name); };
    const answer = async () => ({ status: 'other_user', found: false, i18n: { key: 'vd.otherUser', params: { user: v.state.user } }, otherUser: { user: v.state.user, session: v.session } });
    Object.assign(v, { details: answer, readPayments: answer, savedPayments: async () => null });
  });
};
const vdocNames = (name) => app.evaluate((who) => window.__poBoost.vdoc.named(who, window.__poBoost.vdoc.asks), name);
const kept = () => app.evaluate(() => window.kept.slice());

test('"This is me" keeps only the name its button showed, on the list, the PO page and the invoices (1.100.2)', async () => {
  await someoneElse();
  await vdocNames('Ben SAMPLE');
  const banner = app.getByTestId('vdoc-banner');
  await banner.filter({ hasText: 'Ben SAMPLE' }).waitFor();

  // Another name under the press: nothing kept, then the banner says who it is now.
  assert.deepEqual(await press(banner.getByTestId('vdoc-this-is-me'), () => vdocNames('Cy SAMPLE')), ['vdoc-this-is-me']);
  await banner.filter({ hasText: 'Cy SAMPLE' }).waitFor();
  assert.deepEqual(await kept(), []);
  await banner.getByTestId('vdoc-this-is-me').click();
  await until(async () => (await kept()).length, 'the name kept');
  assert.deepEqual(await kept(), ['Cy SAMPLE']);

  // The PO page still says the name its read gave.
  await row('97610').getByTestId('lc-who').click();
  const dialog = app.getByTestId('po-details');
  const notice = dialog.locator('.pd-vdoc', { has: app.getByTestId('vdoc-this-is-me') });
  await notice.filter({ hasText: 'Cy SAMPLE' }).waitFor();
  await app.evaluate(() => { window.kept.length = 0; });
  await vdocNames('Dee SAMPLE');
  await notice.getByTestId('vdoc-this-is-me').click();
  await notice.filter({ hasText: 'Dee SAMPLE' }).waitFor();
  assert.deepEqual(await kept(), []);
  await notice.getByTestId('vdoc-this-is-me').click();
  await until(async () => (await kept()).length, 'the name kept');
  assert.deepEqual(await kept(), ['Dee SAMPLE']);
  await app.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });

  // The invoices: the same name in a new VDoc session, which the page does not read again by itself.
  await app.evaluate(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    window.__poBoost.settings.features = { ...settings?.features, payStatus: true, payToCheck: true };
    location.hash = '#invoices';
  });
  const invoices = app.getByTestId('pay-other-user');
  await invoices.filter({ hasText: 'Dee SAMPLE' }).waitFor();
  await app.evaluate(() => {
    window.kept.length = 0;
    const v = window.__poBoost.vdoc;
    v.newSession('');
    v.look();
  });
  await vdocNames('Dee SAMPLE');
  await invoices.getByTestId('vdoc-this-is-me').click();
  await invoices.getByTestId('vdoc-this-is-me').and(app.locator(':not([disabled])')).waitFor();
  assert.deepEqual(await kept(), []);
  await invoices.getByTestId('vdoc-this-is-me').click();
  await until(async () => (await kept()).length, 'the name kept');
  assert.deepEqual(await kept(), ['Dee SAMPLE']);
  assert.deepEqual(scriptErrors, []);
});

// Signs somebody else of that name in to VDoc: a new session, which says no other name meanwhile.
const sameNameAgain = async (name) => {
  await app.evaluate(() => {
    window.kept.length = 0;
    window.__poBoost.vdoc.newSession('');
  });
  await vdocNames(name);
};

test('an answer drawn again in a newer VDoc session of the same name is still the older one\'s (1.100.2)', async () => {
  await someoneElse();
  await app.evaluate(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    window.__poBoost.settings.features = { ...settings?.features, payStatus: true, payToCheck: true, payDelays: true };
    location.hash = '#orders?stage=all';
  });
  // Refused, then the answer read again is confirmed.
  const refusedThenKept = async (place, name) => {
    const button = place.getByTestId('vdoc-this-is-me');
    const old = await button.getAttribute('data-tag');
    await button.click();
    await until(async () => (await button.getAttribute('data-tag')) !== old, 'a newer answer');
    assert.deepEqual(await kept(), []);
    await button.click();
    await until(async () => (await kept()).length, 'the name kept');
    assert.deepEqual(await kept(), [name]);
  };

  // The PO page, drawn again by the half-minute timer.
  await vdocNames('Eve SAMPLE');
  await row('97610').getByTestId('lc-who').click();
  const dialog = app.getByTestId('po-details');
  const notice = dialog.locator('.pd-vdoc', { has: app.getByTestId('vdoc-this-is-me') });
  await notice.filter({ hasText: 'Eve SAMPLE' }).waitFor();
  await sameNameAgain('Eve SAMPLE');
  await halfMinute('whenShown');
  await refusedThenKept(notice, 'Eve SAMPLE');
  await app.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });

  // The invoices, drawn again by their tabs.
  await app.evaluate(() => { location.hash = '#invoices'; });
  const invoices = app.getByTestId('pay-other-user');
  await invoices.filter({ hasText: 'Eve SAMPLE' }).waitFor();
  await sameNameAgain('Eve SAMPLE');
  await app.getByTestId('inv-tab-delays').click();
  await app.getByTestId('inv-panel-delays').waitFor({ state: 'attached' });
  await refusedThenKept(invoices, 'Eve SAMPLE');
  assert.deepEqual(scriptErrors, []);
});

test('a VDoc notice that goes with the focused button leaves the focus on the tab shown (1.100.2)', async () => {
  await someoneElse();
  const focused = () => app.evaluate(() => document.activeElement.dataset.testid || document.activeElement.tagName);
  const say = (state) => app.evaluate((next) => window.__poBoost.vdoc.changed(next), state);
  await app.evaluate(() => { location.hash = '#orders?stage=all'; });
  const banner = app.getByTestId('vdoc-banner');

  // The list read again finds somebody else there, then an account mismatch or a failure.
  for (const [name, end] of [['Flo SAMPLE', 'other_user'], ['Gus SAMPLE', 'error']]) {
    await vdocNames('Eve SAMPLE');
    await banner.filter({ hasText: 'Eve SAMPLE' }).waitFor();
    await banner.getByTestId('vdoc-this-is-me').focus();
    await say({ status: 'loading' });
    assert.equal(await focused(), 'vdoc-this-is-me');
    await vdocNames(name);
    await banner.waitFor({ state: 'hidden' });
    assert.equal(await focused(), 'stage-all');
    if (end === 'error') await say({ status: 'error', message: 'Made-up failure' });
    else await app.evaluate(() => window.__poBoost.vdoc.sayOther());
    await banner.waitFor();
    assert.equal(await focused(), 'stage-all');
  }

  // The user is elsewhere: not moved.
  await vdocNames('Eve SAMPLE');
  await banner.filter({ hasText: 'Eve SAMPLE' }).waitFor();
  await app.getByTestId('orders-period').focus();
  await say({ status: 'loading' });
  await vdocNames('Flo SAMPLE');
  await banner.waitFor({ state: 'hidden' });
  assert.equal(await focused(), 'orders-period');

  // Refused from the keyboard on the PO page: its tab, not the button for the newer answer.
  await app.evaluate(() => window.__poBoost.vdoc.sayOther());
  await row('97610').getByTestId('lc-who').click();
  const dialog = app.getByTestId('po-details');
  const button = dialog.locator('.pd-vdoc').getByTestId('vdoc-this-is-me');
  await button.waitFor();
  await sameNameAgain('Flo SAMPLE');
  const old = await button.getAttribute('data-tag');
  // A dialog takes no key right after it opened, and the page's time stands still.
  await app.clock.setFixedTime(new Date(2027, 0, 31, 10, 10, 0));
  await button.press('Enter');
  await until(async () => (await button.getAttribute('data-tag')) !== old, 'a newer answer');
  await until(async () => (await focused()) !== 'BODY', 'the focus given back');
  assert.equal(await focused(), 'pd-tab-overview');
  assert.deepEqual(await kept(), []);
  await app.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });

  // And on the invoices.
  await app.evaluate(() => { location.hash = '#invoices'; });
  const invoices = app.getByTestId('pay-other-user').getByTestId('vdoc-this-is-me');
  await invoices.waitFor();
  await sameNameAgain('Flo SAMPLE');
  const before = await invoices.getAttribute('data-tag');
  await invoices.press('Enter');
  await until(async () => (await invoices.getAttribute('data-tag')) !== before, 'a newer answer');
  await until(async () => (await focused()) !== 'BODY', 'the focus given back');
  assert.equal(await focused(), 'inv-tab-delays');
  assert.deepEqual(scriptErrors, []);
});

test('the PO page\'s signed-out notice drawn again keeps its buttons: under a press, and with the focus (1.101)', async () => {
  await app.evaluate(() => { location.hash = '#orders?stage=all'; });
  await vdocSays('Aaron EXAMPLE');
  await app.evaluate(() => { window.__poBoost.vdoc.details = async () => ({ status: 'signed_out', found: false }); });
  await row('97610').getByTestId('lc-who').click();
  const dialog = app.getByTestId('po-details');
  const notice = dialog.locator('.pd-vdoc', { has: app.getByTestId('po-approval-connect') });
  await notice.waitFor();
  const again = () => app.evaluate(() => window.__poBoost.vdoc.changed({ status: 'signed_out' }));

  for (const id of ['po-approval-connect', 'po-approval-retry']) {
    const button = notice.getByTestId(id);
    assert.deepEqual(await press(button, async () => {
      await again();
      assert.equal(await dialog.getByTestId('po-approval-connect').count() + await dialog.getByTestId('po-approval-retry').count(), 2);
    }), [id]);
    await button.focus();
    await again();
    assert.equal(await app.evaluate(() => document.activeElement.dataset.testid), id);
  }
  await app.evaluate(() => { delete window.__poBoost.vdoc.details; });
  await app.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(scriptErrors, []);
});
