// PO Boost's pages and optional features, and which ones the user sees.
//   Simplified view (settings.view 'simple'): what creating and receiving purchase orders needs, nothing else.
//   Advanced view ('advanced', the default): everything, minus the optional features turned off in Settings
//   (settings.features: { [id]: false }).
// Turning a feature off only hides it: what it keeps stays in this browser, and comes back with it. What creating and
// receiving purchase orders needs is never optional: the new PO form with its checks and duplicate protection, Purchase
// orders (approvals and receipts) and each PO's details with its attachments, Settings & help with backups.

import { companiesSetting } from './companies.js';
import { columnsSetting, exportColumnsSetting } from './stages.js';
import { CREATE_MODES } from './wizard.js';
import { coveringOf } from './cover.js';
import { roleSetting, roleOf } from './roles.js';
import { savedViewsSetting } from './saved-views.js';

// The menu's sections, in order (a page without one is outside any section).
export const GROUPS = Object.freeze([
  { id: 'purchasing', label: 'nav.group.purchasing' },
  { id: 'monitoring', label: 'nav.group.monitoring' },
  { id: 'finance', label: 'nav.group.finance' },
  // The Guide (1.78): everything explained, step by step.
  { id: 'help', label: 'nav.group.help' },
]);

// The pages, in menu order. `feature`: the optional feature the page belongs to; `soon`: announced, not finished;
// `menu`: 'button' for the New purchase order button above the menu, false for a page reached from another one
// (Templates, from the new PO's start).
export const PAGES = Object.freeze([
  { id: 'home', icon: 'home', label: 'nav.home' },
  { id: 'new', icon: 'plus', label: 'nav.new', group: 'purchasing', menu: 'button' },
  { id: 'orders', icon: 'list', label: 'nav.orders', group: 'purchasing' },
  // Invoices to check and payment delays by supplier (1.98), reached from Purchase orders: `anyOf`, one of these options on.
  { id: 'invoices', icon: 'wallet', label: 'nav.invoices', group: 'purchasing', menu: false, parent: 'orders', anyOf: ['payToCheck', 'payDelays'] },
  { id: 'templates', icon: 'layers', label: 'nav.templates', group: 'purchasing', feature: 'templates', menu: false, parent: 'new' },
  // The attributes of POs (1.97): defined, given to several POs at once, and POs grouped by them.
  { id: 'attributes', icon: 'tag', label: 'nav.attributes', group: 'purchasing', feature: 'attributes' },
  // Monitoring (1.66): who is to receive or approve what, and a person's one-page summary (reached from it; `entity`: one
  // person's, their code in the address).
  { id: 'team', icon: 'users', label: 'nav.team', group: 'monitoring', feature: 'team' },
  { id: 'person', icon: 'user', label: 'nav.person', group: 'monitoring', feature: 'team', menu: false, parent: 'team', entity: true },
  { id: 'overview', icon: 'pieChart', label: 'nav.overview', group: 'finance', feature: 'overview' },
  { id: 'analysis', icon: 'barChart', label: 'nav.analysis', group: 'finance', feature: 'analysis' },
  // Department scorecards, each department's own page, and a supplier's page, reached by links and quick search (1.66;
  // `entity`: the page of one supplier or department, its code in the address).
  { id: 'departments', icon: 'grid', label: 'nav.departments', group: 'finance', feature: 'departments' },
  { id: 'department', icon: 'grid', label: 'nav.department', group: 'finance', feature: 'departments', menu: false, parent: 'departments', entity: true },
  { id: 'supplier', icon: 'truck', label: 'nav.supplier', group: 'finance', feature: 'suppliers', menu: false, entity: true },
  { id: 'budgets', icon: 'target', label: 'nav.budgets', group: 'finance', feature: 'budgets' },
  { id: 'reports', icon: 'download', label: 'nav.reports', group: 'finance', feature: 'reports' },
  { id: 'guide', icon: 'book', label: 'nav.guide', group: 'help' },
  { id: 'settings', icon: 'sliders', label: 'nav.settings', last: true },
  // Preparing the settings file users' links point to (1.96), from Settings & help → Organization.
  { id: 'publish', icon: 'lock', label: 'nav.publish', menu: false, parent: 'settings' },
]);

