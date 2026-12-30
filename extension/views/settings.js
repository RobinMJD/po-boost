import { h, icon, clear, keepFocus } from '../ui/dom.js';
import { pickList } from '../ui/list-field.js';
import { listReadsCard } from '../ui/list-reads.js';
import { profileSyncCard } from '../ui/profile-sync.js';
import { contentOf } from '../lib/guide.js';
import { toast, confirmDialog, busyClick, toClipboard } from '../ui/components.js';
import { exportBackupDialog, fileChooser, importFromFile } from '../ui/transfer.js';
import { t, tn, getLanguage, errorText } from '../lib/i18n.js';
import { buildBackup, exportFileName } from '../lib/backup.js';
import * as store from '../lib/store.js';
import { TalentiaClient } from '../lib/talentia/client.js';
import { EngdeSession } from '../lib/talentia/engde.js';
import { isMine, Phase, UNSAFE_TO_RESEND } from '../lib/talentia/service.js';
import { tagsCard } from '../ui/marks.js';
import { exportMarks } from '../lib/marks.js';
import { collectAccess } from '../lib/backup-access.js';
import { CSV_SEPARATORS } from '../lib/backup-settings.js';
import { pageNow } from '../ui/page-choices.js';
import { linkPolicy, letGoUnused } from '../ui/org-links.js';
import { foldText } from '../lib/list-search.js';
import { INSECURE } from '../org.js';
import { GROUPS, FEATURES, ESSENTIALS, OPT_INS, viewOf, featuresOff, featuresOn, withFeature, isOn, pageOn, pageOf, hrefOf } from '../lib/features.js';
import { paymentsReady } from '../ui/payments.js';
import { financeOf, SCOPES, FINANCE_DEFAULTS, DORMANT_MONTHS } from '../lib/insights.js';
import {
  validationDayOf, dayOfMonthText, alertDaysOf, validAlertDays, ALERT_DAYS, ALERT_LEVELS, yearEndDayOf, fyLastMonth,
  receiptDueDay, monthEnd, validationDate,
} from '../lib/receipt-months.js';
import { createModeOf, DEFAULT_CREATE_MODE } from '../lib/wizard.js';
import { receiptDueOf } from '../ui/lifecycle.js';
import { whatsNewSection } from '../ui/whats-new.js';
import { todayIso, dateFormat, localeOf } from '../lib/format.js';
import { notesMapOf } from '../lib/po-notes.js';
import { followupsOf } from '../lib/followups.js';
import { RENEW_BEFORE_DAYS, RENEW_AFTER_DAYS, RENEW_USED } from '../lib/renew.js';
import { exportOrgSettings, formatOrgSettings, isTalentiaCloud, isVdocCloud } from '../lib/org-config.js';
import { openSetup, orgRows, companionRows } from './setup.js';
import { linksBlock } from '../ui/org-updates.js';
import { orgStatusCard } from '../ui/org-notice.js';
import { downloadBlob } from '../ui/exports.js';
import { MARKS_KEY } from '../lib/talentia/session-mark.js';
import { iconCountsOn, reminderOf, reminderShown, validTime, REMINDER_DAYS, REMINDER_DEFAULTS, NOTIFY_PERMISSION } from '../lib/badge.js';
import { ROLES, DEFAULT_ROLE, roleOf } from '../lib/roles.js';
import { forget } from '../lib/prefs-memory.js';
import { withOwnValue, ownValueOf, orgDefaultOf, defaultOf } from '../lib/org-defaults.js';
import { companiesCard } from '../ui/companies.js';
import { servicesCard } from '../ui/services.js';
import { serviceConnection } from '../ui/service-actions.js';
import { servicesWith } from '../ui/companion.js';
import { serviceName } from '../lib/services.js';
import { SETTINGS_TAB_ORDER, OLD_SETTINGS_TABS as OLD_TABS } from '../lib/tab-order.js';
import { SYNC_KEYS } from '../lib/profile-sync-data.js';

// Settings & help, in tabs (the address keeps the one shown: #settings?tab=data), each setting in one of them (1.60;
// 1.74: by what it is about), in the order they are used (1.83: those set once, at setup, after those changed now and
// then): You (language, role, start page, how a new PO starts, the demo), Purchase orders (lists, renewals, tags),
// Receipts (deadlines, the icon and reminder, receipt plans), Finance (while a Finance page shows), Pages & features,
// Organization (the Talentia connection, the organization's settings and their sources, companies, services), Data &
// backups, Help. Each choice says its default, and each card with settings goes back to its defaults in one click. A
// search box finds a setting in any tab.
const TAB_ICONS = Object.freeze({ you: 'user', orders: 'list', receipts: 'truck', finance: 'pieChart', features: 'grid', org: 'building', data: 'save', help: 'info' });
const TABS = Object.freeze(SETTINGS_TAB_ORDER.map((id) => [id, TAB_ICONS[id]]));
const DEFAULT_TAB = 'you';
// Finance: while a Finance page shows (1.66: supplier pages and department scorecards too, which use its preferences).
const tabsOn = (settings) => TABS.filter(([id]) => id !== 'finance' || ['overview', 'analysis', 'suppliers', 'departments', 'budgets', 'reports'].some((f) => isOn(settings, f)));

// The browser and its version for the diagnostics report (not the whole user-agent string).
function browserOf() {
  const brands = navigator.userAgentData?.brands || [];
  const b = brands.find((x) => /Edge|Chrome/.test(x.brand)) || brands.find((x) => !/brand/i.test(x.brand));
  return b ? `${b.brand} ${b.version}` : '';
}

