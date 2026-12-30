// The lists PO Boost last read, shown the moment it opens (1.66, lib/list-snapshot.js): loaded before anything is drawn,
// kept again each time Talentia's lists are read live, marked "as of" their time wherever they show until the live lists
// replace them. Talentia's full list is read as PO Boost connects only when due (TalentiaService.wantsFullList: older
// than 6 hours, or a PO left the usual lists since). Automatic reads wait while PO Boost's tab is hidden; shown again,
// the lists are read once when older than LISTS_STALE_MS (lib/visibility.js).
// What is kept is never what a write starts from: pages offer no receipt on a row shown from it, and every write reads
// Talentia first, as always.
import * as store from '../lib/store.js';
import { snapshotOf, withLists, withClosed, mergeKept, fullListDue, lastLeftAt, leftUnread, joinSnapshot, FULL_LIST_MAX_AGE } from '../lib/list-snapshot.js';
import { fullListAt, fullListCut } from '../lib/ledger.js';
import { onShown } from '../lib/visibility.js';
import { dateFormat, localeOf } from '../lib/format.js';
import { t, getLanguage } from '../lib/i18n.js';
import { debounce, h, icon } from './dom.js';

// Talentia's usual lists, read again by themselves as the tab shows when older than this.
export const LISTS_STALE_MS = 10 * 60e3;

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const keyOf = (o) => `${o.company || ''}|${o.number || ''}`;

