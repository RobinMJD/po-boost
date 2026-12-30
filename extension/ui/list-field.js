// Every list of PO Boost (1.97), instead of the browser's own: one panel (ui/list-panel.js), one way to search
// (lib/list-search.js) and one keyboard, for the three things a list does:
//   pickList({ ... })                  one value among several;
//   pickList({ multiple: true, ... })  several values, ticked;
//   textList({ ... })                  a text field with suggestions: any text is accepted.
// An option: { value, label, code, group, count, hint, disabled, words (more text it is found by), tag (its data-tag),
// whole ("All companies": every other option) }.
// Typing filters, from the closed field too. The panel's search box shows from the start past SHORT options, and as soon as
// something is typed in shorter lists: what is typed is always visible.
// Test ids, from `testId`: the field itself; `-panel`, `-find` (its search box), `-all`, `-none`, `-clear`, `-done`,
// `-only-<value>`; options carry role="option" and data-value.
import { h, icon, clear } from './dom.js';
import { listPanel } from './list-panel.js';
import { findOptions, markParts } from '../lib/list-search.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import { displayNumber } from '../lib/format.js';

const SHORT = 6;
const DRAWN = 200;
const PAGE = 10;
let seq = 0;
const shownNumber = (n) => displayNumber(n, getLanguage());

// A text with what is typed marked in it.
export const marked = (text, query) => markParts(text, query).map(([part, found]) => (found ? h('mark', null, part) : part));

