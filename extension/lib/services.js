// Connected services (1.74, docs/companion.md), without UI: the services an organization's settings name (format 2,
// `services[]`), each checked strictly; the 1.69 `companion` block read as one of them (id `companion`, files only); what
// each value is and where it comes from (PO Boost's own default, or the organization's settings); and what new settings
// would change in them, readably, the sensitive changes marked. PO Boost 1.74 contacts no service and asks for no access to
// any: a service's receipt plan comes as a file, and its results wait in this browser (1.75 adds the service's tab).

// What a service may do, each `deny` unless the settings allow it (the ceiling: a service never switches on more).
export const SERVICE_FEATURES = Object.freeze(['receivePlan', 'sendSnapshot', 'sendReceipts', 'settingsRefresh', 'pageHandoff', 'peopleNames', 'hierarchy']);
// The channel and sign-in this PO Boost speaks: another one names a service it cannot use (said so, kept).
export const SERVICE_CHANNEL = 'companion/1';
export const SERVICE_AUTH = 'session';
export const SERVICE_LIMITS = Object.freeze({ services: 10, name: 60 });
// The id the 1.69 companion block takes as a service.
export const COMPANION_SERVICE_ID = 'companion';

const ID_RE = /^[a-z0-9-]{3,40}$/;
const TOKEN_RE = /^[A-Za-z0-9._/-]{1,40}$/;
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const plain = (v, max) => {
  if (v == null) return '';
  if (typeof v !== 'string') return null;
  const s = v.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
  return s.length > max ? null : s;
};
// Hosts of Talentia's and VDoc's clouds: never a service.
const TALENTIA_HOSTS = /(^|\.)talentiacloud\.com$|(^|\.)saas-talentia\.eu$/i;

// A service's name: { en, fr } (one of them at least; the other takes it), or one text for both.
function nameOf(raw) {
  if (typeof raw === 'string') {
    const s = plain(raw, SERVICE_LIMITS.name);
    return s ? { en: s, fr: s } : null;
  }
  if (!isMap(raw)) return null;
  const en = plain(raw.en, SERVICE_LIMITS.name);
  const fr = plain(raw.fr, SERVICE_LIMITS.name);
  if (en == null || fr == null || (!en && !fr)) return null;
  return { en: en || fr, fr: fr || en };
}

// `raw`: the settings' `services`; `problems`: where each problem is said (i18n keys); `addressOf`, `pathOf`, `scopeOf`:
// org-config's checks (an address kept as its origin, a path on a site, a scope of codes); `forbidden`: Talentia's and
// VDoc's origins (never a service's); `companion`: whether the settings hold a 1.69 companion block (its id is taken).
// Returns the services kept (null for none).
export function servicesFrom(raw, problems, { addressOf, pathOf, scopeOf, forbidden = [], companion = false } = {}) {
  if (raw == null) return null;
  if (!Array.isArray(raw) || raw.length > SERVICE_LIMITS.services) {
    problems.push({ key: 'org.err.services', path: 'services', params: { max: SERVICE_LIMITS.services } });
    return null;
  }
  const out = [];
  const ids = new Set(companion ? [COMPANION_SERVICE_ID] : []);
  const origins = new Set();
  raw.forEach((s, i) => {
    const path = `services[${i}]`;
    const before = problems.length;
    const fail = (key, field, params) => problems.push({ key, path: field ? `${path}.${field}` : path, ...(params ? { params } : {}) });
    if (!isMap(s)) return fail('org.err.service');
    const id = typeof s.id === 'string' ? s.id : '';
    if (!ID_RE.test(id)) fail('org.err.serviceId', 'id');
    else if (ids.has(id)) fail('org.err.serviceIdTaken', 'id', { id });
    ids.add(id);
    const name = nameOf(s.name);
    if (!name) fail('org.err.serviceName', 'name', { max: SERVICE_LIMITS.name });
    // Its origin only: a path, a query or a fragment is refused rather than dropped (what the settings say is what is used).
    const given = typeof s.origin === 'string' ? s.origin.trim().replace(/\/$/, '') : '';
    const address = given ? addressOf(given) : null;
    if (!address || address.origin !== given) fail('org.err.serviceOrigin', 'origin');
    else if (origins.has(address.origin)) fail('org.err.serviceOriginTaken', 'origin', { origin: address.origin });
    else if (forbidden.includes(address.origin) || TALENTIA_HOSTS.test(new URL(address.origin).hostname)) fail('org.err.serviceOriginTalentia', 'origin');
    const manifest = pathOf(s.manifest);
    if (!manifest) fail('org.err.serviceManifest', 'manifest');
    // The channel and sign-in: kept as given (a later PO Boost's may be usable); this one uses only its own.
    const channel = s.channel == null ? null : typeof s.channel === 'string' && TOKEN_RE.test(s.channel) ? s.channel : undefined;
    if (channel === undefined) fail('org.err.serviceChannel', 'channel');
    const auth = s.auth == null ? null : typeof s.auth === 'string' && TOKEN_RE.test(s.auth) ? s.auth : undefined;
    if (auth === undefined) fail('org.err.serviceAuth', 'auth');
    const features = {};
    if (s.features != null) {
      if (!isMap(s.features)) fail('org.err.serviceFeatures', 'features');
      else {
        for (const f of SERVICE_FEATURES) {
          const v = s.features[f];
          if (v == null) continue;
          if (v !== 'allow' && v !== 'deny') fail('org.err.serviceFeatures', `features.${f}`);
          else features[f] = v;
        }
      }
    }
    const scope = scopeOf(s.scope, (field, params) => fail('org.err.serviceScope', field ? `scope.${field}` : 'scope', params));
    if (problems.length > before) return;
    origins.add(address.origin);
    out.push({ id, name, origin: address.origin, manifest, channel, auth, features, scope });
  });
  return out.length ? out : null;
}

