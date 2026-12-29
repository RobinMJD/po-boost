// Team (1.66): for those who follow others' POs as much as (or rather than) their own: who is to receive what this month,
// who is to approve what, and each PO's months. Three tabs, kept in the address (#team?tab=approvals):
//   Month-end  the month being closed and the time left; per person (each PO under its owner, lib/owner.js) and per
//              department: receipts to do (as Home counts them), done, not required, missing last month, late, how far
//              along and the amount to receive. A person's row opens their POs; ticked people (or one) are asked to
//              receive in one message each (ui/chase.js); their one-page summary prints (views/person.js).
//   Approvals  the POs in approval by the approver VDoc says they wait for, the oldest wait first; each approver asked.
//   Calendar   each active PO's months (ui/receipt-calendar.js), exported as month-end evidence.
// Mine (the user's own, covered for, managed, owned) or everyone's Talentia's lists show, and one department. Reads only
// what PO Boost already holds (Talentia's lists, VDoc for the POs in approval).
import { guideLink } from '../ui/guide-link.js';
import { pickList } from '../ui/list-field.js';
import { h, icon, keepFocus } from '../ui/dom.js';
import { busyClick, toast, dataWait } from '../ui/components.js';
import { t, tn, getLanguage, errorText } from '../lib/i18n.js';
import * as store from '../lib/store.js';
import { hrefOf, isOn } from '../lib/features.js';
import { matchSentRecords } from '../lib/lifecycle.js';
import { marksOf } from '../lib/marks.js';
import { coveringOf, ownOrCovered } from '../lib/cover.js';
import { ownerOf, ownersOf, isOwnedBy } from '../lib/owner.js';
import { TEAM_TABS, boardOf, closingOf, approvalsOf, leftOf } from '../lib/team.js';
import { validationDayOf, alertLevel, alertDaysOf, dayTimeLeft } from '../lib/receipt-months.js';
import { displayMoney, numberFormat, localeOf, todayIso } from '../lib/format.js';
import { lifeOf, receiptDueOf, phaseChip, monthName, dayMonth } from '../ui/lifecycle.js';
import { savedPeriodOf } from '../ui/pace.js';
import { createSorter } from '../ui/sort.js';
import { exportButton } from '../ui/exports.js';
import { openChase, receiveGroups } from '../ui/chase.js';
import { calendarFor, receiptCalendar, calendarLegend, calendarTable } from '../ui/receipt-calendar.js';
import { followupEvents, loadFollowups } from '../ui/followups.js';
import { openPoDrill } from '../ui/po-drill.js';
import { namedOwner } from '../ui/people.js';
import { entityLink } from '../ui/entity-link.js';
import { recall, remember } from '../lib/prefs-memory.js';
import { isoDay } from '../lib/days.js';
import { openPoDetails } from './po-details.js';

const TODO = new Set(['due', 'late', 'missing']);
const TAB_ICONS = Object.freeze({ month: 'calendar', approvals: 'clock', calendar: 'grid' });

// A PO of the board as the POs behind a figure list it (ui/po-drill.js, lib/insights.js facts): its owner and where it
// stands this month (`kind`) too.
export function factOfEntry(e) {
  const o = e.order;
  const amount = Number(o.amount) || 0;
  const received = Number(o.received) || 0;
  return {
    number: String(o.number), company: o.company || '', description: o.description || '', supplier: o.supplierName || o.supplierCode || '', supplierCode: o.supplierCode || '',
    department: o.department || '', costCenter: '', project: '', requester: o.requester || o.createdBy || '', date: isoDay(o.date),
    state: e.life?.phase === 'approval' ? 'approval' : 'open', amount, received, toReceive: leftOf(o), invoiced: Number(o.invoiced) || 0, left: leftOf(o),
    owner: e.owner?.name || e.owner?.login || '', kind: e.kind || null,
  };
}

// What the Team page and a person's summary read from this browser: send records (a PO sent with PO Boost), periods,
// managed POs.
export async function readTeamData() {
  const [history, periods, marks] = await Promise.all([store.get(store.KEYS.history, []), store.get(store.KEYS.periods, {}), store.get(store.KEYS.marks, null)]);
  return { history: Array.isArray(history) ? history : [], periods: periods && typeof periods === 'object' ? periods : {}, marks: marksOf(marks) };
}

