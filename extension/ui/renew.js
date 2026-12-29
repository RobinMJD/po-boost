// Renewing a PO (1.31) in the pages: which POs to offer it for, the action itself (a new draft opened in New purchase
// order, on its Order step), and how a renewal reads. The rules are lib/renew.js's.
import { t, getLanguage, errorText } from '../lib/i18n.js';
import { poPeriod } from '../lib/pace.js';
import { renewalOf, renewedBy, renewDraft, nextPeriod, renewHiddenOf, remindOn } from '../lib/renew.js';
import { readSource, unlistedOrder } from '../lib/model.js';
import { todayIso, displayDate, numberFormat, localeOf } from '../lib/format.js';
import { savedPeriodOf } from './pace.js';
import { toast, openModal, busyClick } from './components.js';
import { startCarried } from './carry-over.js';
import { h, icon } from './dom.js';

// A PO's period: the user's own, else its description's, else its dates (lib/pace.js poPeriod).
export const periodOfOrder = (order, periods) => poPeriod(order, savedPeriodOf(periods, order));

// For Talentia's POs: each one worth renewing and not renewed yet, Map(order → lib/renew.js renewalOf's answer).
// `active(order)`: whether it is approved and with the supplier (the Active stage). `local`: { drafts, history, periods }.
// Not the ones the user hid or postponed (`hidden`, 1.63), and none when renewals are not suggested (`enabled` false,
// Settings & help → Lists).
export function renewalsOf(orders, { drafts = {}, history = [], periods = {}, active = () => true, today = todayIso(), hidden = {}, enabled = true } = {}) {
  const out = new Map();
  if (!enabled) return out;
  const withPeriods = (orders || []).map((order) => ({ order, period: periodOfOrder(order, periods) }));
  const draftList = Object.values(drafts && typeof drafts === 'object' ? drafts : {}).filter(Boolean);
  for (const { order, period } of withPeriods) {
    if (!period || !active(order)) continue;
    const renewal = renewalOf({ order, period, today });
    if (renewal && !renewHiddenOf(hidden, order, period, today) && !renewedBy(order, renewal.next, { drafts: draftList, history, others: withPeriods })) out.set(order, { ...renewal, period });
  }
  return out;
}

// "1 Jan – 31 Mar 2027".
export function periodText({ start, end }) {
  const lang = getLanguage();
  return `${displayDate(start, lang)} – ${displayDate(end, lang)}`;
}

// Why renewing is offered: "Its period ends on 31 Dec", "… ended on …", "95% received".
export function renewalReason(r) {
  const lang = getLanguage();
  if (r.reason === 'used') return t('rn.why.used', { pct: numberFormat(localeOf(lang), { style: 'percent', maximumFractionDigits: 0 }).format(Math.min(1, r.share)) });
  return t(r.reason === 'ended' ? 'rn.why.ended' : 'rn.why.ending', { end: displayDate(r.period.end, lang) });
}

// A new draft for the next period from `order` (`sent`: its send record, when sent from this computer: exactly what was
// sent; else the PO as Talentia gives it), opened in New purchase order. One at a time. Resolves to whether it started.
let renewing = false;
export async function renewOrder(ctx, order, { sent = null, periods = null } = {}) {
  if (renewing) return false;
  const period = periodOfOrder(order, periods);
  if (!period) {
    toast(t('rn.noPeriod', { po: order.number }), 'info', 7000);
    return false;
  }
  renewing = true;
  try {
    let source;
    let flags = {};
    if (sent?.draft && !sent.importedAt) {
      source = sent.draft;
    } else {
      if (!unlistedOrder(order)) toast(t('sf.loadingPo', { po: order.number }), 'info');
      source = await readSource(ctx.service, order);
      flags = {
        ...(source.headerOnly ? { headerOnly: true } : {}),
        ...(source.asRead ? { asRead: true } : {}),
        ...(source.truncated ? { truncated: { total: source.lineCount, kept: source.lines.length } } : {}),
      };
    }
    const { draft } = renewDraft(source, { order, period, lang: getLanguage(), copiedFrom: flags });
    if (!(await startCarried(ctx, draft, { before: source }))) return false;
    ctx.navigate('new');
    return true;
  } catch (err) {
    toast(errorText(err), 'bad', 6000);
    return false;
  } finally {
    renewing = false;
  }
}

// The menu entry: "Renew for 1 Jan – 31 Mar 2027", or null without a period.
export function renewItem(ctx, order, { sent = null, periods = null } = {}) {
  const period = periodOfOrder(order, periods);
  if (!period) return null;
  return {
    id: 'renew', iconName: 'calendar', label: t('rn.renew'), title: t('rn.renewTip', { period: periodText(nextPeriod(period)) }),
    onSelect: () => renewOrder(ctx, order, { sent, periods }),
  };
}

// ---------------------------------------------------------------- a suggestion answered (1.63)

