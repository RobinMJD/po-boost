// Receiving several POs at once (1.30): this month's receipts in one screen. Each PO's lines come from Talentia's view
// (read-only), and PO Boost checks the quantities as they are typed: nothing is sent to Talentia meanwhile, as opening a
// receipt page locks its PO (observed 2026-11-28; 1.36). Once the user confirmed the list of what will be booked, each
// receipt is entered, checked by Talentia and booked in turn, exactly as one PO's receipt is (lib/talentia/receipt.js
// receive()); the first one not booked stops the others. Nothing is ever sent again by itself.
import { h, icon } from './dom.js';
import { openModal, confirmDialog, toast, busyClick } from './components.js';
import { t, tn, getLanguage, errorText } from '../lib/i18n.js';
import { displayMoney, displayDate, todayIso, roundMoney, dateFormat, localeOf } from '../lib/format.js';
import { receiptJournal, unconfirmedReceipt, lastQuantities } from '../lib/receipts.js';
import { receiptPlan } from '../lib/receipt-plan.js';
import { receiptLines, receiptDateField, openLastMonth } from './receipt-lines.js';
import { rateOf, unitsOfPo } from '../lib/po-rates.js';
import { TalentiaError, ErrorKind } from '../lib/talentia/http.js';
import { lockBanner } from './receipt-lock.js';
import { planForReceipt, planDateProblem } from './companion.js';

// More would make too long a screen, and too many receipts in one go.
export const BATCH_MAX = 20;

let current = null;

