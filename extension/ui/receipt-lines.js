// The lines of a receipt being entered (1.36): the PO's lines as Talentia's view shows them, a quantity on each, what it
// comes to, and PO Boost's own check (not a number, more than still expected). Nothing is sent to Talentia while typing:
// its receipt page locks the PO, so it is opened only to book (lib/talentia/receipt.js receive()).
import { h, icon } from './dom.js';
import { t, getLanguage } from '../lib/i18n.js';
import { displayMoney, displayNumber, displayDate, todayIso, isValidIso, roundMoney, dateFormat, numberFormat, localeOf } from '../lib/format.js';
import { checkReceipt, parseQuantity } from '../lib/receipt-plan.js';
import { unitsText, unitName } from '../lib/po-rates.js';
import { addMonths, monthEnd, validationDate, validationDayOf } from '../lib/receipt-months.js';
import { totalDateProblem, poDateOf } from '../lib/total-receipt.js';
import { financeOf, otherFiscalYear } from '../lib/insights.js';
import * as store from '../lib/store.js';
import { lifeOf } from './lifecycle.js';
import { savedPeriodOf } from './pace.js';

// Last month, when one of `orders` has no receipt for it while finance has not validated it yet (lib/lifecycle.js
// 'missing'); else null.
export async function openLastMonth(ctx, orders) {
  const periods = await store.get(store.KEYS.periods, {}).catch(() => ({}));
  const missing = orders.some((order) => lifeOf(ctx, { order, period: savedPeriodOf(periods, order) })?.month === 'missing');
  return missing ? addMonths(todayIso().slice(0, 7), -1) : null;
}

// The receipt date: today unless changed. With `lastMonth` (a month still open: openLastMonth), a one-click switch to
// its last day, and back to today (1.37). `onChange(iso)` after each change; `get()` the date now; `check(orders)`: the date
// against the POs it is for (as "Réception totale": not after today, not before the PO's date), said under the field with
// another fiscal year's; returns what is wrong, or null.
export function receiptDateField(ctx, { id, prefix, help, lastMonth = null, tipKey = 'rd.lastMonthTip', onChange = () => {} }) {
  const lang = getLanguage();
  let current = todayIso();
  const input = h('input', { type: 'date', class: 'input', id, value: current, min: '2000-01-01', max: current, 'data-testid': `${prefix}-date`, 'aria-describedby': `${id}-help` });
  const end = lastMonth ? monthEnd(lastMonth) : null;
  const month = lastMonth ? dateFormat(localeOf(lang), { month: 'long' }).format(new Date(`${lastMonth}-01T00:00:00`)) : '';
  const until = lastMonth ? displayDate(validationDate(lastMonth, validationDayOf(ctx.settings)), lang) : '';
  const btn = end ? h('button', {
    type: 'button', class: 'link-btn rd-last-month', 'data-testid': `${prefix}-last-month`, title: t(tipKey, { month, until }),
    onclick: () => set(current === end ? todayIso() : end),
  }) : null;
  const sync = () => {
    input.value = current;
    // French elides "de" before a vowel: "d’octobre".
    const monthOf = lang === 'fr' ? `${/^[aeiouyéèêh]/i.test(month) ? 'd’' : 'de '}${month}` : month;
    if (btn) btn.textContent = current === end ? t('rd.backToday') : t('rd.lastDayOf', { monthOf });
  };
  function set(iso) {
    current = iso;
    sync();
    onChange(iso);
  }
  input.addEventListener('change', () => {
    if (isValidIso(input.value)) set(input.value);
    else sync();
  });
  sync();
  const helpEl = h('div', { class: 'help', id: `${id}-help`, 'data-testid': `${prefix}-date-help`, 'aria-live': 'polite' }, help);
  function check(orders) {
    const today = todayIso();
    const other = otherFiscalYear(current, today, financeOf(ctx.settings).fyStart);
    let text = other ? t('rd.otherYear') : help;
    let problem = null;
    for (const order of orders) {
      const poDate = poDateOf(order);
      problem = totalDateProblem(current, { today, poDate });
      if (!problem) continue;
      text = problem === 'beforePo' ? t('rd.date.beforePo', { po: order.number, date: displayDate(poDate, lang) }) : t(`tr.date.${problem}`);
      break;
    }
    if (helpEl.textContent !== text) helpEl.textContent = text;
    helpEl.className = problem ? 'error' : other ? 'warn' : 'help';
    return problem;
  }
  const el = h('div', { class: 'field rd-date inline' }, h('label', { for: id }, t('rd.date')), h('div', { class: 'rd-date-input' }, input, btn), helpEl);
  return { el, get: () => current, check };
}

