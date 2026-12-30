// Received against time on screen (lib/pace.js).
//   paceCard   PO details: how much of the period is gone, a bar of the ordered amount with today's mark on the period,
//              what is invoiced (and expected by now), what it means, and the period with a way to set it. What is
//              received and still to receive are the page's key figures (1.62): not said again here.
//   paceMeter  lists and PO lines: a small bar of what is received, with today's mark on the period
// The user's own periods are kept on this computer (store.KEYS.periods: "company|PO number" → { start, end, at }) and
// in backups; Talentia is never changed.
import { autoReceived } from '../lib/auto-receipt.js';
import { h, icon } from './dom.js';
import { busyClick, toast } from './components.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import { displayMoney, displayDate, displayNumber, todayIso, isValidIso, numberFormat, localeOf } from '../lib/format.js';
import { unitName } from '../lib/po-rates.js';
import * as store from '../lib/store.js';
import { poPeriod, periodKey, receivedPace, checkPeriod, isoDay, pctText } from '../lib/pace.js';

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const at = (share) => `${(Math.max(0, Math.min(1, share || 0)) * 100).toFixed(2)}%`;
// Where today's mark means something: not once everything is received, closed, or nothing was ordered.
const TIMED = new Set(['onPace', 'ahead', 'behind', 'late', 'notStarted', 'pending']);
const STATUS_ICONS = Object.freeze({
  onPace: 'check', ahead: 'trendUp', behind: 'trendDown', late: 'clock', notStarted: 'calendar', done: 'check', over: 'alert', closed: 'lock', auto: 'zap',
});
let editors = 0;

const approvedOf = (order) => String(order?.status ?? '') === '2' || (Number(order?.received) || 0) > 0;
const closedOf = (order) => order?.raw?.isSolde === true || order?.raw?.isSolde === 'true';

// A Talentia PO against its period (`saved`: the user's own period for it, if any; `withPeriod` false: no period).
export function paceOf(order, saved = null, today = todayIso(), { withPeriod = true } = {}) {
  return receivedPace({ amount: order?.amount, received: order?.received, invoiced: order?.invoiced, closed: closedOf(order), approved: approvedOf(order), auto: autoReceived(order) },
    withPeriod ? poPeriod(order, saved) : null, today);
}

export function savedPeriodOf(periods, order) {
  const key = periodKey(order);
  const p = isMap(periods) && Object.hasOwn(periods, key) ? periods[key] : null;
  return isMap(p) && !checkPeriod(p) ? p : null;
}

function meterTip(p, lang) {
  const parts = [t('pace.tip.received', { amount: displayMoney(p.received, lang), pct: pctText(p.receivedShare, lang) })];
  if (p.time && TIMED.has(p.status)) parts.push(t('pace.tip.elapsed', { pct: pctText(p.time.share, lang) }));
  if (STATUS_ICONS[p.status]) parts.push(t(`pace.status.${p.status}`));
  return parts.join(' · ');
}

// A small bar of what is received (colored by how it keeps pace) with today's mark on the period; the numbers on hover.
export function paceMeter(p, { testId = 'pace-meter', note = '' } = {}) {
  const lang = getLanguage();
  const tip = [note, meterTip(p, lang)].filter(Boolean).join(' · ');
  const mark = p.time && TIMED.has(p.status) ? p.time.share : null;
  return h('div', { class: 'meter', 'data-tone': p.tone, 'data-status': p.status, role: 'img', title: tip, 'aria-label': tip, 'data-testid': testId },
    h('span', { class: 'meter-track' },
      h('span', { class: 'fill', style: { width: at(Math.min(1, p.receivedShare ?? 0)) } }),
      mark != null ? h('span', { class: 'tick', style: { left: at(mark) } }) : null),
    h('span', { class: 'pct' }, pctText(p.receivedShare, lang)));
}

// A list's bar for a PO: against its period (`periods`: the user's), or only what is received (`timed` false: the pace
// against time turned off, lib/features.js).
export const orderMeter = (order, periods, { timed = true } = {}) => paceMeter(timed ? paceOf(order, savedPeriodOf(periods, order)) : paceOf(order, null, todayIso(), { withPeriod: false }));

