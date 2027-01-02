// ENGDE (purchase order management) operations on one Talentia function session, as Talentia's own pages call them.
import { APP } from './client.js';
import { TalentiaError, ErrorKind, parseJsonOrThrow } from './http.js';
import * as P from './parse.js';
import { fmtMoney, fmtQty, frToIso, isoToFr, todayIso } from '../format.js';
import { openings, idle as windowsIdle } from './windows.js';
import { companyBatches, companyChoicesOf } from '../companies.js';

const E = `${APP}/engagement/enggestion`;
export const PATHS = Object.freeze({
  criteria: `${E}/engagement/enggestion/engEngagementEntete/criteresENGDE.action`,
  criteriaReception: `${E}/engagement/enggestion/engEngagementEntete/criteresENRDE.action`,
  control: `${E}/control.action`,
  onLoad: `${E}/engEngagementEntete/onEngdeLoad.jsp`,
  onService: `${E}/engEngagementEntete/oncomboFkCodeServicechange.jsp`,
  onNature: `${E}/engEngagementEntete/oncomboNaturechange.jsp`,
  onSupplier: `${E}/engEngagementEntete/oncomboFkFournisseurchange.jsp`,
  createHeader: `${E}/engagement/enggestion/engEngagementEntete/createEntete.action`,
  tableAction: `${E}/engEngagementLigne/table.action`,
  viewPo: `${E}/engagement/enggestion/engEngagementLigne/initSaisie.action`,
  attachmentsPage: `${E}/engagement/enggestion/visualisationEngagement/piecesJointes.action`,
  dropdowns: `${APP}/services/private/api/dropdowns`,
  consultation: `${APP}/services/private/api/consultation/all`,
  linesRead: `${APP}/services/private/api/table/engde/ligneEng/read`,
  linesUpdates: `${APP}/services/private/api/table/engde/ligneEng/updates`,
  listView: `${APP}/services/private/api/listviews/finance/functions/ENVDE`,
  listAction: `${APP}/services/private/api/envde/listaction`,
  attachmentList: `${APP}/services/private/api/attachment/listview`,
  attachmentUpload: `${APP}/services/private/api/attachment/upload`,
  // Download (Inferred from the attachments page's code, not captured): a file is ticked in the list, then the ticked
  // files are downloaded.
  attachmentSelect: `${APP}/dashboard/manageAttachment/checkboxSelect.jsp`,
  attachmentDownload: `${APP}/services/private/api/attachment/download/multiple/selection`,
  receiptTable: `${E}/engEngagementLigne/tableENRDE.action`,
  receiptDate: `${E}/engEngagementLigne/onBonLivraisonReceptionChanged.jsp`,
  // "Abandonner" on the receipt page (spelled so; its confirmation is the page's own): drops the working copy and releases
  // the PO's lock (observed 2026-11-28: the PO's receipt opened again afterward).
  receiptAbandon: `${E}/engagement/enggestion/engEngagementLigne/abandonENDRE.action`,
  // "Réception Annulation": a GET that writes, without form or token; cancels the PO's latest receipt only (observed
  // 2026-11-27 and 2026-11-30).
  receiptCancel: `${E}/engagement/enggestion/engEngagementLigne/receptionAnnulation.action`,
  // "Solder" (observed 2026-12-11): a GET that writes, without form, token or confirmation, offered only by the row menu
  // of the PO management list's "Tous" (ENGDE allAction); it closes the PO for good (isSolde, dateSolde) and answers the
  // list page, without a message.
  solder: `${E}/engagement/enggestion/engEngagementEntete/solder.action`,
  // "Réception totale" (1.77, observed 2026-12-10 and 2026-12-15): its form, opened from the receipts list's row menu,
  // posts here; Talentia books one receipt of everything left and the PO leaves the receipts list.
  totalReceipt: `${E}/engagement/enggestion/enrdeReceptionTotale/create.action`,
  // "Révision" (observed 2026-11-30): a PO's history page (its receipts and their invoices), its
  // list (read as Talentia's list widget does), the row menu of that list, and an invoice's attachments page.
  revision: `${E}/engagement/enggestion/engEngagementEntete/revision.action`,
  listViews: `${APP}/services/private/api/listviews`,
  revisionAction: `${APP}/services/private/api/engrevision/listaction`,
  pieceAttachmentsPage: `${APP}/generale/gene/generale/gene/visualisationPiece/piecesJointes.action`,
  // A PO's texts ("Textes", observed 2026-12-02): the receipts list's row action opens them (its
  // "Gestion des textes" page, then its list, read as Talentia's list widget does); a text is added or changed through
  // Talentia's form ("Ajouter", "Modifier", then "Valider"), and deleted by a GET that writes ("Supprimer").
  textsPage: `${E}/engagement/enggestion/visualisationEngagement/textes.action`,
  textAdd: `${APP}/dashboard/initAddTextAttachment.action`,
  textEdit: `${APP}/dashboard/initUpdateTextAttachment.action`,
  textSave: `${APP}/dashboard/saveTextAttachment.action`,
  textDelete: `${APP}/dashboard/deleteTextAttachment.action`,
});

// Entering a receipt: the quantity callback of the receipt grid, and its
// button ("Réceptionner", the only write).
export const RECEIPT_QUANTITY_AJAX = 'engagement/enggestion/engEngagementLigne/onQuantiteReceptionChanged.jsp';
// A line received by amount (its quantity 0: licenses, fixed-price work; observed 2026-11-28): its amount received.
export const RECEIPT_AMOUNT_AJAX = 'engagement/enggestion/engEngagementLigne/onMontantReceptionChanged.jsp';
export const RECEIPT_BUTTON = 'Réceptionner';

export const LIST_COLLECTION = 'com.lswe.engagement.enggestion.engEngagementEnteteList';
// A list read again at most this many times when a window was opened while it was read (1.68).
const LIST_TRIES = 3;
// How long a list may take (1.71): "Tous" over two companies, 3,204 POs, took about 130 s on Talentia's side (observed
// 2026-12-11); choosing the list, switching it and each page of it are given this long.
export const LIST_TIMEOUT_MS = 240000;
// A list's pages (1.79): asked LIST_PAGE_SIZE rows at a time; when Talentia answers a first page with fewer rows than
// asked while it has more (it caps the page), the list is read again from its start LIST_PAGE_FALLBACK at a time (the size
// read since 1.0), and that size is used for the rest of the session's reads. At most LIST_MAX_ROWS rows a list (a
// safety cap, far above any list seen: a list cut there is said read in part). Before 1.79: 50 pages of 200, 10,000
// rows, which cut a wide access's full list (several companies sorted by company) in silence.
export const LIST_PAGE_SIZE = 1000;
export const LIST_PAGE_FALLBACK = 200;
export const LIST_MAX_ROWS = 200000;
let listPageSize = LIST_PAGE_SIZE;
// For the tests: the page size learned forgotten.
export const resetListPageSize = () => { listPageSize = LIST_PAGE_SIZE; };
export const REVISION_COLLECTION = 'com.lswe.engagement.enggestion.itemRevision';
// The receipts list's other lists (observed 2026-11-30): its "Réceptionnés" button shows the POs
// received in full (status 3), its "Soldés" button the closed ones; each toggles, per window, and the button then offers
// the way back ("Non réceptionnés", "Non soldés": its id changes too). Its "Tous" button (observed 2026-12-08) shows the
// three lists at once (the usual one, received in full, closed), and becomes "Défaut" (selectDefault), the other two
// buttons unchanged.
export const LIST_MODES = Object.freeze({
  received: { method: 'receptAction', on: 'engEngagementEntete.selectNotRecept', off: 'engEngagementEntete.selectSolde' },
  closed: { method: 'soldeAction', on: 'engEngagementEntete.selectNotSolde', off: 'engEngagementEntete.selectRecept' },
  all: { method: 'allAction', on: 'engEngagementEntete.selectDefault' },
});
// Which of those lists a receipts list page shows: 'received', 'closed', 'all', 'default', or null when it cannot be told.
export function listModeOf(html) {
  const ids = new Set([...String(html || '').matchAll(/<button\b[^<>]*\bid="(engEngagementEntete\.select\w+)"/g)].map((m) => m[1]));
  const has = (id) => ids.has(id);
  const both = has('engEngagementEntete.selectRecept') && has('engEngagementEntete.selectSolde');
  if (has(LIST_MODES.received.on) && has(LIST_MODES.received.off)) return 'received';
  if (has(LIST_MODES.closed.on) && has(LIST_MODES.closed.off)) return 'closed';
  if (both && has(LIST_MODES.all.on)) return 'all';
  if (both) return 'default';
  return null;
}
const LIST_NAMES = Object.freeze({ received: 'POs received in full', closed: 'closed POs', all: 'all POs' });
const REVISION_COLUMNS = ['niveau', 'identifier', 'date', 'nature', 'montant1', 'montant2', 'montant3', 'solde', 'pieceJointe', 'texte'];
// A PO's history is read 100 rows at a time (receipts and invoices): at most 1,000.
const REVISION_PAGES = 10;
const REVISION_PAGE_SIZE = 100;
// Where an invoice's files are: its accounting document (the captured entity), never anything else.
export const INVOICE_ENTITY = 'PieceComptable';
// Attachments are read 25 at a time: at most 1,000 per PO.
export const ATTACHMENT_PAGES = 40;
export const ATTACHMENT_PAGE_SIZE = 25;
export const LINES_COLLECTION = 'com.lswe.engagement.enggestion.engEngagementLigneTravailList';
const VISIBLE_COLUMNS = ['fkSociete', 'fkEtablissement', 'valueNiveau', 'numeroEngagement', 'libelle', 'dateEngagement',
  'fkFournisseur', 'fkNature', 'fkCodeService', 'montantEngage', 'montantReception', 'montantFacture', 'valueSatut',
  'isBloque', 'fkMotifExclusion', 'isSolde', 'isEmail', 'hasPieceJointe', 'hasTexte', 'fkCodeDevise', 'montantHTDevise', 'numeroLot'];

// The two Talentia functions that list POs. ENGDE (entry) lists POs being entered or approved; ENRDE
// (receipts) lists approved POs still to receive, for the user's departments. Same list API and rows.
export const PO_FUNCTIONS = Object.freeze({
  ENGDE: { criteria: PATHS.criteria, criteriaPage: 'engEngde/criteresEngde', visibleColumns: VISIBLE_COLUMNS },
  ENRDE: {
    criteria: PATHS.criteriaReception,
    criteriaPage: 'engEnrde/criteresEnrde',
    visibleColumns: ['fkSociete', 'numeroEngagement', 'libelle', 'dateEngagement', 'fkFournisseur', 'fkNature', 'fkCodeService',
      'montantEngage', 'montantReception', 'montantFacture', 'valueSatut', 'isBloque', 'fkMotifExclusion', 'isSolde', 'fkCodeDevise', 'montantHTDevise'],
  },
});

export const LINE_AJAX = Object.freeze({
  fkCategorie: 'engagement/enggestion/engEngagementLigne/oncomboFkCategorieChanged.jsp',
  fkFamille: 'engagement/enggestion/engEngagementLigne/oncomboFkFamilleChanged.jsp',
  fkArticle: 'engagement/enggestion/engEngagementLigne/oncomboFkArticleChanged.jsp',
  prixQuantite: 'engagement/enggestion/engEngagementLigne/oncomboPrixQuantiteChanged.jsp',
  input: 'onTableInputChanged.jsp',
});

export function uuid() {
  return globalThis.crypto.randomUUID();
}

export function normalizeOrderRow(r) {
  return {
    id: String(r.id ?? r.entityId ?? ''),
    number: String(r.numeroEngagement ?? ''),
    description: r.libelle || '',
    date: r.dateEngagement || '',
    realizationDate: r.dateRealisation || '',
    company: r.fkSociete || '',
    supplierCode: r.fkFournisseur || '',
    supplierName: r.raisonSocialeTiers || r.libelleTiersCourt || '',
    department: r.fkCodeService || '',
    nature: r.fkNature || '',
    headerNote: r.texteEntete || '',
    amount: Number(r.montantEngage ?? r.montantHT ?? 0) || 0,
    received: Number(r.montantReception ?? 0) || 0,
    invoiced: Number(r.montantFacture ?? 0) || 0,
    status: String(r.statusEngagement ?? ''),
    statusLabel: r.valueSatut || '',
    level: r.valueNiveau || '',
    createdBy: r.createdBy || '',
    requester: r.fkDemandeur || '',
    createdAt: r.creationDate || '',
    hasAttachments: r.hasPieceJointe === true || r.hasPieceJointe === 'true',
    raw: r,
  };
}

