// Follow-ups on screen (1.66, lib/followups.js): what this browser keeps of the user's chasing, every tab following.
//   followupBlock  a PO's page: chased when and to whom, the day to check it again (a date, +3 days, none), forget it;
//                  "Ask to receive / approve"; and, for an approved PO, its receipt calendar (ui/receipt-calendar.js)
//   followupsCard  Home: the POs whose next check is today or past ("To check again today"), each opened, put off three
//                  days or done
import { h, icon, keepFocus, commitWhenWhole } from './dom.js';
import { busyClick, toast } from './components.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import * as store from '../lib/store.js';
import {
  followupsOf, followupOf, lastChase, withChase, withNext, withoutFollowup, snoozed, dueFollowups, isDay,
} from '../lib/followups.js';
import { displayDate, todayIso } from '../lib/format.js';
import { orderKey } from '../lib/po-key.js';
import { isOn } from '../lib/features.js';
import { lifeOf, dayMonth } from './lifecycle.js';
import { chaseChoices, openChase } from './chase.js';
import { knownName } from './people.js';
import { poCalendar } from './receipt-calendar.js';

export const SNOOZE_DAYS = 3;

// ---------------------------------------------------------------- what this browser keeps

let cache = null;
let reading = null;
let stop = null;
// Says 'change' when the follow-ups change (here or in another tab).
export const followupEvents = new EventTarget();
const changed = (value) => {
  cache = followupsOf(value);
  followupEvents.dispatchEvent(new Event('change'));
};
// Followed once asked for (the store's area is the demo's by then, when it is one).
function follow() {
  stop ||= store.onChange((changes) => {
    if (changes[store.KEYS.followups]) changed(changes[store.KEYS.followups].newValue);
  });
}

// The follow-ups as kept (read once, then followed).
export async function loadFollowups() {
  follow();
  if (cache) return cache;
  reading ||= store.get(store.KEYS.followups, {}).then((v) => {
    cache ||= followupsOf(v);
    return cache;
  }).finally(() => { reading = null; });
  return reading;
}
// What was read last (empty before the first read).
export const followupsNow = () => cache || {};

// Changes them (`fn(value)` → the value to keep) in one save; resolves to the follow-ups now.
export async function saveFollowups(fn) {
  follow();
  const saved = await store.update(store.KEYS.followups, (v) => fn(v), {});
  changed(saved);
  return cache;
}

// `orders` chased (ui/chase.js): { to, kind, by, next }.
export const recordChases = (orders, chase) => saveFollowups((v) => withChase(v, orders, chase));

// A listener on the follow-ups for `el`: gone once `el` left the page.
function whileShown(el, fn) {
  const on = () => {
    if (!el.isConnected) {
      followupEvents.removeEventListener('change', on);
      return;
    }
    fn();
  };
  followupEvents.addEventListener('change', on);
}

// "Chased 3 Dec · asmith (to receive)".
export function chaseText(c) {
  if (!c) return '';
  return t('fu.chased', { when: dayMonth(todayIso(new Date(c.at))), name: (c.to?.login && knownName(c.to.login)) || c.to?.name || c.to?.login || '—', kind: t(`fu.kind.${c.kind}`) });
}

// ---------------------------------------------------------------- a PO's page

