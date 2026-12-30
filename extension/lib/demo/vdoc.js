// VDoc (Moovapps) for the Talentia mock: the order list, task list and order pages PO Boost reads, and VDoc's sign-in,
// rendered from the synthetic templates lib/demo/fixtures/vdoc-*.html (only what PO Boost reads:
// VDoc's labels, column names and structure) and pages written here; every value made up.
// Each mock PO's VDoc record follows its Talentia status unless a scenario order sets `vdoc` ({ state, step, waitingFor,
// circuit, task, … } over the default, or null = not in VDoc).
import { fixture, escapeHtml, isoToFr, dateParts } from './fixtures.js';
import { vdocNameOf } from './people.js';
import { renderMailSent, MAIL_WAITING_STATE } from './vdoc-mail.js';

export const VDOC = Object.freeze({
  home: '/vdoc/easysite/workplace',
  app: '/vdoc/easysite/workplace/applications/purchase-orders-1',
  process: 'PurchaseProcess',
  plugin: '/vdoc/easysite/workplace/plugin:sys.process/edit-document/',
  // VDoc's sign-in (observed 2026-11-27): → Microsoft (here /__idp/authorize) → openid-connect-redirect → `url`.
  signIn: '/vdoc/navigation/openid-connect-auth',
  signInDone: '/vdoc/navigation/openid-connect-redirect',
  idp: '/__idp/authorize',
  listBlock: 'OrdersList',
  listTitle: 'Liste des Commandes où je suis intervenu',
  tasksBlock: 'MyTasks',
  tasksTitle: 'Mes tâches à traiter',
});
export const VDOC_USER = 'John DOE';
export const DIRECT_REPORT = 'Jane ROE';
// As observed: level 1's validation, the requester's mail step and the final state. The mail step (2026-11-27):
// state "Commande validée" at step "Commande", whose workflow action "Préparation du mail Commande" opens the e-mail.
export const VDOC_STATES = Object.freeze({ pending: 'Attente Validation Direct Report', mail: 'Commande validée', sent: 'Mail Commande envoyé' });
export const MAIL_STEP = 'Commande';
export const documentPath = (docId) => `${VDOC.app}/${VDOC.process}/edit-document/${docId}`;
export const pdfKey = (order) => `${order.docId}:-mockpdf${order.raw.numeroEngagement}`;

// An invoice application and its follow-up table (1.95, optional organization settings vdoc.invoices).
export const VDOC_INVOICES = Object.freeze({
  app: '/vdoc/easysite/workplace/applications/invoices-1',
  process: 'InvoiceProcess',
  scope: 'uril://vdoc/workflowContainer/invoices-demo',
  table: 'InvoiceFollowUp',
  poColumn: 'PO Number',
  linkColumn: 'Invoice Number',
  // What the table says of each invoice's payment (1.98).
  payments: Object.freeze({
    supplierColumn: 'Supplier Name', amountColumn: 'Amount', currencyColumn: 'Currency', dueDateColumn: 'Due Date',
    paymentDateColumn: 'Payment Date', fiscalYearColumn: 'Fiscal Year', typeColumn: 'Type',
  }),
});
export const invoicePath = (piece) => `${VDOC_INVOICES.app}/${VDOC_INVOICES.process}/edit-document/${piece}`;
export const vdocInvoicesOf = (order) => [...(order.invoices || []), ...(order.vdocInvoices || [])];

const dayPlus = (iso, days) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

