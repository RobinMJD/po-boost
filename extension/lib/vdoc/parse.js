// Pure parsers for VDoc (Moovapps) pages: the order list and an order's process document.
// No DOM APIs, so they run in the extension and in Node tests. Everything is read by VDoc's own labels
// (data-vdp-th column names, section titles, field labels), never by position or style.
import { decodeEntities, stripTags } from '../talentia/parse.js';
import { vdocListTitle, vdocTasksTitle, fold } from './settings.js';

const text = (html) => stripTags(String(html || '').replace(/<br\s*\/?>/gi, ', ')).replace(/^,\s*|,\s*$/g, '').trim();
const names = (html) => text(html).split(/\s*[,;]\s*/).map((s) => s.trim()).filter(Boolean);
const DOC_RE = /\/vdoc\/easysite\/workplace\/plugin:sys\.process\/edit-document\/(\d+)/;
const FILE_RE = /href="[^"]*\/vdoc\/navigation\?Controller=DownloadDBFile&(?:amp;)?key=([\w:.-]+)"[^>]*>([^<]*\.pdf[^<]*)</i;
const ENTITY = { é: 'eacute', è: 'egrave', ê: 'ecirc', à: 'agrave', ç: 'ccedil', ù: 'ugrave', '°': 'deg' };
// A task's link: its document and the task itself (the workplace's task list, 2026-11-27).
const TASK_RE = /\/vdoc\/easysite\/workplace\/plugin:sys\.process\/edit-document\/(\d+)\?(?:[^"'<>\s]*?&(?:amp;)?)?activity=(\d+)/;
// Words with their accents raw or as HTML entities, for searching raw markup.
const accented = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[éèêàçù°]/g, (c) => `(?:${c}|&${ENTITY[c]};)`);
// Who is signed in to VDoc (page header): <strong class="username">First LAST <i …></i></strong>.
const userOf = (page) => text((/<strong\s+class="username"[^>]*>([\s\S]*?)<\/strong>/.exec(page) || [])[1]);
// The page's own title (content area), not the menu's links: <div class="panel-content"> <h1>…</h1>.
const titleOf = (page) => text((/class="panel-content"[^>]*>\s*<h1[^>]*>([\s\S]*?)<\/h1>/.exec(page) || [])[1]);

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

function pdfOf(html) {
  const m = FILE_RE.exec(html);
  if (!m) return null;
  const label = decodeEntities(m[2]).trim();
  return { key: m[1], name: label.replace(/\s*\([^)]*\)\s*$/, ''), size: (/\(([^)]*)\)\s*$/.exec(label) || [])[1] || '' };
}

// The orders list of the organization's VDoc application (lib/vdoc/settings.js: its block and title).
// The page shows one state category at a time (the first one unless the user picked another): `categories` lists
// them all with their counts, `rows` only the shown one. `range` is VDoc's "éléments 1 - n / total".
// `ok` only for that list (its title), never for another VDoc page: an empty list must not be read from a wrong page.
export function parseVdocOrderList(html) {
  const page = String(html || '');
  const title = titleOf(page);
  const ok = !!vdocListTitle() && fold(title) === fold(vdocListTitle());
  const listView = (/<div\s+class="list-view"[^>]*>([\s\S]*?)<div\s+class="view-area"/.exec(page) || [])[1] || '';
  const categories = [...listView.matchAll(/<(strong|a)\b[^>]*>([^<]*?)\((\d+)\)\s*<\/\1>/g)]
    .map((m) => ({ label: decodeEntities(m[2]).trim(), count: Number(m[3]), selected: m[1] === 'strong' }));
  const rows = [];
  for (const tr of page.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
    if (!tr[1].includes('data-vdp-th=')) continue;
    const cells = Object.create(null); // named by the page: no prototype to reach
    for (const td of tr[1].matchAll(/<td\b[^>]*\bdata-vdp-th="([^"]*)"[^>]*>([\s\S]*?)<\/td>/g)) cells[decodeEntities(td[1])] = td[2];
    const poNumber = text(cells['N° de commande']);
    if (!/^\d+$/.test(poNumber)) continue;
    rows.push({
      poNumber, docId: (DOC_RE.exec(tr[1]) || [])[1] || null,
      company: text(cells['Société']), nature: text(cells.Type_Demande), service: text(cells.Service),
      creator: text(cells['Créateur de la commande']), directReport: text(cells['Direct Report']),
      costCenter: text(cells['Cost Center']), project: text(cells.Projet), supplier: text(cells.Fournisseur),
      amountEur: vdocNumber(text(cells['Montant HT Commandé en EUR'])), amount: vdocNumber(text(cells['Montant HT Commandé'])),
      currency: text(cells.Devise), date: text(cells['Date Commande']), state: text(cells.Etat),
      waitingFor: names(cells['Intervenants en attente']),
      // Empty while the level is pending (an order at level 1, 2026-11-26): Inferred to name who validated.
      validators: ['Valideur N1', 'Valideur N2', 'Valideur N3'].map((k, i) => ({ level: i + 1, name: text(cells[k]) })).filter((a) => a.name),
      pdf: pdfOf(cells.Image || ''),
    });
  }
  const range = /éléments\s+(\d+)\s*-\s*(\d+)\s*\/\s*(\d+)/.exec(decodeEntities(page));
  return { ok, title, user: userOf(page), categories, rows, range: range ? { from: Number(range[1]), to: Number(range[2]), total: Number(range[3]) } : null };
}

