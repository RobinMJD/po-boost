// The order of the tabs (1.83): one for a PO's page whatever its stage, and one for Settings. Pure.
//
// A PO's page (views/po-details.js): what is looked at first, then what is used as the PO goes on, then what is used
// least. A stage shows only the tabs it uses, never in another order: a tab is always in the same place, from the
// approval to the record of a PO no longer listed.
export const PO_TAB_ORDER = Object.freeze(['overview', 'details', 'files', 'notes', 'lines', 'receipts', 'followup', 'attributes', 'links']);
// The tabs each stage uses: no receipts before the approval, no follow-up once received or closed, and only what is kept
// of a PO no longer listed.
export const PO_STAGE_TABS = Object.freeze({
  approval: Object.freeze(['overview', 'details', 'files', 'notes', 'lines', 'followup', 'attributes', 'links']),
  active: PO_TAB_ORDER,
  closed: Object.freeze(['overview', 'details', 'files', 'notes', 'lines', 'receipts', 'attributes', 'links']),
  record: Object.freeze(['overview', 'details', 'notes', 'lines', 'attributes', 'links']),
});

// The tabs shown for `stage`, in PO_TAB_ORDER: those it uses with something to show (`has(id)`).
export function poTabsOf(stage, has = () => true) {
  const used = new Set(PO_STAGE_TABS[stage] || PO_STAGE_TABS.record);
  return PO_TAB_ORDER.filter((id) => used.has(id) && has(id));
}

// Settings: what each user sets for themselves first, then the pages and the organization (set once), then backups and
// help. Finance shows while a Finance page does (views/settings.js).
export const SETTINGS_TAB_ORDER = Object.freeze(['you', 'orders', 'receipts', 'finance', 'features', 'org', 'data', 'help']);
// The Settings tabs of before 1.74, still in links and bookmarks.
export const OLD_SETTINGS_TABS = Object.freeze({ general: 'you', lists: 'orders' });