// Talentia's POs as the Team page counts them: [{ order, sent, life, owner, approval }]. `scope` 'mine' (the user's own,
// covered for, managed, owned) or 'all'; `dept`: one department's ('' for all).
export function teamEntries(ctx, local, { scope = 'all', dept = '' } = {}) {
  const service = ctx.service;
  const orders = service.state.status === 'connected' ? service.orders || [] : [];
  const { byOrder } = matchSentRecords(local.history, orders);
  const covering = coveringOf(ctx.settings);
  const owners = ownersOf(ctx);
  const me = service.state.requester || '';
  const mine = (o) => ownOrCovered(o, covering, local.marks) || isOwnedBy(o, me, owners);
  return orders.filter((o) => (scope === 'all' || mine(o)) && (!dept || String(o.department || '') === dept)).map((o) => {
    const sent = byOrder.get(o) || null;
    return {
      order: o, sent, life: lifeOf(ctx, { order: o, sent, period: savedPeriodOf(local.periods, o) }), owner: namedOwner(ownerOf(o, owners)),
      approval: ctx.vdoc?.enabled ? ctx.vdoc.approval(o.number, o.company) : null,
    };
  });
}

// VDoc asked about the POs in approval shown (as Purchase orders asks for its own).
export function askVdocFor(ctx, entries, asked) {
  if (!ctx.vdoc?.enabled) return asked;
  const pos = entries.filter((e) => ['8', '2'].includes(String(e.order.status)) && ['approval', 'email', 'approved'].includes(e.life.phase)).map((e) => e.order.number);
  const key = pos.join(',');
  if (key !== asked && pos.length) ctx.vdoc.refresh({ poNumbers: pos });
  return key;
}

// The time left before the month's receipts are due: "23 days left", on the day "5 hours left", once past "overdue".
export function timeLeftText(closing, now = Date.now()) {
  if (closing.daysLeft < 1) return t('tm.overdue', { day: dayMonth(closing.dueBy) });
  const left = closing.daysLeft === 1 ? dayTimeLeft(closing.dueBy, now) : null;
  if (left) return tn(left.unit === 'hours' ? 'lc.hoursLeft' : 'lc.minutesLeft', left.n);
  return tn('lc.daysLeft', closing.daysLeft);
}

