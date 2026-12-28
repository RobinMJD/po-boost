// Closing a PO in Talentia ("Solder", 1.72, lib/close-po.js, TalentiaService.closeCheck / closeOrder): read first (its row
// in Talentia's list of all POs, whether Talentia offers it, its history); refused while more is received than invoiced;
// otherwise a confirmation that leads nowhere by itself: what closing does, the rule that every invoice must be booked
// first (with the fiscal year's last months said apart), the figures, a box to tick and the PO's number to type. One
// request, never sent again by itself; the result read back from Talentia and said as it is. Blocked, it can still be closed
// anyway (1.77: Talentia allows it), after a stronger confirmation naming what is not invoiced; recorded so.
// The buttons that only leave the dialog never say "Close" (1.77): Keep the PO open, Cancel, Done.
import { autoReceived } from '../lib/auto-receipt.js';
import { guideLink } from './guide-link.js';
import { h, icon } from './dom.js';
import { openModal, toast, busyClick } from './components.js';
import { t, getLanguage, errorText } from '../lib/i18n.js';
import { displayMoney, todayIso } from '../lib/format.js';
import * as store from '../lib/store.js';
import { closeReady, closeJournal, unconfirmedClose, fiscalYearEnding } from '../lib/close-po.js';
import { financeOf } from '../lib/insights.js';
import { snoozed, withFollowupNote } from '../lib/followups.js';

// Days in numbers (yyyy-mm-dd), as said everywhere numerically.
const dayText = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(String(iso || '')) ? iso : '—');
// What "Remind me later" sets: the PO's next check, in a week.
export const CLOSE_REMIND_DAYS = 7;

// Whether a PO's page offers to close it: approved, or marked received, from Talentia's lists, not closed (Talentia's
// menu says the rest when asked).
export const closeOffered = (order) => !!order?.id && (order.source === 'reception' || order.source === 'received')
  && ['2', '3'].includes(String(order.status)) && !(order.raw?.isSolde === true || order.raw?.isSolde === 'true');

