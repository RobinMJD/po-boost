// The `companion/1` protocol (1.75, docs/companion.md), without UI and without the browser: what PO Boost accepts from a
// service's page and its answers, and what it sends. Pure: checked by the background, the page script's caller, the popup
// and the app alike, and by the unit tests.
//
//   - the page channel: `{ channel: "companion", v: 1, type, id, nonce, payload }` on the page's own window; `hello` (the
//     page's nonce), `hello-ack` (echoes it), `offer` (an action, no data), `result` (counts only);
//   - the service's manifest (`companion.manifest` v1): its revision, who is signed in (a name only), the open month, the
//     antiforgery source, fixed POST headers, and actions of fixed kinds, each with a same-origin endpoint;
//   - the requests PO Boost makes through the service's tab: same-origin paths only, its headers, the size limits;
//   - receipt acknowledgments (`companion.receipt` v1) and their idempotency keys;
//   - the service's answers, said plainly.

export const CHANNEL = 'companion';
export const CHANNEL_VERSION = 1;
export const PROTOCOLS = Object.freeze([1]);
export const LIMITS = Object.freeze({ message: 64 * 1024, manifest: 64 * 1024, plan: 2 * 1024 * 1024, body: 2 * 1024 * 1024, offersPerMinute: 5, actions: 12, postHeaders: 10 });
// Each kind's method, fixed: a manifest declaring another one has that action refused.
export const KINDS = Object.freeze({ reviewPlan: 'GET', sendReceipts: 'POST', sendSnapshot: 'POST', refreshSettings: 'GET', openPage: 'GET', poInfo: 'GET', hierarchy: 'GET' });
// The settings' feature each kind needs (lib/services.js); openPage is always allowed (same-origin paths only). A PO's
// figures (`poInfo`, 1.82: data only, read on PO Boost's PO page) go with the receipt plan's ceiling, `receivePlan`; the
// budget IDs' tree (`hierarchy`, 1.89: data only, read on the Budgets page) has its own, `hierarchy`.
export const FEATURE_OF = Object.freeze({ reviewPlan: 'receivePlan', sendReceipts: 'sendReceipts', sendSnapshot: 'sendSnapshot', refreshSettings: 'settingsRefresh', openPage: null, poInfo: 'receivePlan', hierarchy: 'hierarchy' });
// What a page may offer: an action PO Boost then reviews with the user.
export const OFFER_ACTIONS = Object.freeze(['reviewPlan', 'refreshSettings', 'sendSnapshot']);
// The only query parameter PO Boost fills (an endpoint's `query` names it with the placeholder `yyyy-MM`); an `openPage`
// endpoint may also carry fixed parameters of plain words (`tab=receive`).
export const QUERY_PARAMS = Object.freeze({
  month: /^\d{4}-(0[1-9]|1[0-2])$/,
  // A scope (1.76: the tracker's person, a PO, a PO line): only on an action whose endpoint lists them.
  personId: /^[A-Za-z0-9-]{1,64}$/, po: /^\d{1,12}$/, line: /^\d{1,12}$/,
  // A PO's company (1.76.1): the same number may exist in two companies.
  company: /^[A-Za-z0-9_-]{1,20}$/,
  // The plan of a closed month asked anyway (1.90, "Continue anyway").
  acknowledgeClosedPeriod: /^true$/,
});
// The scope parameters, in the order they are sent: a person; or a PO, with its company or one of its lines (Talentia's
// line id), never both (the tracker's filters).
export const SCOPE_PARAMS = Object.freeze(['personId', 'po', 'company', 'line']);
// The filters a `hierarchy` endpoint may list (1.89), all optional. PO Boost fills only the year (`fy`, a calendar year)
// and reads the whole tree of that year; a listed filter it does not know is left out, never sent.
export const HIERARCHY_PARAMS = Object.freeze(['fy', 'budget', 'project', 'po', 'company']);
export const FY_RANGE = Object.freeze([2000, 2100]);
const COMPANY_RE = /^[A-Za-z0-9_-]{1,20}$/;
const FY_RE = /^(20\d\d|2100)$/;
const FIXED_KEY_RE = /^[a-z][A-Za-z0-9_]{0,19}$/;
const FIXED_VALUE_RE = /^[A-Za-z0-9_-]{1,40}$/;
// The header every request carries.
export const COMPANION_HEADER = Object.freeze(['X-Companion', 'po-boost/1']);
// And (1.82) PO Boost's own version, with it: `X-Companion-Version: 1.82.0` (a plain semver only).
export const VERSION_HEADER = 'X-Companion-Version';
export const SEMVER_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
// The placeholders an `openPage` endpoint's query may hold (1.82): PO Boost fills them with the PO it shows, where it
// knows it (its PO page), each by its pattern.
export const PLACEHOLDERS = Object.freeze({ '{po}': 'po', '{company}': 'company' });

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const TOKEN_RE = /^[A-Za-z0-9_-]{1,64}$/;
const NONCE_RE = /^[A-Za-z0-9_-]{8,128}$/;
const ACTION_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const HEADER_RE = /^X-[A-Za-z0-9-]{1,60}$/;
const FIELD_RE = /^[A-Za-z0-9_]{1,40}$/;
const SEGMENT_RE = /^[A-Za-z0-9_~-][A-Za-z0-9._~-]{0,99}$/;
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
const plain = (v, max) => {
  if (typeof v !== 'string') return null;
  const s = v.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
  return s && s.length <= max ? s : null;
};
const sizeOf = (v) => {
  try {
    return new TextEncoder().encode(JSON.stringify(v)).length;
  } catch {
    return Infinity;
  }
};

// ---------------------------------------------------------------- paths