// The options drawn, and the one the keyboard is on. `onPick(option)`; `isOn(option)`; `owner()`: the input with the focus,
// told which option is active.
function listBody({ id, testId, multiple, label, isOn, isPart = () => false, onPick, only = null, onOnly = null, owner, empty }) {
  const el = h('div', {
    class: 'lp-list', id, role: 'listbox', tabindex: '-1', 'aria-label': label, 'aria-multiselectable': multiple ? 'true' : null, 'data-testid': testId ? `${testId}-list` : null,
    onmousedown: (e) => e.preventDefault(),
    onscroll: () => { if (shown.length > drawn && el.scrollTop + el.clientHeight > el.scrollHeight - 80) more(); },
  });
  const said = h('span', { class: 'sr-only', role: 'status' });
  let shown = [];
  let drawn = 0;
  let active = -1;
  let query = '';
  let rows = [];

  function row(o, i) {
    const on = isOn(o);
    const part = !on && isPart(o);
    const mark = on ? 'check' : part ? 'minus' : null;
    const node = h('div', {
      class: `lp-opt${o.own ? ' lp-own' : ''}${o.whole ? ' lp-whole' : ''}`, role: 'option', id: `${id}-${i}`, 'aria-selected': String(on), 'aria-checked': part ? 'mixed' : null, 'aria-disabled': o.disabled ? 'true' : null,
      'data-value': String(o.value), 'data-tag': o.tag || null, title: o.title || null,
      onclick: () => { if (!o.disabled) onPick(o); },
      onmousemove: () => { if (active !== i && !o.disabled) setActive(i, false); },
    },
    o.icon ? icon(o.icon, { size: 15, cls: 'lp-ic' }) : h('span', { class: multiple ? 'lp-box' : 'lp-tick', 'aria-hidden': 'true' }, mark ? icon(mark, { size: multiple ? 12 : 15 }) : null),
    h('span', { class: 'lp-text' }, h('span', { class: 'lp-l' }, marked(o.label, o.icon ? '' : query)), o.hint ? h('span', { class: 'lp-hint' }, marked(o.hint, query)) : null),
    o.code && o.code !== o.label ? h('span', { class: 'code' }, marked(o.code, query)) : null,
    o.count != null ? h('span', { class: 'lp-n', 'data-n': String(o.count) }, shownNumber(o.count)) : null,
    only && !o.whole ? h('button', {
      type: 'button', class: 'btn ghost sm lp-only', tabindex: '-1', title: only.tip(o), 'aria-label': only.tip(o), 'data-testid': testId ? `${testId}-only-${o.value}` : null,
      onclick: (e) => { e.stopPropagation(); onOnly(o); },
    }, only.label) : null);
    return node;
  }
  function more() {
    const upTo = Math.min(shown.length, drawn + DRAWN);
    for (let i = drawn; i < upTo; i += 1) {
      const o = shown[i];
      let into = el;
      if (o.group) {
        const last = el.lastElementChild;
        into = last?.dataset.group === o.group ? last : null;
        if (!into) {
          into = h('div', { class: 'lp-group', role: 'group', 'aria-label': o.group, 'data-group': o.group }, h('div', { class: 'lp-group-t', 'aria-hidden': 'true' }, marked(o.group, query)));
          el.append(into);
        }
      }
      rows[i] = row(o, i);
      into.append(rows[i]);
    }
    drawn = upTo;
  }
  // The active option's button is the next stop of the Tab key.
  const reach = (node, on) => node?.querySelector('.lp-only')?.setAttribute('tabindex', on ? '0' : '-1');
  function setActive(i, scroll = true) {
    rows[active]?.classList.remove('active');
    reach(rows[active], false);
    active = i;
    while (i >= drawn && drawn < shown.length) more();
    const node = rows[i];
    if (!node) {
      active = -1;
      owner()?.removeAttribute('aria-activedescendant');
      return;
    }
    node.classList.add('active');
    reach(node, true);
    owner()?.setAttribute('aria-activedescendant', node.id);
    if (scroll) {
      // The first option brings its group's name with it.
      if (i === 0) el.scrollTop = 0;
      else node.scrollIntoView({ block: 'nearest' });
    }
  }
  const usable = (i) => !!shown[i] && !shown[i].disabled;
  // The next option that can be chosen from `i`, going `step` by `step`; none: the one before stays.
  const seek = (i, step) => {
    for (let k = i; k >= 0 && k < shown.length; k += step) if (usable(k)) return k;
    return -1;
  };
  const goTo = (i) => { if (i >= 0) setActive(i); };

  return {
    el, said,
    get shown() { return shown; },
    get active() { return shown[active] || null; },
    // `at`: the option the keyboard starts on: 'first', 'chosen' (else the first), 'none', or its value (kept as it was).
    draw(options, text, { at = 'first', total = options.length } = {}) {
      query = text;
      const top = el.scrollTop;
      shown = options;
      rows = [];
      drawn = 0;
      active = -1;
      clear(el);
      owner()?.removeAttribute('aria-activedescendant');
      more();
      if (!shown.length) el.append(h('div', { class: 'lp-none' }, total ? t('lf.noResult', { text: text.trim() }) : empty || t('lf.empty')));
      said.textContent = text.trim() ? tn('lf.found', shown.length) : '';
      const keep = typeof at === 'object' ? shown.findIndex((o) => o.value === at.value) : -1;
      if (keep >= 0) {
        setActive(keep, false);
        el.scrollTop = top;
      } else if (at !== 'none') {
        const chosen = at === 'chosen' ? shown.findIndex((o) => !o.disabled && isOn(o)) : -1;
        goTo(chosen >= 0 ? chosen : seek(0, 1));
        if (chosen > 0) rows[chosen]?.scrollIntoView({ block: 'center' });
      }
    },
    // A key that moves in the list; true when it did.
    key(e, { ends = true } = {}) {
      const step = { ArrowDown: 1, ArrowUp: -1, PageDown: PAGE, PageUp: -PAGE }[e.key];
      if (step && !e.altKey && !e.ctrlKey && !e.metaKey) {
        const from = active < 0 ? (step > 0 ? -1 : shown.length) : active;
        const to = Math.max(0, Math.min(shown.length - 1, from + step));
        const next = seek(to, Math.sign(step));
        goTo(next >= 0 ? next : seek(to, -Math.sign(step)));
      } else if (ends && e.key === 'Home') goTo(seek(0, 1));
      else if (ends && e.key === 'End') goTo(seek(shown.length - 1, -1));
      else return false;
      e.preventDefault();
      return true;
    },
  };
}