// The table as VDoc answers it: each invoice matched to a PO it keeps, the link to its page in its cell; `loose` are
// invoices without a PO number. Due 30 days after the invoice unless it says; one fiscal year, the current one.
export function vdocInvoiceTable(orders, loose = []) {
  const { poColumn, linkColumn, payments: columns } = VDOC_INVOICES;
  const year = dateParts().iso.slice(0, 4);
  const row = (po, i, supplier, currency) => ({
    [poColumn]: po,
    [linkColumn]: `<a href='${invoicePath(i.piece)}'>${escapeHtml(i.number)}</a>`,
    [columns.supplierColumn]: supplier,
    [columns.amountColumn]: frAmount(i.amount),
    [columns.currencyColumn]: currency,
    [columns.dueDateColumn]: isoToFr(i.due || (i.date ? dayPlus(i.date, 30) : '')),
    [columns.paymentDateColumn]: isoToFr(i.paid || ''),
    [columns.fiscalYearColumn]: year,
    [columns.typeColumn]: 'Invoice',
  });
  return {
    definition: {},
    rows: [
      ...orders.filter((o) => vdocRecord(o)).flatMap((o) => vdocInvoicesOf(o).map((i) => row(String(o.raw.numeroEngagement), i, o.raw.raisonSocialeTiers || '', o.raw.fkCodeDevise || 'EUR'))),
      ...loose.map((i) => row('', i, i.supplier, i.currency || 'EUR')),
    ],
  };
}

// An invoice's page: what PO Boost reads of it, its link to the PO's page, written as VDoc writes it (unquoted, one slash).
export function renderVdocInvoice({ origin, order, user = VDOC_USER }) {
  return `<html><body><div class="user">${escapeHtml(user)}</div><a href=${origin.replace('//', '/')}${documentPath(order.docId)}>PO ${escapeHtml(order.raw.numeroEngagement)}</a></body></html>`;
}

// Fills {{PLACEHOLDERS}}; a template must never be served with one left.
function fill(template, vars) {
  const out = template.replace(/\{\{([A-Z0-9_]+)\}\}/g, (m, key) => (key in vars ? String(vars[key]) : m));
  const left = /\{\{([A-Z0-9_]+)\}\}/.exec(out);
  if (left) throw new Error(`VDoc mock: no value for {{${left[1]}}}`);
  return out;
}

// VDoc's number formats: "10 860 211,00" (tables), "21 850.00 EUR" (amount text), "21850" (list, EUR column).
const groups = (n, decimals, sep) => {
  const [int, dec] = Math.abs(n).toFixed(decimals).split('.');
  return `${n < 0 ? '-' : ''}${int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}${dec ? `${sep}${dec}` : ''}`;
};
const frAmount = (n) => groups(Number(n) || 0, 2, ',');

function orderDate(order) {
  return isoToFr(String(order.raw.dateEngagement || '').slice(0, 10)) || dateParts().fr;
}

// The order's VDoc record, or null when it is not in VDoc (draft, or `vdoc: null`).
export function vdocRecord(order) {
  if (order.vdoc === null) return null;
  const status = String(order.raw.statusEngagement);
  const date = orderDate(order);
  const request = { decision: 'Demande de validation', by: 'System Administrator', at: `${date} 18:34`, as: 'Utilisateur' };
  let base;
  if (status === '8') base = { state: VDOC_STATES.pending, step: 'Validation Niveau 1', waitingFor: [DIRECT_REPORT], validators: [], history: [request] };
  else if (status === '2' || status === '3') {
    // As observed on an approved PO's page: the approval is not in the history, the requester's mail is; the step reads
    // "Terminé". VDoc keeps the POs received in full.
    base = {
      state: VDOC_STATES.sent, step: 'Terminé', waitingFor: [], validators: [DIRECT_REPORT],
      history: [request, { decision: 'Envoyer le mail', by: VDOC_USER, at: `${date} 19:02`, as: 'Utilisateur' }],
    };
  } else if (!order.vdoc) return null;
  else base = { state: '', step: '', waitingFor: [], validators: [], history: [request] };
  const amount = Number(order.raw.montantEngage) || 0;
  return {
    docId: order.docId, process: 'Validation des commandes', reference: `CDE_${date.slice(6)}_${date.slice(3, 5)}_${String(order.raw.numeroEngagement).padStart(6, '0')}`,
    // Who created it in Talentia, as VDoc names them (1.66: made-up, lib/demo/people.js).
    circuit: [DIRECT_REPORT], directReport: DIRECT_REPORT, creator: vdocNameOf(order.raw.createdBy) || VDOC_USER, comments: {}, address: ['1 rue de la Paix', '75002 PARIS'],
    costCenter: 'CC-TEST-1 - MOCK COST CENTER', project: 'PRJ-TEST - Projet par défaut', supplierEmail: '',
    budget: {
      global: [{ name: 'CC-TEST-1 / PRJ-TEST', budget: 500000, committed: 120000 + amount }],
      categories: [{ name: '7) Honoraires', budget: 200000, committed: 90000 + amount }],
    },
    ...base, ...(order.vdoc || {}),
  };
}

