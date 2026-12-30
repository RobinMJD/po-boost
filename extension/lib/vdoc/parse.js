// Pure parsers for VDoc (Moovapps) pages: the order list and an order's process document.
// No DOM APIs, so they run in the extension and in Node tests. Everything is read by VDoc's own labels
// (data-vdp-th column names, section titles, field labels), never by position or style; those labels are defaults the
// organization's settings may name otherwise (1.81, lib/vdoc/labels.js).
import { decodeEntities, stripTags, blocks } from '../talentia/parse.js';
import { vdocListTitle, vdocTasksTitle, fold } from './settings.js';
import { vdocLabel as L, vdocLabelGiven } from './labels.js';

const text = (html) => stripTags(String(html || '').replace(/<br\s*\/?>/gi, ', ')).replace(/^,\s*|,\s*$/g, '').trim();
const names = (html) => text(html).split(/\s*[,;]\s*/).map((s) => s.trim()).filter(Boolean);
const DOC_RE = /\/vdoc\/easysite\/workplace\/plugin:sys\.process\/edit-document\/(\d+)/;
const FILE_RE = /href="[^"]*\/vdoc\/navigation\?Controller=DownloadDBFile&(?:amp;)*key=([\w:.-]+)(?:&[^"]*)?"[^<>]*>([^<]*\.pdf[^<]*)</gi;
const PREVIEW_RE = /\bdata="[^"]*\/vdoc\/navigation\?Controller=DownloadDBFile&(?:amp;)*key=([\w:.-]+)/i;
const ENTITY = { é: 'eacute', è: 'egrave', ê: 'ecirc', à: 'agrave', ç: 'ccedil', ù: 'ugrave', '°': 'deg' };
// A task's link: its document and the task itself (the workplace's task list, 2026-11-27).
const TASK_RE = /\/vdoc\/easysite\/workplace\/plugin:sys\.process\/edit-document\/(\d+)\?(?:[^"'<>\s]*?&(?:amp;)?)?activity=(\d+)/;
// Words with their accents raw or as HTML entities, for searching raw markup.
const accented = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[éèêàçù°]/g, (c) => `(?:${c}|&${ENTITY[c]};)`);
// What the first element `open` starts holds, up to `close` (talentia/parse.js blocks(): tags read as [^<>]*, each
// page in a time linear in its length, 1.64.4); undefined when there is none.
const firstInner = (html, open, close) => {
  for (const block of blocks(html, open, close)) return block.inner;
  return undefined;
};
// Who is signed in to VDoc (page header): <strong class="username">First LAST <i …></i></strong>.
const userOf = (page) => text(firstInner(page, /<strong\s+class="username"[^<>]*>/, '</strong>'));
// The page's own title (content area), not the menu's links: <div class="panel-content"> <h1>…</h1>.
const titleOf = (page) => text(firstInner(page, /class="panel-content"[^<>]*>\s*<h1[^<>]*>/, '</h1>'));

// The list titled `wanted` on a page: from its title to the next one. A page can hold several lists, one after the other
// (observed when pages are read at the same moment). Without it: `found` false, and the page's own title.
// `fragment`: a part of a page VDoc answered to one of its own actions, without that content area around it.
function sectionOf(page, wanted, { fragment = false } = {}) {
  const from = page.search(/class="panel-content"/);
  const content = from >= 0 ? page.slice(from) : fragment ? page : '';
  const starts = [...content.matchAll(/<h1\b[^<>]*>/g)];
  for (const [i, m] of starts.entries()) {
    const html = content.slice(m.index + m[0].length, starts[i + 1]?.index);
    const end = html.indexOf('</h1>');
    const title = end < 0 ? '' : text(html.slice(0, end));
    if (wanted && fold(title) === fold(wanted)) return { found: true, title, html };
  }
  return { found: false, title: titleOf(page), html: '' };
}

// Who is signed in, '' when the page does not say.
export const vdocUser = (html) => userOf(String(html || ''));

// What VDoc answers a signed-out browser (observed 2026-11-27): HTTP 200, a page without the user's header whose only
// script sends the browser to VDoc's sign-in, /vdoc/navigation/openid-connect-auth?url=<this page>. Pages of a signed-in
// user never mention it.
export function isVdocSignInPage(html) {
  const page = String(html || '');
  return /\/vdoc\/navigation\/openid-connect-auth\b/.test(page) && !userOf(page);
}

// "10 860 211,00" / "21 850.00 EUR" / "-245 636,66" / "104 %" → number (null when empty).
export function vdocNumber(raw) {
  const s = String(raw ?? '').replace(/[\s\u00a0\u202f]|EUR|%/g, '');
  if (!s) return null;
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  return Number.isFinite(n) ? n : null;
}

// The page's own document viewer: a PO's page shows the PO's PDF in it.
function previewKey(html) {
  for (const [tag] of html.matchAll(/<object\b[^<>]*>/gi)) {
    const key = /\bclass="[^"]*\bpdf-preview\b/i.test(tag) && (PREVIEW_RE.exec(tag) || [])[1];
    if (key) return key;
  }
  return '';
}

// Where the page lists annexes: from that title to the end of its table, the tables inside it included.
function annexRanges(html) {
  const title = new RegExp(`>(?:\\s|&nbsp;)*${accented(L('doc.annexes'))}(?:\\s|&nbsp;|:)*<`, 'g');
  return [...html.matchAll(title)].map((m) => {
    const tags = /<(\/?)table\b/gi;
    tags.lastIndex = m.index;
    let depth = 0;
    for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
      depth += tag[1] ? -1 : 1;
      if (tag[1] && depth <= 0) return [m.index, tag.index];
    }
    return [m.index, html.length];
  });
}

