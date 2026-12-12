import { h, icon } from './dom.js';
import { openModal, confirmDialog, toast, busyClick } from './components.js';
import { t, getLanguage, errorText } from '../lib/i18n.js';
import { displayMoney, displayDate, todayIso, roundMoney } from '../lib/format.js';
import { receiptJournal, unconfirmedReceipt } from '../lib/receipts.js';
import { receiptPlan } from '../lib/receipt-plan.js';
import { rateOf, unitsOfPo, unitsText } from '../lib/po-rates.js';
import { receiptLines, receiptDateField, openLastMonth } from './receipt-lines.js';
import { TalentiaError, ErrorKind } from '../lib/talentia/http.js';
import { lockBanner } from './receipt-lock.js';
import { orderKey } from '../lib/po-key.js';
import { nameOfLogin } from './people.js';
import { planForReceipt, planDateProblem } from './companion.js';

// Entering a receipt of an approved PO (1.36). Its lines come from Talentia's view (read-only); PO Boost checks the
// quantities itself as they are typed, and nothing is sent to Talentia meanwhile: opening Talentia's receipt page locks
// the PO until it is left (observed 2026-11-28). Once confirmed, the receipt is entered, checked by Talentia and booked in
// one go, then read back on Talentia's list; Talentia refusing a line, or computing another amount, books nothing and
// says so (lib/talentia/receipt.js receive()). One dialog per PO; `onDone()` once something may have been booked.
const open = new Map();