// The task the mock user has on a PO: when it waits for them, as the requester's mail task or an approval would
// (Inferred); a scenario's `vdoc.task` (null = none) wins.
export function vdocTask(order) {
  const rec = vdocRecord(order);
  if (!rec) return null;
  if (rec.task !== undefined) return rec.task;
  return rec.waitingFor.includes(VDOC_USER) && rec.state !== VDOC_STATES.sent ? { activityId: String(700000 + Number(order.docId)) } : null;
}

const pdfLinks = (order, target) => {
  const key = pdfKey(order);
  return `<a href="/vdoc/navigation?Controller=DownloadDBFile&amp;key=${key}" target="${target}"><img src="/vdoc/images/icons/small/pdf.png" width="16" height="16" border="0" align="absmiddle"/></a>&nbsp;`
    + `<a href="/vdoc/navigation?Controller=DownloadDBFile&amp;key=${key}" target="${target}">CDE_${escapeHtml(order.raw.numeroEngagement)}.pdf (12,0 Ko)</a>`;
};

function listRow(order, rec) {
  const raw = order.raw;
  const amount = Number(raw.montantEngage) || 0;
  const v = (i) => escapeHtml(rec.validators[i] || '');
  return fill(fixture('vdoc-list-row.html'), {
    DOC_ID: rec.docId, COMPANY: escapeHtml(`${raw.fkSociete} - MOCK COMPANY`), PO: escapeHtml(raw.numeroEngagement),
    NATURE: escapeHtml(`${raw.fkNature} - ${raw.fkNature}`), SERVICE: escapeHtml(raw.fkCodeService), CREATOR: escapeHtml(rec.creator),
    DIRECT_REPORT: escapeHtml(rec.directReport), COST_CENTER: escapeHtml(rec.costCenter), PROJECT: escapeHtml(rec.project),
    SUPPLIER: escapeHtml(`${raw.fkFournisseur} - ${raw.raisonSocialeTiers || raw.libelleTiersCourt || ''}`),
    AMOUNT_EUR: String(Math.round(amount)), AMOUNT: groups(amount, 2, ',').replace(/ /g, ''), CURRENCY: 'EUR', DATE: orderDate(order),
    STATE: escapeHtml(rec.state), WAITING: escapeHtml(rec.waitingFor.join(', ')), V1: v(0), V2: v(1), V3: v(2), IMAGE: pdfLinks(order, '_blank'),
  });
}

const EMPTY_VIEW = '<table border="0" cellspacing="0" cellpadding="0">\r\n\t\t<tr>\r\n\t\t\t<td valign="top" width="100%">\t\t\r\n\t\t\t\t'
  + '<div class="empty">\r\n\t\t\t\t\tAucun élément\r\n\t\t\t\t</div>\t\t\t\t\r\n\t\t\t</td>\r\n\t\t</tr>\r\n\t</table>';

