// Organization settings (1.64): what ties PO Boost to one organization's Talentia, kept in this browser and never in the
// code: Talentia Finance's address and its sign-in name, VDoc's address and the names of its purchase order application,
// and optional starter line lists. Loaded at first start from a file or a link the organization provides, or typed in;
// exported from Settings to give colleagues. Pure functions: parsed, checked and normalized here, stored by the caller.
// Format 2 (1.69) adds the settings' `revision` and an optional companion service (`companion`, docs/companion.md): the
// organization's own service PO Boost exchanges receipt plans and snapshots with, as files for now. Format 1 stays valid
// and means no companion. 1.74 adds `services[]` (lib/services.js): the services PO Boost may work with, each with what it
// is allowed to do; the 1.69 `companion` block is read as one of them. 1.96 adds `contact` (who to ask about the settings)
// and `updates` (where the next settings are, and the key that opens them), which is never part of the settings kept.
// 1.97 adds `attributes` (lib/attribute-defs.js): the attributes people can set on POs.
import { servicesFrom, exportService } from './services.js';
import { attributesOf, attributesForFile } from './attribute-defs.js';
import { riskyPattern, slowPattern } from './safe-regex.js';
import { validDayRateRange } from './companion-days.js';
import { syncSectionOf } from './sync-policy.js';
import { VDOC_LABELS, MAX_VDOC_LABEL } from './vdoc/labels.js';

export const ORG_KEY = 'orgSettings';
export const ORG_FORMAT = 'po-boost-organization';
export const ORG_VERSION = 2;
// A settings file is small: larger is not one.
export const MAX_ORG_BYTES = 512 * 1024;

// The users' key (1.96, lib/org-envelope.js), as `updates.nextKey` holds it.
const USER_KEY_RE = /^POB1[A-Z2-7]{160}$/;
const MAIL_RE = /^[^\s@<>()[\]\\,;:"?&%#/]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

const NAME_RE = /^[A-Za-z0-9._-]{1,80}$/;
const SIGN_IN_RE = /^[A-Za-z0-9._-]{1,40}$/;
const CODE_RE = /^[A-Za-z0-9._ /-]{1,40}$/;
const FIELDS = Object.freeze({ category: 'fkCategorie', subcategory: 'fkFamille', item: 'fkArticle', unit: 'fkUniteOeuvre' });
const MAX_LISTS = 200;
const MAX_ITEMS = 500;
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
// The same, but for the line breaks and tabs of a message.
const MULTILINE_INVISIBLE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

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

// A settings link as shown, logged or copied: its site and path, "?…" standing for its query, which may hold what gives access to
// the file (a storage link's signature). Never the text as given: '' when it is not an address.
export function shownLink(link) {
  try {
    const u = new URL(link);
    return `${u.origin}${u.pathname}${u.search ? '?…' : ''}`;
  } catch {
    return '';
  }
}

// Whether two settings links give the same file, one having replaced the other as its access ran out: the same site and path,
// whatever their queries say but for what names a file there (download?id=…).
const FILE_PARAMS = new Set(['id', 'fileid', 'uniqueid', 'docid', 'resid', 'sourcedoc', 'file', 'filename', 'name', 'path', 'doc', 'document', 'item']);
const fileKeyOf = (link) => {
  try {
    const u = new URL(link);
    return JSON.stringify([u.origin, u.pathname, ...[...u.searchParams].map(([k, v]) => [k.toLowerCase(), v]).filter(([k]) => FILE_PARAMS.has(k)).sort()]);
  } catch {
    return '';
  }
};
export const sameFile = (a, b) => a === b || (fileKeyOf(a) !== '' && fileKeyOf(a) === fileKeyOf(b));

// Who to ask about the settings (1.96, lib/org-contact.js): an e-mail address, a Teams chat, or an https page. Null when not given.
function contactOf(raw, problems) {
  if (raw == null || raw === '') return null;
  const value = text(raw, 2000);
  if (value && contactHref(value)) return value;
  problems.push({ key: 'org.err.contact', path: 'contact' });
  return null;
}
export function contactHref(value) {
  const v = String(value ?? '');
  if (MAIL_RE.test(v)) return `mailto:${v}`;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !u.username && !u.password && plainHost(u.hostname) ? u.toString() : '';
  } catch {
    return '';
  }
}

