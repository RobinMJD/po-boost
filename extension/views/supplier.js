// A supplier's page (1.66, an optional feature): every PO of a supplier PO Boost kept (the ledger, lib/ledger.js), across
// years: key figures, totals per fiscal year, the POs still open and the ended ones, the typical delays and the
// departments ordering from it. Reached from any supplier name (ui/entity-link.js) and from quick search:
// #supplier?code=…&company=…. It only reads, and works signed out from what the ledger holds; signed in, Talentia's full
// list is read when old (ui/full-list.js) so that POs received in full or closed count.
import { h, icon, keepFocus } from '../ui/dom.js';
import { t, tn } from '../lib/i18n.js';
import * as store from '../lib/store.js';
import { financeOf, PARTS, LEAD_KINDS } from '../lib/insights.js';
import { fullListAt } from '../lib/ledger.js';
import { entityFacts, supplierStats, supplierTables } from '../lib/entities.js';
import { fyName } from '../lib/reports.js';
import { todayIso } from '../lib/format.js';
import { hrefOf, isOn } from '../lib/features.js';
import { columnChart, legend } from '../ui/charts.js';
import { exportButton } from '../ui/exports.js';
import { followFullList, fullListNote } from '../ui/full-list.js';
import { entityLink } from '../ui/entity-link.js';
import { openPoDrill } from '../ui/po-drill.js';
import { amounts, keptScope, scopeSwitch, figure, poTable } from '../ui/entity-parts.js';
import { companyPicks, picksIn, scopeKey, scopeCompanies } from '../lib/companies.js';

