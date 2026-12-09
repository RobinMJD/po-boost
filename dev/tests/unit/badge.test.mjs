// PO Boost's icon and the month-end reminder (1.66, lib/badge.js): Home's counts, the state the app keeps, what the icon
// shows and when the reminder comes.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { poLifecycle, showOf } from '../../../extension/lib/lifecycle.js';
import { filtersOf } from '../../../extension/lib/stages.js';
import { ownOrCovered } from '../../../extension/lib/cover.js';
import { samePerson } from '../../../extension/lib/vdoc/service.js';
import { setVdocSettings } from '../../../extension/lib/vdoc/settings.js';
import { setLanguage, getLanguage, t, tn } from '../../../extension/lib/i18n.js';
import { dateFormat, localeOf } from '../../../extension/lib/format.js';
import { hrefOf } from '../../../extension/lib/features.js';
import { KEYS } from '../../../extension/lib/store.js';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import {
  badgeCounts, badgeTexts, badgeState, readBadgeState, sameBadge, badgeView, reminderPlan as planOf, reminderOf, reminderShown, iconCountsOn, BADGE_COLORS, REMINDER_DEFAULTS,
  DUE_HREF, SETTINGS_KEY,
} from '../../../extension/lib/badge.js';

const HOUR = 3600e3;
const DAY = 24 * HOUR;
// This computer's time, as the reminder counts it.
const at = (day, time = '00:00') => {
  const [y, m, d] = day.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm).getTime();
};
const dayText = (iso) => dateFormat(localeOf(getLanguage()), { day: 'numeric', month: 'short' }).format(new Date(`${iso}T00:00:00`));
const say = { t, tn, day: dayText };

// Counted on 3 Dec: 3 receipts due by 31 Dec, 1 PO waiting for the user.
const counted = (extra = {}, when = at('2026-12-03', '10:00')) => {
  const counts = { receipts: 3, approvals: 1, ...extra };
  return badgeState({ ...counts, company: '100001', month: '2026-12', deadline: '2026-12-31', soon: 10, at: when, texts: badgeTexts({ ...counts, deadline: '2026-12-31', at: when }, say) });
};

before(() => {
  globalThis.document = { documentElement: {} };
  setVdocSettings(mockOrganization('https://vdoc.example.test').vdoc);
  setLanguage('en');
});
after(() => {
  setLanguage('en');
  setVdocSettings(null);
  delete globalThis.document;
});

