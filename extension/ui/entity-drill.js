// Opening a PO from a supplier's or a department's page, or from a drill-down (1.66, ui/po-drill.js):
// openFact(ctx, fact, ledger) opens one PO's details (`fact`: lib/insights.js facts) as the lists do; poButton(ctx, fact,
// ledger, onOpen) is its number as a button.
import { h } from './dom.js';
import { t } from '../lib/i18n.js';
import { ledgerOf } from '../lib/ledger.js';
import { orderFromLedger, closedEntryOf } from '../lib/stages.js';
import { poKey } from '../lib/po-key.js';
import { inScope } from '../lib/companies.js';
import { openPoDetails } from '../views/po-details.js';

// A PO's details: as Talentia's lists hold it (its usual lists, then its lists of POs received in full or closed), else
// as the ledger kept it once closed; a PO still open that no list holds now (signed out) opens in Purchase orders.
export function openFact(ctx, f, ledger) {
  const service = ctx.service;
  const same = (o) => String(o.number) === f.number && (!o.company || o.company === f.company);
  const live = (service.orders || []).find(same);
  if (live) return openPoDetails(ctx, live, {});
  const closed = inScope(service.closedOrders?.company, f.company) && service.closedOrders ? (service.closedOrders.orders || []).find(same) : null;
  if (closed) {
    const entry = closedEntryOf(closed);
    const on = entry.closedOn || entry.lastReceipt;
    return openPoDetails(ctx, { ...closed, ledger: entry, goneAt: on ? new Date(`${on}T00:00:00`).getTime() : null }, {});
  }
  const e = ledgerOf(ledger)[poKey(f.company, f.number)];
  if (e && (e.goneAt || e.listedAs)) return openPoDetails(ctx, orderFromLedger(e), { archived: true });
  return ctx.navigate('orders', { stage: f.state === 'open' ? 'active' : f.state === 'completed' ? 'closed' : 'approval', po: f.number, company: f.company });
}

export const poButton = (ctx, f, ledger, onOpen = null) => h('button', {
  type: 'button', class: 'po-link', 'aria-label': t('ra.open', { po: f.number }), 'data-testid': 'po-open',
  onclick: () => {
    onOpen?.();
    openFact(ctx, f, ledger);
  },
}, f.number);
