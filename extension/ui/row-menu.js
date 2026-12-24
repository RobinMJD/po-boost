import { h, icon } from './dom.js';

// A list row's actions behind one ⋮ button. The menu is drawn in <body>, fixed beside the button (above it when there is
// no room below): a list's scrolling box would cut it. It follows the button when the page scrolls, and closes once the
// button is out of view or gone. A list drawn again keeps it open on the same row's ⋮ (followRowMenu), its actions
// then those of the row as drawn now. One menu at a time; Escape, Tab or a click elsewhere closes it, and the focus goes
// back to the button. Arrow keys, Home and End move between its actions.
//   items(): [{ id, iconName, label, title?, onSelect, danger? } | 'sep' | null] when it opens (what they offer can
//   depend on what the row shows then); each action's test id is `${testId}-${id}`.

// Each ⋮ button's menu: { btn, label, items, testId }.
const menus = new WeakMap();
// The menu open: { el, of (the button's menu it is anchored to), actions (Map id → onSelect) }.
let current = null;

const tidy = (entries) => {
  const list = (entries || []).filter(Boolean);
  // No separator first, last or twice in a row.
  return list.filter((x, i) => x !== 'sep' || (i > 0 && i < list.length - 1 && list[i - 1] !== 'sep'));
};
const actionsOf = (entries) => new Map(entries.filter((x) => x !== 'sep').map((x) => [x.id, x.onSelect]));
const choices = () => [...(current?.el.querySelectorAll('[role="menuitem"]') || [])];

function closeMenu({ focus = false } = {}) {
  if (!current) return;
  const { el, of } = current;
  current = null;
  el.remove();
  of.btn.setAttribute('aria-expanded', 'false');
  window.removeEventListener('keydown', onKey, true);
  document.removeEventListener('mousedown', onDown, true);
  window.removeEventListener('scroll', onAway, true);
  window.removeEventListener('resize', onAway);
  if (focus && of.btn.isConnected) of.btn.focus();
}

// Before any dialog's own keys (window, capture phase): Escape closes this menu, not the dialog under it.
function onKey(e) {
  if (!current) return;
  const list = choices();
  const at = list.indexOf(document.activeElement);
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopImmediatePropagation();
    closeMenu({ focus: true });
  } else if (e.key === 'Tab') {
    closeMenu({ focus: true });
    e.preventDefault();
  } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) && list.length) {
    e.preventDefault();
    e.stopImmediatePropagation();
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : e.key === 'ArrowDown' ? (at + 1) % list.length : (at <= 0 ? list.length - 1 : at - 1);
    list[next].focus();
  }
}
function onDown(e) {
  if (current && !current.el.contains(e.target) && !current.of.btn.contains(e.target)) closeMenu();
}
function onAway(e) {
  if (!current || (e?.target instanceof Node && current.el.contains(e.target))) return;
  const r = current.of.btn.getBoundingClientRect();
  if (!current.of.btn.isConnected || r.bottom < 0 || r.top > window.innerHeight) closeMenu();
  else place();
}
function place() {
  const r = current.of.btn.getBoundingClientRect();
  const { el } = current;
  const { offsetWidth: w, offsetHeight: hgt } = el;
  const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
  const below = r.bottom + 6;
  const top = below + hgt > window.innerHeight - 8 && r.top - 6 - hgt >= 8 ? r.top - 6 - hgt : Math.max(8, Math.min(below, window.innerHeight - hgt - 8));
  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(top)}px`;
}

function openMenu(of) {
  closeMenu();
  const entries = tidy(of.items());
  const el = h('div', { class: 'menu row-menu', role: 'menu', 'aria-label': of.label, 'data-testid': `${of.testId}-list` },
    ...entries.map((x) => (x === 'sep' ? h('div', { class: 'menu-sep', role: 'separator' }) : h('button', {
      type: 'button', role: 'menuitem', class: `menu-item${x.danger ? ' danger' : ''}`, title: x.title || null, 'data-testid': `${of.testId}-${x.id}`,
      onclick: (e) => {
        e.stopPropagation();
        // The action as the row offers it now (its list may have been drawn again since the menu opened).
        const run = current?.actions.get(x.id);
        closeMenu({ focus: true });
        run?.();
      },
    }, x.iconName ? icon(x.iconName, { size: 16 }) : null, h('span', { class: 't' }, x.label)))));
  document.body.append(el);
  current = { el, of, actions: actionsOf(entries) };
  of.btn.setAttribute('aria-expanded', 'true');
  place();
  window.addEventListener('keydown', onKey, true);
  document.addEventListener('mousedown', onDown, true);
  window.addEventListener('scroll', onAway, true);
  window.addEventListener('resize', onAway);
  choices()[0]?.focus();
}

// After a list is drawn again in `root`: a menu open on one of its rows stays open, the same element (what the user is
// about to click stays where it is), on that row's ⋮ drawn again (the row found by its data-key or data-draft), its
// actions those of the row as drawn now; closed when the row is no longer shown (1.64.1). A page's own menu, its button
// in no row (Budgets' Import and Export, 1.93), is found by the button's id.
export function followRowMenu(root) {
  if (!current || current.of.btn.isConnected) return;
  const row = current.of.btn.closest('[data-key], [data-draft]');
  const [attr, value] = row?.dataset.key != null ? ['data-key', row.dataset.key] : ['data-draft', row?.dataset.draft];
  const own = current.of.btn.id;
  const btn = value != null ? root.querySelector(`[${attr}="${CSS.escape(value)}"] [data-testid="${CSS.escape(current.of.testId)}"]`)
    : own ? root.querySelector(`#${CSS.escape(own)}`) : null;
  const of = btn && menus.get(btn);
  if (!of) {
    closeMenu();
    return;
  }
  current.of.btn.setAttribute('aria-expanded', 'false');
  current.of = of;
  const entries = tidy(of.items()).filter((x) => x !== 'sep');
  current.actions = actionsOf(entries);
  // What an action says may have changed with the row (a favorite now): said as it is, in place.
  for (const x of entries) {
    const item = current.el.querySelector(`[data-testid="${CSS.escape(`${of.testId}-${x.id}`)}"]`);
    const text = item?.querySelector('.t');
    if (text && text.textContent !== x.label) text.textContent = x.label;
    if (item && (item.title || null) !== (x.title || null)) item.title = x.title || '';
  }
  btn.setAttribute('aria-expanded', 'true');
  place();
}

export function rowMenu({ label, items, testId = 'row-menu' }) {
  const btn = h('button', {
    type: 'button', class: 'btn sm ghost kebab', 'aria-label': label, title: label, 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'data-testid': testId,
  }, icon('moreVertical', { size: 16 }));
  const of = { btn, label, items, testId };
  menus.set(btn, of);
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (current?.of === of) closeMenu({ focus: true });
    else openMenu(of);
  });
  return btn;
}

// A click on a row opens it (`open()`), unless it was on one of the row's own controls, or ended a text selection.
export function rowOpener(open) {
  return (e) => {
    if (e.defaultPrevented || e.button !== 0) return;
    if (e.target instanceof Element && e.target.closest('button, a, input, select, textarea, label, summary, [role="menu"]')) return;
    if (String(window.getSelection?.() || '').trim()) return;
    open();
  };
}