describe('icon badge: the counts', () => {
  it('counts as Home and Purchase orders do: the user\'s POs with a receipt due (their own, covered for), and those waiting for them in VDoc', () => {
    const today = '2026-12-03';
    const approved = (number, extra = {}, raw = {}) => ({
      number, company: '100001', status: '2', statusLabel: 'Validé', description: `PRJ-0${number} - Made-up service`, date: '2026-10-10', amount: 19440, received: 0,
      mine: true, requester: 'jdoe', ...extra, raw: { dateValidation: '2026-10-15', dateReception: '', receptionBy: '', ...raw },
    });
    const waiting = (number, mine) => ({ number, company: '100001', status: '8', statusLabel: 'Workflow externe', amount: 1200, received: 0, mine, requester: mine ? 'jdoe' : 'asmith', raw: {} });
    const orders = [
      approved('96301'),
      approved('96302', { mine: false, requester: 'asmith' }),
      approved('96303', { received: 19440 / 4 }, { dateReception: '2026-12-02', receptionBy: 'JDOE' }),
      waiting('96304', true),
      waiting('96305', false),
      waiting('96306', true),
    ];
    const me = { state: 'Attente Validation Direct Report', step: 'Validation Niveau 1', waitingFor: ['John DOE'], approvers: [{ level: 1, name: 'John DOE' }] };
    const other = { state: 'Attente Validation Direct Report', step: 'Validation Niveau 1', waitingFor: ['Jane ROE'], approvers: [{ level: 1, name: 'Jane ROE' }] };
    const approvals = { 96304: me, 96305: me, 96306: other };
    const lives = orders.map((o) => ({
      o, life: poLifecycle({ order: o, today, vdoc: 'ok', approval: approvals[o.number] || null, isMe: (name) => samePerson(name, 'John DOE') }),
    }));
    const rows = (covering) => lives.map(({ o, life }) => ({ mine: ownOrCovered(o, covering, null), show: showOf(life) }));
    assert.deepEqual(badgeCounts(rows([]), { approvalsKnown: true }), { receipts: 1, approvals: 2 });
    // Purchase orders' quick filters say the same: 'due' among the user's, 'you'.
    assert.equal(lives.filter(({ o, life }) => o.mine && filtersOf(life).has('due')).length, 1);
    assert.equal(lives.filter(({ life }) => filtersOf(life).has('you')).length, 2);
    // Covering for a colleague: their POs count as the user's.
    assert.deepEqual(badgeCounts(rows(['asmith']), { approvalsKnown: true }), { receipts: 2, approvals: 2 });
    // Until VDoc said, nobody knows whose turn it is.
    assert.deepEqual(badgeCounts(rows([])), { receipts: 1, approvals: null });
    assert.deepEqual(badgeCounts([]), { receipts: 0, approvals: null });
  });

  it('keeps the texts in the user\'s language, and only a state it can read', () => {
    const s = counted();
    assert.deepEqual([s.deadline, s.receipts, s.approvals, s.soon], ['2026-12-31', 3, 1, 10]);
    assert.deepEqual(s.texts, {
      title: 'PO Boost — 3 receipts due by 31 Dec · 1 PO waiting for you', notifyTitle: 'Receipts to do', notify: '3 receipts due by 31 Dec', open: 'Open PO Boost', asOf: 'as of 3 Dec',
    });
    assert.equal(counted({ receipts: 0, approvals: 2 }).texts.title, 'PO Boost — 2 POs waiting for you');
    assert.deepEqual([counted({ receipts: 0, approvals: null }).texts.title, counted({ receipts: 0, approvals: null }).texts.notify], ['', '']);
    setLanguage('fr');
    try {
      assert.deepEqual(counted({ receipts: 1 }).texts, {
        title: 'PO Boost — 1 réception à faire d’ici le 31 déc. · 1 commande vous attend', notifyTitle: 'Réceptions à faire', notify: '1 réception à faire d’ici le 31 déc.',
        open: 'Ouvrir PO Boost', asOf: 'situation au 3 déc.',
      });
      assert.equal(counted({ approvals: 2 }).texts.title, 'PO Boost — 3 réceptions à faire d’ici le 31 déc. · 2 commandes vous attendent');
    } finally {
      setLanguage('en');
    }
    for (const bad of [null, [], { ...s, v: 2 }, { ...s, receipts: -1 }, { ...s, approvals: 1.5 }, { ...s, deadline: '2026-12-32' }, { ...s, month: '2026-13' }, { ...s, at: 0 }, { ...s, texts: null }]) {
      assert.equal(readBadgeState(bad), null, JSON.stringify(bad));
    }
    assert.deepEqual(readBadgeState({ ...s, soon: 99, texts: { title: 7 } }), { ...s, soon: 10, texts: { title: '', notifyTitle: '', notify: '', open: '', asOf: '' } });
    // The reminder opens Purchase orders → Active, receipt due; background.js reads the settings PO Boost keeps.
    assert.deepEqual([DUE_HREF, SETTINGS_KEY], [hrefOf('orders', { stage: 'active', filter: 'due' }), KEYS.settings]);
  });

  it('is written again only when something changed, or once an hour', () => {
    const s = counted();
    assert.equal(sameBadge(s, counted({}, s.at + 10 * 60e3)), true, 'the same ten minutes later');
    const late = counted({}, at('2026-12-03', '23:50'));
    assert.equal(sameBadge(late, counted({}, at('2026-12-04', '00:10'))), true, 'the same past midnight: "as of" left aside');
    assert.equal(sameBadge(s, counted({}, s.at + HOUR)), false, 'an hour later: said current again');
    assert.equal(sameBadge(s, counted({ receipts: 2 }, s.at + 60e3)), false);
    assert.equal(sameBadge(s, counted({ approvals: null }, s.at + 60e3)), false);
    assert.equal(sameBadge(null, s), false);
  });
});