// Whether `row` (of a list read now) is `order`: the same number and, when both say it, the same id (1.64.1).
export const sameOrder = (row, order) => !!row && row.number === String(order?.number ?? '')
  && (!row.id || !order?.id || row.id === String(order.id));

const DATE_FIELDS = ['dateEngagement', 'dateRealisation', 'creationDate'];
const BOOL_FIELDS = ['isBloque', 'isSolde', 'isEmail', 'hasPieceJointe', 'hasTexte'];
const NUM_FIELDS = ['numeroEngagement', 'montantEngage', 'montantReception', 'montantFacture', 'montantHTDevise', 'numeroLot'];

// The list row as the Talentia list widget posts it to listaction.
export function rowForAction(raw, rowNumber = 1) {
  const out = { ...raw };
  for (const f of DATE_FIELDS) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(out[f] || '');
    if (m) out[f] = `${m[3]}-${m[2]}-${m[1]}`;
  }
  for (const f of BOOL_FIELDS) if (f in out) out[f] = out[f] === true || out[f] === 'true';
  for (const f of NUM_FIELDS) if (f in out && out[f] !== '' && out[f] != null) out[f] = Number(out[f]);
  out.dirty = false;
  out.rowNumber = rowNumber;
  out.uid = uuid();
  return out;
}

function sortKeys(obj) {
  return Object.fromEntries(Object.keys(obj).sort().map((k) => [k, obj[k]]));
}

const LOCAL = 'https://talentia.invalid';
const parseLocal = (path) => {
  try {
    const u = new URL(String(path), LOCAL);
    return u.origin === LOCAL ? u : null;
  } catch {
    return null;
  }
};
// Exactly these query parameters, each once, with these values (a function: a test of the value).
function sameQuery(u, expected) {
  const keys = [...u.searchParams.keys()];
  if (new Set(keys).size !== keys.length) return false;
  return keys.every((k) => Object.hasOwn(expected, k)) && Object.entries(expected).every(([k, v]) => {
    const got = u.searchParams.get(k);
    return typeof v === 'function' ? v(got) : got === String(v);
  });
}

export const viewPath = (id, sid) => `${PATHS.viewPo}?id=${encodeURIComponent(id)}&sessionId=${encodeURIComponent(sid)}&operation=view&INIT_ENG_TRAVAIL=INIT_ENG_TRAVAIL`;

// The read-only PO view among the actions Talentia offers for a list row: exactly the captured view page, for this PO
// (`id`) in this function session (`sid`), with operation=view. Anything else (receipt entry, other pages, other POs or
// sessions, other hosts, other parameters) is never followed; the path is then built by PO Boost, not taken as given.
export function viewActionPath(action, { id, sid }) {
  if (!action || typeof action.url !== 'string') return null;
  const u = parseLocal(action.url);
  if (!u || `${APP}${u.pathname}` !== PATHS.viewPo) return null;
  return sameQuery(u, { id: String(id), sessionId: String(sid), operation: 'view', INIT_ENG_TRAVAIL: 'INIT_ENG_TRAVAIL' }) ? viewPath(id, sid) : null;
}

// "Réception partielle" among the actions Talentia offers for a row of the receipts list: exactly the captured page, for
// this PO (`id`) in this function session (`sid`). Anything else (total receipt, receipt with blocking, its cancellation,
// other pages, POs, sessions or hosts) is never followed; the path is then built by PO Boost, not taken as given.
export const receiptPath = (id, sid) => `${PATHS.viewPo}?id=${encodeURIComponent(id)}&sessionId=${encodeURIComponent(sid)}&FROM_MENU_RECEPTION_PARTIELLE=true`;
export function receiptActionPath(action, { id, sid }) {
  if (!action || typeof action.url !== 'string') return null;
  const u = parseLocal(action.url);
  if (!u || `${APP}${u.pathname}` !== PATHS.viewPo) return null;
  return sameQuery(u, { id: String(id), sessionId: String(sid), FROM_MENU_RECEPTION_PARTIELLE: 'true' }) ? receiptPath(id, sid) : null;
}

// "Réception avec blocage" among the actions Talentia offers for a row of the receipts list (1.77, a final receipt):
// exactly the captured page, for this PO (`id`) in this function session (`sid`), without operation or push. It opens the
// partial receipt's own line-entry page (observed 2026-12-15); the PO then leaves the receipts list. Anything else is never
// followed; the path is then built by PO Boost, not taken as given.
export const finalReceiptPath = (id, sid) => `${PATHS.viewPo}?FROM_MENU_RECEPTION_BLOCAGE=true&id=${encodeURIComponent(id)}&sessionId=${encodeURIComponent(sid)}`;
export function finalReceiptActionPath(action, { id, sid }) {
  if (!action || typeof action.url !== 'string' || !id || !sid) return null;
  const u = parseLocal(action.url);
  if (!u || `${APP}${u.pathname}` !== PATHS.viewPo) return null;
  return sameQuery(u, { FROM_MENU_RECEPTION_BLOCAGE: 'true', id: String(id), sessionId: String(sid) }) ? finalReceiptPath(id, sid) : null;
}

// "Réception Annulation" among the actions Talentia offers for a row of the receipts list: exactly the captured request,
// for this PO (`id`) in this function session (`sid`), with push=true. Anything else is never followed; the path is then
// built by PO Boost, not taken as given.
export const cancelPath = (id, sid) => `${PATHS.receiptCancel}?id=${encodeURIComponent(id)}&sessionId=${encodeURIComponent(sid)}&push=true`;
export function cancelActionPath(action, { id, sid }) {
  if (!action || typeof action.url !== 'string') return null;
  const u = parseLocal(action.url);
  if (!u || `${APP}${u.pathname}` !== PATHS.receiptCancel) return null;
  return sameQuery(u, { id: String(id), sessionId: String(sid), push: 'true' }) ? cancelPath(id, sid) : null;
}

// "Solder" among the actions Talentia offers for a row of the PO management list's "Tous" (1.72): exactly the captured
// request, for this PO (`id`) in this function session (`sid`), with push=true. Anything else (another page, PO, session
// or host, another parameter) is never followed; the path is then built by PO Boost, not taken as given.
export const solderPath = (id, sid) => `${PATHS.solder}?id=${encodeURIComponent(id)}&sessionId=${encodeURIComponent(sid)}&push=true`;
export function solderActionPath(action, { id, sid }) {
  if (!action || typeof action.url !== 'string' || !id || !sid) return null;
  const u = parseLocal(action.url);
  if (!u || `${APP}${u.pathname}` !== PATHS.solder) return null;
  return sameQuery(u, { id: String(id), sessionId: String(sid), push: 'true' }) ? solderPath(id, sid) : null;
}

// "Réception totale" among the actions Talentia offers for a row of the receipts list (1.77): exactly the captured page,
// for this PO (`id`) in this function session (`sid`), with operation=create and push=true. Anything else (the partial
// receipt, one with blocking, other pages, POs, sessions or hosts) is never followed; the path is then built by PO Boost,
// not taken as given.
export const totalReceiptPath = (id, sid) => `${PATHS.viewPo}?FROM_MENU_RECEPTION_TOTALE=true&id=${encodeURIComponent(id)}&sessionId=${encodeURIComponent(sid)}&operation=create&push=true`;
export function totalReceiptActionPath(action, { id, sid }) {
  if (!action || typeof action.url !== 'string' || !id || !sid) return null;
  const u = parseLocal(action.url);
  if (!u || `${APP}${u.pathname}` !== PATHS.viewPo) return null;
  return sameQuery(u, { FROM_MENU_RECEPTION_TOTALE: 'true', id: String(id), sessionId: String(sid), operation: 'create', push: 'true' }) ? totalReceiptPath(id, sid) : null;
}

// "Révision" among the actions Talentia offers for a row of the receipts list: exactly the captured page, for this PO
// (`id`) in this function session (`sid`), with push=true. Anything else is never followed; the path is then built by
// PO Boost, not taken as given.
export const revisionPath = (id, sid) => `${PATHS.revision}?id=${encodeURIComponent(id)}&sessionId=${encodeURIComponent(sid)}&push=true`;
export function revisionActionPath(action, { id, sid }) {
  if (!action || typeof action.url !== 'string') return null;
  const u = parseLocal(action.url);
  if (!u || `${APP}${u.pathname}` !== PATHS.revision) return null;
  return sameQuery(u, { id: String(id), sessionId: String(sid), push: 'true' }) ? revisionPath(id, sid) : null;
}

// "Pièces jointes" among the actions Talentia offers for an invoice of a PO's history: exactly the captured page, for
// this accounting document (`piece`) in this function session (`sid`). Anything else (its view, its texts, "Supprimer",
// other documents, sessions or hosts) is never followed; the path is then built by PO Boost, not taken as given.
export const pieceAttachmentsPath = (piece, sid) => `${PATHS.pieceAttachmentsPage}?entityName=${INVOICE_ENTITY}&id=${encodeURIComponent(piece)}&sessionId=${encodeURIComponent(sid)}&TEMP_ATTACHMENT=false&push=true`;
export function pieceAttachmentsActionPath(action, { piece, sid }) {
  if (!action || typeof action.url !== 'string') return null;
  const u = parseLocal(action.url);
  if (!u || `${APP}${u.pathname}` !== PATHS.pieceAttachmentsPage) return null;
  return sameQuery(u, { entityName: INVOICE_ENTITY, id: String(piece), sessionId: String(sid), TEMP_ATTACHMENT: 'false', push: 'true' }) ? pieceAttachmentsPath(piece, sid) : null;
}

// A row of a PO's history as Talentia's list posts it to its row menu (captured: its day as dd-mm-yyyy, its links to
// other rows emptied, `display` a string, the keys in order).
export function revisionRowForAction(row, rowNumber) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(row.date ?? ''));
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return sortKeys({
    active: row.active === true || row.active === 'true', date: m ? `${m[3]}-${m[2]}-${m[1]}` : '', dirty: false, display: String(row.display ?? ''),
    id: String(row.id ?? ''), idPiece: String(row.idPiece ?? ''), identifier: String(row.identifier ?? ''), level: num(row.level),
    montant1: num(row.montant1), montant2: num(row.montant2), montant3: num(row.montant3), nature: row.nature ?? '', nextItemRevisions: '',
    niveau: String(row.niveau ?? ''), pieceJointe: row.pieceJointe === true || row.pieceJointe === 'true', prevItemRevisions: '', rowNumber,
    solde: row.solde === true || row.solde === 'true', texte: row.texte === true || row.texte === 'true', uid: uuid(),
  });
}

// The view's "Pièces jointes" page for this PO (`id`) in this session (`sid`), as captured
// (?entityName=EngEngagementEnteteTravail&id=…&sessionId=…&TEMP_ATTACHMENT=false&push=true), else null.
export function attachmentsPagePath(found, { id, sid }) {
  const u = found ? parseLocal(found) : null;
  if (!u || u.pathname !== PATHS.attachmentsPage) return null;
  const ok = sameQuery(u, { entityName: 'EngEngagementEnteteTravail', id: String(id), sessionId: String(sid), TEMP_ATTACHMENT: 'false', push: 'true' })
    || sameQuery(u, { entityName: 'EngEngagementEnteteTravail', id: String(id), sessionId: String(sid), TEMP_ATTACHMENT: 'false' });
  return ok ? `${PATHS.attachmentsPage}?entityName=EngEngagementEnteteTravail&id=${encodeURIComponent(id)}&sessionId=${encodeURIComponent(sid)}&TEMP_ATTACHMENT=false&push=true` : null;
}

// Where files go: a PO header (the captured entity), never anything else.
export const ATTACHMENT_ENTITY = 'EngEngagementEntete';