// `orders`: approved POs still to receive (ui/receipt.js receivable). `onDone()` once something may have been booked.
export function openBatchReceipt(ctx, orders, { onDone = null } = {}) {
  if (current?.open) return current;
  const lang = getLanguage();
  const money = (n) => displayMoney(n, lang);
  const month = todayIso().slice(0, 7);
  const list = orders.slice(0, BATCH_MAX);
  // `planned`: what a companion's receipt plan fills in on the PO (1.69, ui/companion.js).
  const items = list.map((order) => ({ order, state: 'waiting', plan: null, planned: null, lines: null, error: null, earlier: null, last: null, result: null }));
  let date = todayIso();
  let booking = false;
  let closed = false;
  // A receipt of one of these POs sent from PO Boost after this screen opened, not confirmed yet, stops its booking.
  const openedAt = Date.now();

  const m = openModal({
    title: tn('rb.title', list.length), size: 'xl', testId: 'batch-dialog',
    onClose: () => {
      closed = true;
      current = null;
    },
  });
  current = m;

  const why = h('span', { class: 'rd-why', 'data-testid': 'rb-why', 'aria-live': 'polite' });
  const cancelBtn = h('button', { type: 'button', class: 'btn', 'data-testid': 'rb-cancel', onclick: () => m.close() }, t('g.cancel'));
  const bookBtn = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'rb-book', onclick: busyClick(book) }, icon('truck', { size: 16 }), h('span'));
  const summary = h('div', { class: 'rb-summary', 'data-testid': 'rb-summary', 'aria-live': 'polite' });
  const cards = h('div', { class: 'rb-cards' });
  const fillAll = h('button', { type: 'button', class: 'btn sm', 'data-testid': 'rb-fill-all', onclick: () => items.forEach((it) => it.lines?.fillFromLast()), hidden: true },
    icon('refresh', { size: 14 }), t('rb.fillAll'));

  // The date of every receipt: today unless changed; sent to Talentia with each receipt. While last month is still open
  // for one of these POs, its last day is one click away (1.37).
  const dateOf = (lastMonth) => receiptDateField(ctx, { id: 'rb-date', prefix: 'rb', help: t('rb.dateHelp'), lastMonth, tipKey: 'rb.lastMonthTip', onChange: (iso) => { date = iso; paint(); } });
  let dateField = dateOf(null);
  const head = h('div', { class: 'rb-head' }, dateField.el, h('div', { class: 'rb-tools' }, fillAll, summary));
  openLastMonth(ctx, list).then((lastMonth) => {
    if (!lastMonth || closed || booking || date !== todayIso()) return;
    const next = dateOf(lastMonth);
    dateField.el.replaceWith(next.el);
    dateField = next;
  }, () => {});
  m.setContent(h('div', { class: 'rd rb' },
    orders.length > BATCH_MAX ? h('div', { class: 'banner info', 'data-testid': 'rb-capped' }, icon('info'), h('div', { class: 'grow' }, t('rb.capped', { max: BATCH_MAX, n: orders.length }))) : null,
    head, cards,
    h('p', { class: 'rd-note' }, icon('info', { size: 14 }), h('span', null, t('rb.note')))));
  m.setFooter([why, cancelBtn, bookBtn]);

  // ----- each PO

  function card(it) {
    const o = it.order;
    const supplier = o.supplierName || o.supplierCode;
    const body = h('div', { class: 'rb-body' });
    const leave = h('button', { type: 'button', class: 'btn sm ghost', 'data-testid': 'rb-not-required', title: t('rm.notRequiredTip'), onclick: busyClick(() => notRequired(it)) },
      icon('eyeOff', { size: 14 }), t('rb.notRequired'));
    it.el = h('section', { class: 'card rb-card', 'data-testid': 'rb-card', 'data-po': o.number },
      h('div', { class: 'rb-card-head' },
        h('div', { class: 'grow' }, h('div', { class: 'rb-po' }, h('b', null, t('tl.poNumber', { po: o.number })), ' · ', o.description || ''),
          h('div', { class: 'muted rb-sub' }, [supplier, t('rb.left', { amount: money((Number(o.amount) || 0) - (Number(o.received) || 0)) })].filter(Boolean).join(' · '))),
        leave),
      body);
    it.body = body;
    drawBody(it);
    return it.el;
  }

  function drawBody(it) {
    const body = it.body;
    if (!body) return;
    if (it.state === 'waiting' || it.state === 'opening') {
      // POs are read one at a time: the one being read spins, the others wait still.
      body.replaceChildren(h('div', { class: 'rd-opening sm', 'data-testid': 'rb-opening', 'data-state': it.state },
        it.state === 'opening' ? h('span', { class: 'spinner sm' }) : icon('clock', { size: 12 }), h('span', null, t(it.state === 'opening' ? 'rd.reading' : 'rb.waiting'))));
      return;
    }
    if (it.state === 'failed') {
      const retry = h('button', { type: 'button', class: 'btn sm', 'data-testid': 'rb-retry', onclick: busyClick(() => openOne(it)) }, icon('refresh', { size: 14 }), t('s.retry'));
      body.replaceChildren(h('div', { class: 'banner bad', 'data-testid': 'rb-failed' }, icon('alert'), h('div', { class: 'grow' }, errorText(it.error)), retry));
      return;
    }
    if (it.state === 'held') {
      body.replaceChildren(h('div', { class: 'banner warn', 'data-testid': 'rb-held' }, icon('alert'),
        h('div', { class: 'grow' }, t('rb.held', { amount: money(it.earlier.amount), date: displayDate(it.earlier.date, lang) }))));
      return;
    }
    if (it.state === 'skipped') {
      body.replaceChildren(h('div', { class: 'muted rb-skipped', 'data-testid': 'rb-skipped' }, icon('eyeOff', { size: 14 }), t('rb.skipped')));
      return;
    }
    body.replaceChildren(...[lockBanner(ctx, it.order, { testId: 'rb-locked' }), it.planned?.banner, it.lines.el].filter(Boolean));
  }

  // This month's receipt of the PO marked not required (this browser), and the PO left out of this screen.
  async function notRequired(it) {
    await ctx.setNotRequired(it.order, month, true);
    it.state = 'skipped';
    it.lines = null;
    toast(t('rm.marked', { month: dateFormat(localeOf(lang), { month: 'long' }).format(new Date(`${month}-01T00:00:00`)), po: it.order.number }));
    it.el.querySelector('[data-testid="rb-not-required"]')?.remove();
    drawBody(it);
    paint();
  }

  // ----- what can be booked

  const checked = () => items.filter((it) => it.lines).map((it) => ({ it, res: it.lines.check() }));
  // Quantities a receipt plan filled in are for its month only (1.69): the date's problem, or null.
  const dateProblem = () => items.map((it) => (it.lines ? planDateProblem(it.planned, date) : null)).find(Boolean) || null;

  function paint() {
    if (closed) return;
    const all = items.filter((it) => it.lines).map((it) => {
      it.lines.setDisabled(booking);
      return { it, res: it.lines.paint() };
    });
    const chosen = all.filter(({ res }) => res.entered || res.invalid);
    const wrong = chosen.some(({ res }) => !res.ready);
    const ready = chosen.filter(({ res }) => res.ready);
    const total = roundMoney(ready.reduce((s, { res }) => s + res.amount, 0));
    const opening = items.some((it) => it.state === 'waiting' || it.state === 'opening');
    fillAll.hidden = !items.some((it) => it.lines?.hasLast);
    summary.textContent = ready.length ? tn('rb.ready', ready.length, { amount: money(total) }) : '';
    bookBtn.lastChild.textContent = ready.length ? tn('rb.book', ready.length, { amount: money(total) }) : t('rb.bookNone');
    const dated = dateProblem();
    bookBtn.disabled = booking || !ready.length || wrong || !!dated;
    why.textContent = booking ? '' : wrong ? t('rb.why.error') : !ready.length ? (opening ? t('rb.why.opening') : t('rb.why.none')) : dated || '';
  }

  // ----- reading: one PO at a time, from Talentia's view (nothing locked)

  async function openOne(it) {
    it.state = 'opening';
    drawBody(it);
    try {
      const company = it.order.company || ctx.service.company;
      const [read, earlier, last] = await Promise.all([ctx.service.orderLines(it.order, { receiptPage: true }), unconfirmedReceipt(company, it.order.id).catch(() => null),
        lastQuantities(company, it.order.id).catch(() => null)]);
      if (closed) return;
      if (!read.lines?.length) throw new TalentiaError(ErrorKind.PROTOCOL, `No line of PO ${it.order.number} could be read.`, { i18n: { key: 'err.receiptNoLines', params: { po: it.order.number } } });
      // A receipt Talentia did not confirm comes first: entering another could receive it twice.
      if (earlier) Object.assign(it, { state: 'held', earlier });
      else {
        const plan = receiptPlan(it.order, read.lines);
        const units = unitsOfPo(read.lines, it.order, rateOf(ctx.poRates, it.order));
        const planned = planForReceipt(ctx, it.order, read.lines, plan);
        const lines = receiptLines(plan, { prefix: 'rb', po: it.order.number, last, units, notes: planned?.notes, emptyText: t('rb.notThisTime'), onChange: paint });
        Object.assign(it, { state: 'ready', plan, planned, last, lines });
        if (planned?.fills.size) lines.prefill(planned.fills);
      }
    } catch (err) {
      Object.assign(it, { state: 'failed', error: err });
    }
    drawBody(it);
    paint();
  }

  async function openAll() {
    cards.replaceChildren(...items.map(card));
    paint();
    for (const it of items) {
      if (closed) return;
      if (it.state === 'waiting') await openOne(it);
    }
    items.find((it) => it.lines)?.lines.focus();
  }

  // ----- booking: confirmed once for the list, then one PO at a time

  async function book() {
    const chosen = checked().filter(({ res }) => res.ready);
    if (!chosen.length || booking || dateProblem()) return;
    const total = roundMoney(chosen.reduce((s, { res }) => s + res.amount, 0));
    const ok = await confirmDialog({
      title: tn('rb.confirmTitle', chosen.length),
      text: h('span', null, t('rb.confirmText', { date: displayDate(date, lang), amount: money(total) }),
        h('ul', { class: 'rb-confirm', 'data-testid': 'rb-confirm-list' }, ...chosen.map(({ it, res }) => h('li', null, h('b', null, t('tl.poNumber', { po: it.order.number })), ` · ${it.order.description || ''} · `, h('b', null, money(res.amount)))))),
      confirmLabel: tn('rb.book', chosen.length, { amount: money(total) }),
    });
    if (!ok || closed) return;
    booking = true;
    ctx.sending = true;
    m.setDismissible(false);
    paint();
    const outcomes = [];
    let stopped = false;
    for (const { it, res } of chosen) {
      if (stopped) {
        outcomes.push({ it, res, state: 'notSent' });
        continue;
      }
      progress(chosen, outcomes, it);
      const company = it.order.company || ctx.service.company;
      const name = `po-boost-receipt:${company}:${it.order.id}`;
      const run = async (lock) => {
        if (!lock) return { state: 'busy' };
        try {
          const pending = await unconfirmedReceipt(company, it.order.id).catch(() => null);
          if (pending && Number(pending.at) > openedAt) return { state: 'changed', result: { outcome: 'changed', reason: 'pending', pending } };
          const result = await ctx.service.receive(it.order, { plan: it.plan, values: res.values, amount: res.amount, date, journal: receiptJournal });
          // Booked only when Talentia's list confirms it ('left': found received in full); any other outcome, one this
          // screen does not know included, stops the others as not confirmed (1.64.4).
          const state = result.outcome === 'booked' || result.outcome === 'left' ? 'booked' : ['refused', 'changed', 'unknown'].includes(result.outcome) ? result.outcome : 'unknown';
          return { state, result };
        } catch (err) {
          return { state: 'failed', error: err };
        }
      };
      const locks = globalThis.navigator?.locks;
      const out = locks ? await locks.request(name, { ifAvailable: true }, run) : await run({ name });
      outcomes.push({ it, res, ...out });
      if (out.state !== 'booked') stopped = true;
    }
    booking = false;
    ctx.sending = false;
    m.setDismissible(true);
    report(outcomes);
    onDone?.();
  }

  function progress(chosen, outcomes, now) {
    m.setContent(h('div', { class: 'rd rb', 'data-testid': 'rb-booking' }, h('div', { class: 'rd-opening' }, h('span', { class: 'spinner' }), h('span', null, t('rb.sending', { po: now.order.number }))),
      outcomeList(chosen.map(({ it, res }) => outcomes.find((x) => x.it === it) || { it, res, state: it === now ? 'sending' : 'waiting' }))));
    m.setFooter([]);
  }

  const OUTCOME = {
    booked: ['checkCircle', 'ok'], unknown: ['alert', 'warn'], refused: ['alert', 'bad'], changed: ['alert', 'warn'], failed: ['alert', 'bad'], busy: ['alert', 'bad'],
    notSent: ['x', 'muted'], sending: ['truck', 'info'], waiting: ['clock', 'muted'],
  };
  function detailOf(state, result, error) {
    if (state === 'failed') return errorText(error);
    if (state === 'unknown' && result?.failure) return errorText(result.failure);
    if (state === 'refused') return result.lines.map((l) => t('rd.refusedLine', { n: l.index + 1, message: l.status === 'error' ? l.message || t('rd.refused') : l.error ? errorText(l.error) : t('rd.refused') })).join(' · ');
    if (state === 'changed') {
      return result.reason === 'amount' ? t('rb.changed.amount', { got: money(result.amount) }) : result.reason === 'date' ? t('rb.changed.date')
        : result.reason === 'received' ? t('rb.changed.received', { before: money(result.before) }) : result.reason === 'pending' ? t('rb.changed.pending') : t('rb.changed.lines');
    }
    return '';
  }
  function outcomeList(list) {
    return h('ul', { class: 'rb-outcomes', 'data-testid': 'rb-outcomes' }, ...list.map(({ it, res, state, result, error }) => {
      const [iconName, tone] = OUTCOME[state];
      const params = { po: it.order.number, amount: money(result?.amount ?? res?.amount ?? 0), date: displayDate(result?.date || date, lang) };
      const detail = detailOf(state, result, error);
      return h('li', { class: `rb-outcome ${tone}`, 'data-testid': 'rb-outcome', 'data-po': it.order.number, 'data-state': state },
        icon(iconName, { size: 16 }), h('div', { class: 'grow' }, h('div', null, t(`rb.out.${state}`, params)), detail ? h('div', { class: 'muted' }, detail) : null));
    }));
  }

  function report(outcomes) {
    const booked = outcomes.filter((o) => o.state === 'booked').length;
    const stoppedAt = outcomes.find((o) => o.state !== 'booked' && o.state !== 'notSent');
    m.setContent(h('div', { class: 'rd rb', 'data-testid': 'rb-report' },
      h('div', { class: `banner ${stoppedAt ? 'warn' : 'ok'}` }, icon(stoppedAt ? 'alert' : 'checkCircle'),
        h('div', { class: 'grow' }, tn('rb.done', booked), stoppedAt ? h('div', null, t(stoppedAt.state === 'unknown' ? 'rb.stoppedUnknown' : 'rb.stopped', { po: stoppedAt.it.order.number })) : null)),
      outcomeList(outcomes)));
    m.setFooter([h('button', { type: 'button', class: 'btn primary', 'data-testid': 'rb-close', onclick: () => m.close() }, t('g.close'))]);
  }

  openAll();
  return m;
}
