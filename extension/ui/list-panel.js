// The panel every list opens (1.97): drawn over the page, above any dialog, table or scroll area (the browser's top layer:
// nothing cuts it), under its field or over it when there is more room there, following it as the page moves. One open at
// a time. It stays inside its field in the page's order, so that a dialog's Tab and Escape know it as its own.
//   listPanel({ root, anchor, testId, onAway }): `root` holds the field and the panel; `anchor`: what it opens beside;
//     `onAway()`: the user went elsewhere (a click or the focus outside, the field scrolled out of sight).
//   → { el, isOpen, open(), close(when), place() }; `when`: 'now' to run at once what waited for it to close (afterList).
import { h } from './dom.js';

const GAP = 4;
const EDGE = 8;
const TALL = 380;
const WIDE = 560;
let current = null;
let waiting = [];

// Whether a list is open inside `root`; `fn` run once it is closed (now when none is): a page drawn again under an open
// list would take it, and what is typed in it, away. `key`: what it draws of `root`, the latest one alone being kept.
export const listOpenIn = (root) => !!current && current.root.isConnected && root.contains(current.root);
export function afterList(root, fn, key = fn) {
  waiting = waiting.filter((w) => w.root !== root || w.key !== key);
  if (!listOpenIn(root)) return fn();
  waiting.push({ root, fn, key });
  return undefined;
}
// What waited, unless its place left the page meanwhile (or another list opened there: it waits again).
function runWaiting() {
  const next = waiting;
  waiting = [];
  for (const w of next) if (w.root.isConnected) afterList(w.root, w.fn, w.key);
}
// 'now': an option chosen or Escape, before the page hears of the choice (an older drawing never comes after it).
// 'click': pressed elsewhere: once that press has done what it is for (its button would be drawn again under it).
const PRESS = 1500;
function letGo(when) {
  if (!waiting.length) return;
  if (when === 'now') runWaiting();
  else if (when === 'click') {
    let timer = 0;
    const done = () => {
      clearTimeout(timer);
      for (const type of ['pointerup', 'pointercancel']) document.removeEventListener(type, done, true);
      setTimeout(runWaiting);
    };
    for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, done, true);
    timer = setTimeout(done, PRESS);
  } else setTimeout(runWaiting);
}

export function listPanel({ root, anchor, testId = null, cls = '', onAway }) {
  const el = h('div', { class: `lp ${cls}`.trim(), popover: 'manual', 'aria-live': 'off', 'data-testid': testId });
  let up = false;
  let scrollers = [];
  let pressed = false;

  function place() {
    if (!el.matches(':popover-open')) return;
    const r = anchor.getBoundingClientRect();
    const width = document.documentElement.clientWidth;
    const height = document.documentElement.clientHeight;
    const hidden = scrollers.some((s) => { const b = s.getBoundingClientRect(); return r.bottom <= b.top || r.top >= b.bottom || r.right <= b.left || r.left >= b.right; });
    if (hidden || r.bottom < 0 || r.top > height) {
      onAway?.();
      return;
    }
    el.style.minWidth = `${Math.round(Math.min(Math.max(r.width, 200), width - 2 * EDGE))}px`;
    el.style.maxWidth = `${Math.round(Math.min(Math.max(r.width, WIDE), width - 2 * EDGE))}px`;
    const room = up ? r.top - GAP - EDGE : height - r.bottom - GAP - EDGE;
    el.style.maxHeight = `${Math.round(Math.max(120, Math.min(TALL, room)))}px`;
    el.style.left = `${Math.round(Math.max(EDGE, Math.min(r.left, width - el.offsetWidth - EDGE)))}px`;
    // Opened upwards it holds on to its field by its bottom: a list that gets shorter stays beside it.
    el.style.top = up ? 'auto' : `${Math.round(r.bottom + GAP)}px`;
    el.style.bottom = up ? `${Math.round(height - r.top + GAP)}px` : 'auto';
  }
  const onScroll = (e) => { if (!(e.target instanceof Node) || !el.contains(e.target)) place(); };
  const onDown = (e) => {
    pressed = true;
    if (!root.isConnected) api.close();
    else if (!root.contains(e.target)) onAway?.();
    pressed = false;
  };
  const onFocusOut = (e) => { if (e.relatedTarget && !root.contains(e.relatedTarget)) onAway?.(); };
  // A click on the panel never reaches the label around its field (it would press the field again).
  el.addEventListener('click', (e) => e.preventDefault());

  const api = {
    el,
    root,
    get isOpen() { return current === api; },
    open() {
      if (api.isOpen) return;
      current?.away();
      current = api;
      scrollers = [];
      for (let p = anchor.parentElement; p && p !== document.body; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY + getComputedStyle(p).overflowX)) scrollers.push(p);
      // Escape there closes the list, not the dialog around it (ui/components.js).
      root.dataset.escape = 'own';
      el.showPopover();
      const r = anchor.getBoundingClientRect();
      const below = document.documentElement.clientHeight - r.bottom;
      up = below < Math.min(TALL, el.scrollHeight) + GAP + EDGE && r.top > below;
      el.dataset.side = up ? 'above' : 'below';
      place();
      document.addEventListener('pointerdown', onDown, true);
      document.addEventListener('scroll', onScroll, true);
      window.addEventListener('resize', place);
      root.addEventListener('focusout', onFocusOut);
    },
    close(when) {
      if (!api.isOpen) return;
      current = null;
      delete root.dataset.escape;
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', place);
      root.removeEventListener('focusout', onFocusOut);
      if (el.isConnected && el.matches(':popover-open')) el.hidePopover();
      letGo(pressed ? 'click' : when);
    },
    away: () => onAway?.(),
    place,
  };
  return api;
}
