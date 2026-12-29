// A PO's receipts on its page (1.49, lib/receipt-history.js): newest first, each with what can be done with it. From
// 1.51, the receipts Talentia keeps, as its "Révision" page lists them, each with the invoices matched to it: an invoice
// opens in the invoice capture service it is held in, in a new tab, when the organization's settings name it (1.81;
// Talentia holds a link to it, not the file; lib/order-history.js invoiceLink). A month
// finance validated (assumed from Settings' validation day) shows a grayed "Validated by finance"; Talentia's latest
// receipt, while its month is not validated, can be canceled ("Réception Annulation", which takes back the latest receipt
// only, observed): after a confirmation, once per PO across tabs, checked on Talentia's list before and after. Earlier
// receipts are canceled one after the other, the latest first, as in Talentia.
import { autoReceived } from '../lib/auto-receipt.js';
import { guideLink } from './guide-link.js';
import { h, icon } from './dom.js';
import { confirmDialog, toast, busyClick, dataWait, openModal } from './components.js';
import { t, getLanguage, errorText } from '../lib/i18n.js';
import { displayMoney, displayDate, displayNumber, todayIso, dateFormat, localeOf } from '../lib/format.js';
import { unitName } from '../lib/po-rates.js';
import { receiptRows, cancellableOf } from '../lib/receipt-history.js';
import { monthsOfOrder, validationDayOf, dayOfMonthText } from '../lib/receipt-months.js';
import { receiptsOf, receiptJournal, unconfirmedCancel, unconfirmedReceipt } from '../lib/receipts.js';
import { invoiceLink, invoiceLinkServices } from '../lib/order-history.js';
import { openExternal } from './open.js';
import { personEl, nameOfLogin } from './people.js';

// A page of another site in a new tab, PO Boost staying where it is (ui/open.js).
const openTab = (url) => openExternal(url);

// How long after a cancellation PO Boost could not confirm Talentia must be read before PO Boost says the receipt is
// still there: a request Talentia was still working on could take it back after a read made at once.
export const SETTLE_AFTER_MS = 5 * 60 * 1000;

// A cancellation PO Boost could not confirm ('unknown', or 'sending' left by a tab closed meanwhile), settled by Talentia's
// history of the PO read at `readAt` (1.64.4), when it agrees with Talentia's list (`history.consistent`, `order`):
// 'cancelled' when what Talentia keeps went down by exactly the receipt's amount; 'notCancelled' when, read long enough
// after, the receipt is still the PO's latest and nothing else changed. Null when it cannot be told (other receipts
// since, its amount not known): the user checks in Talentia, and no receipt of the PO is offered for canceling.
export function settledCancel(entry, { history, order, readAt = Date.now() } = {}) {
  if (entry?.kind !== 'cancel' || !['unknown', 'sending'].includes(entry.outcome)) return null;
  if (!history?.consistent || !Array.isArray(history.receipts)) return null;
  const since = Math.max(Number(entry.at) || 0, Number(entry.checkedAt) || 0);
  const before = Number(entry.before);
  const now = Number(history.received);
  if (!(readAt > since) || !Number.isFinite(before) || !Number.isFinite(now)) return null;
  const target = entry.target || {};
  const amount = Number.isFinite(target.amount) && target.amount > 0 ? target.amount : null;
  const near = (a, b) => Math.abs(a - b) <= 0.005;
  const settled = (outcome, taken) => ({ ...entry, outcome, after: now, amount: taken, checkedAt: readAt, settledBy: 'history' });
  if (amount != null && near(now, before - amount)) return settled('cancelled', Math.round(amount * 100) / 100);
  const latest = history.receipts.reduce((top, r) => (!top || r.n > top.n ? r : top), null);
  const listed = { day: String(order?.raw?.dateReception || '').slice(0, 10), by: String(order?.raw?.receptionBy || '') };
  const still = latest && latest.day === target.day && (amount == null || near(latest.amount, amount))
    && listed.day === target.day && (!target.by || !listed.by || listed.by === target.by);
  if (readAt - since >= SETTLE_AFTER_MS && near(now, before) && still) return settled('notCancelled', null);
  return null;
}

