// What each organization setting turns on (1.95): one list for the popup about those missing and for Settings →
// Organization (both in ui/org-notice.js). Companion apps and services have their own cards. A later setting adds an
// entry here and its texts (orgst.<id>.name, .on and .miss); its id, never renamed, also keeps the popup from
// announcing it twice.
// Status: 'on' configured; 'off' the features don't work; 'limited' they work partly; 'default' PO Boost's own values or
// Talentia's lists apply (never announced).
// `feature`: the feature it serves; `onlyWith`: announced only while the user has that one on (the others serve more
// than their feature: VDoc also gives the PO PDF with approvals off).
import { isOn } from './features.js';

// The receipt defaults a user sees (askReason and dayRateRange serve the companion's receipt plans only).
const RECEIPT_FIELDS = ['fiscalYearStart', 'yearEndDay', 'validationDay'];

export const ORG_ITEMS = Object.freeze([
  { id: 'vdoc', icon: 'users', feature: 'approvals', status: (org) => (org.vdoc ? 'on' : 'off') },
  { id: 'vdocTasks', icon: 'list', feature: 'approvals', needs: 'vdoc', status: (org) => (org.vdoc.tasksBlock ? 'on' : 'limited') },
  { id: 'vdocMail', icon: 'send', feature: 'approvals', needs: 'vdoc', status: (org) => (org.vdoc.approvedState || org.vdoc.mailWord ? 'on' : 'limited') },
  // The invoices table (1.95): the PO PDF of POs VDoc's order list does not show.
  { id: 'vdocInvoices', icon: 'fileText', feature: 'approvals', needs: 'vdoc', status: (org) => (org.vdoc.invoices ? 'on' : 'limited') },
  // What that table says of payments (1.98): invoiced and paid in Budgets, and the payment options of Settings.
  { id: 'vdocPayments', icon: 'wallet', needs: 'vdoc', onlyWith: 'budgets', status: (org) => (org.vdoc.invoices?.payments ? 'on' : 'off') },
  { id: 'budgetIds', icon: 'target', status: (org) => (org.budgets?.lineRef?.pattern ? 'on' : 'limited') },
  { id: 'invoiceLinks', icon: 'external', status: (org) => (org.invoiceLinks?.length ? 'on' : 'off') },
  { id: 'articleGuide', icon: 'book', status: (org) => (org.articleGuide?.articles?.length ? 'on' : 'off') },
  // The common list of attributes (1.97): without it, only those people add themselves.
  { id: 'attributes', icon: 'tag', feature: 'attributes', status: (org) => (org.attributes?.list?.length ? 'on' : 'limited') },
  { id: 'receipts', icon: 'calendar', status: (org) => (RECEIPT_FIELDS.every((k) => org.receipts?.[k] != null) ? 'on' : 'default') },
  { id: 'lineLists', icon: 'layers', status: (org) => (org.lineLists?.length ? 'on' : 'default') },
]);

// The settings that apply to `org`, each with its status.
export function orgStatus(org) {
  if (!org) return [];
  return ORG_ITEMS.filter((item) => !item.needs || org[item.needs]).map((item) => ({ ...item, status: item.status(org) }));
}

export const missingSettings = (org, settings) => orgStatus(org)
  .filter((x) => (x.status === 'off' || x.status === 'limited') && (!x.onlyWith || isOn(settings, x.onlyWith)));

// Whether these settings have anything beyond Talentia's address.
export const hasOrgExtras = (org) => !!(org?.vdoc || org?.budgets || org?.invoiceLinks?.length || org?.articleGuide || org?.attributes || org?.receipts
  || org?.lineLists?.length || org?.companion || org?.services?.length);

// Once per set: the popup is due only when a missing setting was never announced. `seen`: the ids announced before.
export function noticeDue(missing, seen) {
  const known = new Set(Array.isArray(seen) ? seen : []);
  return missing.some((x) => !known.has(x.id));
}
export const noticeSeen = (missing, seen) => [...new Set([...(Array.isArray(seen) ? seen : []), ...missing.map((x) => x.id)])];