// A path on the service's own site, as PO Boost requests it: relative to its origin (one leading `/`, never `//`), plain
// segments (never `.` or `..`, nor their encodings), no scheme, no fragment, no backslash, and only the query parameters
// allowed (`month`), each checked. Returns the path as requested, or null.
export function pathOf(value, { query = null, fixed = null } = {}) {
  if (typeof value !== 'string' || value.length > 300) return null;
  const v = value.trim();
  if (!v.startsWith('/') || v.startsWith('//') || /[\\#\s]/.test(v) || /%(2e|2f|5c|00)/i.test(v)) return null;
  const [path, search = null, ...more] = v.split('?');
  if (more.length) return null;
  const parts = path.split('/').slice(1);
  if (parts.some((p, i) => !(p === '' && i === parts.length - 1) && (!SEGMENT_RE.test(p) || /^\.+$/.test(p)))) return null;
  // 1.89: a `hierarchy` read's year (`fy`) too.
  const okParam = (k, x) => (Object.hasOwn(QUERY_PARAMS, k) ? QUERY_PARAMS[k].test(x)
    : (!!fixed && FIXED_KEY_RE.test(k) && FIXED_VALUE_RE.test(x) && fixed[k] === x) || (k === 'fy' && FY_RE.test(x)));
  if (search != null && search !== '') {
    const params = new URLSearchParams(search);
    for (const [k, x] of params) if (!okParam(k, x)) return null;
  }
  const extra = [...(isMap(fixed) ? Object.entries(fixed) : []), ...(isMap(query) ? Object.entries(query) : [])].filter(([, x]) => x != null && x !== '');
  if (!extra.length) return v;
  for (const [k, x] of extra) if (!okParam(k, String(x))) return null;
  const params = new URLSearchParams(search || '');
  for (const [k, x] of extra) params.set(k, String(x));
  return `${path}?${params.toString()}`;
}

// The absolute address of a path on `origin` (1.75.1): resolved against the origin itself, never a page's base address (a
// <base> element a page adds changes how its relative addresses resolve, even for an extension's script there); null
// unless it stays on that origin. service/page.js does the same before every request.
export function sameOriginUrl(path, origin) {
  try {
    const url = new URL(path, `${origin}/`);
    return url.origin === origin ? url.href : null;
  } catch {
    return null;
  }
}
// Whether an answer from a tab comes from the service's origin (the page script says its own, 1.75.1).
export const answerFrom = (answer, origin) => !!answer && typeof answer === 'object' && answer.origin === origin;

// ---------------------------------------------------------------- the page channel

// A message from the page (event.data), its event's source and origin: accepted only from the page's own window, the
// service's origin, the channel and version, within 64 KB, of a known type with its fields. Returns it, or null.
export function pageMessageOf(data, { sameWindow, origin, expected }) {
  if (!sameWindow || origin !== expected) return null;
  if (!isMap(data) || data.channel !== CHANNEL || data.v !== CHANNEL_VERSION) return null;
  if (sizeOf(data) > LIMITS.message) return null;
  if (!['hello', 'offer'].includes(data.type)) return null;
  if (!TOKEN_RE.test(String(data.id ?? '')) || !NONCE_RE.test(String(data.nonce ?? ''))) return null;
  if (data.type === 'offer' && !offerOf(data.payload)) return null;
  if (data.type === 'hello' && data.payload != null && !isMap(data.payload)) return null;
  // A hello's payload is the page's (its provider, version, manifest path: shown nowhere, used for nothing), and since
  // 1.76 its context (contextOf).
  return {
    type: data.type, id: data.id, nonce: data.nonce,
    payload: data.type === 'offer' ? offerOf(data.payload) : { context: contextOf(data.payload?.context) },
  };
}

// The page's context (1.76, `hello.payload.context`): what the user looks at, kept for that tab and page: a person
// `{ kind: "person", personId, personName }`, a PO `{ kind: "po", po, company?, line? }`, a list, or none (nothing the user
// may receive there: no main action). Ids by their patterns; the name plain text, 80 characters at most, display only.
// Anything else: none.
export const CONTEXT_KINDS = Object.freeze(['person', 'po', 'list', 'none']);
// A person's POs on their page (1.77, tracker 0.33.0: `pos: [{ po, company }]`, those the viewer may receive, 10 at most,
// omitted otherwise): each by its pattern, the others left out.
export function contextOf(raw) {
  const none = { kind: 'none' };
  if (!isMap(raw) || !CONTEXT_KINDS.includes(raw.kind)) return none;
  if (raw.kind === 'person') {
    const name = plain(raw.personName, 80);
    if (!QUERY_PARAMS.personId.test(String(raw.personId ?? '')) || typeof raw.personId !== 'string' || !name) return none;
    const pos = Array.isArray(raw.pos) ? raw.pos.filter((p) => isMap(p) && ['string', 'number'].includes(typeof p.po) && QUERY_PARAMS.po.test(String(p.po))
      && (p.company == null || (typeof p.company === 'string' && COMPANY_RE.test(p.company))))
      .slice(0, 10).map((p) => ({ po: String(p.po), ...(p.company ? { company: p.company } : {}) })) : [];
    return { kind: 'person', personId: raw.personId, personName: name, ...(pos.length ? { pos } : {}) };
  }
  if (raw.kind === 'po') {
    const po = String(raw.po ?? '');
    const line = raw.line == null ? null : String(raw.line);
    const company = raw.company == null ? null : String(raw.company);
    if (!['string', 'number'].includes(typeof raw.po) || !QUERY_PARAMS.po.test(po)) return none;
    if (line != null && (!['string', 'number'].includes(typeof raw.line) || !QUERY_PARAMS.line.test(line))) return none;
    if (company != null && (typeof raw.company !== 'string' || !COMPANY_RE.test(company))) return none;
    return { kind: 'po', po, ...(company ? { company } : {}), ...(line ? { line } : {}) };
  }
  return { kind: raw.kind };
}
// A page's address as a context is kept with (1.76.1): its origin, path and query, never its fragment; '' if not one.
export function pageUrlOf(url) {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}${u.search}`;
  } catch {
    return '';
  }
}
// The context a tab's record (kept at its latest hello) gives the page it shows now (`url`: the tab's address): that
// context only while the tab is still on the page that said it (an app's in-app navigation keeps the document, not the
// page: a page that says no hello must not show the one before); otherwise a list, as a page that gave none.
export function contextForPage(rec, url, service) {
  const list = { kind: 'list' };
  if (!rec || rec.service !== service.id || rec.origin !== service.origin || !rec.context) return list;
  const now = pageUrlOf(url);
  if (!now || !rec.url || rec.url !== now) return list;
  return contextOf(rec.context);
}

// The scope a context gives a plan's reading: { personId } | { po, company? } | { po, line } | {} (a list); null for
// none (nothing to receive there).
export function scopeOfContext(ctx) {
  if (!ctx || ctx.kind === 'none') return null;
  if (ctx.kind === 'person') return { personId: ctx.personId };
  if (ctx.kind === 'po') return ctx.line ? { po: ctx.po, line: ctx.line } : { po: ctx.po, ...(ctx.company ? { company: ctx.company } : {}) };
  return {};
}
// An offer's or a request's scope (1.76): { personId } | { po, company? } | { po, line } | {}; null when not valid.
export function scopeOf(raw) {
  if (raw == null) return {};
  if (!isMap(raw)) return null;
  const keys = Object.keys(raw);
  if (keys.some((k) => !['personId', 'po', 'company', 'line'].includes(k))) return null;
  if (raw.personId != null) {
    return keys.length === 1 && typeof raw.personId === 'string' && QUERY_PARAMS.personId.test(raw.personId) ? { personId: raw.personId } : null;
  }
  if (raw.po == null) return keys.length ? null : {};
  const po = String(raw.po);
  if (!['string', 'number'].includes(typeof raw.po) || !QUERY_PARAMS.po.test(po)) return null;
  if (raw.line != null) {
    const line = String(raw.line);
    return raw.company == null && ['string', 'number'].includes(typeof raw.line) && QUERY_PARAMS.line.test(line) ? { po, line } : null;
  }
  if (raw.company != null) return typeof raw.company === 'string' && COMPANY_RE.test(raw.company) ? { po, company: raw.company } : null;
  return { po };
}
// A scope as one key (ETags, plans kept): "" for a whole list, else its parameters in order.
export const scopeKey = (scope) => (scope ? ['personId', 'po', 'company', 'line'].filter((k) => scope[k] != null).map((k) => `${k}=${scope[k]}`).join('&') : '');
export const sameScope = (a, b) => scopeKey(a || {}) === scopeKey(b || {});

// An offer's payload: { action, month?, scope? }, or null.
export function offerOf(payload) {
  if (!isMap(payload) || !OFFER_ACTIONS.includes(payload.action)) return null;
  if (payload.month != null && !QUERY_PARAMS.month.test(String(payload.month))) return null;
  const scope = scopeOf(payload.scope);
  if (!scope) return null;
  return { action: payload.action, ...(payload.month ? { month: String(payload.month) } : {}), ...(scopeKey(scope) ? { scope } : {}) };
}

// A message's id: 16 random hex digits (each reply its own).
export const messageId = () => [...globalThis.crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
// PO Boost's answers on the channel.
export const helloAck = ({ id, nonce, version }) => ({ channel: CHANNEL, v: CHANNEL_VERSION, type: 'hello-ack', id, nonce, payload: { product: 'PO Boost', version, protocols: [...PROTOCOLS], configured: true } });
export function resultMessage({ id, nonce, action, status, summary }) {
  return { channel: CHANNEL, v: CHANNEL_VERSION, type: 'result', id, nonce, payload: { action, status: ['done', 'cancelled', 'failed'].includes(status) ? status : 'failed', summary: summaryOf(summary) } };
}
// A result's summary: plain counts and words, short (never Talentia's data: the callers give counts only).
export const summaryOf = (s) => String(s ?? '').replace(INVISIBLE, '').slice(0, 200);

// At most `max` offers in a minute (`times`: those accepted before, ms): whether one more is, and the times kept.
export function rateCheck(times, now = Date.now(), { max = LIMITS.offersPerMinute, windowMs = 60e3 } = {}) {
  const kept = (Array.isArray(times) ? times : []).filter((t) => Number.isFinite(t) && now - t >= 0 && now - t < windowMs);
  if (kept.length >= max) return { ok: false, times: kept };
  return { ok: true, times: [...kept, now] };
}

// ---------------------------------------------------------------- the manifest

const textOf = (v, max) => {
  if (typeof v === 'string') {
    const s = plain(v, max);
    return s ? { en: s, fr: s } : null;
  }
  if (!isMap(v)) return null;
  const en = v.en == null ? '' : plain(v.en, max);
  const fr = v.fr == null ? '' : plain(v.fr, max);
  if (en === null || fr === null || (!en && !fr)) return null;
  return { en: en || fr, fr: fr || en };
};

// The service's manifest (`GET {manifest}`): { manifest } with only what PO Boost uses, each checked, or { problems }
// (i18n keys). An action of a kind PO Boost does not know, or whose declared method is not its kind's, or whose path is
// not a plain same-origin one, is left out and said (`manifest.ignored`); the rest of the manifest stays usable.
// The manifest's `features` (tracker 0.33.0, 1.77): short tokens, at most 32 taken, unknown ones kept but never acted on.
export const FEATURE_RE = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/;
export const featuresOf = (raw) => (Array.isArray(raw) ? [...new Set(raw.filter((f) => typeof f === 'string' && FEATURE_RE.test(f)))].slice(0, 32) : []);
// Whether the service takes `final` on an acknowledgment (1.77: `"finalReceipt"` among its features).
export const takesFinal = (manifest) => Array.isArray(manifest?.features) && manifest.features.includes('finalReceipt');
// Whether the service takes POs received automatically (1.79: `"autoReceipt"` among its features): the snapshot's
// export schema 1.3 (each PO's `autoReceipt`), and the plan feedback `auto_receipt`. Otherwise 1.2 and no such feedback.
export const takesAutoReceipt = (manifest) => Array.isArray(manifest?.features) && manifest.features.includes('autoReceipt');

export function manifestOf(raw) {
  if (typeof raw === 'string') {
    if (raw.length > LIMITS.manifest) return { problems: [{ key: 'svc.m.tooLarge' }] };
    try {
      raw = JSON.parse(raw);
    } catch {
      return { problems: [{ key: 'svc.m.json' }] };
    }
  }
  if (!isMap(raw) || raw.schema !== 'companion.manifest' || raw.version !== 1) return { problems: [{ key: 'svc.m.schema' }] };
  if (!Number.isInteger(raw.revision) || raw.revision < 0 || raw.revision > 2 ** 31) return { problems: [{ key: 'svc.m.revision' }] };
  const problems = [];
  const ignored = [];
  const user = isMap(raw.user) ? plain(raw.user.name, 80) : null;
  // 1.76: the first name to greet with, else the name.
  const firstName = isMap(raw.user) ? plain(raw.user.firstName, 40) : null;
  const provider = isMap(raw.provider) ? textOf(raw.provider.name, 80) : typeof raw.provider === 'string' ? textOf(raw.provider, 80) : null;
  const providerVersion = isMap(raw.provider) ? plain(String(raw.provider.version ?? ''), 40) : null;
  const openMonth = typeof raw.openMonth === 'string' && QUERY_PARAMS.month.test(raw.openMonth) ? raw.openMonth : null;
  const closesOn = typeof raw.closesOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.closesOn) ? raw.closesOn : null;
  // 1.82: the next receiving deadline (a "by tomorrow" chip), as `closesOn`.
  const nextClosesOn = typeof raw.nextClosesOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.nextClosesOn) ? raw.nextClosesOn : null;
  let antiforgery = null;
  if (raw.antiforgery != null) {
    const a = raw.antiforgery;
    const path = isMap(a) ? pathOf(a.path) : null;
    if (!path || path.includes('?') || !HEADER_RE.test(String(a.header ?? '')) || !FIELD_RE.test(String(a.field ?? ''))) problems.push({ key: 'svc.m.antiforgery' });
    else antiforgery = { path, header: a.header, field: a.field };
  }
  const postHeaders = {};
  if (raw.postHeaders != null) {
    if (!isMap(raw.postHeaders) || Object.keys(raw.postHeaders).length > LIMITS.postHeaders) problems.push({ key: 'svc.m.postHeaders' });
    else {
      for (const [k, v] of Object.entries(raw.postHeaders)) {
        // Fixed values only, named X-…; never one PO Boost sets itself.
        if (!HEADER_RE.test(k) || /^x-companion(-version)?$/i.test(k) || (antiforgery && k.toLowerCase() === antiforgery.header.toLowerCase())
          || typeof v !== 'string' || v.length > 100 || /[^\x20-\x7e]/.test(v)) problems.push({ key: 'svc.m.postHeaders' });
        else postHeaders[k] = v;
      }
    }
  }
  const actions = [];
  const list = Array.isArray(raw.actions) ? raw.actions : [];
  if (raw.actions != null && !Array.isArray(raw.actions)) problems.push({ key: 'svc.m.actions' });
  const ids = new Set();
  for (const a of list.slice(0, 40)) {
    const id = isMap(a) && ACTION_ID_RE.test(String(a.id ?? '')) ? a.id : null;
    if (!id || ids.has(id)) { ignored.push({ id: id || '?', why: 'id' }); continue; }
    if (!Object.hasOwn(KINDS, a.kind)) { ignored.push({ id, why: 'kind', kind: String(a.kind ?? '').slice(0, 40) }); continue; }
    const label = textOf(a.label, 60);
    if (!label) { ignored.push({ id, why: 'label' }); continue; }
    const e = isMap(a.endpoint) ? a.endpoint : {};
    if (e.method != null && String(e.method).toUpperCase() !== KINDS[a.kind]) { ignored.push({ id, why: 'method' }); continue; }
    // `query`: the parameters PO Boost fills, as a list (1.76: `["month", "personId", "po", "line"]`) or as
    // `{ month: "yyyy-MM" }`; for `openPage` fixed plain values (`tab: receive`). Only those listed are ever sent.
    const q = e.query == null ? {} : Array.isArray(e.query) ? e.query : isMap(e.query) ? e.query : null;
    const params = [];
    const fixed = {};
    // 1.82: an `openPage` parameter filled with the PO PO Boost shows (`{ poNumber: 'po', company: 'company' }`).
    const fills = {};
    // A PO's figures (1.82) take its number and company, both.
    const takes = (k) => k === 'month' || a.kind === 'reviewPlan' || (a.kind === 'poInfo' && (k === 'po' || k === 'company'));
    let queryOk = !!q;
    if (a.kind === 'hierarchy') {
      // Its filters, all optional (1.89): those PO Boost knows kept, another plain name left out; anything else refused.
      for (const [k, x] of Array.isArray(q) ? q.map((n) => [n, n]) : Object.entries(q || {})) {
        if (typeof k !== 'string' || !FIXED_KEY_RE.test(k) || x !== k) queryOk = false;
        else if (HIERARCHY_PARAMS.includes(k) && !params.includes(k)) params.push(k);
      }
    } else if (Array.isArray(q)) {
      for (const k of q) {
        if (typeof k === 'string' && Object.hasOwn(QUERY_PARAMS, k) && takes(k) && !params.includes(k)) params.push(k);
        else queryOk = false;
      }
    } else {
      for (const [k, x] of Object.entries(q || {})) {
        if (k === 'month' && x === 'yyyy-MM') params.push('month');
        else if (a.kind === 'reviewPlan' && SCOPE_PARAMS.includes(k) && x === k) params.push(k);
        else if (a.kind === 'poInfo' && (k === 'po' || k === 'company') && x === k) params.push(k);
        else if (a.kind === 'openPage' && FIXED_KEY_RE.test(k) && typeof x === 'string' && Object.hasOwn(PLACEHOLDERS, x)) fills[k] = PLACEHOLDERS[x];
        else if (a.kind === 'openPage' && FIXED_KEY_RE.test(k) && !Object.hasOwn(QUERY_PARAMS, k) && typeof x === 'string' && FIXED_VALUE_RE.test(x)) fixed[k] = x;
        else queryOk = false;
      }
    }
    if (a.kind === 'poInfo' && !(params.includes('po') && params.includes('company'))) queryOk = false;
    if (!queryOk) { ignored.push({ id, why: 'query' }); continue; }
    const path = pathOf(e.path);
    if (!path || path.includes('?')) { ignored.push({ id, why: 'path' }); continue; }
    // A snapshot's follow-ups: the dry run's id in place of `{id}`, on the same site.
    let follow = null;
    if (a.kind === 'sendSnapshot') {
      const sub = (x) => (typeof x === 'string' && x.split('{id}').length === 2 ? pathOf(x.replace('{id}', 'ID')) : null);
      if (!sub(e.apply) || !sub(e.discard)) { ignored.push({ id, why: 'path' }); continue; }
      follow = { apply: e.apply, discard: e.discard };
    }
    if (actions.length >= LIMITS.actions) { ignored.push({ id, why: 'many' }); continue; }
    ids.add(id);
    actions.push({ id, kind: a.kind, label, description: textOf(a.description, 140), method: KINDS[a.kind], path, query: params, fixed, ...(Object.keys(fills).length ? { fills } : {}), ...(follow ? follow : {}) });
  }
  if (problems.length) return { problems };
  return { manifest: { revision: raw.revision, provider, providerVersion, user: user ? { name: user, ...(firstName ? { firstName } : {}) } : null, openMonth, closesOn, nextClosesOn, antiforgery, postHeaders, actions, ignored, features: featuresOf(raw.features) } };
}

// What of a manifest the user sees, and what decides where PO Boost sends: a new revision that changes any of it is
// reviewed (who is signed in, the open month and the revision itself are not).
export function manifestVisible(m) {
  if (!m) return null;
  return {
    actions: m.actions.map((a) => ({ id: a.id, kind: a.kind, label: a.label, description: a.description, path: a.path, query: a.query, fixed: a.fixed, ...(a.fills ? { fills: a.fills } : {}), apply: a.apply || null, discard: a.discard || null })),
    antiforgery: m.antiforgery, postHeaders: m.postHeaders, provider: m.provider,
  };
}
// What changes from `before` (the manifest confirmed, or null) to `after`: [{ field, id?, before, after, sensitive }]. A
// changed endpoint, antiforgery or fixed header is sensitive: it decides where PO Boost sends.
export function manifestChanges(before, after) {
  const a = manifestVisible(before) || { actions: [], antiforgery: null, postHeaders: {}, provider: null };
  const b = manifestVisible(after);
  const out = [];
  const same = (x, y) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
  const byId = (list) => new Map(list.map((x) => [x.id, x]));
  const A = byId(a.actions);
  const B = byId(b.actions);
  for (const [id, x] of B) {
    const y = A.get(id);
    if (!y) out.push({ field: 'action', id, before: null, after: x, sensitive: true });
    else {
      if (!same(x.label, y.label) || !same(x.description, y.description)) out.push({ field: 'label', id, before: y.label, after: x.label, sensitive: false });
      const changed = ['query', 'fixed', 'fills', 'apply', 'discard'].filter((k) => !same(x[k], y[k]));
      const shown = (m) => [`${m.kind} ${m.path}`, ...changed.map((k) => `${k}: ${m[k] == null ? '—' : typeof m[k] === 'string' ? m[k] : JSON.stringify(m[k])}`)].join(' · ');
      if (x.kind !== y.kind || x.path !== y.path || changed.length) out.push({ field: 'endpoint', id, before: shown(y), after: shown(x), sensitive: true });
    }
  }
  for (const [id, y] of A) if (!B.has(id)) out.push({ field: 'action', id, before: y, after: null, sensitive: false });
  if (!same(a.antiforgery, b.antiforgery)) out.push({ field: 'antiforgery', before: a.antiforgery, after: b.antiforgery, sensitive: true });
  if (!same(a.postHeaders, b.postHeaders)) out.push({ field: 'postHeaders', before: a.postHeaders, after: b.postHeaders, sensitive: true });
  if (!same(a.provider, b.provider)) out.push({ field: 'provider', before: a.provider, after: b.provider, sensitive: false });
  return out;
}

// The path of an action's endpoint for a request: its month filled when it takes one, its fixed parameters (openPage),
// and (1.76) the scope's parameters its endpoint lists, only those: null when the scope needs one it does not list (a
// person's plan read as the whole list would be another plan). A PO's company (1.76.1) is sent when listed, and left
// out otherwise (it only tells two POs of one number apart). `acknowledgeClosedPeriod` (1.90): the user chose to receive
// in a month the service says is closed ("Continue anyway"); sent with the plan's request only.
export function actionPath(action, { month = null, scope = null, acknowledgeClosedPeriod = false } = {}) {
  // An `openPage` with placeholders (1.82): only with its PO (openPageUrl).
  if (action?.fills) return null;
  const query = {};
  if (action.query?.includes('month') && month) query.month = month;
  for (const k of SCOPE_PARAMS) {
    if (scope?.[k] == null) continue;
    if (!action.query?.includes(k)) {
      if (k === 'company') continue;
      return null;
    }
    query[k] = String(scope[k]);
  }
  if (acknowledgeClosedPeriod) query.acknowledgeClosedPeriod = 'true';
  return pathOf(action.path, { fixed: action.fixed || null, query: Object.keys(query).length ? query : null });
}
// A snapshot's follow-up path (`apply`, `discard`) for the dry run's id (a plain id only).
export function followPath(action, which, id) {
  const tpl = action?.[which];
  if (typeof tpl !== 'string' || !/^[A-Za-z0-9-]{1,80}$/.test(String(id))) return null;
  return pathOf(tpl.replace('{id}', String(id)));
}

// The manifest's actions this service may use (its settings' features: the ceiling), and the first one of `kind`.
export function actionsAllowed(manifest, allowed) {
  return (manifest?.actions || []).filter((a) => !FEATURE_OF[a.kind] || allowed(FEATURE_OF[a.kind]));
}
export const actionOf = (manifest, kind, allowed) => actionsAllowed(manifest, allowed).find((a) => a.kind === kind) || null;

// Whether the service takes a snapshot for a part of its list (1.82: `"scopedSnapshot"` among its features): a page's
// offer scoped to a PO or a person is then honoured, written in export schema 1.4. Never otherwise.
export const takesScopedSnapshot = (manifest) => Array.isArray(manifest?.features) && manifest.features.includes('scopedSnapshot');

// An `openPage` action for a PO (1.82: `{ poNumber: "{po}", company: "{company}" }`): its address on `origin`, the
// placeholders filled with the PO's number and company (each by its pattern, encoded), its fixed parameters kept; null
// when the PO does not fit them, or the action has no placeholder (it is then opened as any other page).
export function openPageUrl(action, origin, { po = null, company = null } = {}) {
  if (action?.kind !== 'openPage' || !isMap(action.fills)) return null;
  const values = { po: po == null ? null : String(po), company: company == null ? null : String(company) };
  const query = {};
  for (const [k, from] of Object.entries(action.fills)) {
    const v = values[from];
    if (v == null || !QUERY_PARAMS[from].test(v)) return null;
    query[k] = v;
  }
  const base = pathOf(action.path, { fixed: action.fixed || null });
  if (!base) return null;
  const [path, search = ''] = base.split('?');
  const params = new URLSearchParams(search);
  for (const [k, v] of Object.entries(query)) params.set(k, v);
  return sameOriginUrl(`${path}?${params.toString()}`, origin);
}
// The first `openPage` action of a manifest that opens a PO (1.82).
export const poPageOf = (manifest) => (manifest?.actions || []).find((a) => a.kind === 'openPage' && a.fills && Object.values(a.fills).includes('po')) || null;

// A PO's figures from the service (`poInfo`, 1.82, tracker 0.36): days only, shown on PO Boost's PO page, never kept.
// { info } with what PO Boost shows, each checked, or null. Numbers: non-negative, bounded; texts plain and short; a row's
// status as given (an unknown one shown as is); `overPo` rows (beyond what the PO can still take, tracker 0.36.3) are
// information only: never counted as to receive. The names are the service's, display only.
export const PO_ROW_STATUSES = Object.freeze(['closedInTalentia', 'autoReceipt', 'toReceive', 'overPo', 'submitted', 'receivedAhead', 'received', 'forecast']);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const days = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e6 ? Math.round(v * 10000) / 10000 : null);
export function poInfoOf(raw, { po = null, company = null, origin = null } = {}) {
  if (typeof raw === 'string') {
    if (raw.length > LIMITS.manifest) return null;
    try { raw = JSON.parse(raw); } catch { return null; }
  }
  if (!isMap(raw)) return null;
  if (!QUERY_PARAMS.po.test(String(raw.po ?? '')) || (po != null && String(raw.po) !== String(po))) return null;
  if (raw.company != null && !COMPANY_RE.test(String(raw.company))) return null;
  if (company != null && raw.company != null && String(raw.company) !== String(company)) return null;
  if (raw.unit != null && raw.unit !== 'day') return null;
  const rows = [];
  for (const r of Array.isArray(raw.rows) ? raw.rows.slice(0, 200) : []) {
    if (!isMap(r) || !QUERY_PARAMS.month.test(String(r.month ?? ''))) continue;
    const status = plain(String(r.status ?? ''), 40) || '';
    rows.push({
      name: plain(r.personName, 80) || '', month: r.month, status,
      validated: days(r.validated) ?? 0, received: days(r.received) ?? 0,
      // Beyond the PO: information only, never to receive here.
      toReceive: status === 'overPo' ? 0 : days(r.toReceive) ?? 0,
      over: status === 'overPo' ? days(r.toReceive) ?? 0 : 0,
      submitted: days(r.submitted) ?? 0, forecast: days(r.forecast) ?? 0,
    });
  }
  const notes = (Array.isArray(raw.notes) ? raw.notes : []).map((n) => plain(n, 200)).filter(Boolean).slice(0, 10);
  let url = null;
  try {
    const u = typeof raw.url === 'string' && raw.url.length <= 300 ? new URL(raw.url) : null;
    if (u && u.protocol === 'https:' && (!origin || u.origin === origin)) url = u.href;
  } catch { url = null; }
  // The PO's project and its lines' budget IDs (tracker 0.47): codes and labels only, never a person's name.
  const project = projectOf(raw.project);
  const lines = [];
  for (const l of Array.isArray(raw.lines) ? raw.lines.slice(0, 200) : []) {
    const number = lineNumberOf(l?.number);
    if (!isMap(l) || number == null) continue;
    lines.push({ number, from: monthOf(l.from), to: monthOf(l.to), budgetLine: budgetRefOf(l.budgetLine), project: projectOf(l.project) });
  }
  const stamp = typeof raw.syncedAt === 'string' && raw.syncedAt.length <= 40 && !Number.isNaN(Date.parse(raw.syncedAt)) ? new Date(raw.syncedAt).toISOString() : null;
  return {
    info: {
      po: String(raw.po), company: raw.company != null ? String(raw.company) : company,
      lang: raw.lang === 'fr' ? 'fr' : 'en',
      ordered: days(raw.ordered), validated: days(raw.validated), received: days(raw.received), toReceive: days(raw.toReceive) ?? 0,
      over: rows.reduce((n, r) => n + r.over, 0),
      closesOn: typeof raw.closesOn === 'string' && DATE_RE.test(raw.closesOn) ? raw.closesOn : null,
      closedOn: typeof raw.closedInTalentiaOn === 'string' && DATE_RE.test(raw.closedInTalentiaOn) ? raw.closedInTalentiaOn : null,
      autoReceipt: raw.autoReceipt === true,
      rows, notes, url,
      title: plain(raw.title, 120), submitted: days(raw.submitted), remaining: days(raw.remaining),
      syncedAt: stamp, syncedBy: plain(raw.syncedBy, 80), stale: raw.stale === true,
      project, lines,
    },
  };
}

// ---------------------------------------------------------------- the budget IDs' tree (1.89, tracker 0.47)

const CODE_MAX = 60;
const monthOf = (v) => (typeof v === 'string' && QUERY_PARAMS.month.test(v) ? v : null);
const lineNumberOf = (v) => {
  const s = typeof v === 'number' && Number.isInteger(v) ? String(v) : typeof v === 'string' ? v : '';
  return /^\d{1,12}$/.test(s) ? s : null;
};
const yearOf = (v) => (Number.isInteger(v) && v >= FY_RANGE[0] && v <= FY_RANGE[1] ? v : null);
const countOf = (v) => (Number.isInteger(v) && v >= 0 && v <= 1e6 ? v : null);
// A project or initiative: { code, name, kind } (`kind` as given: `project`, `initiative`, another one shown as is).
function projectOf(raw) {
  if (!isMap(raw)) return null;
  const code = plain(raw.code, CODE_MAX);
  const name = plain(raw.name ?? raw.label, 200);
  if (!code && !name) return null;
  return { code, name, kind: plain(raw.kind, 40) };
}
// A budget ID a line goes to: { code, fiscalYear }, or null (to confirm).
function budgetRefOf(raw) {
  const code = isMap(raw) ? plain(raw.code, CODE_MAX) : null;
  return code ? { code, fiscalYear: yearOf(raw.fiscalYear) } : null;
}
const issuesOf = (v) => [...new Set((Array.isArray(v) ? v : []).map((x) => plain(x, 40)).filter(Boolean))].slice(0, 10);
const daysOf = (v) => {
  const d = isMap(v) ? v : {};
  return { ordered: days(d.ordered), consumed: days(d.consumed), validated: days(d.validated), received: days(d.received) };
};
// The fixed vocabularies PO Boost says in its own words; another value is shown as given.
export const HIERARCHY_ISSUES = Object.freeze(['budgetToConfirm', 'noLine', 'nearOrdered']);
export const PROJECT_KINDS = Object.freeze(['project', 'initiative']);
export const PROJECT_STATUSES = Object.freeze(['planned', 'running', 'closed']);
export const HIERARCHY_LIMITS = Object.freeze({ nodes: 20000, body: 2 * 1024 * 1024 });

// The path of a `hierarchy` action for a year: `fy` only when its endpoint lists it (a calendar year, 2000–2100); no
// other filter is ever sent. null when the path is not one PO Boost sends to.
export function hierarchyPath(action, { fy = null } = {}) {
  if (action?.kind !== 'hierarchy') return null;
  const base = pathOf(action.path);
  if (!base || base.includes('?')) return null;
  const year = yearOf(fy);
  return year != null && action.query?.includes('fy') ? `${base}?fy=${year}` : base;
}

// The budget IDs' tree (`hierarchy`, tracker 0.47): budget line → project or initiative → PO → PO line, days only. Each
// node checked, its known fields only (no names, no presence: whatever else the service adds is left out); at most
// HIERARCHY_LIMITS.nodes nodes. { tree: { fiscalYear, budgetLines, cut } }, or null when it is not one.
export function hierarchyOf(raw) {
  if (typeof raw === 'string') {
    if (raw.length > HIERARCHY_LIMITS.body) return null;
    try { raw = JSON.parse(raw); } catch { return null; }
  }
  if (!isMap(raw) || !Array.isArray(raw.budgetLines)) return null;
  let left = HIERARCHY_LIMITS.nodes;
  let cut = false;
  const take = (list) => {
    const out = [];
    for (const x of Array.isArray(list) ? list : []) {
      if (left <= 0) { cut = true; break; }
      if (!isMap(x)) continue;
      left -= 1;
      out.push(x);
    }
    return out;
  };
  const common = (x) => ({ days: daysOf(x.days), resourceCount: countOf(x.resourceCount), issues: issuesOf(x.issues) });
  const budgetLines = take(raw.budgetLines).map((b) => ({
    code: plain(b.code, CODE_MAX), fiscalYear: yearOf(b.fiscalYear), label: plain(b.label, 200), ...common(b),
    projects: take(b.projects).map((p) => ({
      code: plain(p.code, CODE_MAX), label: plain(p.label ?? p.name, 200), kind: plain(p.kind, 40), status: plain(p.status, 40), ...common(p),
      orders: take(p.orders).filter((o) => QUERY_PARAMS.po.test(String(o.number ?? ''))).map((o) => ({
        number: String(o.number), company: COMPANY_RE.test(String(o.company ?? '')) ? String(o.company) : null, kind: plain(o.kind, 40),
        from: monthOf(o.from), to: monthOf(o.to), ...common(o),
        orderLines: take(o.orderLines).filter((l) => lineNumberOf(l.number) != null && (l.unit == null || l.unit === 'day')).map((l) => ({
          number: lineNumberOf(l.number), from: monthOf(l.from), to: monthOf(l.to), ...common(l),
        })),
      })),
    })),
  }));
  return { tree: { fiscalYear: yearOf(raw.fiscalYear), budgetLines, cut } };
}

// ---------------------------------------------------------------- requests through the service's tab

// A request PO Boost asks the page script to make, checked before it is sent (and again by the page script):
// { method, path, accept: 'json' | 'text', max, body?: { json } | { file: { name, type, text } }, idempotencyKey?, post? }.
// `post`: the manifest's antiforgery and fixed headers. Returns it normalized, or null.
export function requestOf(req) {
  if (!isMap(req) || !['GET', 'POST'].includes(req.method)) return null;
  const path = pathOf(req.path);
  if (!path) return null;
  const max = Number.isInteger(req.max) && req.max > 0 && req.max <= LIMITS.body ? req.max : LIMITS.manifest;
  const out = { method: req.method, path, accept: req.accept === 'text' ? 'text' : 'json', max, etag: typeof req.etag === 'string' && req.etag.length <= 200 && !/[\r\n]/.test(req.etag) ? req.etag : null };
  if (req.method === 'POST') {
    const post = isMap(req.post) ? req.post : {};
    const anti = post.antiforgery && pathOf(post.antiforgery.path) && HEADER_RE.test(String(post.antiforgery.header)) && FIELD_RE.test(String(post.antiforgery.field))
      ? { path: post.antiforgery.path, header: post.antiforgery.header, field: post.antiforgery.field } : null;
    const fixed = isMap(post.headers) ? Object.fromEntries(Object.entries(post.headers).filter(([k, v]) => HEADER_RE.test(k) && !/^x-companion(-version)?$/i.test(k) && typeof v === 'string' && v.length <= 100 && !/[^\x20-\x7e]/.test(v)).slice(0, LIMITS.postHeaders)) : {};
    out.post = { antiforgery: anti, headers: fixed };
    if (isMap(req.body?.json)) {
      if (sizeOf(req.body.json) > LIMITS.body) return null;
      out.body = { json: req.body.json };
    } else if (isMap(req.body?.file) && typeof req.body.file.text === 'string' && req.body.file.text.length <= LIMITS.body && /^[\w.-]{1,100}$/.test(String(req.body.file.name))) {
      out.body = { file: { field: 'files', name: req.body.file.name, type: 'application/json', text: req.body.file.text } };
    } else if (req.body != null) return null;
    if (req.idempotencyKey != null) {
      if (typeof req.idempotencyKey !== 'string' || !/^[A-Za-z0-9:._-]{1,200}$/.test(req.idempotencyKey)) return null;
      out.idempotencyKey = req.idempotencyKey;
    }
  }
  return out;
}

// The headers of a request: `X-Companion` always; on POST the antiforgery token (read just before, never kept), the
// manifest's fixed headers, and an idempotency key when there is one.
export function headersOf(req, token = null, version = null) {
  const out = { [COMPANION_HEADER[0]]: COMPANION_HEADER[1], Accept: req.accept === 'text' ? 'text/plain, application/json' : 'application/json' };
  if (version && SEMVER_RE.test(String(version))) out[VERSION_HEADER] = String(version);
  if (req.method === 'GET' && req.etag) out['If-None-Match'] = req.etag;
  if (req.method === 'POST') {
    Object.assign(out, req.post?.headers || {});
    if (req.post?.antiforgery && token) out[req.post.antiforgery.header] = token;
    if (req.idempotencyKey) out['Idempotency-Key'] = req.idempotencyKey;
    if (req.body?.json) out['Content-Type'] = 'application/json';
  }
  return out;
}

// ---------------------------------------------------------------- the service's answers

// An answer (`{ status, redirected, text, json }`) as the user reads it: null when it went well, else an i18n key and its
// parameters. 401, a redirect (to a sign-in page) or no tab: sign in; the service refusing PO Boost's requests; acting as
// someone; too many requests; the receipt answers.
export function answerProblem(answer) {
  if (answer?.unknown) return { key: 'svc.err.unknown' };
  if (!answer || answer.noTab || answer.network) return { key: 'svc.err.noTab' };
  const code = String(answer.json?.code ?? answer.json?.error ?? answer.json?.type ?? '').trim();
  const status = answer.status;
  if (answer.redirected || status === 401 || (status >= 300 && status < 400 && status !== 304)) return { key: 'svc.err.signIn' };
  if (status >= 200 && status < 300) return null;
  if (status === 304) return null;
  if (code === 'actas.changed' || code === 'actas.blocked-companion') return { key: 'svc.err.actAs', code };
  if (code === 'companion.unsupported-version') return { key: 'svc.err.version', code };
  if (code === 'poboost.idempotency-conflict') return { key: 'svc.err.conflict', code };
  if (code === 'poboost.own-work') return { key: 'svc.err.ownWork', code };
  if (code === 'poboost.po-unknown') return { key: 'svc.err.poUnknown', code };
  if (code === 'poboost.schema-invalid') return { key: 'svc.err.schema', code };
  // The service knows the PO is received automatically by Talentia (tracker 0.35.1, 1.79): said, never sent again.
  if (code === 'po.auto-receipt') return { key: 'svc.err.autoKnown', code };
  // Final receipts (tracker 0.33.0, 1.77): the PO already closed there, a final receipt never cancelled, its details
  // refused, a receipt recorded final acknowledged without it. Their arguments said only when they look as they should.
  const args = isMap(answer.json?.args) ? answer.json.args : isMap(answer.json) ? answer.json : {};
  const arg = (k, re) => (re.test(String(args[k] ?? '')) ? String(args[k]) : '—');
  if (code === 'poboost.po-closed-in-talentia') return { key: 'svc.err.poClosed', code, params: { po: arg('po', /^\d{1,12}$/), on: arg('on', /^\d{4}-\d{2}-\d{2}$/) } };
  if (code === 'poboost.final-not-cancellable') return { key: 'svc.err.finalNotCancellable', code };
  if (code === 'poboost.final-invalid') return { key: 'svc.err.finalInvalid', code };
  if (code === 'poboost.final-mismatch') return { key: 'svc.err.finalMismatch', code, params: { po: arg('po', /^\d{1,12}$/), receiptNo: arg('receiptNo', /^\d{1,9}$/) } };
  if (code === 'plan.future-month' || code === 'plan.closed' || code === 'month.invalid') return { key: 'svc.err.planWindow', code };
  // 1.76.1: a scope the service does not take (the page's address not as it should be).
  if (code === 'plan.filter-invalid') return { key: 'svc.err.filterInvalid', code };
  if (code === 'request.antiforgery') return { key: 'svc.err.antiforgery', code };
  // 1.76: out of the user's scope, or their own work: nothing for them there.
  if (status === 404 && (code === 'not-found' || code === '')) return { key: 'svc.err.nothingHere', code };
  if (status === 429) return { key: 'svc.err.rate' };
  if (status === 403) return { key: 'svc.err.refused', code };
  if (status === 400) return { key: 'svc.err.refused', code };
  return { key: 'svc.err.other', params: { status } };
}
// A plan refused because its month is closed, and the service letting this user go on anyway (1.90): { month, closedOn },
// else null. Only a 400 plan.closed whose args say reason "closed", overridable true and a closedOn date; an older
// service (no such fields), a month not open yet or overridable false: null (no way around it).
export function closedPeriodOf(answer) {
  if (answer?.status !== 400 || String(answer.json?.code ?? '').trim() !== 'plan.closed') return null;
  const args = isMap(answer.json?.args) ? answer.json.args : null;
  if (!args || args.reason !== 'closed' || args.overridable !== true) return null;
  const closedOn = String(args.closedOn ?? '');
  const month = String(args.month ?? '');
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(closedOn) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
  return { month, closedOn };
}
// The service's own title of a problem (shown only as secondary, plain text).
export const answerTitle = (answer) => plain(answer?.json?.title ?? '', 200) || '';

// ---------------------------------------------------------------- receipt acknowledgments

// A quantity as PO Boost writes it in keys and hashes: up to 4 decimals, no trailing zeros ("19.75", "1", "0.5").
export const canonicalQuantity = (q) => (Number.isFinite(Number(q)) ? String(Math.round(Number(q) * 1e4) / 1e4) : '');
// The canonical form of a receipt's lines (the tracker derives the same when no key is sent): "lineId=unit:quantity" pairs,
// sorted, joined by ";".
export const canonicalLines = (lines) => [...lines].map((l) => `${String(l.lineId ?? '')}=${l.unit}:${canonicalQuantity(l.quantity)}`).sort().join(';');

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// A receipt's idempotency key: company:poNumber:r<no>:<date>:<the first 12 hex digits of the SHA-256 of its lines>.
export async function receiptKey({ company, poNumber, receiptNo, date, lines }) {
  return `${company}:${poNumber}:r${receiptNo}:${date}:${(await sha256Hex(canonicalLines(lines))).slice(0, 12)}`;
}
// A plan item's feedback key (no receipt: not found, a check failed, received automatically).
// `auto_receipt` (1.79): a plan item on a PO Talentia receives by itself when invoiced (lib/auto-receipt.js).
export const AUTO_RECEIPT_OUTCOME = 'auto_receipt';
export const feedbackKey = ({ planRef, planRevision, outcome }) => `${planRef}:${planRevision ?? 0}:${outcome}`;

// A receipt acknowledgment's body (`companion.receipt` v1): only what Talentia confirmed, days (or months, a deliverable),
// never amounts or names; `talentiaUser` the login Talentia knows (it never grants anything).
// `verified` (1.76): true only for a receipt PO Boost read back in Talentia (the tracker counts it as confirmed).
export function receiptAck({ company, poNumber, receiptNo = null, date = null, lines, outcome = 'received', reason = null, talentiaUser = '', verified = false }) {
  return {
    schema: 'companion.receipt', version: 1, company: String(company), poNumber: String(poNumber),
    ...(receiptNo != null ? { talentiaReceiptNo: String(receiptNo) } : {}), ...(date ? { date } : {}),
    lines: lines.map((l) => ({ lineId: String(l.lineId ?? ''), unit: l.unit, quantity: l.quantity == null ? null : Number(canonicalQuantity(l.quantity)), planRef: l.planRef, planRevision: l.planRevision ?? 0 })),
    outcome, reason: reason || null, talentiaUser: String(talentiaUser || ''), verified: verified === true,
  };
}

// An acknowledgment as sent (1.77): `final: true` only on one of a receipt PO Boost entered as a final receipt and read back
// (`entry.final`), received and verified, to a service whose manifest takes it (takesFinal); never `final: false`, never to
// one that does not (an unknown field to it).
export function ackForSend(entry, manifest) {
  const { final, ...body } = entry?.body || {};
  return entry?.final === true && body.outcome === 'received' && body.verified === true && takesFinal(manifest) ? { ...body, final: true } : body;
}

// ---------------------------------------------------------------- snapshots (dry run, apply)

const count = (v) => (Array.isArray(v) ? v.length : Number.isFinite(Number(v)) ? Number(v) : 0);
// The service's answer to a snapshot (SnapshotDto): counts only, as PO Boost shows them.
export function snapshotReportOf(raw) {
  if (!isMap(raw)) return null;
  // Applied: what was done (`report.result`, as `report.plan`); a dry run: what would be.
  const plan = isMap(raw.report?.result) ? raw.report.result : isMap(raw.report?.plan) ? raw.report.plan : {};
  const parse = isMap(raw.report?.parse) ? raw.report.parse : {};
  const named = Array.isArray(parse.companiesOutsideScope) ? parse.companiesOutsideScope : Array.isArray(parse.outsideScope) ? parse.outsideScope
    : Array.isArray(parse.refused) ? parse.refused : Array.isArray(parse.refused?.companies) ? parse.refused.companies : [];
  const outside = [...new Set(named
    .map((c) => (isMap(c) ? c.company : c)).filter((c) => typeof c === 'string' && /^[\w-]{1,20}$/.test(c)))].slice(0, 50);
  const n = {};
  for (const k of ['posCreated', 'posUpdated', 'posUnchanged', 'linesAdded', 'linesUpdated', 'linesRemoved', 'receiptsAdded', 'receiptsUpdated', 'receiptsMissing']) n[k] = count(plan[k]);
  for (const k of ['receiptsFlagged', 'proposals', 'closedMonthFills', 'suppliersCreated']) n[k] = count(plan[k]);
  return {
    id: typeof raw.id === 'string' || Number.isInteger(raw.id) ? String(raw.id) : null, status: plain(String(raw.status ?? ''), 40) || '',
    counts: n, outside, beforeGoLive: raw.beforeGoLive === true, incomplete: raw.incomplete === true, applied: isMap(raw.report?.result),
  };
}