// "Textes" among the actions Talentia offers for a row of the receipts list: exactly the captured page, for this PO
// header (`id`) in this function session (`sid`). Anything else (the working copy's texts, other entities, POs, sessions
// or hosts) is never followed; the path is then built by PO Boost, not taken as given.
export const textsPath = (id, sid) => `${PATHS.textsPage}?entityName=${ATTACHMENT_ENTITY}&id=${encodeURIComponent(id)}&sessionId=${encodeURIComponent(sid)}&TEMP_ATTACHMENT=false&push=true`;
export function textsActionPath(action, { id, sid }) {
  if (!action || typeof action.url !== 'string') return null;
  const u = parseLocal(action.url);
  if (!u || `${APP}${u.pathname}` !== PATHS.textsPage) return null;
  const query = { entityName: ATTACHMENT_ENTITY, id: String(id), sessionId: String(sid), TEMP_ATTACHMENT: 'false' };
  return sameQuery(u, { ...query, push: 'true' }) || sameQuery(u, query) ? textsPath(id, sid) : null;
}
// The view's "Textes" (its working copy's, observed 2026-12-04): where Talentia moves a PO's texts once its view is opened.
// Exactly the captured button, for this PO (`id`) in this function session (`sid`); anything else is never followed.
export const TEXTS_COPY_ENTITY = 'EngEngagementEnteteTravail';
export const copyTextsPath = (id, sid) => `${PATHS.textsPage}?entityName=${TEXTS_COPY_ENTITY}&id=${encodeURIComponent(id)}&sessionId=${encodeURIComponent(sid)}&TEMP_ATTACHMENT=false&push=true`;
export function copyTextsPagePath(found, { id, sid }) {
  const u = found ? parseLocal(found) : null;
  if (!u || u.pathname !== PATHS.textsPage) return null;
  return sameQuery(u, { entityName: TEXTS_COPY_ENTITY, id: String(id), sessionId: String(sid), TEMP_ATTACHMENT: 'false', push: 'true' }) ? copyTextsPath(id, sid) : null;
}
export const TEXT_COLLECTION = 'LIST_TEXT_ATTACHMENTS';
const TEXT_COLUMNS = ['entityType', 'headers', 'name', 'textAttachmentType', 'textAttachmentStatus', 'dateDebut', 'dateFin', 'textAttachment'];
// A PO's texts are read 25 at a time, as Talentia's page does: at most 250.
const TEXT_PAGES = 10;
const TEXT_PAGE_SIZE = 25;
// The form's lists of types and statuses, as its combos ask for them (captured bodies).
const TEXT_CHOICES = Object.freeze({
  type: { reference: 'textAttachmentType', lineSelection: 'textAttachmentType_content.textAttachmentType:textAttachmentType', headingBundle: 'dashboard', columns: 'textAttachmentType:70,', maxElements: 10, entityProperty: 'textAttachmentType', postOnSelect: false, bundle: 'dashboard', collectionName: 'types' },
  status: { reference: 'textAttachmentStatus', lineSelection: 'textAttachmentStatus_content.textAttachmentStatus:textAttachmentStatus', headingBundle: 'dashboard', columns: 'textAttachmentStatus:70,', maxElements: 10, entityProperty: 'textAttachmentStatus', postOnSelect: false, bundle: 'dashboard', collectionName: 'statut' },
});
// Talentia's page of a PO's texts, and its form, as captured (their `_currentPath`).
const isTextsPage = (html) => /path=manageTextAttachment\/entity\b/.test(String(html || ''));
const textFormPath = (html) => (/path=manageTextAttachment\/(addTextAttachment|update)\b/.exec(String(html || '')) || [])[1] || null;

export class EngdeSession {
  // `html`: the function's criteria page as it opened (its pickers: the user lookup, lib/talentia/users.js, 1.66).
  constructor(client, { sid, csrf, html = '' }, fn = 'ENGDE') {
    this.criteriaHtml = html;
    this.client = client;
    this.http = client.http;
    this.fn = fn;
    this.sid = sid;
    this.csrf = csrf;
    this.page = 'function';
    this.headerForm = null;
    this.lineForm = null;
    this.defaults = null;
  }

  static async open(client, fn = 'ENGDE') {
    if (!PO_FUNCTIONS[fn]) throw new Error(`Unsupported Talentia function ${fn}`);
    return new EngdeSession(client, await client.openFunction(fn), fn);
  }

  absorb(html, page) {
    const token = P.extractCsrf(html);
    if (token) this.csrf = token;
    if (page) this.page = page;
  }

  ajax(path, opts) {
    return this.http.request(path, { ...opts, ajax: true, csrf: this.csrf });
  }

  check(res, label) {
    const err = P.errorPageOf(res);
    if (res.status >= 400 || err) {
      const code = err?.code || res.status;
      const kind = code === 403 ? ErrorKind.FORBIDDEN : ErrorKind.SERVER;
      // A refused request rotates the CSRF token: keep the new one if the error page has it.
      this.absorb(res.text);
      const summary = `Talentia refused "${label}" (HTTP ${code})`;
      throw new TalentiaError(kind, `${summary}${err?.message ? ': ' + err.message : ''}`, {
        status: code, label, retryable: kind === ErrorKind.SERVER, summary, detail: err?.message || '', i18n: { key: 'err.refused', params: { label, code } },
      });
    }
  }

  // The companies Talentia's criteria page offers the user (1.71, its first company field's list: [{ code, name }]); null
  // when the page offers none (read from the page this window opened, before a list is chosen).
  async companyChoices() {
    const base = P.extractDropdownPayloads(this.criteriaHtml).find((d) => d.reference === 'fkSociete1');
    if (!base) return null;
    const body = P.buildDropdownRequest(base, {});
    const res = await this.ajax(PATHS.dropdowns, { method: 'POST', query: { sessionId: this.sid }, json: body, accept: 'json', label: 'list companies', timeoutMs: 30000 });
    this.check(res, 'list companies');
    return companyChoicesOf(parseJsonOrThrow(res, 'list companies'));
  }

  // Talentia's list chosen for one company or up to five at once (1.71: its five company fields; the rows say their
  // company).
  async selectCompany(company) {
    const companies = (Array.isArray(company) ? company : [company]).map((c) => String(c ?? '').trim()).filter(Boolean).slice(0, 5);
    const named = companies.join(', ');
    // No window being opened while its list is chosen (1.68, lib/talentia/windows.js), and since when: listAllOrders
    // reads it again when one was opened before it ends.
    await windowsIdle();
    this.criteriaSeq = openings();
    const sid = this.sid;
    const fn = this.fn;
    const conf = PO_FUNCTIONS[fn];
    const currentPath = `${E}/control.action?path=${conf.criteriaPage}&init=true&push=true&sessionId=${sid}`;
    const current = [['_currentTransaction', fn], ['_currentSessionId', sid], ['_currentOption', fn], ['_currentPath', currentPath]];
    const pair = (name) => [[`${name}_input`, ''], [name, '']];
    const form = [
      ['validate', 'Valider'], ['sessionId', sid], ['CSRFTOKEN', this.csrf], ['__formJveName', 'engCriteresSelectionForm'],
      ...current, ...current,
      ['fkCodeFonction', fn], ['explicitInjectionID', ''], ['beanName', ''], ['selectionName', ''],
      ['saveAsScenarioCommand', '0'], ['selectAsScenarioEvent', '0'], ['isScenarioSelected', ''], ['autoSave', '0'], ['savingTest', '0'],
      ['scenarioId_input', ''], ['scenarioId', ''],
      ...[1, 2, 3, 4, 5].flatMap((i) => [[`fkSociete${i}_input`, companies[i - 1] || ''], [`fkSociete${i}`, companies[i - 1] || '']]),
      ...[1, 2, 3, 4, 5].flatMap((i) => [[`fkEtablissementHiddenField${i}`, ''], ...pair(`fkEtablissement${i}`)]),
      ...pair('fkTypeTiersDebut'), ...pair('fkTypeTiersFin'),
      ...['fkTiers', 'fkResponsable', 'fkService', 'fkAxeAnalytique', 'fkDemandeur', 'fkDateEngagement', 'fkNature', 'fkNumeroEngagement']
        .flatMap((f) => [[`${f}Debut`, ''], [`${f}Fin`, '']]),
    ];
    const res = await this.http.request(conf.criteria, { method: 'POST', query: { method: 'defaultAction', sessionId: sid }, form, label: `select company (${fn})`, timeoutMs: LIST_TIMEOUT_MS });
    this.check(res, 'select company');
    this.absorb(res.text, 'list');
    // The list a window shows stays its own (observed 2026-11-30); whether "Valider" goes back to the usual one is not
    // known: its page's buttons say (1.65).
    this.listMode = fn === 'ENRDE' ? listModeOf(res.text) : null;
    const alerts = P.extractAlerts(res.text);
    if (alerts.length) throw new TalentiaError(ErrorKind.VALIDATION, alerts.join(' • '), { field: 'company', outcome: 'rejected' });
    // Without the list grid the selection was not applied, and the list would come back empty instead of failing.
    if (!res.text.includes('engEngagementEnteteValue')) {
      throw new TalentiaError(ErrorKind.PROTOCOL, `Talentia did not open the purchase order list for company ${named}.`, { i18n: { key: 'err.noList', params: { company: named } } });
    }
    this.company = companies.length > 1 ? companies : companies[0];
  }

  // The list of `companies` (1.71): chosen and read five companies at a time (`prepare(session)` then shows the list
  // wanted), merged, each PO once (its company and id). A company Talentia refuses (its criteria said so) is read alone
  // and left out (`refused`, the list then said read in part); every one refused: that refusal is thrown.
  // `perCompany` (1.79, Talentia's full list): one company per selection, in turn, each read until Talentia's total; one
  // failing (other than a sign-out) is said (`parts`) and the others read on; every one failing: its error is thrown.
  // `held`: as in listAllOrders; without it, who is signed in is asked once, after the last batch.
  // `parts` (1.79): each read's companies, Talentia's total, the rows read, whether in full, and why not (`reason`: 'cap',
  // 'race', 'short', 'failed', 'refused'; `error` for a failure). `onProgress({ companies, read, total })` as pages come.
  async listCompanies(companies, prepare = null, { perCompany = false, onProgress = null, held = null, ...options } = {}) {
    const reads = held || { unverified: false };
    const orders = [];
    const seen = new Set();
    const refused = [];
    const parts = [];
    let total = 0;
    let complete = true;
    let lastError = null;
    const read = async (batch) => {
      await this.selectCompany(batch);
      if (prepare) await prepare(this);
      const got = await this.listAllOrders({ ...options, held: reads, onPage: onProgress ? (p) => onProgress({ companies: batch, ...p }) : null });
      total += got.total;
      complete &&= got.complete;
      parts.push({ companies: [...batch], total: got.total, read: got.orders.length, complete: got.complete, reason: got.complete ? null : got.reason || 'short' });
      for (const o of got.orders) {
        const key = `${o.company}|${o.id || `#${o.number}`}`;
        if (seen.has(key)) continue;
        seen.add(key);
        orders.push(o);
      }
    };
    const refusal = (err) => err instanceof TalentiaError && err.kind === ErrorKind.VALIDATION && err.field === 'company';
    const signedOut = (err) => err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT;
    const batches = perCompany ? [...new Set(companies.map((c) => String(c ?? '').trim()).filter(Boolean))].map((c) => [c]) : companyBatches(companies);
    const failed = [];
    for (const batch of batches) {
      try {
        await read(batch);
      } catch (err) {
        if (perCompany && !refusal(err) && !signedOut(err)) {
          // One company failing does not cut the others (1.79): tried once more, then said, and the others read on.
          try {
            await read(batch);
            continue;
          } catch (again) {
            if (signedOut(again)) throw again;
          }
          lastError = err;
          failed.push(batch[0]);
          complete = false;
          parts.push({ companies: [...batch], total: null, read: 0, complete: false, reason: 'failed', error: err?.message || String(err) });
          continue;
        }
        if (!refusal(err)) throw err;
        lastError = err;
        if (batch.length === 1) {
          refused.push(batch[0]);
          continue;
        }
        for (const one of batch) {
          try {
            await read([one]);
          } catch (e) {
            if (!refusal(e)) throw e;
            lastError = e;
            refused.push(one);
          }
        }
      }
    }
    for (const c of refused) parts.push({ companies: [c], total: null, read: 0, complete: false, reason: 'refused' });
    const all = batches.flat();
    if (all.length && refused.length + failed.length === all.length) throw lastError;
    if (!held && reads.unverified) await this.client.confirmRows?.();
    return { orders, total, complete: complete && !refused.length, refused, failed, parts };
  }

