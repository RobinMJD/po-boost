// The rest of the user's own choices in a backup (1.96): the settings of Settings & help the interface (lib/backup.js) does not
// hold, the connected services turned off, and what the pages remember (their filters, the amounts hidden, the menu). Each value
// is read strictly; one this PO Boost does not know is left out, never a damaged file. Pure functions.
import { RECEIPT_DEFAULTS, ownValueOf, withOwnValue } from './org-defaults.js';
import { validAlertDays } from './receipt-months.js';
import { REMINDER_DAYS, validTime } from './badge.js';
import { SCOPES, DORMANT_MONTHS } from './insights.js';
import { OFF_KEY, offOf } from './service-state.js';

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const mapOf = (v) => (isMap(v) ? v : {});
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const bool = (v) => (typeof v === 'boolean' ? v : null);
const among = (list) => (v) => (list.includes(v) ? v : null);
const within = (min, max) => (v) => (Number.isInteger(v) && v >= min && v <= max ? v : null);

export const CSV_SEPARATORS = Object.freeze(['auto', 'semicolon', 'comma', 'tab']);

const plain = (key, valid) => ({ valid, get: (s) => valid(s[key]), set: (s, v) => ({ ...s, [key]: v }) });
const finance = (key, valid) => ({ valid, get: (s) => valid(mapOf(s.finance)[key]), set: (s, v) => ({ ...s, finance: { ...mapOf(s.finance), [key]: v } }) });
// The user's own value, never the organization's default nor PO Boost's (lib/org-defaults.js).
const own = (name) => ({ valid: within(RECEIPT_DEFAULTS[name].min, RECEIPT_DEFAULTS[name].max), get: (s) => ownValueOf(s, name), set: (s, v) => ({ ...s, ...withOwnValue(s, name, v) }) });

// The file's name of each setting: how it is read here, checked and written.
export const OTHER_SETTINGS = Object.freeze({
  csvSeparator: plain('csvSeparator', among(CSV_SEPARATORS)),
  receiptReminder: plain('receiptReminder', (v) => (isMap(v) && typeof v.on === 'boolean' && REMINDER_DAYS.includes(v.days) && validTime(v.time) ? { on: v.on, days: v.days, time: v.time } : null)),
  receiptAlertDays: plain('receiptAlertDays', (v) => (isMap(v) && validAlertDays(v) ? { prepare: v.prepare, soon: v.soon, urgent: v.urgent } : null)),
  suggestRenewals: plain('renewSuggest', bool),
  iconCounts: plain('iconCounts', bool),
  fiscalYearStart: own('fyStart'),
  yearEndDay: own('yearEndDay'),
  validationDay: own('validationDay'),
  thousands: finance('thousands', bool),
  financeScope: finance('scope', among(SCOPES)),
  budgetAlert: finance('alertPct', within(50, 100)),
  dormantMonths: finance('dormantMonths', within(DORMANT_MONTHS.min, DORMANT_MONTHS.max)),
});

const settingsOut = (settings) => {
  const s = mapOf(settings);
  return Object.fromEntries(Object.entries(OTHER_SETTINGS).map(([name, x]) => [name, x.get(s)]).filter(([, v]) => v != null));
};

// What the pages remember, as the page gives it (lib/prefs-memory.js allPrefs, the money mask, the menu): { hideAmounts,
// menu, choices }, read strictly.
const MAX_CHOICES = 200;
const MAX_CHOICE = 2000;
export function pageOf(value) {
  const v = mapOf(value);
  const choices = {};
  for (const [key, x] of Object.entries(mapOf(v.choices)).slice(0, MAX_CHOICES)) {
    if (/^[\w.:-]{1,100}$/.test(key) && !Object.hasOwn(Object.prototype, key) && x != null && JSON.stringify(x).length <= MAX_CHOICE) choices[key] = x;
  }
  return { hideAmounts: v.hideAmounts === true, menu: ['collapsed', 'expanded'].includes(v.menu) ? v.menu : null, choices };
}

// The sections of the file. `page`: pageOf()'s, null when the caller has none.
export function choicesOut(stored, page = null) {
  const other = settingsOut(stored.settings);
  const off = offOf(stored[OFF_KEY]);
  const p = pageOf(page);
  const out = { ...(p.hideAmounts ? { hideAmounts: true } : {}), ...(p.menu ? { menu: p.menu } : {}), ...(Object.keys(p.choices).length ? { choices: p.choices } : {}) };
  return {
    ...(Object.keys(other).length ? { otherSettings: other } : {}),
    ...(off.length ? { servicesOff: off } : {}),
    ...(Object.keys(out).length ? { pageChoices: out } : {}),
  };
}

export function readChoices(file) {
  const raw = mapOf(file?.otherSettings);
  const settings = {};
  for (const [name, x] of Object.entries(OTHER_SETTINGS)) {
    const v = Object.hasOwn(raw, name) ? x.valid(raw[name]) : null;
    if (v != null) settings[name] = v;
  }
  return { settings, servicesOff: offOf(file?.servicesOff), page: pageOf(file?.pageChoices) };
}

// What `choices` would change here: null for nothing, else { settings, servicesOff, page, replaces }: only what differs.
// `replaces`: one of them was chosen here, with another value. What a page remembers here is never replaced.
export function planChoices(choices, current, page = null) {
  if (!choices) return null;
  const here = settingsOut(current.settings);
  const mine = pageOf(page);
  const settings = Object.fromEntries(Object.entries(choices.settings).filter(([name, v]) => !same(v, here[name] ?? null)));
  const off = offOf(current[OFF_KEY]);
  const servicesOff = choices.servicesOff.some((id) => !off.includes(id)) ? choices.servicesOff : null;
  const out = {
    ...(choices.page.hideAmounts && !mine.hideAmounts ? { hideAmounts: true } : {}),
    ...(choices.page.menu && choices.page.menu !== (mine.menu || 'expanded') ? { menu: choices.page.menu } : {}),
    choices: Object.fromEntries(Object.entries(choices.page.choices).filter(([key]) => !Object.hasOwn(mine.choices, key))),
  };
  const count = Object.keys(settings).length + (servicesOff ? 1 : 0) + (out.hideAmounts ? 1 : 0) + (out.menu ? 1 : 0) + Object.keys(out.choices).length;
  if (!count) return null;
  return { settings, servicesOff, page: out, replaces: Object.keys(settings).some((name) => name in here) || !!(out.menu && mine.menu) };
}

// `settings` with those of a plan; the services turned off here stay off.
export const withChoices = (settings, plan) => Object.entries(plan.settings).reduce((s, [name, v]) => OTHER_SETTINGS[name].set(s, v), mapOf(settings));
export const withServicesOff = (current, plan) => (plan.servicesOff ? offOf([...new Set([...offOf(current), ...plan.servicesOff])]) : offOf(current));
