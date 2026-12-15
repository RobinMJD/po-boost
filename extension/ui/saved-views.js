// Saved views of Purchase orders (1.66, lib/saved-views.js): saved and opened from the list's Views menu, managed in a
// dialog (renamed, pinned, moved, deleted); pinned ones in the menu under Purchase orders (savedViewsNav, app.js) and on
// Home (savedViewsCard, placed by views/home.js).
import { h, icon } from './dom.js';
import { openModal, promptDialog, confirmDialog, toast, menuItem, attachMenu } from './components.js';
import { t, tn } from '../lib/i18n.js';
import { hrefOf } from '../lib/features.js';
import { savedViewsOf, withView, renamedView, removedView, pinnedView, movedView, viewParams, VIEW_LIMITS } from '../lib/saved-views.js';

export const viewsOf = (ctx) => savedViewsOf(ctx.settings?.savedViews);
export const viewHref = (view) => hrefOf('orders', viewParams(view));

const save = (ctx, fn) => ctx.saveSettings((s) => ({ savedViews: fn(savedViewsOf(s?.savedViews)) })).then(() => ctx.rerenderNav?.());

// Saves the view as it is now (`state`: lib/saved-views.js viewState), under a name asked for. Resolves to the view, or
// null.
export async function saveViewAs(ctx, state, { name = '' } = {}) {
  const views = viewsOf(ctx);
  if (views.length >= VIEW_LIMITS.views) {
    toast(t('sv.full', { n: VIEW_LIMITS.views }), 'bad', 6000);
    return null;
  }
  const asked = await promptDialog({ title: t('sv.saveTitle'), label: t('sv.name'), value: name, maxLength: VIEW_LIMITS.name });
  if (!asked) return null;
  let saved = null;
  await save(ctx, (list) => {
    const [next, view] = withView(list, { name: asked, state, pinned: true });
    saved = view;
    return next;
  });
  if (saved) toast(t('sv.saved', { name: saved.name }));
  return saved;
}

// The list's Views menu: save this view, each view saved (the one shown ticked), manage them.
//   state(): the view as shown now; current(): the id of the view shown, if any; onOpen(view): shows it.
export function viewsMenu(ctx, opts) {
  const btn = h('button', { type: 'button', class: 'btn', 'data-testid': 'orders-views', title: t('sv.tip') }, icon('layers', { size: 16 }), h('span', null, t('sv.button')));
  const menu = attachMenu(btn, (close) => viewItems(ctx, opts, close));
  return menu.wrap;
}

// The views' menu items (1.74.1: also in Purchase orders' View menu on a narrower screen): save this one, open one, manage.
export function viewItems(ctx, { state, current, onOpen }, close) {
  const views = viewsOf(ctx);
  const items = views.map((v) => {
    const item = menuItem({
      iconName: v.id === current() ? 'check' : 'layers', title: v.name, testId: 'views-item', subtitle: v.pinned ? t('sv.pinnedShort') : null,
      onClick: () => { close(); onOpen(v); },
    });
    item.dataset.view = v.id;
    return item;
  });
  return [
    menuItem({ iconName: 'save', title: t('sv.save'), testId: 'views-save', onClick: async () => { close(); const v = await saveViewAs(ctx, state()); if (v) onOpen(v); } }),
    ...(items.length ? [h('div', { class: 'menu-sep', role: 'separator' }), ...items] : [h('div', { class: 'menu-note', 'data-testid': 'views-none' }, t('sv.none'))]),
    h('div', { class: 'menu-sep', role: 'separator' }),
    menuItem({ iconName: 'edit', title: t('sv.manage'), testId: 'views-manage', onClick: () => { close(); manageViews(ctx); } }),
  ];
}

