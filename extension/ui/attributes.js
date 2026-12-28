// The attributes of POs (1.97, lib/talentia/attributes.js) as the user sees and changes them: a field for each kind, one
// PO's (its page's tab and the dialog that changes them), the same for several POs at once, the review every change of
// several POs goes through before anything is written (tagging, import, suggestions), the question asked when someone
// changed the same attribute meanwhile, and the user's own attributes.
import { h, icon, debounce } from './dom.js';
import { openModal, confirmDialog, toast, busyClick, dataWait } from './components.js';
import { t, tn, getLanguage, errorText } from '../lib/i18n.js';
import { ATTRIBUTE_KINDS, ATTRIBUTE_LIMITS, nameIn, valueFor, shownValue, splitValues, joinValues, foldValue, periodRangeOf, periodText, periodLine, ownAttribute, personValue } from '../lib/attribute-defs.js';
import { canHoldOwnerText } from '../lib/owner.js';
import { displayDateTime } from '../lib/format.js';
import { orderKey } from '../lib/po-key.js';
import { colleaguesOf } from '../lib/cover.js';
import { personName } from './people.js';
import { valueNode } from './period.js';
import { attributeOf, attributeDef, attributeLabel, attributeNode, unknownAttribute, unknownText, unreadAttributes } from './attributes-state.js';
import { budgetIdsOf, budgetNameOf } from './budgets-state.js';
import { openBudgetLink, linkItemOf } from './budget-link.js';
import { readAttributes, writeAttributes, jobBusy, outcomeOf, paceOf, minutesText } from './attribute-job.js';

const ROWS_SHOWN = 200;
let seq = 0;

export const problemText = (p) => t(`at.v.${p.problem}`, p.params || {});
const changeOf = (def, value) => ({ kind: def.kind, name: { ...def.name }, value });

// ---------------------------------------------------------------- a field for each kind

