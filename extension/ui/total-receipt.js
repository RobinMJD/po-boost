// Two ways a receipt ends what is left on a PO (1.77; 1.77.1 as Talentia showed them, 2026-12-15):
// - **Receive everything left…** (Talentia's "Réception totale", lib/total-receipt.js, TalentiaService.totalReceiptCheck
//   / receiveAll): the rest received at once, its amounts set by Talentia. A plain confirmation: what is received, dated
//   when, and that it can still be cancelled until Finance closes the current month (as any receipt). Read first (its row
//   in the receipts list, whether Talentia offers it); one request, once per PO across tabs (its receipt lock), never sent
//   again by itself; the result read back from Talentia and said in the dialog.
// - **Lock after receipt** (Talentia's "Réception avec blocage"): an option of Receive and of a plan's review, per PO;
//   its confirmation (lockConfirm) says, per PO locked, what is released from its budget and that the receipt can't be
//   cancelled, with a box to tick.
import { h, icon } from './dom.js';
import { openModal, toast } from './components.js';
import { t, getLanguage, errorText } from '../lib/i18n.js';
import { displayMoney, todayIso } from '../lib/format.js';
import { totalDateProblem, NOTE_MAX } from '../lib/total-receipt.js';
import { receiptJournal, unconfirmedReceipt } from '../lib/receipts.js';

// Days in numbers (yyyy-mm-dd), as said everywhere numerically.
const dayText = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(String(iso || '')) ? iso : '—');
// A text's **bold** parts, as What's new writes them.
const rich = (text) => String(text).split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? h('strong', null, part) : part)).filter((part) => part !== '');