// Category facets, two per row: the shown one in <strong>, the others VDoc's own post actions (1.100), whose ids are
// new at each page (`tid`). Without `tid`, links that post nothing.
function facets(categories, shown, tid) {
  const cells = categories.map(({ label, count }, i) => `<td valign="top" width="50%">\r\n\t\t\t\t<div class="detail">${label === shown
    ? `<strong>${escapeHtml(label)} (${count})</strong>`
    : `<a href=${tid ? `'javascript:vdpFireMessage("FRM_${VDOC_NID}_${tid}","${vdocWid(tid, i)}","1")'` : '"javascript:void(0)"'} target="_self" class="postaction">${escapeHtml(label)} (${count})</a>`}</div></td>`);
  if (cells.length % 2) cells.push('<td valign="top" width="50%">\t\t\t\t\t\t\t\r\n\t\t\t</td>');
  const rows = [];
  for (let i = 0; i < cells.length; i += 2) rows.push(`\r\n\t\t<tr>\r\n\t\t\t${cells[i]}${cells[i + 1]}</tr>`);
  return rows.join('');
}

const VDOC_NID = '1001';
const vdocWid = (tid, i) => `WID_${tid}_${i}`;

// The list's groups: one per state, then "Tous".
export function vdocGroups(orders) {
  const counts = new Map();
  const items = orders.map(vdocRecord).filter(Boolean);
  for (const r of items) counts.set(r.state, (counts.get(r.state) || 0) + 1);
  const groups = [...counts].sort(([a], [b]) => a.localeCompare(b, 'fr')).map(([label, count]) => ({ label, count }));
  if (groups.length) groups.push({ label: 'Tous', count: items.length });
  return groups;
}

// The group a post of the list's link picks, or null for a link of another page (VDoc then shows what it showed).
export function vdocPickedGroup(orders, tid, form) {
  if (form.get('NID') !== VDOC_NID || form.get('TID') !== tid || form.get('USEAJAX') !== 'true' || form.get('WVALUE') !== '1') return null;
  return vdocGroups(orders).find((_, i) => form.get('WID') === vdocWid(tid, i))?.label ?? null;
}

const listForm = (tid) => `<form name="FRM_${VDOC_NID}_${tid}" action="/vdoc/navigation" method="post">`
  + Object.entries({ NID: VDOC_NID, TID: tid, MODIFIED: 'false', SID: 'mock-sid', DEFAULTWID: '', DEFAULTWVALUE: '' })
    .map(([name, value]) => `<input type="hidden" name="${name}" value="${value}">`).join('');

// "Liste des Commandes où je suis intervenu": one category at a time (`category`, default the first), 25 rows a page.
export function renderVdocList({ origin, orders, user = VDOC_USER, category = null, tid = '' }) {
  const items = orders.map((o) => [o, vdocRecord(o)]).filter(([, r]) => r);
  const categories = vdocGroups(orders);
  const shown = categories.some((c) => c.label === category) ? category : categories[0]?.label;
  const rows = items.filter(([, r]) => shown === 'Tous' || r.state === shown)
    .sort(([a], [b]) => Number(a.raw.numeroEngagement) - Number(b.raw.numeroEngagement));
  const page = rows.slice(0, 25);
  return fill(fixture('vdoc-list.html'), {
    ORIGIN: origin, USER: escapeHtml(user), FACETS: facets(categories, shown, tid), FORM: tid ? listForm(tid) : '', FORM_END: tid ? '</form>' : '',
    ITEMS: rows.length ? `éléments 1 - ${page.length} / ${rows.length}` : '',
    TABLE: rows.length ? fill(fixture('vdoc-list-table.html'), { ROWS: page.map(([o, r]) => listRow(o, r)).join('\r\n') }) : EMPTY_VIEW,
  });
}

// What VDoc answers to a post of the list's link: XML holding the list's part of the page, its markup escaped.
export function renderVdocAnswer(page) {
  const from = page.indexOf('<h1>', page.indexOf('<div class="panel-content">'));
  const part = page.slice(from, page.indexOf('</body>', from));
  return `<?xml version="1.0" encoding="UTF-8"?>\r\n<response><content>${escapeHtml(part)}</content></response>`;
}