// `def`'s field, holding `value`: { el, input (what takes the focus), read() → { value } | { problem, params } }.
// `onInput()` as the user changes it.
export function attributeField(ctx, def, value = '', { onInput = () => {} } = {}) {
  const id = `at-f-${++seq}`;
  const lang = getLanguage();
  const testId = `at-field-${def.key}`;
  const attrs = { id, class: 'input', 'data-testid': testId, 'aria-label': nameIn(def, lang) };
  const plain = (props) => {
    const input = h('input', { ...attrs, autocomplete: 'off', value, oninput: onInput, ...props });
    return { el: input, input, read: () => valueFor(def, input.value) };
  };
  const options = (values) => values.map((v) => ({ value: v.value, label: v[lang === 'fr' ? 'fr' : 'en'] || v.value }));
  const suggestions = (items) => h('datalist', { id: `${id}-l` }, ...items.map((x) => h('option', { value: x })));

  if (def.kind === 'yesno') {
    const input = h('select', { ...attrs, onchange: onInput }, h('option', { value: '' }, t('at.f.none')), h('option', { value: 'yes' }, t('rp.yes')), h('option', { value: 'no' }, t('rp.no')));
    input.value = value;
    return { el: input, input, read: () => ({ value: input.value }) };
  }
  if (def.kind === 'date') return plain({ type: 'date' });
  if (def.kind === 'number') return plain({ inputmode: 'decimal' });
  if (def.kind === 'text') return plain({ maxlength: String(ATTRIBUTE_LIMITS.text) });
  if (def.kind === 'person') {
    const people = peopleOffered(ctx);
    const field = plain({ list: `${id}-l`, maxlength: String(ATTRIBUTE_LIMITS.text), placeholder: t('at.f.person') });
    return { ...field, el: h('div', null, field.input, suggestions(people)) };
  }
  if (def.kind === 'period') {
    const range = periodRangeOf(value);
    const said = h('span', { class: 'at-period-said', 'data-testid': `${testId}-said`, 'aria-live': 'polite' });
    const month = (part, v) => h('input', { type: 'month', class: 'input', value: v || '', 'aria-label': `${nameIn(def, lang)}: ${t(`at.f.${part}`)}`, 'data-testid': `${testId}-${part}`, oninput: () => { say(); onInput(); } });
    const from = month('from', range?.from);
    const to = month('to', range?.to);
    from.id = id;
    const read = () => {
      if (!from.value && !to.value) return { value: '' };
      const text = periodText(from.value || to.value, to.value || from.value);
      return text ? { value: text } : { problem: 'period' };
    };
    const say = () => { const r = read(); said.textContent = r.value ? `= ${periodLine(r.value, lang)}` : r.problem ? t('at.v.periodOrder') : ''; };
    say();
    return { el: h('div', { class: 'at-period' }, h('span', { class: 'muted' }, t('at.f.from')), from, h('span', { class: 'muted' }, t('at.f.to')), to, said), input: from, read };
  }
  // A list: one value, or several as chips with a way to add one; typed in freely where the attribute takes other values.
  const known = options(def.values || []);
  const labelOf = (v) => known.find((x) => foldValue(x.value) === foldValue(v))?.label || v;
  if (!def.multiple) {
    if (known.length && !def.allowOther) {
      const other = value && !known.some((x) => foldValue(x.value) === foldValue(value));
      const input = h('select', { ...attrs, onchange: onInput }, h('option', { value: '' }, t('at.f.none')),
        ...known.map((x) => h('option', { value: x.value }, x.label)), other ? h('option', { value }, t('at.f.offList', { value })) : null);
      input.value = other ? value : known.find((x) => foldValue(x.value) === foldValue(value))?.value || '';
      return { el: input, input, read: () => ({ value: input.value }) };
    }
    const field = plain({ list: `${id}-l`, maxlength: String(ATTRIBUTE_LIMITS.value), value: value ? labelOf(value) : '', placeholder: t('at.f.pickOrType') });
    return { ...field, el: h('div', null, field.input, suggestions(known.map((x) => x.label))) };
  }
  let chosen = splitValues(value);
  const chips = h('div', { class: 'at-chips', 'data-testid': `${testId}-chips` });
  const add = (raw) => {
    const v = String(raw || '').trim();
    if (!v) return true;
    // A value kept although it is no longer in the list stays: only what is added is checked.
    const r = valueFor(def, v);
    if (r.problem) return r;
    for (const x of splitValues(r.value)) if (!chosen.some((c) => foldValue(c) === foldValue(x))) chosen.push(x);
    draw();
    onInput();
    return true;
  };
  const input = known.length && !def.allowOther
    ? h('select', { ...attrs, onchange: () => { add(input.value); input.value = ''; } })
    : h('input', {
      ...attrs, list: `${id}-l`, autocomplete: 'off', placeholder: t('at.f.addValue'),
      onkeydown: (e) => { if (e.key === 'Enter' && input.value.trim()) { e.preventDefault(); if (add(input.value) === true) input.value = ''; } },
      onchange: () => { if (add(input.value) === true) input.value = ''; },
      oninput: onInput,
    });
  const draw = () => {
    chips.replaceChildren(...chosen.map((v) => h('span', { class: 'chip', 'data-value': v }, labelOf(v),
      h('button', { type: 'button', class: 'at-chip-x', title: t('at.f.remove', { value: labelOf(v) }), 'aria-label': t('at.f.remove', { value: labelOf(v) }), onclick: () => { chosen = chosen.filter((x) => x !== v); draw(); onInput(); input.focus(); } }, icon('x', { size: 11 })))));
    chips.hidden = !chosen.length;
    if (input.tagName === 'SELECT') input.replaceChildren(h('option', { value: '' }, t('at.f.addValue')), ...known.filter((x) => !chosen.includes(x.value)).map((x) => h('option', { value: x.value }, x.label)));
  };
  draw();
  return {
    el: h('div', { class: 'at-multi' }, chips, input, input.tagName === 'SELECT' ? null : suggestions(known.map((x) => x.label))), input,
    read: () => {
      // What is typed and not added yet counts too.
      const typed = input.tagName === 'SELECT' ? '' : input.value.trim();
      const more = typed ? valueFor(def, typed) : { value: '' };
      if (more.problem) return more;
      const all = [...chosen, ...splitValues(more.value).filter((x) => !chosen.some((c) => foldValue(c) === foldValue(x)))];
      const out = joinValues(all);
      return out.length > ATTRIBUTE_LIMITS.written ? { problem: 'tooLong', params: { max: ATTRIBUTE_LIMITS.written } } : { value: out };
    },
  };
}
function peopleOffered(ctx) {
  const lists = [...(ctx.service?.orders || []), ...(ctx.service?.closedOrders?.orders || [])];
  const me = String(ctx.service?.state?.requester || '').trim();
  const out = new Map();
  const add = (login, name) => { if (login && !out.has(login.toLowerCase())) out.set(login.toLowerCase(), personValue({ name: personName(ctx, login) === login ? name : personName(ctx, login), login })); };
  add(me, String(ctx.service?.state?.requesterLabel || ''));
  for (const c of colleaguesOf(lists, { me })) add(c.label, c.name);
  return [...out.values()].slice(0, 500);
}

// The error under a field, said once it was left or a save was asked.
const errorLine = (id) => h('div', { class: 'pace-error', role: 'alert', 'data-testid': `at-problem-${id}`, hidden: true });
const showProblem = (el, r) => {
  el.hidden = !r?.problem;
  el.textContent = r?.problem ? problemText(r) : '';
};

// ---------------------------------------------------------------- the same attribute changed by someone else

