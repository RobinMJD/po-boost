// PO Boost's icon (1.66, lib/badge.js): what Home counts (the user's POs with a receipt due, those waiting for them in
// VDoc) kept in this browser, for background.js to show on the icon and remind from. Counted again as Talentia's lists,
// VDoc, the settings or this browser's data change, and every half hour while connected; written only when something
// changed (or once an hour, to say the counts are current). While Talentia's session is over, the last counts stay
// (background.js says them "as of" their day, and forgets them after 3 days); none when the user has no access to POs.
// "Delete all data" forgets them with the rest. Never started in the demo (app.js).
import * as store from '../lib/store.js';
import { t, tn } from '../lib/i18n.js';
import { debounce } from './dom.js';
import { lifeOf, receiptDueOf, dayMonth } from './lifecycle.js';
import { matchSentRecords, showOf } from '../lib/lifecycle.js';
import { coveringOf, ownOrCovered } from '../lib/cover.js';
import { marksOf } from '../lib/marks.js';
import { alertDaysOf, receiptDueDay } from '../lib/receipt-months.js';
import { todayIso } from '../lib/format.js';
import { BADGE_KEY, badgeCounts, badgeTexts, badgeState, readBadgeState, sameBadge } from '../lib/badge.js';
import { everyWhileShown } from '../lib/visibility.js';

const WATCHED = [store.KEYS.settings, store.KEYS.history, store.KEYS.marks, store.KEYS.receiptMonths];

export function watchIconBadge(ctx) {
  let chain = Promise.resolve();
  const run = (fn) => { chain = chain.then(fn).catch(() => {}); };
  const later = debounce(() => run(count), 400);

  async function count() {
    const service = ctx.service;
    const status = service.state.status;
    if (ctx.stale) return;
    if (status === 'no_access') {
      await store.update(BADGE_KEY, () => null, null);
      return;
    }
    // Approved POs still on their way, or their list not read: the last counts stay.
    if (status !== 'connected' || service.receptionLoading || (service.receptionListOk !== true && service.state.receptions !== false)) return;
    const [history, marks] = await Promise.all([store.get(store.KEYS.history, []), store.get(store.KEYS.marks, null)]);
    const orders = service.orders || [];
    const { byOrder } = matchSentRecords(Array.isArray(history) ? history : [], orders);
    const covering = coveringOf(ctx.settings);
    const kept = marksOf(marks);
    const rows = orders.map((o) => ({ mine: ownOrCovered(o, covering, kept), show: showOf(lifeOf(ctx, { order: o, sent: byOrder.get(o) })) }));
    const vdoc = ctx.vdoc?.enabled ? ctx.vdoc.state.status : 'off';
    const counts = badgeCounts(rows, { approvalsKnown: vdoc === 'ok' });
    const company = service.company || '';
    const month = todayIso().slice(0, 7);
    const deadline = receiptDueDay(month, receiptDueOf(ctx.settings));
    const soon = alertDaysOf(ctx.settings).soon;
    await store.update(BADGE_KEY, (stored) => {
      const before = readBadgeState(stored);
      // VDoc reading again: what it said last stays meanwhile.
      const approvals = counts.approvals == null && vdoc === 'loading' && before?.company === company ? before.approvals : counts.approvals;
      const at = Date.now();
      const texts = badgeTexts({ receipts: counts.receipts, approvals, deadline, at }, { t, tn, day: dayMonth });
      const next = badgeState({ receipts: counts.receipts, approvals, company, month, deadline, soon, texts, at });
      return sameBadge(before, next) ? stored : next;
    }, null);
  }

  ctx.service.addEventListener('orders', later);
  ctx.service.addEventListener('state', later);
  ctx.vdoc?.addEventListener('change', later);
  store.onChange((changes) => { if (WATCHED.some((key) => changes[key])) later(); });
  // Not while PO Boost's tab is hidden: once as it shows again (1.66).
  everyWhileShown(later, 30 * 60e3);
  return { count: later };
}
