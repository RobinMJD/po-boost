// Receipt pages PO Boost opened in Talentia and has not left yet. Opening a receipt locks its PO in Talentia until that
// same window leaves it (Réceptionner or Abandonner); signing out releases nothing, and a lock outlives its session
// (observed 2026-11-28). So each one is recorded here until booked or left:
// - this page's, whose Abandonner failed, are tried again while Talentia's session is the same (TalentiaService);
// - another page's, left behind by a dead tab (a crash, the browser killed), are only said: their window cannot be told
//   from a window of a later session (window numbers come from the address and are reused, observed 2026-11-28), and
//   Abandonner there could drop what someone is entering in it; unless the session is shown to be the same: the digest
//   of Finance's session cookies (`mark`, lib/talentia/session-mark.js) recorded with it is the current one (1.39).
//
// Kept in the extension's localStorage, not chrome.storage: written in one go, even while the page closes. Each entry:
// { owner (the PO Boost page that opened it), sid (its Talentia window, "N.1"), po, company, at, mark (the session's
// digest taken before the page was asked for, or null: then Abandonner is never replayed there, 1.64.4) }. Never a line,
// a quantity, an amount or a cookie. A page holds the Web Lock `po-boost-page:<owner>` while it lives: a living page's entries are
// its own business.

export const LEDGER_KEY = 'po-boost.openReceipts';
export const PAGE_LOCK = 'po-boost-page:';
export const LEDGER_MAX = 50;

// The window number of a function session's id ("14.1" → 14), or of a window's ("15" → 15). It names a window within
// one Talentia session only.
export function windowOf(sid) {
  const m = /^(\d+)(?:\.\d+)?$/.exec(String(sid ?? ''));
  return m ? Number(m[1]) : null;
}

const valid = (e) => !!e && typeof e === 'object' && typeof e.owner === 'string' && typeof e.sid === 'string' && windowOf(e.sid) != null;
const same = (a, b) => a.owner === b.owner && a.sid === b.sid;

export function createReceiptLedger({ storage, owner, held }) {
  const read = () => {
    try {
      const v = JSON.parse(storage?.getItem(LEDGER_KEY) || '[]');
      return Array.isArray(v) ? v.filter(valid) : [];
    } catch {
      return [];
    }
  };
  const write = (list) => {
    try {
      if (list.length) storage?.setItem(LEDGER_KEY, JSON.stringify(list.slice(-LEDGER_MAX)));
      else storage?.removeItem(LEDGER_KEY);
    } catch { /* full or unavailable: the page's own release still runs */ }
  };
  const without = (entry) => {
    const list = read();
    const next = list.filter((e) => !same(e, entry));
    if (next.length !== list.length) write(next);
  };
  return {
    owner,
    add({ sid, po, company, mark = null, at = Date.now() }) {
      const entry = { owner, sid: String(sid), po: String(po ?? ''), company: String(company ?? ''), at, mark: typeof mark === 'string' && /^[0-9a-f]{32}$/.test(mark) ? mark : null };
      write([...read().filter((e) => !same(e, entry)), entry]);
    },
    remove(sid) { without({ owner, sid: String(sid) }); },
    drop(entry) { without(entry); },
    // This page's entries.
    mine() { return read().filter((e) => e.owner === owner); },
    // Entries whose page is gone: not this page's, and no living page holds its lock. Without the locks to tell, none.
    async orphans() {
      let locks;
      try {
        locks = await held();
      } catch {
        return [];
      }
      const alive = new Set((locks || []).map((l) => String(l?.name || ''))
        .filter((n) => n.startsWith(PAGE_LOCK)).map((n) => n.slice(PAGE_LOCK.length)));
      return read().filter((e) => e.owner !== owner && !alive.has(e.owner));
    },
  };
}