// What a settings file says of the ones after it (1.96): `link`, the link that replaces the one it was read from; `nextKey`,
// the users' key that will open the files to come. Read by the refresh only (lib/org-refresh.js): never kept with the
// settings, nor in what users export. Null when not given.
export function updatesOf(raw, problems, { insecure = false } = {}) {
  if (raw == null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) return problems.push({ key: 'org.err.updates', path: 'updates' }), null;
  const out = {};
  if (raw.link != null && raw.link !== '') {
    const { url, problem } = settingsLinkOf(raw.link, { insecure });
    if (problem || url.toString().length > 2000) problems.push({ key: 'org.err.updatesLink', path: 'updates.link' });
    else out.link = url.toString();
  }
  if (raw.nextKey != null && raw.nextKey !== '') {
    if (typeof raw.nextKey === 'string' && USER_KEY_RE.test(raw.nextKey)) out.nextKey = raw.nextKey;
    else problems.push({ key: 'org.err.updatesKey', path: 'updates.nextKey' });
  }
  return out.link || out.nextKey ? out : null;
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

// The labels VDoc's pages are read by (lib/vdoc/labels.js), as given: each a non-empty text; null when one is not.
function vdocLabelsOf(given) {
  if (typeof given !== 'object' || Array.isArray(given)) return null;
  const kept = {};
  for (const key of Object.keys(VDOC_LABELS)) {
    if (!Object.hasOwn(given, key)) continue;
    const v = text(given[key], MAX_VDOC_LABEL);
    if (!v) return null;
    kept[key] = v;
  }
  return kept;
}

// The columns of that table saying what each invoice's payment is (1.98, optional `payments`): all of these, and the type
// and entity (company, "999100 - ACME") columns when there are some. `creditNoteTypes` (with `typeColumn`): the types
// that are credit notes even when their amount is positive; an older version simply ignores it.
const PAYMENT_COLUMNS = ['supplierColumn', 'amountColumn', 'currencyColumn', 'dueDateColumn', 'paymentDateColumn', 'fiscalYearColumn'];
function vdocPaymentsOf(raw) {
  if (typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = Object.fromEntries(PAYMENT_COLUMNS.map((k) => [k, text(raw[k], 120)]));
  const optional = ['typeColumn', 'entityColumn'].map((k) => [k, text(raw[k], 120)]);
  for (const [k, value] of optional) if (value) out[k] = value;
  if (raw.creditNoteTypes != null) {
    const types = Array.isArray(raw.creditNoteTypes) && raw.creditNoteTypes.length <= 10 ? raw.creditNoteTypes.map((v) => text(v, 120)) : [];
    if (!out.typeColumn || !types.length || !types.every(Boolean)) return null;
    out.creditNoteTypes = types;
  }
  return optional.every(([, value]) => value != null) && PAYMENT_COLUMNS.every((k) => out[k]) ? out : null;
}

// VDoc's table of invoices (1.95), through which a PO its order list does not show is found: `scope` and `table` name it
// (as its page asks for it), `poColumn` and `linkColumn` its columns for the PO number and the invoice's page. All four.
function vdocInvoicesOf(raw) {
  if (typeof raw !== 'object' || Array.isArray(raw) || typeof raw.scope !== 'string' || !BUDGET_SCOPE_RE.test(raw.scope)) return null;
  const out = { scope: raw.scope, table: text(raw.table, 200), poColumn: text(raw.poColumn, 120), linkColumn: text(raw.linkColumn, 120) };
  return out.table && out.poColumn && out.linkColumn ? out : null;
}

// The PO's e-mail to the supplier, sent from PO Boost (1.101): `inVdocOnly` keeps it sent in VDoc; `translation` names the
// company's translation tool; `templates` are ready messages by language, with {po}, {company} and {signature}.
export const MAX_MAIL_TEMPLATES = 10;
export const MAX_MAIL_TEMPLATE = 4000;
function vdocMailOf(raw, insecure) {
  const isObject = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
  if (!isObject(raw)) return null;
  const out = {};
  if (raw.inVdocOnly != null && typeof raw.inVdocOnly !== 'boolean') return null;
  if (raw.inVdocOnly) out.inVdocOnly = true;
  if (raw.translation != null) {
    const name = isObject(raw.translation) ? text(raw.translation.name, 60) : null;
    const url = name ? settingsLinkOf(raw.translation.url, { insecure }).url : null;
    if (!url) return null;
    out.translation = { name, url: url.href };
  }
  if (raw.templates != null) {
    if (!Array.isArray(raw.templates) || raw.templates.length > MAX_MAIL_TEMPLATES) return null;
    const templates = raw.templates.map((given) => {
      const lang = String(given?.lang ?? '');
      const message = typeof given?.message === 'string' ? given.message.replace(/\r\n?/g, '\n').replace(MULTILINE_INVISIBLE, '').trim() : '';
      return /^[a-z]{2}(-[A-Z]{2})?$/.test(lang) && message && message.length <= MAX_MAIL_TEMPLATE ? { lang, message } : null;
    });
    if (templates.includes(null) || new Set(templates.map((x) => x.lang)).size !== templates.length) return null;
    if (templates.length) out.templates = templates;
  }
  return out;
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
  // The labels VDoc's pages are read by, as the organization's forms write them (1.81): only those it changes; a key
  // PO Boost does not know is ignored (a later version's).
  if (raw.labels != null) {
    const labels = vdocLabelsOf(raw.labels);
    if (!labels) problems.push({ key: 'org.err.vdocLabels', path: 'vdoc.labels', params: { max: MAX_VDOC_LABEL } });
    out.labels = labels;
    if (labels && !Object.keys(labels).length) delete out.labels;
  }
  if (raw.invoices != null) {
    const invoices = vdocInvoicesOf(raw.invoices);
    if (!invoices) problems.push({ key: 'org.err.vdocInvoices', path: 'vdoc.invoices' });
    out.invoices = invoices;
    if (invoices && raw.invoices.payments != null) {
      invoices.payments = vdocPaymentsOf(raw.invoices.payments);
      if (!invoices.payments) {
        problems.push({ key: 'org.err.vdocPayments', path: 'vdoc.invoices.payments' });
        out.invoices = null;
      }
    }
  }
  if (raw.mail != null) {
    const mail = vdocMailOf(raw.mail, insecure);
    if (!mail) problems.push({ key: 'org.err.vdocMail', path: 'vdoc.mail', params: { max: MAX_MAIL_TEMPLATES, n: MAX_MAIL_TEMPLATE } });
    out.mail = mail;
    if (mail && !Object.keys(mail).length) delete out.mail;
  }
  if (Object.values(out).some((v) => v == null)) return null;
  // What PO Boost cannot do without: recognize the orders list, the end of the flow, and the tasks list when there is one.
  const needed = ['listTitle', 'sentState', ...(out.tasksBlock ? ['tasksTitle'] : [])].filter((k) => !out[k]);
  for (const k of needed) problems.push({ key: 'org.err.vdocLabel', path: `vdoc.${k}`, params: { field: k } });
  return needed.length ? null : out;
}

// `input`: the settings as a file or a link gives them (JSON text or the parsed object). `insecure`: http allowed
// (development). Resolves to { settings } (normalized: what is stored), with { updates } when the file gives some, or { problems: [{ key, path, params }] } (i18n keys).
export function parseOrgSettings(input, { source = null, insecure = false, stored = false } = {}) {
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
  // A companion, and the receipts' defaults, need format 2: a file of format 1 never has them.
  if (raw.companion != null && raw.version !== 2) return { problems: [{ key: 'org.err.companionVersion', path: 'version' }] };
  if (raw.receipts != null && raw.version !== 2) return { problems: [{ key: 'org.err.receiptsVersion', path: 'version' }] };
  if (raw.services != null && raw.version !== 2) return { problems: [{ key: 'org.err.servicesVersion', path: 'version' }] };
  if (raw.budgets != null && raw.version !== 2) return { problems: [{ key: 'org.err.budgetsVersion', path: 'version' }] };
  if (raw.invoiceLinks != null && raw.version !== 2) return { problems: [{ key: 'org.err.invoiceLinksVersion', path: 'version' }] };
  if (raw.articleGuide != null && raw.version !== 2) return { problems: [{ key: 'org.err.articleGuideVersion', path: 'version' }] };
  if (raw.attributes != null && raw.version !== 2) return { problems: [{ key: 'org.err.attributesVersion', path: 'version' }] };
  if (raw.sync != null && raw.version !== 2) return { problems: [{ key: 'org.err.syncVersion', path: 'version' }] };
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
  const revision = raw.revision == null ? null : raw.revision;
  if (revision != null && (!Number.isInteger(revision) || revision < 0 || revision > MAX_REVISION)) problems.push({ key: 'org.err.revision', path: 'revision' });
  const companion = companionOf(raw.companion, problems, insecure);
  const receipts = receiptsOf(raw.receipts, problems);
  const budgets = budgetsOf(raw.budgets, problems, vdoc, stored);
  const invoiceLinks = invoiceLinksOf(raw.invoiceLinks, problems, [address?.origin, vdoc?.url]);
  const articleGuide = articleGuideOf(raw.articleGuide, problems);
  const contact = contactOf(raw.contact, problems);
  const updates = updatesOf(raw.updates, problems, { insecure });
  const attributes = attributesOf(raw.attributes, problems);
  const sync = syncSectionOf(raw.sync);
  if (sync.problem) problems.push({ key: 'org.err.sync', path: sync.problem, params: { field: sync.problem } });
  const services = servicesFrom(raw.services, problems, {
    addressOf: (v) => addressOf(v, { insecure }), pathOf: apiBaseOf, scopeOf: scopeFrom, companion: raw.companion != null,
    forbidden: [address?.origin, vdoc?.url].filter(Boolean),
  });
  if (problems.length) return { problems };
  const v2 = revision != null || !!companion || !!receipts || !!services || !!budgets || !!invoiceLinks || !!articleGuide || !!attributes || !!sync.sync;
  return {
    settings: {
      format: ORG_FORMAT, version: v2 ? 2 : 1, name: name || '', talentia: { url: address.origin, signInName }, vdoc, lineLists,
      ...(revision != null ? { revision } : {}), ...(companion ? { companion } : {}), ...(receipts ? { receipts } : {}), ...(services ? { services } : {}),
      ...(budgets ? { budgets } : {}), ...(invoiceLinks ? { invoiceLinks } : {}), ...(sync.sync ? { sync: sync.sync } : {}),
      ...(articleGuide ? { articleGuide } : {}), ...(attributes ? { attributes } : {}), ...(contact ? { contact } : {}), source: sourceOf(source),
    },
    ...(updates ? { updates } : {}),
  };
}

// ---------------------------------------------------------------- the receipts' defaults (format 2, 1.69)

// The organization's defaults of three receipt settings (lib/org-defaults.js): the month its fiscal year starts in (1 to
// 12), the fiscal year's last month's due day (1 to 28, or 0 for its last day) and finance's validation day (1 to 28).
// Each optional; other names ignored. Null when none is given. (1.76) `askReason`: a lowered quantity's reason asked in a
// receipt plan's review (a boolean, false unless said). (1.81) `dayRateRange`: { min, max }, the unit prices a line without a
// unit is taken to be priced per day at (PO Boost's own: 150 to 2,500).
export const ORG_RECEIPT_RANGES = Object.freeze({ fiscalYearStart: [1, 12], yearEndDay: [0, 28], validationDay: [1, 28] });
function receiptsOf(raw, problems) {
  if (raw == null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    problems.push({ key: 'org.err.receipts', path: 'receipts' });
    return null;
  }
  const out = {};
  for (const [field, [min, max]] of Object.entries(ORG_RECEIPT_RANGES)) {
    const v = raw[field];
    if (v == null) continue;
    if (!Number.isInteger(v) || v < min || v > max) problems.push({ key: 'org.err.receiptsField', path: `receipts.${field}`, params: { min, max } });
    else out[field] = v;
  }
  // 1.76: whether a quantity lowered in a receipt plan's review asks why (false unless the organization says so).
  if (raw.askReason != null) {
    if (typeof raw.askReason !== 'boolean') problems.push({ key: 'org.err.receiptsAskReason', path: 'receipts.askReason' });
    else out.askReason = raw.askReason;
  }
  if (raw.dayRateRange != null) {
    const r = raw.dayRateRange;
    if (!r || typeof r !== 'object' || Array.isArray(r) || typeof r.min !== 'number' || typeof r.max !== 'number' || !validDayRateRange(r)) {
      problems.push({ key: 'org.err.receiptsDayRate', path: 'receipts.dayRateRange' });
    } else out.dayRateRange = { min: r.min, max: r.max };
  }
  return Object.keys(out).length ? out : null;
}

// ---------------------------------------------------------------- budgets (format 2, 1.80)

// How the organization's budget line IDs are written (`lineRef`, lib/budget-ledger.js): `pattern`, a regular expression
// (200 characters at most) either anchored to a whole *Référence externe* or searching for an ID inside one (1.90.1: only a
// whole match keeps the reference as it is; otherwise the matched IDs are taken from it), and `searchLabels`, an ID looked
// for in the lines' and the PO's labels when the reference has none. Where VDoc's budget consultation reads its tables
// (`vdoc`, to be set only when its page does not say it): `scope` (uril://vdoc/workflowContainer/…) and the tables' names
// (`ledger`, `categories`, `chart`). (1.87) `vdoc.app`: VDoc's budget application (as `vdoc.ordersApp` is named, never the
// same), whose index lists each user's own consultations: found there, never asked for. Each optional; other names
// ignored. Null when none is given.
const BUDGET_SCOPE_RE = /^uril:\/\/vdoc\/workflowContainer\/[A-Za-z0-9._~:/-]{1,300}$/;
export const BUDGET_TABLES = Object.freeze(['ledger', 'categories', 'chart']);
// `stored`: settings in use, which a pattern an earlier version took must not close (lib/budget-ledger.js leaves it aside).
function budgetsOf(raw, problems, orgVdoc = null, stored = false) {
  if (raw == null) return null;
  const fail = (key, path) => { problems.push({ key, path: `budgets${path ? `.${path}` : ''}` }); return null; };
  if (typeof raw !== 'object' || Array.isArray(raw)) return fail('org.err.budgets', '');
  const out = {};
  const ref = raw.lineRef;
  if (ref != null) {
    if (typeof ref !== 'object' || Array.isArray(ref)) return fail('org.err.budgets', 'lineRef');
    const lineRef = {};
    if (ref.pattern != null && ref.pattern !== '') {
      let ok = typeof ref.pattern === 'string' && ref.pattern.length <= 200 && !new RegExp(INVISIBLE.source).test(ref.pattern);
      if (ok) { try { new RegExp(ref.pattern); } catch { ok = false; } }
      if (ok && (riskyPattern(ref.pattern) || (!stored && slowPattern(ref.pattern)))) ok = false;
      if (!ok) return fail('org.err.budgetsPattern', 'lineRef.pattern');
      lineRef.pattern = ref.pattern;
    }
    if (ref.searchLabels != null) {
      if (typeof ref.searchLabels !== 'boolean') return fail('org.err.budgets', 'lineRef.searchLabels');
      lineRef.searchLabels = ref.searchLabels;
    }
    if (Object.keys(lineRef).length) out.lineRef = lineRef;
  }
  const v = raw.vdoc;
  if (v != null) {
    if (typeof v !== 'object' || Array.isArray(v)) return fail('org.err.budgets', 'vdoc');
    const vdoc = {};
    if (v.scope != null && v.scope !== '') {
      if (typeof v.scope !== 'string' || !BUDGET_SCOPE_RE.test(v.scope)) return fail('org.err.budgetsScope', 'vdoc.scope');
      vdoc.scope = v.scope;
    }
    if (v.app != null && v.app !== '') {
      const app = typeof v.app === 'string' ? v.app.trim() : '';
      if (!NAME_RE.test(app) || /^\.+$/.test(app) || (orgVdoc?.ordersApp && app === orgVdoc.ordersApp)) return fail('org.err.budgetsApp', 'vdoc.app');
      vdoc.app = app;
    }
    for (const k of BUDGET_TABLES) {
      if (v[k] == null || v[k] === '') continue;
      const name = text(v[k], 80);
      if (!name) return fail('org.err.budgets', `vdoc.${k}`);
      vdoc[k] = name;
    }
    if (Object.keys(vdoc).length) out.vdoc = vdoc;
  }
  return Object.keys(out).length ? out : null;
}

// ---------------------------------------------------------------- invoice links (format 2, 1.81)

// The services an invoice's file may be opened in (lib/order-history.js invoiceLink): Talentia holds a link to it there in
// place of the file. Each { name, hosts, pathPrefix }: the name shown (40 characters at most); its sites, https, each a
// plain host or `*.` and one (any name under it, at least two labels: never a whole top-level domain), never Talentia's
// or VDoc's; the path a document's own part follows, never one of Talentia's or VDoc's applications. None unless the
// organization names one.
export const MAX_INVOICE_LINKS = 5;
const MAX_INVOICE_HOSTS = 10;
const invoiceHostOf = (raw) => {
  const host = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  const bare = host.startsWith('*.') ? host.slice(2) : host;
  return bare.includes('.') && !bare.startsWith('[') && plainHost(bare) ? host : null;
};
function invoiceLinksOf(raw, problems, forbidden) {
  if (raw == null) return null;
  const fail = (i) => { problems.push({ key: 'org.err.invoiceLinks', path: i == null ? 'invoiceLinks' : `invoiceLinks[${i}]`, params: { max: MAX_INVOICE_LINKS } }); return null; };
  if (!Array.isArray(raw) || raw.length > MAX_INVOICE_LINKS) return fail();
  const taken = forbidden.filter(Boolean).map((o) => new URL(o).hostname);
  const out = [];
  for (const [i, l] of raw.entries()) {
    if (!l || typeof l !== 'object' || Array.isArray(l)) return fail(i);
    const name = text(l.name, 40);
    const hosts = Array.isArray(l.hosts) && l.hosts.length && l.hosts.length <= MAX_INVOICE_HOSTS ? l.hosts.map(invoiceHostOf) : null;
    const base = apiBaseOf(l.pathPrefix);
    if (!name || !hosts || hosts.some((h) => !h) || !base || APP_ROOTS.has(appRootOf(base))) return fail(i);
    if (hosts.some((h) => taken.some((t) => (h.startsWith('*.') ? t.endsWith(h.slice(1)) : t === h)))) return fail(i);
    out.push({ name, hosts: [...new Set(hosts)], pathPrefix: `${base}/` });
  }
  return out.length ? out : null;
}

// ---------------------------------------------------------------- the article guide (format 2, 1.88)

// The organization's mapping of Talentia's articles (a PO line's fkArticle) to its budget headings and categories, as its
// controllers publish it to help pick a line's article: shown beside the articles (lib/article-guide.js), never sent.
// `companies`: those it is for (none: all). Each article once (case and outer spaces aside); other names ignored.
export const ARTICLE_GUIDE_LIMITS = Object.freeze({ articles: 2000, companies: 200, title: 80, source: 120, heading: 120, description: 500 });
const GUIDE_CATEGORY_RE = /^[A-Za-z0-9._-]{1,20}$/;
// The rows' problems said at most (a whole wrong file would say 2,000).
const MAX_GUIDE_PROBLEMS = 10;

function articleGuideOf(raw, problems) {
  if (raw == null) return null;
  const L = ARTICLE_GUIDE_LIMITS;
  const before = problems.length;
  let said = 0;
  const fail = (key, path, params) => {
    if (said < MAX_GUIDE_PROBLEMS) problems.push({ key, path: `articleGuide${path ? `.${path}` : ''}`, ...(params ? { params } : {}) });
    said += 1;
    return null;
  };
  if (typeof raw !== 'object' || Array.isArray(raw)) return fail('org.err.articleGuide', '');
  const title = text(raw.title ?? '', L.title);
  if (title == null) fail('org.err.articleGuideText', 'title', { max: L.title });
  const source = text(raw.source ?? '', L.source);
  if (source == null) fail('org.err.articleGuideText', 'source', { max: L.source });
  let companies = [];
  if (raw.companies != null) {
    const list = raw.companies;
    if (!Array.isArray(list) || list.length > L.companies || list.some((c) => typeof c !== 'string' || !SCOPE_CODE_RE.test(c.trim()))) {
      fail('org.err.articleGuideCompanies', 'companies', { max: L.companies });
    } else companies = [...new Set(list.map((c) => c.trim()))];
  }
  const rows = raw.articles;
  if (!Array.isArray(rows) || !rows.length || rows.length > L.articles) {
    fail('org.err.articleGuideArticles', 'articles', { max: L.articles });
    return null;
  }
  const seen = new Set();
  const articles = [];
  for (const [i, row] of rows.entries()) {
    const at = `articles[${i}]`;
    if (!row || typeof row !== 'object' || Array.isArray(row)) { fail('org.err.articleGuideRow', at); continue; }
    const article = text(row.article, 40);
    const heading = text(row.heading, L.heading);
    const category = text(row.category ?? '', 20);
    const description = text(row.description ?? '', L.description);
    let ok = true;
    const bad = (key, path, params) => { fail(key, `${at}.${path}`, params); ok = false; };
    if (!article || !CODE_RE.test(article)) bad('org.err.articleGuideArticle', 'article');
    else if (seen.has(article.toUpperCase())) bad('org.err.articleGuideDuplicate', 'article', { article });
    else seen.add(article.toUpperCase());
    if (!heading) bad('org.err.articleGuideHeading', 'heading', { max: L.heading });
    if (category == null || (category && !GUIDE_CATEGORY_RE.test(category))) bad('org.err.articleGuideCategory', 'category');
    if (description == null) bad('org.err.articleGuideDescription', 'description', { max: L.description });
    if (ok) articles.push({ article, category, heading, description });
  }
  if (problems.length > before || said) return null;
  return { title, source, companies, articles };
}

// ---------------------------------------------------------------- the companion service (format 2, 1.69)

// The settings' revision: an integer the organization raises with each change.
const MAX_REVISION = 2 ** 31 - 1;
// The companion protocol versions this PO Boost speaks (docs/companion.md).
export const COMPANION_PROTOCOLS = Object.freeze([1]);
// What a companion may offer, each off unless the settings turn it on; other names are ignored (a later version's).
export const COMPANION_FEATURES = Object.freeze(['fileExchange', 'snapshotPush', 'receiptAcks', 'receiptPlan', 'peopleNames', 'invoicesInSnapshot']);
// Talentia's company and supplier codes, as the companion's scope names them; how many at most.
export const SCOPE_CODE_RE = /^[A-Za-z0-9_-]{1,20}$/;
export const SCOPE_LIMITS = Object.freeze({ companies: 50, suppliers: 5000 });
// A path on the companion's own site: segments of plain characters, never `.` or `..`, no query, no fragment.
const API_SEGMENT_RE = /^[A-Za-z0-9_~-][A-Za-z0-9._~-]{0,63}$/;

export function apiBaseOf(value) {
  const v = typeof value === 'string' ? value.trim() : '';
  if (!v.startsWith('/') || v.length > 200 || /[?#%\\]/.test(v)) return null;
  const parts = v.replace(/\/+$/, '').split('/').slice(1);
  if (!parts.length || parts.some((p) => !API_SEGMENT_RE.test(p) || /^\.+$/.test(p))) return null;
  return `/${parts.join('/')}`;
}

function companionOf(raw, problems, insecure) {
  if (raw == null) return null;
  const fail = (key, path, params) => { problems.push({ key, path: `companion${path ? `.${path}` : ''}`, ...(params ? { params } : {}) }); return null; };
  if (typeof raw !== 'object' || Array.isArray(raw)) return fail('org.err.companion', '');
  const before = problems.length;
  if (!COMPANION_PROTOCOLS.includes(raw.protocol)) fail('org.err.companionProtocol', 'protocol');
  const name = text(raw.name, 80);
  if (!name) fail('org.err.companionName', 'name');
  const address = addressOf(raw.url, { insecure });
  if (!address) fail('org.err.companionUrl', 'url');
  const apiBase = apiBaseOf(raw.apiBase);
  if (!apiBase) fail('org.err.companionApi', 'apiBase');
  // An `auth` block (a sign-in no version ever used: PO Boost is app-less) is ignored as any unknown field (1.81).
  const features = Object.fromEntries(COMPANION_FEATURES.map((f) => [f, false]));
  if (raw.features != null) {
    if (typeof raw.features !== 'object' || Array.isArray(raw.features)) fail('org.err.companionFeatures', 'features');
    else {
      for (const f of COMPANION_FEATURES) {
        const v = raw.features[f];
        if (v == null) continue;
        if (typeof v !== 'boolean') fail('org.err.companionFeatures', `features.${f}`);
        else features[f] = v;
      }
    }
  }
  const scope = scopeFrom(raw.scope, (field, params) => fail('org.err.companionScope', field ? `scope.${field}` : 'scope', params));
  if (problems.length > before) return null;
  return { protocol: raw.protocol, name, url: address.origin, apiBase, features, scope };
}

// A scope of Talentia's company and supplier codes (a companion's, a service's): each list optional, each code once. An
// empty `companies`: all the user's companies; an empty `suppliers`: none, nothing shared (inCompanionScope). `fail(field, params)` says a problem.
function scopeFrom(raw, fail) {
  const scope = { companies: [], suppliers: [] };
  if (raw == null) return scope;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    fail('');
    return scope;
  }
  for (const part of ['companies', 'suppliers']) {
    const list = raw[part] ?? [];
    if (!Array.isArray(list) || list.length > SCOPE_LIMITS[part] || list.some((c) => typeof c !== 'string' || !SCOPE_CODE_RE.test(c.trim()))) {
      fail(part, { max: SCOPE_LIMITS[part] });
    } else scope[part] = [...new Set(list.map((c) => c.trim()))];
  }
  return scope;
}

// Whether a PO is in a service's scope (docs/organization-settings.md, 1.74): its supplier listed (no supplier listed:
// nothing shared, data minimization), and its company listed, or any company the user uses in PO Boost when none is
// (no restriction).
export function inCompanionScope(companion, company, supplier) {
  const scope = companion?.scope;
  if (!scope) return false;
  const inCompanies = !scope.companies.length || scope.companies.includes(String(company ?? '').trim());
  return inCompanies && scope.suppliers.includes(String(supplier ?? '').trim());
}

const sourceOf = (source) => {
  const kind = ['file', 'url', 'manual', 'demo', 'build', 'paste'].includes(source?.kind) ? source.kind : 'manual';
  return { kind, label: text(source?.label ?? '', 200) || '', url: kind === 'url' ? String(source.url || '') : '', at: source?.at || new Date().toISOString() };
};

// The sources settings are made of (1.74, lib/org-merge.js): each one's record, kept strictly. `kind` file, link, paste,
// manual, demo (or build: settings built in), service (1.75: read through a service's tab, `service` its id, `url` the
// path on its site); `role` base (the first) or added; `url` a link's (or a service's path) only.
export const SOURCE_KINDS = Object.freeze(['file', 'link', 'paste', 'manual', 'demo', 'build', 'service']);
const SOURCE_SERVICE_RE = /^[a-z0-9-]{3,40}$/;
const SOURCE_PATH_RE = /^\/(?![/\\])[A-Za-z0-9._~\/-]{0,300}$/;
const SOURCE_ID_RE = /^(base|add-\d{1,3})$/;
export function sourceRecordOf(raw) {
  const kind = SOURCE_KINDS.includes(raw?.kind) ? raw.kind : 'manual';
  let url = '';
  if (kind === 'link' && typeof raw?.url === 'string' && raw.url.length <= 2000) { try { url = new URL(raw.url).toString(); } catch { url = ''; } }
  if (kind === 'service' && typeof raw?.url === 'string' && SOURCE_PATH_RE.test(raw.url) && !raw.url.includes('..')) url = raw.url;
  const service = kind === 'service' && SOURCE_SERVICE_RE.test(raw?.service) ? raw.service : '';
  const at = typeof raw?.at === 'string' && !Number.isNaN(Date.parse(raw.at)) ? raw.at : new Date().toISOString();
  return {
    id: SOURCE_ID_RE.test(raw?.id) ? raw.id : 'base', kind, label: text(raw?.label ?? '', 200) || '', ...(url ? { url } : {}), ...(service ? { service } : {}),
    role: raw?.role === 'added' ? 'added' : 'base', at,
  };
}
// Which source set each value (lib/org-merge.js): { 'talentia.url': 'base', 'services.x': 'add-1', … }, kept strictly.
function valueSourcesOf(raw, ids) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  for (const [k, v] of Object.entries(raw).slice(0, 2000)) if (typeof k === 'string' && k.length <= 200 && ids.has(v)) out[k] = v;
  return out;
}

// Settings as stored, checked again (a stored value from an older version, or changed by hand): the same rules. Their
// sources (1.74) kept as recorded.
export function storedOrgSettings(value, { insecure = false } = {}) {
  if (!value || typeof value !== 'object') return null;
  if (value.demo === true) return demoOrgSettings(value);
  const { settings } = parseOrgSettings(value, { source: value.source, insecure, stored: true });
  if (!settings) return null;
  const sources = Array.isArray(value.sources) ? value.sources.filter((x) => SOURCE_ID_RE.test(x?.id) && SOURCE_KINDS.includes(x?.kind)).slice(0, 10).map(sourceRecordOf) : [];
  if (!sources.length || sources[0].role !== 'base') return settings;
  return { ...settings, sources, valueSources: valueSourcesOf(value.valueSources, new Set(sources.map((x) => x.id))) || {} };
}

// The demo's settings (1.64): those of its copy of Talentia (lib/demo/organization.js), always at the demo's own
// address, which cannot exist: made-up data in this page, nothing sent anywhere. Null when not the demo's.
// The demo's companion (1.69): made up, at an address that cannot exist, exchanging files only; kept for demo settings saved
// by 1.69 to 1.73. From 1.74 the demo's sample receipt plan (lib/demo/scenario.js) is its service's (DEMO_SERVICES).
export function demoOrgSettings(base) {
  const { settings } = parseOrgSettings({
    ...base, version: 2, name: 'Demo', companion: base?.companion || null, services: base?.services || DEMO_SERVICES, revision: base?.revision ?? 1,
    invoiceLinks: DEMO_INVOICE_LINKS, attributes: DEMO_ATTRIBUTES,
  }, { source: { kind: 'demo', at: base?.source?.at } });
  if (!settings || settings.talentia.url !== DEMO_ORIGIN || (settings.vdoc && settings.vdoc.url !== DEMO_ORIGIN)) return null;
  if (settings.companion && settings.companion.url !== DEMO_COMPANION.url) return null;
  // The demo's services are made up, at addresses that cannot exist (1.74).
  if ((settings.services || []).some((sv) => !new URL(sv.origin).hostname.endsWith('.demo.invalid'))) return null;
  return { ...settings, demo: true };
}
// Never a real address: `.invalid` cannot be registered (RFC 2606).
export const DEMO_ORIGIN = 'https://talentia.demo.invalid';
// The demo's and the mock's invoice capture service (1.81): made up, at an address that cannot exist.
export const DEMO_INVOICE_LINKS = Object.freeze([Object.freeze({ name: 'Demo invoices', hosts: Object.freeze(['invoices.demo.invalid']), pathPrefix: '/document/view/' })]);
// The demo's attributes (1.97): made up, as docs/organization-settings.sample.json's.
export const DEMO_ATTRIBUTES = Object.freeze({
  list: Object.freeze([
    { key: 'purchase-type', name: { en: 'Type of purchase', fr: 'Type d’achat' }, kind: 'list', values: [
      { value: 'Licences', en: 'Licenses', words: ['licence', 'license', 'subscription', 'abonnement'] },
      { value: 'Consulting', fr: 'Conseil', words: ['audit', 'advice', 'expert'] },
      { value: 'Managed service', fr: 'Service managé', words: ['support', 'maintenance', 'run'] },
      { value: 'Hardware', fr: 'Matériel', words: ['laptop', 'server'] },
      { value: 'Training', fr: 'Formation' },
    ] },
    { key: 'period', name: { en: 'Period covered', fr: 'Période couverte' }, kind: 'period' },
    { key: 'team', name: { en: 'Team', fr: 'Équipe' }, kind: 'list', values: ['Team Alpha', 'Team Beta', 'Team Gamma'] },
    { key: 'project', name: { en: 'Project', fr: 'Projet' }, kind: 'list', multiple: true, allowOther: true, values: ['PRJ-00987', 'PRJ-00995', 'PRJ-01001', 'PRJ-01003', 'PRJ-01149'] },
    { key: 'run-project', name: { en: 'Run or project', fr: 'Run ou projet' }, kind: 'list', values: ['Run', { value: 'Project', fr: 'Projet' }], suggest: false },
    { key: 'contract', name: { en: 'Contract reference', fr: 'Référence du contrat' }, kind: 'text', suggest: { pattern: '\\bCT-\\d{4}\\b' } },
  ].map(Object.freeze)),
});
export const DEMO_COMPANION = Object.freeze({
  protocol: 1, name: 'Demo tracker', url: 'https://companion.demo.invalid', apiBase: '/api/po-boost/v1',
  features: Object.freeze({ fileExchange: true, snapshotPush: false, receiptAcks: false, receiptPlan: false, peopleNames: false, invoicesInSnapshot: true }),
  scope: Object.freeze({ companies: Object.freeze(['999001']), suppliers: Object.freeze(['SUP-TEST-4', 'SUP-TEST-2', 'SUP-TEST-3', 'SUP-TEST-1']) }),
});

// The demo's service (1.74): a tracker of the work its POs pay for, made up, receiving the demo's receipt plan and taking
// its results (from 1.75); nothing is ever sent to it.
export const DEMO_SERVICES = Object.freeze([Object.freeze({
  id: 'demo-tracker', name: Object.freeze({ en: 'Demo consumption tracker', fr: 'Suivi des consommations (démo)' }), origin: 'https://tracker.demo.invalid',
  manifest: '/po-boost/manifest.json', channel: 'companion/1', auth: 'session',
  features: Object.freeze({ receivePlan: 'allow', sendSnapshot: 'allow', sendReceipts: 'allow', settingsRefresh: 'allow', pageHandoff: 'allow', peopleNames: 'allow', hierarchy: 'allow' }),
  scope: Object.freeze({ companies: Object.freeze(['999001']), suppliers: Object.freeze(['SUP-TEST-4', 'SUP-TEST-2', 'SUP-TEST-3', 'SUP-TEST-1']) }),
})]);

// The settings file to give colleagues: what any browser needs, without where this one got it from.
export function exportOrgSettings(settings) {
  const v2 = settings.revision != null || !!settings.companion || !!settings.receipts || !!settings.services?.length || !!settings.budgets || !!settings.invoiceLinks?.length
    || !!settings.articleGuide || !!settings.attributes || !!settings.sync;
  const out = { format: ORG_FORMAT, version: v2 ? 2 : 1 };
  if (settings.revision != null) out.revision = settings.revision;
  if (settings.name) out.name = settings.name;
  if (settings.contact) out.contact = settings.contact;
  out.talentia = { url: settings.talentia.url, signInName: settings.talentia.signInName };
  if (settings.vdoc) out.vdoc = Object.fromEntries(Object.entries(settings.vdoc).filter(([, v]) => v !== ''));
  if (settings.lineLists?.length) {
    out.lineLists = settings.lineLists.map((l) => ({
      company: l.company, nature: l.nature, field: l.field, ...(l.category ? { category: l.category } : {}), ...(l.subcategory ? { subcategory: l.subcategory } : {}),
      ...(l.seenAt ? { seenAt: l.seenAt } : {}), items: l.items.map((it) => (l.field === 'unit' ? [it.code, it.label] : [it.code, it.label, it.account].filter((v, i) => i < 2 || v))),
    }));
  }
  if (settings.receipts) out.receipts = structuredClone(settings.receipts);
  if (settings.budgets) out.budgets = structuredClone(settings.budgets);
  if (settings.sync) out.sync = structuredClone(settings.sync);
  if (settings.invoiceLinks?.length) out.invoiceLinks = settings.invoiceLinks.map((l) => ({ name: l.name, hosts: [...l.hosts], pathPrefix: l.pathPrefix }));
  const g = settings.articleGuide;
  if (g) {
    out.articleGuide = {
      ...(g.title ? { title: g.title } : {}), ...(g.source ? { source: g.source } : {}), ...(g.companies.length ? { companies: [...g.companies] } : {}),
      articles: g.articles.map((a) => ({ article: a.article, ...(a.category ? { category: a.category } : {}), heading: a.heading, ...(a.description ? { description: a.description } : {}) })),
    };
  }
  const attributes = attributesForFile(settings.attributes);
  if (attributes) out.attributes = attributes;
  const c = settings.companion;
  if (c) {
    out.companion = {
      protocol: c.protocol, name: c.name, url: c.url, apiBase: c.apiBase,
      features: { ...c.features }, scope: { companies: [...c.scope.companies], suppliers: [...c.scope.suppliers] },
    };
  }
  if (settings.services?.length) out.services = settings.services.map(exportService);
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

// Whether a receipt plan's review asks why a quantity is lowered (1.76, `receipts.askReason`; not unless said).
export const askReasonOf = (settings) => settings?.receipts?.askReason === true;
