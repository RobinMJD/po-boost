// Quick search (1.33): Ctrl+K (⌘K on a Mac) or the top bar's Search, from any page. One box finds actions (a new PO,
// the receipts to do, the approvals waiting for you), purchase orders (Talentia's lists and the closed ones PO Boost
// kept), suppliers and departments (1.66, each opening its page), drafts and pages; Enter opens the first, the arrow keys
// move. A PO opens on its page in Purchase orders, at its stage. It reads only what PO Boost already holds.
// lib/palette.js matches and ranks.
import { h, icon, clear } from './dom.js';
import { openModal } from './components.js';
import { t, tn, getLanguage, relativeTime } from '../lib/i18n.js';
import * as store from '../lib/store.js';
import { visiblePages, isOn } from '../lib/features.js';
import { matchSentRecords, showOf } from '../lib/lifecycle.js';
import { stageOf, closedEntries, orderFromLedger, closedKey, closedStateOf, closedEntryOf, closedParams } from '../lib/stages.js';
import { draftTotal, openDrafts } from '../lib/model.js';
import { displayMoney } from '../lib/format.js';
import { searchPalette } from '../lib/palette.js';
import { lifeOf, phaseText } from './lifecycle.js';
import { coveringOf, ownOrCovered } from '../lib/cover.js';
import { marksOf } from '../lib/marks.js';
import { orderKey } from '../lib/po-key.js';
import { entityFacts, suppliersOf, departmentsOf } from '../lib/entities.js';
import { entityOn } from './entity-link.js';
import { knownName } from '../lib/people.js';

let current = null;
let seq = 0;

