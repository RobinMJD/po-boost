// The Attributes page (1.97, an optional feature): the facts about POs kept in their texts in Talentia, so that every
// PO Boost user sees them (lib/talentia/attributes.js).
//   - Attributes: the organization's, those the user added (added, changed and removed here), those found on POs.
//   - By value: one attribute's values with their POs, what they amount to and what is received; a click shows those POs in
//     Purchase orders. POs with no value and POs not read yet each have their own row: never confused.
//   - Suggestions: values found in the POs' descriptions, checked by the user in the review before anything is written.
//   - Missing values (1.100): the POs with no value for the attributes chosen, to fill in (ui/attribute-missing.js).
// Attributes are read PO by PO: the strip on top says how many are not read yet and reads them once the user agrees
// (ui/attribute-job.js). Importing them from a file: ui/attribute-import.js.
import { h, icon, keepFocus, debounce } from '../ui/dom.js';
import { pickList } from '../ui/list-field.js';
import { confirmDialog, toast } from '../ui/components.js';
import { exportButton } from '../ui/exports.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import * as store from '../lib/store.js';
import { displayMoney, displayNumber } from '../lib/format.js';
import { ledgerKey } from '../lib/ledger.js';
import { closedEntries, orderFromLedger, attributeColumn } from '../lib/stages.js';
import { cleanFilter } from '../lib/po-filters.js';
import { nameIn, suggestedValue, splitValues, sortValue, foldValue } from '../lib/attribute-defs.js';
import { marksOf, isFollowed, isManaged } from '../lib/marks.js';
import { coveringOf, coveredFor } from '../lib/cover.js';
import { remember, recall, forget } from '../lib/prefs-memory.js';
import { orderKey } from '../lib/po-key.js';
import { openFact } from '../ui/entity-drill.js';
import { attributeOf, attributeText, attributeNode, unknownAttribute, unreadAttributes } from '../ui/attributes-state.js';
import { openOwnAttribute, reviewChanges } from '../ui/attributes.js';
import { readAttributes } from '../ui/attribute-job.js';
import { importAttributes } from '../ui/attribute-import.js';
import { createMissingTab } from '../ui/attribute-missing.js';

const TABS = Object.freeze(['defs', 'groups', 'suggest', 'missing']);
const STATES = Object.freeze(['all', 'approval', 'active', 'closed']);
const SAMPLES = 3;
const num = (v) => Number(v) || 0;
const stageOfOrder = (o) => (o.source === 'entry' ? 'approval' : ['received', 'closed'].includes(o.source) || o.ledger ? 'closed' : 'active');

