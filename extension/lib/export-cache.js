// What an export for a companion read of each PO (1.82, KEYS.exportCache): its lines and history as Talentia gave them,
// when, and what Talentia's list said of the PO then (`sig`). The next export takes them again for a PO its list still
// says the same of, read at most REUSE_DAYS ago, instead of reading it again: only the POs that changed are read.
// Approved POs only (their lines change only through receipts, which their list row says); a PO being entered or in
// approval is always read again. Only in this browser: never in backups, never sent; forgotten for another Talentia.
// Also what the last export covered (`last`), said before the next one.
import { poKey } from './po-key.js';

export const EXPORT_CACHE = Object.freeze({ reuseDays: 7, keepDays: 60, max: 5000 });
const DAY = 864e5;
const REUSABLE_SOURCES = new Set(['reception', 'received', 'closed']);

// What Talentia's list says of `order` that its lines and history follow: a receipt, an invoice, a closing, a block, a
// change of label or amount all change it.
export function exportSig(order) {
  const r = order?.raw || {};
  return JSON.stringify([order?.id ?? '', order?.source ?? '', order?.status ?? '', order?.amount ?? 0, order?.received ?? 0, order?.invoiced ?? 0,
    String(r.dateReception ?? ''), String(r.receptionBy ?? ''), String(r.isSolde ?? ''), String(r.isBloque ?? ''), String(r.dateSolde ?? ''),
    String(r.isReceptionManuelle ?? ''), String(order?.description ?? '')]);
}

export const exportKey = (order) => poKey(order?.company, order?.number);

export function exportCacheOf(stored) {
  const items = stored && typeof stored === 'object' && stored.v === 1 && stored.items && typeof stored.items === 'object' ? stored.items : {};
  const last = stored?.v === 1 && stored.last && typeof stored.last === 'object' ? stored.last : null;
  return { v: 1, items, last };
}

// The read kept of `order` an export may take again on `now`, else null.
export function reusableRead(cache, order, now = Date.now()) {
  if (!REUSABLE_SOURCES.has(order?.source)) return null;
  const e = cache?.items?.[exportKey(order)];
  if (!e || e.sig !== exportSig(order) || !Number.isFinite(e.at) || now - e.at > EXPORT_CACHE.reuseDays * DAY || now < e.at) return null;
  return e;
}

// `cache` with this export's reads (`reads`: key → { sig, at, lines, history }) and what it covered (`last`): entries
// neither read nor taken again for EXPORT_CACHE.keepDays forgotten, EXPORT_CACHE.max at most (those read last).
export function withExportReads(cache, reads, { now = Date.now(), last = null } = {}) {
  const items = { ...(exportCacheOf(cache).items) };
  for (const [k, e] of Object.entries(reads || {})) items[k] = { ...e, used: now };
  return compactExportCache({ v: 1, items, last: last || exportCacheOf(cache).last }, now);
}

export function compactExportCache(stored, now = Date.now()) {
  if (!stored || typeof stored !== 'object') return stored;
  const { items, last } = exportCacheOf(stored);
  const kept = Object.entries(items).filter(([, e]) => e && Number.isFinite(e.at) && now - Math.max(e.at, Number(e.used) || 0) <= EXPORT_CACHE.keepDays * DAY)
    .sort((a, b) => b[1].at - a[1].at).slice(0, EXPORT_CACHE.max);
  if (kept.length === Object.keys(items).length && stored.v === 1) return stored;
  return { v: 1, items: Object.fromEntries(kept), last };
}