  // All of the user's POs: pages until `total` (Talentia may also ignore paging and send everything). A window opened
  // since its list was chosen (selectCompany) can make Talentia answer it empty (1.68, lib/talentia/windows.js): the list
  // is then chosen again and read again, up to LIST_TRIES times; still not read clean, it is said read in part
  // (`complete` false: no PO taken for one no longer listed). `verify` false: as it comes (a keep-alive, its rows unused).
  // Every PO row Talentia lists comes through here. An answer that could not be told whose (no session digest, 1.101.1):
  // Talentia is asked who is signed in before the rows are returned. `held` ({ unverified }): lists read together, the
  // reader asking once for all of them (TalentiaService.readTogether).
  async listAllOrders({ pageSize = null, maxRows = LIST_MAX_ROWS, verify = true, onPage = null, held = null } = {}) {
    const unverified = this.client.unverified;
    let read;
    for (let attempt = 1; ; attempt++) {
      read = await this.readListPages({ pageSize, maxRows, onPage });
      if (!verify || this.criteriaSeq == null || openings() === this.criteriaSeq) break;
      if (attempt >= LIST_TRIES || !this.company) {
        read = { ...read, complete: false, reason: 'race' };
        break;
      }
      await this.chooseListAgain();
    }
    if (verify && this.client.unverified !== unverified) {
      if (held) held.unverified = true;
      else await this.client.confirmRows?.();
    }
    return read;
  }

  // The list this window showed chosen again: its company, then the list asked for (showList / showUsualList).
  async chooseListAgain() {
    const wanted = this.wantedList;
    await this.selectCompany(this.company);
    if (wanted === 'usual') await this.showUsualList();
    else if (wanted === 'all' && this.fn === 'ENGDE') await this.showAllEntry();
    else if (wanted && wanted !== this.listMode) await this.showList(wanted);
  }

  // A list's pages until Talentia's total (1.79: no fixed number of pages; at most `maxRows`). `pageSize` null: the size
  // learned (LIST_PAGE_SIZE, else LIST_PAGE_FALLBACK once Talentia capped a page); given, as asked. Returns { orders,
  // total, complete, pageSize, reason ('cap' at maxRows, 'short' when Talentia stopped giving rows; null in full) }.
  async readListPages({ pageSize = null, maxRows = LIST_MAX_ROWS, onPage = null } = {}) {
    const size = pageSize || listPageSize;
    const probe = !pageSize && size > LIST_PAGE_FALLBACK;
    const got = await this.readListPagesOf(size, maxRows, onPage, probe);
    // A first page capped by Talentia (fewer rows than asked while it has more): the list read again at the usual size.
    if (probe && got.capped) {
      listPageSize = LIST_PAGE_FALLBACK;
      return this.readListPagesOf(LIST_PAGE_FALLBACK, maxRows, onPage);
    }
    return got;
  }

  async readListPagesOf(pageSize, maxRows, onPage, probe = false) {
    const orders = [];
    const seen = new Set();
    let total = 0;
    const maxPages = Math.max(1, Math.ceil(maxRows / pageSize));
    for (let page = 1; page <= maxPages; page++) {
      const body = {
        componentId: 'engEngagementEnteteValue', sessionId: this.sid, sessionList: true, collectionName: LIST_COLLECTION,
        filterable: 'true', isort: [{ dir: 'asc', field: 'fkSociete' }], formatters: [], take: String(pageSize), skip: (page - 1) * pageSize,
        page, pageSize: String(pageSize), defaultLoading: 'ALL', visibleColumns: PO_FUNCTIONS[this.fn].visibleColumns,
      };
      const res = await this.ajax(PATHS.listView, { method: 'POST', query: { sessionId: this.sid }, json: body, accept: 'tsweList', label: `list POs (${this.fn})`, timeoutMs: LIST_TIMEOUT_MS });
      this.check(res, 'list POs');
      let list;
      try { list = P.parseTsweJson(res.text); } catch { list = parseJsonOrThrow(res, 'list POs'); }
      // A list answer without its total (or, for a total, its rows) is not understood (1.64.4): never taken for a complete
      // empty list, where a PO missing would pass for one no longer listed.
      const said = list?.total;
      total = typeof said === 'number' || (typeof said === 'string' && /^\d+$/.test(said)) ? Number(said) : NaN;
      if (!Number.isInteger(total) || total < 0 || (total > 0 && !Array.isArray(list?.data?.rows))) {
        throw new TalentiaError(ErrorKind.PROTOCOL, `Unexpected answer from Talentia (list POs, HTTP ${res.status})`, { status: res.status, label: 'list POs', i18n: { key: 'err.unexpected', params: { label: 'list POs', code: res.status } } });
      }
      const rows = P.tsweListRows(list);
      // Talentia capping the page asked (1.79): fewer rows than asked on the first page while it has more.
      if (probe && page === 1 && rows.length > 0 && rows.length < Math.min(pageSize, total)) return { orders: [], total, complete: false, pageSize, reason: 'short', capped: true };
      let added = 0;
      for (const o of rows.map(normalizeOrderRow)) {
        const key = `${o.company}|${o.id || `#${o.number}`}`;
        if (seen.has(key)) continue;
        seen.add(key);
        orders.push(o);
        added++;
        if (orders.length >= maxRows) break;
      }
      onPage?.({ read: orders.length, total });
      if (!added || orders.length >= total || orders.length >= maxRows) break;
    }
    const complete = orders.length >= total;
    return { orders, total, complete, pageSize, reason: complete ? null : orders.length >= maxRows ? 'cap' : 'short' };
  }

  async listOrders(options) {
    return (await this.listAllOrders(options)).orders;
  }

  async openCreateForm() {
    const res = await this.http.request(PATHS.control, {
      query: { path: 'engEngagementEntete/create', init: 'true', sessionId: this.sid, push: 'true' }, label: 'open new PO form',
    });
    this.check(res, 'open new PO form');
    this.absorb(res.text, 'create');
    this.headerForm = { consultations: P.extractConsultationPayloads(res.text), dropdowns: P.extractDropdownPayloads(res.text) };
    if (!this.findConsultation(this.headerForm, 'fkFournisseur') || !this.findConsultation(this.headerForm, 'fkCodeService')) {
      throw new TalentiaError(ErrorKind.PROTOCOL, 'The Talentia "new purchase order" form has changed and is not recognized.', { i18n: { key: 'err.formChanged' } });
    }
    const xml = await this.ajax(PATHS.onLoad, { method: 'POST', query: { sessionId: this.sid }, form: [['codeAdresseValue', '']], accept: 'xml', label: 'new PO defaults' });
    this.check(xml, 'new PO defaults');
    this.defaults = P.parseAjaxResponse(xml.text).values;
    return this.defaults;
  }

  findConsultation(form, property) {
    const all = (form?.consultations || []).filter((c) => c.property === property);
    if (property === 'fkCodeService') return all.find((c) => c.collection === 'services') || all[0];
    return all[0];
  }

  async consult(form, property, search, { params = {}, dateIso, cancellable = true, pageSize = 30, page = 0 } = {}) {
    const base = this.findConsultation(form, property);
    if (!base) throw new TalentiaError(ErrorKind.PROTOCOL, `Talentia offers no lookup for ${property} on this page.`, { i18n: { key: 'err.noLookup', params: { property } } });
    const body = JSON.parse(JSON.stringify(base));
    body.page = page;
    body.pageSize = pageSize;
    body.search = search ?? '';
    body.cancellable = cancellable;
    // The Talentia widget sends "<function>_<property>_<entity>", e.g. ENGDE_fkFournisseur_Tiers.
    body.criteriaKey = `${base.function}_${base.property}_${base.entity?.value ?? null}`;
    // Date parameters mirror the form's PO date. Talentia answers HTTP 500 when they are empty (observed for suppliers).
    const date = dateIso || frToIso(this.defaults?.dateEngagement || this.viewDate) || todayIso();
    const fill = (p) => {
      if (!p || p.type !== 'dom') return;
      if (p.name in params) p.value = params[p.name] ?? '';
      else if (/^date/i.test(p.name || '')) p.value = date;
      else if (p.value == null) p.value = '';
    };
    (body.parameters || []).forEach(fill);
    fill(body.dateDebut);
    fill(body.dateFin);
    (body.allParameters || []).forEach(fill);
    const res = await this.ajax(PATHS.consultation, { method: 'POST', query: { sessionId: this.sid }, json: body, accept: 'json', label: `lookup ${property}` });
    this.check(res, `lookup ${property}`);
    const data = parseJsonOrThrow(res, `lookup ${property}`);
    return { total: Number(data.total || 0), rows: Array.isArray(data.rows) ? data.rows : [] };
  }

  async dropdown(form, reference, values = {}) {
    const base = (form?.dropdowns || []).find((d) => d.reference === reference);
    if (!base) throw new TalentiaError(ErrorKind.PROTOCOL, `Talentia offers no list for ${reference} on this page.`, { i18n: { key: 'err.noDropdown', params: { reference } } });
    const body = P.buildDropdownRequest(base, values);
    const res = await this.ajax(PATHS.dropdowns, { method: 'POST', query: { sessionId: this.sid }, json: body, accept: 'json', label: `list ${reference}` });
    this.check(res, `list ${reference}`);
    const data = parseJsonOrThrow(res, `list ${reference}`);
    return Array.isArray(data.data) ? data.data : [];
  }

  // *.jsp callbacks act on the form of the function session named by ?sessionId= (HTTP 500 without it).
  async callback(path, entries, label) {
    const res = await this.ajax(path, { method: 'POST', query: { sessionId: this.sid }, form: entries, accept: 'xml', label });
    this.check(res, label);
    return P.parseAjaxResponse(res.text).values;
  }

  departmentChanged(requester, department) {
    return this.callback(PATHS.onService, [['fkDemandeurValue', requester], ['fkCodeServiceValue', department]], 'department details');
  }

  natureChanged(nature) {
    return this.callback(PATHS.onNature, [['fkNatureValue', nature]], 'nature details');
  }

  supplierChanged(supplier, supplierType = '') {
    return this.callback(PATHS.onSupplier, [['fkFournisseurValue', supplier], ['fkTypeTiersValue', supplierType]], 'supplier details');
  }

  // WRITE. Returns { poNumber } or throws TalentiaError with `outcome` 'rejected' (Talentia refused the
  // header form, nothing created) or 'unknown' (a PO may exist; `poNumber` is set when the page showed one).
  async createHeader(entries) {
    const res = await this.http.request(PATHS.createHeader, { method: 'POST', query: { sessionId: this.sid }, form: entries, label: 'create PO header', timeoutMs: 120000, write: true });
    const poNumber = P.extractPoNumber(res.text);
    if (res.status === 200 && poNumber && /name="validEng"/.test(res.text)) {
      this.absorb(res.text, 'lines');
      this.lineForm = { consultations: P.extractConsultationPayloads(res.text), dropdowns: P.extractDropdownPayloads(res.text) };
      return { poNumber };
    }
    this.absorb(res.text);
    const alerts = P.extractAlerts(res.text);
    const err = P.errorPageOf(res);
    const headerFormAgain = /engEngagementEnteteIdentificationForm/.test(res.text) && !P.isLinesEntryPage(res.text);
    const rejected = res.status === 200 && !poNumber && headerFormAgain && alerts.length > 0;
    const detail = alerts.length ? alerts.join(' • ') : err?.message || '';
    throw new TalentiaError(rejected ? ErrorKind.VALIDATION : ErrorKind.SERVER,
      rejected ? detail : `Talentia did not confirm the PO header (HTTP ${err?.code || res.status})${poNumber ? `, PO ${poNumber} may exist` : ''}${detail ? ': ' + detail : ''}.`,
      {
        alerts, status: res.status, outcome: rejected ? 'rejected' : 'unknown', poNumber: poNumber || null,
        // Refused: Talentia's own words. Otherwise what is known, said in the user's language (with Talentia's detail).
        ...(rejected ? {} : { detail, i18n: { key: poNumber ? 'err.headerUnconfirmedPo' : 'err.headerUnconfirmed', params: { code: err?.code || res.status, po: poNumber || '' } } }),
      });
  }

  async readLines() {
    const body = { collectionName: LINES_COLLECTION, filterable: 'false', isort: [], page: 1, pageSize: 5000, session: this.sid, skip: 0, take: 5000 };
    const res = await this.ajax(PATHS.linesRead, { method: 'POST', query: { sessionId: this.sid }, json: body, accept: 'tsweJson', label: 'read PO lines' });
    this.check(res, 'read PO lines');
    let grid;
    try { grid = P.parseTsweJson(res.text); } catch { throw new TalentiaError(ErrorKind.PROTOCOL, 'Unreadable PO lines from Talentia.', { i18n: { key: 'err.linesUnreadable' } }); }
    // Each row's accesses follow these columns (a receipt reads which cells it may enter there).
    this.lastEditable = Array.isArray(grid?.data?.editableColumns) ? grid.data.editableColumns : [];
    return P.gridRows(grid);
  }

