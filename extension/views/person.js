// A person's summary (1.66, #person?login=…; from the Team page): one page to print or save as PDF for a 1:1 — their
// open POs (to receive this month, in approval), the approvals waiting for them (VDoc), the user's follow-ups and notes on
// their POs. Reads only what PO Boost already holds; prints on one page where it can (styles/app.css "Team 1.66").
import { h, icon, keepFocus } from '../ui/dom.js';
import { dataWait } from '../ui/components.js';
import { connectBanner } from '../ui/connect-note.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import { hrefOf } from '../lib/features.js';
import { stageOf } from '../lib/stages.js';
import { userKey } from '../lib/cover.js';
import { sameUser } from '../lib/owner.js';
import { boardOf, approvalsOf, closingOf, personKey, nameKey, leftOf } from '../lib/team.js';
import { followupOf, lastChase } from '../lib/followups.js';
import { noteOf } from '../lib/po-notes.js';
import { validationDayOf } from '../lib/receipt-months.js';
import { displayMoney, displayDate, dateFormat, localeOf, todayIso } from '../lib/format.js';
import { scopeText } from '../ui/companies.js';
import { receiptDueOf, phaseText, monthName, dayMonth, whoText } from '../ui/lifecycle.js';
import { followupEvents, loadFollowups, followupsNow, chaseText } from '../ui/followups.js';
import { readTeamData, teamEntries, askVdocFor, timeLeftText } from './team.js';
import { entityLink } from '../ui/entity-link.js';
import { openPoDetails } from './po-details.js';

const TONES = Object.freeze({ due: 'warn', late: 'bad', missing: 'bad', done: 'ok', notRequired: 'muted', notStarted: 'muted', blocked: 'bad' });