// The number of a file named after a PO and nothing else ("Cde_95223.pdf").
const fileNumber = (name) => (/^(?:(?:cde|commande|bdc|po)[\s_.-]*)?0*(\d+)\.pdf$/i.exec(name.trim()) || [])[1];
const isPoFile = (name, po) => /^\d+$/.test(po) && fileNumber(name) === String(Number(po));
const namesPo = (name, po) => /^\d+$/.test(po) && new RegExp(`(?<!\\d)0*${po}(?!\\d)`).test(name);

// The PO's own PDF (1.95), never an annex: the one in the page's preview, or the one file named after the PO number.
// Neither: none, rather than a guess (a page may list an annex before the PO's file). Never a file named after another
// PO; one whose name lacks the number is `unsure`: its name is shown before it opens.
function pdfOf(html, po) {
  const annexes = annexRanges(html);
  const annexKeys = new Set();
  const files = new Map();
  for (const m of html.matchAll(FILE_RE)) {
    if (annexes.some(([from, to]) => m.index >= from && m.index < to)) annexKeys.add(m[1]);
    else if (!files.has(m[1])) {
      const label = decodeEntities(m[2]).trim();
      files.set(m[1], { key: m[1], name: label.replace(/\s*\([^)]*\)\s*$/, ''), size: (/\(([^)]*)\)\s*$/.exec(label) || [])[1] || '' });
    }
  }
  for (const key of annexKeys) files.delete(key);
  const named = [...files.values()].filter((f) => isPoFile(f.name, po));
  const key = previewKey(html);
  let shown = key && !annexKeys.has(key) ? files.get(key) || { key, name: '', size: '' } : null;
  const number = shown && fileNumber(shown.name);
  if (number && /^\d+$/.test(po) && number !== String(Number(po))) shown = null;
  const chosen = shown && (!named.length || isPoFile(shown.name, po)) ? shown : named.length === 1 ? named[0] : null;
  if (!chosen || namesPo(chosen.name, po)) return chosen;
  // Without the annex title, one of several files could be any of them.
  if (!annexes.length && files.size > 1) return null;
  return { ...chosen, unsure: true };
}

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const INVOICE_PAGE_PATH = /^\/vdoc\/easysite\/workplace\/applications\/[^/]+\/[^/]+\/edit-document\/\d+$/;

// Every name the table's definition mentions, wherever it is: a column may be left out of the rows while it is empty.
function namesIn(value, out = new Set(), depth = 0) {
  if (typeof value === 'string') out.add(value);
  else if (value && typeof value === 'object' && depth < 5) for (const [k, v] of Object.entries(value)) { out.add(k); namesIn(v, out, depth + 1); }
  return out;
}

// Each of those columns is one of the table's: in its definition, or in one of its rows.
export function hasColumns({ rows, definition }, columns) {
  if (!rows.length) return true;
  const named = namesIn(definition);
  return columns.every((c) => named.has(c) || rows.some((r) => r && typeof r === 'object' && Object.hasOwn(r, c)));
}

