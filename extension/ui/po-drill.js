// Drill-down (1.66): the POs behind a figure (a key figure, a chart's column or part, a table's row or cell, a card), in a
// dialog: searched, sorted by any column, their count and total said as they narrow, each PO's number opening its details
// (ui/entity-drill.js openFact: as Talentia lists it, else as the ledger kept it), its supplier and department their pages
// (ui/entity-link.js), and Export (Excel or CSV, Reports on) of the POs shown.
//   openPoDrill(ctx, {
//     title,                     what the figure is (the dialog's title)
//     facts,                     the POs (lib/insights.js facts)
//     measure = 'total',         the amount shown of each: a fact's key ('total': ordered, awaiting approval and being
//                                entered; 'committed': ordered and awaiting approval), or { label, value(f), type: 'money' |
//                                'int' | 'number', format?(n) } (days, months…)
//     note,                      a line under the title
//     columns = [],              more columns before the amount: [{ id, label, value(f), type: 'text' | 'int' | 'number' | 'money' }]
//     link,                      { href, label }: where the same POs are worked on (Purchase orders…)
//     exportName = title,        the file's name
//     ledger,                    the ledger as stored (lib/ledger.js), to open a PO Talentia's lists no longer hold
//     confirm,                   asked before its export is saved (ui/exports.js exportButton)
//     testId = 'po-drill', rowTestId = 'drill-row',
//   }) → the dialog (ui/components.js openModal)
// Test ids: `${testId}` (the dialog), `${testId}-search`, `${testId}-totals` (data-count, data-amount), rows `${rowTestId}`
// (data-po), `po-open`, `${testId}-export`, `${testId}-link`, `${testId}-close`.
import { h, icon } from './dom.js';
import { openModal } from './components.js';
import { createSorter } from './sort.js';
import { exportButton } from './exports.js';
import { openFact } from './entity-drill.js';
import { entityLink } from './entity-link.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import { measureOf } from '../lib/insights.js';
import { committedOf } from '../lib/budgets.js';
import { drillTable } from '../lib/reports.js';
import { displayMoney, displayDate, displayNumber } from '../lib/format.js';
import { isOn } from '../lib/features.js';
import { knownName } from '../lib/people.js';

// Rows drawn at most (the search narrows; Export holds them all).
const SHOWN = 300;
const MEASURES = Object.freeze({ total: 'ana.m.total', committed: 'drill.m.committed' });

// The amount column of `measure`: its label, a PO's value, its type.
export function drillMeasure(measure = 'total') {
  if (measure && typeof measure === 'object') return { type: 'money', ...measure };
  const key = MEASURES[measure] || (measure === 'amount' ? 'rp.col.amount' : ['released', 'entry'].includes(measure) ? `ov.part.${measure}` : `ana.m.${measure}`);
  const value = measure === 'committed' ? committedOf : measure === 'amount' ? (f) => Number(f.amount) || 0 : (f) => measureOf(f, measure);
  return { label: t(key), value, type: 'money' };
}

// Found by the requester's name too, when known (1.66).
const searchable = (f) => [f.number, f.description, f.supplier, f.supplierCode, f.department, f.costCenter, f.project, f.requester, knownName(f.requester)].join(' ').toLocaleLowerCase();