// Optional features, in the order Settings lists them, by section.
export const FEATURES = Object.freeze([
  { id: 'templates', group: 'purchasing', icon: 'layers' },
  { id: 'approvals', group: 'purchasing', icon: 'users' },
  { id: 'marks', group: 'purchasing', icon: 'star' },
  { id: 'pace', group: 'purchasing', icon: 'activity' },
  { id: 'attributes', group: 'purchasing', icon: 'tag' },
  { id: 'team', group: 'monitoring', icon: 'users' },
  { id: 'overview', group: 'finance', icon: 'pieChart' },
  { id: 'analysis', group: 'finance', icon: 'barChart' },
  { id: 'suppliers', group: 'finance', icon: 'truck' },
  { id: 'departments', group: 'finance', icon: 'grid' },
  { id: 'budgets', group: 'finance', icon: 'target' },
  { id: 'reports', group: 'finance', icon: 'download' },
]);

export const VIEWS = Object.freeze(['simple', 'advanced']);
export const DEFAULT_VIEW = 'advanced';

// What the simplified view keeps, as the welcome and Settings say it (texts "vw.has." in lib/i18n.js). Home, Settings &
// help and each PO's details are there too.
export const ESSENTIALS = Object.freeze(['new', 'orders', 'backups']);

const optional = new Map(FEATURES.map((f) => [f.id, f]));
const pages = new Map(PAGES.map((p) => [p.id, p]));

// Whether the user chose a view yet (the welcome dialog asks once).
export const hasChosenView = (settings) => VIEWS.includes(settings?.view);
export const viewOf = (settings) => (hasChosenView(settings) ? settings.view : DEFAULT_VIEW);

// Whether feature `id` shows: an optional one in the advanced view unless turned off; anything else always.
export function isOn(settings, id) {
  if (!optional.has(id)) return true;
  if (viewOf(settings) === 'simple') return false;
  const features = settings?.features;
  return !(features && typeof features === 'object' && features[id] === false);
}

// A page's address, with what it should show first (`params`, e.g. { stage: 'approval', filter: 'you' }):
// #orders?stage=approval&filter=you.
export function hrefOf(page, params = null) {
  const query = params ? new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== '')).toString() : '';
  return `#${page}${query ? `?${query}` : ''}`;
}

export const isPage = (id) => pages.has(id);
export const pageOf = (id) => pages.get(id) || null;
export const pageOn = (settings, id) => {
  const page = pages.get(id);
  if (!page) return false;
  if (page.anyOf) return page.anyOf.some((f) => optInOn(settings, f));
  return !page.feature || isOn(settings, page.feature);
};
export const visiblePages = (settings) => PAGES.filter((p) => pageOn(settings, p.id));
// The menu's entries (the New purchase order button apart).
export const menuPages = (settings) => visiblePages(settings).filter((p) => p.menu == null);
// The menu entry shown as current on page `id`: its own, or its parent's (Templates: the New purchase order button).
export const menuIdOf = (id) => pages.get(id)?.parent || id;

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

// The optional features turned off for the advanced view, in Settings' order (whatever the view shown now).
export const featuresOff = (settings) => FEATURES.filter((f) => isMap(settings?.features) && settings.features[f.id] === false).map((f) => f.id);

// The options turned off until the user turns them on (1.98: VDoc's payment information), advanced view only. Kept in
// settings.features too, so that backups and sync treat them as they treat the other features.
export const OPT_INS = Object.freeze([
  { id: 'payStatus', icon: 'check' },
  { id: 'payToCheck', icon: 'alert' },
  { id: 'payDelays', icon: 'clock' },
]);
const optIns = new Set(OPT_INS.map((f) => f.id));
export const featuresOn = (settings) => OPT_INS.filter((f) => isMap(settings?.features) && settings.features[f.id] === true).map((f) => f.id);
export const optInOn = (settings, id) => viewOf(settings) !== 'simple' && featuresOn(settings).includes(id);

// Whether two settings show the same pages and features, and Home the same (the role, 1.66): otherwise the menu and the
// page are drawn again.
export const sameInterface = (a, b) => viewOf(a) === viewOf(b) && featuresOff(a).join() === featuresOff(b).join() && featuresOn(a).join() === featuresOn(b).join()
  && roleOf(a) === roleOf(b);

