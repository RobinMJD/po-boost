import { createTransport, parseJsonOrThrow, TalentiaError, ErrorKind } from './http.js';
import { extractCsrf, sessionIdFromUrl } from './parse.js';
import { counted } from './windows.js';

export const APP = '/talentiafinance';
// The only Talentia functions PO Boost opens (1.66): the PO list and entry, the receipts, and USERS for colleagues' names
// (its page and list only, lib/talentia/users.js). Never Talentia's other administration functions (docs §7.9): any other
// code is refused before a request (dev/scripts/package.mjs checks it).
export const OPENABLE_FUNCTIONS = Object.freeze(['ENGDE', 'ENRDE', 'USERS']);

// Talentia's sign-in link: its SSO for the organization (`signInName`, organization settings, lib/org-config.js).
export function ssoLoginUrl(baseUrl, signInName) {
  const origin = new URL(baseUrl).origin;
  if (!/^[A-Za-z0-9._-]{1,40}$/.test(String(signInName || ''))) throw new Error('No Talentia sign-in name in the organization settings.');
  return `${origin}/talentiaAuth/sso/${encodeURIComponent(signInName)}/login?url=${origin}/talentiaAdmin/authentification.jsf&http-method=POST`;
}

// Generic Talentia Finance client: window session, access check, user context.
export class TalentiaClient {
  // `onAnswer(client, { write, opened, sending })`, awaited at each answer, each window opened (`opened`) and before each
  // write is sent (`sending`), once set: whose session it is (lib/talentia/service.js sameOwner). Throwing refuses it. `unverified`: answers whose session
  // could not be told; `confirmRows()`: awaited before rows read with one are returned (lib/talentia/engde.js).
  constructor({ baseUrl, fetchImpl, log } = {}) {
    this.baseUrl = baseUrl;
    this.onAnswer = null;
    this.confirmRows = null;
    this.unverified = 0;
    this.http = createTransport({ baseUrl, fetchImpl, log, onAnswer: (answer) => this.onAnswer?.(this, answer) });
    this.windowId = null;
  }

  // GET /talentiafinance/ → 302 dashboard.jsp?sessionId=N → dashboard.shell.jsp?sessionId=N
  async allocateWindow() {
    const res = await this.http.request(`${APP}/`, { label: 'allocate window', timeoutMs: 20000, silent: true });
    const sid = sessionIdFromUrl(res.url);
    if (!sid) throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia did not open a window session.', { url: res.url, i18n: { key: 'err.noWindow' } });
    this.windowId = sid;
    await this.onAnswer?.(this, { opened: true });
    return sid;
  }

  async ensureWindow() {
    return this.windowId || this.allocateWindow();
  }

  // Signed-in + permission check. Signed out → TalentiaError(SIGNED_OUT).
  async checkAccess(functionCode = 'ENGDE') {
    const sid = await this.ensureWindow();
    const res = await this.http.request(`${APP}/services/private/menu/function`, {
      method: 'POST', query: { sessionId: sid }, accept: 'shell', label: 'access check', timeoutMs: 20000,
      json: `{"filter":{"filters": [{ "value" : "${functionCode}"}],"logic":"and"}}`,
    });
    const options = parseJsonOrThrow(res, 'access check');
    const allowed = Array.isArray(options) && options.some((o) => o && o.option === functionCode);
    return { allowed, options: Array.isArray(options) ? options.length : 0 };
  }

  async context() {
    const sid = await this.ensureWindow();
    const res = await this.http.request(`${APP}/services/private/portal/context`, {
      query: { sessionId: sid }, accept: 'shell', label: 'user context',
    });
    const ctx = parseJsonOrThrow(res, 'user context');
    const info = String(ctx?.user?.appContextInfo || '');
    const dash = info.indexOf('-');
    return {
      userId: ctx?.user?.id || '',
      userName: ctx?.user?.name || '',
      mail: ctx?.user?.mail || '',
      lang: ctx?.user?.lang || '',
      managementUnit: dash > 0 ? info.slice(0, dash) : info,
      company: dash > 0 ? info.slice(dash + 1) : '',
      productVersion: ctx?.productVersion || '',
    };
  }

  // GET dashboardFunction.action?function=X&sessionId=N → 302 …?sessionId=N.M (function session). `url`: the page it
  // landed on (1.66: a function the user is refused lands elsewhere, docs §7.5).
  async openFunction(functionCode) {
    if (!OPENABLE_FUNCTIONS.includes(functionCode)) throw new TalentiaError(ErrorKind.PROTOCOL, `PO Boost does not open ${functionCode}.`, { i18n: { key: 'err.noFunction', params: { fn: String(functionCode) } } });
    // Counted while it opens (1.68, lib/talentia/windows.js): a list read meanwhile in another window is read again.
    const res = await counted(async () => {
      const sid = await this.ensureWindow();
      return this.http.request(`${APP}/dashboardFunction.action`, {
        query: { function: functionCode, sessionId: sid }, label: `open ${functionCode}`,
      });
    });
    const fsid = sessionIdFromUrl(res.url);
    if (!fsid || !fsid.includes('.')) {
      throw new TalentiaError(ErrorKind.PROTOCOL, `Talentia did not open ${functionCode}.`, { url: res.url, status: res.status, i18n: { key: 'err.noFunction', params: { fn: functionCode } } });
    }
    const csrf = extractCsrf(res.text);
    if (!csrf) throw new TalentiaError(ErrorKind.PROTOCOL, 'No security token found on the Talentia page.', { url: res.url, i18n: { key: 'err.noToken' } });
    return { sid: fsid, csrf, html: res.text, url: res.url };
  }
}