// The invoices table (1.95, optional organization settings), as VDoc answers it: { rows, definition }, the link an <a>
// in its cell. Returns each PO number's invoice pages (VDoc's own paths only, in the table's order), or null when it is
// not that table: VDoc answers an unknown one with HTTP 200 and { error }, and some rows have no PO number.
export function parseVdocInvoices(json, { poColumn, linkColumn }, origin) {
  let data;
  try { data = JSON.parse(json); } catch { return null; }
  if (!data || data.error || !Array.isArray(data.rows)) return null;
  if (!hasColumns(data, [poColumn, linkColumn])) return null;
  const pages = new Map();
  // VDoc says it has more rows than it gave.
  const total = Number(data.numberOfRows ?? data.definition?.numberOfRows);
  if (total > data.rows.length) pages.partial = { got: data.rows.length, total };
  for (const row of data.rows) {
    const po = String(row?.[poColumn] ?? '').trim();
    const path = /^\d+$/.test(po) && vdocInvoicePath(row?.[linkColumn], origin);
    if (!path) continue;
    if (!pages.has(po)) pages.set(po, []);
    if (!pages.get(po).includes(path)) pages.get(po).push(path);
  }
  return pages;
}

// The invoice page a cell of that table links to, when it is one of VDoc's own; else ''.
export function vdocInvoicePath(cell, origin) {
  const href = /\bhref\s*=\s*(?:'([^']*)'|"([^"]*)")/i.exec(String(cell ?? ''));
  if (!href) return '';
  let url;
  try { url = new URL(decodeEntities(href[1] ?? href[2]), origin); } catch { return ''; }
  return url.origin === origin && INVOICE_PAGE_PATH.test(url.pathname) ? url.pathname : '';
}

// The PO's document an invoice's page links to, in the order application (`appPath`). VDoc writes that address unquoted
// and broken ("https:/host/…"): only its document id is kept. Null unless the page names exactly one.
export function vdocPoOfInvoice(html, appPath) {
  const re = new RegExp(`${escapeRe(appPath)}/[^"'<>\\s]*?edit-document/(\\d+)`, 'g');
  const ids = new Set([...String(html || '').matchAll(re)].map((m) => m[1]));
  return ids.size === 1 ? [...ids][0] : null;
}

// The groups above a list ("<state> (n)"): the one shown in <strong>, each other one a link.
const groupsOf = (list) => {
  const listView = firstInner(list, /<div\s+class="list-view"[^<>]*>/, /<div\s+class="view-area"/) || '';
  return [...listView.matchAll(/<(strong|a)\b([^<>]*)>([^<]*?)\((\d+)\)\s*<\/\1>/g)]
    .map((m) => ({ label: decodeEntities(m[3]).trim(), count: Number(m[4]), selected: m[1] === 'strong', attrs: m[2] }));
};

