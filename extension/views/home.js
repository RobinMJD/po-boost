import { h, icon, keepFocus } from '../ui/dom.js';
import { partialBanner } from '../ui/list-reads.js';
import { autoReceived } from '../lib/auto-receipt.js';
import { busyClick, dataWait } from '../ui/components.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import * as store from '../lib/store.js';
import { GROUPS, visiblePages, hrefOf, isOn, viewOf, pageOn } from '../lib/features.js';
import { isEmptyDraft } from '../lib/model.js';
import { matchSentRecords, showOf } from '../lib/lifecycle.js';
import { lifeOf, receiptDueOf, monthName, dayMonth } from '../ui/lifecycle.js';
import { whatsNewSection } from '../ui/whats-new.js';
import { todayIso, dateFormat, numberFormat, localeOf, displayMoney } from '../lib/format.js';
import { addMonths, validationDate, validationDayOf, receiptDueDay, dayBefore } from '../lib/receipt-months.js';
import { insights, financeOf } from '../lib/insights.js';
import { budgetLinesOf, budgetAlerts } from '../lib/budgets.js';
import { stageOf } from '../lib/stages.js';
import { renewalsOf } from '../ui/renew.js';
import { coveringOf, ownOrCovered, withCovering } from '../lib/cover.js';
import { marksOf } from '../lib/marks.js';
import { roleOf, monitors, monitorFirst } from '../lib/roles.js';
import { monitorFigures, dormantOf } from '../lib/home.js';
import { ownerOf, ownersOf } from '../lib/owner.js';
import { followupsCard } from '../ui/followups.js';
import { savedViewsCard } from '../ui/saved-views.js';
import { shownLists, asOfMark } from '../ui/last-lists.js';

