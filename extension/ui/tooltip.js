// Explanations: one tooltip for the whole page, shown when the pointer rests on an element with `data-tip` (a field's
// name, a PO's progress in a list), or when the keyboard's Tab reaches a field whose name has one. Placed above the name, below when
// there is no room, always inside the window. The text is shown as text, never as HTML. Screen readers get the same
// explanation from the field itself (aria-describedby), so this tooltip is hidden from them. Optional `data-tip-title`
// and `data-tip-foot` add a heading and a closing line (text too); `data-tip-meta` a quieter line, `data-tip-advice` what
// to do, set apart (1.61); `data-tip-tone` the colour of the state it explains (lifecycle tones); `data-tip-kind` a look
// (`note`: a user's text with its line breaks and indents as written; `rich`: a state explained in parts); `data-tip-delay`
// (1.90) its own wait in ms before showing, for a button whose explanation should not get in the way of a quick click.
import { h } from './dom.js';

const DELAY = 300;
let tip = null;
let current = null;
let timer = null;
let byKeyboard = false;

function element() {
  if (!tip) {
    tip = h('div', { class: 'tooltip', 'aria-hidden': 'true', 'data-testid': 'tooltip', hidden: true });
    document.body.append(tip);
  }
  return tip;
}

function place(target, el) {
  const r = target.getBoundingClientRect();
  const width = document.documentElement.clientWidth;
  const height = document.documentElement.clientHeight;
  el.style.left = '0px';
  el.style.top = '0px';
  const w = el.offsetWidth;
  const ht = el.offsetHeight;
  // Above when it fits there; else below, unless there is even less room there (a tall one: kept inside the window).
  const above = r.top - 18;
  const under = height - r.bottom - 18;
  const below = ht > above && (ht <= under || under > above);
  const natural = below ? r.bottom + 10 : r.top - ht - 10;
  const top = Math.max(8, Math.min(natural, height - ht - 8));
  const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), width - w - 8);
  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(top)}px`;
  el.style.setProperty('--arrow-x', `${Math.round(Math.min(Math.max(14, r.left + r.width / 2 - left), w - 14))}px`);
  el.dataset.side = top !== natural ? 'inside' : below ? 'below' : 'above';
}

function show(target) {
  const text = target.getAttribute('data-tip');
  if (!text || !target.isConnected) return;
  const el = element();
  const title = target.getAttribute('data-tip-title');
  const foot = target.getAttribute('data-tip-foot');
  const meta = target.getAttribute('data-tip-meta');
  const advice = target.getAttribute('data-tip-advice');
  const tone = target.getAttribute('data-tip-tone');
  const kind = target.getAttribute('data-tip-kind');
  el.className = ['tooltip', kind, tone ? `tone-${tone}` : ''].filter(Boolean).join(' ');
  if (title || foot || meta || advice) {
    el.replaceChildren(...[
      title ? h('div', { class: 'tooltip-title' }, tone ? h('span', { class: 'tooltip-dot' }) : null, h('span', null, title)) : null,
      h('div', { class: 'tooltip-body' }, text),
      meta ? h('div', { class: 'tooltip-meta' }, meta) : null,
      advice ? h('div', { class: 'tooltip-advice' }, advice) : null,
      foot ? h('div', { class: 'tooltip-foot' }, foot) : null,
    ].filter(Boolean));
  } else el.textContent = text;
  el.hidden = false;
  current = target;
  place(target, el);
}

export function hideTooltip() {
  clearTimeout(timer);
  timer = null;
  current = null;
  if (tip) tip.hidden = true;
}

function later(target) {
  clearTimeout(timer);
  // From one name to the next, the tooltip follows at once.
  const own = Number(target.getAttribute('data-tip-delay'));
  timer = setTimeout(() => show(target), current ? 0 : Number.isFinite(own) && own > 0 ? Math.min(own, 5000) : DELAY);
}

// The element with an explanation under the pointer: the nearest one with `data-tip`, unless an element with its own
// `title` is nearer (a button in a PO's progress): the browser shows that one, alone.
const tipAt = (el) => {
  const near = el.closest?.('[data-tip], [title]');
  return near?.hasAttribute('data-tip') ? near : null;
};

// The name with an explanation of the field holding `el` (a field's input reached with Tab).
const tipOfField = (el) => el.closest?.('[data-tip]') || el.closest?.('.field')?.querySelector('.field-row [data-tip]') || null;

// Once, at start.
export function installTooltips() {
  document.addEventListener('mouseover', (e) => {
    const target = tipAt(e.target);
    if (target === current) return;
    if (target) later(target);
    else if (current || timer) hideTooltip();
  });
  document.addEventListener('mouseout', (e) => {
    const from = e.target.closest?.('[data-tip]');
    if (from && !from.contains(e.relatedTarget) && !e.relatedTarget?.closest?.('[data-tip]')) hideTooltip();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') byKeyboard = true;
    if (e.key === 'Escape') hideTooltip();
  }, true);
  document.addEventListener('pointerdown', () => {
    byKeyboard = false;
    hideTooltip();
  }, true);
  document.addEventListener('focusin', (e) => {
    const target = byKeyboard ? tipOfField(e.target) : null;
    if (target) later(target);
    else if (current) hideTooltip();
  });
  window.addEventListener('scroll', hideTooltip, true);
  window.addEventListener('resize', hideTooltip);
  window.addEventListener('blur', hideTooltip);
}