// Asks, for each attribute `err.conflicts` names, which value stays; what the user keeps of theirs is written over what
// they were shown. True once settled (nothing left to choose).
export async function resolveConflict(ctx, order, err) {
  let conflicts = err.conflicts || [];
  let by = err.found?.by;
  let on = err.found?.on;
  while (conflicts.length) {
    const picks = await askConflict(order, conflicts, { by, on, others: err.others });
    if (!picks) return false;
    const mine = conflicts.filter((c) => picks[c.key] === 'mine');
    const theirs = conflicts.filter((c) => picks[c.key] !== 'mine');
    if (theirs.length) await ctx.attributes.cancel(order, theirs.map((c) => c.key));
    if (!mine.length) return true;
    try {
      await ctx.attributes.change(order, Object.fromEntries(mine.map((c) => [c.key, { kind: c.kind, name: c.name, value: c.mine }])),
        { base: Object.fromEntries(mine.map((c) => [c.key, c.theirs])), chosen: true });
      return true;
    } catch (next) {
      // Changed again while the user was choosing: asked again, with the new value.
      if (next?.code !== 'conflict') throw next;
      ({ conflicts } = next);
      by = next.found?.by;
      on = next.found?.on;
    }
  }
  return true;
}
function askConflict(order, conflicts, { by, on, others }) {
  return new Promise((resolve) => {
    const picks = {};
    let out = null;
    const nothing = () => h('span', { class: 'muted' }, t('at.conflict.nothing'));
    const save = h('button', { type: 'button', class: 'btn primary', disabled: true, 'data-testid': 'at-conflict-save', onclick: () => { out = picks; m.close(); } }, t('at.conflict.save'));
    const block = (c, i) => {
      const def = attributeDef(c.key) || { key: c.key, kind: c.kind, name: c.name, values: [] };
      const choice = (which, value, label) => h('label', { class: 'at-choice' },
        h('input', { type: 'radio', name: `at-conflict-${i}`, 'data-testid': `at-conflict-${which}`, 'data-key': c.key, onchange: () => { picks[c.key] = which; save.disabled = Object.keys(picks).length < conflicts.length; } }),
        h('span', null, h('span', { class: 'at-choice-who' }, label), h('b', { 'data-testid': `at-conflict-${which}-value` }, value ? valueNode(def, value) : nothing())));
      return h('fieldset', { class: 'at-conflict', 'data-testid': 'at-conflict', 'data-key': c.key }, h('legend', null, nameIn(def, getLanguage())),
        h('p', { class: 'help' }, t('at.conflict.before'), ' ', c.base ? shownValue(def, c.base, getLanguage()) : nothing()),
        choice('mine', c.mine, t('at.conflict.mine')), choice('theirs', c.theirs, by ? t('at.conflict.theirsBy', { name: by.name || by.login, date: on }) : t('at.conflict.theirs')));
    };
    const m = openModal({
      title: t('at.conflict.title', { po: order.number }), size: 'md', testId: 'at-conflict-dialog', onClose: () => resolve(out),
      content: h('div', null, h('p', { style: { marginTop: 0 } }, tn('at.conflict.text', conflicts.length)), ...conflicts.map(block), others ? h('p', { class: 'help', 'data-testid': 'at-conflict-others' }, t('at.conflict.other')) : null),
      footer: [h('button', { type: 'button', class: 'btn', 'data-testid': 'at-conflict-cancel', onclick: () => m.close() }, t('g.cancel')), save],
    });
  });
}

// ---------------------------------------------------------------- one PO

// Its values as read, {} when none; null when they are not known (never read).
export function baseOf(ctx, order) {
  const key = ctx.attributes.keyOf(order);
  const c = ctx.attributes.cache[key];
  if (c) return Object.fromEntries(c.entries.map((e) => [e.key, e.value]));
  return ctx.attributes.canRead(order) ? null : {};
}

// The dialog that sets the attributes of `orders`: one PO's fields as they are, or values given to several.
export function openAttributesDialog(ctx, orders, { focus = null, onDone = null } = {}) {
  const list = orders.filter((o) => o?.number);
  if (!list.length) return null;
  return list.length === 1 ? editOne(ctx, list[0], { focus, onDone }) : tagSeveral(ctx, list, { onDone });
}