// Home: where the user's purchase orders stand (each count opens the list it counts), what PO Boost can do (each card
// opens its page) and what is new. Everything shown is already in this browser or in Talentia's lists: Home reads
// nothing more, except VDoc for the user's POs it follows (as My purchase orders does).
// By role (1.66, lib/roles.js): for a user who monitors, what they follow of everyone's POs too (lib/home.js), first or
// after their own; for one who creates and receives (the default), Home as it was.
export function renderHome(ctx, root) {
  const service = ctx.service;
  const lang = getLanguage();
  const role = roleOf(ctx.settings);
  let local = null;
  let destroyed = false;
  let seq = 0;

  const hour = new Date().getHours();
  const today = dateFormat(localeOf(lang), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
  const subtitle = h('p', { 'data-testid': 'home-date' });
  const standNote = h('div');
  const tiles = h('div', { class: 'home-tiles', 'data-testid': 'home-tiles' });
  const signInBtn = h('button', { type: 'button', class: 'btn primary sm', 'data-testid': 'home-signin', onclick: busyClick(() => ctx.signIn(), { quiet: true }) }, icon('login', { size: 14 }), t('s.signIn'));
  // What the user follows of everyone's (1.66): its cards and tiles, drawn with the rest (draw()).
  const monCards = h('div', { class: 'home-mon-grid', 'data-testid': 'home-mon-cards' });
  const monTiles = h('div', { class: 'home-tiles', 'data-testid': 'home-mon-tiles' });
  // Counted from the lists as last read until Talentia's are read (1.66, ui/last-lists.js): said "as of" their time.
  const ownAsOf = h('span', { class: 'home-as-of' });
  const monAsOf = h('span', { class: 'home-as-of' });
  const ownSection = h('section', { class: 'home-section', 'aria-labelledby': 'home-stand', 'data-testid': 'home-own' },
    h('div', { class: 'home-title' }, h('h2', { id: 'home-stand' }, t('hm.standTitle')), ownAsOf), standNote, tiles);
  const monitorSection = monitors(role) ? h('section', { class: 'home-section home-monitor', 'aria-labelledby': 'home-mon', 'data-testid': 'home-monitor' },
    h('div', { class: 'home-title' }, h('h2', { id: 'home-mon' }, t('hm.mon.title')), h('p', null, t('hm.mon.text')), monAsOf),
    monCards, monTiles) : null;
  // The pinned saved views, whatever the role (null: none pinned).
  const views = savedViewsCard(ctx);

  root.append(...[
    h('div', { class: 'page-head home-head', 'data-role': role },
      h('div', null, h('h1', null, t(hour < 12 ? 'hm.morning' : hour < 18 ? 'hm.afternoon' : 'hm.evening')), subtitle)),
    // "To check again today", for every role: it hides itself when there is none (or Team is off), and follows them.
    followupsCard(ctx, { open: (order) => ctx.navigate('orders', { stage: 'all', po: order.number, company: order.company }) }),
    monitorFirst(role) ? monitorSection : null,
    ownSection,
    monitorFirst(role) ? null : monitorSection,
    views ? h('div', { class: 'home-section', 'data-testid': 'home-views-section' }, views) : null,
    capabilities(),
    viewNote(),
    news()].filter(Boolean));

  // One count, opening the list it counts. `count` null: not known (not signed in, or the list still loading); `coming`:
  // it will be (1.49: a small turning icon where it will show).
  function tile({ id, iconName, count, label, sub, href, tone = '', coming = false }) {
    const known = count != null;
    return h('a', {
      class: `tile ${known && count > 0 ? tone : 'calm'}`.trim(), href, 'data-testid': `home-tile-${id}`, 'data-count': known ? String(count) : '',
      'aria-busy': known ? null : 'true',
    },
    h('span', { class: 'tile-icon' }, icon(iconName, { size: 18 })),
    h('span', { class: 'tile-num' }, known ? String(count) : coming ? dataWait(t('hm.counting'), { testId: 'home-tile-wait' }) : '—'),
    h('span', { class: 'tile-label' }, label),
    h('span', { class: 'tile-sub' }, sub));
  }

  // Budget lines at the alert level or over (Budgets, an optional feature): how many, the most used first.
  function budgetTile() {
    if (!isOn(ctx.settings, 'budgets') || !local.budgets) return null;
    const prefs = financeOf(ctx.settings);
    const today = todayIso();
    const facts = insights(local.ledger, { today, scope: 'all', period: 'all', fyStart: prefs.fyStart, company: ctx.scope() }).facts;
    const alerts = budgetAlerts(budgetLinesOf(local.budgets), facts, { fyStart: prefs.fyStart, today, alertPct: prefs.alertPct });
    if (!alerts.length) return null;
    const pct = numberFormat(localeOf(getLanguage()), { style: 'percent', maximumFractionDigits: 0 }).format(alerts[0].share);
    return tile({
      id: 'budgets', iconName: 'target', count: alerts.length, label: tn('hm.budgets', alerts.length), href: hrefOf('budgets'),
      sub: t('hm.budgetsSub', { name: alerts[0].line.name, pct }), tone: alerts.some((a) => a.level === 'over') ? 'bad' : 'warn',
    });
  }

  // Covering for colleagues: said, each one with a way to stop.
  function coverNote(covering) {
    return h('div', { class: 'banner info home-cover', 'data-testid': 'home-covering' }, icon('users'),
      h('div', { class: 'grow' }, tn('cv.home', covering.length, { names: covering.join(', ') })),
      h('div', { class: 'head-actions' }, ...covering.map((code) => h('button', {
        type: 'button', class: 'btn sm', 'data-testid': 'home-cover-stop', 'data-code': code, title: t('cv.stopTip', { name: code }),
        onclick: busyClick(async () => {
          await ctx.saveSettings({ covering: withCovering(ctx.settings, code, false) });
          render();
        }),
      }, icon('x', { size: 13 }), t('cv.stop', { name: code })))));
  }

  function draw() {
    if (destroyed || !local) return;
    const thisMonth = todayIso().slice(0, 7);
    const st = service.state.status;
    const connected = st === 'connected';
    // Talentia's lists as read live, else (at start, signed out, the approved POs still on their way) as last read (1.66).
    const shown = shownLists(ctx);
    const listed = connected || shown.keptAt != null;
    const company = connected ? service.scope : listed ? shown.company : '';
    subtitle.textContent = company ? `${today} · ${t('hm.company', { company })}` : today;
    const sentIds = new Set(local.history.map((e) => e.draftId));
    const drafts = Object.values(local.drafts).filter((d) => d && !isEmptyDraft(d) && !sentIds.has(d.id)).length;
    const toCheck = local.history.filter((e) => e?.phase === 'needs_attention').length;
    // The user's POs, those of the colleagues covered for, and those the user manages (lib/cover.js).
    const covering = coveringOf(ctx.settings);
    const mine = (o) => ownOrCovered(o, covering, local.marks);
    let approval = null;
    let you = null;
    let receive = null;
    // Yours with a receipt to do this month (nothing received yet this month, the period over, or last month's missing),
    // and, until finance validates last month's receipts, those missing last month.
    let due = 0;
    let dueTone = 'warn';
    let missing = 0;
    // Yours whose period ends soon (or almost all received), not renewed yet; the first to end.
    let renew = 0;
    let renewEnd = '';
    let figures = null;
    if (listed) {
      const orders = shown.orders;
      const { byOrder } = matchSentRecords(local.history, orders);
      const lives = orders.map((o) => {
        const life = lifeOf(ctx, { order: o, sent: byOrder.get(o) });
        return { o, life, show: showOf(life) };
      });
      approval = lives.filter(({ o, show }) => mine(o) && show.has('approval')).length;
      // Only VDoc says whose turn it is: not known until it answered.
      you = ctx.vdoc?.enabled && ctx.vdoc.state.status === 'ok' ? lives.filter(({ show }) => show.has('you')).length : null;
      const dues = lives.filter(({ o, show }) => mine(o) && show.has('due'));
      due = dues.length;
      // In the colour of the most pressing (1.57): green at the start of the month, then yellow, orange, red.
      dueTone = ['bad', 'warn', 'caution', 'ok'].find((tone) => dues.some(({ life }) => life.tone === tone)) || 'warn';
      missing = lives.filter(({ o, life }) => mine(o) && life.month === 'missing').length;
      const active = new Set(lives.filter(({ o, life }) => mine(o) && stageOf(life) === 'active').map(({ o }) => o));
      const renewals = [...renewalsOf(orders, {
        drafts: local.drafts, history: local.history, periods: local.periods, active: (o) => active.has(o), hidden: ctx.renewHidden, enabled: ctx.renewSuggested?.() !== false,
      }).values()];
      renew = renewals.length;
      renewEnd = renewals.map((r) => r.period.end).sort()[0] || '';
      const receiptsKnown = shown.keptAt != null || (!service.receptionLoading && (service.receptionListOk != null || service.state.receptions === false));
      receive = receiptsKnown ? orders.filter((o) => mine(o) && o.source === 'reception' && o.received < o.amount && !autoReceived(o)).length : null;
      // Everyone's, each PO under its owner (lib/owner.js), once the approved POs are there (1.66).
      if (monitors(role) && receiptsKnown) {
        const owners = ownersOf(ctx);
        figures = monitorFigures(lives.map(({ o, life }) => ({ order: o, life, owner: ownerOf(o, owners), approval: ctx.vdoc?.enabled ? ctx.vdoc.approval(o.number) : null })), {
          today: todayIso(), receiptDue: receiptDueOf(ctx.settings), validationDay: validationDayOf(ctx.settings),
        });
      }
      // VDoc asked as before: once connected.
      if (connected) askVdoc(orders);
    }
    // Counted from the lists as last read: said so, with their time.
    const asOf = () => (shown.keptAt != null ? [asOfMark(shown.keptAt, { testId: 'home-as-of' })] : []);
    ownAsOf.replaceChildren(...asOf());
    monAsOf.replaceChildren(...asOf());
    // A list read in part (1.79): said here too, with Read again.
    const partial = partialBanner(ctx, { testId: 'home-lists-partial' });
    standNote.replaceChildren(...(covering.length ? [coverNote(covering)] : []), ...(partial ? [partial] : []), ...(!connected && st !== 'connecting'
      ? [h('div', { class: 'banner info', 'data-testid': 'home-signed-out' }, icon('lock'), h('div', { class: 'grow' }, t('hm.signInToSee')),
        ['signed_out', 'expired', 'idle'].includes(st) && !ctx.signInFlow?.state ? signInBtn : null)]
      : []));
    // Counts Talentia's lists (or VDoc) will give: while connecting or reading them.
    const coming = connected || st === 'connecting';
    const vdocComing = coming && !!ctx.vdoc?.enabled && !['signed_out', 'unavailable', 'error'].includes(ctx.vdoc.state.status);
    tiles.replaceChildren(...[
      tile({ id: 'drafts', iconName: 'edit', count: drafts, label: t('hm.drafts'), sub: t('hm.draftsSub'), href: hrefOf('orders', { stage: 'drafts' }), tone: 'info' }),
      isOn(ctx.settings, 'approvals') ? tile({ id: 'you', iconName: 'zap', count: you, label: t('hm.you'), sub: t('hm.youSub'), href: hrefOf('orders', { stage: 'approval', filter: 'you' }), tone: 'you', coming: vdocComing }) : null,
      tile({ id: 'approval', iconName: 'clock', count: approval, label: t('hm.approval'), sub: t('hm.approvalSub'), href: hrefOf('orders', { stage: 'approval', filter: 'waiting' }), tone: 'info', coming }),
      tile({
        id: 'receive', iconName: 'truck', count: receive, label: t('hm.receive'), href: hrefOf('orders', { stage: 'active', filter: due ? 'due' : null }), tone: due ? dueTone : 'ok', coming,
        sub: due ? tn('hm.receiveDue', due, { month: monthName(thisMonth), end: dayMonth(receiptDueDay(thisMonth, receiptDueOf(ctx.settings))) }) : t('hm.receiveSub'),
      }),
      // A user who monitors sees them with what they follow (1.66).
      monitors(role) ? null : budgetTile(),
      missing ? tile({
        id: 'missing', iconName: 'alert', count: missing, label: tn('hm.missing', missing, { month: monthName(addMonths(thisMonth, -1)) }),
        // Due by the day before finance's (1.61): never read as that whole day.
        sub: (() => {
          const safe = dayBefore(validationDate(addMonths(thisMonth, -1), validationDayOf(ctx.settings)));
          return t(todayIso() > safe ? 'hm.missingSubLate' : 'hm.missingSub', { safe: dayMonth(safe) });
        })(), href: hrefOf('orders', { stage: 'active', filter: 'due' }), tone: 'bad',
      }) : null,
      renew ? tile({
        id: 'renew', iconName: 'calendar', count: renew, label: tn('hm.renew', renew), href: hrefOf('orders', { stage: 'active', filter: 'renew' }), tone: 'info',
        sub: renewEnd < todayIso() ? t('hm.renewEnded') : t('hm.renewSub', { end: dayMonth(renewEnd) }),
      }) : null,
      toCheck ? tile({ id: 'check', iconName: 'alert', count: toCheck, label: t('hm.check'), sub: t('hm.checkSub'), href: hrefOf('orders', { stage: 'approval', filter: 'attention' }), tone: 'warn' }) : null,
    ].filter(Boolean));
    if (monitorSection) drawMonitor(figures, { thisMonth, coming });
  }

  // ---------- what the user monitors (1.66)

  // The month's receipts across people (lib/team.js), the approvals waiting longest, then the dormant commitments and the
  // budget alerts. The Team page (when there is one) has them all.
  function drawMonitor(f, { thisMonth, coming }) {
    monCards.replaceChildren(...[teamCard(f, { thisMonth, coming }), isOn(ctx.settings, 'approvals') ? waitsCard(f, { coming }) : null].filter(Boolean));
    const more = [dormantTile(), budgetTile()].filter(Boolean);
    monTiles.replaceChildren(...more);
    monTiles.hidden = !more.length;
  }

  // A card's way to its list: the Team page's tab when there is one, else Purchase orders.
  function cardLink(testId, label, { tab = null, fallback }) {
    const href = pageOn(ctx.settings, 'team') ? hrefOf('team', tab ? { tab } : null) : fallback;
    return h('a', { class: 'btn sm ghost', href, 'data-testid': testId }, label, icon('arrowRight', { size: 14 }));
  }
  // Not known yet: on its way (a small turning icon), or the way to know it (signed out).
  const notYet = (coming, testId) => h('p', { class: 'help home-card-wait', 'data-testid': testId },
    ...(coming ? [dataWait(t('hm.counting'), { testId: 'home-mon-wait' }), ' ', t('hm.counting')] : [t('hm.mon.signIn')]));

  function teamCard(f, { thisMonth, coming }) {
    const head = h('div', { class: 'home-card-head' }, h('h3', null, icon('truck', { size: 16 }), t('hm.team.title', { month: monthName(thisMonth) })),
      cardLink('home-team-open', pageOn(ctx.settings, 'team') ? t('hm.team.open') : t('hm.team.orders'), { fallback: hrefOf('orders', { stage: 'active', filter: 'due' }) }));
    if (!f) return h('section', { class: 'card home-card', 'data-testid': 'home-team', 'aria-busy': coming ? 'true' : null }, head, notYet(coming, 'home-team-wait'));
    const { totals: c, month: m } = f;
    const pct = c.all ? Math.round((c.done / c.all) * 100) : 100;
    const when = m.daysLeft >= 1 ? tn('hm.team.left', m.daysLeft, { date: dayMonth(m.dueBy) }) : t('hm.team.over', { date: dayMonth(m.dueBy) });
    return h('section', { class: 'card home-card', 'data-testid': 'home-team', 'data-done': String(c.done), 'data-all': String(c.all), 'data-late': String(c.late) }, head,
      c.all ? h('div', { class: 'home-progress' },
        h('div', { class: 'home-progress-text' }, h('b', { 'data-testid': 'home-team-done' }, t('hm.team.done', { done: c.done, all: c.all })),
          h('span', { class: `sub${m.daysLeft < 1 ? ' bad' : ''}`, 'data-testid': 'home-team-left' }, when)),
        h('div', {
          class: 'home-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(c.all), 'aria-valuenow': String(c.done),
          'aria-label': t('hm.team.done', { done: c.done, all: c.all }),
        }, h('span', { style: { width: `${pct}%` } })))
        : h('p', { class: 'help', 'data-testid': 'home-team-none' }, icon('checkCircle', { size: 14, cls: 'ok' }), ' ', t('hm.team.none')),
      f.behind.length ? h('div', { class: 'home-people' },
        h('div', { class: 'home-card-sub' }, t('hm.team.behind')),
        h('ul', { 'data-testid': 'home-team-behind' }, ...f.behind.map((p) => h('li', { 'data-testid': 'home-behind', 'data-person': p.key, 'data-todo': String(p.todo) },
          pageOn(ctx.settings, 'person') && p.login
            ? h('a', { class: 'grow home-person', href: hrefOf('person', { login: p.login }), 'data-testid': 'home-behind-open' }, p.name || p.login)
            : h('span', { class: 'grow home-person' }, p.name || t('hm.team.nobody')),
          h('span', { class: `sub${p.late ? ' bad' : ''}` }, [tn('hm.team.todo', p.todo), p.late ? tn('hm.team.late', p.late) : ''].filter(Boolean).join(' · ')))))) : null);
  }

  function waitsCard(f, { coming }) {
    const head = h('div', { class: 'home-card-head' }, h('h3', null, icon('clock', { size: 16 }), t('hm.waits.title')),
      cardLink('home-waits-open', t('hm.waits.all'), { tab: 'approvals', fallback: hrefOf('orders', { stage: 'approval', filter: 'waiting' }) }));
    if (!f) return h('section', { class: 'card home-card', 'data-testid': 'home-waits', 'aria-busy': coming ? 'true' : null }, head, notYet(coming, 'home-waits-wait'));
    const days = (w) => (w.days == null ? '—' : w.days === 0 ? t('hm.waits.today') : `${w.approx ? '~' : ''}${tn('hm.waits.days', w.days)}`);
    return h('section', { class: 'card home-card', 'data-testid': 'home-waits', 'data-count': String(f.waiting) }, head,
      f.waits.length ? h('ul', { class: 'home-waits' }, ...f.waits.map((w) => h('li', { 'data-testid': 'home-wait', 'data-po': w.order.number, 'data-days': w.days == null ? '' : String(w.days) },
        h('a', { class: 'home-wait-po', href: hrefOf('orders', { stage: 'approval', po: w.order.number }) }, t('tl.poNumber', { po: w.order.number })),
        h('span', { class: 'grow home-wait-desc' }, h('span', { title: w.order.description || '' }, w.order.description || ''),
          h('span', { class: 'sub' }, w.approver ? t('hm.waits.who', { name: w.approver }) : t('hm.waits.unknown'))),
        h('span', { class: 'home-wait-days', 'data-tip': w.approx ? t('hm.waits.approxTip') : null }, days(w)))))
        : h('p', { class: 'help', 'data-testid': 'home-waits-none' }, icon('checkCircle', { size: 14, cls: 'ok' }), ' ', t('hm.waits.none')),
      f.waiting > f.waits.length ? h('div', { class: 'help' }, tn('hm.waits.more', f.waiting - f.waits.length)) : null);
  }

  // Dormant commitments (Finance → Overview, Reports), everyone's: how many, what they hold; the way to their report.
  let dormantKept = null;
  function dormantTile() {
    const finance = isOn(ctx.settings, 'reports') || isOn(ctx.settings, 'overview');
    if (!finance || !local.ledger) return null;
    const company = ctx.scope();
    const months = financeOf(ctx.settings).dormantMonths;
    if (dormantKept?.ledger !== local.ledger || dormantKept.company !== company || dormantKept.months !== months) {
      dormantKept = { ledger: local.ledger, company, months, value: dormantOf(local.ledger, { company, today: todayIso(), months }) };
    }
    const d = dormantKept.value;
    return tile({
      id: 'dormant', iconName: 'alert', count: d.count, label: tn('hm.dormant', d.count), tone: 'warn',
      href: isOn(ctx.settings, 'reports') ? hrefOf('reports', { report: 'dormant', scope: 'all' }) : hrefOf('overview', { scope: 'all' }),
      sub: d.count ? t('hm.dormantSub', { amount: displayMoney(d.amount, lang), n: d.months }) : t('hm.dormantNone', { n: d.months }),
    });
  }

  // VDoc says who each PO waits for: asked for the POs it follows (as in My purchase orders).
  let asked = '';
  function askVdoc(orders) {
    if (!ctx.vdoc?.enabled) return;
    const pos = orders.filter((o) => ownOrCovered(o, coveringOf(ctx.settings), local?.marks) && ['8', '2'].includes(String(o.status))).map((o) => o.number);
    const key = pos.join(',');
    if (key === asked) return;
    asked = key;
    if (pos.length) ctx.vdoc.refresh({ poNumbers: pos });
  }

  // Each page the menu shows, under its section: what it does, one click away.
  function capabilities() {
    const pages = visiblePages(ctx.settings).filter((p) => p.id !== 'home' && p.menu !== false);
    const sections = [...GROUPS.map((g) => [g, pages.filter((p) => p.group === g.id)]), [null, pages.filter((p) => !p.group)]].filter(([, list]) => list.length);
    return h('section', { class: 'home-section', 'aria-labelledby': 'home-can' },
      h('div', { class: 'home-title' }, h('h2', { id: 'home-can' }, t('hm.canTitle')), h('p', null, t('hm.canText'))),
      ...sections.map(([group, list]) => h('div', { class: 'cap-group', 'data-group': group?.id || 'other' },
        group ? h('h3', null, t(group.label)) : null,
        h('div', { class: 'cap-grid' }, ...list.map((p) => h('a', { class: 'card cap', href: hrefOf(p.id), 'data-testid': `home-cap-${p.id}` },
          h('span', { class: 'cap-icon' }, icon(p.icon, { size: 20 })),
          h('span', { class: 'cap-body' },
            h('span', { class: 'cap-title' }, t(p.label)),
            h('span', { class: 'cap-text' }, t(`hm.cap.${p.id}`))),
          h('span', { class: 'cap-go', 'aria-hidden': 'true' }, icon('arrowRight', { size: 16 }))))))));
  }

  // The simplified view says so, with the way to the rest.
  function viewNote() {
    if (viewOf(ctx.settings) !== 'simple') return null;
    return h('div', { class: 'banner info home-view', 'data-testid': 'home-view-note' }, icon('zap'),
      h('div', { class: 'grow' }, t('hm.simpleNote')),
      h('a', { class: 'btn sm', href: hrefOf('settings', { tab: 'features' }), 'data-testid': 'home-view-settings' }, icon('sliders', { size: 14 }), t('hm.simpleMore')));
  }

  // This version's changes, the earlier ones folded (ui/whats-new.js).
  function news() {
    return whatsNewSection(ctx.version, { testId: 'home-whats-new' });
  }

  async function load() {
    const my = ++seq;
    const budgetsOn = isOn(ctx.settings, 'budgets');
    // The ledger also for a user who monitors: the dormant commitments (1.66).
    const ledgerOn = budgetsOn || (monitors(role) && (isOn(ctx.settings, 'reports') || isOn(ctx.settings, 'overview')));
    const [drafts, history, ledger, budgets, periods, marks] = await Promise.all([store.get(store.KEYS.drafts, {}), store.get(store.KEYS.history, []),
      ledgerOn ? store.get(store.KEYS.ledger, null) : null, budgetsOn ? store.get(store.KEYS.budgets, null) : null, store.get(store.KEYS.periods, {}),
      store.get(store.KEYS.marks, null)]);
    if (my !== seq || destroyed) return;
    local = {
      drafts: drafts && typeof drafts === 'object' ? drafts : {}, history: Array.isArray(history) ? history : [], ledger, budgets, periods: periods && typeof periods === 'object' ? periods : {},
      marks: marksOf(marks),
    };
    render();
  }
  const render = () => keepFocus(root, draw);
  const onVdocChange = () => render();
  ctx.vdoc?.addEventListener('change', onVdocChange);
  ctx.onSessionChange = render;
  ctx.onOrdersChange = render;
  ctx.onLocalDataChange = load;
  ctx.onLedgerChange = load;
  load();
  return {
    destroy() {
      destroyed = true;
      ctx.onSessionChange = null;
      ctx.onOrdersChange = null;
      ctx.onLocalDataChange = null;
      ctx.onLedgerChange = null;
      ctx.vdoc?.removeEventListener('change', onVdocChange);
    },
  };
}
