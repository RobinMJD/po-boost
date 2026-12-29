// End-to-end test of PO Boost's icon and the month-end reminder (1.66, lib/badge.js, background.js): once connected, the
// icon shows how many POs to act on and its tooltip what they are, in the user's language; Settings & help turns the counts
// off and the reminder on, which asks the browser's permission to notify (optional: the test browser leaves it unanswered,
// so a copy given it upfront turns it on: one alarm at the time chosen, a notification once a day, saying as of when);
// "Delete all data" forgets them. Against the local Talentia mock, in Chrome for Testing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { openPoBoost, until, localDay, pickFrom } from '../helpers/e2e.mjs';
import { badgeView, BADGE_KEY, REMINDED_KEY, REMINDER_ALARM, BADGE_ALARM, NOTIFICATION_ID } from '../../../extension/lib/badge.js';
import { localTitle } from '../../../extension/lib/install.js';

let mock;
let app;
let extId;
let closeBrowser;
let release = null;
const scriptErrors = [];
const shots = process.env.E2E_SHOTS;
const shot = async (name) => { if (shots) await app.screenshot({ path: path.join(shots, `${name}.png`) }); };

// Made-up POs: two approved, nothing received this month; one waiting for the user's approval in VDoc.
const ORDERS = [
  { numeroEngagement: '95990', libelle: 'PRJ-09990 - Made-up consulting - A. SAMPLE', statusEngagement: '2', montantEngage: 12000, montantReception: 0 },
  { numeroEngagement: '95991', libelle: 'PRJ-09991 - Made-up licences', statusEngagement: '2', montantEngage: 8000, montantReception: 0 },
  { numeroEngagement: '95992', libelle: 'Waiting for me', statusEngagement: '8', montantEngage: 2500, vdoc: { step: 'Validation Niveau 1', waitingFor: ['John DOE'], circuit: ['John DOE'] } },
];