function editOne(ctx, order, { focus, onDone }) {
  const el = h('div', { class: 'at-edit' });
  const status = h('div', { role: 'status', 'data-testid': 'at-edit-status' });
  const save = h('button', { type: 'button', class: 'btn primary', disabled: true, 'data-testid': 'at-save', onclick: busyClick(() => submit()) }, t('g.save'));
  const m = openModal({
    title: t('at.edit.title', { po: order.number }), size: 'md', testId: 'at-edit-dialog', content: h('div', null, status, el),
    footer: [h('button', { type: 'button', class: 'btn', 'data-testid': 'at-edit-cancel', onclick: () => m.close() }, t('g.cancel')), save],
  });
  let rows = [];
  let base = null;
  let accept = false;
  const say = (tone, text, extra = null) => status.replaceChildren(...(text ? [h('div', { class: `banner ${tone}`, 'data-testid': 'at-edit-said', 'data-tone': tone }, icon(tone === 'info' ? 'info' : 'alert'), h('div', { class: 'grow' }, text), extra)] : []));

  // Read again first, so the user starts from what Talentia holds now.
  async function begin() {
    if (ctx.attributes.canRead(order) && ctx.service.state.status === 'connected') {
      el.replaceChildren(h('div', { class: 'empty' }, dataWait(t('at.edit.reading')), h('p', { class: 'muted' }, t('at.edit.reading'))));
      const out = await ctx.attributes.readMany([order]).catch((error) => ({ failed: 1, error }));
      if (!m.open) return;
      if (out.error || out.failed) say('warn', t('at.edit.readFailed'));
    }
    draw();
  }
  function draw() {
    const known = ctx.attributes.of(order);
    base = baseOf(ctx, order);
    if (!ctx.attributes.canRead(order)) say('info', t('at.edit.approval'));
    else if (['incomplete', 'unverified'].includes(known.state)) {
      say('warn', t(known.state === 'incomplete' ? 'at.state.incompleteText' : 'at.state.unverifiedText'),
        h('label', { class: 'at-accept' }, h('input', { type: 'checkbox', 'data-testid': 'at-accept', onchange: (e) => { accept = e.target.checked; update(); } }), h('span', null, t('at.edit.accept'))));
    }
    rows = ctx.attributes.defs.map((def) => {
      const value = known.entries.find((e) => e.key === def.key)?.value || '';
      const problem = errorLine(def.key);
      const field = attributeField(ctx, def, value, { onInput: () => { problem.hidden = true; update(); } });
      return { def, value, field, problem };
    });
    const help = (def) => def.help?.[getLanguage() === 'fr' ? 'fr' : 'en'] || '';
    el.replaceChildren(rows.length ? h('div', { class: 'at-fields' }, ...rows.map((r) => h('div', { class: 'field', 'data-key': r.def.key },
      h('label', { for: r.field.input.id }, nameIn(r.def, getLanguage())), r.field.el, help(r.def) ? h('div', { class: 'help' }, help(r.def)) : null, r.problem)))
      : h('p', { class: 'muted', 'data-testid': 'at-edit-none' }, t('at.edit.noAttributes')),
    h('p', { class: 'help' }, t('at.edit.everyone')));
    (rows.find((r) => r.def.key === focus) || rows[0])?.field.input.focus();
    update();
  }
  const changesNow = () => {
    const out = {};
    let bad = null;
    for (const r of rows) {
      const got = r.field.read();
      if (got.problem) bad ||= { ...r, got };
      else if (got.value !== r.value) out[r.def.key] = changeOf(r.def, got.value);
    }
    return { changes: out, bad };
  };
  const mustAccept = () => ctx.attributes.canRead(order) && ['incomplete', 'unverified'].includes(ctx.attributes.of(order).state) && !accept;
  function update() {
    const { changes, bad } = changesNow();
    save.disabled = mustAccept() || (!bad && !Object.keys(changes).length);
  }
  async function submit() {
    const { changes, bad } = changesNow();
    if (bad) {
      showProblem(bad.problem, bad.got);
      bad.field.input.focus();
      return;
    }
    try {
      const out = await ctx.attributes.change(order, changes, { base, accept });
      toast(out.state === 'waiting' ? t('at.saved.waiting') : out.left ? t('at.saved.left') : t('at.saved', { po: order.number }), out.left ? 'info' : 'ok', out.state === 'waiting' ? 7000 : 4000);
      m.close();
      onDone?.();
    } catch (err) {
      if (err?.code === 'conflict') {
        try {
          if (await resolveConflict(ctx, order, err)) {
            toast(t('at.saved', { po: order.number }));
            m.close();
            onDone?.();
            return;
          }
        } catch (next) {
          err = next;
        }
      }
      if (!m.open) return;
      const { state, text } = outcomeOf(err);
      // The next save still compares with what the user started from: a value changed since is asked about again.
      if (state === 'unknown') {
        toast(text, 'bad', 12000);
        m.close();
        onDone?.();
        return;
      }
      say(state === 'denied' ? 'bad' : 'warn', text);
      status.scrollIntoView?.({ block: 'nearest' });
    }
  }
  begin();
  return m;
}

