import { h, icon } from './dom.js';
import { autoReceived } from '../lib/auto-receipt.js';
import { guideLink } from './guide-link.js';
import { openModal, confirmDialog, toast, busyClick } from './components.js';
import { t, getLanguage, errorText } from '../lib/i18n.js';
import { displayMoney, displayDate, todayIso, roundMoney } from '../lib/format.js';
import { receiptJournal, unconfirmedReceipt } from '../lib/receipts.js';
import { receiptPlan, unitsOfLines } from '../lib/receipt-plan.js';
import { rateOf, unitsOfPo, unitsText, ownUnitsText, workedOutNumber, unitName } from '../lib/po-rates.js';
import { receiptLines, receiptDateField, openLastMonth } from './receipt-lines.js';
import { TalentiaError, ErrorKind } from '../lib/talentia/http.js';
import { lockBanner } from './receipt-lock.js';
import { orderKey } from '../lib/po-key.js';
import { nameOfLogin } from './people.js';
import { lockConfirm } from './total-receipt.js';
import { neverReceived } from '../lib/total-receipt.js';
import { leftSince, fullListReadAt } from './last-lists.js';
import { readFullList } from './full-list.js';

// Entering a receipt of an approved PO (1.36). Its lines come from Talentia's view (read-only); PO Boost checks the
// quantities itself as they are typed, and nothing is sent to Talentia meanwhile: opening Talentia's receipt page locks
// the PO until it is left (observed 2026-11-28). Once confirmed, the receipt is entered, checked by Talentia and booked in
// one go, then read back on Talentia's list; Talentia refusing a line, or computing another amount, books nothing and
// says so (lib/talentia/receipt.js receive()). One dialog per PO; `onDone()` once something may have been booked.
// Lock after receipt (1.77.1, Talentia's "Réception avec blocage"): an option under the lines, only when Talentia's own
// menu for the PO offers it, unticked; ticked, what will be released is said at once, the confirmation adds a red section
// with a box to tick (ui/total-receipt.js lockConfirm), and the receipt is entered through that menu entry, the same
// lines; afterwards Talentia lists the PO to receive no more, and the receipt can't be cancelled. `onClose()`: once the
// dialog is closed.
const open = new Map();

