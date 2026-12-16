// The user's budget consultation in VDoc's *Suivi budgétaire* (1.80): a process document the user saved there (their cost
// centre or project, their budget categories), remembered by its link, and the three tables its page fills (observed in a
// capture, 2026-12-15): `GET /vdoc/navigation/sql?scopeURI=…&commandId=…&additionalParameters=…`, each answering
// `{ "rows": [...], "definition": { "numberOfRows": N, … } }`:
//   - the cost centre's totals ("Select BAR CHART": xAxis, yAxis, zAxis, zAxisName);
//   - budget against committed per fiscal year and budget category ("Cumul par rubrique");
//   - the year's ledger ("Tableau Budget"): one row per invoice, accrual, commitment, expense report, payroll entry…
// Read-only: GET only, on VDoc's own host, as the consultation's page reads them, after that page (whether the tables answer
// without it is not known). Signed out (VDoc's sign-in page, a redirect elsewhere): said, never a sign-in started here.
// Parsed defensively (numbers as text, French or English; names with spaces; fields missing). Expense reports' and payroll
// rows name people: their supplier and description are dropped as they are read; no description is kept at all.
// To be confirmed on the real site: which `additionalParameters` the tables need (sent empty), where the page names the
// tables' scope (looked for in it; the organization may set it: `budgets.vdoc.scope`), and the tables' names.
// (1.87) The consultation found rather than asked for, when the organization names its budget application
// (`budgets.vdoc.app`): that application's index (`GET …/applications/{app}/index`, observed 2026-12-15) is a table of the
// user's saved consultations, one row each: its title linking VDoc's own link to the document
// (plugin:sys.process/edit-document/{id}), its creator (the user) and its creation date (dd/MM/yyyy); 50 a page, the
// pager saying "1 - N / M". Read the same way: GET only, never a sign-in started here.
import { ErrorKind, TalentiaError } from '../talentia/http.js';
import { isVdocSignInPage } from './parse.js';

export const SQL_PATH = '/vdoc/navigation/sql';
export const PLUGIN_PATH = '/vdoc/easysite/workplace/plugin:sys.process/edit-document/';
// The tables' names as VDoc's *Suivi budgétaire* names them (observed); the organization may name others (budgets.vdoc).
export const CONSULTATION_COMMANDS = Object.freeze({ chart: 'Select BAR CHART', categories: 'Cumul par rubrique', ledger: 'Tableau Budget' });
// A table's scope: VDoc's workflow container of the consultation (`uril://vdoc/workflowContainer/…`).
export const SCOPE_RE = /^uril:\/\/vdoc\/workflowContainer\/[A-Za-z0-9._~:/-]{1,300}$/;
// `rows`: the ledger's rows read at most (1.80.1: as many as Talentia's lists, lib/talentia/engde.js LIST_MAX_ROWS); more
// is never cut in silence (readConsultation `partial`).
export const LEDGER_LIMITS = Object.freeze({ rows: 200000, text: 200 });

