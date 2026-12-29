// Saved views of Purchase orders (1.66): a view as the user set it up (its stage and quick filter, period, Mine or
// everyone's, favorites, tags, "Managed by me" and colleagues covered for, search, columns and order), kept under a name
// in the settings (`savedViews`), carried by backups with the interface (lib/features.js interfaceOf). Pinned ones show in
// the menu under Purchase orders and on Home (ui/saved-views.js). Pure functions.
//   { id, name, pinned, state: { stage, filter, period, scope, marks: { favorites, managed, tags, covered }, search,
//     columns (null: the stage's as set), sort: { by, dir } | null, advanced (1.92, only when set: lib/po-filters.js) },
//     filters: 2 (1.98: saved by a version that keeps every filter; one before 1.97 takes it away, see withFiltersKept) }
import { STAGES, STAGE_FILTERS } from './stages.js';
import { PERIODS } from './insights.js';
import { cleanFilters, keptBefore197, tooLong } from './po-filters.js';

export const VIEW_LIMITS = Object.freeze({ views: 20, name: 40, search: 80, tags: 20, covered: 10, columns: 60 });

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const strings = (v, max) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && x && x.length <= 40))].slice(0, max) : []);
const ID = /^v_[a-z0-9]{4,24}$/;
const ALL_FILTERS = 2;

// A view's state as kept: each part checked, what PO Boost does not know left out.
export function viewState(v) {
  const s = isMap(v) ? v : {};
  const stage = STAGES.includes(s.stage) ? s.stage : 'active';
  const marks = isMap(s.marks) ? s.marks : {};
  const sort = isMap(s.sort) && typeof s.sort.by === 'string' && s.sort.by.length <= 40 && (s.sort.dir === 'asc' || s.sort.dir === 'desc') ? { by: s.sort.by, dir: s.sort.dir } : null;
  // Only when there are some: a view saved before 1.92 reads, and is kept, as it was.
  const advanced = cleanFilters(s.advanced);
  return {
    stage,
    filter: STAGE_FILTERS[stage]?.includes(s.filter) ? s.filter : null,
    period: PERIODS.includes(s.period) ? s.period : 'all',
    scope: s.scope === 'all' ? 'all' : 'mine',
    marks: { favorites: marks.favorites === true, managed: marks.managed === true, tags: strings(marks.tags, VIEW_LIMITS.tags), covered: strings(marks.covered, VIEW_LIMITS.covered) },
    search: text(s.search, VIEW_LIMITS.search),
    columns: Array.isArray(s.columns) && s.columns.length && s.columns.length <= VIEW_LIMITS.columns ? strings(s.columns, VIEW_LIMITS.columns) : null,
    sort,
    ...(advanced.length ? { advanced } : {}),
  };
}

// The views kept (settings.savedViews, or a backup's), checked; [] for none.
export function savedViewsOf(value) {
  const list = Array.isArray(value) ? value : Array.isArray(value?.savedViews) && !Array.isArray(value) ? value.savedViews : [];
  const seen = new Set();
  const out = [];
  for (const v of list) {
    if (!isMap(v) || !ID.test(String(v.id)) || seen.has(v.id)) continue;
    const name = text(v.name, VIEW_LIMITS.name);
    if (!name) continue;
    seen.add(v.id);
    out.push({ id: v.id, name, pinned: v.pinned === true, state: viewState(v.state), ...(v.filters === ALL_FILTERS ? { filters: ALL_FILTERS } : {}) });
    if (out.length >= VIEW_LIMITS.views) break;
  }
  return out;
}

// As kept in the settings or carried by a backup: null for none.
export const savedViewsSetting = (value) => (savedViewsOf(value).length ? savedViewsOf(value) : null);

export const newViewId = (random = Math.random) => `v_${Date.now().toString(36)}${Math.floor(random() * 1e6).toString(36)}`.slice(0, 26);

// `list` with a new view (`name`, `state`), pinned when asked: [list, view]. A name already used is replaced by this view.
export function withView(list, { name, state, pinned = false, id = newViewId() }) {
  const views = savedViewsOf(list);
  const view = savedViewsOf([{ id, name, pinned, state, filters: ALL_FILTERS }])[0];
  if (!view) return [views, null];
  const same = views.find((v) => v.name.toLowerCase() === view.name.toLowerCase());
  if (same) return [views.map((v) => (v === same ? { ...view, id: same.id, pinned: pinned || same.pinned } : v)), { ...view, id: same.id, pinned: pinned || same.pinned }];
  if (views.length >= VIEW_LIMITS.views) return [views, null];
  return [[...views, view], view];
}

export const renamedView = (list, id, name) => savedViewsOf(savedViewsOf(list).map((v) => (v.id === id && text(name, VIEW_LIMITS.name) ? { ...v, name: text(name, VIEW_LIMITS.name) } : v)));
export const removedView = (list, id) => savedViewsOf(list).filter((v) => v.id !== id);
export const pinnedView = (list, id, pinned) => savedViewsOf(list).map((v) => (v.id === id ? { ...v, pinned: !!pinned } : v));

// `list` with view `id` moved `by` places (-1: up, 1: down), kept within the list.
export function movedView(list, id, by) {
  const views = savedViewsOf(list);
  const i = views.findIndex((v) => v.id === id);
  const j = Math.max(0, Math.min(views.length - 1, i + by));
  if (i < 0 || i === j) return views;
  const next = [...views];
  const [view] = next.splice(i, 1);
  next.splice(j, 0, view);
  return next;
}

// The views another computer has now (`theirs`), with the filters of this one's (`ours`) that a PO Boost before 1.97 took
// away when it saved the list; the rest is as changed there. A view saved by a later version is taken as it is: a filter
// missing there was removed. `theirs` itself when nothing is missing.
export function withFiltersKept(theirs, ours) {
  if (!Array.isArray(theirs) || !Array.isArray(ours)) return theirs;
  let changed = false;
  const list = theirs.map((v) => {
    if (!isMap(v) || !isMap(v.state) || v.filters === ALL_FILTERS) return v;
    const own = ours.find((o) => isMap(o) && o.id === v.id);
    const filters = cleanFilters(v.state.advanced);
    const missing = cleanFilters(own?.state?.advanced).filter((f) => !keptBefore197(f) && !filters.some((x) => x.field === f.field));
    if (!missing.length || tooLong([...filters, ...missing])) return v;
    changed = true;
    return { ...v, state: { ...v.state, advanced: cleanFilters([...filters, ...missing]) }, ...(own.filters === ALL_FILTERS ? { filters: ALL_FILTERS } : {}) };
  });
  return changed ? list : theirs;
}

export const findView = (list, id) => savedViewsOf(list).find((v) => v.id === id) || null;

// Whether two states show the same (columns: null means as set, so only compared when the view sets them).
export function sameViewState(a, b) {
  const x = viewState(a);
  const y = viewState(b);
  if (x.columns && y.columns && x.columns.join() !== y.columns.join()) return false;
  const strip = (s) => JSON.stringify({ ...s, columns: null, marks: { ...s.marks, tags: [...s.marks.tags].sort(), covered: [...s.marks.covered].sort() } });
  return strip(x) === strip(y);
}

// The address of a view: its stage and quick filter, and the view (Purchase orders sets the rest from it).
export const viewParams = (view) => ({ stage: view.state.stage, filter: view.state.filter, view: view.id });