// Everything the box can find, as lib/palette.js items, each with how it shows (`icon`, `sub`) and what it does (`run`).
async function itemsOf(ctx) {
  const lang = getLanguage();
  const service = ctx.service;
  // What was typed just before opening the box is found too.
  await ctx.flushDraft?.().catch(() => {});
  const [drafts, history, journals, ledger, marks] = await Promise.all([store.get(store.KEYS.drafts, {}), store.get(store.KEYS.history, []), store.get(store.KEYS.journals, {}),
    store.get(store.KEYS.ledger, null), store.get(store.KEYS.marks, null)]);
  const sends = Array.isArray(history) ? history : [];
  const connected = service.state.status === 'connected';
  const orders = connected ? service.orders || [] : [];
  const { byOrder } = matchSentRecords(sends, orders);
  const lives = orders.map((o) => {
    const sent = byOrder.get(o) || null;
    const life = lifeOf(ctx, { order: o, sent });
    return { o, life, show: showOf(life) };
  });
  const covering = coveringOf(ctx.settings);
  const managed = marksOf(marks);
  const mine = (o) => ownOrCovered(o, covering, managed);
  const items = [];
  const action = (key, iconName, label, run, text = '') => items.push({ kind: 'action', key, icon: iconName, label, text, idle: true, run });

  // Actions: what is waiting for the user first.
  if (['signed_out', 'expired'].includes(service.state.status)) action('signin', 'login', t('pal.act.signIn'), () => ctx.signIn());
  action('new', 'plus', t('nav.new'), () => ctx.navigate('new'), t('pal.act.newText'));
  const due = lives.filter(({ o, show }) => mine(o) && show.has('due')).length;
  if (due) action('due', 'truck', tn('pal.act.due', due), () => ctx.navigate('orders', { stage: 'active', filter: 'due' }), t('pal.act.dueText'));
  const you = isOn(ctx.settings, 'approvals') ? lives.filter(({ show }) => show.has('you')).length : 0;
  if (you) action('you', 'zap', tn('pal.act.you', you), () => ctx.navigate('orders', { stage: 'approval', filter: 'you' }), t('pal.act.youText'));
  // The Team page's boards (1.66), found by their names.
  if (isOn(ctx.settings, 'team')) {
    items.push({ kind: 'action', key: 'team-month', icon: 'calendar', label: t('pal.act.teamMonth'), text: t('pal.act.teamText'), run: () => ctx.navigate('team') });
    items.push({ kind: 'action', key: 'team-approvals', icon: 'clock', label: t('pal.act.teamApprovals'), text: t('pal.act.teamText'), run: () => ctx.navigate('team', { tab: 'approvals' }) });
  }

  // Purchase orders: Talentia's, then the closed ones PO Boost kept that its lists no longer show.
  const company = ctx.scope();
  for (const { o, life, show } of lives) {
    items.push({
      kind: 'po', key: `o:${orderKey(o)}`, icon: 'file', number: String(o.number), label: `${t('tl.poNumber', { po: o.number })} · ${o.description || ''}`,
      sub: [o.supplierName || o.supplierCode, displayMoney(o.amount, lang), phaseText(life)].filter(Boolean).join(' · '),
      text: [o.supplierName, o.supplierCode, o.createdBy, o.requester, knownName(o.requester), knownName(o.createdBy)].filter(Boolean).join(' '),
      idle: mine(o) && (show.has('due') || show.has('you')),
      run: () => ctx.navigate('orders', { stage: stageOf(life), po: o.number, company: o.company }),
    });
  }
  const listed = new Set(orders.map(orderKey));
  // Talentia's POs received in full and closed POs (1.52), once read.
  const closedListed = service.closedOrders?.company === service.scope ? service.closedOrders.orders : [];
  for (const o of closedListed) {
    const key = orderKey(o);
    if (listed.has(key)) continue;
    listed.add(key);
    items.push({
      kind: 'po', key: `c:${key}`, icon: 'checkCircle', number: String(o.number), label: `${t('tl.poNumber', { po: o.number })} · ${o.description || ''}`,
      sub: [o.supplierName || o.supplierCode, displayMoney(o.amount, lang), t(`lc.closed.${closedStateOf(closedEntryOf(o))}`, closedParams(o, (n) => displayMoney(n, lang)))].filter(Boolean).join(' · '),
      text: [o.supplierName, o.supplierCode, o.createdBy, o.requester, knownName(o.requester), knownName(o.createdBy)].filter(Boolean).join(' '),
      run: () => ctx.navigate('orders', { stage: 'closed', po: o.number, company: o.company }),
    });
  }
  for (const e of closedEntries(ledger, { company })) {
    if (listed.has(closedKey(e))) continue;
    const o = orderFromLedger(e);
    items.push({
      kind: 'po', key: `l:${closedKey(e)}`, icon: 'checkCircle', number: String(o.number), label: `${t('tl.poNumber', { po: o.number })} · ${o.description || ''}`,
      sub: [o.supplierName || o.supplierCode, displayMoney(o.amount, lang), t('or.stage.closed')].filter(Boolean).join(' · '),
      text: [o.supplierName, o.supplierCode].filter(Boolean).join(' '),
      run: () => ctx.navigate('orders', { stage: 'closed', po: o.number, company: o.company }),
    });
  }

  // Suppliers and departments (1.66), from every PO PO Boost kept: each opens its page.
  const known = entityOn(ctx, 'supplier') || entityOn(ctx, 'department') ? entityFacts(ledger, { company, scope: 'all' }) : [];
  const entity = (kind, iconName, e) => items.push({
    kind: 'entity', key: `${kind}:${e.company}|${e.code}`, icon: iconName, label: e.name,
    sub: [t(`ent.${kind}`), e.code !== e.name ? e.code : '', tn('ov.k.pos', e.count)].filter(Boolean).join(' · '),
    text: [e.code, t(`ent.${kind}`)].join(' '), run: () => ctx.navigate(kind, { code: e.code, company: e.companies.join(',') }),
  });
  if (entityOn(ctx, 'supplier')) for (const e of suppliersOf(known)) entity('supplier', 'truck', e);
  if (entityOn(ctx, 'department')) for (const e of departmentsOf(known)) entity('department', 'grid', e);
  // People (1.66): a requester of Talentia's lists found by name or login, opening their summary (Team).
  if (isOn(ctx.settings, 'team')) {
    const people = new Map();
    for (const o of orders) {
      const login = String(o.requester || '').trim();
      if (login && !people.has(login.toLowerCase())) people.set(login.toLowerCase(), { login, count: 0 });
      if (login) people.get(login.toLowerCase()).count += 1;
    }
    for (const { login, count } of people.values()) {
      items.push({
        kind: 'entity', key: `person:${login.toLowerCase()}`, icon: 'user', label: knownName(login) || login,
        sub: [t('pal.person'), knownName(login) ? login : '', tn('ov.k.pos', count)].filter(Boolean).join(' · '),
        text: [login, t('pal.person')].join(' '), run: () => ctx.navigate('person', { login }),
      });
    }
  }

  // Drafts not sent yet, latest first (lib/model.js openDrafts, as Home and Purchase orders count them).
  for (const d of openDrafts(drafts, history, journals)) {
    items.push({
      kind: 'draft', key: `d:${d.id}`, icon: 'edit', label: d.description?.trim() || t('or.untitled'),
      sub: [d.supplier?.label, displayMoney(draftTotal(d), lang), d.updatedAt ? relativeTime(d.updatedAt) : null].filter(Boolean).join(' · '),
      text: [d.supplier?.code, t('pal.draftWord')].join(' '),
      run: async () => {
        if (ctx.draft?.id !== d.id) await ctx.startNewDraft(d, { notifyKept: false });
        ctx.navigate('new');
      },
    });
  }

  // Pages, and each stage of Purchase orders.
  for (const p of visiblePages(ctx.settings)) {
    if (p.id === 'new' || p.entity) continue;
    items.push({ kind: 'page', key: `p:${p.id}`, icon: p.icon, label: t(p.label), idle: true, run: () => ctx.navigate(p.id) });
  }
  for (const stage of ['drafts', 'approval', 'active', 'closed']) {
    items.push({ kind: 'page', key: `s:${stage}`, icon: 'list', label: `${t('nav.orders')} · ${t(`or.stage.${stage}`)}`, run: () => ctx.navigate('orders', { stage }) });
  }
  return items;
}