// Its attributes on its page (views/po-details.js): each with its value, what waits and what is not known said.
// { el, refresh, shown, dispose }; `onCount(n)`: how many it has.
export function attributesPanel(ctx, order, { onCount = null } = {}) {
  const el = h('section', { class: 'review-block at-panel', 'data-testid': 'po-attributes' });
  let disposed = false;
  const key = ctx.attributes.keyOf(order);
  const banner = (tone, state, text, ...more) => h('div', { class: `banner ${tone}`, 'data-testid': 'at-panel-state', 'data-state': state }, icon(tone === 'info' ? 'clock' : 'alert'), h('div', { class: 'grow' }, text), ...more);
  const btn = (testId, text, run) => h('button', { type: 'button', class: 'btn sm', 'data-testid': testId, onclick: busyClick(run) }, text);
  async function readNow() {
    const out = await ctx.attributes.readMany([order]);
    if (out.error || out.failed) toast(t('at.edit.readFailed'), 'bad', 6000);
  }
  const retry = (accept = false) => async () => {
    const w = ctx.attributes.waiting[key];
    if (!w) return;
    try {
      await ctx.attributes.change(ctx.attributes.listed(key) || order, w.changes, { base: w.base, accept });
      toast(t('at.saved', { po: order.number }));
    } catch (err) {
      if (err?.code === 'conflict') {
        if (await resolveConflict(ctx, order, err)) toast(t('at.saved', { po: order.number }));
      } else toast(outcomeOf(err).text, 'bad', 9000);
    }
  };
  const drop = () => btn('at-wait-drop', t('at.wait.drop'), async () => {
    if (await confirmDialog({ title: t('at.wait.drop'), text: t('at.wait.dropText'), confirmLabel: t('at.wait.drop'), danger: true })) await ctx.attributes.cancel(order);
  });
  function render() {
    if (disposed) return;
    const known = ctx.attributes.of(order);
    const canRead = ctx.attributes.canRead(order);
    const notices = [];
    const w = known.waiting;
    if (w) {
      const n = Object.keys(w.changes).length;
      const state = canRead && w.state === 'approval' ? 'later' : w.state;
      notices.push(banner(['refused', 'conflict', 'unknown'].includes(state) ? 'warn' : 'info', `waiting-${state}`, tn(`at.wait.${state}`, n),
        state === 'approval' ? null : btn('at-wait-retry', t(state === 'conflict' ? 'at.conflict.choose' : 'at.wait.retry'), retry()), drop()));
    }
    if (canRead && known.state === 'unread') notices.push(banner('info', 'unread', t('at.panel.unread'), order.id ? btn('at-read-one', t('at.panel.read'), readNow) : null));
    if (known.state === 'incomplete') notices.push(banner('warn', 'incomplete', t('at.state.incompleteText'), btn('at-read-one', t('at.panel.read'), readNow)));
    if (known.state === 'unverified') notices.push(banner('warn', 'unverified', t('at.state.unverifiedText')));
    // One a colleague added shows where it is used, not on every PO.
    const rows = ctx.attributes.defs.filter((def) => def.source !== 'seen' || known.entries.some((e) => e.key === def.key) || known.waiting?.changes?.[def.key]).map((def) => {
      const x = attributeOf(order, def.key);
      const value = unknownAttribute(x) ? h('span', { class: 'muted' }, unknownText(x)) : x.value ? h('span', null, attributeNode(def.key, x.value)) : h('span', { class: 'muted' }, x.state === 'waiting' ? t('at.wait.removed') : '—');
      return h('div', { class: 'at-row', 'data-key': def.key, 'data-state': x.state }, h('dt', null, nameIn(def, getLanguage())),
        h('dd', { 'data-testid': 'at-value' }, value, x.state === 'waiting' ? h('span', { class: 'chip wait' }, icon('clock', { size: 12 }), t('at.wait.chip')) : null));
    });
    if (ctx.budgets?.active) {
      const ids = budgetIdsOf(order);
      rows.push(h('div', { class: 'at-row', 'data-key': 'budget' }, h('dt', null, t('at.budget')),
        h('dd', null, ids.length ? h('span', { 'data-testid': 'at-budget' }, ids.map((id) => (budgetNameOf(id) ? t('bb.idName', { id, name: budgetNameOf(id) }) : id)).join(', ')) : h('span', { class: 'muted' }, '—'),
          h('button', { type: 'button', class: 'link-btn', 'data-testid': 'at-budget-change', onclick: () => openBudgetLink(ctx, [linkItemOf(ctx, order)]) }, t('at.budget.change')))));
    }
    el.replaceChildren(
      h('div', { class: 'pace-head at-head' }, h('h4', null, icon('tag', { size: 16 }), t('at.panel.title')),
        h('button', { type: 'button', class: 'btn sm', 'data-testid': 'at-edit', onclick: () => openAttributesDialog(ctx, [order]) }, icon('edit', { size: 14 }), t('at.panel.change'))),
      ...notices,
      rows.length ? h('dl', { class: 'at-values' }, ...rows) : h('p', { class: 'muted' }, t('at.edit.noAttributes')),
      h('p', { class: 'foot-note' }, known.by ? `${t('at.panel.by', { name: known.by.name || known.by.login, date: known.on })} ` : '', known.readAt ? `${t('at.panel.readAt', { at: displayDateTime(known.readAt, getLanguage()) })} ` : '', t('at.panel.foot')));
    onCount?.(ctx.attributes.defs.filter((def) => attributeOf(order, def.key).value).length || null);
  }
  const onChange = debounce(render, 60);
  ctx.attributeEvents.addEventListener('change', onChange);
  ctx.budgets?.addEventListener('change', onChange);
  render();
  return {
    el, refresh: render,
    // Its tab shown: what waits for it is tried now that it is looked at.
    shown() { if (ctx.attributes.waiting[key]) ctx.attributes.flush([key].filter((k) => !['conflict', 'unknown'].includes(ctx.attributes.waiting[k].state))).catch(() => {}); },
    dispose() {
      disposed = true;
      ctx.attributeEvents.removeEventListener('change', onChange);
      ctx.budgets?.removeEventListener('change', onChange);
    },
  };
}