export function renderSettings(ctx, root) {
  const service = ctx.service;
  const params = ctx.routeParams || new URLSearchParams();
  const asked = OLD_TABS[params.get('tab')] || params.get('tab');
  let tab = tabsOn(ctx.settings).some(([id]) => id === asked) ? asked : DEFAULT_TAB;
  // An old tab's address (1.74): the new one's, in place.
  if (asked !== params.get('tab') && tab === asked) history.replaceState(null, '', hrefOf('settings', tab === DEFAULT_TAB ? null : { tab }));
  const connCard = h('div', { class: 'card st-card', 'data-testid': 'conn-card' });
  const diagList = h('ul', { class: 'diag-list', 'data-testid': 'diag-list' });
  let report = null;
  // A choice that is the default says so.
  const dflt = (label, isDefault) => (isDefault ? t('st.default', { label }) : label);
  const monthName = (m) => dateFormat(localeOf(getLanguage()), { month: 'long' }).format(new Date(2026, m - 1, 1));

  // A list saved as soon as one is chosen: `save(value)`, one change at a time (busyChange); `choices`: [value, label].
  const settingList = (id, testId, choices, value, save, attrs = {}) => {
    const change = busyChange((e) => save(e.target.value));
    const list = pickList({
      id, testId, value, attrs, options: choices.map(([v, label]) => ({ value: String(v), label })),
      onChange: (v) => change({ target: { value: v, setAttribute: (k, x) => list.field.setAttribute(k, x) } }),
    });
    return list;
  };
  const by = (id) => ({ 'aria-describedby': id });
  // Same in-place switch as the sidebar's EN/FR buttons (no reload: a sign-in in progress keeps going).
  const langList = pickList({
    id: 'pref-language', testId: 'language-select', value: getLanguage(), options: [{ value: 'en', label: 'English' }, { value: 'fr', label: 'Français' }], onChange: (v) => ctx.changeLanguage(v),
  });
  // The page PO Boost opens on, among those shown, saved at once (kept with the other settings, and in backups).
  const startList = pickList({
    id: 'pref-start', testId: 'start-page-select', attrs: by('pref-start-help'),
    onChange: async (page) => {
      if (!store.START_PAGES.includes(page)) return;
      startList.disabled = true;
      try {
        await ctx.saveSettings({ startPage: page });
        toast(t('st.startPageSaved', { page: t(pageOf(page).label) }));
      } catch (err) {
        toast(errorText(err), 'bad', 6000);
      } finally {
        startList.disabled = false;
        refresh();
      }
    },
  });
  // A start page turned off (Settings, Interface) opens Home: what the list says then.
  function drawStartPages() {
    const saved = store.startPageOf(ctx.settings);
    startList.setOptions(store.START_PAGES.filter((page) => pageOn(ctx.settings, page))
      .map((page) => ({ value: page, label: dflt(t(pageOf(page).label), page === store.DEFAULT_START_PAGE) })));
    startList.value = pageOn(ctx.settings, saved) ? saved : 'home';
  }
  drawStartPages();
  // List preferences: colleagues' POs when a list opens (the box above each list still changes it for the tab), and
  // compact rows.
  const prefBox = (id, key, label, help, after) => h('label', { class: 'pref-check' },
    h('input', {
      type: 'checkbox', checked: ctx.settings[key] === true, 'data-testid': `pref-${id}`, 'aria-describedby': `pref-${id}-help`,
      onchange: busyChange(async (e) => {
        await ctx.saveSettings({ [key]: e.target.checked });
        after?.();
        toast(t('st.saved'));
      }),
    }),
    h('span', null, h('b', null, label), h('span', { class: 'help', id: `pref-${id}-help` }, help)));
  const colleaguesBox = prefBox('colleagues', 'colleagues', t('st.colleagues'), t('st.colleaguesHelp'), () => { sessionStorage.removeItem('orders.colleagues'); forget('orders.scope'); });
  // Renewals (1.63): suggested or not (on by default), and those hidden or postponed on a PO's page, suggested again.
  const renewChanged = () => ctx.renewEvents?.dispatchEvent(new Event('change'));
  const renewBox = h('label', { class: 'pref-check' },
    h('input', {
      type: 'checkbox', checked: ctx.renewSuggested?.() !== false, 'data-testid': 'pref-renew', 'aria-describedby': 'pref-renew-help',
      onchange: busyChange(async (e) => {
        await ctx.saveSettings({ renewSuggest: e.target.checked });
        renewChanged();
        toast(t('st.saved'));
      }),
    }),
    h('span', null, h('b', null, t('st.rn.suggest')), h('span', { class: 'help', id: 'pref-renew-help' }, t('st.rn.suggestHelp'))));
  const renewHiddenRow = h('div', { class: 'rn-hidden-row', 'data-testid': 'renew-hidden-row' });
  const drawRenewHidden = () => {
    const n = Object.keys(ctx.renewHidden || {}).length;
    renewHiddenRow.replaceChildren(...(n
      ? [h('span', { 'data-testid': 'renew-hidden-count' }, tn('st.rn.hidden', n)),
        h('button', {
          type: 'button', class: 'btn sm', 'data-testid': 'renew-unhide',
          onclick: busyClick(async () => {
            await ctx.clearRenewHidden();
            drawRenewHidden();
            toast(t('st.rn.unhidden'));
          }),
        }, icon('eye', { size: 14 }), t('st.rn.unhide'))]
      : [h('span', { class: 'muted', 'data-testid': 'renew-hidden-none' }, t('st.rn.noneHidden'))]));
  };
  ctx.renewEvents?.addEventListener('change', drawRenewHidden);
  // The day of the month finance validates the previous month's receipts on (lib/receipt-months.js): until then a missing
  // receipt is said, and one entered can still be canceled in Talentia.
  const saveOwn = (name) => async (v) => {
    await ctx.saveSettings((s) => withOwnValue(s, name, Number(v)));
    toast(t('st.saved'));
  };
  const dayChoices = (name, key) => Array.from({ length: 28 }, (_, i) => [i + 1, dflt(t(key, { n: dayOfMonthText(i + 1, getLanguage()) }), i + 1 === defaultOf(name))]);
  const validationList = settingList('pref-validation-day', 'pref-validation-day', dayChoices('validationDay', 'st.validationDayOpt'), validationDayOf(ctx.settings), saveOwn('validationDay'), by('pref-validation-day-help'));
  // The fiscal year's last month closes earlier (1.58, lib/receipt-months.js receiptDueDay): its receipts are due by this
  // day (15 by default), or its last day as any month. Named after that month (the fiscal year's start, just above).
  const yearEndList = settingList('pref-year-end', 'pref-year-end', [...dayChoices('yearEndDay', 'st.yearEndOpt'), [0, dflt(t('st.yearEndLast'), defaultOf('yearEndDay') === 0)]],
    yearEndDayOf(ctx.settings), saveOwn('yearEndDay'), by('pref-year-end-help'));
  // The organization's default of each (1.69, organization settings `receipts`, lib/org-defaults.js): said under its
  // control, with a way back to it once the user chose another.
  const orgValueText = (name, v) => (name === 'fyStart' ? monthName(v) : name === 'yearEndDay'
    ? (v === 0 ? t('st.yearEndLast') : t('st.yearEndOpt', { n: dayOfMonthText(v, getLanguage()) })) : t('st.validationDayOpt', { n: dayOfMonthText(v, getLanguage()) }));
  const orgHints = { fyStart: h('div', { class: 'help org-default', 'data-testid': 'org-default-fyStart' }),
    validationDay: h('div', { class: 'help org-default', 'data-testid': 'org-default-validationDay' }),
    yearEndDay: h('div', { class: 'help org-default', 'data-testid': 'org-default-yearEndDay' }) };
  function drawOrgHints() {
    for (const [name, el] of Object.entries(orgHints)) {
      const org = orgDefaultOf(name);
      el.hidden = org == null;
      if (orgBadges[name]) orgBadges[name].hidden = org == null || ownValueOf(ctx.settings, name) != null;
      if (org == null) {
        el.replaceChildren();
        continue;
      }
      const own = ownValueOf(ctx.settings, name);
      el.replaceChildren(icon('building', { size: 12 }), h('span', null, t('st.orgDefault', { value: orgValueText(name, org) })),
        ...(own != null ? [' · ', h('button', {
          type: 'button', class: 'link-btn', 'data-testid': `org-default-use-${name}`,
          onclick: busyClick(async () => {
            await ctx.saveSettings((s) => withOwnValue(s, name, null));
            refresh();
            toast(t('st.saved'));
          }),
        }, t('st.useOrgDefault'))] : []));
    }
  }
  const yearEndLabel = h('label', { for: 'pref-year-end' });
  const drawYearEnd = () => {
    const { fyStart } = financeOf(ctx.settings);
    yearEndList.value = String(yearEndDayOf(ctx.settings));
    yearEndLabel.textContent = t('st.yearEnd', { month: monthName(fyLastMonth(fyStart)) });
  };
  drawYearEnd();
  // When this month's receipt turns yellow, orange, then red (1.57, lib/receipt-months.js alertLevel): fewer than so many
  // days left in the month. Saved once all three make sense (a wrong one is said, and kept to be corrected).
  const ALERT_TONES = { prepare: 'caution', soon: 'warn', urgent: 'bad' };
  const alertInputs = {};
  const alertError = h('div', { class: 'error', role: 'alert', 'data-testid': 'pref-remind-error', hidden: true });
  const alertValues = () => Object.fromEntries(Object.keys(alertInputs).map((k) => [k, Number(alertInputs[k].value)]));
  const sameDays = (a, b) => ALERT_LEVELS.slice(1).every((k) => a[k] === b[k]);
  const showAlertError = (on) => {
    alertError.hidden = !on;
    alertError.textContent = on ? t('st.alertInvalid') : '';
    for (const input of Object.values(alertInputs)) input.toggleAttribute('aria-invalid', on);
  };
  const saveAlerts = busyChange(async () => {
    const days = alertValues();
    if (sameDays(days, alertDaysOf(ctx.settings))) return;
    await ctx.saveSettings({ receiptAlertDays: sameDays(days, ALERT_DAYS) ? null : days });
    toast(t('st.saved'));
  });
  const onAlertChange = (e) => {
    const ok = validAlertDays(alertValues());
    showAlertError(!ok);
    if (ok) saveAlerts(e);
  };
  const alertRows = ALERT_LEVELS.slice(1).map((level) => {
    const input = h('input', {
      type: 'number', class: 'input alert-days', min: '2', max: '31', step: '1', inputmode: 'numeric', id: `pref-remind-${level}`,
      'data-testid': `pref-remind-${level}`, 'aria-describedby': 'pref-remind-help', onchange: onAlertChange,
    });
    alertInputs[level] = input;
    return h('label', { class: 'alert-row', 'data-level': level },
      h('span', { class: `lc-dot tone-${ALERT_TONES[level]}`, 'aria-hidden': 'true' }), h('span', null, t(`st.alert.${level}`)), input, h('span', null, t('st.alertDays')));
  });
  const drawAlerts = () => {
    const days = alertDaysOf(ctx.settings);
    if (alertError.hidden) for (const [k, input] of Object.entries(alertInputs)) input.value = String(days[k]);
  };
  drawAlerts();
  // PO Boost's icon and the month-end reminder (1.66, lib/badge.js; background.js shows them): the counts on the icon (on
  // by default), and a desktop notification before the month's receipts are due (off by default), from so many days
  // before, at a time of this computer's. Neither in the demo (said).
  const iconBox = h('label', { class: 'pref-check' },
    h('input', {
      type: 'checkbox', 'data-testid': 'pref-icon-counts', 'aria-describedby': 'pref-icon-counts-help',
      onchange: busyChange(async (e) => {
        await ctx.saveSettings({ iconCounts: e.target.checked });
        toast(t('st.saved'));
      }),
    }),
    h('span', null, h('b', null, t('st.ib.counts')), h('span', { class: 'help', id: 'pref-icon-counts-help' }, t('st.ib.countsHelp'))));
  const saveReminder = (patch) => busyChange(async (e) => {
    const next = { ...reminderOf(ctx.settings), ...patch(e.target) };
    if (JSON.stringify(next) === JSON.stringify(reminderOf(ctx.settings))) return;
    await ctx.saveSettings((s) => ({ receiptReminder: { ...reminderOf(s), ...patch(e.target) } }));
    toast(t('st.saved'));
  });
  // Its notifications need the browser's permission, optional (lib/badge.js NOTIFY_PERMISSION): asked from the click that
  // turns it on (the browser asks only then), let go when it is turned off. Refused, it stays off, said quietly; removed
  // since in the browser's settings, it shows off, said too. `notifyGranted`: null until known. The demo never asks nor lets
  // go of it (its reminder does nothing; the browser's permission is the user's own).
  const notify = { permissions: [...NOTIFY_PERMISSION.permissions] };
  let notifyGranted = ctx.demo ? true : null;
  let notifyRefused = false;
  const letNotifyGo = () => (!ctx.demo && chrome.permissions?.remove ? chrome.permissions.remove(notify).then(() => { notifyGranted = false; }, () => {}) : Promise.resolve());
  const checkNotify = () => (ctx.demo ? Promise.resolve() : (chrome.permissions?.contains ? chrome.permissions.contains(notify) : Promise.resolve(false))
    .then((ok) => { notifyGranted = ok === true; drawIconCard(); }, () => {}));
  const reminderBox = h('label', { class: 'pref-check' },
    h('input', {
      type: 'checkbox', 'data-testid': 'pref-reminder', 'aria-describedby': 'pref-reminder-help pref-reminder-note',
      onchange: busyChange(async (e) => {
        const on = e.target.checked;
        notifyRefused = false;
        if (on && !ctx.demo) {
          const ok = await (chrome.permissions?.request ? chrome.permissions.request(notify) : Promise.resolve(false)).catch(() => false);
          notifyGranted = ok === true;
          if (!notifyGranted) {
            notifyRefused = true;
            return;
          }
        }
        await ctx.saveSettings((s) => ({ receiptReminder: { ...reminderOf(s), on } }));
        if (!on) await letNotifyGo();
        toast(t('st.saved'));
      }),
    }),
    h('span', null, h('b', null, t('st.ib.remind')), h('span', { class: 'help', id: 'pref-reminder-help' }, t('st.ib.remindHelp'))));
  const reminderNote = h('div', { class: 'help ib-note', id: 'pref-reminder-note', 'data-testid': 'pref-reminder-note', hidden: true });
  const saveDays = saveReminder((el) => ({ days: Number(el.value) }));
  const reminderDays = pickList({
    id: 'pref-reminder-days', testId: 'pref-reminder-days', options: REMINDER_DAYS.map((n) => ({ value: String(n), label: dflt(tn('st.ib.daysOpt', n), n === REMINDER_DEFAULTS.days) })),
    onChange: (v) => saveDays({ target: { value: v, setAttribute: (k, x) => reminderDays.field.setAttribute(k, x) } }),
  });
  // Saved as typed, and once left (a change made while another was saved); a time cleared: the default one.
  const saveTime = saveReminder((el) => ({ time: validTime(el.value) ? el.value : REMINDER_DEFAULTS.time }));
  const reminderTime = h('input', {
    type: 'time', class: 'input', id: 'pref-reminder-time', 'data-testid': 'pref-reminder-time', required: true, onchange: saveTime, onblur: saveTime,
  });
  const reminderBlocked = h('div', { class: 'banner warn', 'data-testid': 'pref-reminder-blocked', hidden: true }, icon('alert'), h('div', { class: 'grow' }, t('st.ib.blocked')));
  const drawIconCard = () => {
    // Shown as set until the permission is known; then on only with it.
    const r = reminderShown(ctx.settings, notifyGranted ?? reminderOf(ctx.settings).on);
    iconBox.querySelector('input').checked = iconCountsOn(ctx.settings);
    reminderBox.querySelector('input').checked = r.on;
    reminderDays.value = String(r.days);
    if (document.activeElement !== reminderTime) reminderTime.value = r.time;
    reminderDays.disabled = !r.on;
    reminderTime.disabled = !r.on;
    for (const el of [iconBox.querySelector('input'), reminderBox.querySelector('input'), reminderDays.field, reminderTime]) el.removeAttribute('aria-busy');
    const why = notifyRefused ? 'refused' : r.lost ? 'lost' : '';
    reminderNote.hidden = !why;
    reminderNote.dataset.reason = why;
    reminderNote.textContent = why ? t(`st.ib.${why}`) : '';
    // Notifications the browser does not allow PO Boost (its own settings): said while the reminder is on.
    reminderBlocked.hidden = true;
    if (r.on) chrome.notifications?.getPermissionLevel?.((level) => { reminderBlocked.hidden = level !== 'denied' || !reminderOf(ctx.settings).on; });
  };
  drawIconCard();
  checkNotify();
  // Given or removed elsewhere (the browser's settings, another tab): followed.
  chrome.permissions?.onAdded?.addListener(checkNotify);
  chrome.permissions?.onRemoved?.addListener(checkNotify);
  const denseBox = prefBox('dense', 'dense', t('st.dense'), t('st.denseHelp'));
  // How a new PO is filled in (lib/wizard.js): guided, or the whole form on one page. Also switched on the page itself.
  const saveOne = (name) => async (v) => {
    await ctx.saveSettings({ [name]: v });
    toast(t('st.saved'));
  };
  const createList = settingList('pref-create-mode', 'pref-create-mode', [['guided', 'st.createGuided'], ['page', 'st.createPage']].map(([id, key]) => [id, dflt(t(key), DEFAULT_CREATE_MODE === id)]),
    createModeOf(ctx.settings), saveOne('createMode'), by('pref-create-mode-help'));
  // The user's role (1.66, lib/roles.js): what Home shows first. Kept with the interface, in backups too.
  const roleList = settingList('pref-role', 'pref-role', ROLES.map((id) => [id, dflt(t(`role.${id}`), id === DEFAULT_ROLE)]), roleOf(ctx.settings), saveOne('role'), by('pref-role-help'));

  // One change saved at a time (another click meanwhile is undone); the boxes then show what is saved, a failure said.
  // Never disabled while saving: the focus stays on what was clicked.
  let saving = false;
  function busyChange(fn) {
    return async (e) => {
      if (saving) {
        refresh();
        return;
      }
      saving = true;
      e.target.setAttribute('aria-busy', 'true');
      try {
        await fn(e);
      } catch (err) {
        toast(errorText(err), 'bad', 6000);
      } finally {
        saving = false;
        refresh();
      }
    };
  }

  // The view and the features shown (lib/features.js): Simplified, or Advanced minus what is unticked. Turning something
  // off only hides it; what is mandatory for creating and receiving purchase orders is listed, never optional.
  const interfaceCard = h('div', { class: 'card st-card', 'data-testid': 'interface-card' });
  function drawInterface() {
    const view = viewOf(ctx.settings);
    const off = new Set(featuresOff(ctx.settings));
    const viewOpt = (id, iconName) => h('label', { class: `view-opt${view === id ? ' on' : ''}`, 'data-view': id },
      h('input', { type: 'radio', name: 'po-boost-view', value: id, checked: view === id, 'data-testid': `view-${id}`, onchange: busyChange(() => setView(id)) }),
      h('span', { class: 'view-icon' }, icon(iconName, { size: 18 })),
      h('span', { class: 'opt-text' }, h('b', null, t(`vw.${id}`)), h('span', null, t(`vw.${id}Text`))));
    const feature = (f) => h('label', { class: 'feature-opt', 'data-feature': f.id },
      h('input', {
        type: 'checkbox', checked: !off.has(f.id), disabled: view === 'simple', 'data-testid': `feature-${f.id}`,
        onchange: busyChange((e) => setFeature(f.id, e.target.checked)),
      }),
      h('span', { class: 'view-icon' }, icon(f.icon, { size: 16 })),
      h('span', { class: 'opt-text' }, h('b', null, t(`ft.${f.id}`)), h('span', null, t(`ft.${f.id}.text`)),
        f.id === 'approvals' && ctx.config.org && !ctx.config.org.demo && !ctx.config.org.vdoc
          ? h('span', { class: 'warn-text', 'data-testid': 'feature-needs-vdoc' }, t('orgst.needsVdoc')) : null));
    const sections = GROUPS.map((g) => [g, FEATURES.filter((f) => f.group === g.id)]).filter(([, list]) => list.length);
    // The payment options (1.98): off until turned on, and only with VDoc's invoice payments set up.
    const ready = paymentsReady(ctx);
    const chosen = new Set(featuresOn(ctx.settings));
    const optIn = (f) => h('label', { class: 'feature-opt', 'data-feature': f.id },
      h('input', {
        type: 'checkbox', checked: ready && chosen.has(f.id), disabled: view === 'simple' || !ready, 'data-testid': `feature-${f.id}`,
        onchange: busyChange((e) => setOption(f.id, e.target.checked)),
      }),
      h('span', { class: 'view-icon' }, icon(f.icon, { size: 16 })),
      h('span', { class: 'opt-text' }, h('b', null, t(`ft.${f.id}`)), h('span', null, t(`ft.${f.id}.text`))));
    interfaceCard.replaceChildren(
      h('div', { class: 'st-card-head' }, h('h3', null, icon('grid'), t('vw.title')), h('p', { class: 'st-card-text' }, t('vw.text'))),
      h('div', { class: 'view-opts', role: 'radiogroup', 'aria-label': t('vw.title') }, viewOpt('simple', 'zap'), viewOpt('advanced', 'grid')),
      h('div', { class: `features${view === 'simple' ? ' off' : ''}`, role: 'group', 'aria-labelledby': 'vw-features', 'data-testid': 'features' },
        h('div', { class: 'features-head', id: 'vw-features' }, t('vw.features')),
        view === 'simple' ? h('p', { class: 'help', 'data-testid': 'features-simple' }, t('vw.featuresSimple')) : null,
        ...sections.map(([g, list]) => h('div', { class: 'feature-group', 'data-group': g.id },
          sections.length > 1 ? h('div', { class: 'feature-group-name' }, t(g.label)) : null, ...list.map(feature))),
        h('div', { class: 'feature-group', 'data-group': 'payments', 'data-testid': 'payment-options' },
          h('div', { class: 'feature-group-name' }, t('vw.payments')),
          ready ? h('p', { class: 'help', 'data-testid': 'payments-budgets-too' }, t('vw.paymentsBudgets')) : h('p', { class: 'warn-text', 'data-testid': 'payments-needs-settings' }, t('vw.paymentsNeed')),
          ...OPT_INS.map(optIn))),
      h('div', { class: 'always', 'data-testid': 'features-always' }, h('div', { class: 'features-head' }, icon('lock', { size: 13 }), t('vw.always')),
        h('ul', null, ...ESSENTIALS.map((id) => h('li', null, icon('check', { size: 13, cls: 'ok' }), h('span', null, t(`vw.has.${id}`)))))));
  }
  async function setView(view) {
    if (viewOf(ctx.settings) === view) return;
    await ctx.saveSettings({ view });
    toast(t(`vw.saved.${view}`), 'ok', 6000);
  }
  async function setFeature(id, on) {
    if (isOn(ctx.settings, id) === on) return;
    await ctx.saveSettings((s) => ({ features: withFeature(s, id, on).features }));
    toast(t(on ? 'vw.featureOn' : 'vw.featureOff', { name: t(`ft.${id}`) }), 'ok', 6000);
  }

  async function setOption(id, on) {
    if (featuresOn(ctx.settings).includes(id) === on) return;
    await ctx.saveSettings((s) => ({ features: withFeature(s, id, on).features }));
    toast(t(on ? `vw.optionOn.${id}` : 'vw.featureOff', { name: t(`ft.${id}`) }), 'ok', 6000);
  }

  // Finance (lib/insights.js financeOf): the month the fiscal year starts in, whose POs the Finance pages show first,
  // amounts in thousands. Saved at once.
  const financeCard = h('div', { class: 'card st-card', 'data-testid': 'finance-card' });
  // The Finance preferences as kept: the fiscal year's start only when the user chose it (1.69: else the organization's
  // default applies, lib/org-defaults.js).
  const financeKept = (s) => {
    const { fyStart, ...rest } = financeOf(s);
    const own = ownValueOf(s, 'fyStart');
    return own != null ? { ...rest, fyStart: own } : rest;
  };
  const saveFinance = async (patch) => {
    await ctx.saveSettings((s) => ({ finance: { ...financeKept(s), ...patch } }));
    toast(t('st.saved'));
  };
  function drawFinance() {
    const f = financeOf(ctx.settings);
    const scopeList = settingList('pref-fin-scope', 'pref-fin-scope', SCOPES.map((id) => [id, dflt(t(`ov.scope.${id}`), id === FINANCE_DEFAULTS.scope)]), f.scope, (scope) => saveFinance({ scope }), by('pref-fin-scope-help'));
    const alertList = settingList('pref-alert', 'pref-alert', [50, 60, 70, 75, 80, 85, 90, 95, 100].map((n) => [n, dflt(t('st.fin.alertOpt', { n }), n === FINANCE_DEFAULTS.alertPct)]),
      f.alertPct, (v) => saveFinance({ alertPct: Number(v) }), by('pref-alert-help'));
    // After how many months without receipt an approved PO with money left is dormant (1.66: the overview, its report).
    const dormantList = settingList('pref-dormant', 'pref-dormant', Array.from({ length: DORMANT_MONTHS.max - DORMANT_MONTHS.min + 1 }, (_, i) => DORMANT_MONTHS.min + i)
      .map((n) => [n, dflt(t('st.fin.dormantOpt', { n }), n === FINANCE_DEFAULTS.dormantMonths)]), f.dormantMonths, (v) => saveFinance({ dormantMonths: Number(v) }), by('pref-dormant-help'));
    // The fiscal year: set in Receipts (it also sets the year-end deadline), said here with a way there.
    const fyNote = h('p', { class: 'help st-fy-note', 'data-testid': 'fin-fy-note' }, t('st.fin.fyNote', { month: monthName(f.fyStart) }), ' ',
      h('button', { type: 'button', class: 'link-btn', 'data-testid': 'fin-fy-link', onclick: () => setTab('receipts', { focus: true }) }, t('st.fin.fyLink')));
    financeCard.replaceChildren(h('div', { class: 'st-card-head' }, h('h3', null, icon('pieChart'), t('st.fin.title')), h('p', { class: 'st-card-text' }, t('st.fin.text'))), fyNote,
      row(h('label', { for: 'pref-fin-scope' }, t('st.fin.scope')), scopeList.el, h('span', { id: 'pref-fin-scope-help' }, t('st.fin.scopeHelp'))),
      h('div', { class: 'field st-row st-row-check' }, h('label', { class: 'pref-check' },
        h('input', {
          type: 'checkbox', checked: f.thousands, 'data-testid': 'pref-thousands', 'aria-describedby': 'pref-thousands-help',
          onchange: busyChange((e) => saveFinance({ thousands: e.target.checked })),
        }),
        h('span', null, h('b', null, t('st.fin.thousands')), h('span', { class: 'help', id: 'pref-thousands-help' }, t('st.fin.thousandsHelp'))))),
      row(h('label', { for: 'pref-alert' }, t('st.fin.alert')), alertList.el, h('span', { id: 'pref-alert-help' }, t('st.fin.alertHelp'))),
      row(h('label', { for: 'pref-dormant' }, t('st.fin.dormant')), dormantList.el, h('span', { id: 'pref-dormant-help' }, t('st.fin.dormantHelp'))),
      isOn(ctx.settings, 'reports') ? csvField() : null,
      resets.finance.el);
  }

  // Reports: the separator CSV files use (the language's by default: ";" in French, "," in English).
  function csvField() {
    const list = settingList('pref-csv', 'pref-csv', CSV_SEPARATORS.map((id) => [id, dflt(t(`st.csv.${id}`), id === 'auto')]),
      CSV_SEPARATORS.includes(ctx.settings.csvSeparator) ? ctx.settings.csvSeparator : 'auto', saveOne('csvSeparator'), by('pref-csv-help'));
    return row(h('label', { for: 'pref-csv' }, t('st.csv')), list.el, h('span', { id: 'pref-csv-help' }, t('st.csvHelp')));
  }

  const copyBtn = h('button', { type: 'button', class: 'btn', disabled: true, 'data-testid': 'diag-copy', onclick: busyClick(async () => {
    try {
      await toClipboard((clip) => clip.writeText(JSON.stringify(report, null, 2)));
      toast(t('g.copied'));
    } catch {
      toast(t('g.copyFailed'), 'bad', 6000);
    }
  }) }, icon('copy', { size: 16 }), t('st.diagCopy'));
  // Each check shows it runs: the button only waits with them.
  const runBtn = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'diag-run', onclick: busyClick(runDiagnostics, { quiet: true }) }, icon('activity', { size: 16 }), t('st.diagRun'));
  // A backup: everything PO Boost keeps in this browser, nothing read from Talentia (lib/backup.js), protected by a
  // password when asked (lib/protect.js). One dialog at a time; the button keeps the focus for when it closes.
  let exporting = false;
  const build = async ({ notes = false, followups = false, access = null } = {}) => {
    await ctx.flushDraft();
    const stored = await store.getAll();
    // Favorites, tags and periods as fingerprints (no PO numbers or descriptions); Talentia's lists give the
    // description of a PO whose period an earlier version kept without it.
    const marks = await exportMarks({ marks: stored[store.KEYS.marks], periods: stored[store.KEYS.periods], months: stored[store.KEYS.receiptMonths], orders: service.orders || [] });
    const built = buildBackup(stored, { appVersion: ctx.version, language: getLanguage(), marks: marks.section, notes, followups, page: pageNow(ctx), access });
    return { name: exportFileName(t('xp.backupName')), file: built.file, skipped: built.skipped + marks.skipped };
  };
  const exportBtn = h('button', {
    type: 'button', class: 'btn', 'data-testid': 'data-export',
    onclick: async () => {
      if (exporting) return;
      exporting = true;
      try {
        // Follow-ups of POs (1.66): in the file unless unticked, like the notes.
        const followups = Object.keys(followupsOf(await store.get(store.KEYS.followups, {}))).length;
        // The access to the organization's settings (1.96): offered when this browser has one of its own to give.
        const access = async () => collectAccess(await store.getAll(), { policy: linkPolicy(), insecure: INSECURE });
        const has = await access().catch(() => null);
        await exportBackupDialog({ build, notes: Object.keys(notesMapOf(ctx.poNotes)).length, followups, access: has ? access : null });
      } finally {
        exporting = false;
      }
    },
  }, icon('download', { size: 16 }), t('st.export'));
  // Tags of followed POs: names, colors, deletion (ui/marks.js).
  const tags = tagsCard();
  const chooser = fileChooser({
    testId: 'data-import-input',
    onFile: async (file) => {
      const res = await importFromFile(ctx, file, { scope: 'all' });
      if (res && !res.language) ctx.rerenderRoute();
      // The organization's settings of a backup: reviewed like any others.
      if (res?.access) openSetup({ current: ctx.config.org, restored: res.access });
    },
  });

  // Amounts hidden for a demo (1.45, ui/money-mask.js): also the ghost button at the bottom of the menu (both follow).
  const demoBox = h('label', { class: 'pref-check' },
    h('input', {
      type: 'checkbox', checked: !!ctx.moneyMask?.on, 'data-testid': 'pref-demo', 'aria-describedby': 'pref-demo-help',
      onchange: (e) => ctx.moneyMask?.set(e.target.checked),
    }),
    h('span', null, h('b', null, t('st.demo')), h('span', { class: 'help', id: 'pref-demo-help' }, t('st.demoHelp'))));
  // The month the fiscal year starts in (lib/insights.js financeOf): the year-end deadline below and the Finance pages' years.
  const fyList = settingList('pref-fy', 'pref-fy-start', Array.from({ length: 12 }, (_, i) => [i + 1, dflt(monthName(i + 1), i + 1 === defaultOf('fyStart'))]), '', saveOwn('fyStart'), by('pref-fy-help'));
  // This month's receipt as the Receipts settings make it: due when, yellow, orange and red from when, booked when.
  const summary = h('div', { class: 'banner info rc-summary', 'data-testid': 'receipts-summary' });
  function drawReceipts() {
    fyList.value = String(financeOf(ctx.settings).fyStart);
    const month = todayIso().slice(0, 7);
    const due = receiptDueDay(month, receiptDueOf(ctx.settings));
    const days = alertDaysOf(ctx.settings);
    const dueN = Number(due.slice(8, 10));
    const day = (iso) => dateFormat(localeOf(getLanguage()), { day: 'numeric', month: 'short' }).format(new Date(`${iso}T00:00:00`));
    // The first day with fewer than `n` days left (today included).
    const from = (n) => day(`${month}-${String(Math.max(1, dueN - n + 2)).padStart(2, '0')}`);
    const params = {
      month: monthName(Number(month.slice(5, 7))), due: day(due), yellow: from(days.prepare), orange: from(days.soon), red: from(days.urgent),
      books: day(validationDate(month, validationDayOf(ctx.settings))),
    };
    summary.replaceChildren(icon('calendar'), h('div', { class: 'grow' }, t(due !== monthEnd(month) ? 'st.rc.summaryYearEnd' : 'st.rc.summary', params)));
  }

  // "Back to defaults" of each tab with settings: shown while one of them differs from its default (the language stays);
  // the defaults are then saved as if chosen.
  const resetButton = (id, changed, reset) => {
    const el = h('button', {
      type: 'button', class: 'btn sm ghost settings-reset', 'data-testid': `settings-reset-${id}`, hidden: !changed(),
      onclick: busyClick(async () => {
        showAlertError(false);
        await reset();
        refresh();
        toast(t('st.resetDone'));
      }, { quiet: true }),
    }, icon('refresh', { size: 14 }), t('st.backToDefaults'));
    return { el, update: () => { el.hidden = !changed(); } };
  };
  const resets = {
    general: resetButton('general',
      () => store.startPageOf(ctx.settings) !== store.DEFAULT_START_PAGE || createModeOf(ctx.settings) !== DEFAULT_CREATE_MODE || !!ctx.moneyMask?.on
        || roleOf(ctx.settings) !== DEFAULT_ROLE,
      async () => {
        await ctx.saveSettings({ startPage: store.DEFAULT_START_PAGE, createMode: DEFAULT_CREATE_MODE, role: null });
        ctx.moneyMask?.set(false);
      }),
    lists: resetButton('lists', () => ctx.settings.colleagues === true || ctx.settings.dense === true || ctx.settings.renewSuggest === false, async () => {
      await ctx.saveSettings({ colleagues: false, dense: false, renewSuggest: true });
      sessionStorage.removeItem('orders.colleagues');
      // Mine or everyone's as remembered (1.66): as set here again.
      forget('orders.scope');
      renewChanged();
    }),
    receipts: resetButton('receipts',
      () => ['fyStart', 'validationDay', 'yearEndDay'].some((name) => ownValueOf(ctx.settings, name) != null) || !sameDays(alertDaysOf(ctx.settings), ALERT_DAYS)
        || !iconCountsOn(ctx.settings) || JSON.stringify(reminderOf(ctx.settings)) !== JSON.stringify(REMINDER_DEFAULTS),
      async () => {
        // Back to the defaults: the organization's when it has some (1.69), else PO Boost's.
        await ctx.saveSettings((s) => {
          const out = ['fyStart', 'validationDay', 'yearEndDay'].reduce((acc, name) => ({ ...acc, ...withOwnValue({ ...s, ...acc }, name, null) }), {});
          return { ...out, receiptAlertDays: null, iconCounts: true, receiptReminder: null };
        });
        // The reminder off: its permission let go.
        notifyRefused = false;
        await letNotifyGo();
      }),
    finance: resetButton('finance', () => {
      const f = financeOf(ctx.settings);
      return f.scope !== FINANCE_DEFAULTS.scope || f.thousands !== FINANCE_DEFAULTS.thousands || f.alertPct !== FINANCE_DEFAULTS.alertPct
        || f.dormantMonths !== FINANCE_DEFAULTS.dormantMonths
        || !['auto', undefined, null].includes(ctx.settings.csvSeparator);
    }, () => ctx.saveSettings((s) => ({
      finance: {
        ...financeKept(s), scope: FINANCE_DEFAULTS.scope, thousands: FINANCE_DEFAULTS.thousands, alertPct: FINANCE_DEFAULTS.alertPct, dormantMonths: FINANCE_DEFAULTS.dormantMonths,
      },
      csvSeparator: 'auto',
    }))),
  };

  // A card (1.74): its icon and title, one sentence, then its rows.
  function card(testId, iconName, title, text, ...children) {
    return h('div', { class: 'card st-card', 'data-testid': testId },
      h('div', { class: 'st-card-head' }, h('h3', null, icon(iconName), title), text ? h('p', { class: 'st-card-text' }, text) : null), ...children.filter(Boolean));
  }
  // A setting's row: its label and help on the left, its control on the right (stacked on a narrow screen).
  const row = (label, control, help) => h('div', { class: 'field st-row' },
    h('div', { class: 'st-row-label' }, ...[label].flat().filter(Boolean), help ? h('div', { class: 'help' }, ...[help].flat().filter(Boolean)) : null),
    h('div', { class: 'st-row-control' }, control));
  // A box ticked or not, as a row of its own.
  const checkRow = (box) => h('div', { class: 'field st-row st-row-check' }, box);
  // A short help, and the rest behind an ⓘ (shown when asked, read by a screen reader then).
  function tip(id, short, more) {
    const body = h('div', { class: 'st-tip-body help', id: `${id}-more`, hidden: true, 'data-testid': `${id}-more` }, more);
    const btn = h('button', {
      type: 'button', class: 'st-tip', 'aria-expanded': 'false', 'aria-controls': `${id}-more`, 'aria-label': t('st.tipMore'), title: t('st.tipMore'), 'data-testid': `${id}-tip`,
      onclick: () => { body.hidden = !body.hidden; btn.setAttribute('aria-expanded', String(!body.hidden)); },
    }, icon('info', { size: 13 }));
    return [h('span', { id }, short, ' ', btn), body];
  }
  // "Set by your organization" (1.74): beside a receipt setting while the organization's default applies.
  const orgBadges = Object.fromEntries(['fyStart', 'validationDay', 'yearEndDay'].map((name) => [name,
    h('span', { class: 'chip info st-badge', 'data-testid': `org-badge-${name}`, hidden: true }, icon('building', { size: 11 }), t('st.badge.org'))]));
  // Receipt plans (1.69, 1.74): the service that gives them (From {service}), where they are imported, the results kept.
  function planRows() {
    const svcs = servicesWith(ctx, 'receivePlan');
    const svc = svcs.length ? { name: svcs.map((s) => serviceName(s, getLanguage())).join(', ') } : null;
    const outbox = h('span', { 'data-testid': 'plan-outbox' }, '…');
    store.get(store.KEYS.serviceOutbox, []).then((list) => { outbox.textContent = tn('st.plan.outbox', Array.isArray(list) ? list.length : 0); }, () => { outbox.textContent = '—'; });
    return [
      row(h('div', { class: 'label' }, t('st.plan.from')),
        svc ? h('span', { class: 'chip ok st-badge', 'data-testid': 'plan-service' }, icon('globe', { size: 11 }), t('st.badge.from', { service: svc.name }))
          : h('span', { class: 'muted', 'data-testid': 'plan-service' }, t('st.plan.none')),
        svc ? t('st.plan.where') : t('st.plan.noneHelp')),
      row(h('div', { class: 'label' }, t('st.plan.results')), outbox, t('st.plan.resultsHelp')),
    ];
  }
  // What the cards follow, ended as the page closes (1.98): each page visited stayed in memory otherwise.
  const stops = [];
  const orgCard = organizationCard(ctx, stops);
  // The companies listed (1.71).
  const companies = companiesCard(ctx);
  // You (1.74): what is personal, then the demo's amounts.
  const generalCard = card('general-card', 'user', t('st.you.title'), t('st.you.text'),
    row(h('label', { for: 'pref-language' }, t('st.language')), langList.el, t('st.languageHelp')),
    row(h('label', { for: 'pref-role' }, t('role.label')), roleList.el, tip('pref-role-help', t('role.helpShort'), t('role.help'))),
    row(h('label', { for: 'pref-start' }, t('st.startPage')), startList.el, h('span', { id: 'pref-start-help' }, t('st.startPageHelp'))),
    row(h('label', { for: 'pref-create-mode' }, t('st.createMode')), createList.el, h('span', { id: 'pref-create-mode-help' }, t('st.createModeHelp'))),
    resets.general.el);
  const demoCard = card('demo-card', 'eyeOff', t('st.demoTitle'), t('st.demoCardText'), checkRow(demoBox));
  const listsCard = card('lists-card', 'list', t('st.lists.title'), t('st.listsText'),
    checkRow(colleaguesBox), checkRow(denseBox),
    h('p', { class: 'help st-note' }, icon('columns', { size: 14 }), h('span', null, t('st.listsColumns'))),
    resets.lists.el);
  const renewCard = card('renew-card', 'calendar', t('st.rn.title'), t('st.rn.text', { before: RENEW_BEFORE_DAYS, after: Math.round(RENEW_AFTER_DAYS / 31), used: Math.round(RENEW_USED * 100) }),
    checkRow(renewBox), renewHiddenRow);
  const receiptsCard = card('receipts-card', 'truck', t('st.rc.title'), t('st.rc.text'),
    summary,
    row([h('label', { for: 'pref-fy' }, t('st.fin.fyStart')), orgBadges.fyStart], fyList.el, [orgHints.fyStart, h('span', { id: 'pref-fy-help' }, t('st.rc.fyHelp'))]),
    row([h('label', { for: 'pref-validation-day' }, t('st.validationDay')), orgBadges.validationDay], validationList.el,
      [orgHints.validationDay, h('span', { id: 'pref-validation-day-help' }, t('st.validationDayHelp'))]),
    row([yearEndLabel, orgBadges.yearEndDay], yearEndList.el, [orgHints.yearEndDay, h('span', { id: 'pref-year-end-help' }, t('st.yearEndHelp'))]),
    h('div', { class: 'field st-row st-row-wide', role: 'group', 'aria-labelledby': 'pref-reminders-label', 'data-testid': 'pref-reminders' },
      h('div', { class: 'st-row-label' }, h('div', { class: 'label', id: 'pref-reminders-label' }, t('st.alerts')), h('div', { class: 'help', id: 'pref-remind-help' }, t('st.alertHelp'))),
      h('div', { class: 'st-row-control' }, h('div', { class: 'alert-rows' }, ...alertRows), alertError)),
    resets.receipts.el);
  const iconCard = card('icon-card', 'clock', t('st.ib.title'), t('st.ib.text'),
    ctx.demo ? h('div', { class: 'banner info', 'data-testid': 'icon-card-demo' }, icon('info'), h('div', { class: 'grow' }, t('st.ib.demo'))) : null,
    checkRow(iconBox),
    h('div', { class: 'field', role: 'group', 'aria-labelledby': 'pref-reminder-label', 'data-testid': 'pref-reminder-group' },
      h('div', { class: 'label', id: 'pref-reminder-label' }, t('st.ib.reminders')), reminderBox, reminderNote,
      h('div', { class: 'ib-when' },
        h('div', { class: 'field' }, h('label', { for: 'pref-reminder-days' }, t('st.ib.days')), reminderDays.el),
        h('div', { class: 'field' }, h('label', { for: 'pref-reminder-time' }, t('st.ib.time')), reminderTime)),
      reminderBlocked));
  iconCard.classList.add('ib-card');
  // Receipt plans (1.69, 1.74): which service gives them, where they are imported, and the results kept for it.
  const planCard = card('plan-card', 'clipboard', t('st.plan.title'), t('st.plan.text'), planRows());
  const backupCard = card('backup-card', 'save', t('st.data'), t('st.dataText'),
    h('ul', { class: 'bk-list' },
      h('li', null, icon('check', { size: 14, cls: 'ok' }), h('span', null, t('st.backupHas'))),
      h('li', null, icon('lock', { size: 14 }), h('span', null, t('st.backupLock'))),
      h('li', null, icon('shield', { size: 14 }), h('span', null, t('st.backupHasNot')))),
    h('div', { class: 'bk-actions' },
      exportBtn,
      h('button', { type: 'button', class: 'btn', 'data-testid': 'data-import', onclick: chooser.open }, icon('upload', { size: 16 }), t('st.import'))),
    h('p', { class: 'help st-note', 'data-testid': 'data-import-help' }, icon('info', { size: 14 }), h('span', null, t('st.importHelp'))),
    chooser.input);
  // Deleting PO Boost's data: its own card, apart (1.74).
  const resetCard = card('reset-card', 'trash', t('st.resetTitle'), t('st.resetText'),
    h('div', { class: 'bk-danger' },
      h('button', { type: 'button', class: 'btn ghost danger framed', 'data-testid': 'data-reset', onclick: busyClick(resetData) }, icon('trash', { size: 16 }), t('st.reset'))));
  const diagCard = card('diag-card', 'activity', t('st.diag'), t('st.diagText'), h('div', { class: 'head-actions' }, runBtn, copyBtn), diagList);
  const aboutCard = card('about-card', 'info', t('st.about'), t('st.aboutText'), h('p', { class: 'mono' }, `PO Boost ${ctx.version} · ${ctx.config.baseUrl}`));
  // Keyboard shortcuts, wherever they work.
  const shortcutsCard = card('shortcuts-card', 'zap', t('st.shortcuts'), t('st.shortcutsText'),
    h('dl', { class: 'shortcuts' }, ...['search', 'close', 'note', 'range', 'tabs'].flatMap((id) => [h('dt', null, h('kbd', null, t(`st.sc.${id}Key`))), h('dd', null, t(`st.sc.${id}`))])));
  const newsCard = whatsNewSection(ctx.version, { testId: 'settings-whats-new', heading: 'h3' });

  // Each tab's cards; all are drawn, the others hidden (a diagnostics run, or a dialog opened from one, keeps going).
  const tabsEl = h('div', { class: 'tabs', role: 'tablist', 'aria-label': t('st.tabs'), 'data-testid': 'settings-tabs' });
  // Each tab: its title and what it is for, then its cards.
  const panel = (id, ...cards) => h('div', {
    class: 'settings-grid settings-panel', role: 'tabpanel', id: `settings-panel-${id}`, 'aria-labelledby': `settings-tab-${id}`, 'data-testid': `settings-${id}`,
  }, h('div', { class: 'settings-panel-head' }, h('h2', { 'data-testid': 'settings-panel-title' }, t(`st.tab.${id}`)), h('p', null, t(`st.tabText.${id}`))), ...cards.filter(Boolean));
  const syncCard = profileSyncCard(ctx, { card, checkRow });
  stops.push(syncCard.stop);
  const panels = {
    you: panel('you', generalCard, demoCard),
    orders: panel('orders', listsCard, renewCard, tags.el),
    receipts: panel('receipts', receiptsCard, iconCard, planCard),
    finance: panel('finance', financeCard),
    features: panel('features', interfaceCard),
    org: panel('org', connCard, orgCard, orgStatusCard(ctx, { card, row }), companies.el, servicesCard(ctx, { connection: serviceConnection })),
    // Talentia's lists as read (1.79): each list and company, in full or not, and diagnostics to copy.
    data: panel('data', syncCard.el, backupCard, resetCard, listReadsCard(ctx, { version: ctx.version })),
    help: panel('help', guideCard(), newsCard, shortcutsCard, diagCard, aboutCard),
  };
  // Search settings (1.74): every tab's cards and rows, those matching shown (their tab named above them), the rows
  // highlighted; the tabs say which have some. Cleared (Escape, or a tab chosen): the tab shown before.
  const searchInput = h('input', {
    type: 'search', class: 'input', id: 'settings-search', placeholder: t('st.search.placeholder'), autocomplete: 'off', spellcheck: 'false',
    'aria-describedby': 'settings-search-status', 'data-testid': 'settings-search',
    oninput: () => applySearch(),
    onkeydown: (e) => {
      if (e.key === 'Escape' && searchInput.value) { e.preventDefault(); e.stopPropagation(); clearSearch(); }
      if (e.key === 'Enter') { e.preventDefault(); page.querySelector('.search-hit')?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
    },
  });
  const searchStatus = h('div', { class: 'st-search-status muted', id: 'settings-search-status', role: 'status', 'aria-live': 'polite', 'data-testid': 'settings-search-status' });
  const searchBox = h('div', { class: 'st-search', role: 'search' },
    h('label', { class: 'sr-only', for: 'settings-search' }, t('st.search.label')), icon('search', { size: 16 }), searchInput, searchStatus);
  const page = h('div', { class: 'settings-page' },
    h('div', { class: 'page-head' }, h('div', null, h('h1', null, t('st.title')), h('p', null, t('st.subtitle'))), searchBox), tabsEl, ...Object.values(panels));
  root.append(page);

  // As every list matches (œ as oe, ß as ss), spaces as one.
  const folded = (x) => foldText(x).replace(/\s+/g, ' ');
  // An element's words as read (a list's options and hidden parts aside, a tip's text included).
  const wordsOf = (el) => {
    let out = '';
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement?.closest('.lf, script, style, .search-skip') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    while (walker.nextNode()) out += ` ${walker.currentNode.nodeValue}`;
    return folded(out);
  };
  const ROWS = '.st-row, .pref-check, .feature-opt, .view-opt, .kv > .k, .svc, .alert-row, .rn-hidden-row, .shortcuts dd, .bk-list li';
  function clearSearch() {
    searchInput.value = '';
    applySearch();
    searchInput.focus();
  }
  function applySearch() {
    const q = folded(searchInput.value.trim());
    for (const el of page.querySelectorAll('.search-hit, .search-out, .search-show')) el.classList.remove('search-hit', 'search-out', 'search-show');
    page.classList.toggle('searching', !!q);
    const counts = {};
    if (q) {
      for (const [id, el] of Object.entries(panels)) {
        if (!tabsOn(ctx.settings).some(([x]) => x === id)) continue;
        let hits = 0;
        for (const c of el.querySelectorAll(':scope > .card')) {
          if (c.hidden) continue;
          const rows = [...c.querySelectorAll(ROWS)].filter((r) => wordsOf(r).includes(q));
          // The innermost rows only.
          const hitRows = rows.filter((r) => !rows.some((o) => o !== r && r.contains(o)));
          const head = c.querySelector('.st-card-head, :scope > h3, :scope > h2');
          const inHead = head ? wordsOf(head).includes(q) : false;
          const any = hitRows.length || inHead || wordsOf(c).includes(q);
          if (!any) { c.classList.add('search-out'); continue; }
          for (const r of hitRows) r.classList.add('search-hit');
          hits += Math.max(1, hitRows.length);
        }
        counts[id] = hits;
        if (hits) el.classList.add('search-show');
      }
    }
    // While searching: each tab with some, one under the other; then the tab shown before.
    for (const [id, el] of Object.entries(panels)) el.hidden = q ? !counts[id] : id !== tab;
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const names = Object.entries(counts).filter(([, n]) => n).map(([id]) => t(`st.tab.${id}`));
    searchStatus.textContent = !q ? '' : total ? tn('st.search.found', total, { tabs: names.join(', ') }) : t('st.search.none');
    for (const btn of tabsEl.querySelectorAll('[role="tab"]')) {
      const n = counts[btn.dataset.tab] || 0;
      btn.classList.toggle('st-tab-hit', !!q && n > 0);
      btn.classList.toggle('st-tab-miss', !!q && !n);
    }
  }

  function drawTabs() {
    if (!tabsOn(ctx.settings).some(([id]) => id === tab)) {
      tab = DEFAULT_TAB;
      history.replaceState(null, '', hrefOf('settings'));
    }
    tabsEl.replaceChildren(...tabsOn(ctx.settings).map(([id, iconName]) => h('button', {
      type: 'button', role: 'tab', id: `settings-tab-${id}`, 'aria-selected': String(tab === id), 'aria-controls': `settings-panel-${id}`,
      tabindex: tab === id ? '0' : '-1', 'data-testid': `settings-tab-${id}`, 'data-tab': id, onclick: () => setTab(id), onkeydown: onTabKey,
    }, icon(iconName, { size: 14 }), t(`st.tab.${id}`))));
    for (const [id, el] of Object.entries(panels)) el.hidden = id !== tab;
  }
  // The address keeps the tab (a reload shows it again); never a new page in the history.
  function setTab(id, { focus = false } = {}) {
    // A tab chosen while searching: the search ends there.
    if (searchInput.value) {
      searchInput.value = '';
      applySearch();
    }
    if (tab !== id) {
      tab = id;
      history.replaceState(null, '', hrefOf('settings', id === DEFAULT_TAB ? null : { tab: id }));
      drawTabs();
    }
    if (focus) tabsEl.querySelector(`[data-testid="settings-tab-${id}"]`)?.focus();
  }
  // Arrow keys, Home and End move between the tabs.
  function onTabKey(e) {
    const ids = tabsOn(ctx.settings).map(([id]) => id);
    const at = ids.indexOf(tab);
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: ids.length - 1 }[e.key];
    if (next == null) return;
    e.preventDefault();
    setTab(ids[(next + ids.length) % ids.length], { focus: true });
  }

  // The settings as applied now (changed here, in another tab or by an import): each tab follows.
  function refresh() {
    keepFocus(interfaceCard, drawInterface);
    keepFocus(financeCard, drawFinance);
    validationList.value = String(validationDayOf(ctx.settings));
    validationList.field.removeAttribute('aria-busy');
    drawAlerts();
    for (const input of Object.values(alertInputs)) input.removeAttribute('aria-busy');
    drawYearEnd();
    yearEndList.field.removeAttribute('aria-busy');
    drawReceipts();
    drawOrgHints();
    companies.draw();
    fyList.field.removeAttribute('aria-busy');
    drawIconCard();
    demoBox.querySelector('input').checked = !!ctx.moneyMask?.on;
    for (const r of Object.values(resets)) r.update();
    createList.value = createModeOf(ctx.settings);
    createList.field.removeAttribute('aria-busy');
    roleList.value = roleOf(ctx.settings);
    roleList.field.removeAttribute('aria-busy');
    keepFocus(tabsEl, drawTabs);
    if (searchInput.value) applySearch();
    drawStartPages();
    for (const [box, key] of [[colleaguesBox, 'colleagues'], [denseBox, 'dense']]) {
      const input = box.querySelector('input');
      input.checked = ctx.settings[key] === true;
      input.removeAttribute('aria-busy');
    }
    renewBox.querySelector('input').checked = ctx.renewSuggested?.() !== false;
    renewBox.querySelector('input').removeAttribute('aria-busy');
    drawRenewHidden();
    tags.el.hidden = !isOn(ctx.settings, 'marks');
  }
  drawTabs();
  drawInterface();
  drawFinance();
  drawReceipts();
  drawOrgHints();
  drawRenewHidden();
  tags.el.hidden = !isOn(ctx.settings, 'marks');

  function renderConnection() {
    const st = service.state;
    clear(connCard).append(
      h('div', { class: 'st-card-head' }, h('h3', null, icon('shield'), t('st.connection')), h('p', { class: 'st-card-text' }, t('st.connectionText'))),
      // Connecting: the top bar's pill shows the wait; this one's dot stays still (one animation at a time, 1.44.3).
      h('p', null, h('span', { class: `pill ${{ connecting: 'wait', connected: 'ok', signed_out: 'warn', expired: 'warn', error: 'bad', no_access: 'bad' }[st.status] || ''}` }, h('span', { class: 'dot' }), t(`s.${st.status}`))),
      h('div', { class: 'kv' },
        h('div', { class: 'k' }, t('st.user')), h('div', { class: 'v' }, st.user ? `${st.requesterLabel || st.user.userName} (${st.user.userId})` : '—'),
        h('div', { class: 'k' }, t('s.company')), h('div', { class: 'v' }, service.company || '—'),
        h('div', { class: 'k' }, t('st.version')), h('div', { class: 'v' }, st.user?.productVersion || '—'),
        h('div', { class: 'k' }, 'VDoc'), h('div', { class: 'v', 'data-testid': 'st-vdoc' }, vdocText())),
      h('div', { style: { height: '14px' } }),
      h('button', { type: 'button', class: 'btn', 'data-testid': 'reconnect', onclick: busyClick(() => ctx.connect()) }, icon('refresh', { size: 16 }), t('st.reconnect')));
  }

  // VDoc as PO Boost last found it (lib/vdoc): connected, being read, signed out, not reachable, or not used.
  function vdocText() {
    const v = ctx.vdoc;
    if (!v?.enabled) return t('st.vdocOff');
    const st = v.state?.status;
    return st === 'ok' ? t('vd.connected') : st === 'loading' ? t('vd.chipLoading') : st === 'signed_out' ? t('vd.chipSignedOut') : st === 'other_user' ? t('vd.chipOtherUser') : st === 'idle' ? '—' : t('vd.chipError');
  }

  async function runDiagnostics() {
    copyBtn.disabled = true;
    try {
      await diagnose();
    } finally {
      copyBtn.disabled = !report;
    }
  }

  async function diagnose() {
    clear(diagList);
    // The copied report (for support): how each step went, never who or what. Each step's id, outcome, time and count; an
    // error's kind, HTTP status and message key; requests by their label. No session id, code, name, number, path or
    // server text: those stay on screen only.
    // Whether Talentia (and VDoc) are at Talentia's cloud, never their address (1.64.4: it names the organization).
    report = {
      at: new Date().toISOString(), poBoost: ctx.version, environment: ctx.config.environment, talentiaCloud: isTalentiaCloud(ctx.config.baseUrl),
      ...(ctx.config.vdocBaseUrl ? { vdocCloud: isVdocCloud(ctx.config.vdocBaseUrl) } : {}), browser: browserOf(), steps: [],
    };
    const client = new TalentiaClient({ baseUrl: ctx.config.baseUrl, fetchImpl: ctx.service.fetchImpl });
    let session;
    let firstDepartment = ctx.draft?.department?.code || null;
    let firstSupplier = null;
    let nature = ctx.draft?.nature?.code || null;
    // Name and detail wrap as one text; the error kind code stays in the copied report only.
    const row = (li, ok, name, detail, ms) => clear(li).append(icon(ok ? 'check' : 'x', { size: 14, cls: ok ? 'ok' : 'bad' }),
      h('span', { class: 'diag-text' }, name, detail ? h('span', { class: 'muted' }, ` · ${detail}`) : null), h('span', { class: 'ms' }, `${ms} ms`));
    // `fn` gives the text shown, or { text, count }: only the count goes in the report.
    const step = async (id, name, fn) => {
      const li = h('li', null, h('span', { class: 'spinner' }), h('span', { class: 'diag-text' }, name));
      diagList.append(li);
      const started = performance.now();
      try {
        const out = await fn();
        const { text: detail, count } = out && typeof out === 'object' ? out : { text: out };
        const ms = Math.round(performance.now() - started);
        row(li, true, name, detail, ms);
        report.steps.push({ step: id, ok: true, ms, ...(Number.isFinite(count) ? { count } : {}) });
        return true;
      } catch (err) {
        const ms = Math.round(performance.now() - started);
        row(li, false, name, errorText(err), ms);
        report.steps.push({ step: id, ok: false, ms, error: { kind: err?.kind || 'error', status: Number.isInteger(err?.status) ? err.status : null, key: err?.i18n?.key || null } });
        return false;
      }
    };
    const ok = await step('window', t('dg.window'), async () => `sessionId ${await client.allocateWindow()}`)
      && await step('access', t('dg.access'), async () => {
        const a = await client.checkAccess('ENGDE');
        if (!a.allowed) throw new Error(t('dg.accessMissing'));
        return t('dg.ok');
      })
      && await step('context', t('dg.context'), async () => { const c = await client.context(); report.talentia = c.productVersion; return `${c.managementUnit}-${c.company} · ${c.productVersion}`; })
      && await step('list', t('dg.list'), async () => {
        session = await EngdeSession.open(client);
        await session.selectCompany(service.company || (await client.context()).company);
        const orders = await session.listOrders();
        nature = nature || orders[0]?.nature || 'AUTRE';
        return { text: tn('dg.listDetail', orders.length, { sid: session.sid }), count: orders.length };
      })
      && await step('form', t('dg.form'), async () => {
        await session.openCreateForm();
        return t('dg.formDetail', { n: session.headerForm.consultations.length, requester: session.defaults.fkDemandeur });
      })
      && await step('supplierSearch', t('dg.supplierSearch'), async () => {
        const r = await session.consult(session.headerForm, 'fkFournisseur', 'a', { params: { fkTypeTiers: '' } });
        firstSupplier = r.rows[0]?.ukNumeroCompte || null;
        return { text: tn('dg.matches', r.total), count: r.total };
      })
      && await step('supplierDetails', t('dg.supplierDetails'), async () => {
        const v = await session.supplierChanged(ctx.draft?.supplier?.code || firstSupplier, '');
        return `${v.fkFournisseur || '?'} · ${v.raisonSocialeTiers || t('dg.noName')}`;
      })
      && await step('companies', t('dg.companies'), async () => {
        const n = (await session.dropdown(session.headerForm, 'fkSociete', {})).length;
        return { text: tn('dg.companiesCount', n), count: n };
      })
      && await step('departmentSearch', t('dg.departmentSearch'), async () => {
        const r = await session.consult(session.headerForm, 'fkCodeService', '');
        firstDepartment = firstDepartment || r.rows[0]?.ukCode;
        return { text: tn('dg.departmentsCount', r.total), count: r.total };
      })
      && await step('departmentDetails', t('dg.departmentDetails'), async () => {
        const v = await session.departmentChanged(session.defaults.fkDemandeur, firstDepartment);
        return tn('dg.axesCount', [0, 1, 2, 3].filter((i) => v[`fkAxe${i}`]).length, { dep: firstDepartment });
      })
      && await step('natures', t('dg.natures'), async () => {
        const n = (await session.dropdown(session.headerForm, 'fkNature', { fkDemandeur: session.defaults.fkDemandeur, fkCodeService: firstDepartment, niveauEngagement: '2' })).length;
        return { text: tn('dg.naturesCount', n, { dep: firstDepartment }), count: n };
      })
      && await step('natureDetails', t('dg.natureDetails'), async () => {
        const v = await session.natureChanged(nature);
        return t('dg.natureDetail', { nature, label: v.natureLibelle || t('dg.noLabel'), receipt: t(v.isReceptionManuelle === '1' ? 'dg.yes' : 'dg.no') });
      })
      && await step('receipts', t('dg.receipts'), async () => {
        if (!(await client.checkAccess('ENRDE')).allowed) return t('pp.skipped');
        const receipts = await EngdeSession.open(new TalentiaClient({ baseUrl: ctx.config.baseUrl, fetchImpl: ctx.service.fetchImpl }), 'ENRDE');
        await receipts.selectCompany(session.company);
        const { orders } = await receipts.listAllOrders();
        const yours = orders.filter((o) => isMine(o, session.defaults.fkDemandeur)).length;
        return { text: tn('dg.receiptsDetail', orders.length, { yours }), count: orders.length };
      })
      && await step('lines', t('dg.lines'), async () => {
        await service.receptionLoad;
        const parts = [];
        for (const source of ['entry', 'reception']) {
          const po = (service.orders || []).filter((o) => o.mine && (o.source || 'entry') === source).sort((a, b) => Number(b.id) - Number(a.id))[0];
          if (!po) { parts.push(t('dg.linesNone', { source: t(`dg.source.${source}`) })); continue; }
          const res = await service.orderLines(po);
          parts.push(res.lines ? tn('dg.linesRead', res.lines.length, { fn: res.fn, po: po.number })
            : t('dg.linesNoView', { fn: res.fn, po: po.number, actions: res.offered.join(', ') || t('dg.noAction') }));
        }
        return parts.join(' · ');
      });
    if (ok) {
      await step('lineLookups', t('dg.lineLookups', { nature }), async () => {
        const res = await service.ensureLineLookups(nature);
        const cats = await service.searchCategories(nature, '');
        const units = await service.listUnits(nature);
        const counts = t('dg.lineCounts', { categories: cats.items.length, units: units.items.length });
        if (res.session) return t('dg.live', { po: res.sample, counts });
        if (!cats.items.length) return t('dg.noSample');
        return t('dg.cached', { date: (cats.cachedAt || '').slice(0, 10), counts });
      });
    }
    // Where colleagues' names come from (1.66): no request, never an error (most accounts are refused Talentia's user list:
    // their names come from the PO pages they open); in the report, the source and counts only.
    await step('people', t('dg.people'), async () => {
      const p = await ctx.peopleStatus?.().catch(() => null) || { source: '', count: 0, usersRefused: false, known: 0 };
      report.people = { source: p.source || 'pages', usersRefused: p.usersRefused };
      if (p.source === 'users' || p.source === 'lookup') return { text: tn(p.source === 'users' ? 'dg.peopleUsers' : 'dg.peopleLookup', p.count), count: p.count };
      return { text: tn(p.usersRefused ? 'dg.peopleRefused' : 'dg.peopleViews', p.known), count: p.known };
    });
    // Requests by their label, never their address (an address can hold a login, an id or a number).
    report.requests = ctx.httpLog.slice(-60).map(({ at, label, method, status, ms, error, redirect }) => ({
      at, label: /[/?=]/.test(String(label)) ? 'request' : label, method, status, ms, ...(error ? { error } : {}), ...(redirect ? { redirect: true } : {}),
    }));
    // Pages Talentia answered that were not the ones asked for (a receipt page, 1.34.1), since PO Boost opened: how they
    // differed (classes and counts, never Talentia's words or a session id).
    const pages = (ctx.pageNotes || []).slice(-10).map(({ at, label, page }) => ({ at: new Date(at).toISOString(), label, ...page }));
    if (pages.length) report.pages = pages;
    // Whether Finance's session digest changed at each connection, and after what (a start, a sign-in): never a digest.
    try {
      const marks = JSON.parse(localStorage.getItem(MARKS_KEY) || 'null');
      if (Array.isArray(marks?.events) && marks.events.length) report.sessionMarks = marks.events.map(({ at, kind, change }) => ({ at, kind, change }));
    } catch { /* not kept */ }
  }

  // Never during a send or an upload (in any tab); sends and files Talentia has not confirmed yet are named first: once
  // forgotten, sending them again could add them twice.
  async function resetData() {
    if (ctx.sending || ctx.attaching > 0) return;
    if (store.isSending((await navigator.locks?.query?.())?.held || [])) {
      toast(t('err.resetBusy'), 'bad', 7000);
      return;
    }
    const all = await store.getAll();
    const sends = Object.values(all[store.KEYS.journals] || {}).filter((j) => j && UNSAFE_TO_RESEND.has(j.phase) && j.phase !== Phase.DONE).length;
    const files = Object.values(all[store.KEYS.attachmentChecks] || {}).flat().filter((e) => e && (e.state ?? 'unconfirmed') === 'unconfirmed').length;
    const text = [t('st.resetConfirm'), sends ? tn('st.resetOpenSends', sends) : '', files ? tn('st.resetOpenFiles', files) : ''].filter(Boolean).join(' ');
    if (!(await confirmDialog({ title: t('st.reset'), text, confirmLabel: t('st.reset'), danger: true }))) return;
    // The link and key this computer put in the browser's sync go first; a demo's reset leaves them.
    const linkLeft = store.areaInUse() !== 'memory' && await removeSyncedLink();
    try {
      await store.resetAll();
    } catch (err) {
      toast(errorText(err), 'bad', 7000);
      return;
    }
    // Every site not needed is given back: after a reset, all of them; after the demo's, the user's own stay (1.64.1).
    await letGoUnused();
    // Nor the reminder's permission to notify (1.66): its setting is gone (the demo's: the user's own stays).
    await letNotifyGo();
    // The menu's state too (this browser's page storage for PO Boost): nothing is left. Not in the demo, whose data lives
    // in the page: that storage holds the user's own (the receipt pages left open in Talentia, 1.64.1).
    if (store.areaInUse() !== 'memory') {
      try {
        localStorage.clear();
      } catch { /* no page storage */ }
    }
    if (linkLeft) await confirmDialog({ title: t('st.linkLeftTitle'), text: t('st.linkLeft'), cancelLabel: null });
    ctx.draft = null; // nothing of it left to save as the page goes
    location.reload();
  }

  // True when the link and key may still be in the browser's sync.
  async function removeSyncedLink() {
    if (!globalThis.chrome?.runtime?.sendMessage) return false;
    // Read first: the background turns sync off before anything else, and may then not answer.
    const before = (await globalThis.chrome.storage.local.get(SYNC_KEYS.state).catch(() => ({})))[SYNC_KEYS.state];
    const r = await globalThis.chrome.runtime.sendMessage({ kind: 'profile-sync', op: 'reset' }).catch(() => null);
    return r?.result ? !!r.result.left : before?.on === true || !!before?.link;
  }

  ctx.onSessionChange = () => {
    renderConnection();
    companies.draw();
  };
  ctx.onSettingsChange = refresh;
  ctx.onMaskChange = refresh;
  ctx.vdoc?.addEventListener('change', renderConnection);
  renderConnection();
  return {
    destroy() {
      ctx.onSessionChange = null;
      ctx.onSettingsChange = null;
      ctx.renewEvents?.removeEventListener('change', drawRenewHidden);
      ctx.onMaskChange = null;
      ctx.vdoc?.removeEventListener('change', renderConnection);
      chrome.permissions?.onAdded?.removeListener(checkNotify);
      chrome.permissions?.onRemoved?.removeListener(checkNotify);
      tags.dispose();
      for (const stop of stops) stop();
    },
  };
}