export function openPoDrill(ctx, {
  title, facts = [], measure = 'total', note = '', columns = [], link = null, exportName = title, ledger = null, testId = 'po-drill', rowTestId = 'drill-row', confirm = null,
}) {
  const lang = getLanguage();
  const m = drillMeasure(measure);
  const show = (type, v, format) => (v === '' || v == null ? '—' : format ? format(v) : type === 'money' ? displayMoney(v, lang) : typeof v === 'number' ? displayNumber(v, lang, 1) : String(v));
  const sumOf = (list) => Math.round(list.reduce((n, f) => n + (Number(m.value(f)) || 0), 0) * 100) / 100;
  let query = '';
  let modal = null;
  const sorter = createSorter(`drill.${testId}`, {
    po: { type: 'text', value: (f) => f.number },
    description: { type: 'text', value: (f) => f.description },
    department: { type: 'text', value: (f) => f.department },
    date: { type: 'date', value: (f) => f.date },
    state: { type: 'text', value: (f) => t(`ana.state.${f.state}`) },
    ...Object.fromEntries(columns.map((c) => [`x-${c.id}`, { type: ['int', 'number', 'money'].includes(c.type) ? 'number' : 'text', value: c.value }])),
    value: { type: 'number', value: (f) => m.value(f) },
  }, () => draw());
  const shown = () => {
    const q = query.trim().toLocaleLowerCase();
    const list = q ? facts.filter((f) => searchable(f).includes(q)) : facts;
    return sorter.state ? sorter.apply(list) : [...list].sort((a, b) => (Number(m.value(b)) || 0) - (Number(m.value(a)) || 0) || String(b.date).localeCompare(String(a.date)));
  };
  const totals = h('p', { class: 'drill-totals', 'data-testid': `${testId}-totals`, role: 'status' });
  const wrap = h('div', { class: 'table-scroll drill-scroll' });
  const search = h('input', {
    type: 'search', class: 'input drill-search', 'data-testid': `${testId}-search`, 'aria-label': t('drill.search'), placeholder: t('drill.searchHint'), autofocus: true,
    oninput: (e) => {
      query = e.target.value;
      draw();
    },
  });

  function row(f) {
    return h('tr', { 'data-po': f.number, 'data-testid': rowTestId },
      h('td', null, h('button', {
        type: 'button', class: 'po-link', 'aria-label': t('ra.open', { po: f.number }), 'data-testid': 'po-open',
        onclick: () => {
          modal?.close();
          openFact(ctx, f, ledger);
        },
      }, f.number)),
      h('td', { class: 'drill-desc' }, f.description,
        h('span', { class: 'sub' }, entityLink(ctx, { kind: 'supplier', code: f.supplierCode || f.supplier, label: f.supplier, company: f.company }))),
      h('td', null, f.department ? entityLink(ctx, { kind: 'department', code: f.department, label: f.department, company: f.company }) : '—'),
      h('td', null, f.date ? displayDate(f.date, lang) : '—'),
      h('td', null, t(`ana.state.${f.state}`), f.assumed ? h('span', { class: 'sub', title: t('ana.assumedTip') }, t('ana.assumed')) : null),
      ...columns.map((c) => h('td', { class: c.type && c.type !== 'text' ? 'num' : null }, show(c.type, c.value(f), c.format))),
      h('td', { class: 'num' }, show(m.type, m.value(f), m.format)));
  }

  function draw() {
    const list = shown();
    const amount = sumOf(list);
    totals.dataset.count = String(list.length);
    totals.dataset.amount = String(amount);
    totals.textContent = [tn('ov.k.pos', list.length), m.type === 'money' ? `${m.label}: ${displayMoney(amount, lang)}` : null, list.length < facts.length ? t('drill.of', { n: facts.length }) : null]
      .filter(Boolean).join(' · ');
    const more = list.length - SHOWN;
    wrap.replaceChildren(list.length ? h('table', { class: 'table compact drill-table' },
      h('caption', { class: 'sr-only' }, title),
      h('thead', null, h('tr', null, sorter.th('po', t('or.col.number')), sorter.th('description', t('or.col.description')), sorter.th('department', t('ana.g.department')),
        sorter.th('date', t('or.col.date')), sorter.th('state', t('ana.col.state')),
        ...columns.map((c) => sorter.th(`x-${c.id}`, c.label, c.type && c.type !== 'text' ? { class: 'num' } : {})), sorter.th('value', m.label, { class: 'num' }))),
      h('tbody', null, ...list.slice(0, SHOWN).map(row))) : h('p', { class: 'help', 'data-testid': `${testId}-none` }, t('drill.none')),
    ...(more > 0 ? [h('p', { class: 'help' }, tn('drill.more', more))] : []));
  }

  const exportIt = isOn(ctx.settings, 'reports') ? exportButton(ctx, {
    testId: `${testId}-export`, confirm, build: () => ({ name: exportName, tables: [drillTable({ name: exportName, facts: shown(), measure: m, columns })] }),
  }) : null;
  draw();
  modal = openModal({
    title, size: 'lg', testId,
    content: h('div', { class: 'drill' },
      note ? h('p', { class: 'help drill-note' }, note) : null,
      h('div', { class: 'drill-bar' }, h('span', { class: 'drill-find' }, icon('search', { size: 14 }), search), totals),
      wrap),
    footer: [
      link ? h('a', { class: 'btn', href: link.href, 'data-testid': `${testId}-link`, onclick: () => modal.close() }, icon('arrowRight', { size: 14 }), link.label) : null,
      exportIt,
      h('button', { type: 'button', class: 'btn primary', 'data-testid': `${testId}-close`, onclick: () => modal.close() }, t('g.close')),
    ],
  });
  return modal;
}
