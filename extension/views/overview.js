// Finance overview (an optional feature, 1.19): where the money stands for a period, for the user's POs or for everyone's
// PO Boost saw, from the ledger of the POs Talentia listed (lib/ledger.js, lib/insights.js): key figures, month by month,
// by supplier and by another dimension, where the money is, the POs worth a look, and what the figures cover.
// It only reads: "Refresh" reads Talentia's lists again, its full list too (1.65, ui/full-list.js: received in full and
// closed POs counted); a status filter narrows the figures to POs in one state.
import { h, icon, keepFocus } from '../ui/dom.js';
import { busyClick, toast } from '../ui/components.js';
import { t, tn, getLanguage, errorText } from '../lib/i18n.js';
import * as store from '../lib/store.js';
import { insights, groupBy, topOf, financeOf, periodRange, PARTS, DIMENSIONS, PERIODS, SCOPES, WATCH } from '../lib/insights.js';
import { columnChart, barList, ring, legend } from '../ui/charts.js';
import { displayMoney, displayDate, displayDateTime, todayIso, numberFormat, dateFormat, localeOf } from '../lib/format.js';
import { hrefOf, isOn } from '../lib/features.js';
import { openPoDetails } from './po-details.js';
import { budgetLinesOf, budgetAlerts } from '../lib/budgets.js';
import { exportButton } from '../ui/exports.js';
import { financePack } from './reports.js';
import { followFullList, fullListNote, fullListStatus, stateSelect, keptState, stateLabel } from '../ui/full-list.js';

const BY = Object.freeze(DIMENSIONS.filter((d) => d !== 'supplier'));
// Rows a "To watch" section shows before "and N more".
const WATCH_ROWS = 5;