describe('icon badge: what the icon shows', () => {
  it('the number to act on, blue, then orange in the last days before the receipts are due (as the receipts turn orange), and past it', () => {
    const s = counted();
    const view = badgeView(s, {}, at('2026-12-03', '12:00'));
    assert.deepEqual(view, { text: '4', color: BADGE_COLORS.calm, title: 'PO Boost — 3 receipts due by 31 Dec · 1 PO waiting for you', until: at('2026-12-04') });
    // Fewer than 10 days left (alertDaysOf().soon): orange from 23 Dec, 9 days left counting the 31st.
    assert.equal(badgeView(counted({}, at('2026-12-22', '08:00')), {}, at('2026-12-22', '09:00')).color, BADGE_COLORS.calm);
    assert.equal(badgeView(counted({}, at('2026-12-23', '08:00')), {}, at('2026-12-23', '09:00')).color, BADGE_COLORS.soon);
    assert.equal(badgeView(counted({}, at('2027-01-01', '08:00')), {}, at('2027-01-01', '09:00')).color, BADGE_COLORS.soon, 'past due');
    // Only POs waiting for the user: blue whatever the day.
    assert.deepEqual(badgeView(counted({ receipts: 0, approvals: 2 }, at('2026-12-30')), {}, at('2026-12-30', '10:00')).text, '2');
    assert.equal(badgeView(counted({ receipts: 0, approvals: 2 }, at('2026-12-30')), {}, at('2026-12-30', '10:00')).color, BADGE_COLORS.calm);
    assert.equal(badgeView(counted({ receipts: 120, approvals: 0 }), {}, at('2026-12-03', '12:00')).text, '99+');
  });

  it('nothing without counts, with them turned off, or once too old; "as of" their day after a day', () => {
    const s = counted();
    for (const [state, settings] of [[null, {}], [counted({ receipts: 0, approvals: 0 }), {}], [counted({ receipts: 0, approvals: null }), {}], [s, { iconCounts: false }]]) {
      assert.deepEqual(badgeView(state, settings, at('2026-12-03', '12:00')), { text: '', color: BADGE_COLORS.calm, title: '', until: null });
    }
    assert.deepEqual([iconCountsOn({}), iconCountsOn({ iconCounts: true }), iconCountsOn({ iconCounts: false })], [true, true, false]);
    const later = badgeView(s, {}, at('2026-12-04', '11:00'));
    assert.deepEqual([later.text, later.title, later.until], ['4', 'PO Boost — 3 receipts due by 31 Dec · 1 PO waiting for you (as of 3 Dec)', at('2026-12-05')]);
    // Turning "as of" when a day old (10:00 on 4 Dec), before the next day.
    assert.equal(badgeView(s, {}, at('2026-12-04', '08:00')).until, s.at + DAY + 1);
    assert.equal(badgeView(s, {}, at('2026-12-06', '09:00')).text, '4');
    assert.equal(badgeView(s, {}, at('2026-12-06', '09:00')).until, s.at + 3 * DAY + 1);
    assert.equal(badgeView(s, {}, at('2026-12-06', '10:01')).text, '', '3 days old');
  });
});