// A receipt PO Boost could not confirm ('unknown', or 'sending' left by a tab closed meanwhile), settled as booked by
// Talentia's history read at `readAt`, after it was sent: its total is the amount before plus this receipt, its latest
// receipt that day's for that amount, and Talentia's list says it is by `me`. Null otherwise: never said not booked.
export function settledReceipt(entry, { history, order, me, readAt = Date.now() } = {}) {
  if (!entry || entry.kind === 'cancel' || !['unknown', 'sending'].includes(entry.outcome)) return null;
  if (!history?.consistent || !Array.isArray(history.receipts)) return null;
  const since = Math.max(Number(entry.at) || 0, Number(entry.checkedAt) || 0);
  const [before, amount, now] = [Number(entry.before ?? NaN), Number(entry.amount), Number(history.received ?? NaN)];
  const near = (a, b) => Math.abs(a - b) <= 0.005;
  if (!(readAt > since) || !Number.isFinite(before) || !(amount > 0) || !near(now, before + amount)) return null;
  const latest = history.receipts.reduce((top, r) => (!top || r.n > top.n ? r : top), null);
  if (!latest || latest.day !== entry.date || !near(latest.amount, amount)) return null;
  const user = String(me || '').toLowerCase();
  if (!user || String(order?.raw?.receptionBy || '').toLowerCase() !== user || String(order?.raw?.dateReception || '').slice(0, 10) !== entry.date) return null;
  return { ...entry, outcome: 'booked', after: now, checkedAt: readAt, settledBy: 'history' };
}

