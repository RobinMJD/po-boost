// Talentia's full list of POs (1.65): its receipts function's "Tous" (the usual list, its POs received in full and its
// closed ones), read for the Finance pages as Purchase orders reads it for Closed and All: once signed in, again after 10
// minutes, or on a Refresh. app.js keeps what it says in the ledger; the page then reads the ledger again
// (ctx.onLedgerChange), its figures counting the POs received in full or closed PO Boost never saw open.
import { h, icon } from './dom.js';
import { toast, dataWait } from './components.js';
import { t, getLanguage, errorText } from '../lib/i18n.js';
import { displayDateTime } from '../lib/format.js';
import { STATE_FILTERS } from '../lib/insights.js';

export const FULL_LIST_FRESH = 10 * 60e3;

const connected = (service) => service.state.status === 'connected';
const reading = (service) => !!service.closedLoading;
// This company's last read, if any.
const knownOf = (service) => (service.closedOrders && service.closedOrders.company === service.company ? service.closedOrders : null);

// Each read in flight, as one promise that never fails (a page waiting on it is drawn again once it ends).
const settled = new WeakMap();
const quietOf = (run) => {
  if (!settled.has(run)) settled.set(run, run.then(() => true, () => false));
  return settled.get(run);
};
// When a read begun here threw (a sign-out), by service: not tried again by itself for 10 minutes (no loop).
const failed = new WeakMap();

// Reads it when signed in and this company's last read is missing or older than 10 minutes (`force`: anyway), unless a
// read is on its way (that one is waited for). Resolves once it ends (false: it failed); null when nothing is read. A
// failure thrown (a sign-out) is said once; one Talentia answered is said where the figures say what they cover.
export function readFullList(ctx, { force = false } = {}) {
  const service = ctx.service;
  if (!connected(service) || typeof service.loadClosedOrders !== 'function') return null;
  if (reading(service)) return quietOf(service.closedLoading);
  const known = knownOf(service);
  if (!force && known && Date.now() - known.at < FULL_LIST_FRESH) return null;
  const last = failed.get(service);
  if (!force && last && last.company === service.company && Date.now() - last.at < FULL_LIST_FRESH) return null;
  const company = service.company;
  const run = service.loadClosedOrders();
  run.then(() => failed.delete(service), (err) => {
    failed.set(service, { company, at: Date.now() });
    toast(errorText(err), 'bad', 6000);
  });
  return quietOf(run);
}

// A page's way to it: `redraw` once a read it saw begin ends (once per read, whatever the number of draws meanwhile).
export function followFullList(ctx, redraw) {
  let watched = null;
  return (options = {}) => {
    const run = readFullList(ctx, options);
    if (run && run !== watched) {
      watched = run;
      run.then(() => {
        if (watched === run) watched = null;
        redraw();
      });
    }
    return run;
  };
}

// Whether it is being read, or its last read failed (signed in); else null.
export function fullListStatus(ctx) {
  const service = ctx.service;
  if (!connected(service)) return null;
  if (reading(service)) return h('span', { class: 'fl-status', 'data-testid': 'full-list-reading' }, dataWait(t('fl.reading'), { testId: 'full-list-wait' }), ' ', t('fl.reading'));
  if (knownOf(service)?.ok === false) return h('span', { class: 'fl-status bad', 'data-testid': 'full-list-failed' }, icon('alert', { size: 13 }), ' ', t('fl.failed'));
  return null;
}

// What the figures cover of it, for the page's note (`full`: when the ledger last kept the full list, lib/insights.js
// coverage.full): every PO it lists, read then; or how POs received in full or closed come in. Then its status.
export function fullListNote(ctx, full) {
  const status = fullListStatus(ctx);
  return h('span', { class: 'fl-note', 'data-testid': 'full-list' }, full
    ? h('span', { 'data-testid': 'full-list-at' }, t('ov.cov.full', { at: displayDateTime(full, getLanguage()) }))
    : h('span', { 'data-testid': 'full-list-none' }, t('ov.cov.open')), status ? ' ' : null, status);
}

// The status filter of the Finance pages: every PO, or those of one state (lib/insights.js STATE_FILTERS).
export const stateLabel = (id) => (id === 'all' ? t('ov.state.all') : t(`ana.state.${id}`));
export const keptState = (key) => (STATE_FILTERS.includes(sessionStorage.getItem(key)) ? sessionStorage.getItem(key) : 'all');

// A select of it, as the period's (`label.ov-period`): `testId`, the choice `value`, `onChange(next)`.
export function stateSelect({ testId, value, onChange }) {
  const select = h('select', { class: 'input', id: testId, 'data-testid': testId, onchange: (e) => onChange(e.target.value) },
    ...STATE_FILTERS.map((id) => h('option', { value: id }, stateLabel(id))));
  select.value = value;
  return h('label', { class: 'ov-period ov-state' }, h('span', { class: 'sr-only' }, t('ov.state')), icon('filter', { size: 16 }), select);
}