// A PO line against its PO's period (`pace`: the PO's).
export function lineMeter(line, pace) {
  const lang = getLanguage();
  const lp = receivedPace({ amount: line.amount, received: line.receivedAmount, closed: pace?.status === 'closed', approved: pace?.status !== 'pending', auto: pace?.status === 'auto' },
    pace?.period || null, pace?.today || todayIso());
  const note = Number(line.quantity) > 0
    ? t('pace.tip.quantity', { received: displayNumber(Number(line.receivedQuantity) || 0, lang), quantity: displayNumber(line.quantity, lang), unit: unitName(line.unit, line.quantity, lang) }).replace(/\s+/g, ' ').trim()
    : '';
  return paceMeter(lp, { testId: 'line-meter', note });
}

// ---------------------------------------------------------------- PO details

function chip(p) {
  const name = STATUS_ICONS[p.status];
  return name ? h('span', { class: 'pace-chip', 'data-testid': 'pace-status', 'data-status': p.status }, icon(name, { size: 13 }), t(`pace.status.${p.status}`)) : null;
}

// The time gone on its period, once there is one (its period row says when there is none, 1.62).
function figures(p, lang, { timed = true } = {}) {
  if (!timed || !p.time) return null;
  const figure = (cls, value, label, sub, testId) => h('div', { class: `pace-kpi ${cls}`.trim(), 'data-testid': testId },
    h('div', { class: 'v' }, value), h('div', { class: 'k' }, label), sub ? h('div', { class: 's' }, sub) : null);
  const time = p.time;
  let when = '';
  if (time?.startsIn > 0) when = tn('pace.startsIn', time.startsIn);
  else if (time?.endedAgo > 0) when = tn('pace.endedAgo', time.endedAgo);
  else if (time) when = tn('pace.daysLeft', time.left);
  return h('div', { class: 'pace-kpis one' }, figure('', pctText(time.share, lang), t('pace.kpi.elapsed'), when, 'pace-kpi-time'));
}

function chartLabel(p, lang, timed) {
  return [
    t('pace.aria.received', { pct: pctText(p.receivedShare, lang) }),
    t('pace.aria.invoiced', { pct: pctText(p.invoicedShare, lang) }),
    !timed ? null : p.time ? t('pace.aria.elapsed', { pct: pctText(p.time.share, lang) }) : t('pace.kpi.noPeriod'),
  ].filter(Boolean).join(', ');
}

// One bar, two scales: the ordered amount (what is received fills it) and the period (today's mark). The stripes are
// the difference: what time alone would have received more (behind), or what was received ahead of it.
function chart(p, lang, { timed = true } = {}) {
  const got = Math.min(1, p.receivedShare ?? 0);
  const mark = p.time && TIMED.has(p.status) ? p.time.share : null;
  const edge = mark == null ? '' : mark < 0.1 ? ' start' : mark > 0.9 ? ' end' : '';
  const gap = mark != null && Math.abs(got - mark) >= 0.005
    ? h('span', { class: `gap ${got < mark ? 'short' : 'over'}`, style: { left: at(Math.min(got, mark)), width: at(Math.abs(got - mark)) } }) : null;
  const ends = p.period ? [displayDate(p.period.start, lang), displayDate(p.period.end, lang)] : [pctText(0, lang), pctText(1, lang)];
  return h('div', { class: `pace-chart${mark != null ? ' timed' : ''}`, role: 'img', 'aria-label': chartLabel(p, lang, timed), 'data-testid': 'pace-chart' },
    h('div', { class: 'pace-bars' },
      h('div', { class: 'pace-track rec', 'data-testid': 'pace-bar' }, h('span', { class: 'fill', style: { width: at(got) } }), gap),
      h('div', { class: 'pace-track inv' }, h('span', { class: 'fill', style: { width: at(Math.min(1, p.invoicedShare ?? 0)) } })),
      mark != null ? h('div', { class: `pace-now${edge}`, style: { left: at(mark) }, 'data-testid': 'pace-now' }, h('span', null, t('pace.today'))) : null),
    h('div', { class: 'pace-axis' }, h('span', null, ends[0]), h('span', null, ends[1])));
}

