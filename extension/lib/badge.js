// PO Boost's icon and the month-end reminder (1.66). The app counts what Home counts (views/home.js): the user's POs (their
// own, those covered for or managed, lib/cover.js) whose receipt is due (lib/lifecycle.js showOf 'due': this month's to
// do, last month's missing), and the POs waiting for the user in VDoc ('you'); it keeps them in this browser (BADGE_KEY)
// with the texts to say, already in the user's language. background.js shows them on the icon, and reminds from them at
// the time chosen, before the month's receipts are due. Nothing is sent anywhere; never in the demo.
//   { v: 1, at, company, month, deadline, receipts, approvals, soon, texts: { title, notifyTitle, notify, open, asOf } }
//   at         when counted (ms); counted again at least every BADGE_REFRESH_MS while connected
//   deadline   the day `month`'s receipts are due (lib/receipt-months.js receiptDueDay)
//   approvals  null when VDoc did not say
//   soon       fewer days left than this before the deadline: orange, as the app's receipts (alertDaysOf().soon)
// Pure: what to keep, show and remind, from what the app and the settings say (background.js imports it: nothing here
// may need a page).
import { daysLeftUntil } from './receipt-months.js';
import { todayIso } from './format.js';

export const BADGE_KEY = 'badgeState';
// The day the reminder was last looked at, at its time (background.js): once a day at most.
export const REMINDED_KEY = 'badgeReminded';
// lib/store.js KEYS.settings: background.js reads the settings without lib/store.js.
export const SETTINGS_KEY = 'settings';
export const REMINDER_ALARM = 'po-boost-reminder';
export const BADGE_ALARM = 'po-boost-badge';
export const NOTIFICATION_ID = 'po-boost-reminder';
// Where the reminder opens PO Boost: Purchase orders → Active, receipt due (lib/features.js hrefOf).
export const DUE_HREF = '#orders?stage=active&filter=due';
const HOUR = 3600e3;
const DAY = 24 * HOUR;
export const BADGE_REFRESH_MS = HOUR;
// Counts older than AS_OF_MS are said "as of" their day; older than BADGE_STALE_MS, neither shown nor reminded.
export const AS_OF_MS = DAY;
export const BADGE_STALE_MS = 3 * DAY;
export const BADGE_COLORS = Object.freeze({ soon: '#c2410c', calm: '#2563eb' });
export const REMINDER_DAYS = Object.freeze([1, 2, 3, 4, 5]);
export const REMINDER_DEFAULTS = Object.freeze({ on: false, days: 2, time: '09:00' });
const SOON = 10;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const YM = /^\d{4}-(0[1-9]|1[0-2])$/;
const ISO_DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TEXTS = ['title', 'notifyTitle', 'notify', 'open', 'asOf'];

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const count = (n) => Number.isInteger(n) && n >= 0 && n <= 100000;
export const validTime = (v) => typeof v === 'string' && TIME.test(v);

// The counts on the icon (Settings & help → Receipts, on by default).
export const iconCountsOn = (settings) => settings?.iconCounts !== false;

// The reminder as set (Settings & help → Receipts, settings.receiptReminder; off by default): { on, days (1 to 5 before
// the deadline), time ('HH:MM', this computer's) }, each wrong or missing part its default.
export function reminderOf(settings) {
  const r = isMap(settings?.receiptReminder) ? settings.receiptReminder : {};
  return {
    on: r.on === true,
    days: REMINDER_DAYS.includes(r.days) ? r.days : REMINDER_DEFAULTS.days,
    time: validTime(r.time) ? r.time : REMINDER_DEFAULTS.time,
  };
}

// The reminder's notifications need the browser's permission, optional (1.66: required, it would have turned PO Boost off
// on update until each user accepted it): asked as the reminder is turned on (Settings & help), let go when it is turned
// off. The counts on the icon need none.
export const NOTIFY_PERMISSION = Object.freeze({ permissions: Object.freeze(['notifications']) });
// The reminder as shown in Settings & help, with the permission (`granted`) or not: on only with it; `lost` when it is
// set on but the permission was removed since (in the browser's settings): said, and shown off.
export function reminderShown(settings, granted) {
  const r = reminderOf(settings);
  return { ...r, on: r.on && granted === true, lost: r.on && granted !== true };
}

// Home's counts (views/home.js) from `rows` [{ mine, show }]: `show` the groups of a PO's lifecycle (lib/lifecycle.js
// showOf), `mine` whether it is the user's own, covered for or managed. Receipts: the user's with a receipt due; approvals:
// those waiting for the user (VDoc says it only of POs the user takes part in), null until VDoc said (`approvalsKnown`).
export function badgeCounts(rows, { approvalsKnown = false } = {}) {
  let receipts = 0;
  let approvals = 0;
  for (const { mine, show } of rows || []) {
    if (mine && show?.has('due')) receipts += 1;
    if (show?.has('you')) approvals += 1;
  }
  return { receipts, approvals: approvalsKnown ? approvals : null };
}

// The texts background.js says, in the app's language: `t`, `tn` (lib/i18n.js), `day` (an ISO day as "31 Dec").
export function badgeTexts({ receipts = 0, approvals = null, deadline, at = Date.now() }, { t, tn, day }) {
  const due = receipts ? tn('ib.receipts', receipts, { date: day(deadline) }) : '';
  const what = [due, approvals ? tn('ib.approvals', approvals) : ''].filter(Boolean).join(' · ');
  return {
    title: what ? t('ib.title', { what }) : '', notifyTitle: t('ib.notifyTitle'), notify: due, open: t('ib.open'), asOf: t('ib.asOf', { date: day(todayIso(new Date(at))) }),
  };
}