export function renderSupplier(ctx, root) {
  const service = ctx.service;
  const params = ctx.routeParams || new URLSearchParams();
  const code = (params.get('code') || '').trim();
  // The companies the address names (1.84: one, or several "A,B"), else those the Finance pages count.
  const asked = companyPicks(params.get('company'));
  const company = () => (asked.length ? scopeKey(asked) : ctx.financeCompany());
  const a = amounts(ctx);
  let scope = keptScope(ctx, 'entity.scope');
  let stored = null;
  let loaded = false;
  let seq = 0;
  let destroyed = false;
  const page = h('div', { class: 'entity-page supplier-page', 'data-testid': 'supplier-page', 'data-code': code });
  root.append(page);

  const fyStart = () => financeOf(ctx.settings).fyStart;
  const yearName = (y) => fyName(y.first, fyStart());
  const statsOf = () => supplierStats(entityFacts(stored, { company: company(), scope }), { code, today: todayIso(), fyStart: fyStart() });
  const render = () => keepFocus(page, draw);
  const fullList = followFullList(ctx, () => { if (!destroyed) render(); });

  function draw() {
    if (destroyed) return;
    fullList();
    const s = loaded ? statsOf() : null;
    page.replaceChildren(head(s), toolbar(), ...(!loaded ? [h('div', { class: 'card empty' }, h('span', { class: 'spinner' }))] : body(s)));
  }

  function head(s) {
    const name = s?.count ? s.name : code;
    const sub = [t('ent.code', { code: s?.supplierCode || code }), t('ent.company', { company: s?.companies.length ? s.companies.join(', ') : scopeCompanies(company()).join(', ') })];
    return h('div', { class: 'page-head' },
      h('div', null, h('p', { class: 'ent-kind' }, icon('truck', { size: 14 }), t('ent.supplier')), h('h1', { 'data-testid': 'sup-name' }, name || t('ent.supplier')),
        h('p', { 'data-testid': 'sup-sub' }, sub.join(' · '))),
      h('div', { class: 'head-actions no-print' },
        isOn(ctx.settings, 'reports') ? exportButton(ctx, { testId: 'sup-export', csv: false, build: exportTables, companies: () => picksIn(scopeCompanies(company()), ctx.scope()) }) : null,
        h('button', { type: 'button', class: 'btn', 'data-testid': 'sup-print', title: t('ov.printTip'), onclick: () => window.print() }, icon('printer', { size: 16 }), t('ov.print'))));
  }

  function exportTables() {
    const s = statsOf();
    if (!s.count) return null;
    return { name: t('ent.x.supplierFile', { name: s.name }), title: s.name, tables: supplierTables(s, { yearName }) };
  }

  function toolbar() {
    return h('div', { class: 'ov-toolbar no-print', 'data-testid': 'sup-toolbar' }, scopeSwitch({
      scope, testId: 'sup-scope',
      onChange: (id) => {
        scope = id;
        sessionStorage.setItem('entity.scope', id);
        render();
      },
    }), h('span', { class: 'ov-span' }, t(`ent.scope.${scope}`)));
  }

  function body(s) {
    if (!code || !s.count) {
      return [h('div', { class: 'card empty', 'data-testid': 'sup-none' }, icon('truck', { size: 36 }),
        h('div', null, code ? t(`ent.sup.none.${scope}`) : t('ent.sup.noCode')),
        h('div', { class: 'empty-actions' }, h('a', { class: 'btn sm', href: hrefOf('orders') }, icon('list', { size: 14 }), t('nav.orders'))))];
    }
    return [kpis(s), years(s), h('div', { class: 'ov-grid ov-grid-2' }, delays(s), departments(s)), posCard(s, 'open'), posCard(s, 'ended'),
      h('p', { class: 'rp-note muted', 'data-testid': 'sup-coverage' }, icon('info', { size: 14 }), fullListNote(ctx, fullListAt(stored, company())))];
  }

  // Key figures; each one with POs behind it opens them.
  function kpis(s) {
    const T = s.totals;
    const approved = s.facts.filter((f) => f.ordered > 0);
    const list = (title, facts, measure) => () => openPoDrill(ctx, {
      title: t('ent.drill.title', { what: title, name: s.name }), facts, measure, ledger: stored, testId: 'ent-drill', rowTestId: 'ent-drill-po',
    });
    const fyFacts = approved.filter((f) => f.date >= s.fy.from && f.date <= s.fy.to);
    const toReceive = s.facts.filter((f) => f.toReceive > 0);
    const fyLabel = fyName(s.fy.first, fyStart());
    return h('div', { class: 'tiles kpis ent-kpis', 'data-testid': 'sup-kpis' },
      figure({ id: 'ordered', iconName: 'wallet', value: a.big(T.ordered), label: t('ent.k.allTime'), sub: tn('ov.k.approvedPos', approved.length), tone: 'info',
        testId: 'sup-kpi-ordered', data: { value: String(T.ordered) }, openLabel: t('ent.openPos'),
        onOpen: approved.length ? list(t('ent.k.allTime'), approved, 'ordered') : null }),
      figure({ id: 'fy', iconName: 'calendar', value: a.big(s.fy.totals.ordered), label: t('ent.k.fy', { name: fyLabel }), sub: tn('ov.k.pos', fyFacts.length),
        testId: 'sup-kpi-fy', data: { value: String(s.fy.totals.ordered) }, openLabel: t('ent.openPos'),
        onOpen: fyFacts.length ? list(t('ent.k.fy', { name: fyLabel }), fyFacts, 'ordered') : null }),
      figure({ id: 'toReceive', iconName: 'truck', value: a.big(T.toReceive), label: t('ov.k.toReceive'), sub: tn('ov.k.openPos', T.count.open), tone: T.toReceive > 0 ? 'warn' : '',
        testId: 'sup-kpi-toReceive', data: { value: String(T.toReceive) }, openLabel: t('ent.openPos'),
        onOpen: toReceive.length ? list(t('ov.k.toReceive'), toReceive, 'toReceive') : null }),
      figure({ id: 'count', iconName: 'hash', value: String(s.count), label: t('ent.k.count'), sub: `${tn('ent.k.open', s.open.length)} · ${tn('ent.k.ended', s.ended.length)}`,
        testId: 'sup-kpi-count', data: { value: String(s.count) } }),
      figure({ id: 'first', iconName: 'clock', value: a.date(s.first), label: t('ent.k.first'), testId: 'sup-kpi-first', data: { value: s.first } }),
      figure({ id: 'last', iconName: 'clock', value: a.date(s.last), label: t('ent.k.last'), testId: 'sup-kpi-last', data: { value: s.last } }));
  }

  // Totals per fiscal year: a column each (what it is made of), and the table.
  function years(s) {
    const parts = PARTS.filter((p) => s.years.some((y) => y[p] > 0)).map((id) => ({ id, label: t(`ov.part.${id}`) }));
    const buckets = s.years.map((y) => ({
      key: y.key, label: yearName(y), title: t('ent.fy', { name: yearName(y) }), values: y, total: y.total,
      tip: [t('ent.fy', { name: yearName(y) }), ...parts.filter((p) => y[p.id] > 0).map((p) => t('ov.tipPart', { part: p.label, amount: a.full(y[p.id]) })),
        tn('ov.tipTotal', y.count, { amount: a.full(y.total) })].join('\n'),
    }));
    const tr = (y) => h('tr', { 'data-testid': 'sup-year', 'data-year': String(y.first), 'data-total': String(y.total), 'data-count': String(y.count), class: y.current ? 'current' : null },
      h('th', { scope: 'row' }, yearName(y)), h('td', { class: 'num' }, String(y.count)),
      h('td', { class: 'num' }, y.ordered ? a.full(y.ordered) : '—'), h('td', { class: 'num' }, y.received ? a.full(y.received) : '—'),
      h('td', { class: 'num' }, y.toReceive ? a.full(y.toReceive) : '—'), h('td', { class: 'num' }, y.approval + y.entry ? a.full(y.approval + y.entry) : '—'),
      h('td', { class: 'num total' }, a.full(y.total)));
    return h('section', { class: 'card ov-card', 'data-testid': 'sup-years' },
      h('div', { class: 'ov-card-head' }, h('h3', null, icon('barChart'), t('ent.sup.years')), legend(parts)),
      h('p', { class: 'help' }, t('ent.sup.yearsHelp')),
      buckets.length > 1 ? columnChart({ buckets, parts, short: a.compact, full: a.full, label: t('ent.sup.years'), totalLabel: t('ana.m.total'), testId: 'sup-chart', height: 200 }) : null,
      h('div', { class: 'table-scroll' }, h('table', { class: 'table compact ent-years', 'data-testid': 'sup-years-table' },
        h('thead', null, h('tr', null, h('th', null, t('rp.col.fy')), h('th', { class: 'num' }, t('rp.col.pos')), h('th', { class: 'num' }, t('ov.k.ordered')),
          h('th', { class: 'num' }, t('ov.part.received')), h('th', { class: 'num' }, t('ov.k.toReceive')), h('th', { class: 'num' }, t('ent.col.notApproved')),
          h('th', { class: 'num' }, t('ana.m.total')))),
        h('tbody', null, ...[...s.years].reverse().map(tr)))));
  }

  // Typical delays: the median of each lead time (lib/insights.js leadTimes), over the supplier's POs with both days.
  function delays(s) {
    const stat = (k) => {
      const x = s.lead[k];
      return h('div', { class: 'ov-lead-stat', 'data-testid': `sup-delay-${k}`, 'data-median': x.median == null ? '' : String(x.median), 'data-tip': t(`ov.lt.what.${k}`) },
        h('span', { class: 'ov-lead-label' }, t(`ov.lt.${k}`)), h('b', { class: 'ov-lead-num' }, a.days(x.median)),
        h('span', { class: 'sub' }, x.count ? tn('ov.lt.basedOn', x.count) : t('ov.lt.noData')));
    };
    return h('section', { class: 'card ov-card', 'data-testid': 'sup-delays' },
      h('div', { class: 'ov-card-head' }, h('h3', null, icon('activity'), t('ent.sup.delays'))),
      h('p', { class: 'help' }, t('ent.sup.delaysHelp')),
      h('div', { class: 'ov-lead-stats' }, ...LEAD_KINDS.map(stat)));
  }

  // The departments ordering from it, largest first, each opening its page.
  function departments(s) {
    const max = Math.max(0, ...s.departments.map((g) => g.total));
    const row = (g) => {
      const track = h('span', { class: 'hb-track', 'aria-hidden': 'true' });
      if (max > 0 && g.total > 0) {
        const seg = h('span', { class: 'hb-seg part-toReceive' });
        seg.style.width = `${(g.total / max) * 100}%`;
        track.append(seg);
      }
      return h('li', { class: 'hb-row', 'data-testid': 'sup-department', 'data-key': g.key },
        h('span', { class: 'hb-label' }, g.key ? entityLink(ctx, { kind: 'department', code: g.key, label: g.key, company: company() }) : t('ov.unknown')),
        h('span', { class: 'hb-value' }, `${a.big(g.total)} · ${tn('ov.k.pos', g.count)}`), track);
    };
    return h('section', { class: 'card ov-card', 'data-testid': 'sup-departments' },
      h('div', { class: 'ov-card-head' }, h('h3', null, icon('grid'), t('ent.sup.departments'))),
      h('ul', { class: 'hbars', 'aria-label': t('ent.sup.departments') }, ...s.departments.map(row)));
  }

  // Its POs still open (to receive, in approval, being entered), then the ended ones.
  function posCard(s, which) {
    const facts = which === 'open' ? s.open : s.ended;
    return h('section', { class: 'card ov-card', 'data-testid': `sup-${which}`, 'data-count': String(facts.length) },
      h('div', { class: 'ov-card-head' }, h('h3', null, icon(which === 'open' ? 'truck' : 'checkCircle'), tn(`ent.sup.${which}`, facts.length))),
      facts.length ? poTable(ctx, {
        facts, ledger: stored, listId: `supplier.${which}`, testId: `sup-${which}-table`, redraw: render, caption: tn(`ent.sup.${which}`, facts.length),
        columns: ['number', 'description', 'department', 'date', 'state', 'amount', 'received', which === 'open' ? 'toReceive' : null].filter(Boolean),
      }) : h('p', { class: 'help', 'data-testid': `sup-${which}-none` }, t(`ent.sup.${which}None`)));
  }

  async function load() {
    const my = ++seq;
    const ledger = await store.get(store.KEYS.ledger, null);
    if (my !== seq || destroyed) return;
    stored = ledger;
    loaded = true;
    render();
  }

  ctx.onLedgerChange = load;
  ctx.onOrdersChange = render;
  ctx.onSessionChange = render;
  render();
  load();
  return {
    destroy() {
      destroyed = true;
      ctx.onLedgerChange = null;
      ctx.onOrdersChange = null;
      ctx.onSessionChange = null;
    },
  };
}
