// Finance overview (an optional feature, 1.19): where the money stands for a period, for the user's POs or for everyone's
// PO Boost saw, from the ledger of the POs Talentia listed (lib/ledger.js, lib/insights.js): key figures, month by month,
// by supplier and by another dimension, where the money is, the POs worth a look, and what the figures cover.
// It only reads: "Refresh" reads Talentia's lists again, its full list too (1.65, ui/full-list.js: received in full and
// closed POs counted); a status filter narrows the figures to POs in one state. 1.66: "Compare with last year" (each key
// figure's change, last year's months, each supplier's change), lead times, the dormant commitments, each department's
// year-end forecast; any period (ui/period-picker.js); every figure opens the POs it counts (ui/po-drill.js).
import { guideLink } from '../ui/guide-link.js';
import { pickList } from '../ui/list-field.js';
import { financeCompanyFilter } from '../ui/companies.js';
import { h, icon, keepFocus, saidWith } from '../ui/dom.js';
import { busyClick, toast } from '../ui/components.js';
import { connectEmpty, refreshTip, readErrorText } from '../ui/connect-note.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import * as store from '../lib/store.js';
import {
  insights, groupBy, topOf, financeOf, leadTimes, changeOf, isPeriod, PARTS, DIMENSIONS, SCOPES, WATCH, LEAD_KINDS, LEAD_GROUPS, STATE_FILTERS,
} from '../lib/insights.js';
import { columnChart, barList, ring, legend } from '../ui/charts.js';
import { displayMoney, displayDate, displayDateTime, todayIso, numberFormat, dateFormat, localeOf } from '../lib/format.js';
import { hrefOf, isOn } from '../lib/features.js';
import { openPoDetails } from './po-details.js';
import { departmentForecast } from '../lib/budgets.js';
import { ruleAmounts } from '../lib/budget-book.js';
import { watchWords, everyCompanyNote } from '../ui/budget-line.js';
import { periodPicker, periodName } from '../ui/period-picker.js';
import { openPoDrill } from '../ui/po-drill.js';
import { entityLink, entityHref, entityOn } from '../ui/entity-link.js';
import { exportButton } from '../ui/exports.js';
import { financePack, financeMissing } from './reports.js';
import { confirmMissing } from '../ui/export-scope.js';
import { followFullList, fullListNote, fullListStatus, stateList, stateLabel } from '../ui/full-list.js';
import { remember, recall, remembers, forgetPrefix } from '../lib/prefs-memory.js';
import { financeAlso, coveredChip, scopeLabel, coveredNames } from '../ui/covered.js';

const BY = Object.freeze(DIMENSIONS.filter((d) => d !== 'supplier'));
// Rows a "To watch" section shows before "and N more"; groups the lead times list (1.66).
const WATCH_ROWS = 5;
const LEAD_ROWS = 8;