// A service's values with PO Boost's defaults: each feature `deny` unless allowed. `usable`: the channel and sign-in this
// version speaks (a service of the settings); `files`: the 1.69 companion's, which exchanges files only.
export const featureOf = (service, f) => (service?.features?.[f] === 'allow' ? 'allow' : 'deny');
export const allows = (service, f) => featureOf(service, f) === 'allow';
export const serviceUsable = (service) => !!service && !service.files && service.channel === SERVICE_CHANNEL && service.auth === SERVICE_AUTH;
// Why a service cannot be used (an i18n key), or null.
export function unusableWhy(service) {
  if (!service || service.files) return null;
  if (service.auth !== SERVICE_AUTH) return 'svc.why.auth';
  if (service.channel !== SERVICE_CHANNEL) return 'svc.why.channel';
  return null;
}

// The 1.69 companion block as a service (id `companion`): its name for both languages, its address, files only, and the
// features its switches imply: its file exchange receives plans (Purchase orders → Import receipt plan) and gives
// snapshots (Reports → Export for companion); names of people when it may send them.
export function companionService(companion) {
  if (!companion) return null;
  const files = companion.features?.fileExchange === true;
  const features = { receivePlan: files ? 'allow' : 'deny', sendSnapshot: files ? 'allow' : 'deny', peopleNames: companion.features?.peopleNames === true ? 'allow' : 'deny' };
  return {
    id: COMPANION_SERVICE_ID, name: { en: companion.name, fr: companion.name }, origin: companion.url, manifest: null, channel: null, auth: null,
    features, scope: { companies: [...companion.scope.companies], suppliers: [...companion.scope.suppliers] }, files: true, invoices: companion.features?.invoicesInSnapshot === true,
  };
}

// The entry of `services` the 1.69 companion block is a legacy alias of (1.74): the one at the companion's address. Null
// when none: the companion is then a service of its own.
export function companionAlias(settings) {
  const url = settings?.companion?.url;
  return url ? (settings?.services || []).find((s) => s.origin === url) || null : null;
}

// A service with its legacy companion block (1.74): the service's own values win (name, features it says, scope,
// channel, sign-in); the companion only fills the features the service does not name (its file exchange: receipt plans
// from a file, snapshots), and says whether invoices go in the snapshot. `filled`: the features it filled.
function withCompanion(service, companion) {
  const legacy = companionService(companion);
  const features = { ...service.features };
  const filled = [];
  for (const [f, v] of Object.entries(legacy.features)) {
    if (features[f] == null && v === 'allow') { features[f] = v; filled.push(f); }
  }
  return { ...service, features, filled, invoices: legacy.invoices, companion: true };
}

// Every service of the settings, each once: those of `services`, then the 1.69 companion as a service of its own, unless
// it is a legacy alias of one of them (the same address: one service, 1.74).
export function servicesOf(settings) {
  const list = settings?.services || [];
  const alias = companionAlias(settings);
  if (alias) return list.map((s) => (s === alias ? withCompanion(s, settings.companion) : s));
  return [...list, companionService(settings?.companion)].filter(Boolean);
}

// The first service that allows `feature` (its plan, its snapshot), or null.
export const serviceFor = (settings, feature) => servicesOf(settings).find((s) => allows(s, feature)) || null;

// A service's name in `lang`.
export const serviceName = (service, lang = 'en') => (service ? service.name?.[lang] || service.name?.en || service.id : '');
export const serviceHost = (service) => { try { return new URL(service.origin).host; } catch { return ''; } };

