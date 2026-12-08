// Organization settings (1.64): what ties PO Boost to one organization's Talentia, kept in this browser and never in the
// code: Talentia Finance's address and its sign-in name, VDoc's address and the names of its purchase order application,
// and optional starter line lists. Loaded at first start from a file or a link the organization provides, or typed in;
// exported from Settings to give colleagues. Pure functions: parsed, checked and normalized here, stored by the caller.

export const ORG_KEY = 'orgSettings';
export const ORG_FORMAT = 'po-boost-organization';
export const ORG_VERSION = 1;
// A settings file is small: larger is not one.
export const MAX_ORG_BYTES = 512 * 1024;

const NAME_RE = /^[A-Za-z0-9._-]{1,80}$/;
const SIGN_IN_RE = /^[A-Za-z0-9._-]{1,40}$/;
const CODE_RE = /^[A-Za-z0-9._ /-]{1,40}$/;
const FIELDS = Object.freeze({ category: 'fkCategorie', subcategory: 'fkFamille', item: 'fkArticle', unit: 'fkUniteOeuvre' });
const MAX_LISTS = 200;
const MAX_ITEMS = 500;
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

const text = (v, max) => {
  if (v == null) return '';
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = String(v).replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
  return s.length > max ? null : s;
};

// A host as the browser's permissions name one site (1.64.4): a plain name (letters, digits and dashes between dots, an
// international name as xn--), or an IPv6 address in brackets. Never a wildcard (`*`, or `%2A` the URL decodes to it),
// which would ask for every site under it: access no setup ever lets go of.
const LABEL_RE = /^[a-z0-9-]{1,63}$/;
export const plainHost = (hostname) => {
  const host = String(hostname ?? '');
  if (/^\[[0-9a-f:.]+\]$/.test(host)) return true;
  return host.length > 0 && host.length <= 253 && host.split('.').every((label) => LABEL_RE.test(label));
};

// An address as kept: its origin only (scheme, host, port), https unless `insecure` (development builds, the local mock).
// A sign-in link pasted in its place gives its sign-in name too (/talentiaAuth/sso/{name}/…). Null when not an address.
export function addressOf(value, { insecure = false } = {}) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || raw.length > 2000) return null;
  let u;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (u.username || u.password || !plainHost(u.hostname)) return null;
  if (u.protocol !== 'https:' && !(insecure && u.protocol === 'http:')) return null;
  const signIn = /^\/talentiaAuth\/sso\/([^/]+)\//.exec(u.pathname)?.[1] || '';
  return { origin: u.origin, signInName: SIGN_IN_RE.test(signIn) ? signIn : '' };
}

// Talentia's own cloud addresses, to warn about any other (it may be the organization's own server: the user decides).
export const isTalentiaCloud = (origin) => { try { return new URL(origin).hostname.endsWith('.talentiacloud.com'); } catch { return false; } };
export const isVdocCloud = (origin) => { try { return new URL(origin).hostname.endsWith('.saas-talentia.eu'); } catch { return false; } };

// Talentia's and VDoc's applications, as the first part of a path on any site (1.64.4).
const APP_ROOTS = new Set(['talentiafinance', 'talentiaadmin', 'talentiaauth', 'vdoc']);