export function renderOverview(ctx, root) {
  const lang = getLanguage();
  const locale = localeOf(lang);
  const service = ctx.service;
  const compact = numberFormat(locale, { style: 'currency', currency: 'EUR', notation: 'compact', maximumFractionDigits: 1 });
  const whole = numberFormat(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const full = (n) => displayMoney(n, lang);
  const big = (n) => (financeOf(ctx.settings).thousands ? compact.format(n) : whole.format(n));
  const pct = (share) => numberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(share);
  const monthName = (m, opts) => dateFormat(locale, opts).format(new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1));
  // The scope, period and second dimension chosen stay for this browser tab; Settings gives the scope shown first.
  const kept = (key, list, fallback) => (list.includes(sessionStorage.getItem(key)) ? sessionStorage.getItem(key) : fallback);
  let scope = kept('overview.scope', SCOPES, financeOf(ctx.settings).scope);
  let period = kept('overview.period', PERIODS, 'fy');
  let dim = kept('overview.dim', BY, 'department');
  let state = keptState('overview.state');
  let stored = null;
  let periods = {};
  let budgets = null;
  let loaded = false;
  let seq = 0;
  let destroyed = false;

  const page = h('div', { class: 'overview', 'data-testid': 'overview' });
  root.append(page);

  const partLabel = (id) => t(`ov.part.${id}`);
  const partsOf = (ids) => ids.map((id) => ({ id, label: partLabel(id) }));
  // What a group's or a month's amount is made of, one part a line, for its tooltip.
  const partLines = (values) => PARTS.filter((p) => values[p] > 0).map((p) => t('ov.tipPart', { part: partLabel(p), amount: full(values[p]) }));
  const tipOf = (title, g) => [title, ...partLines(g), tn('ov.tipTotal', g.count, { amount: full(g.total) })].join('\n');
  // With Spend analysis on: a card's way to its analysis (same scope and period), a group's to its POs there.
  const analysisHref = (params) => (isOn(ctx.settings, 'analysis') ? hrefOf('analysis', { split: 'parts', scope, period, state: state === 'all' ? null : state, ...params }) : null);
  const analyse = (params, testId) => {
    const href = analysisHref(params);
    return href ? h('a', { class: 'btn sm ghost no-print', href, 'data-testid': testId, title: t('ana.analyseTip') }, icon('barChart', { size: 14 }), t('ana.analyse')) : null;
  };

  function render() {
    keepFocus(page, draw);
  }
  // Talentia's full list read when the page shows and it is old (1.65): the ledger keeping it draws the page again.
  const fullList = followFullList(ctx, () => { if (!destroyed) render(); });

  function draw() {
    if (destroyed) return;
    fullList();
    const company = service.company || ctx.settings.company || '';
    const prefs = financeOf(ctx.settings);
    const data = insights(stored, { today: todayIso(), scope, period, fyStart: prefs.fyStart, company, periods, state });
    page.replaceChildren(head(), toolbar(data), ...(loaded ? body(data) : [h('div', { class: 'card empty' }, h('span', { class: 'spinner' }))]));
  }

  function head() {
    const connected = service.state.status === 'connected';
    const refresh = h('button', {
      type: 'button', class: 'btn', 'data-testid': 'ov-refresh', disabled: !connected, title: connected ? t('ov.refreshTip') : t('ov.refreshSignedOut'),
      onclick: busyClick(async () => {
        try {
          await Promise.all([service.refreshOrders(), fullList({ force: true })]);
          toast(t('ov.refreshed'));
        } catch (err) {
          toast(errorText(err), 'bad', 6000);
        }
      }),
    }, icon('refresh', { size: 16 }), t('or.refresh'));
    const print = h('button', { type: 'button', class: 'btn', 'data-testid': 'ov-print', title: t('ov.printTip'), onclick: () => window.print() }, icon('printer', { size: 16 }), t('ov.print'));
    return h('div', { class: 'page-head' }, h('div', null, h('h1', null, t('ov.title')), h('p', null, t('ov.subtitle'))),
      h('div', { class: 'head-actions no-print' }, refresh,
        isOn(ctx.settings, 'reports') ? exportButton(ctx, { testId: 'ov-export', csv: false, build: () => financePack(ctx, { ledger: stored, budgets, scope, period, state }) }) : null,
        print));
  }

  function toolbar(data) {
    const prefs = financeOf(ctx.settings);
    const scopeBtn = (id) => h('button', {
      type: 'button', class: 'seg-btn', 'aria-pressed': String(scope === id), 'data-testid': `ov-scope-${id}`,
      onclick: () => {
        scope = id;
        sessionStorage.setItem('overview.scope', id);
        render();
      },
    }, t(`ov.scope.${id}`));
    const fyName = (fy) => (fy.first === fy.last ? String(fy.first) : `${fy.first}/${String(fy.last).slice(2)}`);
    const today = todayIso();
    const periodSelect = h('select', {
      class: 'input', id: 'ov-period', 'data-testid': 'ov-period',
      onchange: (e) => {
        period = e.target.value;
        sessionStorage.setItem('overview.period', period);
        render();
      },
    }, ...PERIODS.map((p) => {
      const r = periodRange(p, today, prefs.fyStart);
      return h('option', { value: p }, t(`ov.period.${p}`, { name: r.first ? fyName(r) : '' }));
    }));
    periodSelect.value = period;
    const r = data.range;
    const span = r.from ? t('ov.span', { from: displayDate(r.from, lang), to: displayDate(r.to, lang) }) : t('ov.spanAll');
    return h('div', { class: 'ov-toolbar', 'data-testid': 'ov-toolbar' },
      h('div', { class: 'seg', role: 'group', 'aria-label': t('ov.scope') }, ...SCOPES.map(scopeBtn)),
      h('label', { class: 'ov-period' }, h('span', { class: 'sr-only' }, t('ov.period')), icon('calendar', { size: 16 }), periodSelect),
      stateSelect({
        testId: 'ov-state', value: state,
        onChange: (next) => {
          state = next;
          sessionStorage.setItem('overview.state', next);
          render();
        },
      }),
      h('span', { class: 'ov-span', 'data-testid': 'ov-span' }, span));
  }

  function body(data) {
    if (!data.coverage.pos) {
      const connected = service.state.status === 'connected';
      return [h('div', { class: 'card empty', 'data-testid': 'ov-empty' }, icon('pieChart', { size: 36 }),
        h('div', null, t(connected ? 'ov.emptyConnected' : 'ov.empty')), fullListStatus(ctx),
        h('div', { class: 'empty-actions' }, h('a', { class: 'btn sm', href: hrefOf('orders') }, icon('list', { size: 14 }), t('nav.orders'))))];
    }
    const out = [budgetBanner(), kpis(data)].filter(Boolean);
    if (!data.facts.length) {
      out.push(h('div', { class: 'card empty', 'data-testid': 'ov-none' }, icon('search', { size: 32 }), h('div', null, state === 'all' ? t(`ov.none.${scope}`) : t('ov.noneState', { state: stateLabel(state) }))));
    } else {
      out.push(months(data), h('div', { class: 'ov-grid' }, split(data), suppliers(data), byDimension(data)), watchCard(data));
    }
    out.push(coverage(data));
    return out;
  }

  // Budget lines at the alert level or over (Budgets): said first, with the way to them.
  function budgetBanner() {
    if (!isOn(ctx.settings, 'budgets') || !budgets) return null;
    const prefs = financeOf(ctx.settings);
    const today = todayIso();
    const all = insights(stored, { today, scope: 'all', period: 'all', fyStart: prefs.fyStart, company: service.company || ctx.settings.company || '' }).facts;
    const alerts = budgetAlerts(budgetLinesOf(budgets), all, { fyStart: prefs.fyStart, today, alertPct: prefs.alertPct });
    if (!alerts.length) return null;
    const list = alerts.slice(0, 3).map((a) => `${a.line.name} (${pct(a.share)})`).join(', ');
    return h('a', { class: `banner ${alerts.some((a) => a.level === 'over') ? 'bad' : 'warn'} ov-budgets no-print`, href: hrefOf('budgets'), 'data-testid': 'ov-budgets' },
      icon('target'), h('div', { class: 'grow' }, tn('ov.budgets', alerts.length, { list, pct: pct(prefs.alertPct / 100) })), icon('arrowRight', { size: 16 }));
  }

  function kpis({ totals: T }) {
    const tile = ({ id, iconName, value, sub, href = null, tone = '' }) => h(href ? 'a' : 'div', {
      class: `tile kpi ${tone}`.trim(), href, 'data-testid': `ov-kpi-${id}`, 'data-value': String(value), 'data-tip': t(`ov.k.${id}Tip`),
    },
    h('span', { class: 'tile-icon' }, icon(iconName, { size: 18 })),
    h('span', { class: 'tile-num' }, big(value)),
    h('span', { class: 'tile-label' }, t(`ov.k.${id}`)),
    h('span', { class: 'tile-sub' }, sub));
    const approved = T.count.open + T.count.completed;
    return h('div', { class: 'tiles kpis', 'data-testid': 'ov-kpis' },
      tile({ id: 'ordered', iconName: 'wallet', value: T.ordered, sub: tn('ov.k.approvedPos', approved), tone: 'info' }),
      tile({ id: 'received', iconName: 'checkCircle', value: T.received, sub: T.receivedShare != null ? t('ov.k.ofOrdered', { pct: pct(T.receivedShare) }) : '—', tone: 'ok' }),
      tile({ id: 'toReceive', iconName: 'truck', value: T.toReceive, sub: tn('ov.k.openPos', T.count.open), href: hrefOf('orders', { stage: 'active' }), tone: 'info' }),
      tile({ id: 'approval', iconName: 'clock', value: T.approval, sub: tn('ov.k.pos', T.count.approval), href: hrefOf('orders', { stage: 'approval', filter: 'waiting' }), tone: 'warn' }),
      tile({ id: 'invoiced', iconName: 'fileText', value: T.invoiced, sub: T.ordered > 0 ? t('ov.k.ofOrdered', { pct: pct(T.invoiced / T.ordered) }) : '—' }),
      tile({ id: 'notInvoiced', iconName: 'alert', value: T.notInvoiced, sub: t('ov.k.notInvoicedSub'), tone: T.notInvoiced > 0 ? 'warn' : '' }));
  }

  function months(data) {
    const parts = partsOf(PARTS.filter((p) => data.totals[p] > 0));
    const many = data.months.length > 12;
    const buckets = data.months.map((m) => {
      const title = monthName(m.month, { month: 'long', year: 'numeric' });
      return {
        key: m.month, title, values: m, total: m.total, tip: tipOf(title, m),
        label: monthName(m.month, many ? { month: 'short', year: '2-digit' } : { month: 'short' }),
      };
    });
    return h('section', { class: 'card ov-card', 'data-testid': 'ov-months' },
      h('div', { class: 'ov-card-head' }, h('h3', null, icon('barChart'), t('ov.months')), h('div', { class: 'ov-card-tools' }, legend(parts), analyse({ by: 'month' }, 'ov-analyse-months'))),
      h('p', { class: 'help' }, t('ov.monthsHelp')),
      columnChart({ buckets, parts, short: (n) => compact.format(n), full, label: t('ov.monthsLabel'), totalLabel: t('ov.total') }));
  }

  function bars(groups, nameOf, testId, label, by) {
    const rows = topOf(groups, 8).map((g) => {
      const name = g.others ? tn('ov.others', g.others) : nameOf(g);
      const href = g.others ? null : analysisHref({ by, open: g.key });
      return { key: g.key, label: name, values: g, total: g.total, value: big(g.total), others: !!g.others, tip: tipOf(name, g), href };
    });
    return rows.length ? barList({ rows, parts: partsOf(PARTS), label, testId }) : h('p', { class: 'help' }, t('ov.noGroups'));
  }

  function suppliers(data) {
    return h('section', { class: 'card ov-card', 'data-testid': 'ov-suppliers' },
      h('div', { class: 'ov-card-head' }, h('h3', null, icon('building'), t('ov.suppliers')), analyse({ by: 'supplier' }, 'ov-analyse-suppliers')),
      bars(groupBy(data.facts, 'supplier'), (g) => g.label || t('ov.unknown'), 'ov-supplier', t('ov.suppliers'), 'supplier'));
  }

  function byDimension(data) {
    const select = h('select', {
      class: 'input sm', 'data-testid': 'ov-dim', 'aria-label': t('ov.byLabel'),
      onchange: (e) => {
        dim = e.target.value;
        sessionStorage.setItem('overview.dim', dim);
        render();
      },
    }, ...BY.map((d) => h('option', { value: d }, t(`ov.dim.${d}`))));
    select.value = dim;
    return h('section', { class: 'card ov-card', 'data-testid': 'ov-by' },
      h('div', { class: 'ov-card-head' }, h('h3', null, icon('layers'), t('ov.by')), h('div', { class: 'ov-card-tools' }, select, analyse({ by: dim }, 'ov-analyse-by'))),
      bars(groupBy(data.facts, dim), (g) => g.label || t('ov.unknown'), 'ov-group', t(`ov.dim.${dim}`), dim));
  }

  function split({ totals: T }) {
    const all = T.ordered + T.approval + T.entry;
    const parts = PARTS.map((id) => ({ id, label: partLabel(id), value: T[id], tip: t('ov.tipShare', { part: partLabel(id), amount: full(T[id]), pct: pct(all > 0 ? T[id] / all : 0) }) }));
    return h('section', { class: 'card ov-card', 'data-testid': 'ov-split' },
      h('div', { class: 'ov-card-head' }, h('h3', null, icon('pieChart'), t('ov.split'))),
      h('div', { class: 'ov-split' },
        ring({ parts, center: compact.format(all), sub: tn('ov.inPos', T.count.all), label: t('ov.split'), valueLabel: t('ov.amount'), full }),
        h('ul', { class: 'ov-split-list' }, ...parts.filter((p) => p.value > 0).map((p) => h('li', { class: `part-${p.id}`, 'data-testid': `ov-split-${p.id}` },
          h('span', { class: 'sw', 'aria-hidden': 'true' }), h('span', { class: 'grow' }, p.label),
          h('b', null, big(p.value)), h('span', { class: 'share' }, pct(all > 0 ? p.value / all : 0)))))));
  }

  function watchCard({ watch }) {
    const open = (f) => (service.orders || []).find((o) => String(o.number) === f.number && (!o.company || o.company === f.company)) || null;
    const lists = watch.filter((w) => w.count);
    const section = (w) => {
      const rows = w.items.slice(0, WATCH_ROWS).map(({ fact: f, amount, days }) => {
        const order = open(f);
        const number = order
          ? h('button', { type: 'button', class: 'po-link', 'aria-label': t('ra.open', { po: f.number }), 'data-testid': 'po-open', onclick: () => openPoDetails(ctx, order, {}) }, f.number)
          : h('span', { class: 'po-num' }, f.number);
        return h('li', { class: 'ov-watch-row', 'data-testid': 'ov-watch-row', 'data-po': f.number },
          number, h('span', { class: 'ov-watch-desc', title: f.description }, f.description, h('span', { class: 'sub' }, f.supplier)),
          h('span', { class: 'ov-watch-amt' }, big(amount), days != null ? h('span', { class: 'sub' }, tn('ov.days', days)) : null));
      });
      const more = w.count - rows.length;
      return h('div', { class: `ov-watch ${w.kind}`, 'data-testid': `ov-watch-${w.kind}`, 'data-count': String(w.count) },
        h('div', { class: 'ov-watch-head', 'data-tip': t(`ov.w.${w.kind}Tip`, { days: WATCH[`${w.kind}Days`] ?? '' }) },
          h('span', { class: 'dot', 'aria-hidden': 'true' }), h('b', { class: 'grow' }, t(`ov.w.${w.kind}`, { days: WATCH[`${w.kind}Days`] ?? '' })),
          h('span', { class: 'count' }, tn('ov.k.pos', w.count)), h('span', { class: 'amt' }, big(w.amount))),
        h('ul', null, ...rows), more > 0 ? h('div', { class: 'help' }, tn('ov.more', more)) : null);
    };
    return h('section', { class: 'card ov-card', 'data-testid': 'ov-watch' },
      h('div', { class: 'ov-card-head' }, h('h3', null, icon('target'), t('ov.watch'))),
      lists.length ? h('div', { class: 'ov-watch-list' }, ...lists.map(section))
        : h('p', { class: 'help', 'data-testid': 'ov-watch-none' }, icon('checkCircle', { size: 14, cls: 'ok' }), t('ov.watchNone')));
  }

  function coverage({ coverage: c, totals: T }) {
    const lines = [
      tn('ov.cov.seen', c.pos, { since: c.since ? displayDate(todayIso(new Date(c.since)), lang) : '—', at: c.at ? displayDateTime(c.at, lang) : '—' }),
      fullListNote(ctx, c.full),
      T.count.assumed ? tn('ov.cov.assumed', T.count.assumed, { amount: full(T.assumedAmount) }) : '',
      c.undated ? tn('ov.cov.undated', c.undated) : '',
      t(`ov.cov.${scope}`),
      state === 'all' ? '' : t('ov.cov.state', { state: stateLabel(state) }),
    ].filter(Boolean);
    return h('section', { class: 'card ov-coverage', 'data-testid': 'ov-coverage' },
      h('h3', null, icon('info'), t('ov.cov.title')), h('ul', null, ...lines.map((x) => h('li', null, x))));
  }

  async function load() {
    const my = ++seq;
    const [ledger, saved, lines] = await Promise.all([store.get(store.KEYS.ledger, null), store.get(store.KEYS.periods, {}), store.get(store.KEYS.budgets, null)]);
    if (my !== seq || destroyed) return;
    stored = ledger;
    budgets = lines;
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