// Each value of a service and where it comes from, for Settings & help → Services: 'org' (the organization's settings),
// 'companion' (its 1.69 companion block) or 'builtin' (PO Boost's own default: a feature not named, so `deny`).
//   [{ field, value, source }]: fields 'origin', 'manifest', 'channel', 'auth', 'features.<f>', 'scope'.
export function serviceValues(service) {
  const from = service.files ? 'companion' : 'org';
  // What matters (1.74): its address and sign-in; its description path and channel only when they keep it from being used.
  const rows = [
    { field: 'origin', value: service.origin, source: from },
    ...(service.files ? [] : [
      ...(serviceUsable(service) ? [] : [{ field: 'manifest', value: service.manifest, source: from }, { field: 'channel', value: service.channel, source: from }]),
      { field: 'auth', value: service.auth, source: from },
    ]),
  ];
  for (const f of SERVICE_FEATURES) {
    const given = service.files ? (['receivePlan', 'sendSnapshot', 'peopleNames'].includes(f) ? service.features[f] : null) : service.features[f] ?? null;
    // Filled by its legacy companion block (1.74): said so.
    rows.push({ field: `features.${f}`, value: featureOf(service, f), source: !given ? 'builtin' : service.filled?.includes(f) ? 'companion' : from });
  }
  rows.push({ field: 'scope', value: service.scope, source: from });
  return rows;
}

// What settings `after` would change in the services of `before` (a refresh: a file, a link or pasted text), readably:
// [{ id, name, kind: 'added' | 'removed' | 'changed', changes: [{ field, before, after, sensitive }] }]. A change of its
// address (`origin`), description path, channel, sign-in (`auth`) or scope, or (1.98) a feature turned on, is sensitive: shown in
// red. Unchanged services are left out.
export const SENSITIVE_FIELDS = Object.freeze(['origin', 'manifest', 'channel', 'auth', 'scope']);
const isSensitive = (field, after) => SENSITIVE_FIELDS.includes(field.split('.')[0]) || (field.startsWith('features.') && after === 'allow');
export function serviceChanges(before, after) {
  // One service is the same before and after by its id, or else by its address (1.74: another id for the same service,
  // or a companion block now the legacy alias of a service): then changed, the one it replaces said (`replaces`).
  const listA = servicesOf(before);
  const listB = servicesOf(after);
  const pairOf = new Map();
  for (const s of listB) {
    const same = listA.find((x) => x.id === s.id) || listA.find((x) => x.origin === s.origin && ![...pairOf.values()].includes(x) && !listB.some((y) => y.id === x.id));
    if (same) pairOf.set(s, same);
  }
  const a = new Map(listA.filter((x) => ![...pairOf.values()].includes(x)).map((x) => [x.id, x]));
  const b = new Map(listB.filter((x) => !pairOf.has(x)).map((x) => [x.id, x]));
  const out = [];
  const fields = (s) => ({
    origin: s.origin, manifest: s.manifest, channel: s.channel, auth: s.auth, name: s.name,
    ...Object.fromEntries(SERVICE_FEATURES.map((f) => [`features.${f}`, featureOf(s, f)])),
    'scope.companies': s.scope.companies, 'scope.suppliers': s.scope.suppliers,
  });
  for (const [id, s] of b) {
    if (!a.has(id)) out.push({ id, name: s.name, kind: 'added', changes: [], sensitive: true });
  }
  for (const [id, s] of a) {
    if (!b.has(id)) out.push({ id, name: s.name, kind: 'removed', changes: [], sensitive: false });
  }
  for (const [s, was] of pairOf) {
    const x = fields(was);
    const y = fields(s);
    const changes = Object.keys(y).filter((k) => JSON.stringify(x[k] ?? null) !== JSON.stringify(y[k] ?? null))
      .map((field) => ({ field, before: x[field] ?? null, after: y[field] ?? null, sensitive: isSensitive(field, y[field]) }));
    const replaces = was.id !== s.id ? was.id : null;
    if (changes.length || replaces) out.push({ id: s.id, name: s.name, kind: 'changed', changes, sensitive: changes.some((c) => c.sensitive), replaces, replacesName: replaces ? was.name : null });
  }
  return out;
}

// A service as a settings file holds it (org-config exportOrgSettings).
export function exportService(s) {
  return {
    id: s.id, name: { ...s.name }, origin: s.origin, manifest: s.manifest, ...(s.channel != null ? { channel: s.channel } : {}), ...(s.auth != null ? { auth: s.auth } : {}),
    features: { ...s.features }, scope: { companies: [...s.scope.companies], suppliers: [...s.scope.suppliers] },
  };
}
