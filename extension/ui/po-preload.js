// A PO read ahead while the pointer rests on its row (1.66), kept for this page (TalentiaService.keepDetail) so that its
// page shows it at once: an approved PO's receipts and invoices (its "Révision" page, a read from the receipts list).
// Never its view ("Visualiser"): opening it moves the PO's texts to its working copy (README §7.8), and a pointer resting
// on a row is not the user's decision; its lines (only its view shows them) and its files (from its view) are read ahead
// only for a PO whose view this page opened already (TalentiaService.viewedOnce). No receipt page, nothing locked.
// After PRELOAD_REST_MS on the row; one PO at a time (the last one asked meanwhile next), PRELOAD_PER_MINUTE at most;
// never while something is being written
// to Talentia (a PO, files, a receipt: their Web Locks, lib/store.js isSending), while the tab is hidden, signed out, or
// for what is kept already.
import { isSending } from '../lib/store.js';
import { tabHidden } from '../lib/visibility.js';

export const PRELOAD_REST_MS = 300;
export const PRELOAD_PER_MINUTE = 6;

const withHistory = (order) => ['reception', 'received', 'closed'].includes(order?.source);

export function createPreloader(ctx, { now = Date.now, held = async () => (await globalThis.navigator?.locks?.query?.())?.held || [] } = {}) {
  let running = false;
  let next = null;
  const recent = [];
  const kept = (kind, order) => ctx.service.cachedDetail?.(kind, order) !== undefined;

  // Resolves to whether `order` was read now (false too when it is read after the one being read).
  async function preload(order) {
    const service = ctx.service;
    if (running && order?.number) next = order;
    if (running || !order?.number || !order.id || service.state.status !== 'connected' || tabHidden() || ctx.sending || ctx.attaching > 0) return false;
    const history = withHistory(order) && !kept('history', order);
    const lines = service.viewedOnce?.(order) === true && !kept('lines', order);
    if (!history && !lines) return false;
    const at = now();
    while (recent.length && at - recent[0] > 60e3) recent.shift();
    if (recent.length >= PRELOAD_PER_MINUTE) return false;
    running = true;
    try {
      if (isSending(await held())) return false;
      recent.push(at);
      if (history) await service.orderHistory(order);
      if (lines && !isSending(await held())) await service.orderLines(order);
      return true;
    } catch {
      return false;
    } finally {
      running = false;
      const queued = next;
      next = null;
      if (queued && queued !== order) preload(queued);
    }
  }

  // The rows of `root` (tr[data-key]): `orderOf(tr)` gives a row's PO (null: not read ahead). Returns how to stop.
  function watch(root, orderOf) {
    let timer = null;
    let over = null;
    const onOver = (e) => {
      const tr = e.target instanceof Element ? e.target.closest('tr[data-key]') : null;
      if (tr === over) return;
      over = tr;
      clearTimeout(timer);
      if (!tr) return;
      timer = setTimeout(() => {
        const order = orderOf(tr);
        if (order && tr.isConnected) preload(order);
      }, PRELOAD_REST_MS);
    };
    const onLeave = () => {
      over = null;
      clearTimeout(timer);
    };
    root.addEventListener('pointerover', onOver);
    root.addEventListener('pointerleave', onLeave);
    return () => {
      clearTimeout(timer);
      next = null;
      root.removeEventListener('pointerover', onOver);
      root.removeEventListener('pointerleave', onLeave);
    };
  }

  return { preload, watch };
}