// Renames, pins, moves and deletes the views saved; each change kept at once.
export function manageViews(ctx) {
  const list = h('ul', { class: 'sv-list', 'data-testid': 'views-list' });
  const m = openModal({ title: t('sv.manageTitle'), testId: 'views-dialog', size: 'sm', content: h('div', { class: 'stack' }, h('p', { class: 'muted', style: { margin: 0 } }, t('sv.manageText')), list) });
  m.setFooter([h('button', { type: 'button', class: 'btn primary', 'data-testid': 'views-done', onclick: () => m.close() }, t('g.close'))]);
  const change = async (fn, focus) => {
    await save(ctx, fn);
    draw();
    if (focus) list.querySelector(focus)?.focus();
  };
  function draw() {
    const views = viewsOf(ctx);
    if (!views.length) {
      list.replaceChildren(h('li', { class: 'muted', 'data-testid': 'views-empty' }, t('sv.none')));
      return;
    }
    list.replaceChildren(...views.map((v, i) => {
      const sel = (id) => `[data-view="${v.id}"] [data-testid="${id}"]`;
      return h('li', { class: 'sv-row', 'data-view': v.id, 'data-testid': 'views-row' },
        h('a', { class: 'sv-name', href: viewHref(v), 'data-testid': 'views-open', onclick: () => m.close() }, v.name),
        h('label', { class: 'sv-pin', title: t('sv.pinTip') },
          h('input', { type: 'checkbox', checked: v.pinned, 'data-testid': 'views-pin', onchange: (e) => change((l) => pinnedView(l, v.id, e.target.checked), sel('views-pin')) }),
          h('span', null, t('sv.pinned'))),
        h('div', { class: 'sv-actions' },
          h('button', { type: 'button', class: 'btn sm ghost icon-only', 'data-testid': 'views-up', disabled: i === 0, title: t('sv.up'), 'aria-label': t('sv.upName', { name: v.name }),
            onclick: () => change((l) => movedView(l, v.id, -1), sel('views-up')) }, icon('arrowUp', { size: 14 })),
          h('button', { type: 'button', class: 'btn sm ghost icon-only', 'data-testid': 'views-down', disabled: i === views.length - 1, title: t('sv.down'), 'aria-label': t('sv.downName', { name: v.name }),
            onclick: () => change((l) => movedView(l, v.id, 1), sel('views-down')) }, icon('arrowDown', { size: 14 })),
          h('button', { type: 'button', class: 'btn sm ghost icon-only', 'data-testid': 'views-rename', title: t('sv.rename'), 'aria-label': t('sv.renameName', { name: v.name }),
            onclick: async () => {
              const name = await promptDialog({ title: t('sv.rename'), label: t('sv.name'), value: v.name, maxLength: VIEW_LIMITS.name });
              if (name) await change((l) => renamedView(l, v.id, name), sel('views-rename'));
            } }, icon('edit', { size: 14 })),
          h('button', { type: 'button', class: 'btn sm ghost icon-only danger-text', 'data-testid': 'views-delete', title: t('sv.delete'), 'aria-label': t('sv.deleteName', { name: v.name }),
            onclick: async () => {
              if (await confirmDialog({ title: t('sv.delete'), text: t('sv.deleteConfirm', { name: v.name }), confirmLabel: t('sv.delete'), danger: true })) await change((l) => removedView(l, v.id));
            } }, icon('trash', { size: 14 }))));
    }));
  }
  draw();
  return m;
}

// The pinned views as links of the menu, under Purchase orders (`current`: the id of the view shown).
export function savedViewsNav(ctx, { collapsed = false, current = null } = {}) {
  return viewsOf(ctx).filter((v) => v.pinned).map((v) => h('a', {
    href: viewHref(v), class: 'nav-view', 'aria-current': v.id === current ? 'true' : null, 'data-testid': 'nav-view', 'data-view': v.id, title: collapsed ? v.name : null,
  }, icon('layers', { size: 16 }), h('span', { class: 'lbl' }, v.name)));
}

// Home's card of the pinned views (placed by views/home.js); null when none is pinned.
export function savedViewsCard(ctx) {
  const pinned = viewsOf(ctx).filter((v) => v.pinned);
  if (!pinned.length) return null;
  return h('section', { class: 'card sv-card', 'data-testid': 'home-views' },
    h('div', { class: 'sv-card-head' }, h('h3', null, icon('layers', { size: 16 }), t('sv.homeTitle')), h('span', { class: 'muted' }, tn('sv.count', pinned.length))),
    h('div', { class: 'sv-card-list' }, ...pinned.map((v) => h('a', { class: 'btn sm', href: viewHref(v), 'data-testid': 'home-view', 'data-view': v.id }, icon('layers', { size: 14 }), v.name))));
}
