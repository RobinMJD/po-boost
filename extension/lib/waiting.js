// What waits in this browser to be written in Talentia by itself (KEYS.linkPending, KEYS.attributeWaiting), 1.98: each
// item says which Talentia it is for (`origin`), as its key (company|PO) could be another PO's in another one, and who
// made it (`by`), as what is written is signed with the name of the user connected then.
export const originOf = (url) => {
  try { return new URL(url).origin; } catch { return ''; }
};
const loginOf = (v) => String(v?.login ?? v ?? '').trim().toLowerCase();

// Those of `items` for another Talentia than `origin` left out: never shown, never written here.
export const forOrigin = (items, origin) => Object.fromEntries(Object.entries(items).filter(([, x]) => !x.origin || x.origin === origin));

// Whether someone else than `user` ({ login }) made it: it waits for them.
export const madeByOther = (item, user) => !!loginOf(item?.by) && !!loginOf(user) && loginOf(item.by) !== loginOf(user);

// Whether PO Boost may write it by itself: made for this Talentia, by the user connected (what says who made it waits
// until that user is known to be connected). An item without an origin (1.97 and before, not known to be this Talentia's:
// withKnownOrigin) is written only once the user acts on it again.
export const mayWrite = (item, { origin, user }) => !!origin && item?.origin === origin && (!loginOf(item.by) || loginOf(item.by) === loginOf(user));

// The items 1.97 and before kept have no origin. They are this Talentia's when made after the ledger was started (`since`,
// ms): the ledger is cleared when the organization's Talentia changes, and those items were not.
export const withKnownOrigin = (items, { origin, since }) => Object.fromEntries(Object.entries(items)
  .map(([key, x]) => [key, !x.origin && origin && x.at >= since ? { ...x, origin } : x]));

// When the ledger (lib/ledger.js) was started for the Talentia at `url`: the first time it saw any PO; Infinity when that
// is not known, or when what was kept of the Talentia before (`keptFor`, its address) was never cleared.
export function ledgerSince(pos, { keptFor = '', url = '' } = {}) {
  if (keptFor && originOf(keptFor) !== originOf(url)) return Infinity;
  let since = Infinity;
  for (const e of Object.values(pos || {})) if (Number(e?.firstSeen) > 0) since = Math.min(since, Number(e.firstSeen));
  return since;
}
