// The lists PO Boost last read, shown the moment it opens (1.66, lib/list-snapshot.js): loaded before anything is drawn,
// kept again each time Talentia's lists are read live, marked "as of" their time wherever they show until the live lists
// replace them. Talentia's full list is read as PO Boost connects only when due (TalentiaService.wantsFullList: older
// than 6 hours, or a PO left the usual lists since). Automatic reads wait while PO Boost's tab is hidden; shown again,
// the lists are read once when older than LISTS_STALE_MS (lib/visibility.js).
// What is kept is never what a write starts from: pages offer no receipt on a row shown from it, and every write reads
// Talentia first, as always.
import * as store from '../lib/store.js';
import { snapshotOf, withLists, withClosed, fullListDue, lastLeftAt, splitSnapshot, joinSnapshot, FULL_LIST_MAX_AGE } from '../lib/list-snapshot.js';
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
  // The full lists as stored (1.81): written again only when one of them changed (a full list read, or one gone).
  // A snapshot of an earlier version (its full lists in the one key) has none stored apart yet.
  const moving = Object.values(lists?.companies || {}).some((e) => e?.closed);
  let fullWritten = moving ? new Map() : fullsOf(ctx.keptLists);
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

  const save = (fn) => {
    // In memory at once (a later sign-out shows the latest), in the browser a moment later, once for several reads.
    ctx.keptLists = fn(ctx.keptLists);
    persist();
  };
  const persist = debounce(() => {
    if (ctx.stale) return;
    const value = ctx.keptLists;
    // Written packed (1.79): a full list's older POs compact (lib/list-snapshot.js packSnapshot); in two keys (1.81).
    const fulls = fullsOf(value);
    const writeFull = !sameFulls(fulls, fullWritten);
    const { lists: listsOut, full: fullOut } = splitSnapshot(value, { full: writeFull });
    if (writeFull) {
      fullWritten = fulls;
      store.set(store.KEYS.listSnapshotFull, fullOut).catch(() => { fullWritten = new Map(); });
    }
    store.set(store.KEYS.listSnapshot, listsOut).catch(() => {});
  }, 1000);
  service.addEventListener('orders', () => {
    if (service.state.status !== 'connected' || service.receptionLoading) return;
    if (service.receptionListOk == null && service.state.receptions !== false) return;
    const company = service.scope;
    const orders = service.orders || [];
    const complete = service.ordersComplete === true && (service.receptionListOk === true || service.state.receptions === false);
    const reads = service.listReads || {};
    const diag = [...(reads.entry?.parts || []), ...(reads.reception?.parts || [])];
    save((kept) => withLists(kept, { origin, company, orders, complete, receptionOk: service.receptionListOk, diag }));
  });
  service.addEventListener('closed', (e) => {
    const closed = e.detail;
    if (!isMap(closed) || !closed.ok || closed.company !== service.scope) return;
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

// Each company's full list as kept (the same object while unchanged: lib/list-snapshot.js), to tell whether to write it.
const fullsOf = (kept) => new Map(Object.entries(kept?.companies || {}).filter(([, e]) => e?.closed).map(([c, e]) => [c, e.closed]));
const sameFulls = (a, b) => a.size === b.size && [...a].every(([c, x]) => b.get(c) === x);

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

// Whether a PO of `company` left the usual lists after `at` (lib/list-snapshot.js lastLeftAt).
export function leftSince(ctx, company, at, { ledger = null } = {}) {
  return Math.max(ctx.leftAt?.[company] || 0, ledger ? lastLeftAt(ledger, company) : 0) > at;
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