// The dialog. `onHistory()`: shows the PO's receipts and invoices (its page's tab); `onClosed(result)`: after a close
// Talentia confirmed (or could not be told), with the line saying it closed; `onLink()`: the user asked to link its
// replacement PO afterwards. `saysClosed` (1.77, the PO's page): that line is the caller's to show, not a toast.
export function closePoDialog(ctx, order, { onHistory = null, onClosed = null, onLink = null, saysClosed = false } = {}) {
  const lang = getLanguage();
  const po = String(order.number);
  const money = (n) => displayMoney(n, lang);
  const body = h('div', { class: 'cl-body', 'data-testid': 'close-po-body' });
  const modal = openModal({ title: t('cl.titleChecking', { po }), testId: 'close-po-dialog', size: 'md', content: body, help: guideLink('closePo', { dialog: true }) });
  let busy = false;
  const cancelBtn = (label = t('g.cancel')) => h('button', { type: 'button', class: 'btn primary', 'data-testid': 'close-po-cancel', autofocus: true, onclick: () => modal.close() }, label);
  const focusCancel = () => setTimeout(() => modal.el.querySelector('[data-testid="close-po-cancel"]')?.focus(), 40);

  body.replaceChildren(h('p', { class: 'muted', 'data-testid': 'close-po-reading' }, h('span', { class: 'spinner sm' }), ' ', t('cl.reading', { po })));
  modal.setFooter([cancelBtn()]);
  (async () => {
    let check;
    let pending = null;
    try {
      [check, pending] = await Promise.all([ctx.service.closeCheck(order), unconfirmedClose(order.company || ctx.service.company, order.id).catch(() => null)]);
    } catch (err) {
      if (!modal.open) return;
      body.replaceChildren(h('div', { class: 'banner bad', 'data-testid': 'close-po-error' }, icon('alert'), h('div', { class: 'grow' }, errorText(err))));
      return;
    }
    if (!modal.open) return;
    if (!check.offered) return notOffered(check);
    if (check.verdict.kind === 'blocked') return blocked(check, pending);
    confirm(check, pending);
  })();

  function figures(facts) {
    const row = (id, label, value) => h('div', { class: 'cl-fig', 'data-testid': `close-po-fig-${id}` }, h('span', { class: 'k' }, label), h('b', { class: 'v' }, value));
    return h('div', { class: 'cl-figs', 'data-testid': 'close-po-figures' },
      row('ordered', t('cl.fig.ordered'), money(facts.ordered)),
      row('received', t('cl.fig.received'), money(facts.received)),
      row('invoiced', t('cl.fig.invoiced'), money(facts.invoiced)),
      row('invoices', t('cl.fig.invoices'), facts.invoices == null ? '—' : String(facts.invoices)),
      row('lastInvoice', t('cl.fig.lastInvoice'), dayText(facts.lastInvoice)),
      row('lastReceipt', t('cl.fig.lastReceipt'), dayText(facts.lastReceipt)));
  }

  function notOffered(check) {
    modal.setTitle(t('cl.titleNotOffered', { po }));
    const why = check.eligible?.reason === 'closed' ? t('cl.alreadyClosed', { po }) : t('cl.notOffered', { po });
    body.replaceChildren(h('div', { class: 'banner info', 'data-testid': 'close-po-not-offered' }, icon('info'), h('div', { class: 'grow' }, why)));
    modal.setFooter([cancelBtn(t('g.done'))]);
  }

  function blocked(check, pending = null) {
    const v = check.verdict;
    modal.setTitle(t('cl.titleBlocked', { po }));
    body.replaceChildren(
      h('div', { class: 'banner bad', role: 'alert', 'data-testid': 'close-po-blocked' }, icon('alert'),
        h('div', { class: 'grow' },
          h('p', null, h('b', null, t('cl.blocked', { received: money(v.received), invoiced: money(v.invoiced), missing: money(v.notInvoiced) }))),
          // Received automatically by Talentia (1.78): its invoice comes with the receipt; said so.
          h('p', { 'data-testid': autoReceived(order) ? 'close-po-auto' : null }, t(autoReceived(order) ? 'cl.blockedAuto' : 'cl.blockedWhy')))),
      figures(check.facts));
    const remind = h('button', {
      type: 'button', class: 'btn', 'data-testid': 'close-po-remind',
      onclick: busyClick(async () => {
        await store.update(store.KEYS.followups, (value) => {
          const next = snoozed(value, order, CLOSE_REMIND_DAYS, todayIso()) || value;
          return withFollowupNote(next, order, t('cl.remindNote')) || next;
        }, {});
        toast(t('cl.reminded', { po, days: CLOSE_REMIND_DAYS }));
        modal.close();
      }),
    }, icon('clock', { size: 16 }), t('cl.remind'));
    const history = onHistory ? h('button', { type: 'button', class: 'btn', 'data-testid': 'close-po-history', onclick: () => { modal.close(); onHistory(); } }, icon('truck', { size: 16 }), t('cl.history')) : null;
    // Talentia closes it all the same (observed 2026-12-15): offered, on the left, never focused; a stronger confirmation
    // follows. Keep the PO open stays the default.
    const anyway = v.notInvoiced > 0 && v.received > 0 ? h('button', {
      type: 'button', class: 'btn ghost danger cl-anyway', 'data-testid': 'close-po-anyway', title: t('cl.anywayTip'), onclick: () => confirm(check, pending, { forced: true }),
    }, icon('lock', { size: 16 }), t('cl.anyway')) : null;
    modal.setFooter([anyway, history, remind, cancelBtn(t('cl.keepOpen'))]);
    focusCancel();
  }

  // `forced` (1.77): closed although more is received than invoiced, after saying what that means.
  function confirm(check, pending, { forced = false } = {}) {
    const v = check.verdict;
    const facts = check.facts;
    const missing = money(v.notInvoiced);
    modal.setTitle(forced ? t('cl.anywayTitle', { po, missing }) : t('cl.title', { po }));
    const yearEnd = fiscalYearEnding(todayIso(), financeOf(ctx.settings).fyStart);
    const ticked = h('input', { type: 'checkbox', id: 'close-po-check', 'data-testid': 'close-po-check', onchange: () => update() });
    const typed = h('input', {
      class: 'input', id: 'close-po-typed', 'data-testid': 'close-po-typed', inputmode: 'numeric', autocomplete: 'off', spellcheck: 'false',
      'aria-describedby': 'close-po-typed-help', oninput: () => update(),
    });
    const link = onLink ? h('input', { type: 'checkbox', id: 'close-po-link', 'data-testid': 'close-po-link' }) : null;
    const go = h('button', { type: 'button', class: 'btn danger', 'data-testid': 'close-po-confirm', disabled: true, onclick: () => send() }, icon('lock', { size: 16 }),
      t(forced ? 'cl.anywayConfirm' : 'cl.confirm', { po }));
    const update = () => { go.disabled = busy || !closeReady({ ticked: ticked.checked, typed: typed.value, po }); };
    body.replaceChildren(...[
      pending ? h('div', { class: 'banner warn', 'data-testid': 'close-po-pending' }, icon('alert'), h('div', { class: 'grow' }, t('cl.pending', { po, date: dayText(todayIso(new Date(pending.at))) }))) : null,
      ctx.demo ? h('div', { class: 'banner info', 'data-testid': 'close-po-demo' }, icon('info'), h('div', { class: 'grow' }, t('demo.nothingSent'))) : null,
      h('div', { class: 'cl-what', 'data-testid': 'close-po-what' },
        h('p', null, t('cl.what')),
        h('ul', null,
          h('li', null, t('cl.what.noMore')),
          h('li', null, t('cl.what.released', { amount: money(v.released) })),
          h('li', null, h('b', null, t('cl.what.final'))))),
      forced ? h('div', { class: 'banner bad cl-rule', role: 'note', 'data-testid': 'close-po-missing' }, icon('alert'),
        h('div', { class: 'grow' }, h('p', null, h('b', null, t('cl.anywayWhy', { missing }))), h('p', null, t('cl.anywayWhen'))))
        : h('div', { class: 'banner bad cl-rule', role: 'note', 'data-testid': 'close-po-rule' }, icon('alert'),
          h('div', { class: 'grow' }, h('p', null, h('b', null, t('cl.rule'))), h('p', null, t('cl.ruleWhy')))),
      yearEnd.ending ? h('div', { class: 'banner bad', role: 'alert', 'data-testid': 'close-po-year-end' }, icon('calendar'),
        h('div', { class: 'grow' }, h('b', null, t('cl.yearEnd', { date: dayText(yearEnd.yearEnd) })))) : null,
      v.kind === 'invoicedMore' ? h('div', { class: 'banner warn', 'data-testid': 'close-po-invoiced-more' }, icon('alert'),
        h('div', { class: 'grow' }, t('cl.invoicedMore', { invoiced: money(v.invoiced), received: money(v.received), over: money(v.overInvoiced) }))) : null,
      v.kind === 'unused' ? h('p', { class: 'help', 'data-testid': 'close-po-unused' }, t('cl.unused')) : null,
      figures(facts),
      h('label', { class: 'pref-check cl-check', for: 'close-po-check' }, ticked, h('span', null, h('b', null, forced ? t('cl.anywayCheck', { missing }) : t('cl.check')))),
      h('div', { class: 'field' }, h('label', { for: 'close-po-typed' }, t('cl.type', { po })), typed,
        h('div', { class: 'help', id: 'close-po-typed-help' }, t('cl.typeHelp'))),
      link ? h('label', { class: 'pref-check', for: 'close-po-link' }, link, h('span', null, t('cl.link'), h('span', { class: 'help' }, t('cl.linkHelp')))) : null,
    ].filter(Boolean));
    modal.setFooter([go, cancelBtn()]);
    focusCancel();

    async function send() {
      if (busy || !closeReady({ ticked: ticked.checked, typed: typed.value, po })) return;
      busy = true;
      update();
      modal.setDismissible(false);
      go.replaceChildren(h('span', { class: 'spinner sm' }), t('cl.closing', { po }));
      let result;
      try {
        const close = () => ctx.service.closeOrder(order, {
          expected: { ordered: facts.ordered, received: facts.received, invoiced: facts.invoiced }, journal: closeJournal, ...(forced ? { force: { notInvoiced: v.notInvoiced } } : {}),
        });
        // Held while the close is under way (1.73): other tabs, and reloading a local copy, see a write in progress.
        result = navigator.locks ? await navigator.locks.request(`po-boost-close:${order.company || ''}:${order.id}`, close) : await close();
      } catch (err) {
        modal.setDismissible(true);
        busy = false;
        modal.close();
        toast(errorText(err), 'bad', 9000);
        return;
      }
      modal.setDismissible(true);
      modal.close();
      const closedText = result.outcome !== 'closed' ? ''
        : forced ? t('cl.doneMissing', { po, date: result.closedOn || dayText(todayIso()), missing })
          : result.closedOn ? t('cl.done', { po, date: result.closedOn }) : t('cl.doneNoDate', { po });
      if (closedText) {
        if (!saysClosed) toast(closedText, 'ok', forced ? 10000 : 8000);
      } else if (result.outcome === 'refused') toast(t('cl.refused', { po, message: result.message }), 'bad', 12000);
      else if (result.outcome === 'notClosed') toast(t('cl.notClosed', { po }), 'bad', 12000);
      else toast(t('cl.unknown', { po }), 'bad', 15000);
      onClosed?.(result, closedText);
      if (result.outcome === 'closed' && link?.checked) onLink?.();
    }
  }
  return modal;
}