// "Mes tâches à traiter" as observed on 2026-11-27 (an e-mail task): a header row, then per task a row whose
// first cell (Societe) is the link "Accéder" to plugin:sys.process/edit-document/{docId}?activity={id}, "No de Commande"
// the order's title, "A traiter pour le / Retard" and "Date de la demande" empty. No category facets.
export function renderVdocTasks({ origin, orders, user = VDOC_USER }) {
  const items = orders.map((o) => [o, vdocRecord(o), vdocTask(o)]).filter(([, r, t]) => r && t);
  if (!items.length) return renderVdocOtherPage({ origin, user, title: VDOC.tasksTitle });
  const th = (l, sortable = true) => `<th  ><div class="${sortable ? 'unsorted' : ''}">${sortable ? `<a href="javascript:void(0)"  target="_self" class="postaction" title="Trier par ordre croissant">${l}</a>` : l}</div></th>`;
  const head = ['Societe', 'No de Commande', 'Service', 'Montant HT Engagé'].map((l) => th(l)).join('') + th('A traiter par', false)
    + ['A traiter pour le / Retard', 'Date de la demande'].map((l) => th(l)).join('');
  const td = (name, value, style = '') => `<td class="cell1 has-title "  data-vdp-th="${name}"${style}>${value}</td>`;
  const rows = items.map(([o, , t]) => {
    const raw = o.raw;
    const title = `Commande No ${raw.numeroEngagement} du ${orderDate(o)} Fournisseur : ${raw.fkFournisseur} - ${raw.raisonSocialeTiers || raw.libelleTiersCourt || ''}`;
    return `<tr id="" class="">\r\n  <td nowrap="true" class="cell1 "  data-vdp-th="Societe"><a href="${VDOC.plugin}${o.docId}?activity=${escapeHtml(t.activityId)}"  target="_self" class="postaction">Accéder</a></td> \r\n`
      + `  ${td('No de Commande', escapeHtml(title))}\r\n${td('Service', escapeHtml(raw.fkCodeService))}\r\n`
      + `${td('Montant HT Engagé', frAmount(Number(raw.montantEngage) || 0), ' style="text-align:center;"')}\r\n${td('A traiter par', escapeHtml(user))}\r\n`
      + `${td('A traiter pour le / Retard', '')}\r\n${td('Date de la demande', '')}\r\n</tr>`;
  });
  const table = `<table border="0" cellspacing="0" cellpadding="0" class="table">\r\n\t\t<tr> \r\n\t\t${head}\r\n\t\t</tr> \r\n${rows.join('\r\n')}\r\n</table>`;
  return fill(fixture('vdoc-list.html').replace(`<h1>${VDOC.listTitle}</h1>`, `<h1>${VDOC.tasksTitle}</h1>`), {
    ORIGIN: origin, USER: escapeHtml(user), FACETS: '', FORM: '', FORM_END: '', ITEMS: `éléments 1 - ${items.length} / ${items.length}`, TABLE: table,
  });
}

// Any other page of the application (its home, …): the same layout with another title.
export function renderVdocOtherPage({ origin, user = VDOC_USER, title = 'Mes tâches à traiter' }) {
  return fill(fixture('vdoc-list.html').replace(`<h1>${VDOC.listTitle}</h1>`, `<h1>${escapeHtml(title)}</h1>`), {
    ORIGIN: origin, USER: escapeHtml(user), FACETS: '', FORM: '', FORM_END: '', ITEMS: '', TABLE: EMPTY_VIEW,
  });
}

const budgetRow = (b, spacers) => {
  const pct = Math.round((b.committed / b.budget) * 100);
  const color = pct < 100 ? 'rgb(56, 142, 60)' : 'rgb(255, 195, 0)';
  const gap = spacers ? ' <td></td>' : '';
  return `\r\n <tr>\r\n <td class='cell1 has-title' nowrap>${escapeHtml(b.name)} </td> <td class='cell1 has-title' nowrap>${frAmount(b.budget)} </td>`
    + ` <td class='cell1 has-title' nowrap>${frAmount(b.committed)} </td>${gap} <td style='background-color: ${color}; border-radius: 50px; text-align: center; color:#ffffff; font-weight:bold;'>${pct} %</td>${gap}`
    + ` <td class='cell1 has-title' nowrap>${frAmount(b.budget - b.committed)} </td> </tr>`;
};