  async lineUpdates(operations, label) {
    const res = await this.ajax(PATHS.linesUpdates, {
      method: 'POST', query: { __lookup2: 'true', sessionId: this.sid }, json: { collectionName: LINES_COLLECTION, operations }, accept: 'json', label, write: true,
    });
    this.check(res, label);
    const data = parseJsonOrThrow(res, label);
    // Rows report status "error" while required fields are still empty (e.g. "Le montant est
    // obligatoire"); only the complete row is checked, by the caller.
    return Array.isArray(data.updates) ? data.updates : [];
  }

  // The grid's own fields: the new-PO grid (table.action), or the receipt grid (tableENRDE.action, observed).
  lineMeta(rowIndex = 0, { receipt = false } = {}) {
    const action = receipt ? PATHS.receiptTable : PATHS.tableAction;
    return {
      __ajaxSubmitMethod: 'true', __collectionName: LINES_COLLECTION, __controlPath: action,
      __formAction: `${action}?sessionId=${this.sid}`, __formName: 'engEngagementLigneTravailForm',
      __itemClass: 'com.lswe.engagement.enggestion.dataobject.EngEngagementLigneTravail',
      __modulePrefix: '/engagement/enggestion', __redirect: 'true', __rowIndex: rowIndex,
      __tableAction: receipt ? '/engEngagementLigne/tableENRDE' : '/engEngagementLigne/table', __tableName: 'c_table',
    };
  }

  changeOp(field, ajaxUrl, extra = {}, format = '', rowIndex = 0) {
    return { type: 'change', params: sortKeys({ ...this.lineMeta(rowIndex), __action: 'change', __ajaxUrl: ajaxUrl, __fieldFormat: format, __fieldName: field, ...extra }) };
  }

  updateOp(row, { action = 'update', uid, final = false, rowIndex = 0 } = {}) {
    const params = {
      ...this.lineMeta(rowIndex), __action: 'update', action,
      dateExclusion: '', dateRealisation: row.dateRealisation || '', exclusionCommentaire: '',
      fkArticle: row.fkArticle || '', fkAxe0: row.fkAxe0 || '', fkAxe1: row.fkAxe1 || '', fkAxe2: row.fkAxe2 || '', fkAxe3: row.fkAxe3 || '',
      fkCategorie: row.fkCategorie || '', fkCodeTVA: row.fkCodeTVA || '', fkCompte: row.fkCompte || '', fkFamille: row.fkFamille || '',
      fkMotifExclusion: '', fkRubrique: row.fkRubrique || '', fkSens: row.fkSens ?? 1, fkUniteOeuvre: row.fkUniteOeuvre || '',
      id: null, idTemp: row.idTemp, libelle: row.libelle || '', libelleCreditDebit: row.libelleCreditDebit || '', libelleMotifExclusion: '',
      montantHT: fmtMoney(row.montantHT), montantReceptionne: fmtMoney(0), montantSolde: fmtMoney(0),
      oldMontantHT: 0, oldPrixUnitaire: 0, oldQuantite: 0,
      prixUnitaire: fmtMoney(row.prixUnitaire), quantite: fmtQty(row.quantite),
      quantiteReceptionne: fmtQty(0), quantiteSolde: fmtQty(0),
      referenceExterne: row.referenceExterne || '', texteLigne: '',
    };
    if (!final) Object.assign(params, { _defaultId: '', dirty: true, idField: 'id', uid });
    return { type: 'update', params: sortKeys(params) };
  }

  // A grid toolbar action on a row, sent like tsweKendoTable does: the row's values plus __action (Inferred, not captured).
  actionOp(name, row, { rowIndex, uid }) {
    const { params } = this.updateOp(row, { uid, rowIndex });
    return { type: 'action', params: sortKeys({ ...params, __action: name }) };
  }