// The follow-up row of `order`'s page (and its receipt calendar once approved): drawn again as the follow-ups change.
// `life`: the PO's lifecycle as the page opened.
export function followupBlock(ctx, order) {
  if (!order?.number || !isOn(ctx.settings, 'team')) return null;
  const el = h('section', { class: 'fu-block', 'data-testid': 'po-followup', 'aria-label': t('fu.title') });
  const dateId = `fu-next-${orderKey(order).replace(/[^A-Za-z0-9_-]/g, '-')}`;
  const save = (fn) => saveFollowups(fn).catch((err) => toast(String(err?.message || err), 'bad', 6000));
  const calendar = poCalendar(ctx, order);
  function draw() {
    const entry = followupOf(followupsNow(), order);
    const last = lastChase(entry);
    const life = lifeOf(ctx, { order });
    const choices = chaseChoices(ctx, [{ order, life }]);
    const input = h('input', {
      type: 'date', class: 'input fu-date', id: dateId, value: entry?.next || '', min: todayIso(), 'data-testid': 'fu-next-input',
    });
    commitWhenWhole(input, () => {
      const next = input.value;
      if (next === (entry?.next || '') || (next && !(isDay(next) && next >= '2000'))) return;
      save((v) => withNext(v, order, next || null));
    });
    keepFocus(el, () => el.replaceChildren(
      h('div', { class: 'fu-row' },
        h('span', { class: 'fu-title' }, icon('clock', { size: 14 }), h('b', null, t('fu.title'))),
        h('span', { class: 'fu-last', 'data-testid': 'fu-last', title: entry?.chases?.length > 1 ? entry.chases.map(chaseText).join('\n') : null },
          last ? chaseText(last) : t('fu.never'), entry?.chases?.length > 1 ? h('span', { class: 'muted' }, ` · ${tn('fu.times', entry.chases.length)}`) : null),
        h('span', { class: 'fu-next' },
          h('label', { for: dateId }, t('fu.next')), input,
          h('button', {
            type: 'button', class: 'btn sm ghost', 'data-testid': 'fu-plus', title: t('fu.plusTip', { n: SNOOZE_DAYS }),
            onclick: busyClick(() => save((v) => snoozed(v, order, SNOOZE_DAYS, entry?.next && entry.next > todayIso() ? entry.next : todayIso()))),
          }, t('fu.plus', { n: SNOOZE_DAYS })),
          entry?.next ? h('button', {
            type: 'button', class: 'btn sm ghost', 'data-testid': 'fu-next-clear', title: t('fu.nextClear'), 'aria-label': t('fu.nextClear'),
            onclick: busyClick(() => save((v) => withNext(v, order, null))),
          }, icon('x', { size: 13 })) : null),
        h('span', { class: 'fu-actions' },
          ...choices.map((c) => h('button', {
            type: 'button', class: 'btn sm', 'data-testid': `fu-chase-${c.kind}`, title: t(`ch.ask.${c.kind}Tip`),
            onclick: () => openChase(ctx, { kind: c.kind, entries: c.entries }),
          }, icon('send', { size: 13 }), t(`ch.ask.${c.kind}`))),
          entry ? h('button', {
            type: 'button', class: 'btn sm ghost', 'data-testid': 'fu-clear', title: t('fu.clearTip'),
            onclick: busyClick(() => save((v) => withoutFollowup(v, order))),
          }, icon('trash', { size: 13 }), t('fu.clear')) : null)),
      calendar));
  }
  draw();
  loadFollowups().then(draw).catch(() => {});
  whileShown(el, draw);
  return el;
}

// ---------------------------------------------------------------- Home

// "To check again today": the POs whose next check has come, each opened (`open(order)`, when its PO is in Talentia's
// lists), put off SNOOZE_DAYS days, or done (no next check). Hidden while there is none. Follows the follow-ups.
export function followupsCard(ctx, { open = null } = {}) {
  const el = h('section', { class: 'home-section fu-card', 'data-testid': 'home-followups', 'aria-labelledby': 'home-followups-title', hidden: true });
  const lang = getLanguage();
  const save = (fn) => saveFollowups(fn).catch((err) => toast(String(err?.message || err), 'bad', 6000));
  function draw() {
    const today = todayIso();
    const due = isOn(ctx.settings, 'team') ? dueFollowups(followupsNow(), today) : [];
    el.hidden = !due.length;
    if (!due.length) {
      el.replaceChildren();
      return;
    }
    const orders = new Map((ctx.service?.orders || []).map((o) => [orderKey(o), o]));
    keepFocus(el, () => el.replaceChildren(
      h('div', { class: 'home-title' }, h('h2', { id: 'home-followups-title' }, tn('fu.homeTitle', due.length)), h('p', null, t('fu.homeText'))),
      h('ul', { class: 'card fu-list' }, ...due.map(({ key, number, entry }) => {
        const order = orders.get(key) || null;
        const ref = order || { company: key.split('|')[0], number };
        const late = entry.next < today;
        return h('li', { class: 'fu-item', 'data-testid': 'fu-item', 'data-po': number },
          h('div', { class: 'grow' },
            h('div', { class: 'fu-po' }, h('b', null, t('tl.poNumber', { po: number })), order?.description ? h('span', null, ` · ${order.description}`) : null),
            h('div', { class: 'sub' }, [chaseText(lastChase(entry)), late ? t('fu.since', { date: displayDate(entry.next, lang) }) : t('fu.today')].filter(Boolean).join(' · '))),
          h('div', { class: 'fu-item-actions' },
            order && open ? h('button', { type: 'button', class: 'btn sm', 'data-testid': 'fu-open', onclick: () => open(order) }, icon('file', { size: 13 }), t('fu.open')) : null,
            h('button', {
              type: 'button', class: 'btn sm', 'data-testid': 'fu-snooze', title: t('fu.plusTip', { n: SNOOZE_DAYS }),
              onclick: busyClick(() => save((v) => snoozed(v, ref, SNOOZE_DAYS, today))),
            }, icon('clock', { size: 13 }), t('fu.plus', { n: SNOOZE_DAYS })),
            h('button', {
              type: 'button', class: 'btn sm', 'data-testid': 'fu-done', title: t('fu.doneTip'),
              onclick: busyClick(() => save((v) => withNext(v, ref, null))),
            }, icon('check', { size: 13 }), t('fu.done'))));
      }))));
  }
  loadFollowups().then(draw).catch(() => {});
  whileShown(el, draw);
  draw();
  // Home's redraws too (1.93.1): Open shows once the PO's list is read.
  el.redraw = draw;
  return el;
}