// VDoc's own link to show another group of the list (1.100): `javascript:vdpFireMessage("FRM_<nid>_<tid>","<WID>","1",…)`.
const FIRE_RE = /^\s*javascript:\s*vdpFireMessage\(\s*(["'])FRM_([^"'_]+)_([^"']+)\1\s*,\s*(["'])([^"'\\]{1,200})\4\s*,\s*(["'])1\6/;

// The forms of the page VDoc names `name`.
const formsNamed = (page, name) => [...page.matchAll(/<form\b[^<>]*>/gi)]
  .filter((f) => new RegExp(`\\s(?:name|id)\\s*=\\s*["']${escapeRe(name)}["']`).test(f[0]));

// The hidden fields of that form, or null without one.
function formFields(page, form) {
  if (!form) return null;
  const end = page.slice(form.index).search(/<\/form\s*>/i);
  const inner = end < 0 ? page.slice(form.index) : page.slice(form.index, form.index + end);
  const fields = [];
  for (const [tag] of inner.matchAll(/<input\b[^<>]*>/gi)) {
    const attr = (a) => { const m = new RegExp(`\\s${a}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag); return m ? decodeEntities(m[1] ?? m[2]) : null; };
    if (/^hidden$/i.test(attr('type') || '') && attr('name')) fields.push([attr('name'), attr('value') || '']);
  }
  return fields.length ? fields : null;
}

// How VDoc's orders list, recognized by its title, shows the group `label`: { wid, nid, tid, fields } where `fields` are
// those of the form the link names (null when this answer has none); null without that link, or with two such forms.
export function vdocGroupSwitch(html, label, options = {}) {
  const page = String(html || '');
  const { found, html: list } = sectionOf(page, vdocListTitle(), options);
  if (!found) return null;
  const group = groupsOf(list).find((g) => !g.selected && g.label === label);
  const href = group && /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(group.attrs);
  const fire = href && FIRE_RE.exec(decodeEntities(href[1] ?? href[2]));
  if (!fire) return null;
  const [nid, tid, wid] = [fire[2], fire[3], fire[5]];
  const forms = formsNamed(page, `FRM_${nid}_${tid}`);
  return forms.length > 1 ? null : { wid, nid, tid, fields: formFields(page, forms[0]) };
}

// What VDoc answers to such a post: XML holding the list's HTML with its markup escaped.
export function vdocAnswerHtml(answer) {
  const s = String(answer || '');
  return /<h1\b/i.test(s) ? s : decodeEntities(s);
}

// The orders list of the organization's VDoc application (lib/vdoc/settings.js: its block and title).
// The page shows one state category at a time (the first one unless the user picked another): `categories` lists
// them all with their counts, `rows` only the shown one. `range` is VDoc's "éléments 1 - n / total".
// `ok` only for that list (its title), never for another VDoc page: an empty list must not be read from a wrong page.
export function parseVdocOrderList(html, options = {}) {
  const page = String(html || '');
  const { found: ok, title, html: list } = sectionOf(page, vdocListTitle(), options);
  const categories = groupsOf(list).map(({ label, count, selected }) => ({ label, count, selected }));
  const rows = [];
  // Every row the list shows, with or without a PO number (see the service: a filter set in VDoc shows fewer).
  let shown = 0;
  for (const { inner: tr } of blocks(list, /<tr\b[^<>]*>/, '</tr>')) {
    if (!tr.includes('data-vdp-th=')) continue;
    shown += 1;
    const cells = Object.create(null); // named by the page: no prototype to reach
    for (const td of blocks(tr, /<td\b[^<>]*\bdata-vdp-th="([^"]*)"[^<>]*>/, '</td>')) cells[decodeEntities(td.open[1])] = td.inner;
    const poNumber = text(cells[L('list.poNumber')]);
    if (!/^\d+$/.test(poNumber)) continue;
    rows.push({
      poNumber, docId: (DOC_RE.exec(tr) || [])[1] || null,
      company: text(cells[L('list.company')]), nature: text(cells[L('list.nature')]), service: text(cells[L('list.service')]),
      creator: text(cells[L('list.creator')]), directReport: text(cells[L('list.directReport')]),
      costCenter: text(cells[L('list.costCenter')]), project: text(cells[L('list.project')]), supplier: text(cells[L('list.supplier')]),
      amountEur: vdocNumber(text(cells[L('list.amountEur')])), amount: vdocNumber(text(cells[L('list.amount')])),
      currency: text(cells[L('list.currency')]), date: text(cells[L('list.date')]), state: text(cells[L('list.state')]),
      waitingFor: names(cells[L('list.waitingFor')]),
      // Empty while the level is pending (an order at level 1, 2026-11-26): Inferred to name who validated.
      validators: [1, 2, 3].map((level) => ({ level, name: text(cells[L(`list.approver${level}`)]) })).filter((a) => a.name),
      pdf: pdfOf(cells[L('list.pdf')] || '', poNumber),
    });
  }
  const range = /éléments\s+(\d+)\s*-\s*(\d+)\s*\/\s*(\d+)/.exec(decodeEntities(list));
  return { ok, title, user: userOf(page), categories, rows, shown, range: range ? { from: Number(range[1]), to: Number(range[2]), total: Number(range[3]) } : null };
}

// The tasks list of the organization's VDoc application (its tasks block and title): the user's open tasks on orders.
// Each row links to its task, plugin:sys.process/edit-document/{docId}?activity={activityId}. Observed 2026-11-27 (an
// e-mail task): Societe (the link, "Accéder"), No de Commande (the order's title, "Commande No <number> du
// <date> Fournisseur : …"), Service, Montant HT Engagé, A traiter par, A traiter pour le / Retard and Date de la
// demande (both empty); no step. The workplace's task list has other columns (Titre, Etape à traiter, A traiter depuis):
// cells are read by their column names (data-vdp-th, else the header row), whatever they are. `ok` only for this list.
export function parseVdocTasks(html) {
  const page = String(html || '');
  const { found: ok, title, html: list } = sectionOf(page, vdocTasksTitle());
  const tasks = [];
  const seen = new Set();
  const orderRe = orderNumberRe();
  let headers = [];
  for (const { inner: tr } of blocks(list, /<tr\b[^<>]*>/, '</tr>')) {
    const heads = [...blocks(tr, /<th\b[^<>]*>/, '</th>')].map((th) => text(th.inner));
    if (heads.length) {
      headers = heads;
      continue;
    }
    const link = TASK_RE.exec(tr);
    if (!link || seen.has(link[2])) continue;
    seen.add(link[2]);
    const cells = Object.create(null); // named by the page: no prototype to reach
    [...blocks(tr, /<td\b([^<>]*)>/, '</td>')].forEach((td, i) => {
      const label = decodeEntities((/data-vdp-th="([^"]*)"/.exec(td.open[1]) || [])[1] || '') || headers[i] || '';
      if (label && !(label in cells)) cells[label] = text(td.inner);
    });
    const po = cells[L('tasks.poNumber')] || (orderRe.exec(cells[L('tasks.order')] || cells[L('tasks.title')] || '') || [])[1] || '';
    tasks.push({
      docId: link[1], activityId: link[2], reference: text(firstInner(tr, /<a\b[^<>]*>/, '</a>')),
      title: cells[L('tasks.title')] || '', step: cells[L('tasks.step')] || '', assignee: cells[L('tasks.assignee')] || '', since: cells[L('tasks.since')] || '',
      poNumber: /^\d+$/.test(po) ? po : '',
    });
  }
  return { ok, title, user: userOf(page), tasks };
}

// A PO's number in a title that names it ("Commande No 95223 du …"), after the organization's words for it.
const orderNumberRe = () => new RegExp(`${accented(L('title.order'))} (\\d+)`);

// Rows of the small HTML tables VDoc builds in its documents: [[cell, …], …] (cell = inner HTML).
function tableRows(html) {
  return [...blocks(html || '', /<tr\b[^<>]*>/, '</tr>')].map((r) => [...blocks(r.inner, /<td\b[^<>]*>/, '</td>')].map((c) => c.inner));
}

// The data table that follows a section title ("Budget Global", …), the title as VDoc writes it (1.64.4): the whole text
// of an element (accented letters raw or as entities), not a field's (data-vdp-sysname); the first one its table follows
// (nothing but tags and spaces between), else the first one. Never the same words in a longer text (the order's title,
// "Commande N° … - Budget Global") or in a field: a PO's title or comment never takes the section's place.
const VOID_TAG = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/i;
function tableAfter(page, title) {
  const first = page.search(new RegExp(accented(title)));
  if (first < 0) return '';
  const heading = new RegExp(`<([A-Za-z][A-Za-z0-9]*)\\b([^<>]*)>(?:\\s|&nbsp;)*${accented(title)}(?:\\s|&nbsp;)*</`, 'g');
  heading.lastIndex = Math.max(0, page.lastIndexOf('<', first));
  const tableNext = /(?:\s|&nbsp;|<(?!table)[^<>]*>)*<table/y;
  let at = -1;
  for (let m; (m = heading.exec(page));) {
    if (VOID_TAG.test(m[1]) || /\bdata-vdp-sysname=/i.test(m[2])) continue;
    const end = m.index + m[0].length - 2;
    tableNext.lastIndex = end;
    if (tableNext.test(page)) {
      at = end;
      break;
    }
    if (at < 0) at = end;
  }
  const start = at < 0 ? -1 : page.indexOf('<table', at);
  const end = start < 0 ? -1 : page.indexOf('</table>', start);
  return end < 0 ? '' : page.slice(start, end + 8);
}

// A budget table: a header row of names, then data rows; empty spacer columns are skipped by name.
function budgetRows(table) {
  const [head = [], ...data] = tableRows(table);
  const keys = head.map((h) => text(h));
  const col = (key, want) => (vdocLabelGiven(key) ? keys.findIndex((k) => fold(k) === fold(L(key))) : keys.findIndex((k) => want.test(k)));
  const idx = {
    budget: col('budget.budget', /^Budget$/), committed: col('budget.committed', /Committed/), used: col('budget.used', /used/i), available: col('budget.available', /Available/),
  };
  return data.filter((r) => r.some((c) => text(c))).map((r) => ({
    name: text(r[0]), budget: vdocNumber(text(r[idx.budget])), committed: vdocNumber(text(r[idx.committed])),
    usedPct: vdocNumber(text(r[idx.used])), available: vdocNumber(text(r[idx.available])),
  }));
}

// An order's process document (…/{process}/edit-document/{docId}, lib/vdoc/settings.js).
export function parseVdocDocument(html) {
  const page = String(html || '');
  const span = (cls) => text(firstInner(page, new RegExp(`<span\\s+class="${cls}"[^<>]*>`), '</span>'));
  const detailsTitle = accented(L('doc.details'));
  const ok = page.includes('document-label-task') || new RegExp(detailsTitle).test(page);
  const title = text(firstInner(page, /<title>/, '</title>'));

  // "Détail de la commande": label/value pairs in two columns; an unlabeled value continues the column's last field.
  const details = Object.create(null); // labeled by the page: no prototype to reach
  const detailAt = page.search(new RegExp(`<h2[^<>]*>\\s*<span[^<>]*>\\s*${detailsTitle}\\s*</span>`));
  const bodyAt = detailAt < 0 ? -1 : page.indexOf('<tbody', detailAt);
  if (bodyAt >= 0) {
    const last = [];
    const end = page.indexOf('</tbody>', bodyAt);
    for (const row of tableRows(page.slice(bodyAt, end < 0 ? undefined : end + 8))) {
      for (let c = 0; c + 1 < row.length; c += 2) {
        const label = text(row[c]);
        const value = text(row[c + 1]);
        if (label) {
          details[label] = value;
          last[c] = label;
        } else if (value && last[c]) {
          details[last[c]] = [details[last[c]], value].filter(Boolean).join(', ');
        }
      }
    }
  }
  const field = (sys) => text(firstInner(page, new RegExp(`data-vdp-sysname="${sys}"[^<>]*>`), '</div>'));
  // Where each "Commentaires Valideur Niveau N" title is, read once (1.64.4: again from the page's start for each comment).
  const levels = [...page.matchAll(new RegExp(`${accented(L('doc.approverComments'))}\\s*(\\d+)`, 'g'))];
  let level = 0;
  const lines = tableRows(tableAfter(page, L('doc.lines'))).slice(1).filter((r) => r.length >= 6).map((r) => ({
    costCenterProject: text(r[0]), heading: text(r[1]), reference: text(r[2]), label: text(r[3]), date: text(r[4]), amount: vdocNumber(text(r[5])),
  }));
  const poNumber = details[L('doc.poNumber')] || (orderNumberRe().exec(title) || [])[1] || '';
  return {
    ok,
    // How many "Détail de la commande" the page holds: one order.
    summaries: (page.match(new RegExp(`<h2[^<>]*>\\s*<span[^<>]*>\\s*${detailsTitle}\\s*</span>`, 'g')) || []).length,
    user: userOf(page),
    poNumber,
    reference: span('document-label-reference'), step: span('document-label-task'), process: span('document-label-process-name'),
    state: details[L('doc.state')] || '',
    details: {
      company: details[L('doc.company')] || '', amountEur: vdocNumber(details[L('doc.amountEur')]), nature: details[L('doc.nature')] || '',
      service: details[L('doc.service')] || '', supplier: details[L('doc.supplier')] || '', creator: details[L('doc.creator')] || '',
      deliveryAddress: details[L('doc.deliveryAddress')] || '', date: details[L('doc.date')] || '', supplierEmail: details[L('doc.supplierEmail')] || '',
    },
    approvers: [...page.matchAll(new RegExp(`<strong>\\s*${accented(L('doc.approver'))} (\\d+)\\s*:\\s*</strong>([^<]*)`, 'g'))].map((m) => ({ level: Number(m[1]), name: text(m[2]) })).filter((a) => a.name),
    headerNote: field('Texte_ENT'),
    // Each under its section title "Commentaires Valideur Niveau N".
    approverComments: [...blocks(page, /data-vdp-sysname="(Commentaire_[^"]*)"[^<>]*>/, '</div>')].map((m) => {
      while (level < levels.length && levels[level].index < m.open.index) level += 1;
      return { level: level ? Number(levels[level - 1][1]) : null, text: text(m.inner) };
    }).filter((c) => c.text),
    budget: { global: budgetRows(tableAfter(page, L('doc.budgetGlobal'))), categories: budgetRows(tableAfter(page, L('doc.budgetCategories'))) },
    lines,
    // Decisions only ("Décision '…' Par … Le … En tant que …"): a task's page also shows its open task, "Tâche à traiter
    // depuis le <date> Par <name>" (observed 2026-11-27), which is not one.
    history: [...blocks(page, /<div\s+class="action-summary"[^<>]*>/, '</div>')].filter((m) => /^\s*D(?:é|&eacute;)cision\b/.test(m.inner)).map((m) => {
      const [decision = '', by = '', at = '', as = ''] = [...blocks(m.inner, /<strong>/, '</strong>')].map((s) => text(s.inner));
      return { decision, by, at, as };
    }),
    pdf: pdfOf(page, poNumber),
  };
}