  // The next request the lines grid answers (`redirect`, `redirectParam`): only table.action of this function session,
  // with exactly the page form's fields and the action's own (`extra`), each with the value PO Boost expects. Anything else
  // throws before any request. The request is then built from PO Boost's values, as the page posts it: the form's own
  // fields, then the continuation's (the same four again, as captured). `redirectParam` null: a plain GET.
  // `table`: the grid's page (table.action, or tableENRDE.action for a receipt).
  continuation(redirect, redirectParam, extra = {}, table = PATHS.tableAction) {
    const u = typeof redirect === 'string' ? parseLocal(/^https?:|^\//.test(redirect) ? redirect : `${E}/${redirect.replace(/^\.\//, '')}`) : null;
    const pathOk = !!u && u.pathname === table && sameQuery(u, { sessionId: String(this.sid) });
    const expected = { sessionId: String(this.sid), __formName: 'submitForm', CSRFTOKEN: String(this.csrf), __formJveName: 'engEngagementLigneTravailForm', ...extra };
    const params = redirectParam && typeof redirectParam === 'object' && !Array.isArray(redirectParam) ? redirectParam : null;
    const paramsOk = redirectParam == null || (!!params && Object.keys(params).length === Object.keys(expected).length
      && Object.entries(expected).every(([k, v]) => Object.hasOwn(params, k) && String(params[k]) === v));
    if (!pathOk || !paramsOk) {
      throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia asked for a request PO Boost does not make.', { i18n: { key: 'err.continuation' } });
    }
    const path = `${table}?sessionId=${encodeURIComponent(this.sid)}`;
    if (redirectParam == null) return { path, form: null };
    const fields = Object.entries(expected);
    return { path, form: [...fields.slice(0, 4), ...fields] };
  }

  // Follows a continuation answered by the lines grid, like the browser (see continuation()).
  async followRedirect(redirect, redirectParam, { label, timeoutMs, extra } = {}) {
    const { path, form } = this.continuation(redirect, redirectParam, extra);
    if (!form) return this.http.request(path, { label, timeoutMs });
    return this.http.request(path, { method: 'POST', form, label, timeoutMs, write: true });
  }

  // Adds a line after `rowIndex` with the grid's "Ajouter" action (create_with_default): Talentia answers a redirect
  // that reloads the lines page (Inferred from tsweKendoTable.js). Returns the rows read afterward.
  async addLine(row, { rowIndex, uid }) {
    const label = `add line ${rowIndex + 2}`;
    const updates = await this.lineUpdates([this.actionOp('create_with_default', row, { rowIndex, uid })], label);
    const next = updates.find((u) => u && u.redirect);
    if (next) {
      const res = await this.followRedirect(next.redirect, next.redirectParam, {
        label, timeoutMs: 120000, extra: { __action: 'create_with_default', __rowIndex: String(rowIndex) },
      });
      this.check(res, label);
      this.absorb(res.text, 'lines');
      const consultations = P.extractConsultationPayloads(res.text);
      if (consultations.length) this.lineForm = { consultations, dropdowns: P.extractDropdownPayloads(res.text) };
    }
    return this.readLines();
  }

  submitOp() {
    return {
      type: 'submit',
      path: `${PATHS.tableAction}?sessionId=${this.sid}`,
      params: { sessionId: this.sid, __formName: 'submitForm', CSRFTOKEN: this.csrf, __formJveName: 'engEngagementLigneTravailForm', validEng: "Valider l'engagement" },
    };
  }

  // The "Valider l'engagement" request the grid answered, checked (see continuation()): throws before anything is sent.
  validationRequest(redirect, redirectParam) {
    if (redirectParam == null) throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia asked for a request PO Boost does not make.', { i18n: { key: 'err.continuation' } });
    return this.continuation(redirect, redirectParam, { validEng: "Valider l'engagement" });
  }

  // WRITE. "Valider l'engagement" (`request`: validationRequest()). Returns the raw outcome; the caller must verify via
  // the list. A redirect is not followed: `redirected`, outcome unknown until the list tells.
  async submitValidation({ path, form }) {
    let res;
    try {
      res = await this.http.request(path, { method: 'POST', form, label: 'validate PO', timeoutMs: 180000, write: true });
    } catch (err) {
      if (err instanceof TalentiaError && err.redirected) return { status: err.status || 0, redirected: true, error: null, alerts: [], url: '' };
      throw err;
    }
    this.absorb(res.text);
    return { status: res.status, error: P.errorPageOf(res), alerts: P.extractAlerts(res.text), url: res.url };
  }

  // ---------------------------------------------------------------- receipts (ENRDE, observed 2026-11-27)

  // "Réception partielle" of `order`, a row of this session's receipts list: the receipt page, checked to be that PO's
  // (its number, its form posting to tableENRDE.action of this session, its button Réceptionner), with the receipt date
  // and totals it opens with. Talentia then keeps a working copy of the lines for it. Null when Talentia does not offer
  // a partial receipt for the PO (`offeredActions` says what it offers). Another page throws (receiptPageError): a receipt
  // form among them (another PO's or session's, without Réceptionner, its number unreadable) may have locked the PO all
  // the same, and is left at once in this window, PO Boost's own (1.64.1); `receiptLeft` on the error says whether it was.
  // So is a receipt form Talentia answered as an error, and a request whose answer never came (1.64.4): left before any
  // error is thrown.
  // `final` (1.77): its "Réception avec blocage" instead, which opens the same page (observed 2026-12-15).
  // `leaving`: told right before such a page is left, which waits before it is sent (1.100).
  async openReceipt(order, { final = false, leaving = () => {} } = {}) {
    if (this.fn !== 'ENRDE') throw new Error('A receipt is entered from the receipts list (ENRDE).');
    const actions = await this.rowActions(order);
    this.offeredActions = actions.map((a) => a?.text).filter(Boolean);
    const pathOf = final ? finalReceiptActionPath : receiptActionPath;
    const path = actions.map((a) => pathOf(a, { id: order.id, sid: this.sid })).find(Boolean);
    if (!path) return null;
    const leave = async (err) => {
      leaving();
      err.receiptLeft = await this.abandonReceipt().then(() => true, () => false);
      return err;
    };
    let res;
    try {
      // `silent`: the caller records the page as soon as it is answered (its PO is locked), so whose session it is is
      // checked with the next request in this window, not here (1.100).
      res = await this.http.request(path, { label: 'open receipt', silent: true });
    } catch (err) {
      if (err instanceof TalentiaError && (err.kind === ErrorKind.TIMEOUT || err.kind === ErrorKind.NETWORK)) throw await leave(err);
      throw err;
    }
    // The page recognized before Talentia's answer is judged (1.64.4): a receipt form answered as an error may have
    // locked the PO, and is left first.
    const page = P.receiptPageOf(res.text, this.sid);
    let refused = null;
    try {
      this.check(res, 'open receipt');
      this.absorb(res.text, 'receipt');
    } catch (err) {
      refused = err;
    }
    if (refused || !page || page.number !== String(order.number)) {
      const err = refused || this.receiptPageError(order, res.text);
      const why = err.receiptPage || P.receiptPageProblem(res.text, this.sid, order.number);
      if (page || why.form === 'receipt' || why.button) await leave(err);
      throw err;
    }
    return page;
  }

  // "Abandonner" on the receipt page open in this session: Talentia drops the working copy (nothing saved) and releases the
  // PO's lock (both observed 2026-11-28: opening a receipt locks the PO; after Abandonner it opened again).
  // `keepalive`: sent even as PO Boost's page closes. Resolves to true once Talentia answered without an error.
  // A GET that changes Talentia's state: a redirect is never followed (1.64.4), and leaves it not known (an error).
  async abandonReceipt({ keepalive = false } = {}) {
    const res = await this.http.request(`${PATHS.receiptAbandon}?sessionId=${encodeURIComponent(this.sid)}`, { label: 'abandon receipt', keepalive, leaving: true, timeoutMs: 15000, write: true, redirect: 'refuse' });
    this.check(res, 'abandon receipt');
    this.absorb(res.text, 'list');
    return true;
  }

  // The receipt page did not come: what Talentia showed instead, said (its messages, where it was, whose session its
  // form belongs to), and noted without its words for the diagnostics report. A PO whose receipt page is open elsewhere
  // (left open: Talentia says "engagement verrouillé", observed) is said locked.
  receiptPageError(order, html) {
    const why = P.receiptPageProblem(html, this.sid, order.number);
    this.http.note?.({
      level: 'warn', label: 'receipt page refused',
      page: { why: why.why, locked: why.locked, session: why.session, form: why.form, button: why.button, number: why.number, alerts: why.alerts.length, trail: !!why.trail },
    });
    const params = { po: order.number };
    if (why.locked) {
      const others = why.alerts.filter((a) => !/engagement verrouill/i.test(a)).map((text) => ({ key: 'err.receiptPage.said', params: { text } }));
      return new TalentiaError(ErrorKind.VALIDATION, `PO ${order.number} is locked in Talentia: a receipt page of it was opened and not closed.`, {
        code: 'locked', i18n: { key: 'err.receiptLocked', params, list: [{ key: 'err.receiptLocked', params }, ...others] }, receiptPage: why,
      });
    }
    const list = [{ key: 'err.receiptPage', params }];
    if (why.session === 'sameWindow' || why.session === 'otherWindow') list.push({ key: `err.receiptPage.${why.session}`, params: { seen: why.seen, sid: this.sid } });
    else if (['otherSession', 'noButton', 'otherPo'].includes(why.why)) list.push({ key: `err.receiptPage.${why.why}`, params });
    if (why.trail) list.push({ key: 'err.receiptPage.shown', params: { trail: why.trail } });
    for (const text of why.alerts) list.push({ key: 'err.receiptPage.said', params: { text } });
    return new TalentiaError(ErrorKind.PROTOCOL, `Talentia did not open the receipt of PO ${order.number}.`, { i18n: { key: 'err.receiptPage', params, list }, receiptPage: why });
  }

  // Talentia's check of a received quantity, on its working copy (nothing is saved): `change` then the row with it,
  // as the receipt grid sends them (captured). `row`: the line as Talentia last gave it; `uid`: the grid's id for the row.
  // `byAmount`: `value` is the line's amount received (its own callback and field, captured 2026-11-28).
  receiptChangeOps(row, value, { rowIndex, uid, byAmount = false }) {
    const fields = byAmount
      ? { __ajaxUrl: RECEIPT_AMOUNT_AJAX, __fieldFormat: '#,##0.00', __fieldName: 'montantRecu', montantRecuValue: value }
      : { __ajaxUrl: RECEIPT_QUANTITY_AJAX, __fieldFormat: '#,##0.000', __fieldName: 'quantiteRecu', quantiteRecuValue: value, quantiteRefusValue: 0 };
    const change = {
      type: 'change',
      params: sortKeys({ ...this.lineMeta(rowIndex, { receipt: true }), __action: 'change', idTemp: String(row.idTemp), ...fields }),
    };
    return [change, this.receiptUpdateOp(row, value, { rowIndex, uid, byAmount })];
  }

  // The row as the receipt grid sends it (captured): every column, quantities and amounts French-formatted, the old
  // values raw, this receipt's quantity (or amount, `byAmount`); `final` (with the submit): without the grid's own fields.
  receiptUpdateOp(row, value, { rowIndex, uid, final = false, byAmount = false }) {
    const text = (k) => (row[k] == null ? '' : String(row[k]));
    const raw = (k) => (row[k] == null || row[k] === '' ? '' : String(Number(row[k])));
    const params = {
      ...this.lineMeta(rowIndex, { receipt: true }), __action: 'update', action: final ? 'update' : '',
      dateExclusion: '', dateRealisation: text('dateRealisation'), exclusionCommentaire: '',
      fkArticle: text('fkArticle'), fkCategorie: text('fkCategorie'), fkCodeTVA: text('fkCodeTVA'), fkCompte: text('fkCompte'), fkFamille: text('fkFamille'),
      fkMotifExclusion: '', fkRubrique: text('fkRubrique'), fkSens: text('fkSens') || '1', fkUniteOeuvre: text('fkUniteOeuvre'),
      ...Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => [`fkAxe${i}`, text(`fkAxe${i}`)])),
      id: text('id'), idTemp: text('idTemp'), libelle: text('libelle'), libelleMotifExclusion: '',
      montantHT: fmtMoney(row.montantHT), montantReceptionne: fmtMoney(row.montantReceptionne), montantRecu: fmtMoney(byAmount ? value : row.montantRecu),
      montantSolde: fmtMoney(row.montantSolde), motifRefus: text('motifRefus'),
      oldMontantHT: raw('oldMontantHT'), oldPrixUnitaire: raw('oldPrixUnitaire'), oldQuantite: raw('oldQuantite'),
      prixUnitaire: fmtMoney(row.prixUnitaire), quantite: fmtQty(row.quantite), quantiteReceptionne: fmtQty(row.quantiteReceptionne),
      quantiteRecu: fmtQty(byAmount ? 0 : value), quantiteRefus: fmtQty(row.quantiteRefus), quantiteSolde: fmtQty(row.quantiteSolde),
      referenceExterne: text('referenceExterne'), texteLigne: text('texteLigne'),
    };
    if (!final) Object.assign(params, { _defaultId: '', dirty: true, idField: 'id', uid });
    return { type: 'update', params: sortKeys(params) };
  }

  receiptSubmitOp() {
    return {
      type: 'submit',
      path: `${PATHS.receiptTable}?sessionId=${this.sid}`,
      params: { sessionId: this.sid, __formName: 'submitForm', CSRFTOKEN: this.csrf, __formJveName: 'engEngagementLigneTravailForm', receptEng: RECEIPT_BUTTON },
    };
  }

  // The receipt date, as the page sends it when it changes (observed): both fields of its callback, the delivery note
  // empty. Resolves to the date Talentia set back (ISO), or '' when it set none.
  async setReceiptDate(iso) {
    const values = await this.callback(PATHS.receiptDate, [['bonLivraison', ''], ['dateReception', isoToFr(iso)]], 'receipt date');
    return frToIso(values.dateReception || '') || '';
  }

  // The "Réceptionner" request the grid answered, checked (see continuation()): throws before anything is sent.
  receiptRequest(redirect, redirectParam) {
    if (redirectParam == null) throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia asked for a request PO Boost does not make.', { i18n: { key: 'err.continuation' } });
    return this.continuation(redirect, redirectParam, { receptEng: RECEIPT_BUTTON }, PATHS.receiptTable);
  }

  // WRITE. "Réceptionner" (`request`: receiptRequest()), sent once. Returns the raw outcome; only Talentia's list tells
  // whether the receipt was booked (observed: 200, the list page, no message). A redirect is not followed.
  async submitReceipt({ path, form }) {
    let res;
    try {
      res = await this.http.request(path, { method: 'POST', form, label: 'receipt', timeoutMs: 180000, write: true });
    } catch (err) {
      if (err instanceof TalentiaError && err.redirected) return { status: err.status || 0, redirected: true, error: null, alerts: [], list: false };
      throw err;
    }
    this.absorb(res.text, 'list');
    return { status: res.status, error: P.errorPageOf(res), alerts: P.extractAlerts(res.text), list: res.text.includes('engEngagementEnteteValue') };
  }

  async rowActions(order) {
    const res = await this.ajax(PATHS.listAction, {
      method: 'POST', query: { listId: LIST_COLLECTION, currentTransaction: this.fn, sessionId: this.sid },
      json: rowForAction(order.raw), accept: 'json', label: 'PO actions',
    });
    this.check(res, 'PO actions');
    const data = parseJsonOrThrow(res, 'PO actions');
    return Array.isArray(data.data) ? data.data : [];
  }

  // "Réception totale" as Talentia offers it for `order` (a row of the receipts list, 1.77): its path, or null when its row
  // menu does not offer it. A read.
  async totalReceiptOffer(order) {
    if (this.fn !== 'ENRDE') throw new Error('A total receipt is entered from the receipts list (ENRDE).');
    const actions = await this.rowActions(order);
    this.offeredActions = actions.map((a) => a?.text).filter(Boolean);
    return actions.map((a) => totalReceiptActionPath(a, { id: order.id, sid: this.sid })).find(Boolean) || null;
  }

  // The form of "Réception totale" (`path`: totalReceiptOffer()'s), opened in this window: { form (lib/talentia/parse.js
  // totalReceiptFormOf: its fields as Talentia filled them) }. Throws, nothing posted, when Talentia shows anything else
  // (its messages said). Whether opening it holds the PO, as a partial receipt's page does, is not known (not observed).
  async openTotalReceipt(path, order) {
    if (this.fn !== 'ENRDE') throw new Error('A total receipt is entered from the receipts list (ENRDE).');
    const res = await this.http.request(path, { label: 'open total receipt' });
    this.check(res, 'open total receipt');
    this.absorb(res.text, 'totalReceipt');
    const form = P.totalReceiptFormOf(res.text, { action: `${PATHS.totalReceipt}?sessionId=${this.sid}`, page: path });
    if (!form) {
      const said = P.extractAlerts(res.text);
      const params = { po: order.number, said: said.join(' • ').slice(0, 300) };
      throw new TalentiaError(ErrorKind.PROTOCOL, `Talentia did not open the total receipt of PO ${order.number}.`, {
        code: 'totalForm', i18n: { key: said.length ? 'err.totalFormSaid' : 'err.totalForm', params },
      });
    }
    return form;
  }

  // WRITE, irreversible (1.77): "Valider" on the total receipt's form, its fields in the order Talentia's page posts them
  // (`body`: lib/total-receipt.js totalReceiptBody), sent once. Talentia answers the PO list page without a message
  // (observed); only its lists tell whether the PO was received. A redirect is never followed (an outcome not known).
  // Returns { status, redirected, error, alerts, list }.
  async submitTotalReceipt(body) {
    let res;
    try {
      res = await this.http.request(`${PATHS.totalReceipt}?sessionId=${encodeURIComponent(this.sid)}`, { method: 'POST', form: body, label: 'total receipt', timeoutMs: 180000, write: true });
    } catch (err) {
      if (err instanceof TalentiaError && err.redirected) return { status: err.status || 0, redirected: true, error: null, alerts: [], list: false };
      throw err;
    }
    this.absorb(res.text, 'list');
    this.listMode = null;
    return { status: res.status, redirected: false, error: P.errorPageOf(res), alerts: P.extractAlerts(res.text), list: res.text.includes('engEngagementEnteteValue') };
  }

  // "Réception Annulation" as Talentia offers it for `order` (a row of the receipts list): its path, or null when it is
  // not offered (nothing received, observed).
  async cancelReceiptPath(order) {
    if (this.fn !== 'ENRDE') throw new Error('A receipt is canceled from the receipts list (ENRDE).');
    const actions = await this.rowActions(order);
    this.offeredActions = actions.map((a) => a?.text).filter(Boolean);
    return actions.map((a) => cancelActionPath(a, { id: order.id, sid: this.sid })).find(Boolean) || null;
  }

  // WRITE: "Réception Annulation" (a GET, as Talentia's page sends it): Talentia cancels the PO's latest receipt at once and
  // answers the receipts list page, without a message (observed); or refuses it, saying why on that page ("Annulation
  // impossible, dernière réception facturée": the latest receipt is invoiced, observed 2026-11-30). Never prefetched, never
  // retried. Returns { alerts }: what Talentia's page said. Its answer comes without a redirect (observed): one is never
  // followed (1.64.4), and leaves the outcome not known (an error, outcome 'unknown').
  async cancelReceipt(path) {
    const res = await this.http.request(path, { label: 'cancel receipt', write: true, redirect: 'refuse', timeoutMs: 30000 });
    this.check(res, 'cancel receipt');
    this.absorb(res.text, 'list');
    this.listMode = null;
    return { alerts: P.extractAlerts(res.text) };
  }

  // The PO management list's "Tous" (1.72, observed 2026-12-11: every PO of the companies chosen, whatever its status,
  // closed or not; its row menu offers "Solder"), in this window: the list read next (listAllOrders) is that one. The
  // company must be selected first (selectCompany). Throws when the page does not show the list.
  async showAllEntry() {
    if (this.fn !== 'ENGDE') throw new Error('That list is in the PO management function (ENGDE).');
    this.wantedList = 'all';
    if (this.listMode === 'all') return;
    const res = await this.http.request(PATHS.criteria, { query: { method: LIST_MODES.all.method, sessionId: this.sid, push: 'true' }, label: 'PO list (all, ENGDE)', timeoutMs: LIST_TIMEOUT_MS });
    this.check(res, 'PO list (all, ENGDE)');
    this.absorb(res.text, 'list');
    const shown = listModeOf(res.text);
    if ((shown && shown !== 'all') || !res.text.includes('engEngagementEnteteValue')) {
      throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia did not show its list of all POs.', { label: 'PO list (all, ENGDE)', i18n: { key: 'err.listMode' } });
    }
    this.listMode = 'all';
  }

  // "Solder" as Talentia offers it for `order` (a row of the PO management list's "Tous", 1.72): its path, or null when it
  // is not offered. A read (the row's menu); the menu entries offered are kept in `offeredActions`.
  async solderOffered(order) {
    if (this.fn !== 'ENGDE' || this.listMode !== 'all') throw new Error('A PO is closed from the PO management list\'s "Tous" (ENGDE).');
    const actions = await this.rowActions(order);
    this.offeredActions = actions.map((a) => a?.text).filter(Boolean);
    return actions.map((a) => solderActionPath(a, { id: order.id, sid: this.sid })).find(Boolean) || null;
  }

  // WRITE, irreversible (1.72): "Solder" (a GET, as Talentia's page sends it). Talentia closes the PO and answers the list
  // page (its usual list), without a message (observed). Never prefetched, never retried; a redirect is never followed
  // (the outcome is then not known: an error). Returns { alerts }: what Talentia's page said.
  async solder(path) {
    if (!String(path).startsWith(`${PATHS.solder}?`)) throw new Error('Not a "Solder" request.');
    const res = await this.http.request(path, { label: 'close PO', write: true, redirect: 'refuse', timeoutMs: 60000 });
    this.check(res, 'close PO');
    this.absorb(res.text, 'list');
    this.listMode = null;
    return { alerts: P.extractAlerts(res.text), list: res.text.includes('engEngagementEnteteValue') };
  }

  // The receipts list's POs received in full ('received'), closed ('closed') or all of them ('all', "Tous", 1.65) in this
  // window, as its buttons show them (a read: Talentia keeps which list a window shows, observed): the list read next
  // (listAllOrders) is that one. The company must be selected first (selectCompany). Throws when the page does not say it
  // shows that list.
  async showList(mode) {
    if (this.fn !== 'ENRDE') throw new Error('Those lists are in the receipts function (ENRDE).');
    const conf = LIST_MODES[mode];
    if (!conf) throw new Error(`Unknown list ${mode}`);
    this.wantedList = mode;
    if (this.listMode === mode) return;
    const res = await this.http.request(PATHS.criteriaReception, { query: { method: conf.method, sessionId: this.sid, push: 'true' }, label: `PO list (${mode})`, timeoutMs: LIST_TIMEOUT_MS });
    this.check(res, `PO list (${mode})`);
    this.absorb(res.text, 'list');
    const shown = listModeOf(res.text);
    if (shown !== mode || !res.text.includes('engEngagementEnteteValue')) {
      throw new TalentiaError(ErrorKind.PROTOCOL, `Talentia did not show its list of ${LIST_NAMES[mode]}.`, { label: `PO list (${mode})`, i18n: { key: 'err.listMode' } });
    }
    this.listMode = mode;
  }

  // The receipts list's usual list (POs still to receive) in this window (1.65): a list its buttons say it shows instead
  // ('received', 'closed', 'all') is switched back by its button pressed again (each toggles: "Non soldés" is soldeAction
  // again, "Défaut" allAction, observed). Nothing sent when it shows the usual one or cannot be told. Throws when the page
  // does not then say it shows the usual list.
  async showUsualList() {
    this.wantedList = 'usual';
    if (!Object.hasOwn(LIST_MODES, this.listMode ?? '')) return;
    const res = await this.http.request(PATHS.criteriaReception, { query: { method: LIST_MODES[this.listMode].method, sessionId: this.sid, push: 'true' }, label: 'PO list (default)', timeoutMs: LIST_TIMEOUT_MS });
    this.check(res, 'PO list (default)');
    this.absorb(res.text, 'list');
    this.listMode = listModeOf(res.text);
    if (this.listMode !== 'default' || !res.text.includes('engEngagementEnteteValue')) {
      throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia did not show its list of POs to receive.', { label: 'PO list (default)', i18n: { key: 'err.listMode' } });
    }
  }

  // ---------------------------------------------------------------- "Révision" (observed 2026-11-30)

  // `order`'s history page, as Talentia offers it for a row of the receipts list (a read: it changes nothing, observed):
  // its list is then read in this session (readRevision). False when Talentia does not offer it.
  async openRevision(order) {
    if (this.fn !== 'ENRDE') throw new Error('A PO\'s history is opened from the receipts list (ENRDE).');
    const actions = await this.rowActions(order);
    this.offeredActions = actions.map((a) => a?.text).filter(Boolean);
    const path = actions.map((a) => revisionActionPath(a, { id: order.id, sid: this.sid })).find(Boolean);
    if (!path) return false;
    const res = await this.http.request(path, { label: 'PO history' });
    this.check(res, 'PO history');
    this.absorb(res.text, 'revision');
    return true;
  }

  // The history opened by openRevision(), every page of it, as Talentia's list widget reads it. A list read in part, or
  // not understood, throws: what it lacks would pass for absent.
  async readRevision() {
    const rows = [];
    let total = 0;
    for (let page = 1; page <= REVISION_PAGES; page++) {
      const take = REVISION_PAGE_SIZE;
      const res = await this.ajax(PATHS.listViews, {
        method: 'POST', query: { sessionId: this.sid }, accept: 'tsweList', label: 'PO history',
        json: {
          take, skip: (page - 1) * take, page, pageSize: take, sort: [], filter: { logic: 'and', filters: [] }, componentId: 'itemRevisionValue',
          sessionId: this.sid, sessionList: true, collectionName: REVISION_COLLECTION, filterable: true, isort: [{ dir: 'asc', field: 'display' }],
          formatters: [], visibleColumns: REVISION_COLUMNS,
        },
      });
      this.check(res, 'PO history');
      let list;
      try { list = P.parseTsweJson(res.text); } catch { list = parseJsonOrThrow(res, 'PO history'); }
      total = Number(list?.total);
      if (!Number.isInteger(total) || total < 0) throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia\'s history of the PO was not understood.', { label: 'PO history', i18n: { key: 'err.historyList' } });
      const got = P.tsweListRows(list);
      rows.push(...got);
      if (got.length < take || rows.length >= total) break;
    }
    if (rows.length < total) throw new TalentiaError(ErrorKind.PROTOCOL, `Talentia's history of the PO holds ${total} rows; PO Boost could read ${rows.length}.`, { label: 'PO history', i18n: { key: 'err.historyList' } });
    return rows;
  }

  // An invoice of the history read (`row`, its place `rowNumber` from 1): its "Pièces jointes" page, as Talentia's row
  // menu offers it; Talentia then lists that accounting document's attachments in this session (listAttachments).
  // Returns where they are ({ entity, ref }), or null when Talentia offers none.
  async openInvoiceAttachments(row, rowNumber) {
    const res = await this.ajax(PATHS.revisionAction, {
      method: 'POST', query: { listId: REVISION_COLLECTION, currentTransaction: this.fn, sessionId: this.sid },
      json: revisionRowForAction(row, rowNumber), accept: 'json', label: 'invoice actions',
    });
    this.check(res, 'invoice actions');
    const data = parseJsonOrThrow(res, 'invoice actions');
    const piece = String(row.idPiece ?? '');
    const path = (Array.isArray(data.data) ? data.data : []).map((a) => pieceAttachmentsActionPath(a, { piece, sid: this.sid })).find(Boolean);
    if (!path) return null;
    const page = await this.http.request(path, { label: 'open invoice attachments' });
    this.check(page, 'open invoice attachments');
    this.absorb(page.text, 'attachments');
    const target = P.extractAttachmentTarget(page.text);
    // As for a PO's files: each row read is checked against the document Talentia's page names.
    this.attachmentRef = target?.entity === INVOICE_ENTITY && target.ref === piece ? piece : null;
    return this.attachmentRef ? target : null;
  }

  // Read-only view of an existing PO (also exposes line lookups). Follows the "view" action Talentia offers for the
  // row; only ENGDE, where the URL was captured, may fall back to building it. Returns null when there is no view.
  // `background`: opened by PO Boost on its own (the owner scan), not by the user: not told to onView, so that reads
  // ahead never open it again (ui/po-preload.js).
  async openView(order, { background = false } = {}) {
    this.copyTextsPath = null;
    this.viewedId = null;
    const actions = await this.rowActions(order);
    this.offeredActions = actions.map((a) => a?.text).filter(Boolean);
    // Whether its menu offers "Réception totale" (1.77): a PO's page offers it only then.
    this.totalOffered = this.fn === 'ENRDE' && actions.some((a) => totalReceiptActionPath(a, { id: order.id, sid: this.sid }));
    // And "Réception avec blocage" (1.77): its page offers a final receipt only then.
    this.finalOffered = this.fn === 'ENRDE' && actions.some((a) => finalReceiptActionPath(a, { id: order.id, sid: this.sid }));
    // And "Réception Annulation" (1.77.1): its receipts offer to cancel the latest one only then (none after a final
    // receipt, observed 2026-12-15).
    this.cancelOffered = this.fn === 'ENRDE' ? actions.some((a) => cancelActionPath(a, { id: order.id, sid: this.sid })) : null;
    const view = actions.map((a) => viewActionPath(a, { id: order.id, sid: this.sid })).find(Boolean);
    if (!view && this.fn !== 'ENGDE') return null;
    const path = view || viewPath(order.id, this.sid);
    const res = await this.http.request(path, { label: `view PO (${this.fn})` });
    // Asked, answered or not: Talentia may have moved the PO's texts to its working copy (1.66: told to onView).
    if (!background) try { this.client.onView?.(order); } catch { /* never in the way of a read */ }
    this.check(res, 'view PO');
    this.absorb(res.text, 'view');
    this.lineForm = { consultations: P.extractConsultationPayloads(res.text), dropdowns: P.extractDropdownPayloads(res.text) };
    this.viewDate = P.extractInputValue(res.text, 'dateEngagement') || '';
    // Its requester's name, told to the client's onRequester (1.66, lib/people.js).
    const requester = P.extractRequesterName(res.text);
    if (requester?.name) this.client.onRequester?.(requester);
    this.attachmentsPath = P.extractAttachmentsPaths(res.text).map((found) => attachmentsPagePath(found, { id: order.id, sid: this.sid })).find(Boolean) || null;
    this.copyTextsPath = P.extractTextsPaths(res.text).map((found) => copyTextsPagePath(found, { id: order.id, sid: this.sid })).find(Boolean) || null;
    this.viewedId = String(order.id);
    return this.lineForm;
  }

  // ---------------------------------------------------------------- attachments ("Pièces jointes", observed 2026-11-27)

  // The viewed PO's attachments page (the view's "Pièces jointes" button): Talentia then lists that PO's attachments in
  // this session. Returns where files go ({ entity, ref }), or null when the view offers no attachments.
  async openAttachments() {
    if (!this.attachmentsPath) return null;
    const res = await this.http.request(this.attachmentsPath, { label: 'open attachments' });
    this.check(res, 'open attachments');
    this.absorb(res.text, 'attachments');
    const target = P.extractAttachmentTarget(res.text);
    // The list Talentia then shows has no PO in its address: the session decides. Each row read is checked against it.
    this.attachmentRef = target?.entity === ATTACHMENT_ENTITY ? String(target.ref) : null;
    return this.attachmentRef ? target : null;
  }

  // The attachments Talentia holds for the PO opened by openAttachments(), every page of them. A list read in part, or
  // not understood, throws: what it lacks would pass for absent. Each one says where it is in Talentia's list ({ page,
  // index }): a file is ticked by its place on the page last read.
  async listAttachments() {
    const byId = new Map();
    let total = 0;
    for (let page = 1; page <= ATTACHMENT_PAGES; page++) {
      const read = await this.readAttachmentPage(page);
      total = read.total;
      read.items.forEach((item, index) => byId.set(item.id, { ...item, page, index }));
      if (read.items.length < ATTACHMENT_PAGE_SIZE || byId.size >= total) break;
    }
    if (byId.size < total) throw new TalentiaError(ErrorKind.PROTOCOL, `Talentia lists ${total} attachments for this PO; PO Boost could read ${byId.size}.`, {
      label: 'list attachments', i18n: { key: 'err.attPartial', params: { total, read: byId.size } },
    });
    return [...byId.values()];
  }

  // One page of the attachments list, as Talentia's list widget reads it: { total, items }.
  async readAttachmentPage(page) {
    const take = ATTACHMENT_PAGE_SIZE;
    const res = await this.ajax(PATHS.attachmentList, {
      method: 'POST', query: { sessionId: this.sid }, accept: 'tsweList', label: 'list attachments',
      json: {
        take, skip: (page - 1) * take, page, pageSize: take, sort: [], filter: { logic: 'and', filters: [] }, componentId: 'attachments',
        sessionId: this.sid, sessionList: false, collectionName: 'LIST_ATTACHMENTS', filterable: true, isort: [], formatters: [],
        visibleColumns: ['selection', 'name'],
      },
    });
    this.check(res, 'list attachments');
    const data = parseJsonOrThrow(res, 'list attachments');
    const total = Number(data?.total);
    const rows = data?.data;
    if (!Array.isArray(rows) || !Number.isInteger(total) || total < 0) throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia\'s list of attachments was not understood.', { label: 'list attachments', i18n: { key: 'err.attList' } });
    const items = rows.map((row) => {
      const item = P.attachmentOf(row);
      if (!item.id) throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia listed an attachment without its id.', { label: 'list attachments', i18n: { key: 'err.attNoId' } });
      return item;
    });
    // Each row names its PO (observed: entityId, the PO's id): a list of another PO's files is never used.
    if (this.attachmentRef && items.some((item) => item.entityId && item.entityId !== this.attachmentRef)) {
      throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia listed the attachments of another PO.', { label: 'list attachments', i18n: { key: 'err.attOtherPo' } });
    }
    this.attachmentPage = page;
    return { total, items };
  }

  // Ticks (or unticks) one attachment of the list, as Talentia's list does on a click of its box: its place on the page
  // last read, and its id. Talentia keeps the ticked files in this session. Inferred from the page's code (the list's
  // column action `dashboard/manageAttachment/checkboxSelect.jsp`, `rowIndex:index,cst:checked=true,row:id=id`, sent by
  // its ajaxCaller with the sessionId and the CSRF header); not captured.
  async tickAttachment(item, checked = true) {
    if (this.attachmentPage !== item.page) {
      const read = await this.readAttachmentPage(item.page);
      if (read.items[item.index]?.id !== item.id) {
        throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia\'s list of attachments changed meanwhile.', { label: 'select attachment', i18n: { key: 'err.attMoved' } });
      }
    }
    await this.callback(PATHS.attachmentSelect, [['index', String(item.index)], ['checked', String(!!checked)], ['id', item.id]], checked ? 'select attachment' : 'unselect attachment');
  }

  // The files ticked in this session, as Talentia's "Télécharger" gets them: { blob, type, name } (name: from Talentia's
  // answer, when it says one). A page instead of a file (an error) throws.
  async downloadTicked() {
    const res = await this.http.request(PATHS.attachmentDownload, {
      query: { sessionId: this.sid }, accept: '*/*', binary: true, timeoutMs: 120000, label: 'download attachment',
    });
    this.check(res, 'download attachment');
    if (res.text || !res.blob) {
      throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia answered the download with a page, not a file.', { label: 'download attachment', i18n: { key: 'err.attNotFile' } });
    }
    return { blob: res.blob, type: (res.contentType || '').split(';')[0].trim().toLowerCase(), name: P.dispositionName(res.disposition) };
  }

  // One file sent as Talentia's upload widget sends it: multipart, part "file", no CSRF token (none is asked). Talentia
  // answers 200 and nothing else, whether it keeps the file or not: only listAttachments() tells.
  async uploadAttachment(target, file) {
    const body = new FormData();
    body.append('file', file, file.name);
    const res = await this.http.request(PATHS.attachmentUpload, {
      method: 'POST', query: { entity: ATTACHMENT_ENTITY, ref: target.ref }, multipart: body, accept: '*/*; q=0.5, application/json',
      timeoutMs: 180000, label: 'upload attachment', write: true,
    });
    this.check(res, 'upload attachment');
  }

  // ---------------------------------------------------------------- texts ("Textes", observed 2026-12-02)

  // `order`'s texts page, as the receipts list's row menu offers it (a read: it changes nothing, observed): Talentia then
  // lists that PO's texts in this session (readTexts). False when Talentia does not offer it. Only the texts on the PO
  // itself: once its view is opened, Talentia lists them in its working copy's (openCopyTexts, observed 2026-12-04).
  async openTexts(order) {
    if (this.fn !== 'ENRDE') throw new Error('A PO\'s texts are opened from the receipts list (ENRDE).');
    const actions = await this.rowActions(order);
    this.offeredActions = actions.map((a) => a?.text).filter(Boolean);
    const path = actions.map((a) => textsActionPath(a, { id: order.id, sid: this.sid })).find(Boolean);
    this.textsOf = null;
    this.textsWhere = null;
    if (!path) return false;
    const res = await this.http.request(path, { label: 'PO texts' });
    this.check(res, 'PO texts');
    if (!isTextsPage(res.text)) throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia did not show the PO\'s texts.', { label: 'PO texts', i18n: { key: 'err.textsPage' } });
    this.absorb(res.text, 'texts');
    this.textsOf = String(order.id);
    this.textsWhere = 'po';
    return true;
  }

  // The texts page of the PO openView() opened, through its "Textes" button: its working copy's, where Talentia moves the
  // PO's texts whenever its view is opened (observed 2026-12-04; a read otherwise). False when the view offers none.
  async openCopyTexts() {
    this.textsOf = null;
    this.textsWhere = null;
    if (!this.copyTextsPath || !this.viewedId) return false;
    const res = await this.http.request(this.copyTextsPath, { label: 'PO texts (view)' });
    this.check(res, 'PO texts (view)');
    if (!isTextsPage(res.text)) throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia did not show the PO\'s texts.', { label: 'PO texts (view)', i18n: { key: 'err.textsPage' } });
    this.absorb(res.text, 'texts');
    this.textsOf = this.viewedId;
    this.textsWhere = 'copy';
    return true;
  }

  // The texts Talentia lists for the PO openTexts() opened, every page of them, as its list widget reads them (raw rows,
  // lib/shared-notes.js sharedNoteOf). A list read in part, or not understood, throws: what it lacks would pass for absent.
  async readTexts() {
    if (!this.textsOf) throw new Error('Open the PO\'s texts first.');
    const rows = [];
    let total = 0;
    for (let page = 1; page <= TEXT_PAGES; page++) {
      const take = TEXT_PAGE_SIZE;
      const res = await this.ajax(PATHS.listViews, {
        method: 'POST', query: { sessionId: this.sid }, accept: 'tsweList', label: 'PO texts',
        json: {
          take, skip: (page - 1) * take, page, pageSize: take, sort: [], filter: { logic: 'and', filters: [] }, componentId: 'null',
          sessionId: this.sid, sessionList: true, collectionName: TEXT_COLLECTION, filterable: true, isort: [{ dir: 'asc', field: 'entityType' }],
          formatters: [], visibleColumns: TEXT_COLUMNS,
        },
      });
      this.check(res, 'PO texts');
      let list;
      try { list = P.parseTsweJson(res.text); } catch { list = parseJsonOrThrow(res, 'PO texts'); }
      total = Number(list?.total);
      if (!Number.isInteger(total) || total < 0) throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia\'s list of the PO\'s texts was not understood.', { label: 'PO texts', i18n: { key: 'err.textsList' } });
      const got = total ? P.tsweListRows(list) : [];
      rows.push(...got);
      if (got.length < take || rows.length >= total) break;
    }
    if (rows.length < total) throw new TalentiaError(ErrorKind.PROTOCOL, `Talentia lists ${total} texts for this PO; PO Boost could read ${rows.length}.`, { label: 'PO texts', i18n: { key: 'err.textsList' } });
    return rows;
  }

  // Talentia's form for a new text of the PO openTexts() opened ("Ajouter"), or for its text `id` ("Modifier"): what it
  // holds ({ name, dateDebut, dateFin, type, status, text, entityId, entityType, filter, id }), its token kept. A read.
  async openTextForm(id = null) {
    if (!this.textsOf) throw new Error('Open the PO\'s texts first.');
    // A new text: from the PO's own texts page, as observed (never from its working copy's).
    if (id == null && this.textsWhere !== 'po') throw new Error('A new text is added from the PO\'s own texts page.');
    if (id != null && !/^\d{1,12}$/.test(String(id))) throw new Error('Not a text id');
    const res = id == null
      ? await this.http.request(PATHS.textAdd, { query: { sessionId: this.sid, push: 'true' }, label: 'new PO text' })
      : await this.http.request(PATHS.textEdit, { query: { ID_TEXT_ATTACHMENT: String(id), sessionId: this.sid, push: 'true' }, label: 'PO text' });
    this.check(res, id == null ? 'new PO text' : 'PO text');
    const kind = textFormPath(res.text);
    if (kind !== (id == null ? 'addTextAttachment' : 'update') || !/name="__formJveName"[^<>]*value="textAttachmentForm"|value="textAttachmentForm"[^<>]*name="__formJveName"/.test(res.text)) {
      throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia did not show its form for a PO text.', { label: 'PO text', i18n: { key: 'err.textForm' } });
    }
    this.absorb(res.text, 'textForm');
    const v = (name) => P.extractInputValue(res.text, name) ?? '';
    return {
      name: v('name'), dateDebut: v('dateDebut'), dateFin: v('dateFin'), type: v('textAttachmentType'), status: v('textAttachmentStatus'),
      text: P.extractTextareaValue(res.text, 'textAttachment') ?? '', entityId: P.extractInputValue(res.text, 'entityId'),
      entityType: P.extractInputValue(res.text, 'entityType'), filter: P.extractInputValue(res.text, 'filter'), id: v('id'),
    };
  }

  // The values the text form's combos offer: { types, statuses } (observed: "NOTE" each). Reads.
  async textChoices() {
    const read = async (body, field) => {
      const res = await this.ajax(PATHS.dropdowns, { method: 'POST', query: { sessionId: this.sid }, json: body, accept: 'json', label: `list ${body.reference}` });
      this.check(res, `list ${body.reference}`);
      const data = parseJsonOrThrow(res, `list ${body.reference}`);
      return (Array.isArray(data.data) ? data.data : []).map((d) => String(d?.[field] ?? '')).filter(Boolean);
    };
    return { types: await read(TEXT_CHOICES.type, 'textAttachmentType'), statuses: await read(TEXT_CHOICES.status, 'textAttachmentStatus') };
  }

  // WRITE: the text form sent ("Valider"), as Talentia's page sends it (`entries` in the captured order). Talentia answers
  // its page of the PO's texts (observed), or the form again with what it refused. Never retried: only the list read next
  // tells what was kept. Returns { listed (back on the texts page), alerts }.
  async saveText(entries) {
    const res = await this.http.request(PATHS.textSave, { method: 'POST', query: { sessionId: this.sid }, form: entries, label: 'save PO text', write: true, timeoutMs: 30000 });
    this.check(res, 'save PO text');
    this.absorb(res.text, 'texts');
    return { listed: isTextsPage(res.text), alerts: P.extractAlerts(res.text) };
  }

  // WRITE: "Supprimer" on the text `id` (a GET, as Talentia's page sends it once its own confirmation is answered).
  // Never prefetched, never retried: only the list read next tells. A redirect is never followed (1.64.4).
  async deleteText(id) {
    if (!/^\d{1,12}$/.test(String(id))) throw new Error('Not a text id');
    const res = await this.http.request(PATHS.textDelete, { query: { ID_TEXT_ATTACHMENT: String(id), sessionId: this.sid, push: 'true' }, label: 'delete PO text', write: true, redirect: 'refuse', timeoutMs: 30000 });
    this.check(res, 'delete PO text');
    this.absorb(res.text, 'texts');
    return { listed: isTextsPage(res.text), alerts: P.extractAlerts(res.text) };
  }

  async backToSearch() {
    const res = await this.http.request(PATHS.control, { query: { path: 'engEngagementEntete/search', push: 'true', sessionId: this.sid }, label: 'back to PO list' });
    this.check(res, 'back to PO list');
    this.absorb(res.text, 'list');
  }

  // Lightweight authenticated read used as a keep-alive.
  async ping() {
    if (this.headerForm?.dropdowns?.some((d) => d.reference === '_lswe_isReceptionManuelle')) {
      await this.dropdown(this.headerForm, '_lswe_isReceptionManuelle');
    } else {
      await this.listAllOrders({ pageSize: 1, maxRows: 1, verify: false });
    }
  }
}