// The bar's legend: what is received, what is invoiced, and what time alone would have received by now.
function amounts(p, lang) {
  const row = (cls, label, amount, share, testId) => h('div', { class: `pace-row ${cls}`, 'data-testid': testId },
    h('span', { class: 'sw', 'aria-hidden': 'true' }), h('span', { class: 'k' }, label),
    h('span', { class: 'v' }, amount == null ? '' : displayMoney(amount, lang)), h('span', { class: 'p' }, pctText(share, lang)));
  return h('div', { class: 'pace-legend' },
    row('rec', t('pace.legend.received'), p.received, p.receivedShare, 'pace-received'),
    row('inv', t('pace.legend.invoiced'), p.invoiced, p.invoicedShare, 'pace-invoiced'),
    p.expected != null && TIMED.has(p.status) && p.time.share > 0 ? row('exp', t('pace.legend.expected'), p.expected, p.time.share, 'pace-expected') : null);
}

// What the numbers mean, in a sentence or two. Estimates (against time, at this pace) are in whole euros.
function meaning(p, lang) {
  const money = (n) => displayMoney(n, lang);
  const about = (n) => numberFormat(localeOf(lang), { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(Math.round(n));
  const pct = (n) => pctText(n, lang);
  const date = (d) => displayDate(d, lang);
  const elapsed = p.time ? pct(p.time.share) : '';
  let parts = [];
  switch (p.status) {
    case 'onPace': parts = [t('pace.why.onPace', { received: pct(p.receivedShare), elapsed })]; break;
    case 'behind':
      parts = [p.received > 0 ? t('pace.why.behind', { gap: about(-p.gap), received: pct(p.receivedShare), elapsed }) : t('pace.why.nothingYet', { elapsed }),
        p.atEnd != null ? t('pace.why.atEnd', { amount: about(p.atEnd), pct: pct(p.atEnd / p.ordered), end: date(p.period.end) }) : ''];
      break;
    case 'ahead':
      parts = p.time.startsIn > 0 ? [t('pace.why.early', { received: pct(p.receivedShare), start: date(p.period.start) })]
        : [t('pace.why.ahead', { gap: about(p.gap), received: pct(p.receivedShare), elapsed }), p.runsOutOn ? t('pace.why.runsOut', { date: date(p.runsOutOn) }) : ''];
      break;
    case 'late': parts = [t('pace.why.late', { end: date(p.period.end), amount: money(p.toReceive), pct: pct(p.toReceive / p.ordered) })]; break;
    case 'notStarted': parts = [t('pace.why.notStarted', { start: date(p.period.start) })]; break;
    case 'over': parts = [t('pace.why.over', { amount: money(p.received - p.ordered) })]; break;
    case 'closed': parts = [t('pace.why.closed', { amount: money(p.toReceive) })]; break;
    case 'pending': parts = [t('pace.why.pending')]; break;
    case 'auto': parts = [t('pace.why.auto')]; break;
    default: return null;
  }
  return h('div', { class: 'pace-why', 'data-testid': 'pace-why' }, icon(STATUS_ICONS[p.status] || 'info', { size: 16 }), h('div', null, parts.filter(Boolean).join(' ')));
}

// The PO details card of a Talentia PO. `onRender(pace)` follows each drawing (the lines use the same period and day).
// The user's period for the PO follows changes made in other PO Boost tabs while the dialog is open, and the card moves on
// with the calendar (a dialog left open overnight); `dispose()` stops both. `timed` false (the pace against time turned
// off): what is received and invoiced only, no period.
export function paceCard(order, { onRender = null, testId = 'po-received', timed = true, draft = null } = {}) {
  const lang = getLanguage();
  const key = periodKey(order);
  const el = h('section', { class: 'review-block pace', 'data-testid': testId, 'data-status': 'loading', 'aria-busy': 'true' },
    h('h4', null, t('pace.title')),
    // Still: a read of this browser, quick, while the PO's lines (shimmering) wait for Talentia.
    h('div', { class: 'pd-skeleton' }, h('span', { class: 'sr-only' }, t('pace.loading')),
      ...[0, 1, 2].map(() => h('div', { class: 'skeleton still', 'aria-hidden': 'true' }))));
  let saved = null;
  // The user's periods: 'loading', 'ok' or 'failed'. Unread, time is not compared: their period could be missed.
  let reading = 'loading';
  let changesSeen = 0;
  let pace = null;
  let day = todayIso();
  let editing = false;
  // A save or removal running: until it ends, the editor stays as it is, its fields and buttons disabled.
  let busy = false;
  let disposed = false;
  // An editor handed over by the card this one replaces (PO details opened again), same PO and same data.
  let handed = draft && draft.key === key && draft.owner === store.adoptedGeneration() && timed ? draft : null;
  let takeDraft = null;
  if (handed) editing = true;

  const savedOf = (all) => {
    const p = isMap(all) && Object.hasOwn(all, key) ? all[key] : null;
    return isMap(p) && !checkPeriod(p) ? p : null;
  };
  const same = (a, b) => (a?.start || '') === (b?.start || '') && (a?.end || '') === (b?.end || '');
  const changeBtn = () => el.querySelector('[data-testid="pace-change"], [data-testid="pace-set"]');

  function openEditor() {
    if (busy || disposed) return;
    editing = true;
    render();
    el.querySelector('[data-testid="pace-start"]')?.focus();
  }
  function closeEditor() {
    if (busy) return;
    editing = false;
    render();
    changeBtn()?.focus();
  }

  async function read() {
    const seen = changesSeen;
    let all;
    try {
      all = await store.get(store.KEYS.periods, {});
    } catch {
      if (changesSeen === seen) reading = 'failed';
      render();
      return;
    }
    // A change seen meanwhile is newer than what was read.
    if (changesSeen === seen) saved = savedOf(all);
    reading = 'ok';
    render();
  }

  function periodRow() {
    if (editing) return editor();
    if (reading === 'failed') {
      return h('div', { class: 'pace-period failed', 'data-testid': 'pace-period', 'data-source': 'unread' }, icon('alert', { size: 16 }),
        h('div', { class: 'grow' }, h('div', { class: 'range' }, t('pace.unread')), h('div', { class: 'src' }, t('pace.unreadHint'))),
        h('button', { type: 'button', class: 'btn sm', 'data-testid': 'pace-retry', onclick: busyClick(read) }, icon('refresh', { size: 14 }), t('s.retry')));
    }
    const p = pace.period;
    if (!p) {
      if (!TIMED.has(pace.status) && pace.status !== 'noPeriod') return null;
      return h('div', { class: 'pace-period none', 'data-testid': 'pace-period', 'data-source': 'none' }, icon('calendar', { size: 16 }),
        h('div', { class: 'grow' }, h('div', { class: 'range' }, t('pace.noPeriod')), h('div', { class: 'src' }, t('pace.noPeriodHint'))),
        h('button', { type: 'button', class: 'btn sm primary', 'data-testid': 'pace-set', onclick: openEditor }, icon('calendar', { size: 14 }), t('pace.set')));
    }
    const source = p.source === 'saved' ? t('pace.src.saved') : p.source === 'description' ? t('pace.src.description', { label: p.label }) : t('pace.src.dates');
    return h('div', { class: 'pace-period', 'data-testid': 'pace-period', 'data-source': p.source }, icon('calendar', { size: 16 }),
      h('div', { class: 'grow' },
        h('div', { class: 'range' }, t('pace.range', { start: displayDate(p.start, lang), end: displayDate(p.end, lang) }),
          h('span', { class: 'muted' }, ` · ${tn('pace.days', pace.time.total)}`)),
        h('div', { class: 'src' }, source)),
      h('button', { type: 'button', class: 'btn sm ghost', 'data-testid': 'pace-change', title: t('pace.changeTip'), onclick: openEditor },
        icon('edit', { size: 14 }), t('pace.change')));
  }

  // First and last day, checked as they are typed; Enter saves, Escape cancels (the dialog stays open).
  function editor() {
    const n = ++editors;
    const from = handed;
    handed = null;
    const current = pace.period;
    // The period saved as the editor opened: another one saved or removed meanwhile is never written over unsaid.
    let opened = from ? from.opened : saved;
    let note = from?.note || '';
    const limits = { min: '2000-01-01', max: '2099-12-31' };
    const startIn = h('input', { type: 'date', class: 'input', id: `pace-start-${n}`, ...limits, value: from ? from.defaults[0] : current?.start || isoDay(order.date) || todayIso(), 'data-testid': 'pace-start' });
    const endIn = h('input', { type: 'date', class: 'input', id: `pace-end-${n}`, ...limits, value: from ? from.defaults[1] : current?.end || '', 'data-testid': 'pace-end' });
    if (from) {
      startIn.value = from.start;
      endIn.value = from.end;
    }
    const error = h('div', { class: 'pace-error', role: 'alert', 'data-testid': 'pace-error', hidden: true });
    const value = () => ({ start: startIn.value, end: endIn.value });
    let controls = [];
    takeDraft = () => ({
      key, owner: store.adoptedGeneration(), start: startIn.value, end: endIn.value,
      defaults: [startIn.defaultValue, endIn.defaultValue], opened, note,
    });
    // One write at a time; meanwhile nothing in the editor can be changed, canceled or sent again.
    async function write(change, after, message, { removing = false } = {}) {
      if (busy) return;
      busy = true;
      const had = document.activeElement;
      for (const c of controls) c.disabled = true;
      const resume = () => {
        busy = false;
        for (const c of controls) c.disabled = false;
        if (form.contains(had)) had.focus();
      };
      let other = null;
      try {
        await store.update(store.KEYS.periods, (all) => {
          const now = savedOf(all);
          if (same(now, opened) || (removing && !now)) return change(all);
          other = { period: now };
          return all;
        }, {});
      } catch (err) {
        resume();
        check();
        throw err;
      }
      if (other) {
        opened = saved = other.period;
        const period = opened && t('pace.range', { start: displayDate(opened.start, lang), end: displayDate(opened.end, lang) });
        note = !opened ? t('pace.changedGone') : t(removing ? 'pace.changedRemove' : 'pace.changed', { period });
        if (disposed) {
          busy = false;
          toast(note, 'bad', 10000);
          return;
        }
        resume();
        if (removeBtn) removeBtn.hidden = !opened;
        render();
        check();
        return;
      }
      busy = false;
      after();
      toast(message);
      if (disposed) return;
      editing = false;
      render();
      changeBtn()?.focus();
    }
    const saveBtn = h('button', {
      type: 'button', class: 'btn sm primary', 'data-testid': 'pace-save',
      onclick: busyClick(async () => {
        const v = value();
        if (check()) return;
        const at = Date.now();
        // With the PO's description: a backup fingerprints the PO with it (lib/marks.js).
        const record = { start: v.start, end: v.end, at, desc: String(order.description || '') };
        await write((all) => ({ ...(isMap(all) ? all : {}), [key]: record }), () => { saved = record; }, t('pace.saved'));
      }),
    }, icon('check', { size: 14 }), t('g.save'));
    const cancelBtn = h('button', { type: 'button', class: 'btn sm', 'data-testid': 'pace-cancel', onclick: () => closeEditor() }, t('g.cancel'));
    const removeBtn = saved ? h('button', {
      type: 'button', class: 'btn sm ghost danger', 'data-testid': 'pace-remove', title: t('pace.removeTip'),
      onclick: busyClick(() => write((all) => {
        const next = { ...(isMap(all) ? all : {}) };
        delete next[key];
        return next;
      }, () => { saved = null; }, t('pace.removed'), { removing: true })),
    }, icon('trash', { size: 14 }), t('pace.remove')) : null;
    // The last day at the end of the year: 31 December of this year (of the first day's year, when later).
    const yearEnd = () => {
      const year = Math.max(Number(todayIso().slice(0, 4)), Number(String(startIn.value).slice(0, 4)) || 0);
      return `${year}-12-31`;
    };
    const endOfYearBtn = h('button', {
      type: 'button', class: 'link-btn', 'data-testid': 'pace-end-of-year', title: t('pace.endOfYearTip'),
      onclick: () => {
        endIn.value = yearEnd();
        check();
      },
    }, t('pace.endOfYear'));
    controls = [startIn, endIn, endOfYearBtn, removeBtn, cancelBtn, saveBtn].filter(Boolean);
    function check() {
      endIn.min = isValidIso(startIn.value) ? startIn.value : limits.min;
      const problem = checkPeriod(value());
      const shown = problem && problem !== 'missing' ? problem : null;
      // Dates changed and not saved: asked before PO Boost reloads (ui/update-prompt.js).
      if (startIn.value !== startIn.defaultValue || endIn.value !== endIn.defaultValue) form.dataset.unsaved = 'period';
      else delete form.dataset.unsaved;
      const text = shown ? t(`pace.err.${shown}`) : note;
      error.hidden = !text;
      error.textContent = text;
      if (!busy) saveBtn.disabled = !!problem;
      startIn.setAttribute('aria-invalid', String(shown === 'range' || shown === 'long'));
      endIn.setAttribute('aria-invalid', String(!!shown));
      return problem;
    }
    const typed = () => {
      note = '';
      check();
    };
    for (const input of [startIn, endIn]) {
      input.addEventListener('input', typed);
      input.addEventListener('change', typed);
    }
    const form = h('div', {
      class: 'pace-edit', 'data-testid': 'pace-editor', 'data-escape': 'own',
      onkeydown: (e) => {
        if (e.key !== 'Escape' && !(e.key === 'Enter' && e.target.tagName === 'INPUT')) return;
        e.preventDefault();
        if (busy) return;
        if (e.key === 'Escape') closeEditor();
        else if (!saveBtn.disabled) saveBtn.click();
      },
    },
    h('div', { class: 'pace-edit-fields' },
      h('div', { class: 'field' }, h('label', { for: startIn.id }, t('pace.start')), startIn),
      h('div', { class: 'field' }, h('div', { class: 'field-row' }, h('label', { for: endIn.id }, t('pace.end')), h('span', { class: 'tail' }, endOfYearBtn)), endIn)),
    error,
    h('div', { class: 'pace-edit-foot' }, h('span', { class: 'hint' }, t('pace.editHint')), removeBtn, cancelBtn, saveBtn));
    check();
    return form;
  }

  function render() {
    if (disposed || reading === 'loading') return;
    day = todayIso();
    pace = reading === 'failed' || !timed ? paceOf(order, null, day, { withPeriod: false }) : paceOf(order, saved, day);
    el.dataset.status = pace.status;
    el.dataset.tone = pace.tone;
    el.removeAttribute('aria-busy');
    // An editor open already stays where it is, with what is typed and the keyboard's focus; the rest is drawn around it.
    const open = editing ? el.querySelector(':scope > .pace-edit') : null;
    const parts = [
      h('div', { class: 'pace-head' }, h('h4', null, t('pace.title')), timed ? chip(pace) : null),
      figures(pace, lang, { timed }), chart(pace, lang, { timed }), amounts(pace, lang), timed ? meaning(pace, lang) : null, !open && timed ? periodRow() : null,
    ].filter(Boolean);
    if (open) {
      for (const child of [...el.children]) if (child !== open) child.remove();
      open.before(...parts);
    } else el.replaceChildren(...parts);
    onRender?.(pace);
  }

  const unsubscribe = store.onChange((changes) => {
    if (disposed || !changes[store.KEYS.periods]) return;
    changesSeen += 1;
    const next = savedOf(changes[store.KEYS.periods].newValue);
    if (reading === 'ok' && same(next, saved)) return;
    const wasLoading = reading === 'loading';
    saved = next;
    reading = 'ok';
    // An edit in progress stays as typed: what is saved shows once it is saved or canceled.
    if (!wasLoading && !editing && !busy) render();
  });
  // A new day: today's mark, the days left and what this pace leads to move on (an edit in progress first ends).
  const onDay = () => {
    if (!disposed && !editing && !busy && reading !== 'loading' && todayIso() !== day) render();
  };
  const timer = setInterval(onDay, 60000);
  document.addEventListener('visibilitychange', onDay);
  read();

  return {
    el,
    // The editor open, with what is typed and the period it was opened on, for the card replacing this one (`draft`);
    // null when none is open or it is being saved.
    draft: () => (editing && !busy && !disposed && takeDraft ? takeDraft() : null),
    // The PO read again: drawn from it, an edit in progress kept.
    refresh() {
      if (reading === 'failed') read();
      else render();
    },
    dispose() {
      disposed = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onDay);
      unsubscribe?.();
    },
  };
}
