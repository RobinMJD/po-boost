// The budget lines' tree from a service (1.89, docs/companion.md, "Budget lines and projects" on the Budgets page): only
// for a service whose confirmed manifest declares a `hierarchy` action and whose settings allow it (`hierarchy`, denied by
// default). Budget line → project or initiative → PO → PO line, in days only, read through the service's signed-in tab
// when the tab is opened (and again on Read again or another year), never kept. No names, no presence: a count of people
// at most. A PO Talentia lists opens on PO Boost's PO page.
import { h, icon, keepFocus } from './dom.js';
import { pickList } from './list-field.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import { displayNumber, numberFormat, localeOf } from '../lib/format.js';
import { allows, serviceName } from '../lib/services.js';
import { connectedServices } from '../lib/service-state.js';
import { actionOf, hierarchyPath, hierarchyOf, HIERARCHY_ISSUES, HIERARCHY_LIMITS, PROJECT_KINDS, PROJECT_STATUSES, FY_RANGE } from '../lib/service-protocol.js';
import { siteAllowed, confirmedManifest, viaTab, reachProblem, openService, onServiceReady } from '../lib/service-client.js';
import { problemText } from './service-actions.js';

const ISSUE_TONES = { budgetToConfirm: 'warn', noLine: 'warn', nearOrdered: 'bad' };
const STATUS_TONES = { planned: 'muted', running: 'info', closed: 'muted' };
const LEVELS = ['budget', 'project', 'po', 'line'];

// The services that may show their budget lines' tree, with that action.
export async function hierarchyServices(ctx) {
  const org = ctx.config?.org;
  const out = [];
  for (const service of connectedServices(org)) {
    if (!allows(service, 'hierarchy')) continue;
    const kept = await confirmedManifest(service).catch(() => null);
    const action = kept ? actionOf(kept.manifest, 'hierarchy', (f) => allows(service, f)) : null;
    if (!action || !(await siteAllowed(service).catch(() => false))) continue;
    out.push({ service, manifest: kept.manifest, action });
  }
  return out;
}