// The first part of a path as a server reads it: decoded, without path parameters (;…), `.` and `..` resolved, a
// backslash as a slash, case aside.
function appRootOf(pathname) {
  let path = String(pathname ?? '');
  for (let i = 0; i < 3; i += 1) {
    let decoded;
    try { decoded = decodeURIComponent(path); } catch { break; }
    if (decoded === path) break;
    path = decoded;
  }
  const parts = [];
  for (const raw of path.split(/[/\\]/)) {
    const part = raw.replace(/;.*$/, '').trim().toLowerCase();
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts[0] || '';
}

// A settings link as PO Boost may read it (1.64.4): https (http in development builds), no credentials, a plain host, and
// never a page of Talentia's or VDoc's applications, on any site: some of their GET requests change data (cancel a
// receipt, delete a note), and PO Boost would send one as the user. Gives { url } (a URL) or { problem }.
export function settingsLinkOf(raw, { insecure = false } = {}) {
  let url = null;
  try {
    url = new URL(String(raw ?? '').trim());
  } catch { /* not an address */ }
  if (!url || (url.protocol !== 'https:' && !(insecure && url.protocol === 'http:')) || url.username || url.password || !plainHost(url.hostname)) {
    return { problem: { key: 'org.err.url' } };
  }
  if (APP_ROOTS.has(appRootOf(url.pathname))) return { problem: { key: 'org.err.urlApp' } };
  return { url };
}

// Compared as people read them: accents, case and spacing aside (VDoc's states, lib/vdoc/settings.js).
export const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
// A state or word VDoc's pages are matched on (1.64.4): shorter would match states it does not name ("a" in every one).
export const MIN_STATE_LENGTH = 4;

function itemOf(raw, field) {
  const [code, label, account] = Array.isArray(raw) ? raw : [raw?.code, raw?.label, raw?.account];
  const c = text(code, 40);
  const l = text(label, 120);
  const a = field === 'unit' ? '' : text(account ?? '', 20);
  if (!c || !CODE_RE.test(c) || l == null || a == null) return null;
  return field === 'unit' ? { code: c, label: l || c } : { code: c, label: l || c, account: a, unit: '' };
}

function listOf(raw, i, problems) {
  const where = `lineLists[${i}]`;
  const field = String(raw?.field || '');
  const company = text(raw?.company, 20);
  const nature = text(raw?.nature, 20);
  const category = text(raw?.category ?? '', 40);
  const subcategory = text(raw?.subcategory ?? '', 40);
  if (!Object.hasOwn(FIELDS, field)) return problems.push({ key: 'org.err.listField', path: where }), null;
  if (!company || !CODE_RE.test(company) || !nature || !CODE_RE.test(nature)) return problems.push({ key: 'org.err.listOwner', path: where }), null;
  if (category == null || subcategory == null) return problems.push({ key: 'org.err.listParent', path: where }), null;
  if ((field === 'subcategory' || field === 'item') && !category) return problems.push({ key: 'org.err.listParent', path: where }), null;
  if (field === 'item' && !subcategory) return problems.push({ key: 'org.err.listParent', path: where }), null;
  const items = Array.isArray(raw?.items) ? raw.items : null;
  if (!items || !items.length || items.length > MAX_ITEMS) return problems.push({ key: 'org.err.listItems', path: where }), null;
  const kept = items.map((it) => itemOf(it, field));
  if (kept.some((it) => !it)) return problems.push({ key: 'org.err.listItems', path: where }), null;
  const at = typeof raw?.seenAt === 'string' && !Number.isNaN(Date.parse(raw.seenAt)) ? new Date(raw.seenAt).toISOString() : null;
  return {
    company, nature, field, category: field === 'subcategory' || field === 'item' ? category : '', subcategory: field === 'item' ? subcategory : '',
    items: kept, seenAt: at,
  };
}

function vdocOf(raw, problems, insecure) {
  if (raw == null || raw === false) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) return problems.push({ key: 'org.err.vdoc', path: 'vdoc' }), null;
  const address = addressOf(raw.url, { insecure });
  if (!address) return problems.push({ key: 'org.err.vdocUrl', path: 'vdoc.url' }), null;
  const name = (key, required) => {
    const v = raw[key] == null ? '' : String(raw[key]).trim();
    if (!v && !required) return '';
    // Never `.` or `..`: each is part of a path (1.64.4).
    if (!NAME_RE.test(v) || /^\.+$/.test(v)) { problems.push({ key: 'org.err.vdocName', path: `vdoc.${key}`, params: { field: key } }); return null; }
    return v;
  };
  const label = (key, max = 120) => {
    const v = text(raw[key] ?? '', max);
    if (v == null) problems.push({ key: 'org.err.vdocLabel', path: `vdoc.${key}`, params: { field: key } });
    return v ?? '';
  };
  // A state or word matched in VDoc's pages: long enough to name one (1.64.4).
  const state = (key, max) => {
    const v = label(key, max);
    if (v && fold(v).length < MIN_STATE_LENGTH) {
      problems.push({ key: 'org.err.vdocShort', path: `vdoc.${key}`, params: { field: key, n: MIN_STATE_LENGTH } });
      return null;
    }
    return v;
  };
  const out = {
    url: address.origin,
    ordersApp: name('ordersApp', true), process: name('process', true), listBlock: name('listBlock', true), tasksBlock: name('tasksBlock', false),
    listTitle: label('listTitle'), tasksTitle: label('tasksTitle'), approvedState: state('approvedState', 80), sentState: state('sentState', 80), mailWord: state('mailWord', 40),
  };
  if (Object.values(out).some((v) => v == null)) return null;
  // What PO Boost cannot do without: recognise the orders list, the end of the flow, and the tasks list when there is one.
  const needed = ['listTitle', 'sentState', ...(out.tasksBlock ? ['tasksTitle'] : [])].filter((k) => !out[k]);
  for (const k of needed) problems.push({ key: 'org.err.vdocLabel', path: `vdoc.${k}`, params: { field: k } });
  return needed.length ? null : out;
}