// The tasks list of the organization's VDoc application (its tasks block and title): the user's open tasks on orders.
// Each row links to its task, plugin:sys.process/edit-document/{docId}?activity={activityId}. Observed 2026-11-27 (an
// e-mail task): Societe (the link, "Accéder"), No de Commande (the order's title, "Commande No <number> du
// <date> Fournisseur : …"), Service, Montant HT Engagé, A traiter par, A traiter pour le / Retard and Date de la
// demande (both empty); no step. The workplace's task list has other columns (Titre, Etape à traiter, A traiter depuis):
// cells are read by their column names (data-vdp-th, else the header row), whatever they are. `ok` only for this list.
export function parseVdocTasks(html) {
  const page = String(html || '');
  const title = titleOf(page);
  const ok = !!vdocTasksTitle() && fold(title) === fold(vdocTasksTitle());
  const tasks = [];
  const seen = new Set();
  let headers = [];
  for (const tr of page.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
    const heads = [...tr[1].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((m) => text(m[1]));
    if (heads.length) {
      headers = heads;
      continue;
    }
    const link = TASK_RE.exec(tr[1]);
    if (!link || seen.has(link[2])) continue;
    seen.add(link[2]);
    const cells = Object.create(null); // named by the page: no prototype to reach
    [...tr[1].matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/g)].forEach((td, i) => {
      const label = decodeEntities((/data-vdp-th="([^"]*)"/.exec(td[1]) || [])[1] || '') || headers[i] || '';
      if (label && !(label in cells)) cells[label] = text(td[2]);
    });
    const po = cells['N° de commande'] || (/Commande No (\d+)/.exec(cells['No de Commande'] || cells.Titre || '') || [])[1] || '';
    tasks.push({
      docId: link[1], activityId: link[2], reference: text((/<a\b[^>]*>([\s\S]*?)<\/a>/.exec(tr[1]) || [])[1]),
      title: cells.Titre || '', step: cells['Etape à traiter'] || '', assignee: cells['A traiter par'] || '', since: cells['A traiter depuis'] || '',
      poNumber: /^\d+$/.test(po) ? po : '',
    });
  }
  return { ok, title, user: userOf(page), tasks };
}