const detailRow = (l1, v1, l2, v2) => `\r\n    <tr>\r\n      <td>${l1 ? `<strong>${l1}</strong>` : '&nbsp;'}</td>\r\n      <td>${v1}</td>\r\n`
  + `      <td>${l2 ? `<strong>${l2}</strong>` : '&nbsp;'}</td>\r\n      <td>${v2}</td>\r\n    </tr>`;

// VDoc sent the order's e-mail: what it sent is kept on its page, the step ends and the task is closed.
export function sendVdocMail(order, sent, user = VDOC_USER) {
  const rec = vdocRecord(order);
  order.vdocMail = { ...order.vdocMail, sent };
  order.vdoc = {
    ...order.vdoc, state: VDOC_STATES.sent, step: 'Terminé', waitingFor: [], task: null,
    history: [...rec.history, { decision: 'Envoyer le mail', by: user, at: `${dateParts().fr} 10:00`, as: 'Utilisateur' }],
  };
}

// Which e-mail action the order's page offers its task's holder (vdoc-mail.js): 'prepare', 'send' or none.
export function vdocMailStep(order) {
  const rec = vdocRecord(order);
  if (rec?.state === VDOC_STATES.mail && rec.step === MAIL_STEP) return 'prepare';
  return rec?.state === MAIL_WAITING_STATE ? 'send' : null;
}

// What VDoc answers a post of its e-mail form: the parts of the screen it replaces, or (`redirect`) off to the workplace,
// which it answers whether it sent the e-mail or not.
export function renderVdocMailAnswer({ page = '', redirect = '' }) {
  const part = page.slice(page.indexOf('<div class="panel-content">'), page.indexOf('</body>'));
  const load = redirect ? ` beforeLoad="window.location.href=&quot;${escapeHtml(redirect)}&quot;;stopRender = true;"` : '';
  return `<?xml version="1.0" encoding="UTF-8"?>\r\n<ajax-response><ajax-html${load} cssClass="" id="NAV_1">${redirect ? '' : escapeHtml(part)}</ajax-html></ajax-response>`;
}