// ---------------------------------------------------------------- several POs

function tagSeveral(ctx, orders, { onDone }) {
  const defs = ctx.attributes.defs;
  const next = h('button', { type: 'button', class: 'btn primary', disabled: true, 'data-testid': 'at-tag-next' }, t('at.tag.review'));
  const rows = defs.map((def) => {
    const problem = errorLine(def.key);
    const tick = h('input', { type: 'checkbox', 'data-testid': `at-tag-${def.key}`, 'aria-label': t('at.tag.change', { name: nameIn(def, getLanguage()) }), onchange: () => { if (tick.checked) field.input.focus(); update(); } });
    const field = attributeField(ctx, def, '', { onInput: () => { tick.checked = true; problem.hidden = true; update(); } });
    return { def, tick, field, problem, el: h('div', { class: 'at-tag-row', 'data-key': def.key }, h('label', { class: 'at-tag-name' }, tick, h('span', null, nameIn(def, getLanguage()))), h('div', { class: 'at-tag-field' }, field.el, problem)) };
  });
  const cleared = h('p', { class: 'help', 'data-testid': 'at-tag-cleared', hidden: true });
  function update() {
    const on = rows.filter((r) => r.tick.checked);
    for (const r of rows) r.el.classList.toggle('on', r.tick.checked);
    const empty = on.filter((r) => { const got = r.field.read(); return !got.problem && !got.value; });
    cleared.hidden = !empty.length;
    cleared.textContent = empty.length ? t('at.tag.cleared', { names: empty.map((r) => nameIn(r.def, getLanguage())).join(', ') }) : '';
    next.disabled = !on.length;
  }
  next.onclick = () => {
    const on = rows.filter((r) => r.tick.checked);
    const changes = [];
    for (const r of on) {
      const got = r.field.read();
      if (got.problem) {
        showProblem(r.problem, got);
        r.field.input.focus();
        return;
      }
      changes.push({ key: r.def.key, value: got.value });
    }
    reviewChanges(ctx, { title: tn('at.tag.title', orders.length), rows: orders.flatMap((order) => changes.map((c) => ({ order, ...c }))), keep: false, onDone, onStart: () => m.close() });
  };
  const m = openModal({
    title: tn('at.tag.title', orders.length), size: 'md', testId: 'at-tag-dialog',
    content: h('div', null, h('p', { style: { marginTop: 0 } }, t('at.tag.text')),
      rows.length ? h('div', { class: 'at-tag-rows' }, ...rows.map((r) => r.el)) : h('p', { class: 'muted' }, t('at.edit.noAttributes')), cleared),
    footer: [h('button', { type: 'button', class: 'btn', 'data-testid': 'at-tag-cancel', onclick: () => m.close() }, t('g.cancel')), next],
  });
  return m;
}

