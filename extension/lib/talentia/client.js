import { createTransport, parseJsonOrThrow, TalentiaError, ErrorKind } from './http.js';
import { extractCsrf, sessionIdFromUrl } from './parse.js';

export const APP = '/talentiafinance';

// Talentia's sign-in link: its SSO for the organization (`signInName`, organization settings, lib/org-config.js).
export function ssoLoginUrl(baseUrl, signInName) {
  const origin = new URL(baseUrl).origin;
  if (!/^[A-Za-z0-9._-]{1,40}$/.test(String(signInName || ''))) throw new Error('No Talentia sign-in name in the organization settings.');
  return `${origin}/talentiaAuth/sso/${encodeURIComponent(signInName)}/login?url=${origin}/talentiaAdmin/authentification.jsf&http-method=POST`;
}

// Generic Talentia Finance client: window session, access check, user context.
export class TalentiaClient {
  constructor({ baseUrl, fetchImpl, log } = {}) {
    this.baseUrl = baseUrl;
    this.http = createTransport({ baseUrl, fetchImpl, log });
    this.windowId = null;
  }

  // GET /talentiafinance/ → 302 dashboard.jsp?sessionId=N → dashboard.shell.jsp?sessionId=N
  async allocateWindow() {
    const res = await this.http.request(`${APP}/`, { label: 'allocate window', timeoutMs: 20000 });
    const sid = sessionIdFromUrl(res.url);
    if (!sid) throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia did not open a window session.', { url: res.url, i18n: { key: 'err.noWindow' } });
    this.windowId = sid;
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

  // GET dashboardFunction.action?function=X&sessionId=N → 302 …?sessionId=N.M (function session)
  async openFunction(functionCode) {
    const sid = await this.ensureWindow();
    const res = await this.http.request(`${APP}/dashboardFunction.action`, {
      query: { function: functionCode, sessionId: sid }, label: `open ${functionCode}`,
    });
    const fsid = sessionIdFromUrl(res.url);
    if (!fsid || !fsid.includes('.')) {
      throw new TalentiaError(ErrorKind.PROTOCOL, `Talentia did not open ${functionCode}.`, { url: res.url, status: res.status, i18n: { key: 'err.noFunction', params: { fn: functionCode } } });
    }
    const csrf = extractCsrf(res.text);
    if (!csrf) throw new TalentiaError(ErrorKind.PROTOCOL, 'No security token found on the Talentia page.', { i18n: { key: 'err.noToken' } });
    return { sid: fsid, csrf, html: res.text };
  }
}