// Receive everything left on `order` (Talentia's "Réception totale"). `onDone(result)`: after a receipt sent (whatever
// Talentia then said); `onClose()`: once the dialog is closed.
export function totalReceiptDialog(ctx, order, { onDone = null, onClose = null } = {}) {
  const lang = getLanguage();
  const po = String(order.number);
  const money = (n) => displayMoney(n, lang);
  const company = order.company || ctx.service.company;
  const body = h('div', { class: 'cl-body', 'data-testid': 'total-body' });
  const modal = openModal({ title: t('tr.titleChecking', { po }), testId: 'total-dialog', size: 'md', content: body, onClose: () => onClose?.() });
  const openedAt = Date.now();
  let busy = false;
  const cancelBtn = (label = t('g.cancel'), primary = false) => h('button', { type: 'button', class: primary ? 'btn primary' : 'btn', 'data-testid': 'total-cancel', onclick: () => modal.close() }, label);

  body.replaceChildren(h('p', { class: 'muted', 'data-testid': 'total-reading' }, h('span', { class: 'spinner sm' }), ' ', t('tr.reading', { po })));
  modal.setFooter([cancelBtn()]);
  (async () => {
    let check;
    let pending = null;
    try {
      [check, pending] = await Promise.all([ctx.service.totalReceiptCheck(order), unconfirmedReceipt(company, order.id).catch(() => null)]);
    } catch (err) {
      if (!modal.open) return;
      body.replaceChildren(h('div', { class: 'banner bad', 'data-testid': 'total-error' }, icon('alert'), h('div', { class: 'grow' }, errorText(err))));
      return;
    }
    if (!modal.open) return;
    if (!check.row || !check.offered) return notOffered(check);
    confirm(check.facts, pending);
  })();

  function notOffered(check) {
    modal.setTitle(t('tr.titleNotOffered', { po }));
    body.replaceChildren(h('div', { class: 'banner info', 'data-testid': 'total-not-offered' }, icon('info'),
      h('div', { class: 'grow' }, t(check.row ? 'tr.notOffered' : 'tr.notListed', { po }))));
    modal.setFooter([cancelBtn(t('g.done'), true)]);
  }

  function confirm(facts, pending) {
    modal.setTitle(t('tr.title', { po }));
    let date = todayIso();
    const today = date;
    const dateInput = h('input', {
      type: 'date', class: 'input', id: 'total-date', 'data-testid': 'total-date', value: date, max: today, min: facts.poDate || '2000-01-01', 'aria-describedby': 'total-date-help',
      onchange: () => { date = dateInput.value; update(); },
    });
    const dateHelp = h('div', { class: 'help', id: 'total-date-help', 'data-testid': 'total-date-help' });
    const note = h('input', { class: 'input', id: 'total-note', 'data-testid': 'total-note', maxlength: String(NOTE_MAX), autocomplete: 'off' });
    const what = h('p', { 'data-testid': 'total-what' });
    const go = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'total-confirm', disabled: true, onclick: () => send() }, icon('truck', { size: 16 }), h('span'));
    const problem = () => totalDateProblem(date, { today, poDate: facts.poDate });
    function update() {
      const p = problem();
      dateHelp.textContent = p ? t(`tr.date.${p}`, { date: dayText(facts.poDate) }) : t(facts.poDate ? 'tr.dateHelp' : 'tr.dateHelpNoPo', { date: dayText(facts.poDate), day: dayText(date) });
      dateHelp.classList.toggle('bad-text', !!p);
      what.textContent = t('tr.what', { po, left: money(facts.left), ordered: money(facts.ordered), pct: facts.pct, date: dayText(date) });
      go.lastChild.textContent = t('tr.confirm');
      go.disabled = busy || !!p;
    }
    body.replaceChildren(...[
      pending ? h('div', { class: 'banner warn', 'data-testid': 'total-pending' }, icon('alert'), h('div', { class: 'grow' }, t('tr.pending', { po, date: dayText(pending.date) }))) : null,
      what,
      h('div', { class: 'field' }, h('label', { for: 'total-date' }, t('tr.date')), dateInput, dateHelp),
      h('div', { class: 'field' }, h('label', { for: 'total-note' }, t('tr.note')), note, h('div', { class: 'help' }, t('tr.noteHelp', { max: NOTE_MAX }))),
    ].filter(Boolean));
    modal.setFooter([cancelBtn(), go]);
    update();
    setTimeout(() => modal.el.querySelector('[data-testid="total-cancel"]')?.focus(), 40);

    async function send() {
      if (busy || problem()) return;
      const run = async (lock) => {
        if (!lock) {
          toast(t('rd.busy'), 'bad', 7000);
          return;
        }
        busy = true;
        ctx.sending = true;
        update();
        modal.setDismissible(false);
        go.lastChild.textContent = t('tr.sending', { po });
        let result;
        try {
          // A receipt of this PO sent from another tab since this dialog opened, not confirmed yet: nothing is sent.
          const newer = await unconfirmedReceipt(company, order.id).catch(() => null);
          result = newer && Number(newer.at) > openedAt ? { outcome: 'pending', pending: newer }
            : await ctx.service.receiveAll(order, { expected: { ordered: facts.ordered, received: facts.received, left: facts.left }, date, note: note.value, journal: receiptJournal });
        } catch (err) {
          result = { outcome: 'failed', error: err };
        } finally {
          busy = false;
          ctx.sending = false;
          modal.setDismissible(true);
        }
        outcome(result, facts, date);
        if (['received', 'notReceived', 'refused', 'unknown'].includes(result.outcome)) onDone?.(result);
      };
      // Held while it is under way, as any receipt of the PO (1.36): other tabs, and a second click, see it.
      const locks = globalThis.navigator?.locks;
      const name = `po-boost-receipt:${company}:${order.id}`;
      if (locks) await locks.request(name, { ifAvailable: true }, run);
      else await run({ name });
    }
  }

  function outcome(r, facts, date) {
    const params = { po, left: money(facts.left), date: dayText(r.receivedOn || date), message: r.message || '', got: r.formLeft == null ? '—' : money(r.formLeft), shown: money(facts.left) };
    let box;
    if (r.outcome === 'received') {
      modal.setTitle(t('tr.titleDone', { po }));
      box = h('div', { class: 'banner ok', 'data-testid': 'total-done' }, icon('checkCircle'), h('div', { class: 'grow' }, h('p', null, h('b', null, t('tr.done', params))), h('p', null, t('tr.doneNext'))));
    } else if (r.outcome === 'unknown') {
      box = h('div', { class: 'banner warn', 'data-testid': 'total-unknown' }, icon('alert'), h('div', { class: 'grow' }, h('div', null, t('tr.unknown', params)),
        r.failure ? h('div', { class: 'muted' }, errorText(r.failure)) : null));
    } else if (r.outcome === 'notReceived' || r.outcome === 'refused') {
      box = h('div', { class: 'banner bad', 'data-testid': 'total-not-received' }, icon('alert'), h('div', { class: 'grow' }, t(r.outcome === 'refused' ? 'tr.refused' : 'tr.notReceived', params)));
    } else if (r.outcome === 'changed') {
      box = h('div', { class: 'banner warn', 'data-testid': 'total-changed', 'data-reason': r.reason }, icon('alert'),
        h('div', { class: 'grow' }, h('div', null, t(`tr.changed.${r.reason}`, params)), h('div', { class: 'muted' }, t('tr.formLeft'))));
    } else if (r.outcome === 'pending') {
      box = h('div', { class: 'banner warn', 'data-testid': 'total-changed', 'data-reason': 'pending' }, icon('alert'), h('div', { class: 'grow' }, t('tr.pending', { po, date: dayText(r.pending.date) })));
    } else {
      box = h('div', { class: 'banner bad', 'data-testid': 'total-failed', 'data-code': r.error?.code || '' }, icon('alert'),
        h('div', { class: 'grow' }, h('div', null, errorText(r.error)), h('div', { class: 'muted' }, t('tr.nothingSent'))));
    }
    body.replaceChildren(box);
    modal.setFooter([cancelBtn(t('g.done'), true)]);
  }
  return modal;
}