// The `features` setting with only `ids` turned off (the ones PO Boost knows: a backup of a newer PO Boost may name others).
const featuresWithOff = (ids) => Object.fromEntries(FEATURES.filter((f) => (ids || []).includes(f.id)).map((f) => [f.id, false]));
// The options `ids` turns on; one set before (on or off) and not listed is off.
const featuresWithOn = (ids, before) => Object.fromEntries(OPT_INS
  .filter((f) => ids.includes(f.id) || typeof before?.[f.id] === 'boolean').map((f) => [f.id, ids.includes(f.id)]));

// A `features` value taken from another computer: the options it says nothing of stay as they are here.
export function keepOptIns(value, own) {
  const kept = Object.fromEntries(OPT_INS.filter(({ id }) => typeof own?.[id] === 'boolean' && !(isMap(value) && id in value))
    .map(({ id }) => [id, own[id]]));
  if (value === undefined && !Object.keys(kept).length) return undefined;
  return { ...(isMap(value) ? value : {}), ...kept };
}

// The interface chosen, as a backup holds it (lib/backup.js): the view (null until chosen), the features turned off for
// the advanced view, the list preferences (colleagues' POs shown when a list opens, compact lists, the columns each
// stage of Purchase orders shows: null until chosen), how a new PO is filled in (lib/wizard.js: null until chosen), the
// colleagues covered for (lib/cover.js: null for none), and the columns each stage's export holds (null until chosen);
// the user's role (1.66, lib/roles.js: what Home shows first; null until chosen); the views of Purchase orders saved
// (1.66, lib/saved-views.js: null for none).
export const interfaceOf = (settings) => ({
  view: hasChosenView(settings) ? settings.view : null,
  featuresOff: featuresOff(settings),
  // The options turned on (1.98, OPT_INS).
  featuresOn: featuresOn(settings),
  includeColleagues: settings?.colleagues === true,
  compactLists: settings?.dense === true,
  columns: columnsSetting(settings?.columns),
  createMode: CREATE_MODES.includes(settings?.createMode) ? settings.createMode : null,
  covering: coveringOf(settings).length ? coveringOf(settings) : null,
  exportColumns: exportColumnsSetting(settings?.exportColumns),
  role: roleSetting(settings?.role),
  savedViews: savedViewsSetting(settings?.savedViews),
  // PO Boost's own texts shown in a PO's Notes tab (1.70, ui/shared-notes.js): null until chosen.
  technicalNotes: typeof settings?.technicalNotes === 'boolean' ? settings.technicalNotes : null,
  // The companies listed (1.71, lib/companies.js): their codes, null until chosen (all of them).
  companies: companiesSetting(settings?.companies),
});

// Settings with an interface (interfaceOf's shape) applied, the other settings kept.
export const withInterface = (settings, value) => ({
  ...(isMap(settings) ? settings : {}),
  ...(VIEWS.includes(value.view) ? { view: value.view } : {}),
  features: { ...featuresWithOff(value.featuresOff), ...featuresWithOn(Array.isArray(value.featuresOn) ? value.featuresOn : featuresOn(settings), settings?.features) },
  colleagues: value.includeColleagues === true,
  dense: value.compactLists === true,
  ...(columnsSetting(value.columns) ? { columns: columnsSetting(value.columns) } : {}),
  ...(CREATE_MODES.includes(value.createMode) ? { createMode: value.createMode } : {}),
  ...(Array.isArray(value.covering) ? { covering: coveringOf({ covering: value.covering }) } : {}),
  ...(exportColumnsSetting(value.exportColumns) ? { exportColumns: exportColumnsSetting(value.exportColumns) } : {}),
  ...(roleSetting(value.role) ? { role: value.role } : {}),
  ...(savedViewsSetting(value.savedViews) ? { savedViews: savedViewsSetting(value.savedViews) } : {}),
  ...(typeof value.technicalNotes === 'boolean' ? { technicalNotes: value.technicalNotes } : {}),
  ...(companiesSetting(value.companies) ? { companies: companiesSetting(value.companies) } : {}),
});

// Settings with feature `id` turned on or off (the advanced view's choice, kept whatever the view).
export function withFeature(settings, id, on) {
  const base = settings && typeof settings === 'object' ? settings : {};
  const features = { ...(base.features && typeof base.features === 'object' ? base.features : {}) };
  // An option turned off says so: a value without it (written by a computer that does not know it) changes nothing.
  if (optIns.has(id)) features[id] = on;
  else if (on) delete features[id];
  else features[id] = false;
  return { ...base, features };
}