before(async () => {
  mock = await startMockTalentia({ port: 0, autoSignedIn: true, orders: ORDERS });
  ({ app, extId, close: closeBrowser } = await openPoBoost({ name: 'badge', build: { base: mock.url }, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
});

after(async () => {
  release?.();
  await closeBrowser?.();
  await mock?.close();
});

// Something read from PO Boost's page; a reload may be under way ("Delete all data" starts PO Boost afresh): asked again then.
const settled = async (fn, arg) => {
  for (let i = 0; ; i++) {
    try {
      return await app.evaluate(fn, arg);
    } catch (err) {
      if (i > 20 || !/context was destroyed|navigat|Target closed/i.test(err?.message || '')) throw err;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
};
// The icon as the browser shows it.
const iconNow = () => settled(async () => ({
  text: await chrome.action.getBadgeText({}), title: await chrome.action.getTitle({}), color: await chrome.action.getBadgeBackgroundColor({}),
}));
const stored = (keys) => settled((k) => chrome.storage.local.get(k), keys);
const alarmsNow = async () => (await settled(() => chrome.alarms.getAll())).filter((a) => [REMINDER_ALARM, BADGE_ALARM].includes(a.name));
const reminderAlarm = async () => (await alarmsNow()).find((a) => a.name === REMINDER_ALARM) || null;
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

test('connected with POs to act on: the icon shows how many as Home counts them, its tooltip what they are, in the user\'s language', async () => {
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.waitForFunction(() => document.querySelector('[data-testid="session-pill"]')?.dataset.status === 'connected', null, { timeout: 30000 });
  // Home's counts, once Talentia's approved POs and VDoc have answered.
  await app.waitForFunction(() => ['you', 'receive'].every((id) => document.querySelector(`[data-testid="home-tile-${id}"]`)?.dataset.count), null, { timeout: 30000 });
  const you = Number(await app.getByTestId('home-tile-you').getAttribute('data-count'));
  const due = Number((await app.getByTestId('home-tile-receive').innerText()).match(/(\d+) to do for/)?.[1] || 0);
  assert.ok(due > 0 && you > 0, `receipts due (${due}) and a PO waiting for the user (${you})`);
  let state = null;
  await until(async () => {
    state = (await stored([BADGE_KEY]))[BADGE_KEY];
    return state?.approvals != null && state.receipts === due && state.approvals === you;
  }, { what: 'the counts kept as Home shows them' });
  assert.equal(state.month, localDay().slice(0, 7));
  const view = badgeView(state, (await stored(['settings'])).settings, Date.now());
  await until(async () => (await iconNow()).text === String(due + you), { what: 'the icon shows them' });
  const shown = await iconNow();
  // Loaded unpacked here (developer mode): a local copy, said first in the tooltip (1.66, lib/install.js).
  assert.equal(await app.evaluate(async () => (await chrome.management.getSelf()).installType), 'development');
  assert.equal(shown.title, localTitle(view.title));
  assert.match(shown.title, new RegExp(`^PO Boost \\(local\\) — ${due} receipts? due by \\d{1,2} [A-Z][a-z]{2}${you ? ` · ${you} POs? waiting for you` : ''}$`));
  assert.deepEqual(shown.color.slice(0, 3), rgb(view.color));
  await shot('95-badge-home');

  // In French: said again in French.
  await app.getByTestId('lang-fr').click();
  await until(async () => /^PO Boost \(local\) — \d+ réceptions? à faire d’ici le /.test((await iconNow()).title), { what: 'the tooltip in French' });
  await app.getByTestId('lang-en').click();
  await until(async () => (await iconNow()).title === localTitle(view.title), { what: 'the tooltip in English again' });

  // Turned off in Settings & help → Receipts: nothing on the icon, its usual tooltip; on again, back.
  await app.goto(`chrome-extension://${extId}/app.html#settings?tab=receipts`);
  const card = app.getByTestId('icon-card');
  await card.waitFor();
  assert.equal(await card.getByTestId('pref-icon-counts').isChecked(), true, 'on by default');
  await card.getByTestId('pref-icon-counts').uncheck();
  await until(async () => (await iconNow()).text === '', { what: 'the counts gone from the icon' });
  assert.match((await iconNow()).title, /^PO Boost \(local\) — (Open|Ouvrir) PO Boost$/);
  assert.equal((await stored(['settings'])).settings.iconCounts, false);
  await card.getByTestId('pref-icon-counts').check();
  await until(async () => (await iconNow()).text === String(due + you), { what: 'the counts back' });
  assert.deepEqual(scriptErrors, []);
});

// The reminder's controls in Settings & help → Receipts, and what is kept and planned of it.
const reminderUi = () => {
  const card = app.getByTestId('icon-card');
  return { card, box: card.getByTestId('pref-reminder'), days: card.getByTestId('pref-reminder-days'), time: card.getByTestId('pref-reminder-time'), note: card.getByTestId('pref-reminder-note') };
};
const granted = () => app.evaluate(() => chrome.permissions.contains({ permissions: ['notifications'] }));
const savedOn = async () => (await stored(['settings'])).settings?.receiptReminder?.on === true;

test('the reminder asks the browser\'s permission from the click: unanswered or refused, nothing kept nor planned; removed since, shown off and said', async () => {
  const { card, box, days, time, note } = reminderUi();
  await card.waitFor();
  assert.equal(await box.isChecked(), false, 'off by default');
  assert.deepEqual([await days.isDisabled(), await time.isDisabled(), await days.getAttribute('data-value'), await time.inputValue()], [true, true, '2', '09:00']);
  assert.deepEqual([await granted(), await reminderAlarm(), await note.isVisible()], [false, null, false], 'optional: not given until asked');
  // An alarm for the next time the counts may change: they need no permission.
  assert.ok((await alarmsNow()).some((a) => a.name === BADGE_ALARM && a.scheduledTime > Date.now()));

  // Turned on: the browser asks. It may answer at once (given or refused) or wait for the user, as here: whatever it
  // does, the reminder is kept on only once given, and planned only then.
  await box.check();
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const answer = { granted: await granted(), saved: await savedOn(), alarm: !!(await reminderAlarm()) };
  assert.equal(answer.saved, answer.granted, 'kept on only with the permission');
  assert.equal(answer.alarm, answer.granted, 'planned only with it');
  // Unanswered (the test browser's way): the page drawn again, the question dropped.
  if (!answer.granted) {
    await app.reload();
    await reminderUi().card.waitFor();
    assert.deepEqual([await box.isChecked(), await savedOn(), await reminderAlarm()], [false, false, null]);

    // Refused, as the browser then answers: off, said quietly by the box.
    await app.evaluate(() => { chrome.permissions.request = () => Promise.resolve(false); });
    await box.click();
    await card.locator('[data-testid="pref-reminder-note"][data-reason="refused"]').waitFor();
    assert.match(await note.innerText(), /^Not turned on: the browser was not allowed to show PO Boost's notifications/);
    assert.deepEqual([await box.isChecked(), await savedOn(), await reminderAlarm(), await days.isDisabled()], [false, false, null, true]);
    await shot('96-badge-reminder-refused');

    // Kept on, the permission removed since (in the browser's settings): shown off and said; nothing planned, nothing
    // shown even at its time, receipts due today.
    const today = localDay();
    await app.evaluate(async ([key, today]) => {
      await window.__poBoost.saveSettings({ receiptReminder: { on: true, days: 2, time: '00:00' } });
      await chrome.storage.local.set({ [key]: {
        v: 1, at: Date.now(), company: '999001', month: today.slice(0, 7), deadline: today, receipts: 3, approvals: null, soon: 10,
        texts: { title: 'PO Boost — 3 receipts due by today', notifyTitle: 'Receipts to do', notify: '3 receipts due by today', open: 'Open PO Boost', asOf: '' },
      } });
    }, [BADGE_KEY, today]);
    await app.reload();
    await card.locator('[data-testid="pref-reminder-note"][data-reason="lost"]').waitFor();
    assert.match(await note.innerText(), /^Off: the browser no longer lets PO Boost show notifications/);
    assert.deepEqual([await box.isChecked(), await days.isDisabled(), await time.isDisabled()], [false, true, true]);
    await until(async () => (await iconNow()).text === '3', { what: 'the counts on the icon all the same' });
    assert.deepEqual([await reminderAlarm(), (await stored([REMINDED_KEY]))[REMINDED_KEY], await app.evaluate(() => typeof chrome.notifications)], [null, undefined, 'undefined']);
  }
  assert.deepEqual(scriptErrors, []);
});

test('"Delete all data": the counts, the icon and the alarms forgotten', async () => {
  assert.notEqual((await iconNow()).text, '');
  assert.ok((await alarmsNow()).length > 0);
  // Talentia does not answer meanwhile: PO Boost cannot count again once started afresh.
  release = mock.hold(() => true);
  await app.goto(`chrome-extension://${extId}/app.html#settings?tab=data`);
  await app.getByTestId('data-reset').click();
  await app.getByTestId('confirm-ok').click();
  await until(async () => (await iconNow()).text === '', { what: 'nothing on the icon' });
  await until(async () => (await alarmsNow()).length === 0, { what: 'no alarm left' });
  assert.match((await iconNow()).title, /^PO Boost \(local\) — (Open|Ouvrir) PO Boost$/);
  assert.deepEqual(await stored([BADGE_KEY, REMINDED_KEY, 'settings']), {});
  assert.equal(await granted(), false);
});

// A copy given the permission upfront (its manifest asks for it as required): the browser then answers the click at once,
// as it would once the user allowed it.
async function withPermissionGiven(extDir) {
  const file = path.join(extDir, 'manifest.json');
  const manifest = JSON.parse(await readFile(file, 'utf8'));
  manifest.permissions = [...manifest.permissions, ...manifest.optional_permissions];
  delete manifest.optional_permissions;
  await writeFile(file, JSON.stringify(manifest, null, 2));
}

test('the permission given, the reminder turned on: one alarm at its time, moved when changed, gone once off', async () => {
  release?.();
  release = null;
  await closeBrowser();
  ({ app, extId, close: closeBrowser } = await openPoBoost({ name: 'badge-notify', build: { base: mock.url }, adjust: withPermissionGiven, errors: scriptErrors }));
  if (process.env.E2E_MOTION) await app.emulateMedia({ reducedMotion: 'no-preference' });
  await app.getByTestId('welcome').waitFor({ timeout: 20000 });
  await app.getByTestId('welcome-advanced').click();
  await app.goto(`chrome-extension://${extId}/app.html#settings?tab=receipts`);
  const { card, box, days, time, note } = reminderUi();
  await card.waitFor();
  assert.equal(await granted(), true);
  assert.equal(await box.isChecked(), false, 'off by default');

  await box.check();
  // Its time today passed already: looked at once at once (nothing due in the last 2 days of the month yet, or a
  // notification), then the next one.
  const at = (alarm, hours, minutes) => !!alarm && alarm.scheduledTime > Date.now() && new Date(alarm.scheduledTime).getHours() === hours
    && new Date(alarm.scheduledTime).getMinutes() === minutes;
  await until(async () => at(await reminderAlarm(), 9, 0), { what: 'the reminder at 09:00' });
  assert.deepEqual([await savedOn(), await days.isDisabled(), await time.isDisabled(), await note.isVisible()], [true, false, false, false]);
  const nine = new Date();
  nine.setHours(9, 0, 0, 0);
  if (Date.now() >= nine.getTime()) assert.equal((await stored([REMINDED_KEY]))[REMINDED_KEY], localDay(), 'today\'s looked at');
  await shot('96-badge-reminder');

  await pickFrom(days, '5');
  await until(async () => (await stored(['settings'])).settings.receiptReminder?.days === 5, { what: '5 days before saved' });
  await time.fill('07:30');
  await time.blur();
  await until(async () => at(await reminderAlarm(), 7, 30), { what: 'the reminder at 07:30' });
  assert.deepEqual((await stored(['settings'])).settings.receiptReminder, { on: true, days: 5, time: '07:30' });
  assert.equal(await card.getByTestId('settings-reset-receipts').count(), 0, 'its own card; the tab\'s Back to defaults above');
  assert.equal(await app.getByTestId('settings-reset-receipts').isVisible(), true);

  await box.uncheck();
  await until(async () => (await reminderAlarm()) === null, { what: 'the reminder alarm gone' });
  assert.deepEqual([await savedOn(), await days.isDisabled(), await time.isDisabled()], [false, true, true]);
  assert.deepEqual(scriptErrors, []);
});

test('the reminder at its time: the receipts due, as of when, once a day; never once the counts are 3 days old', async () => {
  // As the app would have kept them, 30 hours ago: 3 receipts due by today.
  const today = localDay();
  // Written and read from PO Boost's page (the worker, maybe asleep, is woken by the change as in use).
  const state = (receipts, hoursAgo) => ({
    v: 1, at: Date.now() - hoursAgo * 3600e3, company: '999001', month: today.slice(0, 7), deadline: today, receipts, approvals: null, soon: 10,
    texts: { title: `PO Boost — ${receipts} receipts due by today`, notifyTitle: 'Receipts to do', notify: `${receipts} receipts due by today`, open: 'Open PO Boost', asOf: 'as of yesterday' },
  });
  const notes = () => app.evaluate(() => chrome.notifications.getAll());
  // From a page without the app (1.100): open, the app counts again as the settings change and writes its own counts over
  // these. Everything in one write, the worker sees it whole.
  await app.goto(`chrome-extension://${extId}/popup.html`);
  // Not looked at today yet (the test above may have, past 09:00).
  await app.evaluate(async ([key, value, reminded]) => {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ [reminded]: '2000-01-01', [key]: value, settings: { ...settings, receiptReminder: { on: true, days: 2, time: '00:00' } } });
  }, [BADGE_KEY, state(3, 30), REMINDED_KEY]);
  await until(async () => (await stored([REMINDED_KEY]))[REMINDED_KEY] === today, { what: 'looked at today' });
  // Marked looked at before the reminder shows: waited for.
  await until(async () => Object.keys(await notes()).length > 0, { what: 'the reminder shown' });
  assert.deepEqual(Object.keys(await notes()), [NOTIFICATION_ID]);
  const icon = await iconNow();
  assert.deepEqual([icon.text, icon.title, icon.color.slice(0, 3)], ['3', 'PO Boost (local) — 3 receipts due by today (as of yesterday)', [194, 65, 12]]);
  // Once a day: counted again, nothing more today.
  await app.evaluate(() => chrome.notifications.clear('po-boost-reminder'));
  await app.evaluate(([key, value]) => chrome.storage.local.set({ [key]: value }), [BADGE_KEY, state(4, 1)]);
  await until(async () => (await iconNow()).text === '4', { what: 'the new count' });
  assert.deepEqual(await notes(), {});
  // Another day, counts 3 days old: neither on the icon nor reminded.
  await app.evaluate(([key, value, reminded]) => chrome.storage.local.set({ [key]: value, [reminded]: '2000-01-01' }), [BADGE_KEY, state(4, 73), REMINDED_KEY]);
  await until(async () => (await stored([REMINDED_KEY]))[REMINDED_KEY] === today, { what: 'looked at again' });
  assert.deepEqual([(await iconNow()).text, await notes()], ['', {}]);
  assert.deepEqual(scriptErrors, []);
});