// One value (`value`, '' for none) or several (`multiple`: an array), chosen from `options` (a list, or a function read each
// time it opens).
//   onChange(value, option); `lazy`: several values handed over once the list is closed, not at each tick;
//   placeholder: said when nothing is chosen; clearable: a cross empties it; custom(text) → an option for what is typed that
//   is not in the list (null: none; `values`: the several values it holds); nameOf(value): what a value no longer in the
//   list is called; empty: said when there is no option at all; label: its name for screen readers, without a <label for>;
//   attrs: more of the field's attributes; tip: its tooltip (its text without one); sized: as wide as its longest name, whatever the one chosen (a toolbar's).
// Several values, more: only { label, tip(option) }: a button on each option, chosen alone and the list closed; keepOne():
//   the last one ticked stays ticked, and this is said; done: a button that closes the list.
// The field: glyph: an icon before its text; said(value): its text, in place of the names chosen; fieldCls: its class, in
//   place of an input's; onDraw(field, value): once it is drawn.
// → { el, field (what a label or an error points to), value, setOptions(), refresh(), focus(), open(), close(), disabled }
export function pickList(opts) {
  const { testId = null, multiple = false, onChange = null, lazy = false, placeholder = '', clearable = false, custom = null, nameOf = String, empty = null, label = null, attrs = {}, cls = '', all = true, sized = false, tip = '', only = null, keepOne = null, done = false, said = null, onDraw = null } = opts;
  const id = opts.id || `lf${++seq}`;
  let options = opts.options || [];
  let value = multiple ? [...(opts.value || [])] : String(opts.value ?? '');
  let disabled = !!opts.disabled;
  let moved = false;
  let before = null;
  const list = () => (typeof options === 'function' ? options() : options);
  const has = (v) => (multiple ? value.includes(v) : value === v);
  const others = (from) => from.filter((o) => !o.whole).map((o) => o.value);
  const isOn = (o) => (o.whole ? others(list()).every(has) : has(o.value));
  const nameFor = (v, from) => { const o = from.find((x) => x.value === v); return o ? o.short || o.label : nameOf(v); };

  const text = h('span', { class: 'lf-text', 'data-testid': said && testId ? `${testId}-text` : null });
  const count = h('span', { class: 'lf-n', hidden: true });
  const field = h('button', {
    type: 'button', class: `${opts.fieldCls || 'input'} lf-field`, id, role: 'combobox', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-controls': `${id}-list`, 'aria-label': label,
    'data-testid': testId, disabled, ...attrs,
    onclick: () => (panel.isOpen ? close(true) : open()),
    onkeydown: (e) => {
      if (panel.isOpen || e.ctrlKey || e.metaKey) return;
      if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
        e.preventDefault();
        open();
      } else if (clearable && !e.altKey && ['Delete', 'Backspace'].includes(e.key)) {
        e.preventDefault();
        empties();
      } else if (!e.altKey && e.key.length === 1 && e.key !== ' ') {
        // Typed on the closed field, as in the browser's own lists: opened on it.
        e.preventDefault();
        open(e.key);
      }
    },
  }, opts.glyph ? icon(opts.glyph, { size: 16, cls: 'lf-glyph' }) : null, text, count, icon('chevronDown', { size: 16, cls: 'lf-arrow' }));
  const cross = clearable ? h('button', { type: 'button', class: 'lf-clear', hidden: true, 'aria-label': t('lf.clear'), title: t('lf.clear'), 'data-testid': testId ? `${testId}-clear` : null, onclick: (e) => { e.preventDefault(); empties(); } }, icon('x', { size: 14 })) : null;
  const find = h('input', {
    type: 'text', class: 'lp-find', role: 'combobox', autocomplete: 'off', spellcheck: 'false', 'aria-autocomplete': 'list', 'aria-expanded': 'true', 'aria-controls': `${id}-list`, 'aria-label': t('lf.find'),
    placeholder: opts.findText || t('lf.find'), 'data-testid': testId ? `${testId}-find` : null,
  });
  const search = h('div', { class: 'lp-search' }, icon('search', { size: 15 }), find);
  const body = listBody({ id: `${id}-list`, testId, multiple, label, isOn, isPart: (o) => !!o.whole && value.length > 0, onPick: pick, only, onOnly: (o) => alone([o.value]), owner: () => find, empty });
  const tool = (key, name, act) => h('button', { type: 'button', class: 'btn ghost sm', 'data-testid': testId ? `${testId}-${key}` : null, onmousedown: (e) => e.preventDefault(), onclick: act }, name);
  const allBtn = tool('all', t('lf.all'), () => tickAll(true));
  const noneBtn = tool('none', t('lf.none'), () => tickAll(false));
  const ticked = h('span', { class: 'lp-count muted' });
  const tools = multiple && all ? h('div', { class: 'lp-tools' }, allBtn, noneBtn, ticked) : null;
  const root = h('div', { class: `lf ${cls}`.trim() }, field, cross);
  const panel = listPanel({ root, anchor: field, testId: testId ? `${testId}-panel` : null, onAway: () => close(panel.el.contains(document.activeElement)) });
  const foot = done ? h('div', { class: 'lp-foot' }, h('button', { type: 'button', class: 'btn sm primary', 'data-testid': testId ? `${testId}-done` : null, onclick: () => close(true) }, t('g.done'))) : null;
  panel.el.append(...[search, tools, body.el, foot, body.said].filter(Boolean));
  root.append(panel.el);

  // Named as its field is, by its label when it has one.
  const nameOfField = () => label || [...(field.labels || [])].map((l) => (l.querySelector('span, b') || l).textContent.trim())[0] || '';
  // Its cross says which field it clears (1.98), once in the page: its label is known then.
  function nameCross() {
    const name = nameOfField();
    if (name) cross.setAttribute('aria-label', t('lf.clearOf', { name }));
  }
  function drawField() {
    const from = list();
    const names = (multiple ? value : value ? [value] : []).map((v) => nameFor(v, from));
    // An option with no value ("None") is a choice like another: named as it is.
    const none = !multiple && !value ? from.find((o) => o.value === '') : null;
    const words = said ? said(value) : names.join(', ') || none?.label || '';
    text.textContent = words || placeholder;
    text.classList.toggle('blank', !words);
    if (sized) text.dataset.size = [placeholder, ...from.map((o) => o.short || o.label)].reduce((a, b) => (b.length > a.length ? b : a));
    count.hidden = !!said || names.length < 2;
    count.textContent = shownNumber(names.length);
    if (!attrs['data-tip']) field.title = tip || words;
    if (multiple) field.dataset.n = String(value.length);
    else field.dataset.value = value;
    if (cross) {
      cross.hidden = disabled || !names.length;
      if (!cross.hidden) queueMicrotask(nameCross);
    }
    root.classList.toggle('has-clear', !!cross && !cross.hidden);
    field.disabled = disabled;
    onDraw?.(field, value);
  }
  function draw(at) {
    const every = list();
    const typed = find.value;
    const found = findOptions(every, typed);
    const own = typed.trim() && custom ? custom(typed.trim(), every) : null;
    search.classList.toggle('quiet', every.length <= SHORT && !typed && search.classList.contains('quiet'));
    body.draw(own && !found.some((o) => o.value === own.value) ? [...found, { ...own, icon: 'plus', own: true }] : found, typed, { at, total: every.length });
    if (tools) {
      const free = found.filter((o) => !o.disabled);
      allBtn.textContent = typed.trim() ? tn('lf.allFound', free.length) : t('lf.all');
      noneBtn.textContent = typed.trim() ? t('lf.noneFound') : t('lf.none');
      allBtn.disabled = !free.length || free.every((o) => has(o.value));
      noneBtn.disabled = typed.trim() ? !free.some((o) => has(o.value)) : !value.length;
      ticked.textContent = value.length ? tn('lf.ticked', value.length) : '';
      tools.hidden = every.length < 2 || !free.length;
    }
    panel.place();
  }
  function open(typed = '') {
    if (disabled || panel.isOpen) return;
    moved = !!typed;
    before = multiple ? value.join('\n') : null;
    find.value = typed;
    const name = nameOfField();
    find.setAttribute('aria-label', name ? t('lf.findIn', { name }) : t('lf.find'));
    if (!label && name) body.el.setAttribute('aria-label', name);
    search.classList.toggle('quiet', list().length <= SHORT);
    draw(typed ? 'first' : 'chosen');
    field.setAttribute('aria-expanded', 'true');
    panel.open();
    find.focus({ preventScroll: true });
    // Drawn before it had a size: the chosen option brought into view now.
    panel.el.querySelector('.lp-opt.active')?.scrollIntoView({ block: 'nearest' });
  }
  function close(back = false, given = false) {
    if (!panel.isOpen) return;
    // Typed, not in the list and left for another field: added, unless given up (Escape).
    if (multiple && !given && body.shown.length === 1 && body.shown[0].own) pick(body.shown[0]);
    if (back) field.focus({ preventScroll: true });
    field.setAttribute('aria-expanded', 'false');
    drawField();
    const chosen = value;
    const changed = multiple && lazy && value.join('\n') !== before;
    panel.close(back ? 'now' : undefined);
    if (changed) hand(chosen);
  }
  // What the user chose, handed over: closing the list first draws what waited for it, which may set the value it had back.
  function hand(chosen, o) {
    value = chosen;
    drawField();
    onChange?.(multiple ? [...chosen] : chosen, o);
  }
  function pick(o) {
    if (o.disabled) return;
    if (o.whole) {
      alone(others(list()));
      return;
    }
    if (multiple && keepOne && value.length === 1 && has(o.value)) {
      keepOne();
      return;
    }
    if (multiple) {
      // What was typed and is not in the list: added (it may hold several), and the search starts again.
      if (o.own) {
        value = [...new Set([...value, ...(o.values || [o.value])])];
        find.value = '';
      } else value = has(o.value) ? value.filter((v) => v !== o.value) : [...value, o.value];
      drawField();
      draw({ value: o.value });
      if (!lazy) onChange?.([...value], o);
      return;
    }
    const same = o.value === value;
    const chosen = String(o.value);
    value = chosen;
    // The field has the focus again first: a page drawn anew by the change finds it there (ui/dom.js, keepFocus).
    close(true);
    if (!same) hand(chosen, o);
  }
  // These values and no other, and the list closed.
  function alone(values) {
    const was = value.join('\n');
    const chosen = [...values];
    value = chosen;
    close(true);
    if (!lazy && chosen.join('\n') !== was) hand(chosen);
  }
  function tickAll(on) {
    const found = findOptions(list(), find.value).filter((o) => !o.disabled).map((o) => o.value);
    if (on) value = [...value, ...found.filter((v) => !has(v))];
    else value = find.value.trim() ? value.filter((v) => !found.includes(v)) : [];
    drawField();
    draw('first');
    find.focus({ preventScroll: true });
    if (!lazy) onChange?.([...value]);
  }
  function empties() {
    if (disabled || !(multiple ? value.length : value)) return;
    value = multiple ? [] : '';
    drawField();
    if (panel.isOpen) draw('first');
    else field.focus({ preventScroll: true });
    if (!lazy || !panel.isOpen) onChange?.(multiple ? [] : '');
  }
  find.addEventListener('input', () => {
    moved = true;
    search.classList.remove('quiet');
    draw('first');
  });
  panel.el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || (e.key === 'ArrowUp' && e.altKey)) {
      e.preventDefault();
      e.stopPropagation();
      close(true, true);
      return;
    }
    if (e.target !== find) return;
    if (body.key(e)) moved = true;
    else if ((e.key === 'Enter' && !e.isComposing) || (e.key === ' ' && !find.value)) {
      e.preventDefault();
      e.stopPropagation();
      if (body.active && !e.repeat) pick(body.active);
    } else if (e.key === 'Tab' && !multiple) {
      // Leaves the field for the next one; what the user typed or moved to is chosen, as the browser's own lists do.
      const chosen = moved && body.active && !body.active.own ? body.active : null;
      if (chosen) pick(chosen);
      else close(true);
    } else if (e.key === 'Tab' && e.shiftKey) close(true);
  });
  drawField();

  return {
    el: root, field, find,
    get value() { return multiple ? [...value] : value; },
    set value(v) {
      const next = multiple ? [...(v || [])] : String(v ?? '');
      const same = String(next) === String(value);
      value = next;
      drawField();
      if (panel.isOpen && !same) draw('chosen');
    },
    setOptions(next) {
      options = next;
      this.refresh();
    },
    // Its options read again (a function's), where the keyboard was.
    refresh() {
      drawField();
      if (panel.isOpen) draw(body.active ? { value: body.active.value } : 'first');
    },
    focus: () => field.focus(),
    open, close,
    get isOpen() { return panel.isOpen; },
    get disabled() { return disabled; },
    set disabled(d) {
      disabled = !!d;
      if (disabled) close();
      drawField();
    },
  };
}