// Loads what is kept (resolves once it is in `ctx.keptLists`), then keeps the lists as they are read, and tells the
// service whether to read the full list as it connects. `origin`: Talentia's address (another one's lists are not shown).
export async function installLastLists(ctx, { origin = '' } = {}) {
  const service = ctx.service;
  const [lists, full] = await Promise.all([store.KEYS.listSnapshot, store.KEYS.listSnapshotFull].map((k) => store.get(k, null).catch(() => null)));
  ctx.keptLists = snapshotOf(joinSnapshot(lists, full), { origin });
  // A snapshot of an earlier version (its full lists in the one key): moved to their own key at the first save.
  let moving = Object.values(lists?.companies || {}).some((e) => e?.closed);
  // The companies whose lists were kept last (1.71: one key for those listed together), until connected.
  ctx.keptScope = newestScope(ctx.keptLists);
  // What the lists were as this connection began: what "a PO left them" is told against.
  let before = null;
  let wasConnected = false;
  service.addEventListener('state', () => {
    const connected = service.state.status === 'connected';
    if (connected && !wasConnected) before = ctx.keptLists.companies[service.scope] || null;
    wasConnected = connected;
  });
  // The ledger's time of each company's full list, as seen when PO Boost last connected (fullListReadAt).
  ctx.ledgerFullAt = {};
  // Whether that ledger may lack POs an earlier version dropped (1.92, lib/ledger.js).
  ctx.ledgerCut = {};
  service.wantsFullList = async (company) => {
    const ledger = await store.get(store.KEYS.ledger, null).catch(() => null);
    ctx.ledgerFullAt = { ...ctx.ledgerFullAt, [company]: fullListAt(ledger, company) };
    ctx.ledgerCut = { ...ctx.ledgerCut, [company]: fullListCut(ledger, company) };
    noteLeft(ctx, company, ledger);
    const complete = service.ordersComplete === true && service.receptionListOk === true;
    const kept = before && company === service.scope ? before : ctx.keptLists.companies[company] || null;
    return fullListDue({ company, ledger, kept, live: service.orders, complete }) != null;
  };

  // What was last kept of each company: an event with nothing new (an owner's name, nothing read) writes nothing.
  const usualSaved = new Map();
  const fullSaved = new Map();
  // The companies whose lists changed and are not written yet.
  let usualDue = new Set();
  let fullDue = new Set();
  const save = (fn) => {
    // In memory at once (a later sign-out shows the latest), in the browser a moment later, once for several reads.
    ctx.keptLists = fn(ctx.keptLists);
    persist();
  };
  const persist = debounce(() => {
    if (ctx.stale) return;
    const mine = ctx.keptLists;
    const due = { usual: usualDue, full: fullDue };
    usualDue = new Set();
    fullDue = new Set();
    // Merged with what other tabs kept (lib/list-snapshot.js mergeKept); written in two keys (1.81), the full lists
    // read and written only when this tab has one to keep.
    let written;
    if (due.full.size || moving) {
      written = store.updateMany([store.KEYS.listSnapshot, store.KEYS.listSnapshotFull], (current) => {
        const next = mergeKept(current[store.KEYS.listSnapshot], current[store.KEYS.listSnapshotFull] ?? null, mine, due);
        return { [store.KEYS.listSnapshot]: next.lists, ...(next.full === undefined ? {} : { [store.KEYS.listSnapshotFull]: next.full }) };
      }).then(() => { moving = false; });
    } else {
      written = store.update(store.KEYS.listSnapshot, (current) => mergeKept(current, undefined, mine, due).lists, null);
    }
    written.catch(() => {
      // Tried again at the next event.
      for (const c of due.usual) { usualSaved.delete(c); usualDue.add(c); }
      for (const c of due.full) { fullSaved.delete(c); fullDue.add(c); }
    });
  }, 1000);
  service.addEventListener('orders', () => {
    if (service.state.status !== 'connected' || service.receptionLoading) return;
    if (service.receptionListOk == null && service.state.receptions !== false) return;
    const company = service.scope;
    const orders = service.orders || [];
    const complete = service.ordersComplete === true && (service.receptionListOk === true || service.state.receptions === false);
    // Kept with the time Talentia's lists were read (service.ordersAt), not the time of this event; a company of the
    // scope not read yet: not kept.
    const at = service.ordersAt;
    if (!at) return;
    const now = [orders, at, complete, service.receptionListOk];
    if (usualSaved.get(company)?.every((v, i) => v === now[i])) return;
    usualSaved.set(company, now);
    usualDue.add(company);
    const reads = service.listReads || {};
    const diag = [...(reads.entry?.parts || []), ...(reads.reception?.parts || [])];
    save((kept) => withLists(kept, { origin, company, orders, complete, receptionOk: service.receptionListOk, diag, at }));
  });
  service.addEventListener('closed', (e) => {
    const closed = e.detail;
    if (!isMap(closed) || !closed.ok || closed.company !== service.scope || fullSaved.get(closed.company) === closed) return;
    fullSaved.set(closed.company, closed);
    fullDue.add(closed.company);
    save((kept) => withClosed(kept, { origin, company: closed.company, closed }));
  });

  // Shown again: the lists read once when old (their pages, the badge, the locks and the owners follow), and the page
  // drawn again (what waited for the tab, VDoc and the full list, as each page reads them).
  onShown(() => {
    if (service.state.status !== 'connected' || ctx.stale) return;
    if (!ctx.sending && !service.receptionLoading && Date.now() - (service.ordersAt || 0) > LISTS_STALE_MS) service.refreshOrders().catch(() => {});
    ctx.onOrdersChange?.();
  });
}

const newestScope = (kept) => Object.entries(kept?.companies || {}).sort((a, b) => (Number(b[1].at) || 0) - (Number(a[1].at) || 0))[0]?.[0] || '';

