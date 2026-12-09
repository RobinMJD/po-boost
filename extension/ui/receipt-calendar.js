// The receipt calendar (1.66, lib/team.js calendarOf): each active PO's months from its period's start (or its approval)
// to this month, received (on which day), not required, missing, not started, after its period or not known, so gaps show
// at a glance; grouped by person on the Team page, one row on a PO's page; exported as month-end evidence.
import { h, icon } from './dom.js';
import { t, getLanguage } from '../lib/i18n.js';
import { dateFormat, localeOf, displayDate, todayIso } from '../lib/format.js';
import { calendarOf } from '../lib/team.js';
import { monthsOfOrder, validationDayOf } from '../lib/receipt-months.js';
import { ownerOf, ownersOf } from '../lib/owner.js';
import { stageOf } from '../lib/stages.js';
import { lifeOf, dayMonth } from './lifecycle.js';
import { namedOwner } from './people.js';

export const CELL_KINDS = Object.freeze(['received', 'notRequired', 'missing', 'current', 'notStarted', 'after', 'unknown']);
const MARKS = Object.freeze({ received: 'check', notRequired: 'eyeOff', missing: 'x', current: null, notStarted: null, after: null, unknown: null });
const TEXT_MARKS = Object.freeze({ notStarted: '·', after: '–', unknown: '?' });

const dates = (opts) => dateFormat(localeOf(getLanguage()), opts);
const monthLabel = (ym, month = 'short') => dates({ month, year: month === 'short' ? '2-digit' : 'numeric' }).format(new Date(`${ym}-01T00:00:00`));

// What a cell says: "Received on 12 Nov", "Missing", "Missing (can still be entered)"…
export function cellText(cell) {
  if (!cell) return '';
  if (cell.kind === 'received' && cell.day) return t('rc.k.receivedOn', { day: dayMonth(cell.day) });
  if (cell.kind === 'missing' && cell.open) return t('rc.k.missingOpen');
  return t(`rc.k.${cell.kind}`);
}

// The calendar's entries from POs with their lifecycle ([{ order, life }]): their owner and receipt months added.
export function calendarEntries(ctx, entries) {
  return entries.map((e) => ({ ...e, owner: e.owner || namedOwner(ownerOf(e.order, ownersOf(ctx))), entry: monthsOfOrder(ctx.receiptMonths, e.order) }));
}

export const calendarFor = (ctx, entries) => calendarOf(calendarEntries(ctx, entries), { today: todayIso(), validationDay: validationDayOf(ctx.settings) });

function cellEl(cell) {
  if (!cell) return h('td', { class: 'rc-cell blank', 'aria-hidden': 'true' });
  const name = monthLabel(cell.ym, 'long');
  const said = `${name}: ${cellText(cell)}`;
  return h('td', {
    class: `rc-cell k-${cell.kind}${cell.open ? ' open' : ''}`, 'data-kind': cell.kind, 'data-ym': cell.ym, 'data-tip': said, 'data-testid': 'rc-cell',
  },
  h('span', { class: 'rc-mark', 'aria-hidden': 'true' }, MARKS[cell.kind] ? icon(MARKS[cell.kind], { size: 11 }) : cell.kind === 'current' ? h('span', { class: 'lc-dot' }) : TEXT_MARKS[cell.kind] || ''),
  cell.kind === 'received' && cell.day ? h('span', { class: 'rc-day', 'aria-hidden': 'true' }, String(Number(cell.day.slice(8, 10)))) : null,
  h('span', { class: 'sr-only' }, said));
}

// The legend: the kinds the calendar shows (`counts`), each with its mark.
export function calendarLegend(counts = null) {
  const kinds = CELL_KINDS.filter((k) => !counts || counts[k]);
  return h('ul', { class: 'rc-legend', 'aria-label': t('rc.legend'), 'data-testid': 'rc-legend' }, ...kinds.map((k) => h('li', { 'data-kind': k },
    h('span', { class: `rc-cell k-${k}` }, h('span', { class: 'rc-mark', 'aria-hidden': 'true' }, MARKS[k] ? icon(MARKS[k], { size: 11 }) : k === 'current' ? h('span', { class: 'lc-dot' }) : TEXT_MARKS[k] || '')),
    h('span', null, t(`rc.k.${k}`)))));
}

