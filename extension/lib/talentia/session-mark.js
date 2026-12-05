// Which Talentia Finance session this is, without keeping it (1.39): a digest of the session cookies the browser sends to
// Finance (those named like a session: __Secure-JSESSIONID, __DASHBOARDSESSION, observed on Finance's requests). A new
// sign-in gives new session cookies, so another digest; window numbers alone cannot tell sessions apart (observed
// 2026-11-28). Only the digest is kept (lib/receipt-ledger.js), never a cookie. Null when none can be read: then nothing
// is ever replayed on a recorded window.
const SESSION_COOKIE = /session/i;

// `cookies`: chrome.cookies (getAll); `baseUrl`: Talentia's origin.
export async function sessionMarkOf(cookies, baseUrl) {
  if (!cookies?.getAll || !baseUrl || !globalThis.crypto?.subtle) return null;
  let list;
  try {
    list = await cookies.getAll({ url: `${baseUrl}/talentiafinance/dashboard.jsp` });
  } catch {
    return null;
  }
  const parts = (list || []).filter((c) => c && SESSION_COOKIE.test(String(c.name)) && c.value)
    .map((c) => `${c.name}\u0000${c.path || ''}\u0000${c.value}`).sort();
  if (!parts.length) return null;
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(`po-boost-session\u0000${parts.join('\u0001')}`));
  return [...new Uint8Array(digest)].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Whether the session digest changed between connections (1.40.1), for the diagnostics report: it shows that a new
// sign-in gives a new digest (the replay of lib/talentia/service.js recoverReceipts relies on it). `history`: what was
// kept ({ last, events }); `mark`: the digest now (or null); `kind`: 'start' (the page opened), 'signIn' (after a sign-out
// or an expiry seen by this page) or 'reconnect'. Returns the history to keep: the last digest, and the last 10 events
// { at, kind, change: 'first' | 'same' | 'changed' | 'none' }, never a digest.
export const MARKS_KEY = 'po-boost.sessionMarks';
export function withSessionMark(history, mark, kind, at = Date.now()) {
  const last = typeof history?.last === 'string' ? history.last : null;
  const events = Array.isArray(history?.events) ? history.events.filter((e) => e && typeof e.change === 'string') : [];
  const change = !mark ? 'none' : !last ? 'first' : last === mark ? 'same' : 'changed';
  return { last: mark || last, events: [...events, { at: new Date(at).toISOString(), kind, change }].slice(-10) };
}