// The tab's content for `list` (hierarchyServices): { el, redraw, dispose }. One section a service, each read as it is made.
// `orderOf(company, number)`: the PO Talentia lists (opened on a click), or null; `openPo(order)` opens it.
export function hierarchyPanel(list, { orderOf = () => null, openPo = null } = {}) {
  const el = h('div', { class: 'hy-wrap', 'data-testid': 'hy-wrap' });
  const stops = [];
  const redraws = [];
  let disposed = false;
  for (const one of list) el.append(section(one));

  function section(one) {
    const { service, action } = one;
    const lang = getLanguage();
    const name = serviceName(service, lang);
    const pct = (share) => numberFormat(localeOf(lang), { style: 'percent', maximumFractionDigits: 0 }).format(share);
    const thisYear = new Date().getFullYear();
    const years = action.query?.includes('fy') ? [thisYear + 1, thisYear, thisYear - 1, thisYear - 2].filter((y) => y >= FY_RANGE[0] && y <= FY_RANGE[1]) : [];
    const st = { fy: thisYear, q: '', mode: 'default', toggled: new Set(), state: 'wait', tree: null, at: null, message: '', reads: 0 };
    const box = h('section', { class: 'card hy', 'data-testid': 'hy', 'data-service': service.id, role: 'region', 'aria-label': t('hy.title', { service: name }) });
    const render = () => keepFocus(box, draw);
    const q = (n) => (n == null ? h('span', { class: 'muted' }, '—') : displayNumber(n, lang, 2));

    async function load() {
      const mine = ++st.reads;
      st.state = 'wait';
      render();
      const path = hierarchyPath(action, { fy: st.fy });
      if (!path) { st.state = 'problem'; st.message = t('hy.unreadable', { service: name }); render(); return; }
      const answer = await viaTab(service, { method: 'GET', path, max: HIERARCHY_LIMITS.body });
      // Shown or not (another tab picked meanwhile), the last read asked is the one kept for when it is shown again.
      if (mine !== st.reads || disposed) return;
      if (answer.problem) {
        if (reachProblem(answer.problem)) {
          st.state = 'reach';
          const stop = onServiceReady(service, () => { stop(); if (!disposed) load(); });
          stops.push(stop);
        } else if (answer.status === 404) st.state = 'notFound';
        else { st.state = 'problem'; st.message = problemText(service, answer.problem, answer); }
        render();
        return;
      }
      const read = hierarchyOf(answer.json ?? answer.text);
      if (!read) { st.state = 'problem'; st.message = t('hy.unreadable', { service: name }); render(); return; }
      st.state = 'ok';
      st.tree = read.tree;
      st.at = new Date();
      render();
    }

    // ---- what is shown: each node with its key, level and what a filter matches in it
    const textOf = (level, n) => (level === 0 ? [n.code, n.label] : level === 1 ? [n.code, n.label] : level === 2 ? [n.number, n.company] : [])
      .filter(Boolean).join(' ').toLowerCase();
    const childrenOf = (level, n) => (level === 0 ? n.projects : level === 1 ? n.orders : level === 2 ? n.orderLines : []);
    const keyOf = (level, n, parent) => `${parent ? `${parent}/` : ''}${LEVELS[level]}:${level === 2 ? `${n.company || ''}|${n.number}` : level === 3 ? n.number : n.code || '~'}`;
    const isOpen = (key, level) => {
      const base = st.mode === 'all' ? true : st.mode === 'none' ? false : level === 0;
      return st.toggled.has(key) ? !base : base;
    };

    function rowsOf() {
      const rows = [];
      const needle = st.q.trim().toLowerCase();
      // Whether a node or one below it matches the filter.
      const matches = (level, n) => !needle || textOf(level, n).includes(needle) || (childrenOf(level, n) || []).some((c) => matches(level + 1, c));
      const walk = (level, n, parent, shownAbove) => {
        const self = !needle || textOf(level, n).includes(needle);
        if (needle && !shownAbove && !matches(level, n)) return;
        const key = keyOf(level, n, parent);
        const kids = childrenOf(level, n) || [];
        const open = needle ? true : isOpen(key, level);
        rows.push(row(level, n, key, kids.length, open));
        if (open) for (const c of kids) walk(level + 1, c, key, shownAbove || (needle && self));
      };
      for (const b of st.tree.budgetLines) walk(0, b, '', false);
      return rows;
    }

    function used(d) {
      if (!d.ordered || d.consumed == null) return null;
      const share = d.consumed / d.ordered;
      const fill = h('span', { class: 'bd-fill' });
      fill.style.width = `${Math.min(100, Math.max(0, share * 100))}%`;
      const level = share > 1 + 1e-9 ? 'over' : share >= 0.9 ? 'alert' : 'ok';
      return h('span', { class: `bd-used bl-bar ${level}`, 'data-testid': 'hy-used', 'data-share': String(Math.round(share * 1000) / 1000) },
        h('span', { class: 'bd-pct' }, pct(share)), h('span', { class: 'bd-track', 'aria-hidden': 'true' }, fill));
    }

    function nameCell(level, n) {
      if (level === 0) {
        return n.code ? [h('b', { class: 'hy-code' }, n.code), n.label ? h('span', { class: 'hy-label' }, n.label) : null]
          : [h('b', { class: 'hy-code warn-text' }, t('hy.toConfirm'))];
      }
      if (level === 1) {
        const kind = n.kind ? h('span', { class: `chip hy-kind ${n.kind === 'initiative' ? 'info' : ''}`.trim(), 'data-testid': 'hy-kind', 'data-kind': n.kind },
          PROJECT_KINDS.includes(n.kind) ? t(`hy.kind.${n.kind}`) : n.kind) : null;
        const status = n.status ? h('span', { class: `chip hy-status ${STATUS_TONES[n.status] || 'muted'}`, 'data-testid': 'hy-status', 'data-status': n.status },
          PROJECT_STATUSES.includes(n.status) ? t(`hy.status.${n.status}`) : n.status) : null;
        return n.code ? [kind, h('b', { class: 'hy-code' }, n.code), n.label ? h('span', { class: 'hy-label' }, n.label) : null, status]
          : [h('span', { class: 'muted' }, t('hy.noProject'))];
      }
      if (level === 2) {
        const order = orderOf(n.company, n.number);
        const number = order && openPo ? h('button', {
          type: 'button', class: 'link-btn', 'data-testid': 'hy-po-open', 'aria-label': t('hy.poOpen', { po: n.number }), onclick: () => openPo(order),
        }, t('hy.po', { po: n.number })) : h('b', null, t('hy.po', { po: n.number }));
        return [number, n.company ? h('span', { class: 'muted hy-company' }, t('hy.company', { company: n.company })) : null, months(n)];
      }
      return [h('span', null, t('hy.line', { n: n.number })), months(n)];
    }
    const months = (n) => (n.from || n.to ? h('span', { class: 'sub hy-months' }, `${n.from || '…'} – ${n.to || '…'}`) : null);
    const label = (level, n) => (level === 0 ? n.code || t('hy.toConfirm') : level === 1 ? n.code || t('hy.noProject') : level === 2 ? t('hy.po', { po: n.number }) : t('hy.line', { n: n.number }));

    function row(level, n, key, kids, open) {
      const toggle = kids && !st.q.trim() ? h('button', {
        type: 'button', class: 'bl-toggle', 'data-testid': 'hy-toggle', 'aria-expanded': String(open),
        'aria-label': t(open ? 'hy.collapse' : 'hy.expand', { name: label(level, n) }),
        onclick: () => { if (st.toggled.has(key)) st.toggled.delete(key); else st.toggled.add(key); render(); },
      }, icon(open ? 'chevronDown' : 'chevronRight', { size: 14 })) : h('span', { class: 'bl-toggle-gap' });
      const issues = n.issues.map((i) => h('span', {
        class: `chip hy-issue ${ISSUE_TONES[i] || 'muted'}`, 'data-testid': 'hy-issue', 'data-issue': i,
      }, HIERARCHY_ISSUES.includes(i) ? t(`hy.issue.${i}`) : i));
      return h('tr', {
        class: `hy-row hy-l${level}`, 'data-testid': 'hy-row', 'data-level': LEVELS[level], 'data-key': key,
        'data-code': level < 2 ? n.code || '' : null, 'data-po': level === 2 ? n.number : null, 'data-line': level === 3 ? n.number : null,
      },
      h('td', { class: 'hy-name' }, h('span', { class: 'hy-indent' }, toggle, ...nameCell(level, n).filter(Boolean))),
      h('td', { class: 'num' }, q(n.days.ordered)), h('td', { class: 'num' }, q(n.days.consumed)), h('td', { class: 'num' }, q(n.days.validated)),
      h('td', { class: 'num' }, q(n.days.received)), h('td', { class: 'num' }, n.resourceCount == null ? q(null) : String(n.resourceCount)),
      h('td', null, used(n.days)), h('td', { class: 'hy-issues' }, ...issues));
    }

    function totals() {
      const B = st.tree.budgetLines;
      const sum = (f) => (B.some((b) => b.days[f] == null) ? null : Math.round(B.reduce((s, b) => s + b.days[f], 0) * 100) / 100);
      const T = { ordered: sum('ordered'), consumed: sum('consumed'), validated: sum('validated'), received: sum('received') };
      const projects = B.reduce((s, b) => s + b.projects.length, 0);
      const pos = new Set(B.flatMap((b) => b.projects.flatMap((p) => p.orders.map((o) => `${o.company}|${o.number}`)))).size;
      const d = (n) => (n == null ? '—' : tn('spo.days', n, { qty: displayNumber(n, lang, 2) }));
      const tile = (id, value, sub) => h('div', { class: 'tile kpi bl-kpi', 'data-testid': `hy-kpi-${id}`, 'data-value': T[id] == null ? '' : String(T[id]) },
        h('span', { class: 'tile-label' }, t(`hy.c.${id}`)), h('span', { class: 'tile-num' }, d(T[id])), h('span', { class: 'tile-sub' }, sub || ''));
      return {
        T,
        el: h('div', { class: 'tiles kpis bl-kpis hy-kpis', 'data-testid': 'hy-kpis' },
          tile('ordered', null, [tn('hy.k.lines', B.filter((b) => b.code).length), tn('hy.k.projects', projects), tn('hy.k.pos', pos)].join(' · ')),
          tile('consumed', null, T.ordered && T.consumed != null ? t('hy.k.ofOrdered', { pct: pct(T.consumed / T.ordered) }) : ''),
          tile('validated'), tile('received')),
      };
    }

    function controls() {
      const yearPick = years.length ? pickList({
        id: 'hy-year', testId: 'hy-year', cls: 'hy-year', label: t('hy.year'), disabled: st.state === 'wait', value: st.fy,
        options: years.map((y) => ({ value: String(y), label: String(y) })), onChange: (v) => { st.fy = Number(v); st.toggled.clear(); load(); },
      }).el : null;
      const search = st.tree ? h('input', {
        type: 'search', class: 'input hy-search', 'data-testid': 'hy-search', placeholder: t('hy.searchHint'), 'aria-label': t('hy.search'), value: st.q,
        oninput: (e) => { st.q = e.target.value; render(); },
      }) : null;
      const all = st.tree && !st.q.trim() ? [
        h('button', { type: 'button', class: 'btn sm ghost', 'data-testid': 'hy-expand-all', onclick: () => { st.mode = 'all'; st.toggled.clear(); render(); } }, t('hy.expandAll')),
        h('button', { type: 'button', class: 'btn sm ghost', 'data-testid': 'hy-collapse-all', onclick: () => { st.mode = 'none'; st.toggled.clear(); render(); } }, t('hy.collapseAll')),
      ] : [];
      return h('div', { class: 'hy-controls no-print' }, yearPick, search, ...all,
        h('button', { type: 'button', class: 'btn sm', 'data-testid': 'hy-refresh', disabled: st.state === 'wait', onclick: () => load() }, icon('refresh', { size: 14 }), t('hy.refresh')));
    }

    function draw() {
      box.dataset.state = st.state;
      const head = h('div', { class: 'hy-head' },
        h('div', { class: 'grow' }, h('h3', null, icon('layers', { size: 16 }), ' ', t('hy.title', { service: name })),
          h('p', { class: 'help' }, t('hy.sub', { service: name }),
            st.at && st.state === 'ok' ? [' ', h('span', { 'data-testid': 'hy-read-at' }, t('hy.readAt', { time: `${String(st.at.getHours()).padStart(2, '0')}:${String(st.at.getMinutes()).padStart(2, '0')}` }))] : null)),
        controls());
      if (st.state === 'wait') return box.replaceChildren(head, h('div', { class: 'muted hy-wait', 'data-testid': 'hy-wait' }, h('span', { class: 'spinner' }), ' ', t('hy.reading', { service: name })));
      if (st.state === 'reach') {
        return box.replaceChildren(head, h('div', { class: 'svc-po-line', 'data-testid': 'hy-reach' }, h('span', { class: 'muted grow' }, t('hy.reach', { service: name })),
          h('button', { type: 'button', class: 'btn sm', 'data-testid': 'hy-open-site', onclick: () => openService(service) }, icon('external', { size: 14 }), t('svc.openSite', { service: name }))));
      }
      if (st.state === 'notFound') return box.replaceChildren(head, h('div', { class: 'muted', 'data-testid': 'hy-not-found' }, t('hy.notFound', { service: name })));
      if (st.state === 'problem') return box.replaceChildren(head, h('div', { class: 'muted', 'data-testid': 'hy-problem' }, st.message));
      if (!st.tree.budgetLines.length) return box.replaceChildren(head, h('div', { class: 'muted', 'data-testid': 'hy-empty' }, t('hy.empty', { year: st.tree.fiscalYear ?? st.fy })));
      const { T, el: kpis } = totals();
      const rows = rowsOf();
      const th = (k, cls = null) => h('th', { class: cls, scope: 'col', 'data-tip': t(`hy.tip.${k}`, { service: name }) }, t(`hy.c.${k}`));
      const table = h('div', { class: 'table-scroll' }, h('table', { class: 'table compact bl-table hy-table', 'data-testid': 'hy-table' },
        h('thead', null, h('tr', null, th('name'), th('ordered', 'num'), th('consumed', 'num'), th('validated', 'num'), th('received', 'num'), th('people', 'num'), th('used'), th('issues'))),
        h('tbody', null, ...rows),
        st.q.trim() ? null : h('tfoot', null, h('tr', { 'data-testid': 'hy-total' }, h('td', null, t('hy.total')), h('td', { class: 'num' }, q(T.ordered)), h('td', { class: 'num' }, q(T.consumed)),
          h('td', { class: 'num' }, q(T.validated)), h('td', { class: 'num' }, q(T.received)), h('td'), h('td', null, used(T)), h('td')))));
      box.replaceChildren(...[head, kpis,
        st.tree.cut ? h('div', { class: 'banner warn', 'data-testid': 'hy-cut', role: 'status' }, icon('alert'), h('div', { class: 'grow' }, t('hy.cut', { n: HIERARCHY_LIMITS.nodes.toLocaleString(localeOf(lang)) }))) : null,
        rows.length ? table : h('div', { class: 'muted', 'data-testid': 'hy-no-match' }, t('hy.noMatch', { q: st.q.trim() }))].filter(Boolean));
    }

    redraws.push(render);
    draw();
    load();
    return box;
  }

  // `redraw()`: again with the POs Talentia lists now.
  return { el, redraw: () => redraws.forEach((r) => r()), dispose: () => { disposed = true; stops.forEach((s) => s()); } };
}