export function renderOverview(ctx, root) {
  const lang = getLanguage();
  const locale = localeOf(lang);
  const service = ctx.service;
  const compact = numberFormat(locale, { style: 'currency', currency: 'EUR', notation: 'compact', maximumFractionDigits: 1 });
  const whole = numberFormat(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const full = (n) => displayMoney(n, lang);
  const big = (n) => (financeOf(ctx.settings).thousands ? compact.format(n) : whole.format(n));
  const pct = (share) => numberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(share);
  const fyLabel = (r) => (r.first === r.last ? String(r.first) : `${r.first}/${String(r.last).slice(2)}`);
  const monthName = (m, opts) => dateFormat(locale, opts).format(new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1));
  // The choices stay across sessions (1.66, lib/prefs-memory.js); one an earlier version kept for the tab only is read
  // once (`from`: its value then), and remembered.
  const kept = (key, ok, fallback, from = (v) => v) => {
    const old = sessionStorage.getItem(key);
    if (old != null) {
      sessionStorage.removeItem(key);
      if (!remembers(key) && ok(from(old))) remember(key, from(old));
    }
    const v = recall(key);
    return ok(v) ? v : fallback;
  };
  // Settings gives the scope shown first. 1.66: compared with last year (off unless turned on), lead times grouped by.
  const among = (list) => (v) => list.includes(v);
  // A link with a scope (Home's Dormant commitments with Reports off): that scope, every status.
  const asked = ctx.routeParams?.get('scope');
  if (SCOPES.includes(asked)) {
    remember('overview.scope', asked);
    remember('overview.state', 'all');
  }
  let scope = kept('overview.scope', among(SCOPES), financeOf(ctx.settings).scope);
  let period = kept('overview.period', isPeriod, 'fy');
  let dim = kept('overview.dim', among(BY), 'department');
  let state = kept('overview.state', among(STATE_FILTERS), 'all');
  let compare = kept('overview.compare', (v) => v === true || v === false, false, (v) => v === '1');
  let leadBy = kept('overview.leadBy', among(LEAD_GROUPS), 'department');
  const CHOICES = ['overview.scope', 'overview.period', 'overview.dim', 'overview.state', 'overview.compare', 'overview.leadBy'];
  let stored = null;
  let periods = {};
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
  // The POs behind a figure (1.66, ui/po-drill.js), of the period, scope and status shown.
  const drill = (title, facts, options = {}) => openPoDrill(ctx, {
    title, facts, exportName: `${t('ov.title')} - ${title}`, ledger: stored,
    note: [periodName(period, { fyStart: financeOf(ctx.settings).fyStart }), scopeLabel(ctx, scope, t(`ov.scope.${scope}`)), state === 'all' ? null : stateLabel(state)].filter(Boolean).join(' · '),
    ...options,
  });

  function render() {
    keepFocus(page, draw);
  }
  // Talentia's full list read when the page shows and it is old (1.65): the ledger keeping it draws the page again.
  const fullList = followFullList(ctx, () => { if (!destroyed) render(); });

  function draw() {
    if (destroyed) return;
    fullList();
    const company = ctx.financeCompany();
    const prefs = financeOf(ctx.settings);
    const data = insights(stored, {
      today: todayIso(), scope, period, fyStart: prefs.fyStart, company, periods, state, compare: compare && period !== 'all', dormantMonths: prefs.dormantMonths,
      also: financeAlso(ctx, scope),
    });
    page.replaceChildren(head(), toolbar(data), ...(loaded ? body(data) : [h('div', { class: 'card empty' }, h('span', { class: 'spinner' }))]));
  }

  function head() {
    const connected = service.state.status === 'connected';
    const refresh = h('button', {
      type: 'button', class: 'btn', 'data-testid': 'ov-refresh', disabled: !connected, title: refreshTip(ctx),
      onclick: busyClick(async () => {
        try {
          await Promise.all([service.refreshOrders(), fullList({ force: true })]);
          toast(t('ov.refreshed'));
        } catch (err) {
          toast(readErrorText(err), 'bad', 6000);
        }
      }),
    }, icon('refresh', { size: 16 }), t('or.refresh'));
    const print = h('button', { type: 'button', class: 'btn', 'data-testid': 'ov-print', title: t('ov.printTip'), onclick: () => window.print() }, icon('printer', { size: 16 }), t('ov.print'));
    return h('div', { class: 'page-head' }, h('div', null, h('h1', null, t('ov.title'), ' ', guideLink('overview')), h('p', null, t('ov.subtitle'))),
      h('div', { class: 'head-actions no-print' }, refresh,
        isOn(ctx.settings, 'reports') ? exportButton(ctx, { testId: 'ov-export', csv: false, companies: ctx.financePicks, confirm: () => confirmMissing(financeMissing(ctx, stored, { budgets: true })), build: () => financePack(ctx, { ledger: stored, scope, period, state }) }) : null,
        print));
  }

  function toolbar(data) {
    const prefs = financeOf(ctx.settings);
    const scopeBtn = (id) => h('button', {
      type: 'button', class: 'seg-btn', 'aria-pressed': String(scope === id), 'data-testid': `ov-scope-${id}`,
      onclick: () => {
        scope = id;
        remember('overview.scope', id);
        render();
      },
    }, t(`ov.scope.${id}`));
    const picker = periodPicker({
      value: period, fyStart: prefs.fyStart, today: todayIso(), testId: 'ov-period',
      onChange: (next) => {
        period = next;
        remember('overview.period', period);
        render();
      },
    });
    const r = data.range;
    const span = r.from ? t('ov.span', { from: displayDate(r.from, lang), to: displayDate(r.to, lang) }) : t('ov.spanAll');
    // Compare with last year (1.66): not for "All", which has no year before (said on the control and to screen readers).
    const canCompare = period !== 'all';
    const c = data.compare;
    const compareBox = h('label', { class: 'ov-compare', title: canCompare ? t('ov.cmp.tip') : t('ov.cmp.allTip') },
      h('input', {
        type: 'checkbox', 'data-testid': 'ov-compare', checked: compare && canCompare, disabled: !canCompare, 'aria-describedby': canCompare ? null : 'ov-compare-why',
        onchange: (e) => {
          compare = e.target.checked;
          remember('overview.compare', compare);
          render();
        },
      }),
      h('span', null, t('ov.cmp.toggle')), canCompare ? null : h('span', { class: 'sr-only', id: 'ov-compare-why' }, t('ov.cmp.allTip')));
    const days = (x) => ({ pFrom: displayDate(x.previous.from, lang), pTo: displayDate(x.previous.to, lang), to: displayDate(x.current.to, lang) });
    return h('div', { class: 'ov-toolbar', 'data-testid': 'ov-toolbar' },
      h('div', { class: 'seg', role: 'group', 'aria-label': t('ov.scope') }, ...SCOPES.map(scopeBtn)),
      coveredChip(ctx, { scope, onChange: render, testId: 'ov-covered' }),
      financeCompanyFilter(ctx, { testId: 'ov-company', onChange: render }),
      h('div', { class: 'ov-period' }, icon('calendar', { size: 16 }), picker),
      stateList({
        testId: 'ov-state', value: state,
        onChange: (next) => {
          state = next;
          remember('overview.state', next);
          render();
        },
      }),
      compareBox,
      resetButton(),
      h('span', { class: 'ov-span', 'data-testid': 'ov-span' }, span),
      c ? h('span', { class: 'ov-span ov-cmp-span', 'data-testid': 'ov-compare-span' }, t(c.toDate ? 'ov.cmp.toDate' : 'ov.cmp.whole', days(c))) : null);
  }

  // Every choice back to how the page opens, those remembered forgotten (1.66): shown while one is set.
  function resetButton() {
    const set = scope !== financeOf(ctx.settings).scope || period !== 'fy' || state !== 'all' || compare || remembers(...CHOICES);
    return h('button', {
      type: 'button', class: 'btn ghost sm no-print', 'data-testid': 'ov-reset-filters', title: t('ov.resetFiltersTip'), hidden: !set,
      onclick: () => {
        forgetPrefix('overview.');
        [scope, period, dim, state, compare, leadBy] = [financeOf(ctx.settings).scope, 'fy', 'department', 'all', false, 'department'];
        render();
      },
    }, icon('x', { size: 14 }), h('span', null, t('or.resetFilters')));
  }

  function body(data) {
    if (!data.coverage.pos) {
      return [connectEmpty(ctx, { prefix: 'ov', iconName: 'pieChart', signIn: 'ov.empty', extra: fullListStatus(ctx) })];
    }
    const out = [budgetBanner(), kpis(data)].filter(Boolean);
    if (!data.facts.length) {
      out.push(h('div', { class: 'card empty', 'data-testid': 'ov-none' }, icon('search', { size: 32 }), h('div', null, state === 'all' ? t(`ov.none.${scope}`) : t('ov.noneState', { state: stateLabel(state) }))));
      // Dormant commitments are of any date: said even then.
      if (data.dormant.count) out.push(dormantCard(data));
    } else {
      out.push(months(data), h('div', { class: 'ov-grid' }, split(data), suppliers(data), byDimension(data)), watchCard(data),
        h('div', { class: 'ov-grid ov-grid-2' }, leadCard(data), dormantCard(data)));
    }
    out.push(forecastCard());
    out.push(coverage(data));
    return out;
  }

  // Budget lines at the alert level or over, or with more ordered than they have (Budgets): said first, with the way to them.
  function budgetBanner() {
    const alerts = ctx.budgets.alerts(stored);
    if (!alerts.length) return null;
    const list = `${alerts.slice(0, 3).map((u) => watchWords(ctx, u)).join(', ')}${alerts.length > 3 ? '…' : ''}`;
    return h('a', { class: `banner ${alerts.some((a) => a.level === 'over') ? 'bad' : 'warn'} ov-budgets no-print`, href: hrefOf('budgets'), 'data-testid': 'ov-budgets' },
      icon('target'), h('div', { class: 'grow' }, tn('ov.budgets', alerts.length, { list }), everyCompanyNote(ctx)), icon('arrowRight', { size: 16 }));
  }

  // 1.66: the name of what the period is compared with, and a figure's change since (its amount then on hover, and for
  // screen readers): "+12 %", "−8 %", "New" when it was nil.
  const cmpName = (c) => (c.whole.period ? periodName(c.whole.period, { fyStart: financeOf(ctx.settings).fyStart })
    : c.period === '12m' ? t('ov.cmp.12mName') : t('ov.cmp.fyName', { name: fyLabel(c.whole) }));
  const signed = (share) => numberFormat(locale, { style: 'percent', maximumFractionDigits: 0, signDisplay: 'exceptZero' }).format(share).replace('-', '\u2212');
  function change(c, now, before, testId) {
    const share = changeOf(now, before);
    const dir = share == null ? (now > 0 ? 'new' : 'none') : Math.round(share * 100) === 0 ? 'same' : share > 0 ? 'up' : 'down';
    const was = t('ov.cmp.was', { name: cmpName(c), from: displayDate(c.previous.from, lang), to: displayDate(c.previous.to, lang), amount: full(before) });
    return h('span', { class: `ov-change ${dir}`, 'data-testid': testId, 'data-dir': dir, 'data-change': share == null ? '' : String(share), 'data-tip': was },
      dir === 'up' || dir === 'down' ? icon(dir === 'up' ? 'arrowUp' : 'arrowDown', { size: 12 }) : null,
      h('span', null, dir === 'new' ? t('ov.cmp.new') : dir === 'none' ? '—' : signed(share)), h('span', { class: 'sr-only' }, ` (${was})`));
  }

  // Each key figure opens the POs it counts (1.66); those to receive or awaiting approval, with the way to their list.
  function kpis({ totals: T, compare: c, facts }) {
    const tile = ({ id, iconName, value, sub, href = null, tone = '' }) => h('button', {
      type: 'button', class: `tile kpi ${tone}`.trim(), 'data-testid': `ov-kpi-${id}`, 'data-value': String(value), 'data-tip': t(`ov.k.${id}Tip`),
      onclick: () => drill(t(`ov.k.${id}`), facts.filter((f) => f[id] > 0), { measure: id, link: href ? { href, label: t('ov.drill.toList') } : null }),
    },
    h('span', { class: 'tile-icon' }, icon(iconName, { size: 18 })),
    h('span', { class: 'tile-num' }, big(value)),
    h('span', { class: 'tile-label' }, t(`ov.k.${id}`)),
    h('span', { class: 'tile-sub' }, sub),
    c ? h('span', { class: 'tile-change' }, change(c, c.now[id], c.before[id], 'ov-kpi-change')) : null);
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
    // Compared (1.66): the same month a year before, outlined beside each.
    const before = data.compare?.months || null;
    const buckets = data.months.map((m, i) => {
      const title = monthName(m.month, { month: 'long', year: 'numeric' });
      const was = before?.[i] ? t('ov.cmp.monthTip', { month: monthName(before[i].month, { month: 'long', year: 'numeric' }), amount: full(before[i].total) }) : null;
      return {
        key: m.month, title, values: m, total: m.total, tip: [tipOf(title, m), was].filter(Boolean).join('\n'),
        label: monthName(m.month, many ? { month: 'short', year: '2-digit' } : { month: 'short' }),
      };
    });
    const previous = before ? { label: cmpName(data.compare), values: before.map((m) => m.total) } : null;
    return h('section', { class: 'card ov-card', 'data-testid': 'ov-months' },
      h('div', { class: 'ov-card-head' }, h('h3', null, icon('barChart'), t('ov.months')),
        h('div', { class: 'ov-card-tools' }, legend(previous ? [...parts, { id: 'prev', label: previous.label }] : parts), analyse({ by: 'month' }, 'ov-analyse-months'))),
      h('p', { class: 'help' }, t('ov.monthsHelp'), previous ? ` ${t('ov.cmp.monthsHelp', { name: previous.label })}` : null),
      columnChart({
        buckets: buckets.map((b) => ({ ...b, openLabel: t('drill.open', { what: b.title }) })), parts, short: (n) => compact.format(n), full, label: t('ov.monthsLabel'),
        totalLabel: t('ov.total'), previous, onOpen: (b) => drill(b.title, data.facts.filter((f) => f.month === b.key)),
      }));
  }

  // `changes` (1.66): each group's amounts now and a year before, by key, to show its change.
  function bars(groups, nameOf, testId, label, by, changes = null, facts = []) {
    const keyOf = (f) => (by === 'supplier' ? f.supplierCode || f.supplier : String(f[by] || ''));
    const top = topOf(groups, 8);
    const named = new Set(top.filter((g) => !g.others).map((g) => g.key));
    const rows = top.map((g) => {
      const name = g.others ? tn('ov.others', g.others) : nameOf(g);
      // A supplier's or a department's name leads to its page (1.66, ui/entity-link.js), another group's to its analysis.
      const page = (by === 'supplier' || by === 'department') && entityOn(ctx, by) ? entityHref(by, g.key, ctx.financeCompany()) : '';
      const href = g.others ? null : page || analysisHref({ by, open: g.key });
      const was = changes && !g.others ? changes.list.get(g.key) || { now: { total: 0 }, before: { total: 0 } } : null;
      const value = was ? [big(g.total), ' ', change(changes.compare, was.now.total, was.before.total, 'ov-supplier-change')] : big(g.total);
      const open = () => drill(`${t(`ana.g.${by}`)}: ${name}`, facts.filter((f) => (g.others ? !named.has(keyOf(f)) : keyOf(f) === g.key)));
      return { key: g.key, label: name, values: g, total: g.total, value, others: !!g.others, tip: tipOf(name, g), href, onOpen: open, openLabel: t('drill.open', { what: name }) };
    });
    return rows.length ? barList({ rows, parts: partsOf(PARTS), label, testId }) : h('p', { class: 'help' }, t('ov.noGroups'));
  }

  function suppliers(data) {
    return h('section', { class: 'card ov-card', 'data-testid': 'ov-suppliers' },
      h('div', { class: 'ov-card-head' }, h('h3', null, icon('building'), t('ov.suppliers')), analyse({ by: 'supplier' }, 'ov-analyse-suppliers')),
      bars(groupBy(data.facts, 'supplier'), (g) => g.label || t('ov.unknown'), 'ov-supplier', t('ov.suppliers'), 'supplier',
        data.compare ? { compare: data.compare, list: new Map(data.compare.suppliers.map((x) => [x.key, x])) } : null, data.facts));
  }

  function byDimension(data) {
    const list = pickList({
      id: 'ov-dim', testId: 'ov-dim', label: t('ov.byLabel'), sized: true, value: dim, options: BY.map((d) => ({ value: d, label: t(`ov.dim.${d}`) })),
      onChange: (v) => {
        dim = v;
        remember('overview.dim', dim);
        render();
      },
    });
    return h('section', { class: 'card ov-card', 'data-testid': 'ov-by' },
      h('div', { class: 'ov-card-head' }, h('h3', null, icon('layers'), t('ov.by')), h('div', { class: 'ov-card-tools' }, list.el, analyse({ by: dim }, 'ov-analyse-by'))),
      bars(groupBy(data.facts, dim), (g) => g.label || t('ov.unknown'), 'ov-group', t(`ov.dim.${dim}`), dim, null, data.facts));
  }

  function split({ totals: T, facts }) {
    const all = T.ordered + T.approval + T.entry;
    const open = (p) => drill(p.label, facts.filter((f) => f[p.id] > 0), { measure: p.id });
    const parts = PARTS.map((id) => ({
      id, label: partLabel(id), value: T[id], tip: t('ov.tipShare', { part: partLabel(id), amount: full(T[id]), pct: pct(all > 0 ? T[id] / all : 0) }), onOpen: open,
    }));
    return h('section', { class: 'card ov-card', 'data-testid': 'ov-split' },
      h('div', { class: 'ov-card-head' }, h('h3', null, icon('pieChart'), t('ov.split'))),
      h('div', { class: 'ov-split' },
        ring({ parts, center: compact.format(all), sub: tn('ov.inPos', T.count.all), label: t('ov.split'), valueLabel: t('ov.amount'), full }),
        h('ul', { class: 'ov-split-list' }, ...parts.filter((p) => p.value > 0).map((p) => h('li', { class: `part-${p.id}`, 'data-testid': `ov-split-${p.id}` },
          h('button', { type: 'button', class: 'ov-split-open', 'data-testid': 'ov-split-open', 'aria-label': saidWith([big(p.value), pct(all > 0 ? p.value / all : 0)], t('drill.open', { what: p.label })), onclick: () => open(p) },
            h('span', { class: 'sw', 'aria-hidden': 'true' }), h('span', { class: 'grow' }, p.label),
            h('b', null, big(p.value)), h('span', { class: 'share' }, pct(all > 0 ? p.value / all : 0))))))));
  }

  const supplierLink = (f) => entityLink(ctx, { kind: 'supplier', code: f.supplierCode || f.supplier, label: f.supplier, company: f.company });
  const departmentLink = (code) => (code ? entityLink(ctx, { kind: 'department', code, label: code }) : t('ov.unknown'));

  // A PO's number, opening its details when Talentia's lists still show it.
  function poNumber(f) {
    const order = (service.orders || []).find((o) => String(o.number) === f.number && (!o.company || o.company === f.company)) || null;
    return order
      ? h('button', { type: 'button', class: 'po-link', 'aria-label': t('ra.open', { po: f.number }), 'data-testid': 'po-open', onclick: () => openPoDetails(ctx, order, {}) }, f.number)
      : h('span', { class: 'po-num' }, f.number);
  }

  function watchCard({ watch }) {
    const lists = watch.filter((w) => w.count);
    const section = (w) => {
      const rows = w.items.slice(0, WATCH_ROWS).map(({ fact: f, amount, days }) => h('li', { class: 'ov-watch-row', 'data-testid': 'ov-watch-row', 'data-po': f.number },
        poNumber(f), h('span', { class: 'ov-watch-desc', title: f.description }, f.description, h('span', { class: 'sub' }, supplierLink(f))),
        h('span', { class: 'ov-watch-amt' }, big(amount), days != null ? h('span', { class: 'sub' }, tn('ov.days', days)) : null)));
      const more = w.count - rows.length;
      return h('div', { class: `ov-watch ${w.kind}`, 'data-testid': `ov-watch-${w.kind}`, 'data-count': String(w.count) },
        h('div', { class: 'ov-watch-head', 'data-tip': t(`ov.w.${w.kind}Tip`, { days: WATCH[`${w.kind}Days`] ?? '' }) },
          h('span', { class: 'dot', 'aria-hidden': 'true' }), h('b', { class: 'grow' }, t(`ov.w.${w.kind}`, { days: WATCH[`${w.kind}Days`] ?? '' })),
          h('button', {
            type: 'button', class: 'ov-watch-open', 'data-testid': 'ov-watch-open',
            'aria-label': saidWith([tn('ov.k.pos', w.count), big(w.amount)], t('drill.open', { what: t(`ov.w.${w.kind}`, { days: WATCH[`${w.kind}Days`] ?? '' }) })),
            onclick: () => {
              const amounts = new Map(w.items.map((i) => [i.fact, i.amount]));
              drill(t(`ov.w.${w.kind}`, { days: WATCH[`${w.kind}Days`] ?? '' }), w.items.map((i) => i.fact), { measure: { label: t('ov.amount'), value: (f) => amounts.get(f) } });
            },
          }, h('span', { class: 'count' }, tn('ov.k.pos', w.count)), h('span', { class: 'amt' }, big(w.amount)))),
        h('ul', null, ...rows), more > 0 ? h('div', { class: 'help' }, tn('ov.more', more)) : null);
    };
    return h('section', { class: 'card ov-card', 'data-testid': 'ov-watch' },
      h('div', { class: 'ov-card-head' }, h('h3', null, icon('target'), t('ov.watch'))),
      lists.length ? h('div', { class: 'ov-watch-list' }, ...lists.map(section))
        : h('p', { class: 'help', 'data-testid': 'ov-watch-none' }, icon('checkCircle', { size: 14, cls: 'ok' }), t('ov.watchNone')));
  }

  // Lead times (1.66): median days from creation to approval, approval to first receipt and approval to end, how many POs
  // each is based on (their average on hover), and by department, supplier or requester, the groups with most POs first.
  function leadCard(data) {
    const lt = leadTimes(data.facts, { by: leadBy });
    const dec = numberFormat(locale, { maximumFractionDigits: 1 });
    const daysText = (n) => (n == null ? '—' : tn('ov.lt.days', n, { d: dec.format(n) }));
    const list = pickList({
      id: 'ov-lead-by', testId: 'ov-lead-by', label: t('ov.lt.byLabel'), sized: true, value: lt.by, options: LEAD_GROUPS.map((d) => ({ value: d, label: t(`ana.g.${d}`) })),
      onChange: (v) => {
        leadBy = v;
        remember('overview.leadBy', leadBy);
        render();
      },
    });
    // A figure opens its POs (1.66), each with its spans in days.
    const spans = new Map(lt.pos.map((p) => [p.fact, p]));
    const daysColumns = LEAD_KINDS.map((k) => ({ id: k, label: t(`ov.lt.col.${k}`), value: (f) => spans.get(f)?.[k] ?? '', type: 'int' }));
    const open = (title, facts, k = null) => drill(title, facts, k
      ? { measure: { label: t(`ov.lt.col.${k}`), value: (f) => spans.get(f)?.[k] ?? '', type: 'int', format: daysText } }
      : { columns: daysColumns });
    const stat = (k) => {
      const x = lt.all[k];
      const tip = x.count ? tn('ov.lt.tip', x.count, { what: t(`ov.lt.what.${k}`), median: daysText(x.median), average: daysText(x.average) }) : t(`ov.lt.what.${k}`);
      return h('button', {
        type: 'button', class: 'ov-lead-stat', 'data-testid': `ov-lead-${k}`, 'data-median': String(x.median ?? ''), 'data-count': String(x.count), 'data-tip': tip,
        disabled: !x.count, onclick: () => open(t(`ov.lt.${k}`), lt.pos.filter((p) => p[k] != null).map((p) => p.fact), k),
      },
        h('span', { class: 'ov-lead-label' }, t(`ov.lt.${k}`)), h('b', { class: 'ov-lead-num' }, daysText(x.median)),
        h('span', { class: 'sub' }, x.count ? tn('ov.lt.basedOn', x.count) : t('ov.lt.noData')), h('span', { class: 'sr-only' }, ` ${tip}`));
    };
    const rows = lt.groups.slice(0, LEAD_ROWS);
    const cell = (x) => h('td', { class: 'num', title: x.count ? tn('ov.lt.cellTip', x.count, { average: daysText(x.average) }) : null }, x.median == null ? '—' : dec.format(x.median));
    const name = (g) => g.label || t('ov.unknown');
    return h('section', { class: 'card ov-card', 'data-testid': 'ov-leadtimes', 'data-count': String(lt.count) },
      h('div', { class: 'ov-card-head' }, h('h3', null, icon('activity'), t('ov.lt.title')), h('div', { class: 'ov-card-tools' }, list.el)),
      h('p', { class: 'help' }, t('ov.lt.help')),
      h('div', { class: 'ov-lead-stats' }, ...LEAD_KINDS.map(stat)),
      rows.length ? h('div', { class: 'table-scroll' }, h('table', { class: 'ov-lead-table', 'data-testid': 'ov-lead-table' },
        h('caption', { class: 'sr-only' }, t('ov.lt.caption', { by: t(`ana.g.${lt.by}`) })),
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, t(`ana.g.${lt.by}`)), h('th', { scope: 'col', class: 'num' }, t('rp.col.pos')),
          ...LEAD_KINDS.map((k) => h('th', { scope: 'col', class: 'num', title: t(`ov.lt.${k}`) }, t(`ov.lt.col.${k}`))))),
        h('tbody', null, ...rows.map((g) => h('tr', { 'data-testid': 'ov-lead-row', 'data-key': g.key },
          h('th', { scope: 'row', title: name(g) }, lt.by === 'requester' || !g.key ? name(g)
            : entityLink(ctx, { kind: lt.by, code: g.key, label: name(g) })),
          h('td', { class: 'num' }, h('button', {
            type: 'button', class: 'link-btn ov-lead-open', 'data-testid': 'ov-lead-open', 'aria-label': saidWith(tn('ov.k.pos', g.count), t('drill.open', { what: name(g) })),
            onclick: () => open(`${t(`ana.g.${lt.by}`)}: ${name(g)}`, g.facts),
          }, String(g.count))), ...LEAD_KINDS.map((k) => cell(g[k])))))))
        : h('p', { class: 'help', 'data-testid': 'ov-lead-none' }, t('ov.lt.none')),
      lt.groups.length > rows.length ? h('div', { class: 'help' }, tn('ov.more', lt.groups.length - rows.length)) : null,
      rows.length ? h('p', { class: 'help ov-lead-note' }, t('ov.lt.note')) : null);
  }

  // Dormant commitments (1.66; after how long: Settings & help > Finance): approved POs with money left and nothing
  // received for that long, whatever their date, the longest first; the way to their report.
  function dormantCard({ dormant: d }) {
    const report = isOn(ctx.settings, 'reports') ? h('a', {
      class: 'btn sm ghost no-print', 'data-testid': 'ov-dormant-report', title: t('ov.dm.reportTip'),
      href: hrefOf('reports', { report: 'dormant', scope, state: state === 'all' ? null : state }),
    }, icon('download', { size: 14 }), t('ov.dm.report')) : null;
    const sinceText = (item) => t(`ov.dm.since.${item.from}`, { date: displayDate(item.since, lang) });
    const rows = d.items.slice(0, WATCH_ROWS).map((item) => {
      const f = item.fact;
      return h('li', { class: 'ov-watch-row', 'data-testid': 'ov-dormant-row', 'data-po': f.number, 'data-months': String(item.months) },
        poNumber(f), h('span', { class: 'ov-watch-desc', title: f.description }, f.description, h('span', { class: 'sub' }, supplierLink(f))),
        h('span', { class: 'ov-watch-amt' }, big(item.amount),
          h('span', { class: 'sub', 'data-tip': sinceText(item) }, tn('ov.dm.months', item.months), h('span', { class: 'sr-only' }, ` (${sinceText(item)})`),
            f.blocked ? h('span', { class: 'ov-dm-blocked', 'data-testid': 'ov-dormant-blocked' }, t('ov.dm.blocked')) : null)));
    });
    return h('section', { class: 'card ov-card', 'data-testid': 'ov-dormant', 'data-count': String(d.count), 'data-amount': String(d.amount) },
      h('div', { class: 'ov-card-head' }, h('h3', null, icon('alert'), t('ov.dm.title')), report),
      h('p', { class: 'help' }, t('ov.dm.help', { n: d.months })),
      d.count ? h('p', { class: 'ov-dm-sum' }, h('button', {
        type: 'button', class: 'link-btn', 'data-testid': 'ov-dormant-sum', 'aria-label': saidWith(tn('ov.dm.sum', d.count, { amount: big(d.amount) }), t('drill.open', { what: t('ov.dm.title') })),
        onclick: () => {
          const idle = new Map(d.items.map((i) => [i.fact, i.months]));
          drill(t('ov.dm.title'), [...idle.keys()], { measure: 'toReceive', columns: [{ id: 'idle', label: t('rp.col.monthsIdle'), value: (f) => idle.get(f), type: 'int' }] });
        },
      }, tn('ov.dm.sum', d.count, { amount: big(d.amount) }))) : null,
      d.count ? h('ul', { class: 'ov-dm-list' }, ...rows)
        : h('p', { class: 'help', 'data-testid': 'ov-dormant-none' }, icon('checkCircle', { size: 14, cls: 'ok' }), t('ov.dm.none', { n: d.months })),
      d.count > rows.length ? h('div', { class: 'help' }, tn('ov.more', d.count - rows.length)) : null);
  }

  // Forecast (1.66): each department's year-end projection this fiscal year at the current pace (lib/budgets.js
  // projection), against the budget lines whose rule names it alone (Budgets on); at risk from the alert level. Of the scope shown,
  // whatever the period; its POs open from its name.
  function forecastCard() {
    const prefs = financeOf(ctx.settings);
    const today = todayIso();
    const facts = insights(stored, { today, scope, period: 'fy', fyStart: prefs.fyStart, company: ctx.financeCompany(), also: financeAlso(ctx, scope) }).facts;
    const lines = ctx.budgets.active ? ruleAmounts(ctx.budgets.book.lines) : [];
    const list = departmentForecast(facts, { fyStart: prefs.fyStart, today, lines, alertPct: prefs.alertPct });
    if (!list.length) return null;
    const year = list[0].year;
    const rows = list.slice(0, LEAD_ROWS);
    const name = (d) => d.key || t('ov.unknown');
    const method = (d) => t('ov.fc.method', { received: full(d.received), gone: pct(d.timeShare), share: pct(d.paceShare), pace: full(d.pace), beyond: full(d.beyond), projection: full(d.projection) });
    return h('section', { class: 'card ov-card', 'data-testid': 'ov-forecast' },
      h('div', { class: 'ov-card-head' }, h('h3', null, icon('trendUp'), t('ov.fc.title', { name: fyLabel(year) })),
        h('span', { class: 'help-tip', 'data-testid': 'ov-forecast-how', tabindex: '0', 'data-tip': t('ov.fc.how'), 'aria-label': t('ov.fc.how') }, icon('info', { size: 15 }))),
      h('p', { class: 'help' }, t('ov.fc.help', { gone: pct(list[0].timeShare) })),
      h('div', { class: 'table-scroll' }, h('table', { class: 'ov-lead-table ov-fc-table', 'data-testid': 'ov-forecast-table' },
        h('caption', { class: 'sr-only' }, t('ov.fc.title', { name: fyLabel(year) })),
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, t('ana.g.department')), h('th', { scope: 'col', class: 'num' }, t('ov.fc.committed')),
          h('th', { scope: 'col', class: 'num' }, t('ov.fc.received')), h('th', { scope: 'col', class: 'num' }, t('ov.fc.projection')),
          h('th', { scope: 'col', class: 'num' }, t('ov.fc.budget')))),
        h('tbody', null, ...rows.map((d) => h('tr', { 'data-testid': 'ov-forecast-row', 'data-key': d.key, 'data-risk': d.risk || '', 'data-projection': String(d.projection) },
          h('th', { scope: 'row', title: name(d) }, departmentLink(d.key)),
          h('td', { class: 'num' }, h('button', {
            type: 'button', class: 'link-btn', 'data-testid': 'ov-forecast-open', 'aria-label': saidWith(big(d.committed), t('drill.open', { what: name(d) })),
            onclick: () => drill(`${t('ov.fc.drill')}: ${name(d)}`, d.facts, { measure: 'committed', note: t('ov.fc.title', { name: fyLabel(year) }) }),
          }, big(d.committed))), h('td', { class: 'num' }, big(d.received)),
          h('td', { class: 'num', 'data-tip': method(d) }, big(d.projection), h('span', { class: 'sr-only' }, ` (${method(d)})`),
            d.risk && d.risk !== 'ok' ? h('span', { class: `ov-fc-risk ${d.risk}`, 'data-testid': 'ov-forecast-risk' }, t(`ov.fc.risk.${d.risk}`)) : null),
          h('td', { class: 'num' }, d.budget ? big(d.budget) : '—')))))),
      rows.some((d) => d.budget) ? everyCompanyNote(ctx) : null,
      list.length > rows.length ? h('div', { class: 'help' }, tn('ov.more', list.length - rows.length)) : null);
  }

  function coverage({ coverage: c, totals: T }) {
    const lines = [
      tn('ov.cov.seen', c.pos, { since: c.since ? displayDate(todayIso(new Date(c.since)), lang) : '—', at: c.at ? displayDateTime(c.at, lang) : '—' }),
      fullListNote(ctx, c.full),
      T.count.assumed ? tn('ov.cov.assumed', T.count.assumed, { amount: full(T.assumedAmount) }) : '',
      c.undated ? tn('ov.cov.undated', c.undated) : '',
      t(`ov.cov.${scope}`),
      financeAlso(ctx, scope) ? t('cvf.covLine', { names: coveredNames(ctx) }) : '',
      state === 'all' ? '' : t('ov.cov.state', { state: stateLabel(state) }),
    ].filter(Boolean);
    return h('section', { class: 'card ov-coverage', 'data-testid': 'ov-coverage' },
      h('h3', null, icon('info'), t('ov.cov.title')), h('ul', null, ...lines.map((x) => h('li', null, x))));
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