// `input`: the settings as a file or a link gives them (JSON text or the parsed object). `insecure`: http allowed
// (development). Resolves to { settings } (normalized: what is stored) or { problems: [{ key, path, params }] } (i18n keys).
export function parseOrgSettings(input, { source = null, insecure = false } = {}) {
  let raw = input;
  if (typeof input === 'string') {
    if (input.length > MAX_ORG_BYTES) return { problems: [{ key: 'org.err.tooLarge' }] };
    try {
      raw = JSON.parse(input.replace(/^\ufeff/, ''));
    } catch {
      return { problems: [{ key: 'org.err.json' }] };
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { problems: [{ key: 'org.err.notSettings' }] };
  if (raw.format != null && raw.format !== ORG_FORMAT) return { problems: [{ key: 'org.err.notSettings' }] };
  if (raw.version != null && (!Number.isInteger(raw.version) || raw.version > ORG_VERSION || raw.version < 1)) return { problems: [{ key: 'org.err.version' }] };
  const problems = [];
  const name = text(raw.name ?? '', 80);
  if (name == null) problems.push({ key: 'org.err.name', path: 'name' });
  const t = raw.talentia && typeof raw.talentia === 'object' ? raw.talentia : {};
  const address = addressOf(t.url, { insecure });
  if (!address) problems.push({ key: 'org.err.talentiaUrl', path: 'talentia.url' });
  const signInName = String(t.signInName ?? '').trim() || address?.signInName || '';
  if (!SIGN_IN_RE.test(signInName)) problems.push({ key: 'org.err.signInName', path: 'talentia.signInName' });
  const vdoc = vdocOf(raw.vdoc, problems, insecure);
  const lists = raw.lineLists == null ? [] : raw.lineLists;
  if (!Array.isArray(lists) || lists.length > MAX_LISTS) problems.push({ key: 'org.err.lists', path: 'lineLists' });
  const lineLists = Array.isArray(lists) ? lists.slice(0, MAX_LISTS).map((l, i) => listOf(l, i, problems)).filter(Boolean) : [];
  if (problems.length) return { problems };
  return {
    settings: {
      format: ORG_FORMAT, version: ORG_VERSION, name: name || '', talentia: { url: address.origin, signInName }, vdoc, lineLists,
      source: sourceOf(source),
    },
  };
}

const sourceOf = (source) => {
  const kind = ['file', 'url', 'manual', 'demo', 'build'].includes(source?.kind) ? source.kind : 'manual';
  return { kind, label: text(source?.label ?? '', 200) || '', url: kind === 'url' ? String(source.url || '') : '', at: source?.at || new Date().toISOString() };
};

// Settings as stored, checked again (a stored value from an older version, or changed by hand): the same rules.
export function storedOrgSettings(value, { insecure = false } = {}) {
  if (!value || typeof value !== 'object') return null;
  if (value.demo === true) return demoOrgSettings(value);
  const { settings } = parseOrgSettings(value, { source: value.source, insecure });
  return settings || null;
}

// The demo's settings (1.64): those of its copy of Talentia (lib/demo/organization.js), always at the demo's own
// address, which cannot exist: made-up data in this page, nothing sent anywhere. Null when not the demo's.
export function demoOrgSettings(base) {
  const { settings } = parseOrgSettings({ ...base, name: 'Demo' }, { source: { kind: 'demo', at: base?.source?.at } });
  if (!settings || settings.talentia.url !== DEMO_ORIGIN || (settings.vdoc && settings.vdoc.url !== DEMO_ORIGIN)) return null;
  return { ...settings, demo: true };
}
// Never a real address: `.invalid` cannot be registered (RFC 2606).
export const DEMO_ORIGIN = 'https://talentia.demo.invalid';

// The settings file to give colleagues: what any browser needs, without where this one got it from.
export function exportOrgSettings(settings) {
  const out = { format: ORG_FORMAT, version: ORG_VERSION };
  if (settings.name) out.name = settings.name;
  out.talentia = { url: settings.talentia.url, signInName: settings.talentia.signInName };
  if (settings.vdoc) out.vdoc = Object.fromEntries(Object.entries(settings.vdoc).filter(([, v]) => v !== ''));
  if (settings.lineLists?.length) {
    out.lineLists = settings.lineLists.map((l) => ({
      company: l.company, nature: l.nature, field: l.field, ...(l.category ? { category: l.category } : {}), ...(l.subcategory ? { subcategory: l.subcategory } : {}),
      ...(l.seenAt ? { seenAt: l.seenAt } : {}), items: l.items.map((it) => (l.field === 'unit' ? [it.code, it.label] : [it.code, it.label, it.account].filter((v, i) => i < 2 || v))),
    }));
  }
  return out;
}

// A settings file's text (exportOrgSettings): indented, each line list item on one line, as people edit it.
export function formatOrgSettings(exported) {
  return `${JSON.stringify(exported, null, 2).replace(/\[\s*("(?:[^"\\]|\\.)*"(?:,\s*"(?:[^"\\]|\\.)*")*)\s*\]/g, (_, inner) => `[${inner.split(/,\s*(?=")/).join(', ')}]`)}\n`;
}

// The addresses PO Boost needs access to for these settings (permissions asked for once the user confirms them).
export const orgOrigins = (settings) => [settings?.talentia?.url, settings?.vdoc?.url].filter(Boolean).filter((o, i, all) => all.indexOf(o) === i);

// The starter line lists as the line lookups use them (lib/talentia/line-seed.js): key → { at, items }.
export function lineSeedsOf(settings) {
  const out = {};
  for (const l of settings?.lineLists || []) {
    out[[l.company, l.nature, FIELDS[l.field], l.category, l.subcategory].join('|')] = { at: l.seenAt || '', items: l.items };
  }
  return out;
}

// VDoc's purchase order application, as its pages are addressed (lib/vdoc/settings.js).
export const vdocOrdersPath = (vdoc) => (vdoc ? `/vdoc/easysite/workplace/applications/${vdoc.ordersApp}` : '');
export const vdocOrdersUrl = (vdoc) => (vdoc ? `${vdoc.url}${vdocOrdersPath(vdoc)}/index?block=${encodeURIComponent(vdoc.listBlock)}` : '');
