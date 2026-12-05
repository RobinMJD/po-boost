import { h, icon } from './dom.js';

// A list row's actions behind one ⋮ button. The menu is drawn in <body>, fixed beside the button (above it when there is
// no room below): a list's scrolling box would cut it. It follows the button when the page scrolls, and closes once the
// button is out of view or gone (its list drawn again). One menu at a time; Escape, Tab or a click elsewhere closes it,
// and the focus goes back to the button. Arrow keys, Home and End move between its actions.
//   items(): [{ id, iconName, label, title?, onSelect, danger? } | 'sep' | null] when it opens (what they offer can
//   depend on what the row shows then); each action's test id is `${testId}-${id}`.
let current = null;

export function rowMenu({ label, items, testId = 'row-menu' }) {
  const btn = h('button', {
    type: 'button', class: 'btn sm ghost kebab', 'aria-label': label, title: label, 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'data-testid': testId,
  }, icon('moreVertical', { size: 16 }));
  let menu = null;

  function close({ focus = false } = {}) {
    if (!menu) return;
    menu.remove();
    menu = null;
    current = null;
    btn.setAttribute('aria-expanded', 'false');
    window.removeEventListener('keydown', onKey, true);
    document.removeEventListener('mousedown', onDown, true);
    window.removeEventListener('scroll', onAway, true);
    window.removeEventListener('resize', onAway);
    if (focus && btn.isConnected) btn.focus();
  }
  const actions = () => [...(menu?.querySelectorAll('[role="menuitem"]') || [])];
  // Before any dialog's own keys (window, capture phase): Escape closes this menu, not the dialog under it.
  function onKey(e) {
    if (!menu) return;
    const list = actions();
    const at = list.indexOf(document.activeElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      close({ focus: true });
    } else if (e.key === 'Tab') {
      close({ focus: true });
      e.preventDefault();
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) && list.length) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : e.key === 'ArrowDown' ? (at + 1) % list.length : (at <= 0 ? list.length - 1 : at - 1);
      list[next].focus();
    }
  }
  function onDown(e) {
    if (menu && !menu.contains(e.target) && !btn.contains(e.target)) close();
  }
  function onAway(e) {
    if (!menu || (e?.target instanceof Node && menu.contains(e.target))) return;
    const r = btn.getBoundingClientRect();
    if (!btn.isConnected || r.bottom < 0 || r.top > window.innerHeight) close();
    else place();
  }

  function open() {
    current?.close();
    const entries = (items() || []).filter(Boolean);
    // No separator first, last or twice in a row.
    const tidy = entries.filter((x, i) => x !== 'sep' || (i > 0 && i < entries.length - 1 && entries[i - 1] !== 'sep'));
    menu = h('div', { class: 'menu row-menu', role: 'menu', 'aria-label': label, 'data-testid': `${testId}-list` },
      ...tidy.map((x) => (x === 'sep' ? h('div', { class: 'menu-sep', role: 'separator' }) : h('button', {
        type: 'button', role: 'menuitem', class: `menu-item${x.danger ? ' danger' : ''}`, title: x.title || null, 'data-testid': `${testId}-${x.id}`,
        onclick: (e) => {
          e.stopPropagation();
          close({ focus: true });
          x.onSelect();
        },
      }, x.iconName ? icon(x.iconName, { size: 16 }) : null, h('span', { class: 't' }, x.label)))));
    document.body.append(menu);
    current = { close };
    btn.setAttribute('aria-expanded', 'true');
    place();
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('scroll', onAway, true);
    window.addEventListener('resize', onAway);
    actions()[0]?.focus();
  }
  function place() {
    const r = btn.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: hgt } = menu;
    const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
    const below = r.bottom + 6;
    const top = below + hgt > window.innerHeight - 8 && r.top - 6 - hgt >= 8 ? r.top - 6 - hgt : Math.max(8, Math.min(below, window.innerHeight - hgt - 8));
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
  }
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (menu) close({ focus: true });
    else open();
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
