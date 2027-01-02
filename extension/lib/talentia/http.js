import { isLoginPage, parseJsonText } from './parse.js';

export const ErrorKind = Object.freeze({
  SIGNED_OUT: 'signed_out',
  NO_ACCESS: 'no_access',
  FORBIDDEN: 'forbidden',
  SERVER: 'server',
  NETWORK: 'network',
  TIMEOUT: 'timeout',
  PROTOCOL: 'protocol',
  VALIDATION: 'validation',
});

export class TalentiaError extends Error {
  constructor(kind, message, extra = {}) {
    super(message);
    this.name = 'TalentiaError';
    this.kind = kind;
    Object.assign(this, extra);
  }
}

// Talentia refused a read as it refuses an old page's (docs §3.5: a page left open more than an hour answered HTTP 500 to
// every call, observed 2026-11-27): HTTP 500, 403, or a post answered with a redirect, which a browser does not show
// (Talentia's 403 page and its sign-in page look the same: a new window then tells which, signed out or not).
export const staleRead = (err) => err instanceof TalentiaError
  && (err.kind === ErrorKind.SERVER || err.kind === ErrorKind.FORBIDDEN || (err.kind === ErrorKind.SIGNED_OUT && err.redirected === true));

// Runs `read(session)` on `first`, or on a session `fresh()` opens; refused as an old page's read is, ONCE more on a new
// one (a new window and function session: a fresh page, a fresh token). A second refusal is the caller's to report.
// Never for a write: what a write did is only known from Talentia's lists.
export async function readOnceMore(read, fresh, first = null) {
  try {
    return await read(first || await fresh());
  } catch (err) {
    if (!staleRead(err)) throw err;
    return read(await fresh());
  }
}

export function isSignedOutUrl(url, origin) {
  try {
    const u = new URL(url);
    if (origin && u.origin !== origin) return true;
    return /\/dashboard\.login\.jsp$/.test(u.pathname) || u.pathname.startsWith('/talentiaAuth/');
  } catch {
    return false;
  }
}

// Ordered entries (duplicates allowed) or a plain object → x-www-form-urlencoded.
export function encodeForm(entries) {
  const params = new URLSearchParams();
  const list = Array.isArray(entries) ? entries : Object.entries(entries);
  for (const [k, v] of list) params.append(k, v == null ? '' : String(v));
  return params.toString();
}

const ACCEPT = {
  html: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  json: 'application/json, text/javascript, */*; q=0.01',
  xml: 'application/xml, text/xml, */*; q=0.01',
  tsweList: 'application/x-tswe-list, */*; q=0.01',
  tsweJson: 'application/x-tswe-json, */*; q=0.01',
  shell: 'application/json, text/plain, */*',
};

// `name`: the application named in error messages (Talentia, VDoc).
// Redirects (`redirect`): 'follow' (default for GET: Talentia opens its pages through redirects on its own host; one to
// another site means signed out, and its answer is not read), 'manual' (the redirect is the answer), or 'refuse'
// (default for any other method): never followed, so a request and its body never go on to another address. A refused
// redirect is, for a `write`, an outcome nobody knows (outcome 'unknown': reconcile through reads), else a session
// ended or a request refused (signed out).
// A file read (`binary`) is never kept past `maxBytes` (1.47.1): a larger answer is canceled as it comes.
export const MAX_BINARY_BYTES = 100 * 1024 * 1024;
// Nor any other answer past `maxTextBytes` (1.64.4): Talentia's and VDoc's pages and data are far smaller.
export const MAX_TEXT_BYTES = 20 * 1024 * 1024;

// The body of `res`, as a Blob of at most `max` bytes; null when it is larger (said by Content-Length, or found while
// reading: the rest is canceled).
async function cappedBlob(res, max) {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel?.().catch(() => {});
    return null;
  }
  if (!res.body?.getReader) {
    const blob = await res.blob();
    return blob.size > max ? null : blob;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return new Blob(chunks, { type: res.headers.get('content-type') || '' });
}

// The body of `res` as text (UTF-8, as res.text() reads it), read as cappedBlob() reads it; null past `max` bytes.
export async function cappedText(res, max) {
  if (!res.body?.getReader) {
    const text = await res.text();
    return new TextEncoder().encode(text).length > max ? null : text;
  }
  const blob = await cappedBlob(res, max);
  return blob && blob.text();
}