// Rows of the small HTML tables VDoc builds in its documents: [[cell, …], …] (cell = inner HTML).
function tableRows(html) {
  return [...String(html || '').matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map((r) => [...r[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[1]));
}

// The data table that follows a section title ("Budget Global", …); accented letters may be raw or entities.
function tableAfter(page, title) {
  const at = page.search(new RegExp(accented(title)));
  if (at < 0) return '';
  const start = page.indexOf('<table', at);
  const end = start < 0 ? -1 : page.indexOf('</table>', start);
  return end < 0 ? '' : page.slice(start, end + 8);
}

// A budget table: a header row of names, then data rows; empty spacer columns are skipped by name.
function budgetRows(table) {
  const [head = [], ...data] = tableRows(table);
  const keys = head.map((h) => text(h));
  const col = (want) => keys.findIndex((k) => want.test(k));
  const idx = { budget: col(/^Budget$/), committed: col(/Committed/), used: col(/used/i), available: col(/Available/) };
  return data.filter((r) => r.some((c) => text(c))).map((r) => ({
    name: text(r[0]), budget: vdocNumber(text(r[idx.budget])), committed: vdocNumber(text(r[idx.committed])),
    usedPct: vdocNumber(text(r[idx.used])), available: vdocNumber(text(r[idx.available])),
  }));
}

// An order's process document (…/{process}/edit-document/{docId}, lib/vdoc/settings.js).
export function parseVdocDocument(html) {
  const page = String(html || '');
  const span = (cls) => text((new RegExp(`<span\\s+class="${cls}"[^>]*>([\\s\\S]*?)</span>`).exec(page) || [])[1]);
  const ok = page.includes('document-label-task') || /D(?:é|&eacute;)tail de la commande/.test(page);
  const title = text((/<title>([\s\S]*?)<\/title>/.exec(page) || [])[1]);

  // "Détail de la commande": label/value pairs in two columns; an unlabeled value continues the column's last field.
  const details = Object.create(null); // labelled by the page: no prototype to reach
  const detailAt = page.search(/<h2[^>]*>\s*<span[^>]*>\s*D(?:é|&eacute;)tail de la commande\s*<\/span>/);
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
  const field = (sys) => text((new RegExp(`data-vdp-sysname="${sys}"[^>]*>([\\s\\S]*?)</div>`).exec(page) || [])[1]);
  const lines = tableRows(tableAfter(page, 'Détail des lignes de commande')).slice(1).filter((r) => r.length >= 6).map((r) => ({
    costCenterProject: text(r[0]), heading: text(r[1]), reference: text(r[2]), label: text(r[3]), date: text(r[4]), amount: vdocNumber(text(r[5])),
  }));
  return {
    ok,
    user: userOf(page),
    poNumber: details['N° de commande'] || (/Commande No (\d+)/.exec(title) || [])[1] || '',
    reference: span('document-label-reference'), step: span('document-label-task'), process: span('document-label-process-name'),
    state: details['Etat du document'] || '',
    details: {
      company: details['Société'] || '', amountEur: vdocNumber(details['Montant de la commande EUR']), nature: details.Nature || '',
      service: details.Service || '', supplier: details.Fournisseur || '', creator: details['Créateur de la commande'] || '',
      deliveryAddress: details['Adresse de livraison'] || '', date: details['Date de la commande'] || '', supplierEmail: details['Email fournisseur'] || '',
    },
    approvers: [...page.matchAll(/<strong>\s*Valideur Niveau (\d+)\s*:\s*<\/strong>([^<]*)/g)].map((m) => ({ level: Number(m[1]), name: text(m[2]) })).filter((a) => a.name),
    headerNote: field('Texte_ENT'),
    // Each under its section title "Commentaires Valideur Niveau N".
    approverComments: [...page.matchAll(/data-vdp-sysname="(Commentaire_[^"]*)"[^>]*>([\s\S]*?)<\/div>/g)].map((m) => {
      const titles = [...page.slice(0, m.index).matchAll(new RegExp(`${accented('Commentaires Valideur Niveau')}\\s*(\\d+)`, 'g'))];
      return { level: titles.length ? Number(titles[titles.length - 1][1]) : null, text: text(m[2]) };
    }).filter((c) => c.text),
    budget: { global: budgetRows(tableAfter(page, 'Budget Global')), categories: budgetRows(tableAfter(page, 'Avancement budgétaire par catégorie')) },
    lines,
    // Decisions only ("Décision '…' Par … Le … En tant que …"): a task's page also shows its open task, "Tâche à traiter
    // depuis le <date> Par <name>" (observed 2026-11-27), which is not one.
    history: [...page.matchAll(/<div\s+class="action-summary"[^>]*>([\s\S]*?)<\/div>/g)].filter((m) => /^\s*D(?:é|&eacute;)cision\b/.test(m[1])).map((m) => {
      const [decision = '', by = '', at = '', as = ''] = [...m[1].matchAll(/<strong>([\s\S]*?)<\/strong>/g)].map((s) => text(s[1]));
      return { decision, by, at, as };
    }),
    pdf: pdfOf(page),
  };
}