// `plan`: lib/receipt-plan.js receiptPlan(); `prefix`: the test ids' ('rd' alone, 'rb' in Receive this month); `po`: the
// PO's number, named in each field's label when several POs show; `last`: the quantities received last time with PO Boost
// ({ date, quantities }), offered on each line; `onChange()`: after each change.
// `units`: the PO in units (lib/po-rates.js unitsOfPo), when known: amounts say what they come to ("≈ 2.6 J"), and with a
// day rate the user entered (an estimate), a line by amount also takes days: its amount is then days × rate, and that
// amount is what Talentia is sent (1.53).
// `notes`: Map line index → elements said under that line (a companion's receipt plan, 1.69: ui/companion.js).
export function receiptLines(plan, { prefix = 'rd', po = null, last = null, emptyText = null, units = null, notes = null, onChange = () => {} } = {}) {
  const lang = getLanguage();
  const money = (n) => displayMoney(n, lang);
  const entries = new Map();
  let disabled = false;
  const plain = (n, decimals) => numberFormat(localeOf(lang), { useGrouping: false, maximumFractionDigits: decimals }).format(n);
  // An amount in units, small, under it.
  const inUnits = (amount) => (units && Number(amount) > 0 ? h('div', { class: 'sub rd-units', 'data-testid': `${prefix}-units` }, unitsText(units, units.of(amount), lang)) : null);
  // The days a line's amount comes to, in its days box (worked out: two decimals; days typed there stay as typed).
  function syncDays(r) {
    if (!r.days) return;
    const p = parseQuantity(r.input.value, lang, { amount: true });
    r.days.value = !p.error && p.qty > 0 ? plain(p.qty / units.price, 2) : '';
  }

  const rows = plan.lines.map((line) => {
    // A line by amount takes an amount in €, not a quantity (1.41).
    const label = line.byAmount
      ? (po ? t('rb.amountLabel', { n: line.index + 1, po }) : t('rd.amountLabel', { n: line.index + 1 }))
      : (po ? t('rb.qtyLabel', { n: line.index + 1, po }) : t('rd.qtyLabel', { n: line.index + 1 }));
    const input = h('input', {
      class: `input rd-qty${line.byAmount ? ' by-amount money-input' : ''}`, inputmode: 'decimal', autocomplete: 'off', 'data-testid': `${prefix}-qty`, 'data-line': String(line.index),
      'data-mode': line.byAmount ? 'amount' : 'quantity', 'aria-label': label, placeholder: line.byAmount ? '€' : null,
      disabled: !line.open, title: line.open ? (line.byAmount ? t('rd.byAmountTip') : null) : t('rd.nothingLeft'),
    });
    const r = { line, input, days: null, daysError: null, amount: h('td', { class: 'num', 'data-testid': `${prefix}-amount` }), state: h('td', { class: 'rd-state', 'data-testid': `${prefix}-state` }), tr: null };
    input.addEventListener('input', () => {
      entries.set(line.index, input.value);
      r.daysError = null;
      syncDays(r);
      onChange();
    });
    // Days on a line by amount, at the day rate the user entered (1.53): its amount follows (days × rate).
    if (line.byAmount && units?.estimated) {
      r.days = h('input', {
        class: 'input rd-days', inputmode: 'decimal', autocomplete: 'off', 'data-testid': `${prefix}-days`, 'data-line': String(line.index), placeholder: unitName(units.unit, 2, lang),
        'aria-label': po ? t('rb.daysLabel', { n: line.index + 1, po, unit: unitName(units.unit, 2, lang) }) : t('rd.daysLabel', { n: line.index + 1, unit: unitName(units.unit, 2, lang) }),
        disabled: !line.open, title: t('rd.daysTip', { rate: money(units.price) }),
      });
      r.days.addEventListener('input', () => {
        const p = parseQuantity(r.days.value, lang);
        r.daysError = p.error ? 'rd.invalidDays' : null;
        const amount = p.error ? 0 : roundMoney(p.qty * units.price);
        input.value = amount > 0 ? plain(amount, 2) : '';
        // Days that are not a number: the line says so, and nothing can be booked.
        entries.set(line.index, p.error ? '#' : input.value);
        onChange();
      });
    }
    r.lastQty = line.open ? Number(last?.quantities?.[line.index]) || 0 : 0;
    const same = r.lastQty > 0 ? h('button', {
      type: 'button', class: 'link-btn rb-same', 'data-testid': 'rb-same', title: t('rb.sameTip', { date: last.date ? displayDate(last.date, lang) : '—' }),
      onclick: () => setQty(r, r.lastQty),
    }, t('rb.same', { qty: line.byAmount ? money(r.lastQty) : displayNumber(r.lastQty, lang) })) : null;
    const sub = [line.reference, line.item].filter(Boolean).join(' · ');
    const expected = line.byAmount
      ? (line.expectedAmount == null
        ? h('td', { class: 'num muted', 'data-testid': `${prefix}-expected`, title: t('rd.expectedUnknown') }, '—')
        : h('td', { class: 'num', 'data-testid': `${prefix}-expected` }, money(line.expectedAmount), inUnits(line.expectedAmount)))
      : line.expectedQuantity == null
        ? h('td', { class: 'num muted', 'data-testid': `${prefix}-expected`, title: t('rd.expectedUnknown') }, '—')
        : h('td', { class: 'num', 'data-testid': `${prefix}-expected` }, displayNumber(line.expectedQuantity, lang), h('div', { class: 'sub' }, money(line.expectedAmount)));
    r.tr = h('tr', { 'data-line': String(line.index), 'data-mode': line.byAmount ? 'amount' : 'quantity' },
      h('td', { class: 'desc-cell' }, h('div', null, line.description || '—'), sub ? h('div', { class: 'sub' }, sub) : null, ...(notes?.get(line.index) || [])),
      line.byAmount
        ? h('td', { class: 'num' }, h('span', { class: 'muted' }, t('rd.byAmount')), h('div', { class: 'sub' }, t('rd.ofAmount', { amount: money(line.amount) })))
        : h('td', { class: 'num' }, money(line.unitPrice), line.unit ? h('div', { class: 'sub' }, t('rd.per', { unit: unitName(line.unit, 1, lang) })) : null),
      expected,
      h('td', { class: 'num' }, ...(r.days
        ? [h('div', { class: 'rd-days-wrap' }, r.days, h('span', { class: 'rd-unit' }, unitName(units.unit, 2, lang))), h('div', { class: 'rd-days-wrap' }, input, h('span', { class: 'rd-unit' }, '€'))]
        : [input]), same),
      r.amount, r.state);
    return r;
  });

  const el = h('div', { class: 'table-scroll' }, h('table', { class: `table${prefix === 'rb' ? ' compact' : ''} rd-lines`, 'data-testid': `${prefix}-lines` },
    h('thead', null, h('tr', null, h('th', null, t('rd.col.line')), h('th', { class: 'num' }, t('rd.col.price')), h('th', { class: 'num' }, t('rd.col.expected')),
      h('th', { class: 'num' }, t('rd.col.qty')), h('th', { class: 'num' }, t('rd.col.amount')), h('th', null, t('rd.col.check')))),
    h('tbody', null, ...rows.map((r) => r.tr))));

  function setQty(r, qty) {
    if (disabled || !r.line.open) return;
    r.input.value = plain(qty, r.line.byAmount ? 2 : 3);
    entries.set(r.line.index, r.input.value);
    r.daysError = null;
    syncDays(r);
    onChange();
  }

  function stateOf(r, l, status) {
    switch (status) {
      case 'invalid': return [icon('alert', { size: 14, cls: 'bad' }), h('span', { class: 'bad', 'data-testid': `${prefix}-invalid` }, t(r.daysError || l.error))];
      case 'over': return [icon('alert', { size: 14, cls: 'bad' }), h('span', { class: 'bad', 'data-testid': `${prefix}-over` },
        t('rd.over', { qty: r.line.byAmount ? money(r.line.expectedAmount) : displayNumber(r.line.expectedQuantity, lang) }))];
      case 'ok': return [icon('check', { size: 14, cls: 'ok' }), h('span', { class: 'muted', 'data-testid': `${prefix}-line-ok` },
        t((r.line.byAmount ? r.line.expectedAmount : r.line.expectedQuantity) == null ? 'rd.atBooking' : 'rd.within'))];
      default: return !r.line.open ? [h('span', { class: 'muted' }, t('rd.nothingLeft'))] : emptyText ? [h('span', { class: 'muted' }, emptyText)] : [];
    }
  }

  // Each line as typed now; resolves to the check (lib/receipt-plan.js checkReceipt()).
  function paint() {
    const res = checkReceipt(plan, entries, lang);
    for (const r of rows) {
      const l = res.lines[r.line.index];
      const status = l.error ? 'invalid' : l.over ? 'over' : l.qty > 0 ? 'ok' : 'empty';
      r.tr.dataset.status = status;
      r.input.disabled = disabled || !r.line.open;
      if (r.days) r.days.disabled = disabled || !r.line.open;
      r.amount.replaceChildren(...(l.qty > 0 && !l.error ? [money(l.amount), r.line.byAmount ? inUnits(l.amount) : null].filter(Boolean) : ['—']));
      r.state.replaceChildren(...stateOf(r, l, status));
    }
    return res;
  }

  return {
    el, rows, paint,
    check: () => checkReceipt(plan, entries, lang),
    setDisabled(d) {
      disabled = !!d;
      paint();
    },
    hasLast: rows.some((r) => r.lastQty > 0),
    // The quantities of last time on the lines left empty.
    fillFromLast() {
      for (const r of rows) if (r.lastQty > 0 && !r.input.value.trim()) setQty(r, r.lastQty);
    },
    // A companion's receipt plan (1.69): `fills` (Map line index → { value }: a quantity, or an amount on a line by amount)
    // typed in, as the user would; resolves to the lines filled in.
    prefill(fills) {
      const done = [];
      for (const r of rows) {
        const f = fills?.get(r.line.index);
        if (!f || !(f.value > 0) || !r.line.open || r.line.byAmount !== !!f.byAmount) continue;
        setQty(r, f.value);
        r.tr.dataset.plan = 'filled';
        done.push(r.line.index);
      }
      return done;
    },
    focus() {
      const r = rows.find((x) => !x.input.disabled);
      (r?.days || r?.input)?.focus();
    },
  };
}