// The lists a page shows (1.66): Talentia's as read live; until they are, those kept (lib/list-snapshot.js). Connected,
// the approved POs still on their way: the live entry list with the approved POs kept. `company`: the companies listed
// (1.71, their scope key: lib/companies.js), else those kept last.
//   { company, orders, keptAt (null: all live), stale (Set of the orders shown from what is kept),
//     closed: { orders, at, kept (from what is kept: not read in this page), ok } | null }
export function shownLists(ctx) {
  const service = ctx.service;
  const snap = ctx.keptLists?.companies || {};
  const company = service.scope || ctx.settings?.company || newestScope(ctx.keptLists);
  const kept = snap[company] || null;
  const connected = service.state.status === 'connected';
  let orders = [];
  let keptAt = null;
  let stale = new Set();
  if (connected && !service.receptionLoading) orders = service.orders || [];
  else if (connected) {
    const live = service.orders || [];
    const listed = new Set(live.map(keyOf));
    const receipts = kept?.at ? kept.orders.filter((o) => o.source === 'reception' && !listed.has(keyOf(o))) : [];
    orders = receipts.length ? [...live, ...receipts] : live;
    stale = new Set(receipts);
    keptAt = receipts.length ? kept.at : null;
  } else if (kept?.at) {
    orders = kept.orders;
    stale = new Set(orders);
    keptAt = kept.at;
  }
  const live = connected && service.closedOrders?.company === company ? service.closedOrders : null;
  const closed = live ? { orders: live.orders || [], at: live.at, kept: false, ok: live.ok !== false }
    : kept?.closed ? { orders: kept.closed.orders, at: kept.closed.at, kept: true, ok: true } : null;
  return { company, orders, keptAt, stale, closed };
}

// When `company`'s Talentia full list was last read in full, as far as this page knows (1.66): read live here (its
// failures not counted), kept with the lists (lib/list-snapshot.js), or the ledger's time (`ledger`, else as seen when PO
// Boost connected); null when never.
export function fullListReadAt(ctx, company, { ledger = null } = {}) {
  const live = ctx.service.closedOrders;
  // Read in part (1.79): not read, whatever its time.
  const kept = ctx.keptLists?.companies?.[company]?.closed;
  if (live?.company === company && live.ok !== false && live.complete === false) return null;
  if (!(live?.company === company && live.ok !== false)) {
    if (kept && kept.complete !== true) return null;
    // The ledger lost POs to an earlier version (1.92): the lists kept do not stand for it.
    if (ledger ? fullListCut(ledger, company) : ctx.ledgerCut?.[company]) return null;
  }
  const times = [
    live?.company === company && live.ok !== false ? live.at : 0,
    kept?.complete === true ? kept.at : 0,
    ledger ? fullListAt(ledger, company) : 0,
    ctx.ledgerFullAt?.[company],
  ].map(Number).filter((n) => Number.isFinite(n) && n > 0);
  return times.length ? Math.max(...times) : null;
}

// Kept in memory for the pages opened after the ledger is written (ctx.ledgerFullAt's way).
export function noteLeft(ctx, company, ledger) {
  ctx.leftAt = { ...ctx.leftAt, [company]: Math.max(ctx.leftAt?.[company] || 0, lastLeftAt(ledger, company)) };
}

// Whether a PO of `company` left the usual lists since the full list was read, at `at` (lib/list-snapshot.js leftUnread).
export function leftSince(ctx, company, at, { ledger = null } = {}) {
  return leftUnread(Math.max(ctx.leftAt?.[company] || 0, ledger ? lastLeftAt(ledger, company) : 0), at);
}

// Whether it is recent enough not to be read again as a page opens (1.66: FULL_LIST_MAX_AGE, the rule PO Boost connects
// by) and no PO left the usual lists since: it is shown "as of" its time; Refresh reads it always.
export function fullListRecent(ctx, company, options) {
  const at = fullListReadAt(ctx, company, options);
  return at != null && Date.now() - at <= FULL_LIST_MAX_AGE && !leftSince(ctx, company, at, options);
}

// When something was read, as said beside it: its time today, else its day and time.
export function asOfTime(at) {
  const d = new Date(at);
  const today = d.toDateString() === new Date().toDateString();
  return dateFormat(localeOf(getLanguage()), today ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d);
}

// "as of 09:12", what is shown being older than what Talentia says now (its tooltip says so).
export function asOfMark(at, { testId = 'as-of', tip = 'ls.asOfTip' } = {}) {
  const when = asOfTime(at);
  return h('span', { class: 'as-of', 'data-testid': testId, 'data-at': String(at), 'data-tip': t(tip, { when }) }, icon('clock', { size: 12 }), t('ls.asOf', { when }));
}