export function renderAttributes(ctx, root) {
  const { attributes } = ctx;
  const lang = () => getLanguage();
  let destroyed = false;
  let ledger = null;
  let marks = null;
  let tab = TABS.includes(sessionStorage.getItem('attributes.tab')) ? sessionStorage.getItem('attributes.tab') : 'defs';
  let scope = recall('attributes.scope') === 'all' ? 'all' : 'mine';
  let state = STATES.includes(recall('attributes.state')) ? recall('attributes.state') : 'all';
  let group = recall('attributes.group') || '';
  // The attributes whose suggestions are left out of the review.
  const without = new Set();
  // The changes waiting, shown or not: kept as the page is drawn again.
  let waitingOpen = false;
  const page = h('div', { class: 'at-page', 'data-testid': 'attributes' });
  root.append(page);
  const draw = () => { if (!destroyed) keepFocus(page, paint); };
  const redraw = debounce(draw, 120);

  // ---------------------------------------------------------------- the POs

  // Every PO once: Talentia's lists first, then those only the ledger still has.
  function everyOrder() {
    const out = new Map();
    for (const o of [...(ctx.service.orders || []), ...(ctx.service.closedOrders?.orders || [])]) if (o.number && !out.has(orderKey(o))) out.set(orderKey(o), o);
    for (const e of closedEntries(ledger, { company: ctx.service.scope })) if (!out.has(ledgerKey(e.company, e.number))) out.set(ledgerKey(e.company, e.number), orderFromLedger(e));
    return [...out.values()];
  }
  // Whose POs, as Purchase orders counts them.
  const mine = (o) => o.mine || isFollowed(marks, o) || !!coveredFor(o, coveringOf(ctx.settings)) || isManaged(marks, o);
  const chosen = (all) => all.filter((o) => (scope === 'all' || mine(o)) && (state === 'all' || stageOfOrder(o) === state));

  // ---------------------------------------------------------------- the page

  function paint() {
    const all = everyOrder();
    const orders = chosen(all);
    page.replaceChildren(...[head(all, orders), waitingNote(all), strip(all), tabBar(),
      h('div', { id: 'at-panel', role: 'tabpanel', 'aria-labelledby': `at-tab-${tab}` }, panel(all, orders))].filter(Boolean));
  }
  const missing = createMissingTab(ctx, { open: (o) => open(o), draw, controls });
  function panel(all, orders) {
    if (tab === 'defs') return defsCard(all);
    if (tab === 'groups') return groupsCard(orders);
    return tab === 'suggest' ? suggestCard(orders) : missing.card(orders, state);
  }
  function head(all, orders) {
    return h('div', { class: 'page-head' },
      h('div', { class: 'grow' }, h('h1', null, t('nav.attributes')), h('p', null, t('at.page.lead'))),
      h('div', { class: 'head-actions no-print' },
        h('button', { type: 'button', class: 'btn', id: 'at-import', 'data-testid': 'at-import', disabled: !attributes.defs.length, onclick: () => importAttributes(ctx, { orders: all, offered: orders, onDone: draw }) }, icon('upload', { size: 16 }), t('at.page.import')),
        h('button', { type: 'button', class: 'btn primary', id: 'at-add', 'data-testid': 'at-add', onclick: () => openOwnAttribute(ctx, null, { onDone: () => pick('defs') }) }, icon('plus', { size: 16 }), t('at.own.add'))));
  }
  // How far the attributes are read: always there, so nothing moves once they are.
  function strip(all) {
    const unread = unreadAttributes(all);
    const asked = all.filter((o) => o.source !== 'entry').length;
    const left = unread.read.length + unread.gone.length;
    return h('div', { class: `banner ${left ? 'info' : 'ok'}`, 'data-testid': 'at-read-state', 'data-left': String(unread.read.length) }, icon(left ? 'info' : 'checkCircle'),
      h('div', { class: 'grow' }, t('at.page.read', { done: displayNumber(asked - left, lang()), total: displayNumber(asked, lang()) }), unread.gone.length ? ` ${tn('at.read.gone', unread.gone.length)}` : ''),
      unread.read.length ? h('button', { type: 'button', class: 'btn sm', id: 'at-read-all', 'data-testid': 'at-read-all', onclick: () => readAttributes(ctx, unread) }, tn('at.page.readAll', unread.read.length)) : null);
  }
  // Changes not in Talentia yet, each PO a way to its page, where it can be tried again, answered or dropped.
  function waitingNote(all) {
    const keys = Object.keys(attributes.waiting);
    if (!keys.length) return null;
    const byKey = new Map(all.map((o) => [orderKey(o), o]));
    const bad = keys.some((k) => ['conflict', 'unknown', 'refused'].includes(attributes.waiting[k].state));
    return h('details', {
      class: `banner ${bad ? 'warn' : 'info'} at-waiting`, 'data-testid': 'at-waiting', open: waitingOpen,
      ontoggle: (e) => { waitingOpen = e.currentTarget.open; },
    }, h('summary', null, icon('clock'), ' ', tn('at.page.waiting', keys.length)),
      h('ul', { class: 'at-results' }, ...keys.map((k) => {
        const w = attributes.waiting[k];
        const o = byKey.get(k);
        const number = k.split('|')[1];
        return h('li', { 'data-po': number, 'data-state': w.state }, o ? h('button', { type: 'button', class: 'po-link', onclick: () => open(o) }, number) : h('b', null, number),
          h('span', { class: 'grow' }, Object.entries(w.changes).map(([key, c]) => `${nameIn({ key, name: c.name }, lang())}: ${c.value ? attributeText(key, c.value) || c.value : t('at.wait.removed')}`).join(' · ')),
          h('span', { class: 'muted' }, tn(`at.wait.${w.state}`, Object.keys(w.changes).length)));
      })));
  }
  const open = (o) => openFact(ctx, { number: String(o.number), company: o.company, state: stageOfOrder(o) === 'closed' ? 'completed' : stageOfOrder(o) === 'approval' ? 'approval' : 'open' }, ledger);
  function pick(next) {
    tab = next;
    sessionStorage.setItem('attributes.tab', next);
    draw();
  }
  function tabBar() {
    const go = (e, i) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      pick(TABS[(i + step + TABS.length) % TABS.length]);
      page.querySelector(`#at-tab-${tab}`)?.focus();
    };
    return h('div', { class: 'tabs', role: 'tablist', 'aria-label': t('nav.attributes') }, ...TABS.map((id, i) => h('button', {
      type: 'button', role: 'tab', id: `at-tab-${id}`, 'data-testid': `at-tab-${id}`, 'aria-controls': 'at-panel', 'aria-selected': String(tab === id), tabindex: tab === id ? '0' : '-1',
      onclick: () => pick(id), onkeydown: (e) => go(e, i),
    }, t(`at.tab.${id}`))));
  }
  // Whose POs and which, for the values and the suggestions.
  function controls(...more) {
    const set = (key, value) => { remember(`attributes.${key}`, value); draw(); };
    return h('div', { class: 'at-controls no-print' }, ...more,
      h('div', { class: 'seg', role: 'group', 'aria-label': t('ov.scope'), 'data-testid': 'at-scope' }, ...['mine', 'all'].map((id) => h('button', {
        type: 'button', id: `at-scope-${id}`, 'data-testid': `at-scope-${id}`, 'aria-pressed': String(scope === id), onclick: () => { scope = id; set('scope', id); },
      }, t(`ov.scope.${id}`)))),
      pickList({
        id: 'at-state', testId: 'at-state', label: t('at.page.state'), value: state, onChange: (v) => { state = v; set('state', v); },
        options: STATES.map((id) => ({ value: id, label: t(id === 'all' ? 'at.page.everyState' : `or.stage.${id}`) })),
      }).el);
  }

  // ---------------------------------------------------------------- the attributes

  function defsCard(all) {
    const counts = new Map();
    for (const o of all) for (const d of attributes.defs) if (attributeOf(o, d.key).value) counts.set(d.key, (counts.get(d.key) || 0) + 1);
    const row = (d) => {
      const n = counts.get(d.key) || 0;
      const values = d.kind === 'list' ? d.values.map((v) => v[lang() === 'fr' ? 'fr' : 'en'] || v.value) : [];
      return h('tr', { 'data-key': d.key, 'data-source': d.source, 'data-testid': 'at-def' },
        h('td', null, h('b', null, nameIn(d, lang())), d.help?.[lang()] ? h('div', { class: 'sub' }, d.help[lang()]) : null),
        h('td', null, t(`at.kind.${d.kind}`), d.multiple ? h('div', { class: 'sub' }, t('at.def.multiple')) : null),
        h('td', { class: 'at-def-values' }, values.length ? `${values.slice(0, 6).join(', ')}${values.length > 6 ? ` ${tn('at.def.more', values.length - 6)}` : ''}` : h('span', { class: 'muted' }, '—')),
        h('td', null, h('span', { class: 'pill' }, t(`at.source.${d.source}`))),
        h('td', { class: 'num' }, n ? h('button', { type: 'button', class: 'link-btn', 'data-testid': 'at-def-pos', onclick: () => { group = d.key; scope = 'all'; state = 'all'; pick('groups'); } }, displayNumber(n, lang())) : '0'),
        h('td', { class: 'at-def-do' }, ...(d.source === 'own' ? [
          h('button', { type: 'button', class: 'btn ghost sm', 'data-testid': 'at-def-edit', 'aria-label': t('at.def.edit', { name: nameIn(d, lang()) }), title: t('at.def.edit', { name: nameIn(d, lang()) }), onclick: () => openOwnAttribute(ctx, d, { onDone: draw }) }, icon('edit', { size: 15 })),
          h('button', { type: 'button', class: 'btn ghost sm', 'data-testid': 'at-def-remove', 'aria-label': t('at.def.remove', { name: nameIn(d, lang()) }), title: t('at.def.remove', { name: nameIn(d, lang()) }), onclick: () => removeOwn(d, n) }, icon('trash', { size: 15 })),
        ] : [])));
    };
    const budget = ctx.budgets?.active ? h('tr', { 'data-key': 'budget', 'data-source': 'budgets' }, h('td', null, h('b', null, t('at.budget')), h('div', { class: 'sub' }, t('at.def.budget'))), h('td', null, t('at.kind.list')), h('td', null, h('span', { class: 'muted' }, '—')),
      h('td', null, h('span', { class: 'pill' }, t('nav.budgets'))), h('td', { class: 'num' }, displayNumber(all.filter((o) => ctx.budgets.idsOf(o)?.length).length, lang())),
      h('td', { class: 'at-def-do' }, h('button', { type: 'button', class: 'link-btn', 'data-testid': 'at-def-budget', onclick: () => ctx.navigate('budgets') }, t('at.def.open')))) : null;
    return h('section', { class: 'list-card' },
      attributes.defs.length || budget ? h('div', { class: 'table-scroll' }, h('table', { class: 'table', 'data-testid': 'at-defs' },
        h('thead', null, h('tr', null, ...['name', 'kind', 'values', 'source'].map((c) => h('th', null, t(`at.def.${c}`))), h('th', { class: 'num' }, t('at.def.pos')), h('th', null, h('span', { class: 'sr-only' }, t('at.def.actions'))))),
        h('tbody', null, ...attributes.defs.map(row), budget)))
        : h('div', { class: 'empty', 'data-testid': 'at-defs-none' }, icon('tag', { size: 28 }), h('p', null, t('at.def.none'))),
      h('p', { class: 'foot-note' }, t('at.def.note')));
  }
  async function removeOwn(d, n) {
    if (!(await confirmDialog({ title: t('at.def.remove', { name: nameIn(d, lang()) }), text: n ? tn('at.def.removeUsed', n) : t('at.def.removeText'), confirmLabel: t('at.def.removeDo'), danger: true }))) return;
    await attributes.removeOwn(d.key);
    toast(t('at.def.removed'));
  }

  // ---------------------------------------------------------------- the POs by value

  // { rows: [{ value, label, orders }], none, unread, unverified }: a PO with several values is under each of them.
  function groupsOf(def, orders) {
    const by = new Map();
    const none = [];
    const unread = [];
    const unverified = [];
    for (const o of orders) {
      const x = attributeOf(o, def.key);
      if (unknownAttribute(x)) { (x.state === 'unverified' ? unverified : unread).push(o); continue; }
      if (!x.value) { none.push(o); continue; }
      for (const v of def.kind === 'list' ? splitValues(x.value) : [x.value]) {
        const k = def.kind === 'list' ? foldValue(v) : v;
        if (!by.has(k)) by.set(k, { value: v, label: attributeText(def.key, v), orders: [] });
        by.get(k).orders.push(o);
      }
    }
    const order = (a, b) => {
      const [x, y] = [sortValue(def.kind, a.value), sortValue(def.kind, b.value)];
      return typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), lang(), { numeric: true, sensitivity: 'base' });
    };
    return { rows: [...by.values()].sort(order), none, unread, unverified };
  }
  const amountsOf = (list) => ({ amount: list.reduce((n, o) => n + num(o.amount), 0), received: list.reduce((n, o) => n + num(o.received), 0) });
  const groupDef = () => attributes.defs.find((d) => d.key === group) || attributes.defs[0] || null;
  // The filter that shows a group's POs in Purchase orders.
  function filterFor(def, what) {
    const field = attributeColumn(def.key);
    if (what.op) return cleanFilter({ field, kind: def.kind, op: what.op });
    const { value } = what;
    if (def.kind === 'number') return cleanFilter({ field, kind: def.kind, op: 'between', min: Number(value), max: Number(value) });
    if (def.kind === 'date') return cleanFilter({ field, kind: def.kind, op: 'between', from: value, to: value });
    if (def.kind === 'text') return cleanFilter({ field, kind: def.kind, op: 'is', text: value });
    return cleanFilter({ field, kind: def.kind, op: 'in', values: [value] });
  }
  function show(def, what) {
    const filter = filterFor(def, what);
    if (!filter) return;
    sessionStorage.setItem('orders.advanced', JSON.stringify([filter]));
    remember('orders.scope', scope);
    forget('orders.period', 'orders.company');
    ctx.navigate('orders', { stage: state });
  }
  function groupsCard(orders) {
    const def = groupDef();
    if (!def) return h('div', { class: 'empty' }, h('p', null, t('at.def.none')));
    const g = groupsOf(def, orders);
    const line = (cls, label, list, what, cell = label) => {
      const { amount, received } = amountsOf(list);
      return h('tr', { class: cls, 'data-testid': 'at-group', 'data-value': what.op || what.value },
        h('td', null, cell), h('td', { class: 'num' }, list.length ? h('button', { type: 'button', class: 'link-btn', 'data-testid': 'at-group-show', 'aria-label': t('at.group.show', { value: label }), onclick: () => show(def, what) }, displayNumber(list.length, lang())) : '0'),
        ...[amount, received, Math.max(0, amount - received)].map((v) => h('td', { class: 'num' }, displayMoney(v, lang()))));
    };
    const exported = async () => ({
      name: t('at.group.file', { name: nameIn(def, lang()) }),
      tables: [{
        name: nameIn(def, lang()).slice(0, 31), columns: [{ header: nameIn(def, lang()), type: def.kind === 'period' ? 'period' : 'text', width: 32 }, { header: t('at.def.pos'), type: 'number' }, ...['amount', 'received', 'remaining'].map((c) => ({ header: t(`or.col.${c}`), type: 'money' }))],
        rows: [...g.rows.map((r) => [def.kind === 'period' ? r.value : r.label, r.orders]), [t('at.group.none'), g.none], [t('at.state.unread'), g.unread], [t('at.state.unverified'), g.unverified]].filter(([, list]) => list.length).map(([label, list]) => {
          const { amount, received } = amountsOf(list);
          return [label, list.length, amount, received, Math.max(0, amount - received)];
        }),
      }],
    });
    return h('section', { class: 'list-card' },
      controls(h('label', { class: 'at-group-by' }, h('span', null, t('at.group.by')), pickList({
        id: 'at-group-by', testId: 'at-group-by', value: def.key, onChange: (v) => { group = v; remember('attributes.group', v); draw(); },
        options: attributes.defs.map((d) => ({ value: d.key, label: nameIn(d, lang()), hint: t(`at.kind.${d.kind}`) })),
      }).el), exportButton(ctx, { build: exported, testId: 'at-group-export' })),
      g.unread.length ? h('div', { class: 'banner info', 'data-testid': 'at-group-unread' }, icon('info'), h('div', { class: 'grow' }, tn('at.group.unread', g.unread.length))) : null,
      h('div', { class: 'table-scroll' }, h('table', { class: 'table', 'data-testid': 'at-groups' },
        h('thead', null, h('tr', null, h('th', null, nameIn(def, lang())), ...['at.def.pos', 'or.col.amount', 'or.col.received', 'or.col.remaining'].map((k) => h('th', { class: 'num' }, t(k))))),
        h('tbody', null, ...g.rows.map((r) => line(null, r.label, r.orders, { value: r.value }, attributeNode(def.key, r.value))),
          g.none.length ? line('at-quiet', t('at.group.none'), g.none, { op: 'empty' }) : null, g.unread.length ? line('at-quiet', t('at.state.unread'), g.unread, { op: 'unread' }) : null,
          g.unverified.length ? line('at-quiet', t('at.state.unverified'), g.unverified, { op: 'unverified' }) : null))),
      h('p', { class: 'foot-note' }, def.multiple ? `${t('at.group.several')} ` : '', t('at.group.note')));
  }

  // ---------------------------------------------------------------- values found in the descriptions

  // By attribute: what the descriptions of the POs that have no value say of it. One not read yet is offered too: what
  // Talentia holds is checked when written, and a value found there stays.
  function suggestions(orders) {
    return attributes.defs.filter((d) => d.suggest).map((def) => {
      const rows = [];
      for (const order of orders) {
        if (!order.description) continue;
        const x = attributeOf(order, def.key);
        if (x.value || x.state === 'unverified') continue;
        const got = suggestedValue(def, order.description, { year: Number(String(order.date || '').slice(0, 4)) || new Date().getFullYear() });
        if (got) rows.push({ order, key: def.key, value: got.value, because: got.because });
      }
      return { def, rows };
    });
  }
  function suggestCard(orders) {
    // Those only the ledger has cannot be written to.
    const list = suggestions(orders.filter((o) => o.id));
    const taken = list.filter((x) => x.rows.length && !without.has(x.def.key));
    const rows = taken.flatMap((x) => x.rows);
    const pos = new Set(rows.map((r) => orderKey(r.order))).size;
    return h('section', { class: 'list-card' }, controls(),
      h('p', { class: 'at-lead' }, t('at.suggest.text')),
      list.length ? h('div', { class: 'table-scroll' }, h('table', { class: 'table', 'data-testid': 'at-suggestions' },
        h('thead', null, h('tr', null, h('th', { class: 'sel' }, h('span', { class: 'sr-only' }, t('at.suggest.use'))), h('th', null, t('at.review.attribute')), h('th', { class: 'num' }, t('at.suggest.found')), h('th', null, t('at.suggest.examples')))),
        h('tbody', null, ...list.map(({ def, rows: found }) => h('tr', { 'data-key': def.key, 'data-found': String(found.length), class: found.length ? null : 'at-quiet' },
          h('td', { class: 'sel' }, h('input', { type: 'checkbox', id: `at-suggest-${def.key}`, checked: found.length > 0 && !without.has(def.key), disabled: !found.length, 'data-testid': 'at-suggest-use', 'aria-label': t('at.suggest.useOne', { name: nameIn(def, lang()) }), onchange: (e) => { if (e.target.checked) without.delete(def.key); else without.add(def.key); draw(); } })),
          h('td', null, h('b', null, nameIn(def, lang()))), h('td', { class: 'num' }, displayNumber(found.length, lang())),
          h('td', null, ...found.slice(0, SAMPLES).map((r) => h('div', { class: 'at-sample' }, h('b', null, attributeNode(def.key, r.value)), ' ', h('span', { class: 'muted' }, `${r.order.number} · ${r.order.description}`)))))))))
        : h('div', { class: 'empty' }, h('p', null, t('at.suggest.noRules'))),
      h('div', { class: 'at-foot' }, h('span', { class: 'muted grow' }, t('at.suggest.note')),
        h('button', { type: 'button', class: 'btn primary', id: 'at-suggest-review', 'data-testid': 'at-suggest-review', disabled: !rows.length, onclick: () => reviewChanges(ctx, { title: t('at.suggest.review'), intro: t('at.suggest.intro'), rows, keep: true, ask: false, onDone: draw }) },
          rows.length ? tn('at.suggest.check', pos) : t('at.suggest.none'))));
  }

  // ---------------------------------------------------------------- what changes it

  async function load() {
    const [kept, marked] = await Promise.all([store.get(store.KEYS.ledger, null), store.get(store.KEYS.marks, null)]);
    if (destroyed) return;
    ledger = kept;
    marks = marksOf(marked);
    draw();
  }
  ctx.onLedgerChange = load;
  ctx.onOrdersChange = redraw;
  ctx.onSessionChange = redraw;
  const onAttributes = (e) => { if (!e.detail?.same) redraw(); };
  ctx.attributeEvents.addEventListener('change', onAttributes);
  ctx.budgets?.addEventListener('change', redraw);
  load();
  return {
    destroy() {
      destroyed = true;
      ctx.attributeEvents.removeEventListener('change', onAttributes);
      ctx.budgets?.removeEventListener('change', redraw);
      ctx.onLedgerChange = null;
      ctx.onOrdersChange = null;
      ctx.onSessionChange = null;
    },
  };
}