describe('icon badge: the month-end reminder', () => {
  // With the browser's permission to notify (NOTIFY_PERMISSION), unless said otherwise.
  const reminderPlan = (now, settings, state, options = {}) => planOf(now, settings, state, { allowed: true, ...options });
  const on = (r = {}) => ({ receiptReminder: { on: true, days: 2, time: '09:00', ...r } });

  it('off by default, and never in the demo', () => {
    assert.deepEqual(reminderOf({}), { ...REMINDER_DEFAULTS });
    assert.deepEqual(reminderOf({ receiptReminder: { on: 'yes', days: 9, time: '25:00' } }), { on: false, days: 2, time: '09:00' });
    assert.deepEqual(reminderOf(on({ days: 5, time: '07:30' })), { on: true, days: 5, time: '07:30' });
    const off = { notify: false, title: '', message: '', button: '', checked: '', next: null };
    assert.deepEqual(reminderPlan(at('2026-12-30', '09:00'), {}, counted()), off);
    assert.deepEqual(reminderPlan(at('2026-12-30', '09:00'), on(), counted(), { demo: true }), off);
  });

  it('never without the browser\'s permission to notify: set on, shown off and said, nothing planned', () => {
    const off = { notify: false, title: '', message: '', button: '', checked: '', next: null };
    const due = counted({}, at('2026-12-29', '08:00'));
    assert.equal(planOf(at('2026-12-30', '09:00'), on(), due, { allowed: true }).notify, true);
    assert.deepEqual(planOf(at('2026-12-30', '09:00'), on(), due), off, 'not said: as refused');
    assert.deepEqual(planOf(at('2026-12-30', '09:00'), on(), due, { allowed: false }), off);
    assert.deepEqual(reminderShown(on(), true), { on: true, days: 2, time: '09:00', lost: false });
    assert.deepEqual(reminderShown(on(), false), { on: false, days: 2, time: '09:00', lost: true }, 'removed since in the browser');
    assert.deepEqual(reminderShown({}, false), { on: false, days: 2, time: '09:00', lost: false });
    assert.deepEqual(reminderShown({}, true), { on: false, days: 2, time: '09:00', lost: false }, 'granted, not set on: off');
  });

  it('at its time, from so many days before the receipts are due until that day, once a day, while some are still to do', () => {
    const s = counted({}, at('2026-12-28', '18:00'));
    // Early in the month: nothing until the first day, 2 days before the 31st.
    assert.deepEqual(reminderPlan(at('2026-12-03', '08:00'), on(), counted()), { notify: false, title: '', message: '', button: '', checked: '', next: at('2026-12-29', '09:00') });
    // The day before it: looked at (once), not said.
    const before = reminderPlan(at('2026-12-28', '09:00'), on(), counted({}, at('2026-12-27')));
    assert.deepEqual([before.notify, before.checked, before.next], [false, '2026-12-28', at('2026-12-29', '09:00')]);
    // Its time has not come yet that day.
    assert.deepEqual([reminderPlan(at('2026-12-29', '08:59'), on(), s).notify, reminderPlan(at('2026-12-29', '08:59'), on(), s).next], [false, at('2026-12-29', '09:00')]);
    const first = reminderPlan(at('2026-12-29', '09:00'), on(), s);
    assert.deepEqual(first, {
      notify: true, title: 'Receipts to do', message: '3 receipts due by 31 Dec', button: 'Open PO Boost', checked: '2026-12-29', next: at('2026-12-30', '09:00'),
    });
    // Once a day: the same day again, nothing.
    const again = reminderPlan(at('2026-12-29', '15:00'), on(), counted({ receipts: 4 }, at('2026-12-29', '14:00')), { checkedOn: '2026-12-29' });
    assert.deepEqual([again.notify, again.checked, again.next], [false, '', at('2026-12-30', '09:00')]);
    // On the day itself, still; a time missed (the computer asleep, the browser closed) comes once it is open again.
    assert.equal(reminderPlan(at('2026-12-31', '13:20'), on(), s, { checkedOn: '2026-12-30' }).notify, true);
    // Past it: nothing, looked at each day until PO Boost counts the next month.
    const past = reminderPlan(at('2027-01-01', '09:00'), on(), s, { checkedOn: '2026-12-31' });
    assert.deepEqual([past.notify, past.next], [false, at('2027-01-02', '09:00')]);
    // Nothing left to do, or nothing counted.
    assert.equal(reminderPlan(at('2026-12-30', '09:00'), on(), counted({ receipts: 0, approvals: 3 }, at('2026-12-29'))).notify, false);
    assert.equal(reminderPlan(at('2026-12-30', '09:00'), on(), null).notify, false);
    // From 5 days before, at 07:30.
    assert.equal(reminderPlan(at('2026-12-03'), on({ days: 5, time: '07:30' }), counted()).next, at('2026-12-26', '07:30'));
    assert.equal(reminderPlan(at('2026-12-26', '07:30'), on({ days: 5, time: '07:30' }), s).notify, true);
  });

  it('says "as of" counts older than a day, and nothing from counts older than 3 days', () => {
    const asOf = reminderPlan(at('2026-12-30', '09:00'), on(), counted({}, at('2026-12-28', '18:00')));
    assert.deepEqual([asOf.notify, asOf.message], [true, '3 receipts due by 31 Dec (as of 28 Dec)']);
    const old = reminderPlan(at('2026-12-31', '09:00'), on(), counted({}, at('2026-12-27', '18:00')));
    assert.deepEqual([old.notify, old.checked, old.next], [false, '2026-12-31', at('2027-01-01', '09:00')]);
  });
});
