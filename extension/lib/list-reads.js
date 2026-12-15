// How Talentia's lists were last read (1.79), without UI: each read's companies, Talentia's total, the rows read, whether
// in full and why not. A list read in part is never kept in silence: the pages say it (ui/list-reads.js) and Settings &
// help → Data shows every read, with diagnostics to copy (counts only: never a PO, a name or an amount).
//   part: { list: 'entry' | 'reception' | 'all' | 'received' | 'closed', companies: [code], total (null: not known),
//           read, complete, reason: null | 'cap' | 'race' | 'short' | 'failed' | 'refused' }
// Talentia's full list ('all', or 'received' and 'closed') holds the POs received in full and closed; its usual lists
// ('entry', 'reception') those being entered, in approval and to receive.

export const LISTS = Object.freeze(['entry', 'reception', 'all', 'received', 'closed']);
export const FULL_LISTS = Object.freeze(['all', 'received', 'closed']);
export const REASONS = Object.freeze(['cap', 'race', 'short', 'failed', 'refused']);
const CODE_RE = /^[\w-]{1,20}$/;
const count = (v) => (Number.isInteger(Number(v)) && Number(v) >= 0 ? Number(v) : null);

// A part as kept and shown: its known fields only, checked (counts and company codes).
export function partOf(p, list = null) {
  if (!p || typeof p !== 'object') return null;
  const l = LISTS.includes(p.list) ? p.list : LISTS.includes(list) ? list : null;
  if (!l) return null;
  const companies = (Array.isArray(p.companies) ? p.companies : []).map((c) => String(c ?? '')).filter((c) => CODE_RE.test(c)).slice(0, 50);
  const total = p.total == null ? null : count(p.total);
  const read = count(p.read) ?? 0;
  const complete = p.complete === true && (total == null || read >= total);
  return { list: l, companies, total, read, complete, reason: complete ? null : REASONS.includes(p.reason) ? p.reason : 'short' };
}
export const partsOf = (list, fallbackList = null) => (Array.isArray(list) ? list.map((p) => partOf(p, fallbackList)).filter(Boolean).slice(0, 200) : []);

// The reads PO Boost knows for the companies listed now: the usual lists as last read (`service.listReads`), the full list
// as read live (`closedOrders.parts`) or, before it is, as kept (`kept`: lib/list-snapshot.js, its `diag`).
//   { usual: { at, parts } | null, full: { at, parts, kept } | null }
export function readsOf({ listReads = null, closed = null, kept = null } = {}) {
  const usualParts = [...partsOf(listReads?.entry?.parts, 'entry'), ...partsOf(listReads?.reception?.parts, 'reception')];
  const usualAt = Math.max(Number(listReads?.entry?.at) || 0, Number(listReads?.reception?.at) || 0);
  const usual = usualParts.length ? { at: usualAt || null, parts: usualParts }
    : kept?.diag?.length ? { at: Number(kept.at) || null, parts: partsOf(kept.diag), kept: true } : null;
  const fullLive = Array.isArray(closed?.parts) ? partsOf(closed.parts) : null;
  const full = fullLive && fullLive.length ? { at: Number(closed.at) || null, parts: fullLive, kept: false }
    : kept?.closed?.diag?.length ? { at: Number(kept.closed.at) || null, parts: partsOf(kept.closed.diag), kept: true } : null;
  return { usual, full };
}

// The reads not in full, each once per list and company: what the pages warn of.
export function partialOf(reads) {
  const out = [];
  for (const group of [reads?.usual, reads?.full]) for (const p of group?.parts || []) if (!p.complete) out.push({ ...p, full: FULL_LISTS.includes(p.list), company: p.companies.join(', ') });
  return out;
}

// The diagnostics a user can copy and send (Settings & help → Data): PO Boost's version, when, and each read: its list,
// companies, Talentia's total, the rows read and kept, in full or why not. Counts and codes only.
export function diagnosticsText({ version = '', reads, kept = {}, now = Date.now() } = {}) {
  const day = (ms) => (ms ? new Date(ms).toISOString().replace('T', ' ').slice(0, 19) : '—');
  const lines = [`PO Boost ${version} · lists diagnostics · ${day(now)} UTC`];
  for (const [name, group] of [['usual lists', reads?.usual], ['full list', reads?.full]]) {
    if (!group) {
      lines.push(`${name}: not read yet`);
      continue;
    }
    lines.push(`${name}: read ${day(group.at)} UTC${group.kept ? ' (as kept)' : ''}`);
    for (const p of group.parts) {
      lines.push(`  ${p.list} · ${p.companies.join('+') || '—'} · Talentia total ${p.total ?? '?'} · read ${p.read} · ${p.complete ? 'complete' : `PARTIAL (${p.reason})`}`);
    }
  }
  for (const [k, v] of Object.entries(kept)) lines.push(`kept ${k}: ${v}`);
  return lines.join('\n');
}