// The calendar as a table: `cal` (lib/team.js calendarOf), grouped by person unless `grouped` is false; `onOpen(row)` opens
// a PO (its row clicked); `compact`: a PO's page (no PO column).
export function receiptCalendar(cal, { grouped = true, compact = false, onOpen = null, testId = 'rc-table' } = {}) {
  const head = h('tr', null, compact ? null : h('th', { class: 'rc-po', scope: 'col' }, t('rc.po')),
    ...cal.months.map((ym) => h('th', { class: `rc-month${ym.endsWith('-01') ? ' jan' : ''}`, scope: 'col', title: monthLabel(ym, 'long') }, monthLabel(ym))));
  const body = [];
  let person = null;
  for (const r of cal.rows) {
    const who = r.owner?.login || r.owner?.name || '';
    if (grouped && who !== person) {
      person = who;
      body.push(h('tr', { class: 'rc-group', 'data-testid': 'rc-group', 'data-login': r.owner?.login || '' },
        h('th', { colspan: String(cal.months.length + 1), scope: 'colgroup' }, icon('user', { size: 13 }), r.owner?.name || r.owner?.login || t('tm.nobody'))));
    }
    body.push(h('tr', {
      class: onOpen ? 'clickable' : null, 'data-testid': 'rc-row', 'data-po': r.order.number, onclick: onOpen ? () => onOpen(r) : null,
    },
    compact ? null : h('th', { class: 'rc-po', scope: 'row' },
      onOpen ? h('button', { type: 'button', class: 'link-btn', 'data-testid': 'rc-open', onclick: (e) => { e.stopPropagation(); onOpen(r); } }, r.order.number) : h('b', null, r.order.number),
      h('span', { class: 'rc-desc' }, r.order.description || '')),
    ...r.cells.map(cellEl)));
  }
  return h('div', { class: 'table-scroll rc-scroll' }, h('table', { class: `rc-table${compact ? ' compact' : ''}`, 'data-testid': testId },
    h('caption', { class: 'sr-only' }, t('rc.title')), h('thead', null, head), h('tbody', null, ...body)));
}

// The calendar as a table to save (lib/xlsx.js, lib/csv.js): one row per PO, each month's state in words.
export function calendarTable(cal) {
  const lang = getLanguage();
  return {
    id: 'calendar', name: t('rc.sheet'),
    columns: [{ header: t('rc.col.person'), type: 'text' }, { header: t('rc.col.login'), type: 'text' }, { header: t('rp.col.po'), type: 'text' }, { header: t('rp.col.description'), type: 'text' },
      { header: t('rp.col.supplier'), type: 'text' }, { header: t('rp.col.department'), type: 'text' }, ...cal.months.map((ym) => ({ header: monthLabel(ym, 'long'), type: 'text' }))],
    rows: cal.rows.map((r) => [r.owner?.name || r.owner?.login || '', r.owner?.login || '', r.order.number, r.order.description || '', r.order.supplierName || r.order.supplierCode || '',
      r.order.department || '', ...r.cells.map((c) => (!c ? '' : c.kind === 'received' && c.day ? t('rc.k.receivedOn', { day: displayDate(c.day, lang) }) : cellText(c)))]),
  };
}

// A PO's own calendar (its page): folded, one row, for an approved PO with something to receive; null otherwise.
export function poCalendar(ctx, order) {
  const life = lifeOf(ctx, { order });
  if (stageOf(life) !== 'active') return null;
  const cal = calendarFor(ctx, [{ order, life }]);
  if (!cal.rows.length) return null;
  return h('details', { class: 'rc-po-box', 'data-testid': 'po-calendar' },
    h('summary', null, icon('calendar', { size: 14 }), h('span', null, t('rc.poTitle', { from: monthLabel(cal.months[0], 'long') }))),
    receiptCalendar(cal, { grouped: false, compact: true, testId: 'po-calendar-table' }), calendarLegend(cal.counts));
}