// The organization settings in use (lib/org-config.js, 1.64): shown, kept up to date from their link (ui/org-updates.js),
// given to colleagues as a file, or changed through the setup (views/setup.js).
function organizationCard(ctx, stops) {
  const org = ctx.config.org;
  const card = h('div', { class: 'card', 'data-testid': 'org-card' });
  // All of them (1.64.4): VDoc's names and states, and the starter lists' values.
  // The demo's companion (1.69) shows too: it is what the demo's receipt plan comes from.
  const rows = org && !org.demo ? orgRows(org, { ids: 'org-' }) : org?.demo ? companionRows(org, { ids: 'org-' }) : [];
  const exportBtn = h('button', {
    type: 'button', class: 'btn', 'data-testid': 'org-export',
    onclick: busyClick(async () => {
      await downloadBlob('po-boost-organization.json', new Blob([formatOrgSettings(exportOrgSettings(org))], { type: 'application/json' }));
      toast(t('org.exported'), 'ok', 7000);
    }),
  }, icon('download', { size: 16 }), t('org.export'));
  const changeBtn = h('button', { type: 'button', class: `btn${org?.demo ? ' primary' : ''}`, 'data-testid': 'org-change', onclick: () => openSetup({ current: org }) },
    icon(org?.demo ? 'building' : 'edit', { size: 16 }), t(org?.demo ? 'org.setUp' : 'org.addReplace'));
  card.append(...[
    h('h3', null, icon('building'), t('st.org')),
    h('p', null, t(org?.demo ? 'st.orgDemo' : 'st.orgText')),
    // The configuration links first (1.96): when they were read, what they need, Refresh now.
    org && !org.demo ? linksBlock(org, { stops }) : null,
    rows.length ? h('div', { class: 'kv', 'data-testid': 'org-kv' }, ...rows) : null,
    h('div', { class: 'bk-actions' }, changeBtn, org && !org.demo ? exportBtn : null,
      org && !org.demo ? h('a', { class: 'btn ghost', href: '#publish', 'data-testid': 'org-publish' }, icon('lock', { size: 16 }), t('pub.open')) : null),
  ].filter(Boolean));
  return card;
}

// The Guide (1.78): everything explained, step by step, one click away.
function guideCard() {
  return h('div', { class: 'card', 'data-testid': 'settings-guide' }, h('h3', null, icon('book'), t('nav.guide')), h('p', null, t('hm.cap.guide')),
    h('a', { class: 'btn primary', href: '#guide', 'data-testid': 'settings-guide-open' }, icon('arrowRight', { size: 14 }), contentOf(getLanguage()).UI.open));
}