export function renderPerson(ctx, root) {
  const service = ctx.service;
  const lang = getLanguage();
  const params = ctx.routeParams || new URLSearchParams();
  const login = userKey(params.get('login'));
  const asName = String(params.get('name') || '').trim().slice(0, 120);
  let local = null;
  let destroyed = false;
  let asked = '';
  const money = (n) => displayMoney(n, lang);
  const page = h('div', { class: 'person', 'data-testid': 'person' });
  root.append(page);
  const render = () => keepFocus(page, draw);
  const openOrder = (e) => openPoDetails(ctx, e.order, { sent: e.sent || null });
  const connected = () => service.state.status === 'connected';

  // Theirs: the POs they own (lib/owner.js); the approvals waiting for them: VDoc's name for them, or their code.
  const isThem = (owner) => !!login && sameUser(personKey(owner), login);
  const waitsForThem = (names, name) => (names || []).some((n) => (name && nameKey(n) === nameKey(name)) || (login && userKey(n) === login));

  function draw() {
    if (destroyed) return;
    // Nobody named (quick search, a bookmark): the way to the Team page, where each person's summary is.
    if (!login && !asName) {
      page.replaceChildren(h('div', { class: 'page-head' }, h('div', null, h('h1', null, t('nav.person')), h('p', null, t('ps.choose')))),
        h('a', { class: 'btn primary', href: hrefOf('team'), 'data-testid': 'person-back' }, icon('users', { size: 16 }), t('nav.team')));
      return;
    }
    const all = local ? teamEntries(ctx, local, { scope: 'all' }) : [];
    const theirs = all.filter((e) => isThem(e.owner));
    const name = theirs.find((e) => e.owner?.name && e.owner.name !== e.owner.login)?.owner.name || asName || theirs[0]?.owner?.name || login || '—';
    asked = askVdocFor(ctx, all, asked);
    const board = boardOf(theirs);
    const me = board.people[0] || null;
    const inApproval = theirs.filter((e) => e.life.phase === 'approval');
    const toApprove = approvalsOf(all.filter((e) => waitsForThem(e.life.who, asName || (name !== login ? name : '')))).flatMap((g) => g.pos)
      .filter((e, i, list) => list.findIndex((x) => x.order === e.order) === i);
    const follow = followupsNow();
    const followed = theirs.filter((e) => followupOf(follow, e.order));
    const notes = theirs.map((e) => ({ ...e, note: noteOf(ctx.poNotes, e.order) })).filter((e) => e.note);
    const today = todayIso();
    const closing = closingOf(today, { receiptDue: receiptDueOf(ctx.settings), validationDay: validationDayOf(ctx.settings) });
    const when = dateFormat(localeOf(lang), { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
    const print = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'person-print', onclick: () => window.print() }, icon('printer', { size: 16 }), t('ps.print'));
    const kpi = (id, n, label, cls = '') => h('div', { class: `team-kpi ${cls}`.trim(), 'data-testid': `person-kpi-${id}`, 'data-count': String(n) },
      h('span', { class: 'team-kpi-num' }, String(n)), h('span', { class: 'team-kpi-label' }, label));
    const section = (id, title, iconName, count, body) => h('section', { class: 'card person-section', 'data-testid': `person-${id}`, 'data-count': String(count) },
      h('h2', null, icon(iconName, { size: 16 }), title, h('span', { class: 'person-count' }, String(count))),
      count ? body : h('p', { class: 'muted person-none' }, t('ps.none')));
    const poCell = (e) => h('td', null, h('button', { type: 'button', class: 'link-btn', 'data-testid': 'person-po-open', onclick: () => openOrder(e) }, e.order.number),
      h('div', { class: 'sub person-desc' }, e.order.description || ''));
    const table = (testId, headers, rows) => h('table', { class: 'table person-table', 'data-testid': testId },
      h('thead', null, h('tr', null, ...headers.map(([label, cls]) => h('th', { class: cls || null }, label)))), h('tbody', null, ...rows));
    const status = !connected() && service.state.status !== 'connecting' ? [connectBanner(ctx, { prefix: 'person', signIn: 'tm.signIn' })]
      : !connected() || !local || service.receptionLoading ? [h('div', { class: 'card team-wait no-print' }, dataWait(t('tm.loading'), { testId: 'person-wait' }), h('span', null, t('tm.loading')))] : [];
    page.replaceChildren(
      h('div', { class: 'page-head person-head' },
        h('div', null, h('h1', { 'data-testid': 'person-name' }, t('ps.title', { name })),
          h('p', null, [when, service.scope ? scopeText(service.scope) : null, login && name !== login ? login : null].filter(Boolean).join(' · '))),
        h('div', { class: 'head-actions no-print' },
          h('a', { class: 'btn', href: hrefOf('team'), 'data-testid': 'person-back' }, icon('arrowLeft', { size: 16 }), t('ps.back')), print)),
      ...status,
      h('div', { class: 'team-kpis person-kpis', 'data-testid': 'person-kpis' },
        kpi('open', theirs.filter((e) => ['active', 'approval'].includes(stageOf(e.life))).length, t('ps.k.open')),
        kpi('todo', me?.todo || 0, t('ps.k.todo', { month: monthName(closing.month) }), me?.todo ? 'warn' : 'ok'),
        kpi('toApprove', toApprove.length, t('ps.k.toApprove'), toApprove.length ? 'warn' : ''),
        kpi('followups', followed.length, t('ps.k.followups'))),
      h('p', { class: 'person-closing muted' }, `${t('tm.closing', { month: monthName(closing.month) })} · ${t('tm.dueBy', { day: dayMonth(closing.dueBy) })} · ${timeLeftText(closing)}`),
      section('receive', t('ps.receive'), 'truck', me?.orders.length || 0, table('person-receive-table',
        [[t('rp.col.po')], [t('rp.col.supplier')], [t('tm.col.month')], [t('tm.col.left'), 'num']],
        (me?.orders || []).map((e) => h('tr', { 'data-po': e.order.number, 'data-kind': e.kind }, poCell(e),
          h('td', null, entityLink(ctx, { kind: 'supplier', code: e.order.supplierCode || e.order.supplierName, label: e.order.supplierName || e.order.supplierCode, company: e.order.company })),
          h('td', null, h('span', { class: `lc-chip ${TONES[e.kind] || 'muted'}` }, h('span', { class: 'lc-dot', 'aria-hidden': 'true' }), t(`tm.kind.${e.kind}`))),
          h('td', { class: 'num' }, money(leftOf(e.order))))))),
      section('approval', t('ps.inApproval'), 'clock', inApproval.length, table('person-approval-table',
        [[t('rp.col.po')], [t('ps.col.state')], [t('tm.col.amount'), 'num']],
        inApproval.map((e) => h('tr', { 'data-po': e.order.number }, poCell(e),
          h('td', null, phaseText(e.life), e.life.who?.length ? h('div', { class: 'sub' }, whoText(ctx, e.life.who)) : null),
          h('td', { class: 'num' }, money(e.order.amount)))))),
      section('approver', t('ps.toApprove'), 'zap', toApprove.length, table('person-approver-table',
        [[t('rp.col.po')], [t('tm.col.owner')], [t('tm.col.waiting'), 'num'], [t('tm.col.amount'), 'num']],
        toApprove.map((e) => h('tr', { 'data-po': e.order.number }, poCell(e), h('td', null, e.owner?.name || e.owner?.login || '—'),
          h('td', { class: 'num' }, e.days == null ? '—' : `${e.approx ? '≈ ' : ''}${tn('tm.days', e.days)}`), h('td', { class: 'num' }, money(e.order.amount)))))),
      section('followups', t('ps.followups'), 'send', followed.length, table('person-followups-table',
        [[t('rp.col.po')], [t('ps.col.chased')], [t('ps.col.next')]],
        followed.map((e) => {
          const f = followupOf(follow, e.order);
          return h('tr', { 'data-po': e.order.number }, poCell(e), h('td', null, chaseText(lastChase(f)) || '—'), h('td', null, f.next ? displayDate(f.next, lang) : '—'));
        }))),
      section('notes', t('ps.notes'), 'fileText', notes.length, h('ul', { class: 'person-notes', 'data-testid': 'person-notes-list' }, ...notes.map((e) => h('li', null,
        h('b', null, t('tl.poNumber', { po: e.order.number })), h('span', { class: 'muted' }, ` · ${e.order.description || ''}`),
        h('div', { class: 'person-note' }, e.note.text))))),
      h('p', { class: 'person-foot muted' }, t('ps.foot')));
  }

  async function load() {
    const data = await readTeamData();
    if (destroyed) return;
    local = data;
    render();
  }
  const onChange = () => render();
  ctx.vdoc?.addEventListener('change', onChange);
  ctx.noteEvents?.addEventListener('change', onChange);
  ctx.ownerEvents?.addEventListener?.('change', onChange);
  followupEvents.addEventListener('change', onChange);
  ctx.onSessionChange = render;
  ctx.onOrdersChange = render;
  ctx.onLocalDataChange = load;
  render();
  load();
  loadFollowups().then(render, () => {});
  return {
    destroy() {
      destroyed = true;
      ctx.onSessionChange = null;
      ctx.onOrdersChange = null;
      ctx.onLocalDataChange = null;
      ctx.vdoc?.removeEventListener('change', onChange);
      ctx.noteEvents?.removeEventListener('change', onChange);
      ctx.ownerEvents?.removeEventListener?.('change', onChange);
      followupEvents.removeEventListener('change', onChange);
    },
  };
}