// A text field with suggestions from `options` (a list, or a function read at each letter): any text is accepted, one
// chosen fills the field. The input is the caller's to listen to: choosing sends its input and change events.
// → { el, input, value, setOptions(), close() }
export function textList(opts) {
  const { testId = null, placeholder = '', label = null, attrs = {}, onPick = null } = opts;
  const id = opts.id || `lf${++seq}`;
  let options = opts.options || [];
  const list = () => (typeof options === 'function' ? options() : options);
  const input = h('input', {
    type: 'text', class: 'input lf-input', id, role: 'combobox', autocomplete: 'off', 'aria-autocomplete': 'list', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-controls': `${id}-list`,
    'aria-label': label, placeholder, 'data-testid': testId, ...attrs,
  });
  input.value = opts.value || '';
  input.disabled = !!opts.disabled;
  const body = listBody({ id: `${id}-list`, testId, label: label || t('lf.suggested'), isOn: (o) => o.value === input.value.trim(), onPick: pick, owner: () => input });
  const root = h('div', { class: 'lf lf-free' }, input);
  const panel = listPanel({ root, anchor: input, testId: testId ? `${testId}-panel` : null, onAway: () => close() });
  panel.el.append(body.el, body.said);
  root.append(panel.el);

  // Every option for a field just opened on one of them, else those its text finds; none: no panel.
  function show(typed) {
    const every = list();
    const query = typed || !every.some((o) => o.value === input.value.trim()) ? input.value : '';
    const found = findOptions(every, query);
    if (input.disabled || !found.length) return close();
    body.draw(found, query, { at: 'none', total: every.length });
    input.setAttribute('aria-expanded', 'true');
    panel.open();
    panel.place();
    return undefined;
  }
  function close(when) {
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    panel.close(when);
  }
  function pick(o) {
    input.value = o.value;
    close('now');
    input.focus({ preventScroll: true });
    input.dispatchEvent(new Event('input', { bubbles: true }));
    close();
    input.dispatchEvent(new Event('change', { bubbles: true }));
    onPick?.(o);
  }
  input.addEventListener('input', (e) => { if (e.isTrusted) show(true); });
  input.addEventListener('click', () => { if (!panel.isOpen) show(false); });
  input.addEventListener('blur', () => { if (!panel.el.contains(document.activeElement)) close(); });
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (!panel.isOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        show(false);
        if (panel.isOpen) body.key(e);
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close('now');
    } else if (e.key === 'Enter' && body.active) {
      e.preventDefault();
      e.stopImmediatePropagation();
      pick(body.active);
    } else if (e.key === 'Enter' || e.key === 'Tab') close();
    else body.key(e, { ends: false });
  });
  return {
    el: root, input,
    get value() { return input.value; },
    set value(v) { input.value = v ?? ''; },
    setOptions(next) { options = next; if (panel.isOpen) show(true); },
    focus: () => input.focus(),
    close,
    get isOpen() { return panel.isOpen; },
  };
}
