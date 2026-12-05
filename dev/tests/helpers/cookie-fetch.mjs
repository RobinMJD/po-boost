// fetch() with a cookie jar and manual redirects, so Node tests can sign in to the mock like a browser.
import { ssoLoginUrl } from '../../../extension/lib/talentia/client.js';
import { findFinanceEntry } from '../../../extension/lib/talentia/portal.js';
import { MOCK_SIGN_IN } from '../../mock-talentia/organization.mjs';

function storeCookie(jar, header) {
  const [pair, ...attributes] = header.split(';');
  const i = pair.indexOf('=');
  if (i <= 0) return;
  const name = pair.slice(0, i).trim();
  const value = pair.slice(i + 1).trim();
  if (!value || attributes.some((a) => /^\s*max-age\s*=\s*0\s*$/i.test(a))) jar.delete(name);
  else jar.set(name, value);
}

export function createCookieFetch() {
  const jar = new Map();
  async function cookieFetch(input, init = {}) {
    let url = new URL(String(input));
    let method = (init.method || 'GET').toUpperCase();
    let body = init.body;
    const headers = new Headers(init.headers || {});
    let redirected = false;
    for (let hop = 0; ; hop++) {
      if (jar.size) headers.set('cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '));
      else headers.delete('cookie');
      const res = await fetch(url, { method, headers, body, redirect: 'manual', signal: init.signal });
      for (const header of res.headers.getSetCookie()) storeCookie(jar, header);
      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && location && init.redirect !== 'manual') {
        if (hop >= 10) throw new TypeError('fetch failed: too many redirects');
        await res.body?.cancel();
        url = new URL(location, url);
        redirected = true;
        if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
          method = 'GET';
          body = undefined;
          headers.delete('content-type');
        }
        continue;
      }
      Object.defineProperty(res, 'url', { value: url.toString() });
      Object.defineProperty(res, 'redirected', { value: redirected });
      return res;
    }
  }
  return { fetch: cookieFetch, jar };
}

// Opens the SSO URL the extension uses (for the mock organization's sign-in name) and submits its form (the mock Microsoft
// page, or the auto-submitted form when the identity provider is still signed in). Resolves with the final (portal)
// response: Finance is not signed in yet.
export async function signIn(fetchImpl, baseUrl) {
  const page = await (await fetchImpl(ssoLoginUrl(baseUrl, MOCK_SIGN_IN))).text();
  const action = /<form\b[^>]*\baction="([^"]+)"/.exec(page)[1].replace(/&amp;/g, '&');
  const fields = [...page.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2].replace(/&amp;/g, '&')]);
  const res = await fetchImpl(new URL(action, baseUrl), {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString(),
  });
  await res.text();
  return res;
}

// Like a user: SSO to the portal, then the portal's Finance tile. Resolves with the tile and Finance's response.
export async function signInToFinance(fetchImpl, baseUrl) {
  await signIn(fetchImpl, baseUrl);
  const tile = await findFinanceEntry({ baseUrl, fetchImpl });
  const res = await fetchImpl(tile.url);
  await res.text();
  return { tile, res };
}