// An order's page in VDoc (…/{process}/edit-document/{docId}). `form`: its e-mail form, when opened from the user's task.
export function renderVdocDocument({ origin, order, user = VDOC_USER, form = '' }) {
  const rec = vdocRecord(order);
  const raw = order.raw;
  const e = escapeHtml;
  const amount = Number(raw.montantEngage) || 0;
  const supplier = `${raw.fkFournisseur} - ${raw.raisonSocialeTiers || raw.libelleTiersCourt || ''}`;
  const company = `${raw.fkSociete} - MOCK COMPANY`;
  const date = orderDate(order);
  const lines = (order.lines || []).map((l) => `\r\n <tr>\r\n <td class='cell1 has-title' nowrap>${e(`${rec.costCenter} / ${rec.project}`)}</td>`
    + ` <td class='cell1 has-title' nowrap>${e(`${l.fkRubrique || 'FG0700'} - 7) Honoraires`)}</td> <td class='cell1 has-title' nowrap>${e(l.fkArticle || '')}</td>`
    + ` <td class='cell1 has-title' nowrap>${e(l.libelle || raw.libelle || '')} <br /></td> <td style = 'text-align:center ; nowrap'>${date}</td>`
    + ` <td style = 'text-align:right ; nowrap'>${frAmount(Number(l.montantHT) || 0)} </td>\r\n </tr>`).join('');
  const circuit = [1, 2, 3, 4].map((n) => `<tr ><td class="cell-full" width="100%" colspan="100"><div class="rich-text"><p style="text-align: justify;"><span style="font-size:14px;">`
    + `<span style="font-family:Arial,Helvetica,sans-serif;"><strong>Valideur Niveau ${n} :</strong> ${e(rec.circuit[n - 1] || '')}</span></span></p>\r\n</div>\r\n</td></tr>`).join('');
  const history = rec.history.map((h) => `<tr><td colspan="100" width="100%" valign="top"><div class="action-summary">Décision '<strong>${e(h.decision)}</strong>' Par <strong>${e(h.by)}</strong>`
    + ` Le <strong>${e(h.at)}</strong> En tant que <strong>${e(h.as)}</strong>\r\n</div>\r\n</td></tr>`).join('');
  const amountText = `${groups(amount, 2, '.')} EUR`;
  const details = [
    detailRow('Etat du document', e(rec.state), '', '&nbsp;'),
    detailRow('Soci&eacute;t&eacute;', e(company), 'Montant de la commande EUR', amountText),
    detailRow('Nature', e(`${raw.fkNature} - ${raw.fkNature}`), '', '&nbsp;'),
    detailRow('Service', e(raw.fkCodeService), 'Fournisseur', e(`FRS / ${supplier}`)),
    detailRow('Cr&eacute;ateur de la commande', e(rec.creator), 'Adresse de livraison', e(rec.address[0] || '')),
    detailRow('Date de la commande', date, '', ''),
    detailRow('N&deg; de commande', e(raw.numeroEngagement), '', ''),
    detailRow('Email fournisseur', e(rec.supplierEmail), '', e(rec.address[1] || '')),
  ].join('');
  return fill(fixture('vdoc-document.html'), {
    ORIGIN: origin, USER: e(user), DOC_ID: rec.docId, STEP: e(rec.step), PROCESS: e(rec.process), REFERENCE: e(rec.reference),
    PO: e(raw.numeroEngagement), DATE: date, SUPPLIER_SHORT: e(supplier), TITLE: e(raw.libelle || ''), COMPANY: e(company), SERVICE: e(raw.fkCodeService),
    AMOUNT_TEXT: amountText, COST_CENTER_PROJECT: e(`${rec.costCenter} / ${rec.project}`), LINES: lines,
    BUDGET_GLOBAL: rec.budget.global.map((b) => budgetRow(b, false)).join(''), BUDGET_CATEGORIES: rec.budget.categories.map((b) => budgetRow(b, true)).join(''),
    CIRCUIT: circuit, HEADER_NOTE: e(raw.texteEntete || ''), COMMENT_1: e(rec.comments[1] || ''), DETAILS: details, HISTORY: history,
    MAIL: form || (rec.state === VDOC_STATES.sent ? renderMailSent(order, user) : ''),
    PDF_KEY: pdfKey(order), PDF_NAME: `CDE_${e(raw.numeroEngagement)}.pdf (12,0 Ko)`, ANNEX_KEY: `${rec.docId}:-mockannex${e(raw.numeroEngagement)}`,
  });
}

// What VDoc answers a signed-out browser, on any page (as observed 2026-11-27): HTTP 200, no user header, and a script
// that sends the browser to VDoc's sign-in with this page to come back to.
export function renderVdocSignedOut() {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8"/>
<title></title>
</head>
<body>
<div class="page">
<script>
window.addEventListener('load', function() {
var url = "${VDOC.signIn}?url="+encodeURIComponent(location.href);
location.replace(url);
});
</script>
</div>
</body>
</html>
`;
}

// The identity provider asking the user (scenario vdocSso 'refused'): Microsoft's sign-in, which PO Boost never fills.
export function renderIdpSignIn(query) {
  const hidden = [...query].map(([k, v]) => `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(v)}">`).join('');
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Sign in to your account</title></head>
<body><h1>Mock Microsoft sign-in</h1><p>Pick an account to continue to VDoc.</p>
<form method="get" action="${VDOC.idp}">${hidden}<input type="hidden" name="ok" value="1"><input type="email" name="login"><input type="password" name="password"><button type="submit" id="idp-continue">Continue</button></form></body></html>
`;
}

// A small valid PDF for the order PDF link.
export const MOCK_PDF = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n'
  + '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n';