// What every change of several POs goes through before anything is written: each PO's value now and the new one, each row
// ticked or not, and whether a value already there is kept. `rows`: [{ order, key, value, because? }] (`because`: the words
// of the title it was found from). `onStart()` once the user agreed, `onDone(job)` once written.
// The words a suggestion comes from, as the description writes them (they are found without case or accents).
const asWritten = (text, because) => {
  const at = foldValue(text).indexOf(because);
  return at >= 0 && foldValue(text).length === text.length ? text.slice(at, at + because.length) : because;
};
export function reviewChanges(ctx, { title, rows: given, keep: keepFirst = true, ask = true, intro = null, onStart = null, onDone = null }) {
  let keep = keepFirst;
  let limit = ROWS_SHOWN;
  const off = new Set();
  const why = given.some((r) => r.because);
  const rows = given.map((r, i) => ({ ...r, id: i, def: attributeDef(r.key) })).filter((r) => r.def);
  const table = h('div', { class: 'table-scroll at-review' });
  const tell = h('div', { 'data-testid': 'at-review-notes' });
  const count = h('span', { class: 'muted', 'data-testid': 'at-review-count' });
  const save = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'at-review-save', onclick: () => go() });
  // What a row would do: 'same' (already so), 'kept' (another value stays), 'unverified' (not from here), 'replace', 'set', 'unread' (checked when written).
  const FIXED = new Set(['same', 'kept', 'unverified']);
  const doOf = (r) => {
    const x = attributeOf(r.order, r.key);
    // Its texts were changed by hand: set again from the PO itself, where they can be looked at first.
    if (x.state === 'unverified') return { what: 'unverified', x };
    if (unknownAttribute(x)) return { what: 'unread', x };
    if (x.value === r.value) return { what: 'same', x };
    if (x.value) return { what: keep ? 'kept' : r.value ? 'replace' : 'remove', x };
    return { what: 'set', x };
  };
  const takes = (r) => !off.has(r.id) && !FIXED.has(doOf(r).what);
  const items = () => {
    const out = new Map();
    for (const r of rows.filter(takes)) {
      const k = orderKey(r.order);
      if (!out.has(k)) out.set(k, { order: r.order, changes: {}, base: baseOf(ctx, r.order) });
      out.get(k).changes[r.key] = changeOf(r.def, r.value);
    }
    return [...out.values()];
  };
  function draw() {
    const list = items();
    const unread = unreadAttributes([...new Map(rows.map((r) => [orderKey(r.order), r.order])).values()]);
    const wait = list.filter((x) => !canHoldOwnerText(x.order)).length;
    const some = rows.filter((r) => !FIXED.has(doOf(r).what));
    const all = h('input', { type: 'checkbox', 'aria-label': t('at.review.all'), 'data-testid': 'at-review-all', checked: some.length > 0 && some.every((r) => !off.has(r.id)), onchange: (e) => { for (const r of some) if (e.target.checked) off.delete(r.id); else off.add(r.id); draw(); } });
    tell.replaceChildren(...[
      unread.read.length ? h('div', { class: 'banner info', 'data-testid': 'at-review-unread' }, icon('clock'), h('div', { class: 'grow' }, tn('at.review.unread', unread.read.length)),
        h('button', { type: 'button', class: 'btn sm', 'data-testid': 'at-review-read', onclick: () => readAttributes(ctx, unread) }, t('at.review.read'))) : null,
      wait ? h('div', { class: 'banner info', 'data-testid': 'at-review-wait' }, icon('clock'), h('div', { class: 'grow' }, tn('at.review.wait', wait))) : null,
      list.length > 1 ? h('p', { class: 'help', 'data-testid': 'at-review-time' }, t('at.review.time', { eta: minutesText((list.length - wait) * paceOf('write')) })) : null,
    ].filter(Boolean));
    table.replaceChildren(h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', { class: 'sel' }, all),
      ...['po', 'attribute', 'now', 'new', ...(why ? ['why'] : [])].map((c) => h('th', null, t(`at.review.${c}`))))),
    h('tbody', null, ...rows.slice(0, limit).map((r) => {
      const { what, x } = doOf(r);
      const fixed = FIXED.has(what);
      return h('tr', { 'data-po': r.order.number, 'data-key': r.key, 'data-what': what, class: takes(r) ? null : 'at-off' },
        h('td', { class: 'sel' }, h('input', { type: 'checkbox', checked: takes(r), disabled: fixed, 'data-testid': 'at-review-row', 'aria-label': t('at.review.row', { po: r.order.number, name: attributeLabel(r.key) }), onchange: (e) => { if (e.target.checked) off.delete(r.id); else off.add(r.id); draw(); } })),
        h('td', null, h('b', null, r.order.number), h('div', { class: 'sub' }, r.order.description || '')),
        h('td', null, attributeLabel(r.key)),
        h('td', null, unknownAttribute(x) ? h('span', { class: 'muted' }, unknownText(x)) : x.value ? attributeNode(r.key, x.value) : h('span', { class: 'muted' }, '—')),
        h('td', null, r.value ? h('b', null, attributeNode(r.key, r.value)) : h('span', { class: 'muted' }, t('at.review.removed')), fixed || what === 'replace' ? h('div', { class: 'sub' }, t(`at.review.what.${what}`)) : null),
        why ? h('td', { class: 'muted' }, r.because ? t('at.review.quote', { text: asWritten(r.order.description, r.because) }) : '') : null);
    }))), ...(rows.length > limit ? [h('button', { type: 'button', class: 'btn sm', 'data-testid': 'at-review-more', onclick: () => { limit += ROWS_SHOWN; draw(); } }, t('at.review.more', { n: rows.length - limit }))] : []));
    save.textContent = tn('at.review.save', list.length);
    save.disabled = !list.length;
    count.textContent = tn('at.review.count', rows.filter(takes).length);
  }
  function go() {
    const list = items();
    if (!list.length || jobBusy(ctx)) return;
    m.close();
    onStart?.();
    writeAttributes(ctx, list, { keep, onDone });
  }
  const choice = (value) => h('label', { class: 'at-choice inline' }, h('input', { type: 'radio', name: `at-keep-${seq}`, checked: keep === value, 'data-testid': value ? 'at-review-keep' : 'at-review-replace', onchange: () => { keep = value; draw(); } }), h('span', null, t(value ? 'at.review.keep' : 'at.review.replace')));
  seq += 1;
  const onChange = debounce(() => { if (m.open) draw(); }, 200);
  ctx.attributeEvents.addEventListener('change', onChange);
  const m = openModal({
    title, size: 'xl', testId: 'at-review-dialog', onClose: () => ctx.attributeEvents.removeEventListener('change', onChange),
    content: h('div', null, h('p', { style: { marginTop: 0 } }, intro || t('at.review.text')),
      !ask ? null : h('div', { class: 'at-keep', role: 'radiogroup', 'aria-label': t('at.review.has') }, h('span', null, t('at.review.has')), choice(true), choice(false)), tell, table),
    footer: [count, h('button', { type: 'button', class: 'btn', 'data-testid': 'at-review-cancel', onclick: () => m.close() }, t('g.cancel')), save],
  });
  draw();
  return m;
}

