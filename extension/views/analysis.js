// Spend analysis (an optional feature, 1.20): the POs of the ledger (lib/ledger.js, lib/insights.js) as a table, grouped
// by supplier, department, cost centre, project, nature, requester, month, fiscal quarter or state, and split by what the
// amounts are made of, by month or by quarter. A group opens its POs. The address keeps the choices
// (#analysis?by=supplier&split=quarter&measure=received…, and `open`: a group to open), so a link can open a view: the
// Finance overview's, a PO's ⋮ menu. A status filter narrows it to POs in one state (1.65, `state` in the address unless
// all). It only reads: "Refresh" reads Talentia's lists again, its full list too (ui/full-list.js).
import { h, icon, keepFocus } from '../ui/dom.js';
import { busyClick, toast, openModal } from '../ui/components.js';
import { createSorter } from '../ui/sort.js';
import { t, tn, getLanguage, errorText } from '../lib/i18n.js';
import * as store from '../lib/store.js';
import {
  insights, pivot, financeOf, periodRange, PARTS, PERIODS, SCOPES, GROUPINGS, SPLITS, MEASURES, STATE_FILTERS, measureOf,
} from '../lib/insights.js';
import { displayMoney, displayDate, todayIso, numberFormat, dateFormat, localeOf } from '../lib/format.js';
import { hrefOf, isOn } from '../lib/features.js';
import { openPoDetails } from './po-details.js';
import { exportButton } from '../ui/exports.js';
import { analysisTable } from '../lib/reports.js';
import { followFullList, fullListNote, fullListStatus, stateLabel } from '../ui/full-list.js';