// The state the app keeps (BADGE_KEY), read strictly: null when anything is wrong.
export function readBadgeState(v) {
  if (!isMap(v) || v.v !== 1 || !(Number(v.at) > 0) || !count(v.receipts) || !(v.approvals === null || count(v.approvals))) return null;
  if (!ISO_DAY.test(String(v.deadline)) || !YM.test(String(v.month)) || !isMap(v.texts)) return null;
  const texts = {};
  for (const k of TEXTS) texts[k] = typeof v.texts[k] === 'string' ? v.texts[k].slice(0, 300) : '';
  return {
    v: 1, at: Number(v.at), company: typeof v.company === 'string' ? v.company.slice(0, 1100) : '', month: v.month, deadline: v.deadline,
    receipts: v.receipts, approvals: v.approvals, soon: Number.isInteger(v.soon) && v.soon >= 2 && v.soon <= 31 ? v.soon : SOON, texts,
  };
}

// The state to keep from what the app counted (`counts`: badgeCounts) and said (`texts`: badgeTexts).
export const badgeState = ({ receipts, approvals, company = '', month, deadline, soon = SOON, texts, at = Date.now() }) => readBadgeState({
  v: 1, at, company, month, deadline, receipts, approvals, soon, texts,
});

// Whether `next` says what `kept` says, and `kept` is recent enough not to be written again (the app writes only then).
export function sameBadge(kept, next) {
  if (!kept || !next || next.at - kept.at >= BADGE_REFRESH_MS || next.at < kept.at) return false;
  const strip = (s) => JSON.stringify({ ...s, at: 0, texts: { ...s.texts, asOf: '' } });
  return strip(kept) === strip(next);
}

// The day after `now`'s, at its start (this computer's time).
function nextDayStart(now) {
  const d = new Date(now);
  d.setHours(24, 0, 0, 0);
  return d.getTime();
}

// What the icon shows at `now`: how many POs to act on (receipts due and POs waiting for the user), orange once fewer
// than `soon` days are left before the receipts are due (or past it) while some are, blue otherwise; the texts as its
// tooltip, "as of" their day once older than AS_OF_MS. Nothing (text '') without any, with the counts turned off, or
// older than BADGE_STALE_MS. `until`: when it may change by itself (the next day, the counts turning "as of" or too old),
// null when nothing shows.
export function badgeView(state, settings, now = Date.now()) {
  const none = { text: '', color: BADGE_COLORS.calm, title: '', until: null };
  const s = readBadgeState(state);
  if (!s || !iconCountsOn(settings) || now - s.at > BADGE_STALE_MS) return none;
  const total = s.receipts + (s.approvals || 0);
  if (!total || !s.texts.title) return none;
  const left = daysLeftUntil(todayIso(new Date(now)), s.deadline);
  const asOf = now - s.at > AS_OF_MS && !!s.texts.asOf;
  return {
    text: total > 99 ? '99+' : String(total),
    color: s.receipts > 0 && left < s.soon ? BADGE_COLORS.soon : BADGE_COLORS.calm,
    title: asOf ? `${s.texts.title} (${s.texts.asOf})` : s.texts.title,
    until: Math.min(nextDayStart(now), ...[s.at + AS_OF_MS + 1, s.at + BADGE_STALE_MS + 1].filter((at) => at > now)),
  };
}

// `day` (ISO) at `time` ('HH:MM'), this computer's time.
function slotOf(day, time) {
  const [y, m, d] = day.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, 0, 0).getTime();
}
function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  return todayIso(new Date(y, m - 1, d + n));
}

// The reminder at `now` (settings.receiptReminder, off by default): at its time, from `days` days before the month's
// receipts are due until that day, once a day, while PO Boost's counts (BADGE_STALE_MS old at most) say some are still to
// do; never in the demo, nor without the permission to notify (`allowed`, NOTIFY_PERMISSION). `checkedOn`: the day it
// was last looked at, at its time (background.js keeps it). Returns
// { notify, title, message, button: what to show now; checked: the day to keep as looked at ('' when not looked at now);
// next: when to look next (ms), null when off }. A time passed while the browser was closed (or set just now) is looked
// at once, at once.
export function reminderPlan(now, settings, state, { checkedOn = '', demo = false, allowed = false } = {}) {
  const r = reminderOf(settings);
  const out = { notify: false, title: '', message: '', button: '', checked: '', next: null };
  if (!r.on || demo || allowed !== true) return out;
  const today = todayIso(new Date(now));
  const s = readBadgeState(state);
  const look = checkedOn !== today && now >= slotOf(today, r.time);
  if (look) {
    out.checked = today;
    const left = s ? daysLeftUntil(today, s.deadline) : 0;
    if (s && s.receipts > 0 && s.texts.notify && now - s.at <= BADGE_STALE_MS && left >= 1 && left <= r.days + 1) {
      const asOf = now - s.at > AS_OF_MS && s.texts.asOf ? ` (${s.texts.asOf})` : '';
      Object.assign(out, { notify: true, title: s.texts.notifyTitle, message: `${s.texts.notify}${asOf}`, button: s.texts.open });
    }
  }
  // The next day to look: today's time still to come, else tomorrow's; the first day of the reminders when it is later.
  let day = look || checkedOn === today || now >= slotOf(today, r.time) ? addDays(today, 1) : today;
  const first = s ? addDays(s.deadline, -r.days) : '';
  if (first > day) day = first;
  out.next = slotOf(day, r.time);
  return out;
}