const NAME_RE = /^(?!\.+$)[A-Za-z0-9._-]{1,80}$/;
const APP_DOC_RE = /^\/vdoc\/easysite\/workplace\/applications\/([^/]+)\/([^/]+)\/edit-document\/(\d{1,15})$/;
const PLUGIN_DOC_RE = /^\/vdoc\/easysite\/workplace\/plugin:sys\.process\/edit-document\/(\d{1,15})$/;

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const text = (v, max = LEDGER_LIMITS.text) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
// A key as compared: accents, case, spaces and signs aside ("Committed/Actual" → "committedactual").
export const foldKey = (k) => String(k ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

// ---------------------------------------------------------------- the consultation's link

// The link the user pasted, as PO Boost keeps it: on VDoc's address (`origin`), a process document (VDoc's own link to it,
// plugin:sys.process/edit-document/{id}, or where that leads, applications/{app}/{process}/edit-document/{id}); its query
// (a task's `activity`) and fragment left out. Not the purchase order application's documents (`ordersApp`): those are POs.
// Gives { link: { path, docId, app, process } } or { problem: 'url' | 'origin' | 'path' | 'orders' }.
export function consultationLinkOf(raw, origin, { ordersApp = '' } = {}) {
  let u;
  try {
    u = new URL(String(raw ?? '').trim());
  } catch {
    return { problem: 'url' };
  }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return { problem: 'url' };
  let want = '';
  try { want = new URL(origin).origin; } catch { /* no VDoc */ }
  if (!want || u.origin !== want) return { problem: 'origin' };
  // Never an encoded or relative part: the path is used as it is.
  if (/%|\/\.{1,2}(\/|$)|\/\//.test(u.pathname)) return { problem: 'path' };
  const plugin = PLUGIN_DOC_RE.exec(u.pathname);
  if (plugin) return { link: { path: `${PLUGIN_PATH}${plugin[1]}`, docId: plugin[1], app: '', process: '' } };
  const doc = APP_DOC_RE.exec(u.pathname);
  if (!doc || !NAME_RE.test(doc[1]) || !NAME_RE.test(doc[2])) return { problem: 'path' };
  if (ordersApp && doc[1] === ordersApp) return { problem: 'orders' };
  return { link: { path: u.pathname, docId: doc[3], app: doc[1], process: doc[2] } };
}

// A link as kept (store), checked again; null when it is not one for `origin`.
export function storedConsultation(value, origin, options) {
  if (!isMap(value) || typeof value.path !== 'string') return null;
  const got = consultationLinkOf(`${origin}${value.path}`, origin, options).link;
  return got ? { ...got, title: text(value.title, 120), at: Number(value.at) || 0 } : null;
}

// ---------------------------------------------------------------- the user's consultations (1.87)

// The budget application's index, where VDoc lists the user's consultations; '' for a name that is not one.
export const consultationIndexPath = (app) => (NAME_RE.test(String(app || '')) ? `/vdoc/easysite/workplace/applications/${app}/index` : '');
// The consultations read from the index at most.
export const INDEX_LIMIT = 500;
const DAY_TEXT_RE = /^(\d{2}\/\d{2}\/\d{4}|\d{4}-\d{2}-\d{2})/;
const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const stripHtml = (s, max = 160) => text(decode(String(s || '').replace(/<[^>]*>/g, ' ')), max);

// The budget application's index page: { readable (it is VDoc's list, even empty), items: [{ path, docId, title, date }]
// (newest first; the user's own when the page says who the user is and names them as creator), shown, total (as the
// pager says; else as many as found) }. A row is kept only for a link to a process document on VDoc (VDoc's own link, or
// the document in an application: never the purchase order application's, `ordersApp`), each document once. The creator
// is used to choose the rows only, never kept.
export function parseConsultationIndex(html, { origin = '', ordersApp = '' } = {}) {
  const page = String(html || '');
  const user = fold(stripHtml(/<strong class="username">([\s\S]*?)<\/strong>/i.exec(page)?.[1]));
  let base = '';
  try { base = origin ? new URL(origin).origin : ''; } catch { /* none */ }
  const pathOf = (href) => {
    const raw = decode(String(href || '')).trim();
    if (raw.startsWith('/') && !raw.startsWith('//')) return raw.split(/[?#]/)[0];
    if (!base) return '';
    try {
      const u = new URL(raw);
      return u.origin === base && !u.username && !u.password ? u.pathname : '';
    } catch { return ''; }
  };
  const found = [];
  const seen = new Set();
  for (const tr of page.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    if (found.length >= INDEX_LIMIT) break;
    const row = tr[1];
    let link = null;
    let title = '';
    for (const a of row.matchAll(/<a\b[^>]*\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)) {
      const path = pathOf(a[1]);
      if (/%|\/\.{1,2}(\/|$)|\/\//.test(path)) continue;
      const plugin = PLUGIN_DOC_RE.exec(path);
      const doc = plugin ? null : APP_DOC_RE.exec(path);
      if (plugin) link = { path: `${PLUGIN_PATH}${plugin[1]}`, docId: plugin[1] };
      else if (doc && NAME_RE.test(doc[1]) && NAME_RE.test(doc[2]) && !(ordersApp && doc[1] === ordersApp)) link = { path, docId: doc[3] };
      if (link) { title = stripHtml(a[2], 120); break; }
    }
    if (!link || seen.has(link.docId)) continue;
    const cells = [...row.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/gi)].map((c) => ({
      head: fold(decode(/data-vdp-th="([^"]*)"/i.exec(c[1])?.[1] || '')), value: stripHtml(c[2], 160),
    }));
    const creator = fold(cells.find((c) => /createur|creator|auteur|author|proprietaire|owner/.test(c.head))?.value);
    const dated = cells.find((c) => /date/.test(c.head) && DAY_TEXT_RE.test(c.value)) || cells.find((c) => DAY_TEXT_RE.test(c.value));
    seen.add(link.docId);
    found.push({ ...link, title, date: dated ? dayOf(dated.value) : '', creator });
  }
  const mine = user && found.some((r) => r.creator === user) ? found.filter((r) => !r.creator || r.creator === user) : found;
  const items = mine.map(({ creator, ...r }) => r)
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || Number(b.docId) - Number(a.docId));
  const pager = /class="items"[^>]*>[^<]*?(\d+)\s*-\s*(\d+)\s*\/\s*(\d+)/i.exec(page);
  const counted = pager ? Number(pager[3]) : NaN;
  const total = Number.isSafeInteger(counted) && counted >= found.length ? counted - (found.length - mine.length) : items.length;
  const readable = found.length > 0 || !!pager || /class="[^"]*\b(table-view|vui-screen-view)\b/i.test(page);
  return { readable, items, shown: items.length, total };
}

// ---------------------------------------------------------------- parsing

// A number as VDoc's JSON may give it: a number, or text ("2 718 090,00", "2,718,090.00", "-17835.5", "1 234 €"). Null
// when it is none.
export function amountOf(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v ?? '').replace(/[\s\u00a0\u202f']/g, '').replace(/€|EUR/gi, '');
  if (!s || s === '-') return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  if (/^-/.test(s)) { negative = !negative; s = s.slice(1); }
  if (/-$/.test(s)) { negative = !negative; s = s.slice(0, -1); }
  if (!/^[\d.,]+$/.test(s)) return null;
  const comma = s.lastIndexOf(',');
  const dot = s.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) s = comma > dot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (comma >= 0) s = (s.match(/,/g).length > 1 ? s.replace(/,/g, '') : s.replace(',', '.'));
  else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) ? (negative ? -n : n) : null;
}

const round = (n) => Math.round(n * 100) / 100;

// A day as kept (YYYY-MM-DD), from "2026-11-30", "2026-11-30T00:00:00" or "30/11/2026"; '' when none.
export function dayOf(v) {
  const s = String(v ?? '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
}

// The fields a row may name (folded), each with the names it may go by: the observed English first, French defensively.
const FIELDS = Object.freeze({
  entity: ['entity', 'societe', 'entite', 'company'],
  year: ['fiscalyear', 'exercice', 'exercicefiscal', 'annee', 'year'],
  costCenter: ['costcenterproject', 'centredecoutprojet', 'costcenter', 'ccprojet'],
  category: ['budgetcategory', 'rubrique', 'rubriquebudgetaire', 'categoriebudgetaire', 'category'],
  supplier: ['supplier', 'fournisseur', 'tiers'],
  type: ['documenttype', 'typededocument', 'typedocument', 'type'],
  po: ['ponumber', 'numerodecommande', 'ndecommande', 'nocommande', 'commande', 'po'],
  date: ['accountingdate', 'datecomptable', 'date'],
  amount: ['committedactual', 'engagerealise', 'engagereel', 'montant', 'amount'],
  budget: ['budget'],
  toCommit: ['tobecommitted', 'resteaengager', 'aengager'],
});

// A row's fields by their folded names; `field(name)`: its value under any of its names.
function reader(row) {
  const byKey = new Map();
  for (const [k, v] of Object.entries(isMap(row) ? row : {})) byKey.set(foldKey(k), v);
  return (name) => {
    for (const k of FIELDS[name]) if (byKey.has(k)) return byKey.get(k);
    return undefined;
  };
}

// A ledger row's document type, as PO Boost counts it, from VDoc's label (observed: Commande, Facture, Facture réglée,
// PROVISION, CCA, OD, NDF, PAIE). Anything else: 'other'.
export const DOC_TYPES = Object.freeze(['order', 'invoice', 'paid', 'accrual', 'prepaid', 'adjustment', 'expense', 'payroll', 'other']);
const TYPE_OF = Object.freeze({
  commande: 'order', facture: 'invoice', facturereglee: 'paid', factureregle: 'paid', facturepayee: 'paid', provision: 'accrual', provisions: 'accrual',
  cca: 'prepaid', od: 'adjustment', ndf: 'expense', notedefrais: 'expense', notesdefrais: 'expense', paie: 'payroll',
});
export const docTypeOf = (label) => TYPE_OF[foldKey(label)] || 'other';
// Types whose rows name a person (expense reports: the employee; payroll): neither supplier nor description is kept.
const PERSONAL = new Set(['expense', 'payroll']);

// The answer of a `sql` read: its rows (objects), or null when it is not one.
export const sqlRowsOf = (answer) => sqlTableOf(answer)?.rows ?? null;

// The answer of a `sql` read: { rows (objects), total (the rows VDoc counted, `definition.numberOfRows`; else as many as
// it gave) }, or null when it is not one.
export function sqlTableOf(answer) {
  let value = answer;
  if (typeof answer === 'string') {
    try {
      value = JSON.parse(answer.replace(/^\ufeff/, ''));
    } catch {
      return null;
    }
  }
  if (Array.isArray(value)) {
    const rows = value.filter(isMap);
    return { rows, total: rows.length };
  }
  if (!isMap(value) || !Array.isArray(value.rows)) return null;
  const rows = value.rows.filter(isMap);
  const counted = Number(value.definition?.numberOfRows);
  return { rows, total: Number.isSafeInteger(counted) && counted > rows.length ? counted : rows.length };
}

// The ledger's rows, as kept: { entity, year, costCenter, category, supplier, type, typeLabel, po, date, amount }. The
// category without its leading spaces; the year from the row, else from its date; the PO number digits only (none: '');
// a row without an amount left out. No description and no document number; no supplier on expense reports and payroll.
export function parseLedgerRows(rows) {
  const out = [];
  for (const row of Array.isArray(rows) ? rows.slice(0, LEDGER_LIMITS.rows) : []) {
    const field = reader(row);
    const amount = amountOf(field('amount'));
    if (amount == null) continue;
    const typeLabel = text(field('type'), 40);
    const type = docTypeOf(typeLabel);
    const date = dayOf(field('date'));
    const yearText = text(field('year'), 10);
    const year = /^\d{4}$/.test(yearText) ? yearText : date.slice(0, 4);
    const poText = text(field('po'), 30);
    const po = /^\d{1,20}$/.test(poText) ? poText : '';
    const supplier = text(field('supplier'), 120);
    out.push({
      entity: text(field('entity'), 20), year, costCenter: text(field('costCenter')), category: text(field('category'), 120), type, typeLabel,
      supplier: PERSONAL.has(type) || supplier === '-' ? '' : supplier, po: PERSONAL.has(type) ? '' : po, date, amount: round(amount),
    });
  }
  return out;
}

// "Cumul par rubrique": { year, category, budget, committed, toCommit } per fiscal year and budget category.
export function parseCategoryRows(rows) {
  const out = [];
  for (const row of Array.isArray(rows) ? rows.slice(0, 2000) : []) {
    const field = reader(row);
    const category = text(field('category'), 120);
    const year = text(field('year'), 10);
    if (!category) continue;
    out.push({
      year: /^\d{4}$/.test(year) ? year : '', category, budget: round(amountOf(field('budget')) ?? 0), committed: round(amountOf(field('amount')) ?? 0),
      toCommit: round(amountOf(field('toCommit')) ?? 0),
    });
  }
  return out;
}

// "Select BAR CHART": { label (the cost centre and project, as VDoc writes them), amount, kind: 'committed' | 'toCommit' }.
// Its series (zAxis): 1 "To be committed", 2 "Committed/Actual" (observed); the series' name says it when the number does not.
export function parseChartRows(rows) {
  const out = [];
  for (const row of Array.isArray(rows) ? rows.slice(0, 500) : []) {
    const by = new Map(Object.entries(isMap(row) ? row : {}).map(([k, v]) => [foldKey(k), v]));
    const amount = amountOf(by.get('yaxis'));
    if (amount == null) continue;
    const name = foldKey(by.get('zaxisname'));
    const z = String(by.get('zaxis') ?? '').trim();
    const kind = /tobecommitted|aengager/.test(name) ? 'toCommit' : /committed|engage|realise/.test(name) ? 'committed' : z === '1' ? 'toCommit' : 'committed';
    out.push({ label: text(by.get('xaxis')), amount: round(amount), kind });
  }
  return out;
}

const decode = (s) => s.replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, '\'').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// The consultation's page: its title (the page's own heading, else its <title>), the user VDoc names, and the tables'
// scope when the page names one (as written, or URL-encoded). Its figures are read from the tables, not from here.
export function parseConsultationPage(html) {
  const page = String(html || '');
  const strip = (s) => text(decode(String(s || '').replace(/<[^>]*>/g, ' ')), 160);
  const heading = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(page)?.[1];
  const title = strip(heading) || strip(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(page)?.[1]);
  const user = strip(/<strong class="username">([\s\S]*?)<\/strong>/i.exec(page)?.[1]);
  let scope = '';
  for (const m of page.matchAll(/uril(?::|%3A)(?:\/|%2F){2}vdoc(?:\/|%2F)workflowContainer(?:\/|%2F)[A-Za-z0-9._~:%/-]{1,400}/gi)) {
    let s = m[0];
    try { s = decodeURIComponent(s); } catch { continue; }
    s = s.replace(/[.:/-]+$/, '');
    if (SCOPE_RE.test(s)) { scope = s; break; }
  }
  return { title, user, scope };
}

// ---------------------------------------------------------------- reading

const signedOut = (label) => new TalentiaError(ErrorKind.SIGNED_OUT, 'VDoc signed you out.', { label, i18n: { key: 'err.vdocSignedOut' } });
const looksSignedOut = (res) => isVdocSignInPage(res.text) || /<input\b[^<>]*type="password"/i.test(res.text);

// One GET on VDoc's host. Redirects are not followed, but for VDoc's own link to a document (`follow`), which leads to the
// document in its application (observed: 302): a browser does not say where a redirect it did not follow goes. There, the
// page it lands on must be one `allow(path)` accepts (the same document), else it is taken as signed out.
async function get(vdoc, path, { query = null, label, ajax = false, accept = 'html', follow = false, allow = () => false } = {}) {
  const res = await vdoc.http.request(path, { query, label, timeoutMs: 30000, redirect: follow ? 'follow' : 'manual', ajax, accept });
  if (res.redirect) throw signedOut(label);
  let at = path;
  if (follow) {
    let landed = '';
    try {
      const u = new URL(res.url || '', `${vdoc.origin}${path}`);
      landed = u.origin === vdoc.origin ? u.pathname : '';
    } catch { /* elsewhere */ }
    if (landed !== path && !allow(landed)) throw signedOut(label);
    at = landed;
  }
  if (looksSignedOut(res)) throw signedOut(label);
  if (!res.ok) throw new TalentiaError(ErrorKind.SERVER, `VDoc answered HTTP ${res.status} (${label}).`, { status: res.status, i18n: { key: 'err.vdocHttp', params: { code: res.status, label } } });
  return { text: res.text, at };
}

const statusOf = (err) => (err?.kind === ErrorKind.SIGNED_OUT ? 'signed_out'
  : [ErrorKind.NETWORK, ErrorKind.TIMEOUT].includes(err?.kind) ? 'error' : 'unavailable');

// Reads the user's consultations from the budget application `app`'s index (parseConsultationIndex) through `vdoc`: one
// GET, its redirects not followed. Resolves to { status: 'ok', readable, items, shown, total } or { status: 'disabled' |
// 'signed_out' | 'unavailable' | 'error', reason?, message, i18n }.
export async function readConsultations(vdoc, app, { ordersApp = '' } = {}) {
  if (!vdoc?.enabled || !vdoc.http) return { status: 'disabled' };
  const path = consultationIndexPath(app);
  if (!path || (ordersApp && app === ordersApp)) return { status: 'unavailable', reason: 'app' };
  try {
    const res = await get(vdoc, path, { label: 'VDoc budget application' });
    return { status: 'ok', ...parseConsultationIndex(res.text, { origin: vdoc.origin, ordersApp }) };
  } catch (err) {
    const status = statusOf(err);
    if (status === 'signed_out') vdoc.changed?.({ status, message: err.message, i18n: err.i18n || null, at: Date.now() });
    return { status, message: err?.message || String(err), i18n: err?.i18n || null };
  }
}

// Reads the consultation `link` (consultationLinkOf) through `vdoc` (lib/vdoc/service.js VdocService: its transport and
// address): its page, then its three tables, one after the other. `scope`, `commands`: the organization's (budgets.vdoc),
// else the page's scope and the observed names. `onStep(step)`: 'page' | 'chart' | 'categories' | 'ledger'.
// Resolves to { status: 'ok', path (where the page was: the document in its application, kept for the next reads), page, chart, categories, ledger (parseLedgerRows), rows (as
// VDoc gave them), partial (null; or { read, total } when fewer ledger rows were read than VDoc counted, or than kept) } or { status: 'disabled' | 'signed_out' | 'unavailable' | 'error', reason?, message, i18n }.
export async function readConsultation(vdoc, link, { scope = '', commands = {}, onStep = () => {} } = {}) {
  if (!vdoc?.enabled || !vdoc.http) return { status: 'disabled' };
  if (!link?.path || !link.docId) return { status: 'unavailable', reason: 'link' };
  const names = { ...CONSULTATION_COMMANDS, ...Object.fromEntries(Object.entries(commands || {}).filter(([k, v]) => k in CONSULTATION_COMMANDS && typeof v === 'string' && v.trim())) };
  try {
    onStep('page');
    // VDoc's own link leads to the document in its application (observed: 302): followed, to that document only.
    const sameDoc = (p) => { const m = APP_DOC_RE.exec(p); return !!m && m[3] === link.docId && NAME_RE.test(m[1]) && NAME_RE.test(m[2]); };
    const opened = await get(vdoc, link.path, { label: 'VDoc budget consultation', follow: PLUGIN_DOC_RE.test(link.path), allow: sameDoc });
    const page = parseConsultationPage(opened.text);
    const scopeUri = SCOPE_RE.test(String(scope || '')) ? scope : page.scope;
    if (!scopeUri) return { status: 'unavailable', reason: 'scope', page, path: opened.at };
    const table = async (step) => {
      onStep(step);
      const label = `VDoc ${names[step]}`;
      const res = await get(vdoc, SQL_PATH, { query: { scopeURI: scopeUri, commandId: names[step], additionalParameters: '' }, label, ajax: true, accept: 'json' });
      const got = sqlTableOf(res.text);
      if (!got) {
        throw new TalentiaError(ErrorKind.PROTOCOL, `VDoc did not answer "${names[step]}" with a table.`, { label, i18n: { key: 'bl.err.table', params: { name: names[step] } } });
      }
      return got;
    };
    const chart = (await table('chart')).rows;
    const categories = (await table('categories')).rows;
    const ledger = await table('ledger');
    const read = Math.min(ledger.rows.length, LEDGER_LIMITS.rows);
    const partial = ledger.total > read ? { read, total: ledger.total } : null;
    return {
      status: 'ok', path: opened.at, page, scope: scopeUri, chart: parseChartRows(chart), categories: parseCategoryRows(categories), ledger: parseLedgerRows(ledger.rows),
      rows: ledger.rows.length, partial,
    };
  } catch (err) {
    const status = statusOf(err);
    if (status === 'signed_out') vdoc.changed?.({ status, message: err.message, i18n: err.i18n || null, at: Date.now() });
    return { status, message: err?.message || String(err), i18n: err?.i18n || null };
  }
}