export function renderAnalysis(ctx, root) {
  const lang = getLanguage();
  const locale = localeOf(lang);
  const service = ctx.service;
  const compact = numberFormat(locale, { style: 'currency', currency: 'EUR', notation: 'compact', maximumFractionDigits: 1 });
  const whole = numberFormat(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const full = (n) => displayMoney(n, lang);
  const big = (n) => (financeOf(ctx.settings).thousands ? compact.format(n) : whole.format(n));
  const pct = (share) => numberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(share);
  const monthName = (m, opts) => dateFormat(locale, opts).format(new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1));
  // The address first (a link, a reload), then what this browser tab chose last, then the defaults.
  const params = ctx.routeParams || new URLSearchParams();
  const pick = (name, list, fallback) => [params.get(name), sessionStorage.getItem(`analysis.${name}`)].find((v) => list.includes(v)) || fallback;
  // The status filter: an address naming a view says it (none: every status).
  const linked = ['by', 'split', 'scope', 'period'].some((k) => params.has(k));
  const view = {
    by: pick('by', GROUPINGS, 'supplier'), split: pick('split', SPLITS, 'parts'), measure: pick('measure', MEASURES, 'total'),
    scope: pick('scope', SCOPES, financeOf(ctx.settings).scope), period: pick('period', PERIODS, 'fy'),
    state: linked ? (STATE_FILTERS.includes(params.get('state')) ? params.get('state') : 'all') : pick('state', STATE_FILTERS, 'all'),
  };
  let toOpen = params.get('open');
  let stored = null;
  let periods = {};
  let loaded = false;
  let seq = 0;
  let destroyed = false;
  const page = h('div', { class: 'analysis', 'data-testid': 'analysis' });
  root.append(page);

  function choose(name, value) {
    view[name] = value;
    sessionStorage.setItem(`analysis.${name}`, value);
    history.replaceState(null, '', hrefOf('analysis', { ...view, state: view.state === 'all' ? null : view.state }));
    render();
  }

  const fyStart = () => financeOf(ctx.settings).fyStart;
  const fyName = (first) => (fyStart() === 1 ? String(first) : `${first}/${String(first + 1).slice(2)}`);
  const quarterLabel = (key) => {
    const [y, q] = key.split('-Q');
    return t('ana.quarter', { q, year: fyName(Number(y)) });
  };
  // A group's name, as the table shows it.
  function groupLabel(by, row) {
    if (!row.key) return t('ov.unknown');
    if (by === 'month') return monthName(row.key, { month: 'long', year: 'numeric' });
    if (by === 'quarter') return quarterLabel(row.key);
    if (by === 'state') return t(`ana.state.${row.key}`);
    return row.label || row.key;
  }
  const groupName = (by) => t(`ana.g.${by}`);
  function columnLabel(split, key, many) {
    if (split === 'parts') return t(`ov.part.${key}`);
    if (split === 'month') return monthName(key, many ? { month: 'short', year: '2-digit' } : { month: 'short' });
    return quarterLabel(key);
  }

  function render() {
    keepFocus(page, draw);
  }
  // Talentia's full list read when the page shows and it is old (1.65): the ledger keeping it draws the page again.
  const fullList = followFullList(ctx, () => { if (!destroyed) render(); });

  function draw() {
    if (destroyed) return;
    fullList();
    const company = service.company || ctx.settings.company || '';
    const data = insights(stored, { today: todayIso(), scope: view.scope, period: view.period, fyStart: fyStart(), company, periods, state: view.state });
    const table = pivot(data.facts, { by: view.by, split: view.split, measure: view.measure, fyStart: fyStart(), months: data.months.map((m) => m.month) });
    // The dates the period covers end the table's summary line; with no table, the controls' line (1.35: no line of its own).
    const inSummary = loaded && data.coverage.pos > 0 && table.rows.length > 0;
    page.replaceChildren(head(), toolbar(data, !inSummary), ...(loaded ? body(data, table) : [h('div', { class: 'card empty' }, h('span', { class: 'spinner' }))]));
    if (loaded && toOpen != null) {
      const row = table.rows.find((r) => r.key === toOpen);
      toOpen = null;
      if (row) drill(row);
    }
  }

  function head() {
    const connected = service.state.status === 'connected';
    return h('div', { class: 'page-head' }, h('div', null, h('h1', null, t('ana.title')), h('p', null, t('ana.subtitle'))),
      h('div', { class: 'head-actions no-print' },
        h('button', {
          type: 'button', class: 'btn', 'data-testid': 'ana-refresh', disabled: !connected, title: connected ? t('ov.refreshTip') : t('ov.refreshSignedOut'),
          onclick: busyClick(async () => {
            try {
              await Promise.all([service.refreshOrders(), fullList({ force: true })]);
              toast(t('ov.refreshed'));
            } catch (err) {
              toast(errorText(err), 'bad', 6000);
            }
          }),
        }, icon('refresh', { size: 16 }), t('or.refresh')),
        isOn(ctx.settings, 'reports') ? exportButton(ctx, { testId: 'ana-export', build: exportTable }) : null,
        h('button', { type: 'button', class: 'btn', 'data-testid': 'ana-print', title: t('ov.printTip'), onclick: () => window.print() }, icon('printer', { size: 16 }), t('ov.print'))));
  }

  // The table as shown (Reports on): its groups, columns and totals.
  function exportTable() {
    const company = service.company || ctx.settings.company || '';
    const data = insights(stored, { today: todayIso(), scope: view.scope, period: view.period, fyStart: fyStart(), company, periods, state: view.state });
    const table = pivot(data.facts, { by: view.by, split: view.split, measure: view.measure, fyStart: fyStart(), months: data.months.map((m) => m.month) });
    const many = table.columns.length > 12 || new Set(table.columns.map((k) => k.slice(0, 4))).size > 1;
    const name = t('rp.analysis.file', { by: groupName(view.by) });
    return {
      name,
      tables: [analysisTable({
        name, groupHeader: groupName(view.by), columns: table.columns.map((key) => ({ key, header: columnLabel(view.split, key, many) })),
        rows: table.rows.map((r) => ({ ...r, label: groupLabel(view.by, r) })), totals: table.totals,
      })],
    };
  }

  function select(name, testId, options, labelKey, { disabled = false, title = null } = {}) {
    const el = h('select', { class: 'input', id: `ana-${name}`, 'data-testid': testId, disabled, title, onchange: (e) => choose(name, e.target.value) },
      ...options.map(([value, label]) => h('option', { value }, label)));
    el.value = view[name];
    return h('label', { class: 'ana-field' }, h('span', null, t(labelKey)), el);
  }

  const spanOf = (r) => h('span', { class: 'ov-span', 'data-testid': 'ana-span' }, r.from ? t('ov.span', { from: displayDate(r.from, lang), to: displayDate(r.to, lang) }) : t('ov.spanAll'));

  function toolbar(data, withSpan) {
    const today = todayIso();
    return h('div', { class: 'ov-toolbar ana-toolbar', 'data-testid': 'ana-toolbar' },
      h('div', { class: 'seg', role: 'group', 'aria-label': t('ov.scope') }, ...SCOPES.map((id) => h('button', {
        type: 'button', class: 'seg-btn', 'aria-pressed': String(view.scope === id), 'data-testid': `ana-scope-${id}`, onclick: () => choose('scope', id),
      }, t(`ov.scope.${id}`)))),
      select('period', 'ana-period', PERIODS.map((p) => {
        const range = periodRange(p, today, fyStart());
        return [p, t(`ov.period.${p}`, { name: range.first ? fyName(range.first) : '' })];
      }), 'ov.period'),
      select('state', 'ana-state', STATE_FILTERS.map((s) => [s, stateLabel(s)]), 'ov.state'),
      select('by', 'ana-by', GROUPINGS.map((g) => [g, groupName(g)]), 'ana.by'),
      select('split', 'ana-split', SPLITS.map((s) => [s, t(`ana.split.${s}`)]), 'ana.split'),
      // What is counted: with months or quarters only (the parts already say what the amount is made of).
      view.split === 'parts' ? null : select('measure', 'ana-measure', MEASURES.map((m) => [m, t(`ana.m.${m}`)]), 'ana.measure'),
      withSpan ? spanOf(data.range) : null);
  }

  function body(data, table) {
    if (!data.coverage.pos) {
      return [h('div', { class: 'card empty', 'data-testid': 'ana-empty' }, icon('barChart', { size: 36 }),
        h('div', null, t(service.state.status === 'connected' ? 'ov.emptyConnected' : 'ov.empty')), fullListStatus(ctx),
        h('div', { class: 'empty-actions' }, h('a', { class: 'btn sm', href: hrefOf('orders') }, icon('list', { size: 14 }), t('nav.orders'))))];
    }
    if (!table.rows.length) {
      const none = data.facts.length ? t('ana.none') : view.state === 'all' ? t(`ov.none.${view.scope}`) : t('ov.noneState', { state: stateLabel(view.state) });
      return [h('div', { class: 'card empty', 'data-testid': 'ana-none' }, icon('search', { size: 32 }), h('div', null, none))];
    }
    return [h('section', { class: 'card ana-card' },
      h('p', { class: 'help ana-summary', 'data-testid': 'ana-summary' }, [tn('ana.groups', table.rows.length), tn('ov.k.pos', table.totals.count), full(table.totals.total)].join(' · '), spanOf(data.range)),
      grid(table)),
    h('p', { class: 'rp-note muted', 'data-testid': 'ana-coverage' }, icon('info', { size: 14 }), fullListNote(ctx, data.coverage.full))];
  }

  // The table: a row per group (its name opens its POs), its POs, a column per part (those holding something), month or
  // quarter, its total and its share of the whole (with a bar). Past six columns, amounts are rounded to thousands and the
  // share left out, for the table to keep to the page.
  function grid(table) {
    const columns = view.split === 'parts' ? table.columns.filter((c) => table.totals.cells[c] !== 0) : table.columns;
    const many = columns.length > 12;
    const wide = columns.length > 6;
    const sorter = createSorter(`analysis.${view.by}.${view.split}`, {
      group: { type: 'text', value: (r) => groupLabel(view.by, r) },
      count: { type: 'number', value: (r) => r.count },
      ...Object.fromEntries(columns.map((c) => [`c-${c}`, { type: 'number', value: (r) => r.cells[c] }])),
      total: { type: 'number', value: (r) => r.total },
    }, render);
    const rows = (view.by === 'month' || view.by === 'quarter') && !sorter.state ? [...table.rows].sort((a, b) => a.key.localeCompare(b.key)) : sorter.apply(table.rows);
    const max = Math.max(0, ...table.rows.map((r) => r.total));
    const share = (r) => {
      const track = h('span', { class: 'hb-track', 'aria-hidden': 'true' });
      if (view.split === 'parts') {
        for (const p of PARTS) {
          if (!(r.cells[p] > 0) || !(max > 0)) continue;
          const seg = h('span', { class: `hb-seg part-${p}` });
          seg.style.width = `${(r.cells[p] / max) * 100}%`;
          track.append(seg);
        }
      } else if (max > 0 && r.total > 0) {
        const seg = h('span', { class: 'hb-seg part-toReceive' });
        seg.style.width = `${(r.total / max) * 100}%`;
        track.append(seg);
      }
      return h('td', { class: 'ana-share' }, h('span', { class: 'ana-pct' }, pct(table.totals.total ? r.total / table.totals.total : 0)), track);
    };
    const money = (n) => (n ? (wide ? compact.format(n) : big(n)) : h('span', { class: 'muted' }, '—'));
    const tr = (r) => h('tr', { 'data-key': r.key, 'data-testid': 'ana-row', class: 'ana-row', onclick: (e) => { if (!e.target.closest('button')) drill(r); } },
      h('th', { scope: 'row', class: 'ana-group' }, h('button', {
        type: 'button', class: 'po-link', 'data-testid': 'ana-open', 'aria-label': t('ana.open', { name: groupLabel(view.by, r) }), onclick: () => drill(r),
      }, groupLabel(view.by, r))),
      h('td', { class: 'num' }, String(r.count)),
      ...columns.map((c) => h('td', { class: 'num', 'data-col': c }, money(r.cells[c]))),
      h('td', { class: 'num total', 'data-testid': 'ana-total' }, big(r.total)), wide ? null : share(r));
    return h('div', { class: 'table-scroll' }, h('table', { class: `table compact ana-table${wide ? ' wide' : ''}`, 'data-testid': 'ana-table' },
      h('thead', null, h('tr', null,
        sorter.th('group', groupName(view.by)), sorter.th('count', t('ana.col.pos'), { class: 'num' }),
        ...columns.map((c) => sorter.th(`c-${c}`, columnLabel(view.split, c, many), { class: 'num' })),
        sorter.th('total', view.split === 'parts' ? t('ana.m.total') : t(`ana.m.${view.measure}`), { class: 'num' }),
        wide ? null : h('th', { class: 'ana-share' }, t('ana.col.share')))),
      h('tbody', null, ...rows.map(tr)),
      h('tfoot', null, h('tr', { 'data-testid': 'ana-totals' },
        h('th', { scope: 'row' }, t('ana.totals')), h('td', { class: 'num' }, String(table.totals.count)),
        ...columns.map((c) => h('td', { class: 'num' }, money(table.totals.cells[c]))),
        h('td', { class: 'num total' }, big(table.totals.total)), wide ? null : h('td', null)))));
  }

  // A group's POs, largest first, each opening its details when Talentia still lists it.
  function drill(row) {
    const measure = view.split === 'parts' ? 'total' : view.measure;
    const live = (f) => (service.orders || []).find((o) => String(o.number) === f.number && (!o.company || o.company === f.company)) || null;
    const facts = [...row.facts].sort((a, b) => measureOf(b, measure) - measureOf(a, measure) || b.date.localeCompare(a.date));
    let modal = null;
    const line = (f) => {
      const order = live(f);
      return h('tr', { 'data-po': f.number, 'data-testid': 'ana-po' },
        h('td', null, order
          ? h('button', { type: 'button', class: 'po-link', 'aria-label': t('ra.open', { po: f.number }), 'data-testid': 'po-open', onclick: () => { modal?.close(); openPoDetails(ctx, order, {}); } }, f.number)
          : h('span', { class: 'po-num' }, f.number)),
        h('td', { class: 'ana-desc' }, f.description, h('span', { class: 'sub' }, f.supplier)),
        h('td', null, f.date ? displayDate(f.date, lang) : '—'),
        h('td', null, t(`ana.state.${f.state}`), f.assumed ? h('span', { class: 'sub', title: t('ana.assumedTip') }, t('ana.assumed')) : null),
        h('td', { class: 'num' }, full(measureOf(f, measure))));
    };
    modal = openModal({
      title: t('ana.drillTitle', { group: groupName(view.by), name: groupLabel(view.by, row) }), size: 'lg', testId: 'ana-drill',
      content: h('div', null,
        h('p', { class: 'help' }, tn('ana.drillSub', row.count, { amount: full(row.total), measure: view.split === 'parts' ? t('ana.m.total') : t(`ana.m.${view.measure}`) })),
        h('div', { class: 'table-scroll' }, h('table', { class: 'table compact ana-pos' },
          h('thead', null, h('tr', null, h('th', null, t('or.col.number')), h('th', null, t('or.col.description')), h('th', null, t('or.col.date')),
            h('th', null, t('ana.col.state')), h('th', { class: 'num' }, view.split === 'parts' ? t('ana.m.total') : t(`ana.m.${view.measure}`)))),
          h('tbody', null, ...facts.map(line))))),
      footer: [h('button', { type: 'button', class: 'btn primary', 'data-testid': 'ana-drill-close', onclick: () => modal.close() }, t('g.close'))],
    });
  }

  async function load() {
    const my = ++seq;
    const [ledger, saved] = await Promise.all([store.get(store.KEYS.ledger, null), store.get(store.KEYS.periods, {})]);
    if (my !== seq || destroyed) return;
    stored = ledger;
    periods = saved || {};
    loaded = true;
    render();
  }

  ctx.onLedgerChange = load;
  ctx.onLocalDataChange = load;
  ctx.onOrdersChange = render;
  ctx.onSessionChange = render;
  render();
  load();
  return {
    destroy() {
      destroyed = true;
      ctx.onLedgerChange = null;
      ctx.onLocalDataChange = null;
      ctx.onOrdersChange = null;
      ctx.onSessionChange = null;
    },
  };
}
