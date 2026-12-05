import { h, icon, keepFocus } from '../ui/dom.js';
import { busyClick, dataWait } from '../ui/components.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import * as store from '../lib/store.js';
import { GROUPS, visiblePages, hrefOf, isOn, viewOf } from '../lib/features.js';
import { isEmptyDraft } from '../lib/model.js';
import { matchSentRecords, showOf } from '../lib/lifecycle.js';
import { lifeOf, receiptDueOf } from '../ui/lifecycle.js';
import { whatsNewSection } from '../ui/whats-new.js';
import { todayIso } from '../lib/format.js';
import { addMonths, validationDate, validationDayOf, receiptDueDay, dayBefore } from '../lib/receipt-months.js';
import { insights, financeOf } from '../lib/insights.js';
import { budgetLinesOf, budgetAlerts } from '../lib/budgets.js';
import { stageOf } from '../lib/stages.js';
import { renewalsOf } from '../ui/renew.js';
import { coveringOf, ownOrCovered, withCovering } from '../lib/cover.js';
import { marksOf } from '../lib/marks.js';

// Home: where the user's purchase orders stand (each count opens the list it counts), what PO Boost can do (each card
// opens its page) and what is new. Everything shown is already in this browser or in Talentia's lists: Home reads
// nothing more, except VDoc for the user's POs it follows (as My purchase orders does).
export function renderHome(ctx, root) {
  const service = ctx.service;
  const lang = getLanguage();
  let local = null;
  let destroyed = false;
  let seq = 0;

  const hour = new Date().getHours();
  const today = new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
  const subtitle = h('p', { 'data-testid': 'home-date' });
  const standNote = h('div');
  const tiles = h('div', { class: 'home-tiles', 'data-testid': 'home-tiles' });
  const signInBtn = h('button', { type: 'button', class: 'btn primary sm', 'data-testid': 'home-signin', onclick: busyClick(() => ctx.signIn(), { quiet: true }) }, icon('login', { size: 14 }), t('s.signIn'));

  root.append(...[
    h('div', { class: 'page-head home-head' },
      h('div', null, h('h1', null, t(hour < 12 ? 'hm.morning' : hour < 18 ? 'hm.afternoon' : 'hm.evening')), subtitle)),
    h('section', { class: 'home-section', 'aria-labelledby': 'home-stand' },
      h('div', { class: 'home-title' }, h('h2', { id: 'home-stand' }, t('hm.standTitle'))), standNote, tiles),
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

  const locale = () => (getLanguage() === 'fr' ? 'fr-FR' : 'en-GB');
  const monthName = (ym) => new Intl.DateTimeFormat(locale(), { month: 'long' }).format(new Date(`${ym}-01T00:00:00`));
  const dayMonth = (iso) => new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short' }).format(new Date(`${iso}T00:00:00`));

  // Budget lines at the alert level or over (Budgets, an optional feature): how many, the most used first.
  function budgetTile() {
    if (!isOn(ctx.settings, 'budgets') || !local.budgets) return null;
    const prefs = financeOf(ctx.settings);
    const today = todayIso();
    const facts = insights(local.ledger, { today, scope: 'all', period: 'all', fyStart: prefs.fyStart, company: service.company || ctx.settings.company || '' }).facts;
    const alerts = budgetAlerts(budgetLinesOf(local.budgets), facts, { fyStart: prefs.fyStart, today, alertPct: prefs.alertPct });
    if (!alerts.length) return null;
    const pct = new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 0 }).format(alerts[0].share);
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
    subtitle.textContent = connected && service.company ? `${today} · ${t('hm.company', { company: service.company })}` : today;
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
    if (connected) {
      const orders = service.orders || [];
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
      const receiptsKnown = !service.receptionLoading && (service.receptionListOk != null || service.state.receptions === false);
      receive = receiptsKnown ? orders.filter((o) => mine(o) && o.source === 'reception' && o.received < o.amount).length : null;
      askVdoc(orders);
    }
    standNote.replaceChildren(...(covering.length ? [coverNote(covering)] : []), ...(!connected && st !== 'connecting'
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
      budgetTile(),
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
            h('span', { class: 'cap-title' }, t(p.label), p.soon ? h('span', { class: 'soon' }, t('nav.soon')) : null),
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
    const [drafts, history, ledger, budgets, periods, marks] = await Promise.all([store.get(store.KEYS.drafts, {}), store.get(store.KEYS.history, []),
      budgetsOn ? store.get(store.KEYS.ledger, null) : null, budgetsOn ? store.get(store.KEYS.budgets, null) : null, store.get(store.KEYS.periods, {}),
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
