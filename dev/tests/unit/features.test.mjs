// extension/lib/features.js (pages, sections, optional features) and the groups of My purchase orders.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PAGES, FEATURES, isOn, pageOn, visiblePages, menuPages, menuIdOf, withFeature, viewOf, hasChosenView, hrefOf, featuresOff, sameInterface, interfaceOf,
  withInterface, OPT_INS, featuresOn, optInOn,
} from '../../../extension/lib/features.js';
import { showOf } from '../../../extension/lib/lifecycle.js';
import { startPageOf, START_PAGES } from '../../../extension/lib/store.js';

const ids = (pages) => pages.map((p) => p.id);

describe('features', () => {
  it('shows everything until the user chooses, then only what creating and receiving POs needs in the simplified view', () => {
    assert.equal(hasChosenView({}), false);
    assert.equal(viewOf({}), 'advanced');
    // The Invoices page only with one of its options turned on (off by default).
    assert.deepEqual(ids(visiblePages({})), ids(PAGES).filter((id) => id !== 'invoices'));
    assert.deepEqual(ids(visiblePages({ features: { payDelays: true } })), ids(PAGES));
    const simple = { view: 'simple' };
    assert.deepEqual(ids(visiblePages(simple)), ['home', 'new', 'orders', 'guide', 'settings', 'publish'], 'receipts are in Purchase orders; the Guide always shows');
    for (const f of FEATURES) assert.equal(isOn(simple, f.id), false, f.id);
    assert.equal(isOn(simple, 'new'), true, 'what is not optional always shows');
  });

  it('puts New purchase order above the menu, and Templates inside it', () => {
    assert.deepEqual(ids(menuPages({})), ['home', 'orders', 'attributes', 'team', 'overview', 'analysis', 'departments', 'budgets', 'reports', 'guide', 'settings']);
    assert.deepEqual(ids(menuPages({ view: 'simple' })), ['home', 'orders', 'guide', 'settings']);
    assert.equal(pageOn({}, 'templates'), true, 'still a page, reached from the new PO');
    assert.deepEqual([menuIdOf('templates'), menuIdOf('new'), menuIdOf('orders')], ['new', 'new', 'orders']);
  });

  it('turns an optional feature off and on again in the advanced view, its choice kept whatever the view', () => {
    const off = withFeature({ view: 'advanced', lang: 'fr' }, 'templates', false);
    assert.deepEqual(off, { view: 'advanced', lang: 'fr', features: { templates: false } });
    assert.equal(pageOn(off, 'templates'), false);
    assert.equal(isOn(off, 'approvals'), true);
    assert.deepEqual(withFeature(off, 'templates', true), { view: 'advanced', lang: 'fr', features: {} });
    assert.equal(isOn({ view: 'simple', features: {} }, 'templates'), false);
    assert.equal(isOn({ features: 'templates' }, 'templates'), true, 'a damaged setting hides nothing');
  });

  it('redraws the menu only when the view or the features shown change; an interface goes in a backup and comes back', () => {
    const base = { view: 'advanced', lang: 'fr', startPage: 'orders' };
    assert.equal(sameInterface(base, { ...base, lang: 'en', dense: true }), true, 'language and list preferences: no redraw');
    assert.equal(sameInterface({}, { view: 'advanced' }), true, 'advanced until chosen');
    assert.equal(sameInterface(base, { ...base, view: 'simple' }), false);
    assert.equal(sameInterface(base, { ...base, role: 'monitor' }), false, 'another role: Home drawn again (1.66)');
    assert.equal(sameInterface(base, { ...base, role: 'create' }), true, 'the default, chosen');
    const off = withFeature(withFeature(base, 'pace', false), 'templates', false);
    assert.deepEqual(featuresOff(off), ['templates', 'pace'], 'in the order Settings lists them');
    assert.equal(sameInterface(base, off), false);
    const chosen = interfaceOf({ ...off, colleagues: true });
    assert.deepEqual(chosen, { view: 'advanced', featuresOff: ['templates', 'pace'], featuresOn: [], includeColleagues: true, compactLists: false, columns: null, createMode: null, covering: null, exportColumns: null, role: null, savedViews: null, technicalNotes: null, companies: null });
    assert.deepEqual(interfaceOf({}), { view: null, featuresOff: [], featuresOn: [], includeColleagues: false, compactLists: false, columns: null, createMode: null, covering: null, exportColumns: null, role: null, savedViews: null, technicalNotes: null, companies: null });
    // The role (1.66): kept when PO Boost knows it, and comes back with the interface.
    assert.deepEqual([interfaceOf({ role: 'monitor' }).role, interfaceOf({ role: 'boss' }).role], ['monitor', null]);
    assert.deepEqual([withInterface({}, { ...interfaceOf({}), role: 'both' }).role, withInterface({ role: 'create' }, { ...interfaceOf({}), role: 'boss' }).role], ['both', 'create']);
    assert.equal(interfaceOf({ createMode: 'page' }).createMode, 'page');
    assert.equal(withInterface({}, { ...interfaceOf({}), createMode: 'page' }).createMode, 'page', 'how a new PO is filled in comes back');
    assert.equal(withInterface({}, { ...interfaceOf({}), createMode: 'wizardly' }).createMode, undefined);
    const elsewhere = withInterface({ lang: 'en', company: '999001' }, { ...chosen, featuresOff: ['pace', 'forecasts'] });
    assert.deepEqual(elsewhere, { lang: 'en', company: '999001', view: 'advanced', features: { pace: false }, colleagues: true, dense: false },
      'the other settings kept; a feature this PO Boost does not know is left out');
  });

  it('keeps the payment options off until turned on, on a new or an existing profile (1.98)', () => {
    const existing = { view: 'advanced', features: { templates: false }, role: 'both', lang: 'fr' };
    for (const settings of [{}, existing, { view: 'simple' }]) assert.deepEqual(featuresOn(settings), []);
    for (const f of OPT_INS) assert.equal(optInOn(existing, f.id), false, f.id);
    const on = withFeature(withFeature(existing, 'payDelays', true), 'payStatus', true);
    assert.deepEqual(featuresOn(on), ['payStatus', 'payDelays'], 'in the order Settings lists them');
    assert.deepEqual(featuresOff(on), ['templates'], 'the other features are kept as they were');
    assert.equal(sameInterface(existing, on), false);
    assert.equal(optInOn({ ...on, view: 'simple' }, 'payStatus'), false, 'not in the simplified view');
    assert.deepEqual(withFeature(on, 'payStatus', false).features, { templates: false, payStatus: false, payDelays: true });
    // A backup of a profile with none on (every backup before 1.98) leaves this one's choice.
    assert.deepEqual(featuresOn(withInterface(on, { ...interfaceOf(existing), featuresOn: null })), ['payStatus', 'payDelays']);
    assert.deepEqual(featuresOn(withInterface({}, interfaceOf(on))), ['payStatus', 'payDelays']);
    // Restoring one that has one off says so, so that sync turns it off elsewhere too.
    assert.equal(withInterface(on, { ...interfaceOf(on), featuresOn: ['payDelays'] }).features.payStatus, false);
  });

  it('opens on Home unless the user chose another start page, and addresses a page with what it shows first', () => {
    assert.equal(startPageOf({}), 'home');
    assert.equal(startPageOf({ startPage: 'reports' }), 'reports');
    assert.equal(startPageOf({ startPage: 'templates' }), 'new', 'Templates (before 1.26) is now in New purchase order');
    assert.equal(startPageOf({ startPage: 'settings' }), 'home');
    assert.equal(startPageOf({ startPage: 'receipts' }), 'orders', 'Receipts (before 1.24) is now Purchase orders');
    assert.ok(START_PAGES.every((p) => PAGES.some((page) => page.id === p)));
    assert.equal(hrefOf('orders'), '#orders');
    assert.equal(hrefOf('orders', { show: 'approval', tab: null }), '#orders?show=approval');
  });

  it('puts each PO in the groups My purchase orders can show alone', () => {
    const groups = (life) => [...showOf(life)].sort();
    assert.deepEqual(groups({ phase: 'approval', tone: 'you' }), ['approval', 'you']);
    assert.deepEqual(groups({ phase: 'approval', tone: 'info' }), ['approval']);
    assert.deepEqual(groups({ phase: 'email', tone: 'you' }), ['receive', 'you']);
    assert.deepEqual(groups({ phase: 'partial' }), ['receive']);
    assert.deepEqual(groups({ phase: 'entry' }), ['entry']);
    assert.deepEqual(groups({ phase: 'refused' }), ['attention']);
    assert.deepEqual(groups({ phase: 'done' }), []);
  });
});