// ---------------------------------------------------------------- the user's own attributes

// Adds an attribute of the user's, or changes one of theirs (`def`): its name and its values, never its kind (POs hold it).
export function openOwnAttribute(ctx, def = null, { onDone = null } = {}) {
  const lang = getLanguage();
  const name = h('input', { class: 'input', id: 'at-own-name', maxlength: String(ATTRIBUTE_LIMITS.name), value: def ? nameIn(def, lang) : '', autocomplete: 'off', 'data-testid': 'at-own-name' });
  const kind = h('select', { class: 'input', id: 'at-own-kind', disabled: !!def, 'data-testid': 'at-own-kind', onchange: () => fit() }, ...ATTRIBUTE_KINDS.map((k) => h('option', { value: k }, t(`at.kind.${k}`))));
  kind.value = def?.kind || 'list';
  const several = h('input', { type: 'checkbox', checked: def?.multiple === true, 'data-testid': 'at-own-multiple' });
  const values = h('textarea', { class: 'input', id: 'at-own-values', rows: '5', 'data-testid': 'at-own-values' });
  values.value = (def?.values || []).map((v) => v.value).join('\n');
  const listPart = h('div', null,
    h('div', { class: 'field' }, h('label', { for: 'at-own-values' }, t('at.own.values')), values, h('div', { class: 'help' }, t('at.own.valuesHelp'))),
    h('label', { class: 'check-row' }, several, h('span', null, t('at.own.multiple'))));
  const problem = errorLine('own');
  const fit = () => { listPart.hidden = kind.value !== 'list'; };
  fit();
  async function submit() {
    const others = ctx.attributes.defs.filter((d) => d.key !== def?.key);
    const got = ownAttribute({ name: name.value.trim(), kind: kind.value, multiple: several.checked, values: values.value.split(/[\n;]/).map((x) => x.trim()).filter(Boolean) }, others);
    if (got.problem) {
      problem.hidden = false;
      problem.textContent = t(`at.own.problem.${got.problem}`, { max: ATTRIBUTE_LIMITS.values });
      (got.problem === 'values' ? values : name).focus();
      return;
    }
    if (!def && ctx.attributes.own.length >= ATTRIBUTE_LIMITS.own) {
      problem.hidden = false;
      problem.textContent = t('at.own.problem.full', { max: ATTRIBUTE_LIMITS.own });
      return;
    }
    if (def) await ctx.attributes.changeOwn(def.key, { name: got.def.name, values: got.def.values, multiple: got.def.multiple });
    else await ctx.attributes.addOwn(got.def);
    m.close();
    onDone?.(def ? def.key : got.def.key);
  }
  const m = openModal({
    title: t(def ? 'at.own.change' : 'at.own.add'), size: 'md', testId: 'at-own-dialog',
    content: h('form', { class: 'at-own', onsubmit: (e) => { e.preventDefault(); submit(); } },
      h('div', { class: 'field' }, h('label', { for: 'at-own-name' }, t('at.own.name')), name),
      h('div', { class: 'field' }, h('label', { for: 'at-own-kind' }, t('at.own.kind')), kind, def ? h('div', { class: 'help' }, t('at.own.kindFixed')) : null),
      listPart, problem, h('p', { class: 'help' }, t('at.own.help')), h('button', { type: 'submit', hidden: true })),
    footer: [h('button', { type: 'button', class: 'btn', onclick: () => m.close() }, t('g.cancel')), h('button', { type: 'button', class: 'btn primary', 'data-testid': 'at-own-save', onclick: busyClick(submit) }, t('g.save'))],
  });
  name.focus();
  return m;
}

