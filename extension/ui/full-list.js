// Talentia's full list of POs (1.65): its receipts function's "Tous" (the usual list, its POs received in full and its
// closed ones), read for the Finance pages as Purchase orders reads it for Closed and All: once signed in unless read in the
// last 6 hours (1.66: in this page, kept with the lists, or as the ledger says; its time is said), or on a Refresh.
// Connecting reads it too when due, behind the approved POs (1.66, lib/talentia/service.js): a page opening meanwhile
// follows that read. app.js keeps what it says in the ledger; the page then reads the ledger again
// (ctx.onLedgerChange), its figures counting the POs received in full or closed PO Boost never saw open.
import { h, icon } from './dom.js';
import { pickList } from './list-field.js';
import { toast, dataWait } from './components.js';
import { t, getLanguage, errorText } from '../lib/i18n.js';
import { displayDateTime } from '../lib/format.js';
import { STATE_FILTERS } from '../lib/insights.js';
import { tabHidden } from '../lib/visibility.js';
import { fullListRecent, leftSince } from './last-lists.js';

export const FULL_LIST_FRESH = 10 * 60e3;

const connected = (service) => service.state.status === 'connected';
const reading = (service) => !!service.closedLoading;
// This company's last read, if any.
const knownOf = (service) => (service.closedOrders && service.closedOrders.company === service.scope ? service.closedOrders : null);
// When the last try to read this company's full list failed, 0 when it did not: the read said so, or ended with nothing
// (the owner not confirmed, 1.101.1), the rows read before kept.
export function fullListFailedAt(service) {
  const nothing = service.closedFailure;
  if (nothing && nothing.company === service.scope && nothing.generation === service.generation) return nothing.at;
  const known = knownOf(service);
  return known?.ok === false ? known.at : 0;
}

// Each read in flight, as one promise that never fails (a page waiting on it is drawn again once it ends).
const settled = new WeakMap();
const quietOf = (run) => {
  if (!settled.has(run)) settled.set(run, run.then(() => true, () => false));
  return settled.get(run);
};
// When a read begun here threw (a sign-out), by service: not tried again by itself for 10 minutes (no loop).
const failed = new WeakMap();

// Reads it when signed in and this company's last read in full is older than 6 hours, not known, or from before a PO left
// the usual lists (1.66, `ledger`: the page's, else as seen since PO Boost connected; `force`: anyway), unless a read is on
// its way (that one is waited for). One that Talentia answered with a failure is not read again by itself for 10 minutes. Resolves once it ends (false: it
// failed); null when nothing is read. A failure thrown (a sign-out) is said once; one Talentia answered is said where
// the figures say what they cover. Not by itself while PO Boost's tab is hidden (1.66): the page is drawn again as it
// shows, and reads it then.
export function readFullList(ctx, { force = false, ledger = null } = {}) {
  const service = ctx.service;
  if (!connected(service) || typeof service.loadClosedOrders !== 'function') return null;
  if (reading(service)) return quietOf(service.closedLoading);
  if (!force && tabHidden()) return null;
  const known = knownOf(service);
  const tried = known && Date.now() - known.at < FULL_LIST_FRESH && (known.ok === false || !leftSince(ctx, service.scope, known.at, { ledger }));
  if (!force && (tried || Date.now() - fullListFailedAt(service) < FULL_LIST_FRESH || fullListRecent(ctx, service.scope, { ledger }))) return null;
  const last = failed.get(service);
  if (!force && last && last.company === service.scope && Date.now() - last.at < FULL_LIST_FRESH) return null;
  const company = service.scope;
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
  if (reading(service)) {
    // Several companies' takes longer (1.71): said so.
    const text = service.companies?.length > 1 ? t('fl.readingMany', { n: service.companies.length }) : t('fl.reading');
    return h('span', { class: 'fl-status', 'data-testid': 'full-list-reading' }, dataWait(text, { testId: 'full-list-wait' }), ' ', text);
  }
  if (fullListFailedAt(service)) return h('span', { class: 'fl-status bad', 'data-testid': 'full-list-failed' }, icon('alert', { size: 13 }), ' ', t('fl.failed'));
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

// A list of it, as the period's (`.ov-period`): `testId`, the choice `value`, `onChange(next)`.
export function stateList({ testId, value, onChange }) {
  return h('div', { class: 'ov-period ov-state' }, icon('filter', { size: 16 }),
    pickList({ id: testId, testId, label: t('ov.state'), sized: true, value, options: STATE_FILTERS.map((id) => ({ value: id, label: stateLabel(id) })), onChange }).el);
}