// The confirmation of a receipt after which POs are locked (1.77.1, Talentia's "Réception avec blocage"): what is
// received (`text`), then a red section per PO locked (`locks`: [{ po, never (what is released, said) }]): its budget
// released, nothing more received on it, the receipt not cancellable, when to lock, and its own box to tick. The button
// works once every box is ticked; Cancel has the focus. Resolves to true once confirmed.
export function lockConfirm({ title, text, locks, confirmLabel, cancelLabel = t('g.cancel'), demo = false }) {
  return new Promise((resolve) => {
    let answered = false;
    const answer = (yes) => {
      if (answered) return;
      answered = true;
      resolve(yes);
    };
    const boxes = [];
    const update = () => { go.disabled = !boxes.every((b) => b.checked); };
    const sections = locks.map((l) => {
      const box = h('input', { type: 'checkbox', 'data-testid': 'lock-check', 'data-po': l.po, onchange: () => update() });
      boxes.push(box);
      return h('section', { class: `banner ${demo ? 'info' : 'bad'} lock-section`, role: 'note', 'data-testid': 'lock-section', 'data-po': l.po }, icon('lock'),
        h('div', { class: 'grow' },
          h('p', null, ...rich(t('blk.section', { po: l.po, never: l.never }))),
          h('p', null, t('blk.onlyIf')),
          h('label', { class: 'pref-check cl-check' }, box, h('span', null, h('b', null, t('blk.check', { po: l.po }))))));
    });
    const go = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'lock-ok', disabled: true, onclick: () => { answer(true); modal.close(); } }, confirmLabel);
    const cancel = h('button', { type: 'button', class: 'btn', 'data-testid': 'lock-cancel', onclick: () => modal.close() }, cancelLabel);
    const modal = openModal({
      title, testId: 'lock-confirm', size: 'md', onClose: () => answer(false),
      content: h('div', { class: 'cl-body' }, typeof text === 'string' ? h('p', null, text) : text, ...sections),
    });
    modal.setFooter([cancel, go]);
    setTimeout(() => cancel.focus(), 40);
  });
}
