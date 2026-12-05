// Starter line lists (1.64: from the organization settings, lib/org-config.js lineLists): the categories, subcategories,
// items and units an organization's Talentia offers, so a first PO can be filled in before Talentia's own lists are read.
// PO Boost offers them only while no live lines session exists (no PO of that nature in the user's list), and Talentia
// re-checks every code when the PO is sent. Live results replace them as soon as they are available.

let seeds = {};

// `lists`: key → { at, items } (lib/org-config.js lineSeedsOf). Set once as PO Boost starts (org.js).
export function setLineSeeds(lists) {
  seeds = lists && typeof lists === 'object' ? lists : {};
}

export function lineListKey(company, nature, property, params = {}) {
  return [company, nature, property, params.fkCategorie || '', params.fkFamille || ''].join('|');
}

export function seededLineList(key) {
  const seed = seeds[key];
  return seed?.items?.length ? { at: seed.at, items: seed.items.map((it) => ({ ...it })) } : null;
}