// Choices as Talentia's own dialogs show them: one line each, picked with its radio button (`options`: [{ value, title,
// sub }]). Returns { el, value() }.
function choices(name, options, initial, onChange = () => {}) {
  let current = initial;
  const rows = options.map((o) => {
    const input = h('input', { type: 'radio', name, value: o.value, checked: o.value === initial, 'data-testid': `${name}-${o.value}` });
    const row = h('label', { class: `split-option${o.value === initial ? ' on' : ''}`, 'data-value': o.value }, input,
      h('span', { class: 'opt-text' }, h('b', null, o.title), o.sub ? h('span', { class: 'help' }, o.sub) : null));
    input.addEventListener('change', () => {
      current = o.value;
      for (const r of rows) r.classList.toggle('on', r.dataset.value === current);
      onChange(current);
    });
    return row;
  });
  const pick = (value) => {
    const row = rows.find((r) => r.dataset.value === value);
    const input = row?.querySelector('input');
    if (input && !input.checked) {
      input.checked = true;
      input.dispatchEvent(new Event('change'));
    }
  };
  return { el: h('div', { class: 'rn-options', role: 'radiogroup' }, ...rows), value: () => current, pick };
}

// A dialog of choices that resolves to true once `go(value)` kept the answer (false: canceled).
function choiceDialog({ title, testId, intro, body, footNote = null, goLabel, go }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      resolve(v);
      m.close();
    };
    const m = openModal({
      title, size: 'sm', testId, content: h('div', { class: 'rn-dialog' }, intro ? h('p', { class: 'rn-intro' }, intro) : null, body, footNote),
      onClose: () => { if (!done) { done = true; resolve(false); } },
    });
    m.setFooter([
      h('button', { type: 'button', class: 'btn', 'data-testid': `${testId}-cancel`, onclick: () => finish(false) }, t('g.cancel')),
      h('button', { type: 'button', class: 'btn primary', 'data-testid': `${testId}-go`, onclick: busyClick(async () => { if (await go()) finish(true); }) }, goLabel),
    ]);
  });
}

// "Remind me later": the suggestion comes back on a day the user picks (tomorrow, in a week, next month, or a day
// chosen within a year), on the PO's page, in Active's To renew and on Home. Resolves to true once kept.
export function remindLaterDialog(ctx, order, renewal) {
  const lang = getLanguage();
  const today = todayIso();
  const day = (choice) => remindOn(choice, today);
  const last = new Date(Date.parse(`${today}T00:00:00Z`) + 366 * 864e5).toISOString().slice(0, 10);
  const dateIn = h('input', { type: 'date', class: 'input rn-date', min: day('tomorrow'), max: last, 'data-testid': 'renew-later-day', 'aria-label': t('rn.when.date') });
  const error = h('div', { class: 'pace-error', role: 'alert', hidden: true, 'data-testid': 'renew-later-error' });
  const pick = choices('renew-later', [
    { value: 'tomorrow', title: t('rn.when.tomorrow'), sub: displayDate(day('tomorrow'), lang) },
    { value: 'week', title: t('rn.when.week'), sub: displayDate(day('week'), lang) },
    { value: 'month', title: t('rn.when.month'), sub: displayDate(day('month'), lang) },
    { value: 'date', title: t('rn.when.date'), sub: dateIn },
  ], 'tomorrow', (v) => {
    error.hidden = true;
    if (v === 'date') setTimeout(() => dateIn.focus(), 0);
  });
  // Typing a day picks "On a day".
  dateIn.addEventListener('focus', () => pick.pick('date'));
  dateIn.addEventListener('input', () => { error.hidden = true; });
  return choiceDialog({
    title: t('rn.laterTitle', { po: order.number }), testId: 'renew-later', intro: t('rn.laterText'), body: h('div', null, pick.el, error), goLabel: t('rn.laterGo'),
    go: async () => {
      const until = remindOn(pick.value(), today, dateIn.value);
      if (!until) {
        error.textContent = t('rn.dateBad');
        error.hidden = false;
        dateIn.focus();
        return false;
      }
      await ctx.setRenewHidden(order, { end: renewal.period.end, until });
      toast(t('rn.laterDone', { po: order.number, date: displayDate(until, lang) }));
      return true;
    },
  });
}

// "Hide": for this PO (for its period: suggested again once its period changes), or for all POs (Settings & help →
// Lists, where either is undone). Resolves to true once kept.
export function hideRenewalDialog(ctx, order, renewal) {
  const lang = getLanguage();
  const pick = choices('renew-hide', [
    { value: 'po', title: t('rn.hideOne'), sub: t('rn.hideOneHelp', { po: order.number, end: displayDate(renewal.period.end, lang) }) },
    { value: 'all', title: t('rn.hideAll'), sub: t('rn.hideAllHelp') },
  ], 'po');
  return choiceDialog({
    title: t('rn.hideTitle'), testId: 'renew-hide', intro: t('rn.hideText'), body: pick.el,
    footNote: h('p', { class: 'rn-back', 'data-testid': 'renew-hide-back' }, icon('info', { size: 14 }), h('span', null, t('rn.hideBack'))),
    goLabel: t('rn.hideGo'),
    go: async () => {
      if (pick.value() === 'all') {
        await ctx.saveSettings({ renewSuggest: false });
        ctx.renewEvents?.dispatchEvent(new Event('change'));
        toast(t('rn.hiddenAll'));
      } else {
        await ctx.setRenewHidden(order, { end: renewal.period.end, until: null });
        toast(t('rn.hiddenOne', { po: order.number }));
      }
      return true;
    },
  });
}