// Opens the box (or brings back the one open).
export function openPalette(ctx) {
  if (current) {
    current.focus();
    return current;
  }
  const n = ++seq;
  const listId = `palette-list-${n}`;
  const input = h('input', {
    class: 'palette-input', type: 'text', role: 'combobox', autocomplete: 'off', spellcheck: 'false', 'aria-autocomplete': 'list', 'aria-expanded': 'true',
    'aria-controls': listId, 'aria-label': t('pal.label'), 'aria-describedby': `palette-keys-${n}`, placeholder: t('pal.ph'), 'data-testid': 'palette-input',
  });
  const list = h('div', { class: 'palette-list', id: listId, role: 'listbox', 'aria-label': t('pal.results'), 'data-testid': 'palette-list' });
  const live = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  const modal = openModal({
    title: t('pal.title'), testId: 'palette', size: 'palette',
    onClose: () => { current = null; },
  });
  modal.setContent(h('div', { class: 'palette' },
    h('div', { class: 'palette-search' }, icon('search', { size: 18 }), input),
    list,
    h('div', { class: 'palette-keys', id: `palette-keys-${n}` }, t('pal.keys')),
    live));

  let items = null;
  let options = [];
  let active = 0;

  function setActive(i, { scroll = true } = {}) {
    if (!options.length) {
      input.removeAttribute('aria-activedescendant');
      return;
    }
    active = (i + options.length) % options.length;
    options.forEach((o, j) => o.el.setAttribute('aria-selected', String(j === active)));
    input.setAttribute('aria-activedescendant', options[active].el.id);
    if (scroll) options[active].el.scrollIntoView({ block: 'nearest' });
  }

  function run(item) {
    modal.close();
    item.run();
  }

  function draw() {
    const q = input.value;
    if (!items) {
      clear(list).append(h('div', { class: 'palette-msg' }, h('span', { class: 'spinner' }), t('pal.loading')));
      return;
    }
    const groups = searchPalette(items, q);
    options = [];
    clear(list).append(...groups.map((g) => h('div', { role: 'group', class: 'palette-group', 'aria-labelledby': `palette-g-${n}-${g.kind}` },
      h('div', { class: 'palette-group-name', id: `palette-g-${n}-${g.kind}` }, t(`pal.group.${g.kind}`)),
      ...g.items.map((item) => {
        const i = options.length;
        const el = h('div', {
          role: 'option', id: `palette-${n}-${i}`, class: 'palette-opt', 'aria-selected': 'false', 'data-testid': 'palette-option', 'data-kind': item.kind, 'data-key': item.key,
          onmousedown: (e) => e.preventDefault(),
          onmousemove: () => { if (active !== i) setActive(i, { scroll: false }); },
          onclick: () => run(item),
        }, h('span', { class: 'palette-icon', 'aria-hidden': 'true' }, icon(item.icon || 'file', { size: 16 })),
        h('span', { class: 'palette-text' }, h('span', { class: 'palette-label' }, item.label), item.sub ? h('span', { class: 'palette-sub' }, item.sub) : null),
        h('span', { class: 'palette-go', 'aria-hidden': 'true' }, icon('arrowRight', { size: 14 })));
        options.push({ el, item });
        return el;
      }))));
    if (!options.length) list.append(h('div', { class: 'palette-msg', 'data-testid': 'palette-none' }, q.trim() ? t('pal.none', { q: q.trim() }) : t('pal.empty')));
    live.textContent = q.trim() ? tn('pal.count', options.length) : '';
    setActive(0);
  }

  input.addEventListener('input', () => draw());
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(active + (e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Home' && e.ctrlKey) {
      e.preventDefault();
      setActive(0);
    } else if (e.key === 'End' && e.ctrlKey) {
      e.preventDefault();
      setActive(options.length - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (options[active]) run(options[active].item);
    }
  });

  draw();
  itemsOf(ctx).then((found) => {
    if (!modal.open) return;
    items = found;
    draw();
  }, () => {
    items = [];
    draw();
  });
  current = { modal, focus: () => input.focus() };
  setTimeout(() => input.focus(), 0);
  return current;
}