export function openReceiptDialog(ctx, order, { onDone = null, onClose = null } = {}) {
  const key = orderKey(order);
  if (open.get(key)?.open) return open.get(key);
  const lang = getLanguage();
  const money = (n) => displayMoney(n, lang);
  let plan = null;
  // The PO in units, when known (its lines', or days at the rate the user entered: lib/po-rates.js unitsOfPo, 1.53).
  let units = null;
  let lines = null;
  let earlier = null;
  let lastMonth = null;
  let dateField = null;
  let date = todayIso();
  let booking = false;
  let closedEarly = false;
  // Whether Talentia offers "Réception avec blocage" for it (read with its lines): the option to lock it after this receipt.
  let lockOffered = false;
  let locked = false;
  let readLines = [];
  // A receipt of this PO sent from PO Boost after this dialog opened, not confirmed yet, stops the booking.
  const openedAt = Date.now();
  const m = openModal({
    title: t('rd.title', { po: order.number }), size: 'xl', testId: 'receipt-dialog', help: guideLink('receipt', { dialog: true }),
    onClose: () => {
      closedEarly = true;
      open.delete(key);
      onClose?.();
    },
  });
  open.set(key, m);

  const cancelBtn = h('button', { type: 'button', class: 'btn', 'data-testid': 'rd-cancel', onclick: () => m.close() }, t('g.cancel'));
  const closeBtn = (primary = false) => h('button', { type: 'button', class: `btn${primary ? ' primary' : ''}`, 'data-testid': 'rd-close', onclick: () => m.close() }, t('g.done'));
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
      lockOffered = !!read.finalOffered;
      readLines = read.lines || [];
      if (!read.lines?.length) throw new TalentiaError(ErrorKind.PROTOCOL, `No line of PO ${order.number} could be read.`, { i18n: { key: 'err.receiptNoLines', params: { po: order.number } } });
      plan = receiptPlan(order, read.lines);
      units = unitsOfPo(read.lines, order, rateOf(ctx.poRates, order));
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
    // Each figure with what it comes to in units, when known, small. In the lines' own units, what was ordered and what
    // this receipt takes are quantities (Talentia's, typed); the rest is worked out from the amounts.
    const own = units && !units.estimated;
    const taken = own ? Math.round(res.lines.reduce((s, l) => s + l.qty, 0) * 1000) / 1000 : null;
    const fig = (id, label, value, cls = '', qty = null) => h('div', { class: `rd-kpi ${cls}`.trim(), 'data-testid': `rd-total-${id}` },
      h('div', { class: 'v' }, value == null ? '—' : money(value)),
      units && value != null && Math.abs(value) > 0.005 ? h('div', { class: 'u', 'data-testid': 'rd-total-units' },
        qty == null ? unitsText(units, units.of(value), lang) : ownUnitsText(units, qty, lang)) : null,
      h('div', { class: 'k' }, label));
    const after = roundMoney(plan.left - res.amount);
    figures.replaceChildren(
      fig('ordered', t('rd.ordered'), Number(order.amount) || 0, '', own ? units.ordered : null),
      fig('before', t('rd.before'), Number(order.received) || 0),
      fig('expected', t('rd.expected'), plan.left),
      fig('received', t('rd.thisReceipt'), res.amount, 'main', taken),
      fig('remaining', t('rd.remaining'), after, after < -0.005 ? 'bad' : ''));
  }

  function paint() {
    if (!lines) return;
    lines.setDisabled(booking);
    const res = lines.paint();
    drawFigures(res);
    submitBtn.disabled = booking || !res.ready;
    submitBtn.lastChild.textContent = t(locked ? 'blk.submit' : 'rd.submit', { amount: money(res.amount) });
    paintLock(res);
    why.textContent = booking ? '' : res.invalid || res.lines.some((l) => l.over) ? t('rd.why.fix')
      : res.overTotal ? t('rd.why.overTotal', { left: money(plan.left) }) : !res.entered ? t('rd.why.none') : '';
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
      lines = receiptLines(plan, { prefix: 'rd', units, onChange: paint });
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
      figures, dateField.el,
      lines.el,
      lockOption(),
      h('p', { class: 'rd-note' }, icon('info', { size: 14 }), h('span', null, t('rd.note')))));
    m.setFooter([why, cancelBtn, submitBtn]);
    paint();
    lines.focus();
  }

  // ----- lock after receipt (1.77.1): offered only when Talentia's menu offers it; ticked, what it releases said at once.

  const lockNote = h('div', { class: 'banner warn rd-block-note', 'data-testid': 'rd-block-note', role: 'status', hidden: true });
  let lockBox = null;
  function lockOption() {
    if (!lockOffered) return null;
    lockBox = h('input', { type: 'checkbox', id: 'rd-block', 'data-testid': 'rd-block', checked: locked, 'aria-describedby': 'rd-block-help', onchange: (e) => { locked = e.target.checked; paint(); } });
    return h('div', { class: 'rd-block', 'data-testid': 'rd-block-option' },
      h('label', { class: 'pref-check', for: 'rd-block' }, lockBox, h('span', null, h('b', null, t('blk.label')), ' ', guideLink('lock', { dialog: true }))),
      h('div', { class: 'help', id: 'rd-block-help' }, t('blk.help')),
      lockNote);
  }
  // What a lock after this receipt releases: over every line of the PO, what is not received after it.
  const releasedOf = (res) => {
    const never = neverReceived({ order, plan, taken: res?.lines || [], units: unitsOfLines(readLines) });
    const text = never.qty != null ? `${workedOutNumber(never.qty, lang)} ${unitName(never.unit, never.qty, lang)} / ${money(never.amount)}` : money(never.amount);
    return { text, pct: never.pct, amount: never.amount };
  };
  function paintLock(res) {
    lockNote.hidden = !locked;
    if (!locked) return;
    const never = releasedOf(res);
    lockNote.replaceChildren(icon('alert'), h('div', { class: 'grow' }, t('blk.note', { never: never.text, pct: never.pct })));
  }

  // ----- receiving: confirmed, once per PO across tabs, entered and booked in one go, then read back on Talentia's list.

  async function book() {
    const res = lines?.check();
    if (!res?.ready || booking) return;
    const lockNow = locked && lockOffered;
    const text = t(lockNow ? 'blk.confirmText' : 'rd.confirmText', { amount: money(res.amount), po: order.number, date: displayDate(date, lang) });
    const released = lockNow ? releasedOf(res) : null;
    const ok = lockNow
      ? await lockConfirm({ title: t('rd.confirmTitle'), text, locks: [{ po: String(order.number), never: released.text }], confirmLabel: t('rc.receive'), demo: ctx.demo })
      : await confirmDialog({ title: t('rd.confirmTitle'), text, confirmLabel: t('rc.receive') });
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
          : await ctx.service[lockNow ? 'receiveFinal' : 'receive'](order, { plan, values: res.values, amount: res.amount, date, journal: receiptJournal });
        if (lockNow) result = { ...result, locked: true, never: released.text };
      } catch (err) {
        // Nothing was written (stopped before "Réceptionner"); the receipt page was left.
        result = { outcome: 'failed', error: err };
      } finally {
        booking = false;
        ctx.sending = false;
        m.setDismissible(true);
      }
      outcome(result, res);
      // What was entered on each line (1.82: told to a service whose plan holds the PO, ui/service-actions.js offerTell).
      const taken = [...(res.values || new Map())].map(([index, qty]) => ({ lineId: plan.lines[index]?.id ?? '', qty, byAmount: !!plan.lines[index]?.byAmount }));
      if (result.outcome === 'booked' || result.outcome === 'left' || result.outcome === 'unknown' || result.outcome === 'notBooked' || result.reason === 'received') onDone?.({ ...result, taken, day: date });
    };
    if (locks) await locks.request(name, { ifAvailable: true }, run);
    else await run({ name });
  }

  function outcome(r, res) {
    const params = { amount: money(r.amount ?? res.amount), date: displayDate(r.date || date, lang), by: r.by || '—', po: order.number, after: money(r.after ?? 0), ordered: money(Number(order.amount) || 0), before: money(r.before ?? order.received ?? 0) };
    let box;
    let again = false;
    if (r.locked && (r.outcome === 'booked' || r.outcome === 'notBooked')) {
      // Locked after it (1.77.1): booked and out of the receipts list; Talentia still listing it is said.
      const done = r.outcome === 'booked' && !r.listed;
      box = h('div', { class: `banner ${done ? 'ok' : r.outcome === 'booked' ? 'warn' : 'bad'}`, 'data-testid': 'rd-block-result', 'data-outcome': r.outcome, 'data-listed': String(!!r.listed) },
        icon(done ? 'checkCircle' : 'alert'),
        h('div', { class: 'grow' }, h('b', null, t(r.outcome === 'notBooked' ? 'blk.notBooked' : done ? 'blk.result' : 'blk.resultListed', { ...params, never: r.never }))));
    } else if (r.locked && r.outcome === 'unknown') {
      box = h('div', { class: 'banner warn', 'data-testid': 'rd-block-result', 'data-outcome': 'unknown' }, icon('alert'), h('div', { class: 'grow' }, h('div', null, t('blk.unknown', params)),
        r.failure ? h('div', { class: 'muted' }, errorText(r.failure)) : null));
    } else if (r.outcome === 'booked' || r.outcome === 'left') {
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
// Never one Talentia receives itself when invoiced (1.78, lib/auto-receipt.js).
export const receivable = (o) => o?.source === 'reception' && String(o.status) === '2' && (Number(o.received) || 0) < (Number(o.amount) || 0) && !autoReceived(o);

// Keeps lists in step after a receipt: Talentia's lists read again (the PO's received amount, or the PO gone).
export const afterReceipt = (ctx) => () => listsAfterWrite(ctx);

// After any write to a PO (1.77): Talentia's lists read again (its full list too, when it was read: the PO may now be
// there; else when a PO left the usual lists, behind them), the pages and counts following them; the popup's counts on a
// service's tab forgotten (read again when it opens).
// The plan kept, read again from its service too (1.82, quietly: ui/service-actions.js refreshKeptPlan).
export function listsAfterWrite(ctx) {
  globalThis.chrome?.storage?.session?.remove?.('svcPopupPlans')?.catch?.(() => {});
  const lists = ctx.service.refreshOrders().catch(() => {});
  const full = ctx.service.closedOrders ? ctx.service.loadClosedOrders?.().catch(() => {}) : null;
  if (!ctx.service.closedOrders) lists.then(() => readIfLeft(ctx)).catch(() => {});
  if (ctx.companionPlan?.live) import('./service-actions.js').then((m) => m.refreshKeptPlan(ctx)).catch(() => {});
  return Promise.all([lists, full]).then(() => ctx.onOrdersChange?.());
}

async function readIfLeft(ctx) {
  await ctx.ledgerWrite;
  const company = ctx.service.scope;
  if (leftSince(ctx, company, fullListReadAt(ctx, company) || 0)) await readFullList(ctx);
}