export function openReceiptDialog(ctx, order, { onDone = null } = {}) {
  const key = orderKey(order);
  if (open.get(key)?.open) return open.get(key);
  const lang = getLanguage();
  const money = (n) => displayMoney(n, lang);
  let plan = null;
  // The PO in units, when known (its lines', or days at the rate the user entered: lib/po-rates.js unitsOfPo, 1.53).
  let units = null;
  let lines = null;
  // A companion's receipt plan for this PO (1.69, ui/companion.js): what it fills in, once its checks passed on the lines
  // just read.
  let planned = null;
  let earlier = null;
  let lastMonth = null;
  let dateField = null;
  let date = todayIso();
  let booking = false;
  let closedEarly = false;
  // A receipt of this PO sent from PO Boost after this dialog opened, not confirmed yet, stops the booking.
  const openedAt = Date.now();
  const m = openModal({
    title: t('rd.title', { po: order.number }), size: 'xl', testId: 'receipt-dialog',
    onClose: () => {
      closedEarly = true;
      open.delete(key);
    },
  });
  open.set(key, m);

  const cancelBtn = h('button', { type: 'button', class: 'btn', 'data-testid': 'rd-cancel', onclick: () => m.close() }, t('g.cancel'));
  const closeBtn = (primary = false) => h('button', { type: 'button', class: `btn${primary ? ' primary' : ''}`, 'data-testid': 'rd-close', onclick: () => m.close() }, t('g.close'));
  const backBtn = () => h('button', { type: 'button', class: 'btn primary', 'data-testid': 'rd-back', onclick: () => entry() }, icon('arrowLeft', { size: 16 }), t('rd.back'));
  const submitBtn = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'rd-submit', onclick: busyClick(book) }, icon('truck', { size: 16 }), h('span'));
  const why = h('span', { class: 'rd-why', 'data-testid': 'rd-why', 'aria-live': 'polite' });

  function waiting(testId, text) {
    m.setContent(h('div', { class: 'rd-opening', 'data-testid': testId }, h('span', { class: 'spinner' }), h('span', null, text)));
  }

  // The lines could not be read: said, with Retry.
  function failed(err) {
    const retry = h('button', { type: 'button', class: 'btn sm', 'data-testid': 'rd-retry', onclick: busyClick(start) }, icon('refresh', { size: 14 }), t('s.retry'));
    m.setContent(h('div', { class: 'banner bad', 'data-testid': 'rd-failed' }, icon('alert'), h('div', { class: 'grow' }, errorText(err)), retry));
    m.setFooter([closeBtn()]);
  }

  // The PO's lines, from Talentia's view; from its receipt page, left at once, only when Talentia offers no view.
  async function start() {
    waiting('rd-opening', t('rd.reading'));
    m.setFooter([cancelBtn]);
    try {
      const company = order.company || ctx.service.company;
      const [read, unconfirmed, open] = await Promise.all([ctx.service.orderLines(order, { receiptPage: true }), unconfirmedReceipt(company, order.id).catch(() => null),
        openLastMonth(ctx, [order]).catch(() => null)]);
      if (closedEarly) return;
      lastMonth = open;
      if (!read.lines?.length) throw new TalentiaError(ErrorKind.PROTOCOL, `No line of PO ${order.number} could be read.`, { i18n: { key: 'err.receiptNoLines', params: { po: order.number } } });
      plan = receiptPlan(order, read.lines);
      units = unitsOfPo(read.lines, order, rateOf(ctx.poRates, order));
      planned = planForReceipt(ctx, order, read.lines, plan);
      earlier = unconfirmed;
      lines = null;
      entry();
    } catch (err) {
      if (!closedEarly) failed(err);
    }
  }

  // ----- entering: nothing is sent to Talentia

  const figures = h('div', { class: 'rd-kpis', 'data-testid': 'rd-totals' });
  function drawFigures(res) {
    // Each figure with what it comes to in units, when known, small.
    const fig = (id, label, value, cls = '') => h('div', { class: `rd-kpi ${cls}`.trim(), 'data-testid': `rd-total-${id}` },
      h('div', { class: 'v' }, value == null ? '—' : money(value)),
      units && value != null && Math.abs(value) > 0.005 ? h('div', { class: 'u', 'data-testid': 'rd-total-units' }, unitsText(units, units.of(value), lang)) : null,
      h('div', { class: 'k' }, label));
    const after = roundMoney(plan.left - res.amount);
    figures.replaceChildren(
      fig('ordered', t('rd.ordered'), Number(order.amount) || 0),
      fig('before', t('rd.before'), Number(order.received) || 0),
      fig('expected', t('rd.expected'), plan.left),
      fig('received', t('rd.thisReceipt'), res.amount, 'main'),
      fig('remaining', t('rd.remaining'), after, after < -0.005 ? 'bad' : ''));
  }

  function paint() {
    if (!lines) return;
    lines.setDisabled(booking);
    const res = lines.paint();
    drawFigures(res);
    // Quantities a receipt plan filled in are for its month only (1.69).
    const dated = planDateProblem(planned, date);
    submitBtn.disabled = booking || !res.ready || !!dated;
    submitBtn.lastChild.textContent = t('rd.submit', { amount: money(res.amount) });
    why.textContent = booking ? '' : res.invalid || res.lines.some((l) => l.over) ? t('rd.why.fix')
      : res.overTotal ? t('rd.why.overTotal', { left: money(plan.left) }) : !res.entered ? t('rd.why.none') : dated || '';
  }

  // Received already this month (Talentia's list says its latest receipt): said first, a new one adds to it.
  function alreadyThisMonth() {
    const last = String(order.raw?.dateReception || '').slice(0, 10);
    if (!(Number(order.received) > 0) || last.slice(0, 7) !== todayIso().slice(0, 7)) return null;
    return h('div', { class: 'banner info', 'data-testid': 'rd-already' }, icon('info'),
      h('div', { class: 'grow' }, t('rd.already', { date: displayDate(last, lang), by: nameOfLogin(order.raw?.receptionBy) || '—' })));
  }

  // The quantities typed are kept when coming back from Talentia's answer.
  function entry() {
    if (!lines) {
      lines = receiptLines(plan, { prefix: 'rd', units, notes: planned?.notes, onChange: paint });
      if (planned?.fills.size) lines.prefill(planned.fills);
    }
    // The receipt date: today unless changed (last month's last day in one click while it is still open); sent to Talentia
    // with the receipt. Kept when coming back.
    dateField = dateField || receiptDateField(ctx, { id: 'rd-date', prefix: 'rd', help: t('rd.dateHelp'), lastMonth, onChange: (iso) => { date = iso; paint(); } });
    const supplier = order.supplierName || order.supplierCode;
    m.setContent(h('div', { class: 'rd' },
      h('p', { class: 'rd-po' }, h('b', null, order.description || ''), supplier ? h('span', { class: 'muted' }, ` · ${supplier}`) : null),
      lockBanner(ctx, order, { testId: 'rd-locked' }),
      earlier ? h('div', { class: 'banner warn', 'data-testid': 'rd-unconfirmed' }, icon('alert'),
        h('div', { class: 'grow' }, t('rd.unconfirmed', { amount: money(earlier.amount), date: displayDate(earlier.date, lang), po: order.number }))) : null,
      alreadyThisMonth(),
      planned?.banner || null,
      figures, dateField.el,
      lines.el,
      h('p', { class: 'rd-note' }, icon('info', { size: 14 }), h('span', null, t('rd.note')))));
    m.setFooter([why, cancelBtn, submitBtn]);
    paint();
    lines.focus();
  }

  // ----- receiving: confirmed, once per PO across tabs, entered and booked in one go, then read back on Talentia's list.

  async function book() {
    const res = lines?.check();
    if (!res?.ready || booking || planDateProblem(planned, date)) return;
    const ok = await confirmDialog({
      title: t('rd.confirmTitle'), text: t('rd.confirmText', { amount: money(res.amount), po: order.number, date: displayDate(date, lang) }), confirmLabel: t('rc.receive'),
    });
    if (!ok || closedEarly) return;
    const company = order.company || ctx.service.company;
    const name = `po-boost-receipt:${company}:${order.id}`;
    const locks = globalThis.navigator?.locks;
    const run = async (lock) => {
      if (!lock) {
        toast(t('rd.busy'), 'bad', 7000);
        return;
      }
      booking = true;
      ctx.sending = true;
      m.setDismissible(false);
      paint();
      waiting('rd-booking', t('rd.sending'));
      m.setFooter([]);
      let result;
      try {
        const pending = await unconfirmedReceipt(company, order.id).catch(() => null);
        result = pending && Number(pending.at) > openedAt ? { outcome: 'changed', reason: 'pending', pending }
          : await ctx.service.receive(order, { plan, values: res.values, amount: res.amount, date, journal: receiptJournal });
      } catch (err) {
        // Nothing was written (stopped before "Réceptionner"); the receipt page was left.
        result = { outcome: 'failed', error: err };
      } finally {
        booking = false;
        ctx.sending = false;
        m.setDismissible(true);
      }
      outcome(result, res);
      if (result.outcome === 'booked' || result.outcome === 'left' || result.outcome === 'unknown' || result.reason === 'received') onDone?.(result);
    };
    if (locks) await locks.request(name, { ifAvailable: true }, run);
    else await run({ name });
  }

  function outcome(r, res) {
    const params = { amount: money(r.amount ?? res.amount), date: displayDate(r.date || date, lang), by: r.by || '—', po: order.number, after: money(r.after ?? 0), ordered: money(Number(order.amount) || 0), before: money(r.before ?? order.received ?? 0) };
    let box;
    let again = false;
    if (r.outcome === 'booked' || r.outcome === 'left') {
      box = h('div', { class: 'banner ok', 'data-testid': 'rd-booked', 'data-outcome': r.outcome }, icon('checkCircle'), h('div', { class: 'grow' }, t(r.outcome === 'left' ? 'rd.left' : 'rd.booked', params)));
    } else if (r.outcome === 'unknown') {
      box = h('div', { class: 'banner warn', 'data-testid': 'rd-unknown' }, icon('alert'), h('div', { class: 'grow' }, h('div', null, t('rd.unknown', params)),
        r.failure ? h('div', { class: 'muted' }, errorText(r.failure)) : r.response?.error ? h('div', { class: 'muted' }, t('rd.answered', { code: r.response.status })) : null));
    } else if (r.outcome === 'refused') {
      again = true;
      box = h('div', { class: 'banner bad', 'data-testid': 'rd-refused' }, icon('alert'), h('div', { class: 'grow' }, h('div', null, t('rd.refusedAll')),
        h('ul', { class: 'rd-refusals' }, ...r.lines.map((l) => h('li', { 'data-testid': 'rd-line-error' }, t('rd.refusedLine', { n: l.index + 1, message: refusal(l) }))))));
    } else if (r.outcome === 'changed') {
      // Received (or cancelled) since the list the receipt was planned on, or another receipt not confirmed yet: what was
      // planned no longer holds, so only Close.
      again = r.reason !== 'received' && r.reason !== 'pending';
      const text = r.reason === 'amount' ? t('rd.changed.amount', { got: money(r.amount), expected: money(res.amount) })
        : r.reason === 'date' ? t('rd.changed.date', { date: r.date ? displayDate(r.date, lang) : '—' })
          : r.reason === 'received' ? t('rd.changed.received', { po: order.number, before: money(r.before), date: r.last ? displayDate(r.last, lang) : '—', by: r.by || '—' })
            : r.reason === 'pending' ? t('rd.changed.pending', { po: order.number, amount: money(r.pending.amount), date: displayDate(r.pending.date, lang) })
              : t('rd.changed.lines');
      box = h('div', { class: 'banner warn', 'data-testid': 'rd-changed', 'data-reason': r.reason }, icon('alert'), h('div', { class: 'grow' }, text));
    } else {
      again = true;
      box = h('div', { class: 'banner bad', 'data-testid': 'rd-failed' }, icon('alert'), h('div', { class: 'grow' }, h('div', null, errorText(r.error)), h('div', { class: 'muted' }, t('rd.nothingWritten'))));
    }
    m.setContent(h('div', { class: 'rd' }, box));
    m.setFooter(again ? [closeBtn(), backBtn()] : [closeBtn(true)]);
  }

  // A line Talentia refused, in its own words when it gave some.
  function refusal(l) {
    if (l.status === 'error') return l.message || t('rd.refused');
    if (l.status === 'mismatch') return t('rd.mismatch', { got: money(l.received), expected: money(roundMoney(l.entered * l.unitPrice)) });
    return l.error ? errorText(l.error) : t('rd.refused');
  }

  start();
  return m;
}

// Whether a PO can be received from PO Boost: an approved PO of Talentia's receipts list with something still to receive.
export const receivable = (o) => o?.source === 'reception' && String(o.status) === '2' && (Number(o.received) || 0) < (Number(o.amount) || 0);

// Keeps lists in step after a receipt: Talentia's lists read again (the PO's received amount, or the PO gone).
export const afterReceipt = (ctx) => () => ctx.service.refreshOrders().catch(() => {});

