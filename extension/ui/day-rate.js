// A PO's day rate (1.50, lib/po-rates.js), for a PO whose lines have no number of days in Talentia: entered here, its
// page then counts it in estimated days. Nothing is sent to Talentia. Calls `onSaved()` once saved or removed.
import { h, icon } from './dom.js';
import { openModal, toast } from './components.js';
import { t, getLanguage } from '../lib/i18n.js';
import { displayMoney, displayNumber, parseUserNumber } from '../lib/format.js';
import { validRate, rateOf, estimatedUnits, workedOutNumber } from '../lib/po-rates.js';

export function dayRateDialog(ctx, order, { onSaved = null } = {}) {
  const lang = getLanguage();
  const po = order.number;
  const current = rateOf(ctx.poRates, order);
  const input = h('input', {
    class: 'input money-input', id: 'dr-rate', 'data-testid': 'dr-rate', inputmode: 'decimal', autocomplete: 'off', autofocus: true,
    value: current != null ? displayNumber(current, lang, 2) : '',
  });
  const preview = h('p', { class: 'help', 'data-testid': 'dr-preview' });
  const problem = h('p', { class: 'field-error', 'data-testid': 'dr-problem', hidden: true });
  const rate = () => validRate(parseUserNumber(input.value, lang));
  const save = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'dr-save', onclick: () => finish(rate()) }, icon('save', { size: 16 }), t('g.save'));
  const remove = current != null
    ? h('button', { type: 'button', class: 'btn dr-remove', 'data-testid': 'dr-remove', onclick: () => finish(null) }, icon('trash', { size: 16 }), t('dr.remove')) : null;

  // What the rate gives, as it is typed: the PO's amount in days; or why it cannot be kept.
  function draw() {
    const r = rate();
    const typed = input.value.trim() !== '';
    save.disabled = r == null || r === current;
    problem.hidden = !typed || r != null;
    problem.textContent = t('dr.invalid');
    const est = r != null ? estimatedUnits(order.amount, r) : null;
    preview.textContent = est ? t('dr.preview', { amount: displayMoney(order.amount, lang), days: workedOutNumber(est.ordered, lang) }) : '';
  }

  let busy = false;
  async function finish(r) {
    if (busy || (r == null && current == null)) return;
    busy = true;
    try {
      await ctx.setPoRate(order, r);
    } catch {
      busy = false;
      problem.hidden = false;
      problem.textContent = t('dr.notSaved');
      return;
    }
    m.close();
    toast(r == null ? t('dr.removed', { po }) : t('dr.saved', { po, rate: displayMoney(r, lang) }));
    onSaved?.();
  }

  input.addEventListener('input', draw);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.repeat && !save.disabled) finish(rate()); });
  const m = openModal({
    title: t('dr.title', { po }), size: 'sm', testId: 'day-rate',
    content: h('div', { class: 'stack' },
      h('p', { style: { margin: 0 } }, t('dr.intro', { po })),
      h('div', { class: 'field' }, h('label', { for: 'dr-rate' }, t('dr.label')), input, preview, problem)),
    footer: [remove, h('button', { type: 'button', class: 'btn', 'data-testid': 'dr-cancel', onclick: () => m.close() }, t('g.cancel')), save].filter(Boolean),
  });
  draw();
  setTimeout(() => input.select(), 40);
  return m;
}