export function renderTeam(ctx, root) {
  const service = ctx.service;
  const lang = getLanguage();
  const params = ctx.routeParams || new URLSearchParams();
  // The tab, scope and department chosen last are kept across sessions (lib/prefs-memory.js); the address says the tab.
  const keptTab = recall('team.tab', 'month');
  let tab = TEAM_TABS.includes(params.get('tab')) ? params.get('tab') : TEAM_TABS.includes(keptTab) ? keptTab : 'month';
  if (!params.get('tab') && tab !== 'month') history.replaceState(null, '', hrefOf('team', { tab }));
  const keptScope = recall('team.scope', 'all');
  let scope = keptScope === 'mine' || keptScope === 'all' ? keptScope : 'all';
  let dept = typeof recall('team.dept', '') === 'string' ? recall('team.dept', '') : '';
  let local = null;
  let destroyed = false;
  let asked = '';
  // The people ticked (their keys).
  let selected = new Set();
  const money = (n) => displayMoney(n, lang);
  const pct = (share) => (share == null ? '—' : numberFormat(localeOf(lang), { style: 'percent', maximumFractionDigits: 0 }).format(share));

  const page = h('div', { class: 'team', 'data-testid': 'team' });
  root.append(page);
  const render = () => keepFocus(page, draw);
  const sorters = {
    people: createSorter('team.people', {
      person: { type: 'text', value: (p) => p.name || p.key }, todo: { type: 'number', value: (p) => p.todo }, done: { type: 'number', value: (p) => p.done },
      notRequired: { type: 'number', value: (p) => p.notRequired }, missing: { type: 'number', value: (p) => p.missing }, late: { type: 'number', value: (p) => p.late },
      progress: { type: 'number', value: (p) => p.progress, first: 'asc' }, toReceive: { type: 'number', value: (p) => p.toReceive },
    }, render),
    depts: createSorter('team.depts', {
      dept: { type: 'text', value: (d) => d.code }, people: { type: 'number', value: (d) => d.people }, todo: { type: 'number', value: (d) => d.todo },
      done: { type: 'number', value: (d) => d.done }, progress: { type: 'number', value: (d) => d.progress, first: 'asc' }, toReceive: { type: 'number', value: (d) => d.toReceive },
    }, render),
  };

  const connected = () => service.state.status === 'connected';
  // Talentia's approved POs still read in the background after connecting: the month's figures wait for them.
  const coming = () => service.state.status === 'connecting' || (connected() && service.receptionLoading === true);
  const openOrder = (e) => openPoDetails(ctx, e.order, { sent: e.sent || null });

  function draw() {
    if (destroyed) return;
    const all = local ? teamEntries(ctx, local, { scope }) : [];
    const depts = [...new Set(all.map((e) => String(e.order.department || '')).filter(Boolean))].sort();
    if (local && dept && !depts.includes(dept) && connected() && !coming()) dept = '';
    const entries = dept ? all.filter((e) => String(e.order.department || '') === dept) : all;
    asked = askVdocFor(ctx, entries, asked);
    page.replaceChildren(head(entries), toolbar(depts), ...status(), ...(local && connected() ? panel(entries) : []));
  }

  function head(entries) {
    const refresh = h('button', {
      type: 'button', class: 'btn', 'data-testid': 'team-refresh', disabled: !connected(), title: t('tm.refreshTip'),
      onclick: busyClick(async () => {
        try {
          await service.refreshOrders();
          if (ctx.vdoc?.enabled) ctx.vdoc.refresh({ force: true });
        } catch (err) {
          toast(errorText(err), 'bad', 6000);
        }
      }),
    }, icon('refresh', { size: 16 }), t('or.refresh'));
    const exportBtn = tab === 'calendar' && isOn(ctx.settings, 'reports') ? exportButton(ctx, {
      testId: 'team-export', label: t('rc.export'),
      build: () => ({ name: t('rc.file'), title: t('rc.title'), tables: [calendarTable(calendarFor(ctx, entries))] }),
    }) : null;
    const print = h('button', { type: 'button', class: 'btn no-print', 'data-testid': 'team-print', title: t('tm.printTip'), onclick: () => window.print() },
      icon('printer', { size: 16 }), t('ov.print'));
    return h('div', { class: 'page-head' }, h('div', null, h('h1', null, t('tm.title'), ' ', guideLink('team')), h('p', null, t('tm.subtitle'))),
      h('div', { class: 'head-actions no-print' }, refresh, exportBtn, print));
  }

  function toolbar(depts) {
    const tabs = h('div', { class: 'tabs team-tabs', role: 'tablist', 'aria-label': t('tm.tabs'), onkeydown: onTabKey }, ...TEAM_TABS.map((id) => h('button', {
      type: 'button', role: 'tab', id: `team-tab-${id}`, 'aria-selected': String(tab === id), 'aria-controls': 'team-panel', tabindex: tab === id ? '0' : '-1',
      'data-testid': `team-tab-${id}`, onclick: () => setTab(id),
    }, icon(TAB_ICONS[id], { size: 14 }), t(`tm.tab.${id}`))));
    const scopeBtn = (id) => h('button', {
      type: 'button', 'aria-pressed': String(scope === id), 'data-testid': `team-scope-${id}`, title: t(`or.scopeTip.${id}`),
      onclick: () => {
        scope = id;
        selected = new Set();
        remember('team.scope', id);
        render();
      },
    }, t(`ov.scope.${id}`));
    const deptList = pickList({
      id: 'team-dept', testId: 'team-dept', sized: true, value: depts.includes(dept) ? dept : '', options: [{ value: '', label: t('tm.allDepts') }, ...depts.map((d) => ({ value: d, label: d }))],
      onChange: (v) => {
        dept = v;
        selected = new Set();
        remember('team.dept', dept || null);
        render();
      },
    });
    return h('div', { class: 'toolbar team-toolbar no-print' }, tabs,
      h('div', { class: 'seg', role: 'group', 'aria-label': t('ov.scope') }, scopeBtn('mine'), scopeBtn('all')),
      h('div', { class: 'ana-field' }, h('label', { for: 'team-dept' }, t('rp.col.department')), deptList.el));
  }

  function setTab(id, { focus = false } = {}) {
    if (tab !== id) {
      tab = id;
      remember('team.tab', id);
      history.replaceState(null, '', hrefOf('team', id === 'month' ? null : { tab: id }));
      render();
    }
    if (focus) page.querySelector(`[data-testid="team-tab-${id}"]`)?.focus();
  }
  function onTabKey(e) {
    const at = TEAM_TABS.indexOf(tab);
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: TEAM_TABS.length - 1 }[e.key];
    if (next == null) return;
    e.preventDefault();
    setTab(TEAM_TABS[(next + TEAM_TABS.length) % TEAM_TABS.length], { focus: true });
  }

  // Signed out: said, with the way in; Talentia's lists on their way: one small wait where the figures will be.
  function status() {
    const st = service.state.status;
    if (!connected() && st !== 'connecting') {
      return [h('div', { class: 'banner info', 'data-testid': 'team-signed-out' }, icon('lock'), h('div', { class: 'grow' }, t('tm.signIn')),
        ['signed_out', 'expired', 'idle'].includes(st) && !ctx.signInFlow?.state
          ? h('button', { type: 'button', class: 'btn primary sm', 'data-testid': 'team-signin', onclick: busyClick(() => ctx.signIn(), { quiet: true }) }, icon('login', { size: 14 }), t('s.signIn'))
          : null)];
    }
    if (!local || coming()) return [h('div', { class: 'card team-wait', 'data-testid': 'team-loading' }, dataWait(t('tm.loading'), { testId: 'team-wait' }), h('span', null, t('tm.loading')))];
    return [];
  }

  function panel(entries) {
    if (coming()) return [];
    const body = tab === 'approvals' ? approvalsPanel(entries) : tab === 'calendar' ? calendarPanel(entries) : monthPanel(entries);
    return [h('div', { id: 'team-panel', role: 'tabpanel', 'aria-labelledby': `team-tab-${tab}`, 'data-testid': `team-panel-${tab}`, class: 'team-panel' }, ...body)];
  }

  // ---------------------------------------------------------------- month-end

  function monthPanel(entries) {
    const today = todayIso();
    const closing = closingOf(today, { receiptDue: receiptDueOf(ctx.settings), validationDay: validationDayOf(ctx.settings) });
    const board = boardOf(entries);
    const level = closing.daysLeft < 1 ? 'urgent' : alertLevel(closing.daysLeft, alertDaysOf(ctx.settings));
    const tone = { calm: 'ok', prepare: 'caution', soon: 'warn', urgent: 'bad' }[level];
    const totals = board.totals;
    const closingCard = h('div', { class: `card team-closing tone-${tone}`, 'data-testid': 'team-closing', 'data-month': closing.month },
      h('div', { class: 'team-closing-main' },
        h('span', { class: 'team-closing-icon', 'aria-hidden': 'true' }, icon('calendar', { size: 20 })),
        h('div', null,
          h('div', { class: 'team-closing-title' }, t('tm.closing', { month: monthName(closing.month) })),
          h('div', { class: 'sub' }, t('tm.dueBy', { day: dayMonth(closing.dueBy) }))),
        h('span', { class: 'team-left', 'data-testid': 'team-left', 'data-days': String(closing.daysLeft) }, timeLeftText(closing))),
      closing.prev ? h('div', { class: 'team-prev', 'data-testid': 'team-prev' }, icon('alert', { size: 14 }),
        h('span', null, t('tm.prevOpen', { month: monthName(closing.prev.month), safe: dayMonth(closing.prev.safe) }))) : null,
      h('div', { class: 'team-progress' }, bar(totals.progress, 'team-progress-total'), h('span', { class: 'team-progress-num' }, pct(totals.progress))));
    // Each figure opens the POs behind it (ui/po-drill.js).
    const ofKinds = (kinds) => board.people.flatMap((p) => p.orders.filter((e) => kinds.includes(e.kind)));
    const drill = (title, kinds) => () => openPoDrill(ctx, {
      title, facts: ofKinds(kinds).map(factOfEntry), measure: { label: t('tm.col.left'), value: (f) => f.left, type: 'money' },
      columns: [{ id: 'owner', label: t('tm.col.owner'), value: (f) => f.owner, type: 'text' }, { id: 'month', label: t('tm.col.month'), value: (f) => t(`tm.kind.${f.kind}`), type: 'text' }],
      link: { href: hrefOf('orders', { stage: 'active', filter: kinds.includes('done') ? 'received' : kinds.includes('notRequired') ? 'notRequired' : 'due' }), label: t('nav.orders') },
      exportName: `${t('tm.title')} - ${title}`, testId: 'team-drill', rowTestId: 'team-drill-row',
    });
    const kpi = (id, n, label, kinds, cls = '') => h('button', {
      type: 'button', class: `team-kpi ${cls}`.trim(), 'data-testid': `team-kpi-${id}`, 'data-count': String(n), title: t('tm.drillTip'), onclick: drill(label, kinds),
    }, h('span', { class: 'team-kpi-num' }, String(n)), h('span', { class: 'team-kpi-label' }, label));
    const kpis = h('div', { class: 'team-kpis', 'data-testid': 'team-kpis' },
      kpi('todo', totals.todo, t('tm.k.todo'), [...TODO], totals.todo ? 'warn' : 'ok'),
      kpi('done', totals.done, t('tm.k.done'), ['done'], 'ok'),
      kpi('notRequired', totals.notRequired, t('tm.k.notRequired'), ['notRequired']),
      totals.missing || closing.prev ? kpi('missing', totals.missing, t('tm.k.missing', { month: monthName(closing.prev?.month || closing.month) }), ['missing'], totals.missing ? 'bad' : '') : null,
      totals.late ? kpi('late', totals.late, t('tm.k.late'), ['late'], 'bad') : null,
      h('button', {
        type: 'button', class: 'team-kpi', 'data-testid': 'team-kpi-toReceive', 'data-amount': String(totals.toReceive), title: t('tm.drillTip'), onclick: drill(t('tm.k.toReceive'), [...TODO]),
      }, h('span', { class: 'team-kpi-num' }, money(totals.toReceive)), h('span', { class: 'team-kpi-label' }, t('tm.k.toReceive'))));
    if (!board.people.length) {
      return [closingCard, kpis, h('div', { class: 'card empty', 'data-testid': 'team-empty' }, icon('checkCircle', { size: 28 }), h('p', null, t('tm.empty')))];
    }
    const keys = new Set(board.people.map((p) => p.key));
    selected = new Set([...selected].filter((k) => keys.has(k)));
    return [closingCard, kpis, selectionBar(board), peopleTable(board), deptTable(board)];
  }

  function bar(share, testId = null) {
    const value = share == null ? 0 : Math.round(share * 100);
    return h('span', { class: 'team-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(value), 'aria-label': t('tm.progress'), 'data-testid': testId },
      h('span', { class: 'team-bar-fill', style: { width: `${value}%` } }));
  }

  // The people ticked: asked to receive, one message each.
  function selectionBar(board) {
    const people = board.people.filter((p) => selected.has(p.key));
    if (!people.length) return h('div', { class: 'team-bulk-host' });
    const todo = people.flatMap((p) => p.orders.filter((e) => TODO.has(e.kind)));
    return h('div', { class: 'team-bulk-host' }, h('div', { class: 'bulk-bar', role: 'toolbar', 'aria-label': t('bk.toolbar'), 'data-testid': 'team-bulk' },
      h('span', { class: 'bk-count' }, icon('checkCircle', { size: 15 }), tn('tm.peopleSelected', people.length)),
      h('button', {
        type: 'button', class: 'btn sm primary', 'data-testid': 'team-chase-selected', disabled: !todo.length,
        onclick: () => openChase(ctx, { kind: 'receive', groups: receiveGroups(ctx, todo), onDone: render }),
      }, icon('send', { size: 14 }), t('ch.ask.receive')),
      h('button', { type: 'button', class: 'btn sm ghost', 'data-testid': 'team-select-clear', onclick: () => { selected = new Set(); render(); } }, icon('x', { size: 14 }), t('bk.clear'))));
  }

  function peopleTable(board) {
    const sorter = sorters.people;
    const rows = sorter.apply(board.people);
    const allBox = h('input', {
      type: 'checkbox', class: 'sel-box', 'aria-label': t('tm.selectAll'), 'data-testid': 'team-select-all', checked: rows.length > 0 && rows.every((p) => selected.has(p.key)),
      onchange: (e) => {
        selected = e.target.checked ? new Set(rows.map((p) => p.key)) : new Set();
        render();
      },
    });
    allBox.indeterminate = selected.size > 0 && selected.size < rows.length;
    const num = (n, cls = '') => h('td', { class: `num ${n ? cls : 'zero'}`.trim() }, String(n));
    return h('div', { class: 'card list-card team-card' },
      h('div', { class: 'team-card-head' }, h('h2', null, icon('users', { size: 16 }), t('tm.people')), h('span', { class: 'muted' }, tn('tm.peopleCount', rows.length))),
      h('div', { class: 'table-scroll' }, h('table', { class: 'table team-table', 'data-testid': 'team-people' },
        h('thead', null, h('tr', null, h('th', { class: 'sel' }, allBox), sorter.th('person', t('tm.col.person')), h('th', null, t('rp.col.department')),
          sorter.th('todo', t('tm.col.todo'), { class: 'num' }), sorter.th('done', t('tm.col.done'), { class: 'num' }), sorter.th('notRequired', t('tm.col.notRequired'), { class: 'num' }),
          sorter.th('missing', t('tm.col.missing'), { class: 'num' }), sorter.th('late', t('tm.col.late'), { class: 'num' }), sorter.th('progress', t('tm.col.progress')),
          sorter.th('toReceive', t('tm.col.toReceive'), { class: 'num' }), h('th', { class: 'actions' }, h('span', { class: 'sr-only' }, t('tm.col.actions'))))),
        h('tbody', null, ...rows.map((p) => {
          const name = p.name || p.login || t('tm.nobody');
          const todo = p.orders.filter((e) => TODO.has(e.kind));
          return h('tr', {
            class: `clickable${selected.has(p.key) ? ' selected' : ''}`, 'data-testid': 'team-person-row', 'data-login': p.login, 'data-key': p.key,
            onclick: (e) => { if (!(e.target instanceof Element && e.target.closest('button, a, input'))) openPerson(p); },
          },
          h('td', { class: 'sel' }, h('input', {
            type: 'checkbox', class: 'sel-box', checked: selected.has(p.key), 'aria-label': t('tm.select', { name }), 'data-testid': 'team-select',
            onchange: (e) => {
              if (e.target.checked) selected.add(p.key);
              else selected.delete(p.key);
              render();
            },
          })),
          h('td', null, h('button', { type: 'button', class: 'link-btn team-name', 'data-testid': 'team-person-open', title: t('tm.openTip', { name }), onclick: () => openPerson(p) }, name),
            p.login && p.name && p.name !== p.login ? h('div', { class: 'sub' }, p.login) : null),
          h('td', { class: 'team-depts-cell' }, ...(p.departments.length ? p.departments.flatMap((d, i) => [i ? ', ' : null, deptLink(d)]).filter(Boolean) : ['—'])),
          num(p.todo, 'warn'), num(p.done, 'ok'), num(p.notRequired), num(p.missing, 'bad'), num(p.late, 'bad'),
          h('td', { class: 'team-progress-cell' }, bar(p.progress), h('span', { class: 'team-progress-num' }, pct(p.progress))),
          h('td', { class: 'num', 'data-testid': 'team-to-receive' }, money(p.toReceive)),
          h('td', { class: 'actions' },
            todo.length ? h('button', {
              type: 'button', class: 'btn sm', 'data-testid': 'team-person-chase', title: t('ch.ask.receiveTip'), 'aria-label': `${t('ch.ask.receive')} · ${name}`,
              onclick: () => openChase(ctx, { kind: 'receive', entries: todo, onDone: render }),
            }, icon('send', { size: 14 })) : null,
            p.login ? h('a', {
              class: 'btn sm ghost', href: hrefOf('person', { login: p.login }), 'data-testid': 'team-person-summary', title: t('tm.summaryTip', { name }), 'aria-label': t('tm.summaryTip', { name }),
            }, icon('fileText', { size: 14 })) : null));
        })))));
  }

  function deptTable(board) {
    const sorter = sorters.depts;
    const rows = sorter.apply(board.departments);
    return h('div', { class: 'card list-card team-card' },
      h('div', { class: 'team-card-head' }, h('h2', null, icon('building', { size: 16 }), t('tm.depts'))),
      h('div', { class: 'table-scroll' }, h('table', { class: 'table team-table', 'data-testid': 'team-depts' },
        h('thead', null, h('tr', null, sorter.th('dept', t('rp.col.department')), sorter.th('people', t('tm.col.people'), { class: 'num' }),
          sorter.th('todo', t('tm.col.todo'), { class: 'num' }), sorter.th('done', t('tm.col.done'), { class: 'num' }), h('th', { class: 'num' }, t('tm.col.notRequired')),
          h('th', { class: 'num' }, t('tm.col.missing')), h('th', { class: 'num' }, t('tm.col.late')), sorter.th('progress', t('tm.col.progress')),
          sorter.th('toReceive', t('tm.col.toReceive'), { class: 'num' }))),
        h('tbody', null, ...rows.map((d) => h('tr', { 'data-testid': 'team-dept-row', 'data-dept': d.code },
          h('td', null, d.code ? deptLink(d.code) : t('tm.noDept')), h('td', { class: 'num' }, String(d.people)), h('td', { class: 'num' }, String(d.todo)), h('td', { class: 'num' }, String(d.done)),
          h('td', { class: 'num' }, String(d.notRequired)), h('td', { class: 'num' }, String(d.missing)), h('td', { class: 'num' }, String(d.late)),
          h('td', { class: 'team-progress-cell' }, bar(d.progress), h('span', { class: 'team-progress-num' }, pct(d.progress))),
          h('td', { class: 'num' }, money(d.toReceive))))))));
  }

  // A person's POs on the board (ui/po-drill.js: searched, sorted, each opened, exported), where each stands this month;
  // their summary, and asked to receive.
  function openPerson(p) {
    const name = p.name || p.login || t('tm.nobody');
    const todo = p.orders.filter((e) => TODO.has(e.kind));
    const modal = openPoDrill(ctx, {
      title: t('tm.personTitle', { name }), facts: p.orders.map(factOfEntry),
      note: [tn('tm.todoCount', p.todo), t('tm.leftAmount', { amount: money(p.toReceive) })].join(' · '),
      // Only what is still to receive this month, as the row and the note count it.
      measure: { label: t('tm.col.toReceive'), value: (f) => (TODO.has(f.kind) ? f.left : 0), type: 'money' },
      columns: [{ id: 'month', label: t('tm.col.month'), value: (f) => t(`tm.kind.${f.kind}`), type: 'text' }],
      link: p.login ? { href: hrefOf('person', { login: p.login }), label: t('tm.summary') } : null,
      exportName: `${t('tm.title')} - ${name}`, testId: 'team-person', rowTestId: 'team-person-po',
    });
    if (todo.length) {
      modal.el.querySelector('.modal-foot')?.prepend(h('button', {
        type: 'button', class: 'btn', 'data-testid': 'team-person-ask', onclick: () => openChase(ctx, { kind: 'receive', entries: todo, onDone: render }),
      }, icon('send', { size: 16 }), t('ch.ask.receive')));
    }
  }

  // Departments and suppliers open their pages (ui/entity-link.js), when shown.
  const deptLink = (code) => entityLink(ctx, { kind: 'department', code, label: code });
  const supplierLink = (o) => (o.supplierCode || o.supplierName
    ? entityLink(ctx, { kind: 'supplier', code: o.supplierCode || o.supplierName, label: o.supplierName || o.supplierCode, company: o.company }) : '');

  // ---------------------------------------------------------------- approvals

  function approvalsPanel(entries) {
    const groups = approvalsOf(entries);
    const vdoc = ctx.vdoc;
    const note = !isOn(ctx.settings, 'approvals') || !vdoc?.enabled ? t(ctx.config.org && !ctx.config.org.vdoc ? 'tm.vdocNone' : 'tm.vdocOff')
      : ['signed_out', 'unavailable', 'error'].includes(vdoc.state.status) ? t('tm.vdocOut') : null;
    const parts = [];
    if (note) parts.push(h('div', { class: 'banner info', 'data-testid': 'team-vdoc-note' }, icon('info'), h('div', { class: 'grow' }, note)));
    if (vdoc?.enabled && vdoc.state.status === 'loading') parts.push(h('div', { class: 'team-wait muted' }, dataWait(t('tm.vdocLoading'), { testId: 'team-vdoc-wait' }), h('span', null, t('tm.vdocLoading'))));
    if (!groups.length) {
      parts.push(h('div', { class: 'card empty', 'data-testid': 'team-approvals-empty' }, icon('checkCircle', { size: 28 }), h('p', null, t('tm.noApprovals'))));
      return parts;
    }
    for (const g of groups) {
      const me = !!g.name && !!vdoc?.isMe?.(g.name);
      parts.push(h('section', { class: 'card team-approver', 'data-testid': 'team-approver', 'data-name': g.name, 'data-me': me ? '1' : null },
        h('div', { class: 'team-card-head' },
          h('h2', null, icon('user', { size: 16 }), g.name || t('tm.approverUnknown'), me ? h('span', { class: 'chip ok' }, t('tm.you')) : null),
          h('span', { class: 'muted' }, [tn('tm.pos', g.pos.length), money(g.amount), g.oldest != null ? tn('tm.oldest', g.oldest) : null].filter(Boolean).join(' · ')),
          g.name && !me ? h('button', {
            type: 'button', class: 'btn sm', 'data-testid': 'team-approver-chase', title: t('ch.ask.approveTip'),
            onclick: () => openChase(ctx, { kind: 'approve', entries: g.pos, onDone: render }),
          }, icon('send', { size: 14 }), t('ch.ask.approve')) : null),
        h('div', { class: 'table-scroll' }, h('table', { class: 'table team-table', 'data-testid': 'team-approver-pos' },
          h('thead', null, h('tr', null, h('th', null, t('rp.col.po')), h('th', null, t('rp.col.description')), h('th', null, t('tm.col.owner')), h('th', null, t('tm.col.level')),
            h('th', { class: 'num' }, t('tm.col.waiting')), h('th', { class: 'num' }, t('tm.col.amount')))),
          h('tbody', null, ...g.pos.map((e) => h('tr', { class: 'clickable', 'data-testid': 'team-approval-po', 'data-po': e.order.number, onclick: () => openOrder(e) },
            h('td', null, h('button', { type: 'button', class: 'link-btn', 'data-testid': 'team-po-open', onclick: (ev) => { ev.stopPropagation(); openOrder(e); } }, e.order.number)),
            h('td', { class: 'desc-cell' }, e.order.description || '', h('div', { class: 'sub' }, supplierLink(e.order))),
            h('td', null, e.owner?.name || e.owner?.login || '—'),
            h('td', null, e.level && e.of ? t('tm.levelOf', { n: e.level, of: e.of }) : e.level ? t('tm.level', { n: e.level }) : phaseChip(e.life)),
            h('td', { class: 'num', 'data-testid': 'team-waiting', 'data-days': e.days == null ? '' : String(e.days), title: e.approx ? t('tm.approxTip') : null },
              e.days == null ? '—' : `${e.approx ? '≈ ' : ''}${tn('tm.days', e.days)}`),
            h('td', { class: 'num' }, money(e.order.amount)))))))));
    }
    return parts;
  }

  // ---------------------------------------------------------------- calendar

  function calendarPanel(entries) {
    const cal = calendarFor(ctx, entries);
    if (!cal.rows.length) return [h('div', { class: 'card empty', 'data-testid': 'team-calendar-empty' }, icon('calendar', { size: 28 }), h('p', null, t('tm.noActive')))];
    return [h('div', { class: 'card team-card rc-card' },
      h('div', { class: 'team-card-head' }, h('h2', null, icon('grid', { size: 16 }), t('rc.title')), h('span', { class: 'muted' }, t('rc.help'))),
      calendarLegend(cal.counts),
      receiptCalendar(cal, { onOpen: openOrder, testId: 'team-calendar' }))];
  }

  async function load() {
    const data = await readTeamData();
    if (destroyed) return;
    local = data;
    render();
  }
  const onVdoc = () => render();
  const onFollowups = () => { if (tab !== 'calendar') render(); };
  ctx.vdoc?.addEventListener('change', onVdoc);
  ctx.ownerEvents?.addEventListener?.('change', onVdoc);
  followupEvents.addEventListener('change', onFollowups);
  ctx.onSessionChange = render;
  ctx.onOrdersChange = render;
  ctx.onLocalDataChange = load;
  render();
  load();
  loadFollowups().catch(() => {});
  return {
    destroy() {
      destroyed = true;
      ctx.onSessionChange = null;
      ctx.onOrdersChange = null;
      ctx.onLocalDataChange = null;
      ctx.vdoc?.removeEventListener('change', onVdoc);
      ctx.ownerEvents?.removeEventListener?.('change', onVdoc);
      followupEvents.removeEventListener('change', onFollowups);
    },
  };
}
