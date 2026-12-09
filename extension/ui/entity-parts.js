// What the supplier and department pages share (1.66): amounts as the Finance pages show them, the Mine / Everyone's
// switch, a key figure (opening its POs when it has some), and a sortable table of POs, each number opening its details.
import { h, icon } from './dom.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import { displayMoney, displayDate, numberFormat, localeOf } from '../lib/format.js';
import { financeOf, SCOPES } from '../lib/insights.js';
import { createSorter } from './sort.js';
import { entityLink } from './entity-link.js';
import { poButton } from './entity-drill.js';

export function amounts(ctx) {
  const lang = getLanguage();
  const locale = localeOf(lang);
  const compact = numberFormat(locale, { style: 'currency', currency: 'EUR', notation: 'compact', maximumFractionDigits: 1 });
  const whole = numberFormat(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const percent = numberFormat(locale, { style: 'percent', maximumFractionDigits: 0 });
  const dec = numberFormat(locale, { maximumFractionDigits: 1 });
  return {
    lang,
    full: (n) => displayMoney(n, lang),
    big: (n) => (financeOf(ctx.settings).thousands ? compact.format(n) : whole.format(n)),
    compact: (n) => compact.format(n),
    pct: (share) => (share == null ? '—' : percent.format(share)),
    days: (n) => (n == null ? '—' : tn('ov.lt.days', n, { d: dec.format(n) })),
    date: (iso) => (iso ? displayDate(iso, lang) : '—'),
  };
}

// The scope, kept for this browser tab (`key`), Settings & help > Finance giving the first one.
export const keptScope = (ctx, key) => (SCOPES.includes(sessionStorage.getItem(key)) ? sessionStorage.getItem(key) : financeOf(ctx.settings).scope);

export function scopeSwitch({ scope, testId, onChange }) {
  return h('div', { class: 'seg', role: 'group', 'aria-label': t('ov.scope') }, ...SCOPES.map((id) => h('button', {
    type: 'button', class: 'seg-btn', 'aria-pressed': String(scope === id), 'data-testid': `${testId}-${id}`, onclick: () => onChange(id),
  }, t(`ov.scope.${id}`))));
}

// A key figure. `onOpen`: its POs (a button then, said to screen readers).
export function figure({ id, iconName, value, label, sub = '', tone = '', onOpen = null, openLabel = '', testId, data = {} }) {
  return h(onOpen ? 'button' : 'div', {
    type: onOpen ? 'button' : null, class: `tile kpi ent-kpi ${tone}`.trim(), 'data-testid': testId, 'data-id': id, onclick: onOpen,
    'aria-label': onOpen ? `${label}: ${value}. ${openLabel}` : null, dataset: data,
  },
  h('span', { class: 'tile-icon' }, icon(iconName, { size: 18 })),
  h('span', { class: 'tile-num' }, value),
  h('span', { class: 'tile-label' }, label),
  h('span', { class: 'tile-sub' }, sub));
}

// POs in a sortable table (`listId`: the sort kept for this browser tab). `columns` among number, description, supplier,
// department, date, state, amount, received, toReceive.
const ALL = ['number', 'description', 'supplier', 'department', 'date', 'state', 'amount', 'received', 'toReceive'];
export function poTable(ctx, { facts, ledger, listId, testId, columns = ALL, redraw, caption = '' }) {
  const a = amounts(ctx);
  const cols = {
    number: { type: 'number', value: (f) => Number(f.number) || null, label: t('or.col.number'),
      cell: (f) => h('td', null, poButton(ctx, f, ledger)) },
    description: { type: 'text', value: (f) => f.description, label: t('or.col.description'),
      cell: (f) => h('td', { class: 'ent-desc' }, f.description || h('span', { class: 'muted' }, t('or.untitled'))) },
    supplier: { type: 'text', value: (f) => f.supplier, label: t('or.col.supplier'),
      cell: (f) => h('td', null, entityLink(ctx, { kind: 'supplier', code: f.supplierCode || f.supplier, label: f.supplier, company: f.company })) },
    department: { type: 'text', value: (f) => f.department, label: t('ana.g.department'),
      cell: (f) => h('td', null, f.department ? entityLink(ctx, { kind: 'department', code: f.department, label: f.department, company: f.company }) : h('span', { class: 'muted' }, '—')) },
    date: { type: 'date', value: (f) => f.date, label: t('or.col.date'), cell: (f) => h('td', { class: 'nowrap' }, a.date(f.date)) },
    state: { type: 'text', value: (f) => t(`ana.state.${f.state}`), label: t('ana.col.state'), cell: (f) => h('td', null, t(`ana.state.${f.state}`)) },
    amount: { type: 'number', value: (f) => f.amount, label: t('or.col.amount'), num: true, cell: (f) => h('td', { class: 'num' }, a.full(f.amount)) },
    received: { type: 'number', value: (f) => f.received, label: t('or.col.received'), num: true, cell: (f) => h('td', { class: 'num' }, a.full(f.received)) },
    toReceive: { type: 'number', value: (f) => f.toReceive, label: t('ov.k.toReceive'), num: true,
      cell: (f) => h('td', { class: 'num' }, f.toReceive ? a.full(f.toReceive) : h('span', { class: 'muted' }, '—')) },
  };
  const shown = columns.filter((c) => cols[c]);
  const sorter = createSorter(listId, Object.fromEntries(shown.map((c) => [c, { type: cols[c].type, value: cols[c].value }])), redraw);
  return h('div', { class: 'table-scroll' }, h('table', { class: 'table compact ent-table', 'data-testid': testId },
    caption ? h('caption', { class: 'sr-only' }, caption) : null,
    h('thead', null, h('tr', null, ...shown.map((c) => sorter.th(c, cols[c].label, { class: cols[c].num ? 'num' : null })))),
    h('tbody', null, ...sorter.apply(facts).map((f) => h('tr', { 'data-po': f.number, 'data-testid': `${testId}-row`, 'data-state': f.state },
      ...shown.map((c) => cols[c].cell(f)))))));
}
