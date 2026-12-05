// This month's receipt on a PO's page (1.21): where it stands, what it means, the last months one by one (received on
// which day, not required, missed, still missing, not known; locked once finance validated them), and the user's
// choice: not required this month (or last month, while finance has not validated it), or required again.
import { h, icon } from './dom.js';
import { busyClick, toast } from './components.js';
import { t, getLanguage } from '../lib/i18n.js';
import { todayIso } from '../lib/format.js';
import {
  addMonths, monthStatus, monthsOfOrder, validationDate, validationDayOf, inValidationWindow, ymOf,
} from '../lib/receipt-months.js';
import { phaseText, hintText, adviceText } from './lifecycle.js';

// Months the strip shows: this one and the five before (never before the PO was approved).
const STRIP = 6;
const isoDay = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : '');

const locale = () => (getLanguage() === 'fr' ? 'fr-FR' : 'en-GB');
const monthName = (ym, month = 'long') => new Intl.DateTimeFormat(locale(), { month }).format(new Date(`${ym}-01T00:00:00`));
const dayMonth = (iso) => new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short' }).format(new Date(`${iso}T00:00:00`));

// Each month of the strip: { ym, kind ('received', 'notRequired', 'missed', 'missing', 'unknown', 'current'), day,
// locked, until }. `period`: the PO's ({ start, end }) when known.
export function monthsStrip(ctx, order, life, today = todayIso()) {
  const vd = validationDayOf(ctx.settings);
  const entry = monthsOfOrder(ctx.receiptMonths, order);
  const month = today.slice(0, 7);
  const approved = ymOf(isoDay(order.raw?.dateValidation) || isoDay(order.date));
  const last = isoDay(order.raw?.dateReception);
  const lastYm = (Number(order.received) || 0) > 0 ? ymOf(last) : '';
  const p = life.hint?.params || {};
  const expected = (ym) => (!p.start || p.start.slice(0, 7) <= ym) && (!p.end || p.end.slice(0, 7) >= ym);
  const out = [];
  for (let i = STRIP - 1; i >= 0; i -= 1) {
    const ym = addMonths(month, -i);
    if (approved && ym < approved) continue;
    const until = validationDate(ym, vd);
    const locked = today > until;
    if (ym === month) {
      out.push({ ym, kind: 'current', locked: false, until });
      continue;
    }
    const status = lastYm === ym ? 'received' : monthStatus(entry, ym);
    if (status === 'received') out.push({ ym, kind: 'received', day: entry?.got?.[ym]?.day || last, locked, until });
    else if (status === 'notRequired') out.push({ ym, kind: 'notRequired', locked, until });
    // No receipt for sure: the record says so, or Talentia's latest receipt (or none at all) comes before.
    else if ((status === 'none' || (lastYm ? lastYm < ym : !(Number(order.received) > 0))) && expected(ym)) {
      out.push({ ym, kind: locked ? 'missed' : 'missing', locked, until });
    } else out.push({ ym, kind: 'unknown', locked, until });
  }
  return out;
}

const MARKS = Object.freeze({ received: 'check', notRequired: 'eyeOff', missed: 'x', missing: 'alert', unknown: null, current: null });

function stripEl(items, life) {
  return h('ol', { class: 'rm-strip', 'aria-label': t('rm.strip'), 'data-testid': 'rm-strip' }, ...items.map((m) => {
    const name = monthName(m.ym);
    const text = m.kind === 'current' ? `${name}: ${phaseText(life)}`
      : t(`rm.s.${m.kind}`, { month: name, day: m.day ? dayMonth(m.day) : '', until: dayMonth(m.until) });
    const title = m.locked ? `${text} · ${t('rm.s.locked', { until: dayMonth(m.until) })}` : text;
    return h('li', {
      class: `rm-month ${m.kind}${m.kind === 'current' ? ` tone-${life.tone}` : ''}`, 'data-ym': m.ym, 'data-kind': m.kind, 'data-locked': m.locked ? '1' : null,
      'data-tip': title, 'data-testid': 'rm-month',
    },
    h('span', { class: 'rm-name' }, monthName(m.ym, 'short')),
    h('span', { class: 'rm-mark', 'aria-hidden': 'true' }, MARKS[m.kind] ? icon(MARKS[m.kind], { size: 12 }) : m.kind === 'current' ? h('span', { class: 'lc-dot' }) : '·'),
    m.day ? h('span', { class: 'rm-day' }, String(Number(m.day.slice(8, 10)))) : null,
    m.locked ? icon('lock', { size: 10, cls: 'rm-lock' }) : null,
    h('span', { class: 'sr-only' }, title));
  }));
}

// The receipt step's box on the PO's page. `onChange()`: draws the page again once a month was marked.
export function monthBox(ctx, order, life, { onChange } = {}) {
  if (!life.month || !['due', 'late', 'notStarted', 'missing', 'notRequired', 'received'].includes(life.month)) return null;
  const today = todayIso();
  const month = today.slice(0, 7);
  const prev = addMonths(month, -1);
  const entry = monthsOfOrder(ctx.receiptMonths, order);
  const mark = (ym, on, testId, label) => h('button', {
    type: 'button', class: 'btn sm', 'data-testid': testId, title: on ? t('rm.notRequiredTip') : null,
    onclick: busyClick(async () => {
      await ctx.setNotRequired(order, ym, on);
      toast(t(on ? 'rm.marked' : 'rm.unmarked', { month: monthName(ym), po: order.number }));
      onChange?.();
    }),
  }, icon(on ? 'eyeOff' : 'refresh', { size: 14 }), label);
  const buttons = [];
  if (life.month !== 'received') {
    buttons.push(entry?.nr?.[month] ? mark(month, false, 'rm-required', t('rm.required')) : mark(month, true, 'rm-not-required', t('rm.notRequired')));
  }
  if (inValidationWindow(today, validationDayOf(ctx.settings))) {
    if (entry?.nr?.[prev]) buttons.push(mark(prev, false, 'rm-required-prev', t('rm.requiredPrev', { month: monthName(prev) })));
    else if (life.month === 'missing') buttons.push(mark(prev, true, 'rm-not-required-prev', t('rm.notRequiredPrev', { month: monthName(prev) })));
  }
  return h('div', { class: `rm-box tone-${life.tone}`, 'data-testid': 'rm-box', 'data-month': life.month },
    h('div', { class: 'rm-state' }, h('span', { class: 'lc-dot', 'aria-hidden': 'true' }), h('b', null, phaseText(life))),
    h('p', { class: 'rm-hint' }, hintText(life, { advice: false, amounts: false })),
    life.advice ? h('p', { class: 'rm-advice', 'data-testid': 'rm-advice', 'data-level': life.level }, icon(life.level === 'prepare' ? 'info' : 'alert', { size: 14 }),
      h('span', null, adviceText(life))) : null,
    h('div', { class: 'rm-strip-row' }, stripEl(monthsStrip(ctx, order, life, today), life),
      h('span', { class: 'rm-help-tip', tabindex: '0', role: 'note', 'data-tip': t('rm.stripHelp'), 'aria-label': t('rm.stripHelp'), 'data-testid': 'rm-help' }, icon('info', { size: 14 }))),
    buttons.length ? h('div', { class: 'tl-actions' }, ...buttons) : null);
}