// `order`: the PO as Talentia's list shows it (kept up to date by the page); `units()`: the PO in units (the page's, null
// without); `onChanged()`: after a cancellation, the page reads Talentia's list again.
// `invoiced`: say what is invoiced in all above the list (the page's key figures do not, 1.62). `onCount(n)`: how many
// receipts Talentia keeps (those PO Boost canceled left out), each time the list is drawn.
// `offered()` (1.77.1): whether Talentia's menu for the PO, as its page last read it, offers "Réception Annulation" (null:
// not known).
export function receiptHistory(ctx, order, { units = () => null, onChanged = null, invoiced = true, onCount = null, offered = () => null, payment = () => null } = {}) {
  const lang = getLanguage();
  const money = (n) => displayMoney(n, lang);
  const company = () => order.company || ctx.service.company;
  const el = h('div', { class: 'rh', 'data-testid': 'po-receipts' });
  let entries = null;
  // A cancellation of this PO sent from PO Boost and not confirmed (lib/receipts.js unconfirmedCancel), or null.
  let pending = null;
  let busy = false;
  let disposed = false;
  // Talentia's history of the PO (1.51): undefined while read, null without one, else lib/order-history.js historyOf's.
  const expected = () => ['reception', 'received', 'closed'].includes(order.source) && !!ctx.service?.orderHistory;
  // As read last in this page (1.66, TalentiaService.cachedDetail): shown at once, while it is read again.
  let history = expected() ? ctx.service.cachedDetail?.('history', order) : null;
  let historyError = null;
  let reading = false;
  let reads = 0;
  // Each invoice's links PO Boost may open ({ url, name }), once read (by its id).
  const links = new Map();

  async function load() {
    const [read, unsure] = await Promise.all([receiptsOf(company(), order.id).catch(() => []), unconfirmedCancel(company(), order.id).catch(() => null)]);
    if (disposed) return;
    entries = read;
    pending = unsure;
    render();
  }

  // A cancellation or a receipt not confirmed, settled by Talentia's history just read (1.64.4, settledCancel;
  // settledReceipt), under the PO's receipt lock: never while a tab is canceling or receiving it. Settled or not, the
  // list is drawn again from the record.
  async function settle(read, readAt) {
    try {
      if (!read || disposed || !(await unconfirmedCancel(company(), order.id) || await unconfirmedReceipt(company(), order.id))) return;
      const run = async (lock) => {
        if (!lock) return false;
        const cancel = await unconfirmedCancel(company(), order.id);
        const receipt = await unconfirmedReceipt(company(), order.id);
        const done = [
          cancel && settledCancel(cancel, { history: read, order, readAt }),
          receipt && settledReceipt(receipt, { history: read, order, me: ctx.service.state?.requester, readAt }),
        ].filter(Boolean);
        for (const entry of done) await receiptJournal.finish(entry);
        return done.length > 0;
      };
      const locks = globalThis.navigator?.locks;
      const settled = locks ? await locks.request(`po-boost-receipt:${company()}:${order.id}`, { ifAvailable: true }, run) : await run({ name: 'po-boost-receipt' });
      if (settled && !disposed) await load();
    } catch {
      // settled at the next read
    }
  }

  // Talentia's history, read again (after a receipt or a cancellation too); what was shown stays meanwhile.
  async function loadHistory() {
    if (!expected()) {
      history = null;
      return render();
    }
    const seq = ++reads;
    reading = true;
    render();
    const readAt = Date.now();
    try {
      const read = await ctx.service.orderHistory(order);
      if (disposed || seq !== reads) return;
      history = read;
      historyError = null;
    } catch (err) {
      if (disposed || seq !== reads) return;
      history = null;
      historyError = err;
    }
    reading = false;
    render();
    if (history) settle(history, readAt);
  }

  // The names of the services invoices may be opened in, as one text ("Invoices", "Invoices or Archive").
  const serviceNames = (list) => [...new Set(list.map((l) => l.name))].join(lang === 'fr' ? ' ou ' : ' or ');

  // An invoice's file in its capture service, in a new tab: Talentia's list of its attachments read now (once per
  // invoice and page). Only links to a service the organization's settings name are opened.
  async function openInvoice(inv) {
    let found = links.get(inv.id);
    if (!found) {
      const files = await ctx.service.invoiceFiles(order, inv);
      const seen = new Map();
      for (const f of files) {
        const l = invoiceLink(f.link);
        if (l && !seen.has(l.url)) seen.set(l.url, l);
      }
      found = { links: [...seen.values()], files: files.length };
      links.set(inv.id, found);
    }
    if (disposed) return;
    if (found.links.length === 1) return openTab(found.links[0].url);
    if (!found.links.length) return toast(t(found.files ? 'rh.inv.notLink' : 'rh.inv.none', { number: inv.number, name: serviceNames(invoiceLinkServices()) }), 'bad', 9000);
    const m = openModal({
      title: t('rh.inv.pickTitle', { number: inv.number }), size: 'sm', testId: 'rh-invoice-files',
      content: h('div', { class: 'stack' }, h('p', { style: { margin: 0 } }, t('rh.inv.pickText', { name: serviceNames(found.links) })),
        ...found.links.map((l, i) => h('a', { class: 'btn sm', href: l.url, target: '_blank', rel: 'noopener noreferrer', 'data-testid': 'rh-invoice-file', onclick: () => m.close() },
          icon('external', { size: 14 }), t('rh.inv.file', { n: i + 1 })))),
    });
  }

  // Quantities a receipt entered with PO Boost took, in the PO's unit.
  function unitsText(row) {
    const u = units();
    // Estimated days (1.50, lib/po-rates.js): its amount at the day rate the user entered.
    if (u?.estimated) return row.amount > 0 ? u.text(u.of(row.amount)) : null;
    const qty = row.lines.reduce((s, l) => s + (Number(l?.q) || 0), 0);
    return u && qty > 0 ? `${displayNumber(qty, lang)} ${unitName(u.unit, qty, lang)}` : null;
  }

  // What can be done with a receipt: cancel it, or why not (a grayed button says it on hover).
  function action(row) {
    const can = cancellableOf(row, { order, locked: !!ctx.lockOf?.(order), offered: offered() });
    if (row.state === 'cancelled') return h('span', { class: 'rh-state off', 'data-testid': 'rh-cancelled' }, icon('x', { size: 12 }), t('rh.cancelled'));
    if (row.state === 'cancelling') return h('span', { class: 'rh-state warn', 'data-testid': 'rh-cancelling', 'data-tip': t('rh.cancellingTip') }, icon('alert', { size: 12 }), t('rh.cancelling'));
    // A cancellation of this PO not confirmed yet (1.64.4): no receipt of it offered until Talentia's history settles it
    // (settledCancel); clicking would only say so after the confirmation.
    if (pending && (can.ok || can.reason === 'refused')) {
      return h('button', {
        type: 'button', class: 'btn sm rh-off', 'aria-disabled': 'true', 'data-testid': 'rh-cancel-off', 'data-reason': 'pending',
        'data-tip': t('rh.pending', { po: order.number }), onclick: (e) => e.preventDefault(),
      }, icon('x', { size: 14 }), t('rh.cancel'));
    }
    if (can.ok) {
      // Past finance's day, still offered (1.61.1): finance locks a month by an action of its own; Talentia says if it did.
      const month = dateFormat(localeOf(lang), { month: 'long' }).format(new Date(`${row.day}T00:00:00`));
      return h('button', {
        type: 'button', class: 'btn sm rh-cancel', 'data-testid': 'rh-cancel', disabled: busy, 'data-may-be-booked': can.mayBeBooked ? '1' : null,
        'data-tip': can.mayBeBooked ? t('rh.cancelTipBooked', { month, date: displayDate(row.validatedOn, lang) }) : t('rh.cancelTip'),
        onclick: busyClick(() => cancel(row), { quiet: true }),
      }, icon('x', { size: 14 }), t('rh.cancel'));
    }
    // Talentia's refusal (its own words): grayed, yet it can be tried again (finance may reopen a month), after the confirmation.
    if (can.reason === 'refused') {
      const when = can.at ? displayDate(todayIso(new Date(can.at)), lang) : '';
      return h('button', {
        type: 'button', class: 'btn sm rh-off rh-retry', 'data-testid': 'rh-refused', 'data-reason': 'refused', disabled: busy,
        'data-tip': t('rh.why.refused', { date: when, message: can.message || '' }), 'data-tip-foot': t('rh.refusedRetry'),
        onclick: busyClick(() => cancel(row), { quiet: true }),
      }, icon('lock', { size: 14 }), t('rh.refusedShort'));
    }
    // Locked after its last receipt (1.77.1): no action at all, only said so.
    if (can.reason === 'final') return h('span', { class: 'rh-state off', 'data-testid': 'rh-final', 'data-tip': t('rh.why.final') }, icon('lock', { size: 12 }), t('rh.final'));
    // Received automatically by Talentia (1.78): no action, said so.
    if (can.reason === 'auto') return h('span', { class: 'rh-state off', 'data-testid': 'rh-auto', 'data-tip': t('auto.help') }, icon('zap', { size: 12 }), t('auto.short'));
    // Known not to change: an earlier receipt finance booked, or one Talentia refuses as invoiced (its figures said).
    const shut = can.reason === 'validated' || can.reason === 'invoiced';
    const tip = can.reason === 'invoiced' && can.left != null
      ? t('rh.why.invoicedTotal', { invoiced: money(can.invoiced), amount: money(can.amount), left: money(can.left) })
      : t(`rh.why.${can.reason}`, { date: displayDate(row.validatedOn, lang) });
    return h('button', {
      type: 'button', class: 'btn sm rh-off', 'aria-disabled': 'true',
      'data-testid': can.reason === 'validated' ? 'rh-validated' : can.reason === 'invoiced' ? 'rh-invoiced' : 'rh-cancel-off',
      'data-reason': can.reason, 'data-tip': tip, onclick: (e) => e.preventDefault(),
    }, icon(shut ? 'lock' : 'x', { size: 14 }), t(can.reason === 'validated' ? 'rh.validated' : can.reason === 'invoiced' ? 'rh.invoicedShort' : 'rh.cancel'));
  }

  // An invoice under its receipt: its number, day and amount, and how to see it.
  function invoiceRow(inv) {
    const name = serviceNames(invoiceLinkServices());
    const open = !inv.files
      ? h('span', { class: 'muted', 'data-testid': 'rh-invoice-nofile', 'data-tip': t('rh.noInvoiceFileTip') }, t('rh.noInvoiceFile'))
      : !name
        ? h('span', { class: 'muted', 'data-testid': 'rh-invoice-talentia', 'data-tip': t('rh.invoiceInTalentiaTip') }, t('rh.invoiceInTalentia'))
        : h('button', { type: 'button', class: 'btn sm', 'data-testid': 'rh-invoice-open', 'data-tip': t('rh.openInvoiceTip', { name }), onclick: busyClick(() => openInvoice(inv).catch((err) => toast(errorText(err), 'bad', 9000))) },
          icon('external', { size: 14 }), t('rh.openInvoice', { name }));
    return h('tr', { class: 'rh-inv', 'data-testid': 'rh-invoice', 'data-number': inv.number },
      h('td', { class: 'nowrap' }, h('span', { class: 'rh-inv-name' }, icon('fileText', { size: 13 }), t('rh.invoice', { number: inv.number })), h('div', { class: 'sub' }, displayDate(inv.day, lang))),
      h('td', { class: 'num' }, money(inv.amount)),
      h('td', { class: 'muted' }, t('rh.invoiced'), payment(inv.number)),
      h('td', { class: 'rh-act' }, open));
  }

  function render() {
    if (disposed) return;
    if (!entries || history === undefined) {
      el.replaceChildren(h('div', { class: 'muted rh-wait' }, dataWait(t('rh.reading'), { testId: 'rh-wait' }), h('span', null, t('rh.reading'))));
      return;
    }
    const rows = receiptRows({
      order, entries, months: monthsOfOrder(ctx.receiptMonths, order), today: todayIso(), validationDay: validationDayOf(ctx.settings), me: ctx.service.state.requester || '',
      history,
    });
    const total = Number(order.received) || 0;
    onCount?.(rows.filter((r) => r.state !== 'cancelled').length);
    // What is received in all is the page's key figure (1.62): here, what is invoiced, and Talentia being read.
    const said = [
      history && invoiced ? h('span', { 'data-testid': 'rh-invoiced-all' }, t('rh.invoicedAll', { total: money(history.invoiced) })) : null,
      reading ? h('span', { class: 'muted' }, dataWait(t('rh.reading'), { testId: 'rh-wait' }), ' ', t('rh.reading')) : null,
    ].filter(Boolean);
    const head = said.length ? h('div', { class: 'rh-total' }, ...said) : null;
    const notes = [
      // Said whatever the rows show (1.64.4): the receipt it was for may no longer be in Talentia's history.
      pending ? h('div', { class: 'banner warn rh-banner', 'data-testid': 'rh-cancel-pending' }, icon('alert'), h('div', { class: 'grow' }, t('rh.pending', { po: order.number }))) : null,
      historyError ? h('div', { class: 'banner warn rh-banner', 'data-testid': 'rh-history-failed' }, icon('alert'), h('div', { class: 'grow' }, t('rh.historyFailed', { error: errorText(historyError) }))) : null,
      history && !history.consistent ? h('div', { class: 'banner warn rh-banner', 'data-testid': 'rh-history-off' }, icon('alert'), h('div', { class: 'grow' }, t('rh.historyOff', { sum: money(history.received), total: money(total) }))) : null,
    ].filter(Boolean);
    const unmatched = history ? history.invoices.filter((i) => i.receipt == null) : [];
    if (!rows.length && !unmatched.length) {
      el.replaceChildren(...[head, ...notes, h('div', { class: 'muted', 'data-testid': 'rh-none' }, t('rh.none'))].filter(Boolean));
      return;
    }
    const tr = (row) => {
      const amount = row.amount != null ? [money(row.amount), unitsText(row) ? h('div', { class: 'sub' }, unitsText(row)) : null]
        : [h('span', { class: 'muted' }, '—'), row.total != null ? h('div', { class: 'sub' }, t('rh.totalThen', { total: money(row.total) })) : null];
      const sub = [row.n ? t('rh.receiptN', { n: row.n }) : null, row.latest ? t('rh.latest') : null].filter(Boolean).join(' · ');
      return [h('tr', { 'data-testid': 'rh-row', 'data-day': row.day, 'data-state': row.state, 'data-n': row.n ? String(row.n) : null, class: row.state === 'cancelled' ? 'cancelled' : null },
        h('td', { class: 'nowrap' }, displayDate(row.day, lang), sub ? h('div', { class: 'sub' }, sub) : null),
        h('td', { class: 'num' }, ...amount.filter(Boolean)),
        // Who entered it: their name when known (1.66, ui/people.js).
        // Received automatically (1.78): by Talentia itself, whatever technical account it used.
        h('td', null, autoReceived(order) && !row.mine ? h('span', { 'data-testid': 'rh-by-talentia' }, t('auto.byTalentia')) : row.mine ? t('rh.byYou', { by: nameOfLogin(row.by) || '—' }) : row.by ? personEl(row.by) : '—'),
        h('td', { class: 'rh-act' }, action(row))),
      ...(row.invoices || []).map(invoiceRow)];
    };
    el.replaceChildren(...[head, ...notes].filter(Boolean),
      h('table', { class: 'table rh-table' },
        h('thead', null, h('tr', null, h('th', null, t('rh.col.date')), h('th', { class: 'num' }, t('rh.col.amount')), h('th', null, t('rh.col.by')),
          h('th', null, h('span', { class: 'sr-only' }, t('rh.col.action'))))),
        h('tbody', null, ...rows.flatMap(tr)),
        unmatched.length ? h('tbody', { 'data-testid': 'rh-unmatched' }, h('tr', null, h('th', { colspan: '4', class: 'rh-sub-head' }, t('rh.unmatched'))), ...unmatched.map(invoiceRow)) : null),
      h('p', { class: 'help rh-note' }, t(history ? 'rh.noteTalentia' : 'rh.note', { day: dayOfMonthText(validationDayOf(ctx.settings), lang) }), ' ', guideLink('receipts', { dialog: true })));
  }

  // Cancels the latest receipt: said first, then once per PO across tabs (a receipt being booked waits), checked on
  // Talentia's list before (still the one shown) and after (the total went down).
  async function cancel(row) {
    const last = String(order.raw?.dateReception || '').slice(0, 10);
    const shown = { day: last, by: String(order.raw?.receptionBy || ''), total: Number(order.received) || 0 };
    const params = { po: order.number, date: displayDate(row.day, lang), by: row.by || '—', amount: row.amount != null ? money(row.amount) : '', total: money(shown.total) };
    const ok = await confirmDialog({
      title: t('rh.confirmTitle', params), text: t(row.amount != null ? 'rh.confirmText' : 'rh.confirmTextTotal', params),
      confirmLabel: t('rh.confirm'), cancelLabel: t('rh.keep'), danger: true,
    });
    if (!ok || disposed) return;
    if (await unconfirmedCancel(company(), order.id).catch(() => null)) {
      toast(t('rh.pending', { po: order.number }), 'bad', 8000);
      return;
    }
    const locks = globalThis.navigator?.locks;
    const run = async (lock) => {
      if (!lock) {
        toast(t('rd.busy'), 'bad', 7000);
        return;
      }
      busy = true;
      ctx.sending = true;
      render();
      let res = null;
      try {
        res = await ctx.service.cancelReceipt(order, { shown, target: { day: row.day, by: row.by, amount: row.amount, entryId: row.entry?.id || null }, journal: receiptJournal });
        if (res.outcome === 'cancelled') {
          toast(t(res.last ? 'rh.done' : 'rh.doneNone', { po: order.number, amount: money(res.amount), total: money(res.after), date: res.last ? displayDate(res.last.day, lang) : '', by: res.last?.by || '—' }), 'ok', 9000);
        } else if (res.outcome === 'refused') toast(t('rh.refused', { po: order.number, message: res.message }), 'bad', 12000);
        else if (res.outcome === 'notCancelled') toast(t('rh.notDone', { po: order.number }), 'bad', 9000);
        else toast(t('rh.unknown', { po: order.number }), 'bad', 12000);
      } catch (err) {
        toast(errorText(err), 'bad', 9000);
      } finally {
        busy = false;
        ctx.sending = false;
      }
      // What was done, and the row Talentia's list gave just after (1.77): the page reads the PO again with it.
      await onChanged?.(res);
      await load();
      // The page read Talentia again (onChanged): its history too, unless it could not.
      if (!reading) loadHistory();
    };
    if (locks) await locks.request(`po-boost-receipt:${company()}:${order.id}`, { ifAvailable: true }, run);
    else await run({ name: 'po-boost-receipt' });
  }

  render();
  load();
  loadHistory();
  return { el, render, reload: () => Promise.all([load(), loadHistory()]), dispose: () => { disposed = true; } };
}