// `onAnswer({ write })`, for each answer read, and before a write is sent (`sending`): it is refused by throwing there
// (1.100, lib/talentia/client.js). What must leave as the page closes (`keepalive`) goes at once; what only leaves a page
// (`leaving`) is not told as `sending`.
// A request's own `beforeSend()` is called last, with nothing waited for between it and the fetch: what it throws refuses
// the request, and is thrown as it is (`notSent`). A `fetchImpl` that waits itself calls it again (lib/data-owner.js requestGate).
export function createTransport({ baseUrl, fetchImpl, log = () => {}, name = 'Talentia', onAnswer = null }) {
  const origin = new URL(baseUrl).origin;
  const doFetch = fetchImpl || ((...args) => globalThis.fetch(...args));

  async function request(path, opts = {}) {
    const {
      method = 'GET', query, form, json, multipart, ajax = false, csrf, accept = 'html',
      timeoutMs = 30000, label = path, contentType, credentials = 'include', redirect = method === 'GET' ? 'follow' : 'refuse',
      write = false, binary = false, keepalive = false, leaving = false, maxBytes = MAX_BINARY_BYTES, maxTextBytes = MAX_TEXT_BYTES, silent = false, beforeSend = null,
    } = opts;
    // Only Talentia's own host, whatever the path (absolute URLs, missing leading slash, server-provided redirects).
    let url;
    try {
      url = /^https?:/i.test(path) ? new URL(path) : new URL(String(path).startsWith('/') ? path : `/${path}`, origin);
    } catch {
      url = null;
    }
    if (!url || url.origin !== origin) throw new TalentiaError(ErrorKind.PROTOCOL, `Refused a request outside ${name} (${label}).`, { i18n: { key: 'err.outside', params: { name, label } } });
    if (query) for (const [k, v] of Object.entries(query)) if (v != null) url.searchParams.set(k, v);

    const headers = { Accept: ACCEPT[accept] || accept };
    let body;
    if (form) {
      body = encodeForm(form);
      headers['Content-Type'] = contentType || (ajax ? 'application/x-www-form-urlencoded; charset=UTF-8' : 'application/x-www-form-urlencoded');
    } else if (json !== undefined) {
      body = typeof json === 'string' ? json : JSON.stringify(json);
      headers['Content-Type'] = contentType || 'application/json';
    } else if (multipart !== undefined) {
      // FormData: fetch writes the multipart Content-Type, with its boundary.
      body = multipart;
    }
    if (ajax) {
      headers['X-Requested-With'] = 'XMLHttpRequest';
      if (csrf) headers.CSRFTOKEN = csrf;
    }

    // `notSent`: a write refused before it left. Its caller records that nothing was done, never that it is not known.
    if (write && onAnswer && !keepalive) {
      try {
        // Whoever it says is signed in can still change in the few milliseconds before the request leaves: accepted.
        await onAnswer({ write: false, sending: !leaving });
      } catch (err) {
        throw err instanceof Error ? Object.assign(err, { notSent: true }) : err;
      }
    }
    const lastCheck = beforeSend && (() => {
      try {
        beforeSend();
      } catch (err) {
        throw Object.assign(err, { notSent: true });
      }
    });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const started = Date.now();
    let res;
    let text;
    let blob = null;
    let redirectedTo;
    let foreign = false;
    let tooLarge = null; // the limit an answer went past
    const fetchRedirect = redirect === 'refuse' ? 'manual' : redirect;
    try {
      lastCheck?.();
      res = await doFetch(url.toString(), {
        method, headers, body, credentials, cache: 'no-store', redirect: fetchRedirect, signal: ctrl.signal, ...(keepalive ? { keepalive: true } : {}), ...(lastCheck ? { beforeSend: lastCheck } : {}),
      });
      // Not followed: the redirect itself is the answer (opaque in browsers, a plain 3xx elsewhere).
      if (fetchRedirect === 'manual' && (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400))) {
        redirectedTo = res.headers.get('location') || '';
        await res.body?.cancel?.().catch(() => {});
        text = '';
      } else if (res.url && new URL(res.url).origin !== origin) {
        foreign = true;
        await res.body?.cancel?.().catch(() => {});
        text = '';
      } else if (binary) {
        // A file: its bytes; a page (an error, the sign-in page) is still read as text to be recognized.
        blob = await cappedBlob(res, maxBytes);
        if (!blob) tooLarge = maxBytes;
        text = blob && /^(text\/html|application\/xhtml)/i.test(res.headers.get('content-type') || '') ? await blob.text() : '';
      } else {
        text = await cappedText(res, maxTextBytes);
        if (text === null) {
          tooLarge = maxTextBytes;
          text = '';
        }
      }
    } catch (err) {
      if (err?.notSent) {
        log({ level: 'warn', label, method, url: url.pathname, error: 'refused' });
        throw err;
      }
      // Never left: the data is no longer this tab's (lib/data-owner.js requestGate).
      if (err?.code === 'stale') {
        log({ level: 'warn', label, method, url: url.pathname, error: 'stale' });
        throw new TalentiaError(ErrorKind.NETWORK, err.message, { cause: err, i18n: err.i18n, ...(write ? { notSent: true } : {}) });
      }
      const kind = err && err.name === 'AbortError' ? ErrorKind.TIMEOUT : ErrorKind.NETWORK;
      log({ level: 'warn', label, method, url: url.pathname, error: kind });
      throw new TalentiaError(kind, kind === ErrorKind.TIMEOUT ? `${name} did not answer in time (${label})` : `Cannot reach ${name} (${label})`, {
        cause: err, i18n: { key: kind === ErrorKind.TIMEOUT ? 'err.timeout' : 'err.network', params: { name, label } },
      });
    } finally {
      clearTimeout(timer);
    }
    if (onAnswer && !silent) await onAnswer({ write });

    if (redirectedTo !== undefined) {
      log({ level: 'info', label, method, url: url.pathname, status: res.status, ms: Date.now() - started, redirect: true });
      if (redirect === 'refuse') {
        if (write) {
          throw new TalentiaError(ErrorKind.PROTOCOL, `${name} answered "${label}" with a redirect, which PO Boost does not follow: whether it was done is not known.`, {
            status: res.status, label, redirected: true, outcome: 'unknown', i18n: { key: 'err.redirectedWrite', params: { name } },
          });
        }
        throw new TalentiaError(ErrorKind.SIGNED_OUT, `${name} ended the session or refused "${label}". Please connect again.`, {
          status: res.status, label, redirected: true, i18n: { key: 'err.redirected', params: { name } },
        });
      }
      return { status: res.status, ok: false, url: url.toString(), redirected: false, redirect: true, location: redirectedTo, text, contentType: '' };
    }
    if (tooLarge !== null) {
      log({ level: 'warn', label, method, url: url.pathname, status: res.status, ms: Date.now() - started, error: 'too large' });
      throw new TalentiaError(ErrorKind.PROTOCOL, `${name} sent more than ${Math.round(tooLarge / 1048576)} MB for "${label}": not read.`, {
        status: res.status, label, i18n: { key: binary ? 'err.tooLarge' : 'err.tooLargePage', params: { name, mb: Math.round(tooLarge / 1048576) } },
      });
    }
    const finalUrl = res.url || url.toString();
    log({ level: 'info', label, method, url: url.pathname, status: res.status, ms: Date.now() - started, final: foreign ? 'elsewhere' : new URL(finalUrl).pathname });
    if (foreign || isSignedOutUrl(finalUrl, origin) || (res.status === 200 && isLoginPage(text))) {
      throw new TalentiaError(ErrorKind.SIGNED_OUT, `Your ${name} session is not active. Please sign in.`, { label, i18n: { key: 'err.signedOut', params: { name } } });
    }
    return {
      status: res.status, ok: res.ok, url: finalUrl, redirected: res.redirected, text,
      contentType: res.headers.get('content-type') || '',
      ...(binary ? { blob, disposition: res.headers.get('content-disposition') || '' } : {}),
    };
  }

  // What a caller noted about an answer (e.g. a page that was not the one asked for), in the same log as the requests.
  const note = (entry) => log({ ...entry });
  return { request, origin, note };
}

export function parseJsonOrThrow(res, label) {
  try {
    return parseJsonText(res.text);
  } catch {
    throw new TalentiaError(ErrorKind.PROTOCOL, `Unexpected answer from Talentia (${label}, HTTP ${res.status})`, { status: res.status, i18n: { key: 'err.unexpected', params: { label, code: res.status } } });
  }
}
