// A copy of Talentia Finance (purchase orders) and VDoc for PO Boost's tests and its demo, with made-up data: answers
// requests as Talentia's servers do, from the synthetic pages in ./fixtures. Never contacts a real host. Runs the same in
// Node (dev/mock-talentia/server.mjs: an HTTP server on this computer, for the tests) and in the browser (lib/demo/engine.js:
// the demo, every request answered in the page). handle(state, request, response) answers one request.
//
//   node dev/mock-talentia/server.mjs --port 8787 [--auto-signed-in] [--latency 300] [--validate 500|200|fail] [--row-status production]
//   const mock = await startMockTalentia({ autoSignedIn: true }); … mock.setScenario({ validateResponse: 'fail' }); await mock.close();
//
// Scenario keys (startMockTalentia options, mock.setScenario(patch) or POST /__mock/scenario with a JSON patch):
//   autoSignedIn         every request is signed in, even without the MOCK_SESSION cookie (one default HTTP session)
//   latencyMs            delay added before every Talentia response
//   receptionListDelayMs delay added before each answer of the receipts list (ENRDE), read in the background after connecting
//   allListDelayMs       delay added too before each answer of its "Tous" list (Talentia's full list, read after it, 1.66)
//   validateResponse     answer of "Valider l'engagement" (table.action): '500' (default, like production: HTTP 500
//                        although the PO reached status 8), '200', or 'fail' (HTTP 500 and the PO stays in status 0)
//   headerReject         'message' → createEntete.action re-renders the form with that .alert-danger (no PO created)
//   headerOutcome        null (normal) | 'incomplete' → PO created, lines page without "Valider l'engagement" and with an
//                        alert | '500' → PO created but the answer is a JBoss HTTP 500 page (no PO number shown)
//   formCompany          forces the company that onEngdeLoad.jsp returns (null = the criteria company)
//   lineError            { field, message } → line `change` operations on that field come back with tsweRowInfo status 'error'
//   rowStatus            'production' (default): like the capture, intermediate rows are flagged 'error'
//                        ("L'article est obligatoire", "Le montant est obligatoire") until the line is complete;
//                        'refresh': every line row comes back with status 'refresh'
//   consultation500Once  the next consultation/all answers HTTP 500 (JBoss page), once
//   expireAfter          { path, count } → all sessions expire right before the count-th request whose path+query (raw or
//                        URL-decoded) contains `path` (with autoSignedIn, cookie-less requests stay signed out until a new sign-in)
//   access               false → the user has no ENGDE menu entry
//   receptionAccess      false → the user has no ENRDE (receipts) menu entry
//   receptionActions     row actions offered in ENRDE: 'view' (default) = "Visualiser" first, then the receipt actions, as
//                        in every captured ENRDE listaction; 'receipt' = without "Visualiser"
//                        (never observed: PO Boost's fallback, the receipt page, is tested with it)
//   receiptResponse      answer of "Réceptionner" (tableENRDE.action): '200' (default, as observed: the ENRDE list page,
//                        no message), '500' (the receipt is saved, the answer is a JBoss HTTP 500 page), 'fail' (HTTP 500,
//                        nothing saved)
//   receiptPage          what "Réception partielle" answers: 'ok' (default, the receipt page), 'list' (the receipts list
//                        page with an alert), 'otherWindow' (the receipt page of another window's session); the last two
//                        were never observed: PO Boost says what it got (1.34.1)
//   listaction500        the next n listaction calls answer HTTP 500 (JBoss page), as an old page's token did (observed)
//   addLine              'redirect' (default): the grid action create_with_default answers a redirect to table.action that
//                        appends a line (Inferred from tsweKendoTable.js, not captured); 'fail': no redirect, no new line;
//                        'renumber': the reload also gives the existing lines new idTemps
//   referenceKept        false → a line update puts Talentia's own external reference back, whatever the grid sends
//   attachmentsRefused   file extensions the attachment upload leaves out, answering 200 all the same (observed with .msg;
//                        default ['msg'])
//   attachmentCheckFailures  n → the next n attachment list reads that follow an upload (same HTTP session) answer HTTP 500
//   attachmentFaults     what the next uploads do, one entry each (not captured): '500-kept' (keeps the file, answers HTTP 500),
//                        '500-lost' (keeps nothing, answers HTTP 500), 'cut-kept' / 'cut-lost' (keeps the file / nothing,
//                        then cuts the connection without an answer), 'late' (keeps the file, listed from the second list
//                        read after it), 'redirect-kept' / 'redirect-lost' (keeps the file / nothing, answers a redirect to
//                        the 403 page)
//   attachmentRename     'ascii' → stores file names with each non-ASCII character as '_' (not captured)
//   attachmentDownload   how the download answers (observed 2026-11-28: the ticked files in "attachments.zip"): 'raw' → one
//                        ticked file as itself (not captured), 'all' → every attachment of the PO, whatever is ticked
//   revision             "Révision" (a PO's history, observed 2026-11-30): null (as observed) or 'fail' (HTTP 500)
//   textSave             a PO text's "Valider" (observed 2026-12-02): null (kept), 'fail' (HTTP 500, nothing kept), 'ignore' (the
//                        texts page, nothing kept), 'lost' (kept, then HTTP 500) or 'cut' (the connection cut, nothing kept)
//   textDelete           a PO text's "Supprimer": null (deleted), 'fail' (HTTP 500) or 'ignore' (the texts page, still there)
//                        textSave and textDelete 'denied' (1.66, not observed, its wording assumed): the texts page with
//                        an alert saying the user may not change texts, nothing kept or deleted (a user without that right)
//   textWriteDelayMs     delay added before answering a PO text's save or delete
//   companyChoices       the companies the criteria page's company field offers (1.71, its dropdown; observed 2026-12-11:
//                        [{ ukCode, libelleSociete }]): their codes (default: the first company only); 'refused' → HTTP 500
//   companyRefused       company codes the criteria refuse ("L'unité comptable … n'existe pas."), as if the user had lost them
//
// A scenario order may also give `receipts` ([{ amount, date, by }], oldest first: each receipt Talentia keeps) and
// `invoices` ([{ number, date, amount, receipt (the receipt's number, from 1), link (its invoice capture service link; null: no file) }]).
//   supplierAs           { field: value } → the supplier callback answers these values (e.g. another fkFournisseur)
//   orders               replaces the PO list ([] = none). Items are list-row fields (e.g. { numeroEngagement, libelle,
//                        fkNature, statusEngagement, montantEngage }) applied over the sample PO #90100, plus `lines`.
//   listFailures         { ENGDE: n, ENRDE: m } → the next n (m) PO list reads of that function answer HTTP 500 (JBoss page)
//   listPageMax          (1.79) at most this many rows per list page, whatever was asked (0: as asked)
//   listFailCompanies    (1.79) companies whose full list (receipts function, "Tous") answers HTTP 500 (JBoss page)
//   financeSso           how Finance gets signed in (docs §3.2). 'tile' (default, like production): the SSO signs in to the
//                        identity provider and the portal only; Finance opens from the portal's Finance tile
//                        (/talentiaAdmin/SSOServlet). 'portal': the SSO also signs in to Finance. 'refused': the tile lands on
//                        Finance's login page. 'no_tile': the portal shows no Finance tile.
//   vdoc                 VDoc (/vdoc/, see vdoc.mjs): 'ok' (default) | 'down' (HTTP 503) | 'other_page' (the order list URL
//                        answers another VDoc page, "Mes tâches à traiter")
//   vdocCategory         the state category VDoc's order list shows (as if picked in VDoc; 'Tous' = all); null = the first
//   vdocSwitch           'off': the list's group links post nothing (VDoc shows the other groups only when picked there)
//   vdocSso              VDoc's sign-in at Microsoft (/__idp/authorize): 'silent' (default, as observed on a company device)
//                        signs in without a page; 'refused' shows a sign-in page, which goes on once submitted
//   person               { id, name }: who Talentia says is signed in (default: the sample user)
//   vdocUser             who VDoc says is signed in (default: the sample user; '' = its pages name nobody)
//   vdocMail             VDoc's e-mail send (vdoc-mail.js): null (sends) | 'not_sent' (answers as when sent) | 'lost' (sends,
//                        no answer) | 'dropped' (no answer, nothing sent) | 'expired' (signs out) | 'refused' (no contact)
//   vdocMailLate         reads of VDoc's order page that still show a sent e-mail waiting (a late page); 0 by default
//   orders[].vdoc        a PO's VDoc record over the one its Talentia status gives (8 → waiting for approval, 2 → mail sent):
//                        { state, step, waitingFor, circuit, validators, history, comments, budget, … }; null = not in VDoc
// Sign-in state per HTTP session: idp (talentiaAuth), portal (talentiaAdmin), finance (talentiafinance), vdoc (/vdoc). The SSO
// URL takes any organization sign-in name (/talentiaAuth/sso/<name>/login, <name>: [A-Za-z0-9._-]{1,40} as in
// lib/org-config.js). With a live idp the SSO URL skips the Microsoft step (auto-submitted form, as captured on 2026-11-20).
// The SSO signs in to the portal only; Finance and VDoc open from their portal tiles. autoSignedIn sessions are signed in
// everywhere.
// Control endpoints: GET /__mock/requests, GET /__mock/state, GET|POST /__mock/scenario, POST /__mock/reset,
// POST /__mock/expire (body {"scope":"finance"|"vdoc"} → only Finance or only VDoc signs out; default: everything).
// They answer only with this run's secret (header x-mock-secret: mock.secret, printed at start): another program on this
// computer can neither read what was sent to the mock nor change it. The mock listens on this computer only, unless
// allowRemote (--allow-remote); feed it made-up data only.
// Bounded: a request body over MAX_BODY is refused (413); the log keeps the MAX_LOGGED latest requests and LOGGED_BYTES
// of bodies at most, without CSRF tokens.
import { fixture, render, dateParts, isoToFr, frToIso, isValidFrDate, escapeHtml, escapeXml, escapeRe } from './fixtures.js';
import * as D from './data.js';
import { utf8, textOf, randomBytes, hex, base64, concat, indexOf, block, sameText } from './bytes.js';
import { crc32 } from '../zip.js';
import { zonedMidnight, zonedDay } from '../days.js';
import { VDOC, vdocRecord, renderVdocList, renderVdocTasks, renderVdocOtherPage, renderVdocDocument, renderVdocSignedOut, renderIdpSignIn, pdfKey, MOCK_PDF, documentPath,
  VDOC_INVOICES, invoicePath, vdocInvoiceTable, vdocInvoicesOf, renderVdocInvoice, renderVdocAnswer, vdocPickedGroup,
  VDOC_USER, MAIL_STEP, vdocTask, vdocMailStep, renderVdocMailAnswer, sendVdocMail } from './vdoc.js';
import { renderMailForm, mailOrderOf, mailContactKey, mailContactNames, MAIL_WAITING_STATE } from './vdoc-mail.js';
import { MOCK_SIGN_IN } from './organization.js';
import { talentiaNameOf, DEMO_PEOPLE, demoUserRows } from './people.js';

const APP = '/talentiafinance';
const E = `${APP}/engagement/enggestion`;
const PATHS = Object.freeze({
  login: `${APP}/dashboard.login.jsp`,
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
  dropdowns: `${APP}/services/private/api/dropdowns`,
  consultation: `${APP}/services/private/api/consultation/all`,
  linesRead: `${APP}/services/private/api/table/engde/ligneEng/read`,
  linesUpdates: `${APP}/services/private/api/table/engde/ligneEng/updates`,
  listView: `${APP}/services/private/api/listviews/finance/functions/ENVDE`,
  listAction: `${APP}/services/private/api/envde/listaction`,
  attachments: `${E}/engagement/enggestion/visualisationEngagement/piecesJointes.action`,
  manageAttachment: `${APP}/manageAttachment.action`,
  attachmentList: `${APP}/services/private/api/attachment/listview`,
  attachmentUpload: `${APP}/services/private/api/attachment/upload`,
  attachmentSelect: `${APP}/dashboard/manageAttachment/checkboxSelect.jsp`,
  attachmentDownload: `${APP}/services/private/api/attachment/download/multiple/selection`,
  receiptTable: `${E}/engEngagementLigne/tableENRDE.action`,
  receiptAbandon: `${E}/engagement/enggestion/engEngagementLigne/abandonENDRE.action`,
  receiptDate: `${E}/engEngagementLigne/onBonLivraisonReceptionChanged.jsp`,
  receiptCancel: `${E}/engagement/enggestion/engEngagementLigne/receptionAnnulation.action`,
  // "Solder" (observed 2026-12-11): a GET from the PO management list's "Tous" row menu.
  solder: `${E}/engagement/enggestion/engEngagementEntete/solder.action`,
  // "Réception totale" (1.77, observed 2026-12-10 and 2026-12-15): its form posts here.
  totalReceipt: `${E}/engagement/enggestion/enrdeReceptionTotale/create.action`,
  revision: `${E}/engagement/enggestion/engEngagementEntete/revision.action`,
  listViews: `${APP}/services/private/api/listviews`,
  revisionAction: `${APP}/services/private/api/engrevision/listaction`,
  pieceAttachments: `${APP}/generale/gene/generale/gene/visualisationPiece/piecesJointes.action`,
  // A PO's texts (observed 2026-12-02).
  texts: `${E}/engagement/enggestion/visualisationEngagement/textes.action`,
  dashboardControl: `${APP}/dashboard/control.action`,
  textAdd: `${APP}/dashboard/initAddTextAttachment.action`,
  textEdit: `${APP}/dashboard/initUpdateTextAttachment.action`,
  textSave: `${APP}/dashboard/saveTextAttachment.action`,
  textDelete: `${APP}/dashboard/deleteTextAttachment.action`,
});
// Location observed after a refused form (note the double slash).
const FORBIDDEN_URL = `${APP}//dashboard-layout/wrapper.jsp?contentPage=/error/403.jsp`;
const PORTAL_URL = '/talentiaAdmin/pages/index.jsf';
const COOKIE = 'MOCK_SESSION';

export const DEFAULT_SCENARIO = Object.freeze({
  autoSignedIn: false,
  latencyMs: 0,
  receptionListDelayMs: 0,
  allListDelayMs: 0,
  validateResponse: '500',
  headerReject: null,
  headerOutcome: null,
  formCompany: null,
  lineError: null,
  rowStatus: 'production',
  consultation500Once: false,
  expireAfter: null,
  access: true,
  receptionAccess: true,
  addLine: 'redirect',
  referenceKept: true,
  attachmentsRefused: ['msg'],
  attachmentCheckFailures: 0,
  attachmentFaults: [],
  attachmentRename: null,
  attachmentDownload: null,
  supplierAs: null,
  receptionActions: 'view',
  receiptResponse: '200',
  // "Réception Annulation": null (as observed: the latest receipt taken back), 'fail' (HTTP 500), 'ignore' (nothing done)
  // or 'closed' (refused with a message: finance closed the month, wording assumed).
  receiptCancel: null,
  // A PO text's "Valider" ('fail': HTTP 500, nothing kept; 'ignore': the texts page, nothing kept; 'lost': kept, then
  // HTTP 500) and "Supprimer" ('fail', 'ignore').
  textSave: null,
  textDelete: null,
  // Tests: how many times the next text forms ("Modifier") are refused.
  textForm500: 0,
  // Tests: Talentia answering the entry list empty when a window was opened after its criteria (observed 2026-12-10).
  windowRace: false,
  textWriteDelayMs: 0,
  revision: null,
  receiptPage: 'ok',
  listaction500: 0,
  financeSso: 'tile',
  listFailures: null,
  listPageMax: 0,
  listFailCompanies: null,
  // The receipts list's "Tous" (1.65): true, Talentia answers it with the usual list (its buttons say so).
  allListBroken: false,
  // "Valider" (the company selected) in a window showing another list of the receipts function: true, it stays on it
  // (not known; false: back to the usual list).
  validerKeepsMode: false,
  vdoc: 'ok',
  vdocCategory: null,
  // VDoc's group links (1.100): 'off', its list's links post nothing, so only the group shown can be read.
  vdocSwitch: null,
  vdocSso: 'silent',
  person: null,
  vdocUser: undefined,
  // VDoc's e-mail step (1.101, vdoc-mail.js): null (the send goes), 'not_sent', 'lost', 'dropped', 'expired' or 'refused'.
  vdocMail: null,
  vdocMailLate: 0,
  // The user lookup of the criteria pages (1.66, Inferred): null (every user, as asked), 'refused' (HTTP 500), 'empty' (no
  // user) or 'paged' (pageSize 0 gives the first few only; asked page by page, all of them).
  userLookup: null,
  // More departments than the demo's four (1.100: SVC-001…, pages of 30).
  moreDepartments: 0,
  // Talentia's USERS function (1.66, observed 2026-12-09): usersDenied, refused as other administration functions are
  // (login/accessDenied); usersEmpty, its list holds nobody.
  usersDenied: false,
  usersEmpty: false,
  // The companies the criteria page offers (1.71): null (the first company only), their codes, or 'refused'; those the
  // criteria refuse.
  companyChoices: null,
  companyRefused: null,
  // "Solder" (1.72): null (closes the PO), 'fail', 'lost', 'redirect', 'ignore' or 'refused' (see solderPo); solderHidden:
  // the row menu offers no "Solder".
  solder: null,
  solderHidden: false,
  // "Réception totale" (1.77): null (books everything left), 'amount' (its form says another amount left: 100 more),
  // 'fail' (HTTP 500, nothing), 'lost' (books, then HTTP 500), 'refused' (the list page with an alert, nothing) or 'ignore'
  // (the list page, nothing); totalHidden / finalHidden: the row menu offers no "Réception totale" / "avec blocage".
  totalReceipt: null,
  totalHidden: false,
  finalHidden: false,
});

// ---------------------------------------------------------------- state

export function createState(initial, { log = true } = {}) {
  const state = {
    initial, scenario: {}, orders: [], sessions: new Map(), defaultSession: null, autoSuspended: false,
    counters: {}, requests: [], loggedBytes: 0, expireMatches: 0,
    // Whether requests are logged (state.requests, /__mock/requests): the demo never reads them (1.64.1).
    log,
    // POs whose receipt page is open (observed 2026-11-28: opening Réception partielle locks the PO until Réceptionner or
    // Abandonner): order id → the function session holding it.
    locks: new Map(),
  };
  resetState(state);
  return state;
}

// Mutates in place so references held by tests (state.requests, state.orders) stay valid.
export function resetState(state) {
  for (const k of Object.keys(state.scenario)) delete state.scenario[k];
  Object.assign(state.scenario, DEFAULT_SCENARIO);
  Object.assign(state.counters, { nextPoNumber: 95962, nextId: Number(D.CAPTURED.poId) + 1, nextIdTemp: 103478, nextLineId: 90000202, nextDocId: 93001, seq: 0 });
  state.sessions.clear();
  state.defaultSession = null;
  state.autoSuspended = false;
  state.expireMatches = 0;
  state.requests.length = 0;
  state.loggedBytes = 0;
  state.orders.length = 0;
  state.locks.clear();
  state.signInName = null;
  state.orders.push(seedOrder(state));
  setScenario(state, state.initial);
}

export function setScenario(state, patch = {}) {
  const unknown = Object.keys(patch || {}).filter((key) => key !== 'orders' && !(key in DEFAULT_SCENARIO));
  if (unknown.length) throw new Error(`Unknown mock scenario key(s): ${unknown.join(', ')}`);
  for (const [key, value] of Object.entries(patch || {})) {
    if (key === 'orders') {
      state.orders.length = 0;
      state.orders.push(...(value || []).map((spec) => makeOrder(state, spec)));
    } else {
      state.scenario[key] = value;
    }
  }
  // Picked in VDoc again: every session shows it.
  if (patch && 'vdocCategory' in patch) for (const s of state.sessions?.values() || []) delete s.vdocGroup;
  if (patch?.autoSignedIn) state.autoSuspended = false;
  if (patch && 'expireAfter' in patch) state.expireMatches = 0;
  return state.scenario;
}

export function expireAll(state, scope = 'all') {
  if (scope === 'vdoc') {
    for (const s of state.sessions.values()) s.vdoc = false;
    return;
  }
  // Finance alone: the portal and identity provider sessions live on (observed 2026-11-27).
  if (scope === 'finance') {
    for (const s of state.sessions.values()) Object.assign(s, { finance: false, nextWindow: 0, windows: new Map(), functions: new Map(), lastFunction: null });
    return;
  }
  state.sessions.clear();
  state.defaultSession = null;
  if (state.scenario.autoSignedIn) state.autoSuspended = true;
}

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

// quantity × price rounded HALF_UP to cents on the exact decimal values, like Java BigDecimal on the server.
function lineAmount(quantity, price) {
  const decimal = (n) => {
    let s = String(Number(n) || 0);
    if (/e/i.test(s)) s = (Number(n) || 0).toFixed(12);
    const negative = s.startsWith('-');
    const [int, frac = ''] = (negative ? s.slice(1) : s).split('.');
    return { value: BigInt(int + frac) * (negative ? -1n : 1n), scale: frac.length };
  };
  const a = decimal(quantity);
  const b = decimal(price);
  let product = a.value * b.value;
  const scale = a.scale + b.scale;
  if (scale <= 2) return Number(product * 10n ** BigInt(2 - scale)) / 100;
  const divisor = 10n ** BigInt(scale - 2);
  const negative = product < 0n;
  if (negative) product = -product;
  let cents = product / divisor;
  if ((product % divisor) * 2n >= divisor) cents += 1n;
  return Number(negative ? -cents : cents) / 100;
}

function seedOrder(state) {
  const today = dateParts();
  return { raw: D.capturedOrderRaw(today), lines: [D.capturedLine(today)], docId: String(state.counters.nextDocId++), vdoc: undefined };
}

// Scenario order: list-row fields over the sample PO; `lines` items over its line.
function makeOrder(state, spec = {}) {
  const today = dateParts();
  const { lines, vdoc, vdocMail, receipts, invoices, vdocInvoices, texts, ...fields } = spec;
  const raw = D.capturedOrderRaw(today);
  raw.id = String(fields.id ?? fields.entityId ?? state.counters.nextId++);
  raw.numeroEngagement = String(fields.numeroEngagement ?? state.counters.nextPoNumber++);
  Object.assign(raw, fields);
  raw.id = String(raw.id);
  raw.entityId = raw.id;
  raw.numeroEngagement = String(raw.numeroEngagement);
  raw.statusEngagement = String(raw.statusEngagement);
  if (!('valueSatut' in fields)) raw.valueSatut = D.STATUS_LABELS[raw.statusEngagement] || '';
  if ('montantEngage' in fields) {
    raw.montantEngage = Number(fields.montantEngage) || 0;
    if (!('montantHT' in fields)) raw.montantHT = raw.montantEngage.toFixed(3);
    if (!('montantTTC' in fields)) raw.montantTTC = raw.montantEngage.toFixed(3);
  }
  const base = D.capturedLine(today);
  const orderLines = (lines ?? [{}]).map((l) => {
    const lineId = String(state.counters.nextLineId++);
    const line = { ...base, id: lineId, idTemp: lineId, gridId: globalThis.crypto.randomUUID(), ...l };
    if (('quantite' in l || 'prixUnitaire' in l) && !('montantHT' in l)) line.montantHT = lineAmount(line.quantite, line.prixUnitaire);
    return line;
  });
  const order = { raw, lines: orderLines, docId: String(state.counters.nextDocId++), vdoc, invoices: (invoices || []).map((inv) => makeInvoice(state, inv)) };
  if (receipts) order.receiptStack = receipts.map((r) => ({ amount: Number(r.amount) || 0, date: r.date || '', by: r.by || '', lines: [] }));
  // Invoices VDoc's table knows that Talentia's history does not (1.98).
  if (vdocInvoices) order.vdocInvoices = vdocInvoices.map((inv) => makeInvoice(state, inv));
  if (vdocMail) order.vdocMail = structuredClone(vdocMail);
  order.texts = (texts || []).map((x) => makeText(state, order, x));
  return order;
}

// A PO's text as Talentia lists it (observed 2026-12-02): its dates as epoch ms (Paris midnights), no end as a far-future
// day, who wrote it "unknown"; ids count for every text of Talentia.
const NO_TEXT_END = 190288306800000;
const parisMidnight = (iso) => zonedMidnight(...iso.split('-').map(Number));
// A PO's texts are on it, or on its working copy once its view was opened (observed 2026-12-04).
const TEXT_OWN = 'EngEngagementEntete';
const TEXT_COPY = 'EngEngagementEnteteTravail';
const textKey = (x) => String(x.headers).split(';').join('_');
// The management unit the mock's texts belong to ("TESTUNIT": the user's context, portal-context.json appContextInfo).
const MANAGEMENT_UNIT = 'TESTUNIT';
// How a PO's working copy keys its texts: "<company>__<level>_<number>".
const copyKey = (order) => `${order?.raw.fkSociete || D.COMPANIES[0].ukCode}__2_${order?.raw.numeroEngagement}`;
function makeText(state, order, { name = 'Note', text = '', from, until = null, at = Date.now(), entityType = TEXT_OWN } = {}) {
  state.counters.nextTextId ??= 1;
  return {
    id: state.counters.nextTextId++, name, textAttachment: text, dateDebut: parisMidnight(from || dateParts().iso),
    dateFin: until ? parisMidnight(until) : NO_TEXT_END, textAttachmentType: 'NOTE', textAttachmentStatus: 'NOTE', creationDate: at, lastModifiedDate: at,
    createdBy: 'unknown', lastModifiedBy: 'unknown', entityType, entityId: order.raw.id, filter: MANAGEMENT_UNIT,
    headers: `${order.raw.fkSociete || D.COMPANIES[0].ukCode};;2;${order.raw.numeroEngagement}`,
    ...(entityType === TEXT_COPY ? { entityId: copyKey(order) } : {}),
  };
}

// An invoice of a PO's history: an accounting document whose one attachment is a link to the made-up invoice capture
// service the mock's settings name (lib/org-config.js DEMO_INVOICE_LINKS), as Talentia holds one in place of the file.
function makeInvoice(state, { number, date, amount, receipt = 1, link, due, paid } = {}) {
  state.counters.nextInvoiceId ??= 34000;
  state.counters.nextPieceId ??= 670000;
  state.counters.nextAttachmentId ??= 71000;
  const piece = String(state.counters.nextPieceId++);
  const id = String(state.counters.nextInvoiceId++);
  const href = link === undefined ? `https://invoices.demo.invalid/document/view/${base64(utf8(JSON.stringify({ applicationId: 'mock', fileId: Number(piece), checksum: id })))}` : link;
  const at = `${date || '2026-01-01'}T14:40:22.767+0000`;
  return {
    id, number: String(number ?? `000000${id}`.slice(-10)), date: date || '', amount: Number(amount) || 0, receipt, piece, ...(due ? { due } : {}), ...(paid ? { paid } : {}),
    attachments: href ? [{
      creationDate: at, createdBy: 'lchen', lastModifiedDate: at, lastModifiedBy: 'lchen', id: state.counters.nextAttachmentId++, attachment: href,
      name: href.slice(0, 100), entityId: piece, entityType: 'PieceComptable', delSrcFile: false, mimeType: 'text/plain', size: 0, locked: false, metadata: null,
    }] : [],
  };
}

const findOrder = (state, id) => state.orders.find((o) => o.raw.id === String(id ?? '')) || null;

// ---------------------------------------------------------------- HTTP sessions, windows, function sessions

function newCsrf() {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const bytes = randomBytes(32);
  let out = '';
  for (let i = 0; i < 32; i++) out += (i && i % 4 === 0 ? '-' : '') + alphabet[bytes[i] % alphabet.length];
  return out;
}

function newSession(state, signedIn = { idp: true, portal: true, finance: true, vdoc: true }) {
  const s = {
    id: hex(randomBytes(16)), csrf: newCsrf(), nextWindow: 0, windows: new Map(), functions: new Map(), lastFunction: null,
    ...signedIn, jwtoken: `mock-jwt.${hex(randomBytes(12))}`, tileParm: base64(randomBytes(18)),
  };
  state.sessions.set(s.id, s);
  return s;
}

function cookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

function resolveSession(state, req) {
  const id = cookies(req.headers.cookie)[COOKIE];
  if (id && state.sessions.has(id)) return state.sessions.get(id);
  if (!state.scenario.autoSignedIn || state.autoSuspended) return null;
  if (!state.defaultSession || !state.sessions.has(state.defaultSession.id)) state.defaultSession = newSession(state);
  return state.defaultSession;
}

// Function session N.M: criteria company, current page and the PO being entered or viewed.
function fnSession(s, sid) {
  const key = String(sid ?? '');
  let f = s.functions.get(key);
  if (!f) {
    f = { sid: key, company: null, page: 'function', entry: null, viewOrderId: null };
    s.functions.set(key, f);
  }
  s.lastFunction = f;
  return f;
}

// ---------------------------------------------------------------- responses

const BASE_HEADERS = Object.freeze({ Server: 'TalentiaSoftware', 'Cache-Control': 'no-cache, no-store' });
// Documented for /talentiafinance responses only (README §2).
const FINANCE_HEADERS = Object.freeze({
  'X-Frame-Options': 'SAMEORIGIN',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
});

// As captured on VDoc's host (2026-11-26).
const VDOC_HEADERS = Object.freeze({ 'X-Frame-Options': 'SAMEORIGIN', 'Cache-Control': 'no-store, no-cache, must-revalidate' });

const baseHeaders = (ctx) => (ctx.path === APP || ctx.path.startsWith(`${APP}/`) ? { ...BASE_HEADERS, ...FINANCE_HEADERS }
  : ctx.path.startsWith('/vdoc/') ? { ...BASE_HEADERS, ...VDOC_HEADERS } : BASE_HEADERS);

function send(ctx, status, body, type = 'text/html;charset=UTF-8', headers = {}) {
  if (ctx.entry) ctx.entry.status = status;
  const buf = utf8(body ?? '');
  ctx.res.writeHead(status, { ...baseHeaders(ctx), 'Content-Type': type, 'Content-Length': buf.length, ...headers });
  ctx.res.end(buf);
}

const html = (ctx, status, text) => send(ctx, status, text);
const xml = (ctx, text) => send(ctx, 200, text, 'text/xml;charset=UTF-8');
const json = (ctx, value, status = 200) => send(ctx, status, typeof value === 'string' ? value : JSON.stringify(value), 'application/json;charset=UTF-8');

function redirect(ctx, status, location, headers = {}) {
  if (ctx.entry) ctx.entry.status = status;
  ctx.res.writeHead(status, { ...baseHeaders(ctx), Location: location, 'Content-Length': 0, ...headers });
  ctx.res.end();
}

const jboss = (ctx, status = 500) => send(ctx, status, fixture('consultation-500.html').replace('Etat HTTP 500', `Etat HTTP ${status}`));
const talentia500 = (ctx) => send(ctx, 500, render(fixture('table-action-500.html'), {}, ctx.origin));
const notFound = (ctx) => jboss(ctx, 404);

// ---------------------------------------------------------------- request handling

const STATIC_TYPES = Object.freeze({
  js: 'application/javascript', css: 'text/css', png: 'image/png', svg: 'image/svg+xml', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', map: 'application/json',
});
const STATIC_RE = /\.(js|css|png|svg|jpe?g|gif|ico|woff2?|ttf|map)$/i;
const LOGGED_HEADERS = ['origin', 'referer', 'csrftoken', 'x-requested-with', 'content-type'];
export const MAX_BODY = 32 * 1024 * 1024;
const MAX_LOGGED = 10000;
const LOGGED_BYTES = 64 * 1024 * 1024;
const LOGGED_BODY = 1024 * 1024;
const REDACTED = '[redacted]';
// The control endpoints answer only with the host's secret (none in the demo: never).
const sameSecret = (given, secret) => !!secret && sameText(given, secret);
// What the log keeps of a body: no CSRF token, and at most LOGGED_BODY.
function loggedBody(type, body) {
  const kept = type.includes('application/x-www-form-urlencoded') ? body.replace(/(^|&)CSRFTOKEN=[^&]*/g, `$1CSRFTOKEN=${encodeURIComponent(REDACTED)}`) : body;
  return kept.length > LOGGED_BODY ? `${kept.slice(0, LOGGED_BODY)}…` : kept;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function safeDecode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

// One request: `req` { method, url (path and query), headers (lower-case names), body (bytes), origin (the address it was
// sent to) }; `res` { writeHead(status, headers), end(bytes), destroy() } (Node's response, or the demo's).
export async function handle(state, req, res, secret) {
  const raw = req.body || new Uint8Array(0);
  const body = textOf(raw);
  const url = new URL(req.url, 'https://mock.invalid');
  const ctx = {
    state, req, res, raw, body, url, query: url.searchParams,
    path: url.pathname.replace(/\/{2,}/g, '/'),
    origin: req.origin,
    entry: null, session: null, form: null, json: undefined,
  };
  const type = String(req.headers['content-type'] || '');
  if (type.includes('application/x-www-form-urlencoded')) ctx.form = new URLSearchParams(body);
  else if (body) {
    try { ctx.json = JSON.parse(body); } catch { ctx.json = undefined; }
  }

  if (ctx.path.startsWith('/__mock/')) {
    if (!sameSecret(req.headers['x-mock-secret'], secret)) return send(ctx, 403, 'The mock\'s control endpoints need its secret (header x-mock-secret).', 'text/plain;charset=UTF-8');
    return control(ctx);
  }
  if (STATIC_RE.test(ctx.path)) return send(ctx, 200, '', STATIC_TYPES[ctx.path.split('.').pop().toLowerCase()]);

  if (state.log) {
    const headers = {};
    for (const h of LOGGED_HEADERS) if (req.headers[h] !== undefined) headers[h] = h === 'csrftoken' ? REDACTED : req.headers[h];
    ctx.entry = { seq: ++state.counters.seq, time: new Date().toISOString(), method: req.method, path: req.url, headers, body: loggedBody(type, body), status: null };
    state.requests.push(ctx.entry);
    state.loggedBytes += ctx.entry.body.length;
    while (state.requests.length > MAX_LOGGED || (state.loggedBytes > LOGGED_BYTES && state.requests.length > 1)) state.loggedBytes -= state.requests.shift().body.length;
  }

  const expiry = state.scenario.expireAfter;
  if (expiry && expiry.path && (req.url.includes(expiry.path) || safeDecode(req.url).includes(expiry.path))) {
    state.expireMatches += 1;
    if (state.expireMatches >= Math.max(1, Number(expiry.count) || 1)) {
      expireAll(state);
      state.scenario.expireAfter = null;
      state.expireMatches = 0;
    }
  }
  if (state.scenario.latencyMs > 0) await sleep(state.scenario.latencyMs);
  ctx.session = resolveSession(state, req);

  if (ctx.path === '/') return redirect(ctx, 302, PORTAL_URL);
  if (ctx.path.startsWith('/talentiaAuth/')) return auth(ctx);
  if (ctx.path.startsWith('/talentiaAdmin/')) return portal(ctx);
  if (ctx.path.startsWith('/vdoc/')) return vdoc(ctx);
  if (ctx.path === VDOC.idp) return idp(ctx);
  if (ctx.path === APP || ctx.path.startsWith(`${APP}/`)) return finance(ctx);
  return notFound(ctx);
}

// OWASP CSRFGuard-like: form posts carry the CSRFTOKEN field, AJAX calls the CSRFTOKEN header.
function csrfGuard(ctx) {
  if (ctx.req.method === 'GET' || ctx.req.method === 'HEAD') return null;
  const p = ctx.path;
  if (p.startsWith(`${APP}/services/private/menu/`) || p.startsWith(`${APP}/services/private/portal/`)) return null;
  // Talentia's upload widget sends no token, and the upload works (observed 2026-11-27).
  if (p === PATHS.attachmentUpload) return null;
  if (p.startsWith(`${APP}/services/private/api/`) || p.endsWith('.jsp')) return 'ajax';
  if (p.endsWith('.action')) return 'form';
  return null;
}

function csrfValid(ctx, kind) {
  const token = ctx.session.csrf;
  if (kind === 'form') {
    const values = ctx.form ? ctx.form.getAll('CSRFTOKEN') : [];
    return values.length > 0 && values.every((v) => v === token);
  }
  return ctx.req.headers.csrftoken === token && ctx.req.headers['x-requested-with'] === 'XMLHttpRequest';
}

// A refused request rotates the token (observed) and lands on the 403 page.
function forbidden(ctx) {
  ctx.session.csrf = newCsrf();
  return redirect(ctx, 302, FORBIDDEN_URL);
}

function finance(ctx) {
  if (ctx.path === APP) return redirect(ctx, 302, `${APP}/`);
  if (ctx.path === PATHS.login) return html(ctx, 200, render(fixture('login-page.html'), {}, ctx.origin));
  if (!ctx.session?.finance) return redirect(ctx, 302, PATHS.login);
  const guard = csrfGuard(ctx);
  if (guard && !csrfValid(ctx, guard)) return forbidden(ctx);
  const handler = ROUTES.get(`${ctx.req.method} ${ctx.path}`);
  return handler ? handler(ctx) : notFound(ctx);
}

// The SSO sign-in of an organization: /talentiaAuth/sso/<its sign-in name>/login. The mock takes any name; it sends a browser
// that must sign in to the last one used (the mock organization's, MOCK_SIGN_IN, before any).
const SSO_LOGIN = /^\/talentiaAuth\/sso\/([A-Za-z0-9._-]{1,40})\/login$/;
const ssoUrl = (ctx) => `/talentiaAuth/sso/${ctx.state.signInName || MOCK_SIGN_IN}/login?url=${ctx.origin}/talentiaAdmin/authentification.jsf&http-method=POST`;

function auth(ctx) {
  const sso = ctx.req.method === 'GET' ? SSO_LOGIN.exec(ctx.path) : null;
  if (sso) {
    ctx.state.signInName = sso[1];
    const target = ctx.query.get('url') || `${ctx.origin}/talentiaAdmin/authentification.jsf`;
    // Identity provider still signed in: straight back to the portal, no Microsoft step (capture of 2026-11-20).
    if (ctx.session?.idp) {
      return html(ctx, 200, `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Talentia</title></head>
<body onload="document.forms[0].submit()"><form method="POST" action="${escapeHtml(target)}"><input type="hidden" name="token" value="MOCK"></form></body></html>
`);
    }
    return html(ctx, 200, `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Mock Microsoft sign-in</title></head>
<body>
<h1>Mock Microsoft sign-in</h1>
<p>Local Talentia mock: no identity provider is contacted. You will be signed in as ${escapeHtml(D.USER.name)} (${escapeHtml(D.USER.mail)}).</p>
<form method="POST" action="/talentiaAuth/callback?client_name=${sso[1]}">
<input type="hidden" name="RelayState" value="${escapeHtml(target)}">
<input type="hidden" name="SAMLResponse" value="MOCK">
<button type="submit" id="mock-signin">Sign in</button>
</form>
</body></html>
`);
  }
  if (ctx.req.method === 'POST' && ctx.path === '/talentiaAuth/callback') {
    const signedIn = { idp: true, portal: true, finance: ctx.state.scenario.financeSso === 'portal', vdoc: false };
    ctx.state.autoSuspended = false;
    if (ctx.session) {
      Object.assign(ctx.session, signedIn, { finance: ctx.session.finance || signedIn.finance, vdoc: !!ctx.session.vdoc });
      return redirect(ctx, 303, PORTAL_URL);
    }
    const s = newSession(ctx.state, signedIn);
    return redirect(ctx, 303, PORTAL_URL, { 'Set-Cookie': `${COOKIE}=${s.id}; Path=/; HttpOnly; SameSite=Lax` });
  }
  return notFound(ctx);
}

// The portal's applications (MyApps gadget): one tile per application, each a link to the SSOServlet hand-off.
function appTiles(ctx, s) {
  const tile = (app, label, parm) => `<tf-counter class="tf-counter"><div class="tf-counter__box"><div class="tf-counter__tile colored-bg" title="${app}">`
    + `<a href="${ctx.origin}/talentiaAdmin/SSOServlet?parm=${encodeURIComponent(parm)}" onclick="window.open(this.href);return false;" data-app="${app}">`
    + `<div class="tf-counter__data-container"><tf-text class="tf-counter__title" data-original-title="${label}" title=""><span aria-label="${label}" id="id" name="id">${label}</span></tf-text></div></a></div></div></tf-counter>`;
  return `<tf-groupbox class="tf-groupbox" title="MOCK_PROD"><fieldset><legend> MOCK_PROD </legend>`
    + `${ctx.state.scenario.financeSso === 'no_tile' ? '' : tile('TFIN3', 'FINANCE_MOCK_PROD', s.tileParm)}${tile('VDOC', 'MOOVAPPS_MOCK_PROD', `vdoc-${s.tileParm}`)}`
    + '</fieldset></tf-groupbox>';
}

function portal(ctx) {
  const { state } = ctx;
  // Authenticated by its token only: the portal's gadget server fetches it without the browser's cookies.
  if (ctx.req.method === 'GET' && ctx.path === '/talentiaAdmin/MyApps') {
    const s = [...state.sessions.values()].find((x) => x.portal && x.jwtoken === ctx.query.get('jwtoken'));
    if (!s) return redirect(ctx, 302, ssoUrl(ctx));
    return html(ctx, 200, `<html xmlns="http://www.w3.org/1999/xhtml"><head></head><body><div class="tf-section__content p-4">${appTiles(ctx, s)}</div></body></html>`);
  }
  const s = ctx.session;
  if (ctx.path === '/talentiaAdmin/authentification.jsf') {
    if (!s?.idp) return redirect(ctx, 302, ssoUrl(ctx));
    s.portal = true;
    if (state.scenario.financeSso === 'portal') s.finance = true;
    return redirect(ctx, 302, PORTAL_URL);
  }
  if (ctx.req.method !== 'GET') return notFound(ctx);
  if (!s?.portal) return redirect(ctx, 302, ssoUrl(ctx));
  const login = D.USER.login.toUpperCase();
  if (ctx.path === '/talentiaAdmin/resource/rest/userWS/currentUser') {
    return json(ctx, { currentUser: { actif: true, admin: false, login, organizationCode: 'DEFAUT', userGroups: [{ codeGroupe: 'FINANCE_MOCK_PROD' }, { codeGroupe: 'MOOVAPPS_MOCK_PROD' }] } });
  }
  if (ctx.path === `/talentiaAdmin/resource/rest/gadgets/getTabsForUser/${login}`) {
    return json(ctx, { tabs: { tabs: [{ id: 1, title: 'Page d’accueil', data: [
      { id: 'gadget_20', title: 'Mes applications', type: 'opensocial', url: `/gadgets/cross/applications/myapps.jsp?jwtoken=${s.jwtoken}` },
      { id: 'gadget_21', title: 'Mes dépôts', type: 'opensocial', url: '/gadgets/cross/mydepository.xml' },
    ] }, { title: login }] } });
  }
  if (ctx.path === '/talentiaAdmin/SSOServlet') {
    const parm = ctx.query.get('parm');
    // The VDOC tile hands over to VDoc (Inferred, like Finance's: the hand-off itself was never captured).
    if (parm === `vdoc-${s.tileParm}`) {
      s.vdoc = true;
      return redirect(ctx, 302, VDOC.home);
    }
    if (parm !== s.tileParm) return notFound(ctx);
    if (state.scenario.financeSso === 'refused') return redirect(ctx, 302, PATHS.login);
    s.finance = true;
    return redirect(ctx, 302, `${APP}/`);
  }
  if (ctx.path !== PORTAL_URL) return notFound(ctx);
  return html(ctx, 200, `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Portail</title></head>
<body><h1>Portail – Mes applications</h1>${appTiles(ctx, s)}</body></html>
`);
}

// ---------------------------------------------------------------- VDoc (Moovapps): pages read, and the list's group link

// Where VDoc's sign-in may send the browser back: a VDoc page of this host, else VDoc's home.
function vdocReturn(ctx, url) {
  try {
    const u = new URL(url || '', ctx.origin);
    if (u.origin === ctx.origin && u.pathname.startsWith('/vdoc/') && !u.pathname.startsWith('/vdoc/navigation/openid-connect-')) return `${u.pathname}${u.search}`;
  } catch { /* VDoc's home */ }
  return VDOC.home;
}

// Microsoft for VDoc's sign-in: back to VDoc at once (as observed on a company device), or after its sign-in page.
function idp(ctx) {
  const back = ctx.query.get('redirect_uri') || '';
  if (ctx.state.scenario.vdocSso === 'refused' && ctx.query.get('ok') !== '1') return html(ctx, 200, renderIdpSignIn(ctx.query));
  if (!back.startsWith(`${ctx.origin}${VDOC.signInDone}`)) return notFound(ctx);
  return redirect(ctx, 302, `${back}?code=mock-code&state=${encodeURIComponent(ctx.query.get('state') || '')}`);
}

// The orders list with the group this session shows; its links get new ids each time, as VDoc's do.
function vdocListPage(ctx) {
  const s = ctx.session;
  s.vdocTid = (s.vdocTid || 0) + 1;
  const tid = ctx.state.scenario.vdocSwitch === 'off' ? '' : String(s.vdocTid);
  return renderVdocList({ origin: ctx.origin, orders: ctx.state.orders, user: ctx.state.scenario.vdocUser, category: s.vdocGroup || ctx.state.scenario.vdocCategory, tid });
}

function vdoc(ctx) {
  const { state } = ctx;
  if (state.scenario.vdoc === 'down') return send(ctx, 503, '<html><body><h1>503 Service Unavailable</h1></body></html>');
  // VDoc's sign-in: off to Microsoft, then back with a code that opens VDoc's session.
  if (ctx.path === VDOC.signIn) {
    const query = new URLSearchParams({ scope: 'openid profile', response_type: 'code', redirect_uri: `${ctx.origin}${VDOC.signInDone}`, state: vdocReturn(ctx, ctx.query.get('url')) });
    return redirect(ctx, 302, `${VDOC.idp}?${query}`);
  }
  if (ctx.path === VDOC.signInDone) {
    if (ctx.query.get('code') !== 'mock-code') return html(ctx, 200, renderVdocSignedOut());
    const s = ctx.session || newSession(state, { idp: false, portal: false, finance: false, vdoc: true });
    s.vdoc = true;
    return redirect(ctx, 302, vdocReturn(ctx, ctx.query.get('state')), ctx.session ? {} : { 'Set-Cookie': `${COOKIE}=${s.id}; Path=/; HttpOnly; SameSite=Lax` });
  }
  // Signed out of VDoc: its sign-in page, on any page (observed: HTTP 200, no redirect).
  if (!ctx.session?.vdoc) return html(ctx, 200, renderVdocSignedOut());
  // The orders list's own group link (1.100): it changes the group this session's list shows, and answers that list.
  if (ctx.req.method === 'POST' && ctx.path === '/vdoc/navigation') {
    const s = ctx.session;
    const mailed = ctx.form && mailOrderOf(state.orders, ctx.form.get('NID'));
    if (mailed) return vdocMailPost(ctx, mailed);
    const picked = vdocPickedGroup(state.orders, String(s.vdocTid), ctx.form || new URLSearchParams());
    if (picked) s.vdocGroup = picked;
    return send(ctx, 200, renderVdocAnswer(vdocListPage(ctx)), 'text/xml;charset=UTF-8');
  }
  if (ctx.req.method !== 'GET') return notFound(ctx);
  if (ctx.path === '/vdoc/ping') return json(ctx, []);
  if (ctx.path === '/vdoc/navigation/sql') {
    const known = ctx.query.get('scopeURI') === VDOC_INVOICES.scope && ctx.query.get('commandId') === VDOC_INVOICES.table;
    // Observed: an unknown table answers HTTP 200 with an error.
    return json(ctx, known ? vdocInvoiceTable(state.orders, state.looseInvoices) : { error: { message: 'Unknown command' } });
  }
  const invoiced = ctx.path.startsWith(invoicePath('')) ? state.orders.find((o) => vdocRecord(o) && vdocInvoicesOf(o).some((i) => invoicePath(i.piece) === ctx.path)) : null;
  if (invoiced) return html(ctx, 200, renderVdocInvoice({ origin: ctx.origin, order: invoiced, user: state.scenario.vdocUser }));
  if (ctx.path === '/vdoc/navigation' && ctx.query.get('Controller') === 'DownloadDBFile') {
    const order = state.orders.find((o) => pdfKey(o) === ctx.query.get('key'));
    return order ? send(ctx, 200, MOCK_PDF, 'application/pdf') : send(ctx, 200, '', 'image/png');
  }
  if (ctx.path === VDOC.home) return html(ctx, 200, renderVdocOtherPage({ origin: ctx.origin, title: 'Accueil', user: state.scenario.vdocUser }));
  if (ctx.path === `${VDOC.app}/index`) {
    if (ctx.query.get('block') === VDOC.tasksBlock) return html(ctx, 200, renderVdocTasks({ origin: ctx.origin, orders: state.orders, user: state.scenario.vdocUser }));
    if (ctx.query.get('block') !== VDOC.listBlock || state.scenario.vdoc === 'other_page') return html(ctx, 200, renderVdocOtherPage({ origin: ctx.origin, user: state.scenario.vdocUser }));
    return html(ctx, 200, vdocListPage(ctx));
  }
  if (ctx.path.startsWith(VDOC.plugin)) return redirect(ctx, 302, `${documentPath(ctx.path.slice(VDOC.plugin.length))}${ctx.url.search}`);
  const doc = ctx.path.startsWith(documentPath('')) ? /^(\d+)$/.exec(ctx.path.slice(documentPath('').length)) : null;
  const order = doc ? state.orders.find((o) => o.docId === doc[1] && vdocRecord(o)) : null;
  if (order) {
    // Opened from the user's task: with the step's e-mail form, on a fresh screen.
    const task = vdocTask(order);
    const step = task && String(task.activityId) === ctx.query.get('activity') ? vdocMailStep(order) : null;
    if (step && ctx.session.mailContact) delete ctx.session.mailContact[order.docId];
    let shown = order;
    if (!step && order.vdocLate?.reads > 0) {
      order.vdocLate.reads -= 1;
      shown = { ...order, vdoc: order.vdocLate.vdoc, vdocMail: order.vdocLate.vdocMail };
    }
    return html(ctx, 200, renderVdocDocument({ origin: ctx.origin, order: shown, user: state.scenario.vdocUser, form: step ? vdocMailScreen(ctx, order, step) : '' }));
  }
  return notFound(ctx);
}

// The e-mail form of the order, with a new transaction id, as VDoc gives each screen.
function vdocMailScreen(ctx, order, step) {
  const s = ctx.session;
  s.mailTid = (s.mailTid || 0) + 1;
  return renderMailForm({ order, step, tid: String(s.mailTid), contact: s.mailContact?.[order.docId] || '', user: ctx.state.scenario.vdocUser || VDOC_USER });
}

// The e-mail form posted back: the step is prepared, a contact chosen (which writes the message) or the e-mail sent. A
// screen that is not the one last shown changes nothing.
function vdocMailPost(ctx, order) {
  const { state, form, session: s } = ctx;
  const origin = ctx.origin;
  const xmlAnswer = (body) => send(ctx, 200, body, 'text/xml;charset=UTF-8');
  const screen = () => {
    const step = vdocMailStep(order);
    const page = renderVdocDocument({ origin, order, user: state.scenario.vdocUser, form: step ? vdocMailScreen(ctx, order, step) : '' });
    return xmlAnswer(renderVdocMailAnswer({ page }));
  };
  const away = () => xmlAnswer(renderVdocMailAnswer({ redirect: `${origin}${VDOC.home}` }));
  const step = vdocMailStep(order);
  if (!step || !vdocTask(order)) return away();
  const tid = form.get('TID');
  if (tid !== String(s.mailTid)) return screen();
  const wid = form.get('WID');
  if (step === 'prepare') {
    if (wid === `WID_P_${tid}`) order.vdoc = { ...order.vdoc, state: MAIL_WAITING_STATE, step: MAIL_STEP, waitingFor: vdocRecord(order).waitingFor };
    return screen();
  }
  const mode = state.scenario.vdocMail;
  const picked = mode === 'refused' ? '' : mailContactKey(order, form.get(mailContactNames.key), form.get(mailContactNames.text));
  if (!wid) {
    s.mailContact = { ...s.mailContact, [order.docId]: picked };
    return screen();
  }
  if (wid !== `WID_S_${tid}` || !picked || picked !== s.mailContact?.[order.docId]) return screen();
  if (mode === 'expired') {
    s.vdoc = false;
    return html(ctx, 200, renderVdocSignedOut());
  }
  if (mode === 'dropped') return ctx.res.destroy();
  if (mode === 'not_sent') return away();
  if (state.scenario.vdocMailLate > 0) order.vdocLate = { reads: state.scenario.vdocMailLate, vdoc: order.vdoc, vdocMail: order.vdocMail };
  sendVdocMail(order, {
    contact: form.get(mailContactNames.text), subject: form.get(mailContactNames.subject),
    message: String(form.get(mailContactNames.message) || '').replace(/\r\n/g, '\n'),
  }, state.scenario.vdocUser || VDOC_USER);
  return mode === 'lost' ? ctx.res.destroy() : away();
}

function control(ctx) {
  const { state } = ctx;
  switch (`${ctx.req.method} ${ctx.path}`) {
    case 'GET /__mock/requests': return json(ctx, state.requests);
    case 'GET /__mock/state': return json(ctx, snapshot(state));
    case 'GET /__mock/scenario': return json(ctx, state.scenario);
    case 'POST /__mock/scenario':
      try {
        return json(ctx, setScenario(state, ctx.json || {}));
      } catch (err) {
        return json(ctx, { error: err.message }, 400);
      }
    case 'POST /__mock/reset': resetState(state); return json(ctx, { ok: true });
    case 'POST /__mock/expire': expireAll(state, ctx.json?.scope); return json(ctx, { ok: true });
    default: return json(ctx, { error: `Unknown mock endpoint ${ctx.req.method} ${ctx.path}` }, 404);
  }
}

function snapshot(state) {
  return {
    scenario: state.scenario,
    counters: { ...state.counters, sessions: state.sessions.size, requests: state.requests.length },
    locks: [...state.locks.keys()],
    orders: state.orders.map((o) => ({
      id: o.raw.id, number: o.raw.numeroEngagement, status: o.raw.statusEngagement, statusLabel: o.raw.valueSatut,
      amount: Number(o.raw.montantEngage) || 0, description: o.raw.libelle, company: o.raw.fkSociete, supplier: o.raw.fkFournisseur,
      department: o.raw.fkCodeService, nature: o.raw.fkNature, lines: o.lines, raw: o.raw, docId: o.docId, vdoc: vdocRecord(o),
    })),
  };
}

// ---------------------------------------------------------------- page rendering

function page(ctx, name, f, vars = {}) {
  return render(fixture(name), { CSRF: ctx.session.csrf, SID: f?.sid, ...vars }, ctx.origin);
}

// The PO list page also embeds the token, escaped, in a script. In the receipts function, its buttons go to its own
// criteria action, and the list it shows (f.listMode, observed 2026-11-30) turns its button into the way back:
// "Réceptionnés" → "Non réceptionnés" (id …selectNotRecept), "Soldés" → "Non soldés" (…selectNotSolde), "Tous" → "Défaut".
function listPage(ctx, f) {
  const escaped = ctx.session.csrf.replace(/-/g, '\\\\-');
  let text = page(ctx, 'list-page.html', f).replace(/'CSRFTOKEN': '[^']*'/, () => `'CSRFTOKEN': '${escaped}'`);
  if ((f.fn || 'ENGDE') === 'ENRDE') text = text.replaceAll('criteresENGDE.action?method=', 'criteresENRDE.action?method=');
  const turn = (id, next, label, nextLabel) => {
    text = text.replace(new RegExp(`(<button\\b[^>]*\\bid=")engEngagementEntete\\.${id}("[^>]*\\bname=")engEngagementEntete\\.${id}("[^>]*\\bvalue=")${label}("[^>]*>\\s*)${label}(</button>)`),
      `$1engEngagementEntete.${next}$2engEngagementEntete.${next}$3${nextLabel}$4${nextLabel}$5`);
  };
  if (f.listMode) turn('selectAll', 'selectDefault', 'Tous', 'Défaut');
  if (f.listMode === 'received') turn('selectRecept', 'selectNotRecept', 'Réceptionnés', 'Non réceptionnés');
  if (f.listMode === 'closed') turn('selectSolde', 'selectNotSolde', 'Soldés', 'Non soldés');
  return text;
}

// The receipts list's "Réceptionnés" and "Soldés" buttons (observed 2026-11-30): each shows the POs received in full, or
// the closed ones, in this window, and back to the usual list when pressed again. "Tous" (observed 2026-12-08) shows the
// three lists at once, the same way.
function listModeToggle(ctx) {
  const f = fnSession(ctx.session, ctx.query.get('sessionId'));
  const mode = { receptAction: 'received', soldeAction: 'closed', allAction: 'all' }[ctx.query.get('method')];
  // The PO management list's "Tous" (1.72, observed 2026-12-11): every PO, whatever its status, closed or not.
  if (ctx.path === PATHS.criteria) {
    if ((f.fn || 'ENGDE') !== 'ENGDE' || !f.company || mode !== 'all' || ctx.query.get('push') !== 'true') return talentia500(ctx);
    Object.assign(f, { listMode: f.listMode === 'all' ? null : 'all', page: 'list', entry: null, viewOrderId: null });
    return html(ctx, 200, listPage(ctx, f));
  }
  if ((f.fn || 'ENGDE') !== 'ENRDE' || !f.company || !mode || ctx.query.get('push') !== 'true') return talentia500(ctx);
  ctx.state.listModeToggles = (ctx.state.listModeToggles || 0) + 1;
  const next = f.listMode === mode || (mode === 'all' && ctx.state.scenario.allListBroken) ? null : mode;
  Object.assign(f, { listMode: next, page: 'list', entry: null, viewOrderId: null });
  return html(ctx, 200, listPage(ctx, f));
}
const isSolde = (o) => String(o.raw.isSolde) === 'true';

function setInputValue(text, id, value) {
  const re = new RegExp(`<input\\b[^>]*\\bid="${escapeRe(id)}"[^>]*>`);
  return text.replace(re, (tag) => tag.replace(/\bvalue="[^"]*"/, () => `value="${escapeHtml(value)}"`));
}

// Text shown next to a read-only code (e.g. the nature label after fkNature).
function setSymbolKey(text, inputId, label) {
  const at = text.search(new RegExp(`<input\\b[^>]*\\bid="${escapeRe(inputId)}"`));
  if (at < 0) return text;
  const re = /<span class="inner-symbolkey">[^<]*<\/span>/g;
  re.lastIndex = at;
  const m = re.exec(text);
  if (!m) return text;
  return text.slice(0, m.index) + `<span class="inner-symbolkey">${escapeHtml(label)}</span>` + text.slice(m.index + m[0].length);
}

function injectAlerts(text, messages) {
  const block = messages.map((m) => `<div class="alert alert-danger" role="alert">${escapeHtml(m)}</div>`).join('\n');
  const anchor = /<div class="container-fluid content-scrollable" id="tf-page-content">/;
  if (anchor.test(text)) return text.replace(anchor, (a) => `${a}\n${block}`);
  return text.replace(/<body\b[^>]*>/, (a) => `${a}\n${block}`);
}

// "19 440,00" as in the view page totals.
function frenchAmount(n) {
  const [int, dec] = (Number(n) || 0).toFixed(2).split('.');
  return `${int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')},${dec}`;
}

// Lines entry / view page of `order`: header block, PO number and the nature-bound line lookups.
function orderPage(ctx, name, f, order, { alerts = [], totals = false } = {}) {
  const r = order.raw;
  let text = page(ctx, name, f, { PO_NUMBER: r.numeroEngagement, PO_ID: encodeURIComponent(r.id), TODAY_FR: isoToFr(r.dateEngagement) });
  const inputs = {
    fkSociete: r.fkSociete, fkEtablissement: r.fkEtablissement, fkNature: r.fkNature, fkDemandeur: r.fkDemandeur,
    fkCodeService: r.fkCodeService, comLsweEngagementEnggestionEngEngagementEnteteTravail: r.libelle,
    fkTypeTiers: r.fkTypeTiers, fkFournisseur: r.fkFournisseur, fkFicheTiers: r.fkFicheTiers, raisonSocialeTiers: r.raisonSocialeTiers,
  };
  if (totals) Object.assign(inputs, { totalMontantHT: frenchAmount(r.montantEngage), totalMontantTTC: frenchAmount(r.montantTTC) });
  for (const [id, value] of Object.entries(inputs)) text = setInputValue(text, id, value ?? '');
  text = setSymbolKey(text, 'fkNature', D.findNature(r.fkNature)?.label ?? r.fkNature);
  // Its requester's name, as Talentia shows it beside the login (1.66: made-up, lib/demo/people.js).
  text = setSymbolKey(text, 'fkDemandeur', talentiaNameOf(r.fkDemandeur) || D.USER.name);
  text = text.split('CONTEXT_DATA|4:AUTRE').join(`CONTEXT_DATA|4:${r.fkNature}`);
  return alerts.length ? injectAlerts(text, alerts) : text;
}

function setXmlValues(text, values) {
  let out = text;
  for (const [id, value] of Object.entries(values)) {
    const re = new RegExp(`(<set-property\\s+id="${escapeRe(id)}"\\s+property="value"\\s+value=")[^"]*(")`, 'g');
    out = out.replace(re, (_, a, b) => `${a}${escapeXml(value)}${b}`);
  }
  return out;
}

// ---------------------------------------------------------------- windows and function sessions

function allocateWindow(ctx) {
  const s = ctx.session;
  const n = String(s.nextWindow++);
  s.windows.set(n, { nextFunction: 1 });
  return redirect(ctx, 302, `${APP}/dashboard.jsp?sessionId=${n}`);
}

function shellPage(ctx) {
  const sid = escapeHtml(ctx.query.get('sessionId') ?? '');
  return html(ctx, 200, `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Talentia Accounting (mock)</title></head>
<body>
<input type="hidden" name="CSRFTOKEN" value="${ctx.session.csrf}"/>
<h1>Talentia Accounting – mock</h1>
<p>Window session ${sid}: <a href="${APP}/dashboardFunction.action?function=ENGDE&amp;sessionId=${sid}">ENGDE - Gestion des engagements</a></p>
</body></html>
`);
}

function wrapperPage(ctx) {
  if (ctx.query.get('contentPage') === '/error/403.jsp') {
    return html(ctx, 200, render(fixture('error-403.html'), { CSRF: ctx.session.csrf }, ctx.origin));
  }
  return shellPage(ctx);
}

function menuFunctions(ctx) {
  const n = ctx.query.get('sessionId') ?? '0';
  let items = JSON.parse(fixture('menu-function.json').replace(/sessionId=0(?=["&])/g, `sessionId=${n}`));
  if (!ctx.state.scenario.access) items = items.filter((i) => i.option !== 'ENGDE');
  if (!ctx.state.scenario.receptionAccess) items = items.filter((i) => i.option !== 'ENRDE');
  const wanted = (ctx.json?.filter?.filters || []).map((f) => String(f?.value ?? '').toLowerCase()).filter(Boolean);
  if (wanted.length) items = items.filter((i) => wanted.some((w) => i.option.toLowerCase() === w || i.label.toLowerCase().includes(w)));
  return json(ctx, items);
}

function portalContext(ctx) {
  const n = ctx.query.get('sessionId') ?? '0';
  const text = render(fixture('portal-context.json'), {}, ctx.origin)
    .replace(/sessionId=0(?=["&])/g, `sessionId=${n}`)
    .replace('"sessionId":"0"', `"sessionId":${JSON.stringify(n)}`);
  const { person } = ctx.state.scenario;
  if (!person) return json(ctx, text);
  const context = JSON.parse(text);
  return json(ctx, { ...context, user: { ...context.user, ...person } });
}

function openFunction(ctx) {
  const s = ctx.session;
  const n = ctx.query.get('sessionId') ?? '';
  const fn = ctx.query.get('function');
  if (fn === 'USERS' && /^\d+$/.test(n)) return openUsers(ctx, n);
  const allowed = (fn === 'ENGDE' && ctx.state.scenario.access) || (fn === 'ENRDE' && ctx.state.scenario.receptionAccess);
  if (!allowed || !/^\d+$/.test(n)) return redirect(ctx, 302, FORBIDDEN_URL);
  if (!s.windows.has(n)) s.windows.set(n, {});
  s.windowOpens = (s.windowOpens || 0) + 1;
  // Production: a window holds ONE function session, always N.1. Opening a function (again, or another one)
  // replaces its state, so two clients sharing a window overwrite each other (observed 2026-11-26).
  const sid = `${n}.1`;
  const f = { sid, fn, company: null, page: 'function', entry: null, viewOrderId: null };
  s.functions.set(sid, f);
  s.lastFunction = f;
  return redirect(ctx, 302, `${APP}/engagement/filtreSaisieManager.action?fonction=${fn}&init=true&dash=true&fnct=${fn}&option=${fn}&sessionId=${sid}&top=true&push=true`);
}

// Talentia's USERS (Gestion des utilisateurs, 1.66, observed 2026-12-09, docs §7.9): its page (a CSRF token), then its
// list (users/listview), every user at once whatever the paging asked. Refused (usersDenied): login/accessDenied, as other
// administration functions answered (observed), in the window's function session, with a token: only where it lands
// says it is not USERS.
function openUsers(ctx, n) {
  const s = ctx.session;
  if (!s.windows.has(n)) s.windows.set(n, {});
  const sid = `${n}.1`;
  const f = { sid, fn: 'USERS', company: null, page: ctx.state.scenario.usersDenied ? 'denied' : 'users', entry: null, viewOrderId: null };
  s.functions.set(sid, f);
  s.lastFunction = f;
  if (ctx.state.scenario.usersDenied) return redirect(ctx, 302, `${APP}/exploitation/control.action?path=login/accessDenied&sessionId=${sid}`);
  return redirect(ctx, 302, `${APP}/dashboard/user.action?action=prepare&dash=true&fnct=USERS&option=USERS&sessionId=${sid}&top=true&push=true`);
}

const smallPage = (ctx, title, body) => `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${title}</title></head><body>
<input type="hidden" name="CSRFTOKEN" value="${ctx.session.csrf}"/>${body}</body></html>`;

function usersPage(ctx) {
  const f = ctx.session.functions.get(ctx.query.get('sessionId') ?? '');
  if (!f || f.fn !== 'USERS' || f.page !== 'users' || ctx.query.get('action') !== 'prepare') return redirect(ctx, 302, FORBIDDEN_URL);
  return html(ctx, 200, smallPage(ctx, 'Gestion des utilisateurs', '<div id="userlist" class="tswe-list"></div>'));
}

function accessDenied(ctx) {
  if (ctx.query.get('path') !== 'login/accessDenied') return notFound(ctx);
  return html(ctx, 200, smallPage(ctx, 'Talentia Finance',
    '<div class="alert alert-warning">Votre niveau de sécurité vous interdit d\'accèder à la fonction suivante : USERS</div>'));
}

function listUsers(ctx) {
  const f = ctx.session.functions.get(ctx.query.get('sessionId') ?? '');
  const b = ctx.json;
  if (!f || f.fn !== 'USERS' || f.page !== 'users' || b?.componentId !== 'userlist' || b.collectionName !== 'com.lswe.dashboard.user.USER_LIST' || b.sessionId !== f.sid) return jboss(ctx);
  const rows = ctx.state.scenario.usersEmpty ? [] : demoUserRows(ctx.state.orders.flatMap((o) => [o.raw.fkDemandeur, o.raw.createdBy, o.raw.receptionBy]));
  return json(ctx, { total: rows.length, data: rows, aggregates: {} });
}

function functionPage(ctx) {
  const f = fnSession(ctx.session, ctx.query.get('sessionId'));
  f.page = 'function';
  return html(ctx, 200, page(ctx, 'function-page.html', f));
}

function selectCriteria(ctx) {
  const f = fnSession(ctx.session, ctx.query.get('sessionId'));
  // Each function posts its own criteria action and code (criteresENGDE/ENGDE, criteresENRDE/ENRDE).
  const fn = ctx.path === PATHS.criteriaReception ? 'ENRDE' : 'ENGDE';
  const sent = [ctx.form.get('fkCodeFonction'), ctx.form.get('_currentTransaction')].filter(Boolean);
  if ((f.fn || 'ENGDE') !== fn || sent.some((v) => v !== fn)) return jboss(ctx);
  // Its five company fields (1.71, observed 2026-12-11: filled 1 and 2, or 2 and 3 with 1 empty): the list holds every
  // company named.
  const companies = [...new Set([1, 2, 3, 4, 5].map((i) => (ctx.form.get(`fkSociete${i}`) || '').trim()).filter(Boolean))];
  const refused = ctx.state.scenario.companyRefused || [];
  const bad = companies.filter((c) => !D.findCompany(c) || refused.includes(c));
  if (!companies.length || bad.length) {
    return html(ctx, 200, injectAlerts(page(ctx, 'function-page.html', f), (bad.length ? bad : ['(vide)']).map((c) => `L'unité comptable ${c} n'existe pas.`)));
  }
  const company = companies[0];
  Object.assign(f, { company, companies, page: 'list', entry: null, viewOrderId: null, listMode: ctx.state.scenario.validerKeepsMode ? f.listMode : null });
  f.criteriaOpens = ctx.session.windowOpens || 0;
  return html(ctx, 200, listPage(ctx, f));
}

function controlAction(ctx) {
  const f = fnSession(ctx.session, ctx.query.get('sessionId'));
  switch (ctx.query.get('path')) {
    case 'engEngagementEntete/create':
      Object.assign(f, { page: 'create', entry: null, viewOrderId: null });
      return html(ctx, 200, page(ctx, 'create-page.html', f));
    case 'engEngagementEntete/search':
      Object.assign(f, { page: 'list', entry: null, viewOrderId: null });
      return html(ctx, 200, listPage(ctx, f));
    case 'engEngde/criteresEngde':
      f.page = 'function';
      return html(ctx, 200, page(ctx, 'function-page.html', f));
    default:
      return notFound(ctx);
  }
}

// ---------------------------------------------------------------- PO list

function listCell(field, value) {
  const scale = D.LIST_NUMBER_FORMAT[field];
  if (field === 'montantReception' && !Number(value)) return '0';
  if (scale !== undefined) return (Number(value) || 0).toFixed(scale);
  // A tab in a label is sent as it is, not escaped (observed 2026-12-11: a label pasted with "•\t", which made the answer
  // invalid JSON).
  const text = value == null ? '' : String(value);
  return `"${text.replace(/[\\"]/g, '\\$&').replace(/[\u0000-\u0008\u000a-\u001f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}"`;
}

// One row → flat `rows` (as captured); several rows → array of arrays.
function tsweList(orders, total) {
  if (!orders.length) return `{"total":${total},"additionalData":[],"aggregates":{},"data":{"fields":[],"rows":[]}}`;
  // Production sends one flat array of fields.length × rows values (observed with 1 and 44 rows).
  // Whether a PO has texts, as Talentia's "hasTexte" says it: those on the PO itself only (observed 2026-12-09: false
  // once they moved to its working copy).
  const cells = orders.flatMap((o) => D.LIST_FIELDS.map((f) => listCell(f, f === 'hasTexte' && Array.isArray(o.texts) ? String(o.texts.some((x) => (x.entityType || TEXT_OWN) === TEXT_OWN)) : o.raw[f])));
  return `{"total":${total},"additionalData":[],"aggregates":{},"data":{"fields":${JSON.stringify(D.LIST_FIELDS)},"rows":[${cells.join(',')}]}}`;
}

async function listOrders(ctx) {
  const request = ctx.json || {};
  if (request.collectionName && request.collectionName !== D.LIST_COLLECTION) return jboss(ctx);
  const f = fnSession(ctx.session, ctx.query.get('sessionId') || request.sessionId);
  const failures = ctx.state.scenario.listFailures;
  const fn = f.fn || 'ENGDE';
  if (fn === 'ENRDE' && ctx.state.scenario.receptionListDelayMs > 0) await sleep(ctx.state.scenario.receptionListDelayMs);
  if (fn === 'ENRDE' && f.listMode === 'all' && ctx.state.scenario.allListDelayMs > 0) await sleep(ctx.state.scenario.allListDelayMs);
  if (failures?.[fn] > 0) {
    ctx.state.scenario.listFailures = { ...failures, [fn]: failures[fn] - 1 };
    return jboss(ctx);
  }
  // A window opened since this one's criteria: the entry list answered empty, as Talentia did (observed 2026-12-10).
  if (fn === 'ENGDE' && ctx.state.scenario.windowRace) {
    await sleep(60);
    if ((ctx.session.windowOpens || 0) !== f.criteriaOpens) return send(ctx, 200, tsweList([], 0), 'application/x-tswe-list;charset=UTF-8');
  }
  // The list only exists after the selection criteria (company) were applied in this function session.
  // ENGDE lists POs being entered or approved (0, 8); ENRDE lists approved POs still to receive (2).
  // In ENRDE, its POs received in full (status 3) and its closed ones are lists of their own (f.listMode); "Tous" is
  // the three at once.
  const toReceive = (o) => o.raw.statusEngagement === '2' && !isSolde(o) && Number(o.raw.montantReception || 0) < Number(o.raw.montantEngage || 0);
  const receivedInFull = (o) => o.raw.statusEngagement === '3' && !isSolde(o);
  const inScope = (f.fn || 'ENGDE') !== 'ENRDE' ? (f.listMode === 'all' ? () => true : (o) => ['0', '8'].includes(o.raw.statusEngagement))
    : f.listMode === 'received' ? receivedInFull
      : f.listMode === 'closed' ? isSolde
        : f.listMode === 'all' ? (o) => toReceive(o) || receivedInFull(o) || isSolde(o) : toReceive;
  const listed = f.companies || (f.company ? [f.company] : []);
  let orders = listed.length ? ctx.state.orders.filter((o) => listed.includes(o.raw.fkSociete) && inScope(o)) : [];
  if (fn === 'ENRDE' && f.listMode === 'all' && (ctx.state.scenario.listFailCompanies || []).some((c) => listed.includes(c))) return jboss(ctx);
  // A plain comparison (1.79): lists of tens of thousands of POs, sorted at each page.
  for (const sort of [...(request.isort || [])].reverse()) {
    const dir = sort?.dir === 'desc' ? -1 : 1;
    const key = (o) => String(o.raw[sort.field] ?? '');
    orders = [...orders].sort((a, b) => { const x = key(a); const y = key(b); return dir * (x < y ? -1 : x > y ? 1 : 0); });
  }
  const skip = Number(request.skip) || 0;
  const asked = Number(request.take ?? request.pageSize) || 50;
  const take = ctx.state.scenario.listPageMax > 0 ? Math.min(asked, ctx.state.scenario.listPageMax) : asked;
  return send(ctx, 200, tsweList(orders.slice(skip, skip + take), orders.length), 'application/x-tswe-list;charset=UTF-8');
}

function listAction(ctx) {
  const id = ctx.json?.id ?? ctx.json?.entityId;
  if (id == null || id === '') return jboss(ctx);
  const sid = ctx.query.get('sessionId') ?? '';
  const f = fnSession(ctx.session, sid);
  if (ctx.query.get('currentTransaction') !== (f.fn || 'ENGDE')) return jboss(ctx);
  // Observed: an old page's listaction answered the JBoss 500 page (its token was no longer current, Inferred).
  if (ctx.state.scenario.listaction500 > 0) {
    ctx.state.scenario.listaction500 -= 1;
    return jboss(ctx);
  }
  const offered = JSON.parse(render(fixture('listaction.json'), { PO_ID: encodeURIComponent(String(id)), SID: sid }));
  if ((f.fn || 'ENGDE') === 'ENRDE') {
    const order = findOrder(ctx.state, id);
    offered.data = enrdeActions(id, sid, {
      view: ctx.state.scenario.receptionActions === 'view', received: Number(order?.raw.montantReception) > 0, status: order?.raw.statusEngagement, closed: !!order && isSolde(order),
      blocked: String(order?.raw.isBloque) === 'true', total: !ctx.state.scenario.totalHidden, final: !ctx.state.scenario.finalHidden,
    });
  } else if (f.listMode === 'all') {
    const order = findOrder(ctx.state, id);
    offered.data = engdeAllActions(id, sid, { solder: !!order && ['2', '3'].includes(order.raw.statusEngagement) && !isSolde(order) && !ctx.state.scenario.solderHidden });
  }
  return json(ctx, offered);
}

// ---------------------------------------------------------------- new PO form callbacks and lookups

// The *.jsp callbacks act on the function session named by ?sessionId=. Production answers the Talentia
// "Erreur 500: Erreur interne serveur" page when it is missing (observed with PO Boost 1.0.0).
function jspSession(ctx) {
  const sid = ctx.query.get('sessionId');
  const f = sid && ctx.session.functions.has(sid) ? ctx.session.functions.get(sid) : null;
  return f && f.page === 'create' ? f : null;
}

// Lookups and grid calls need the page that rendered them to still be the session's current page.
function onPage(ctx, sid, pages) {
  const f = sid && ctx.session.functions.get(String(sid));
  return f && pages.includes(f.page) ? f : null;
}

function onLoad(ctx) {
  const f = jspSession(ctx);
  if (!f) return talentia500(ctx);
  const company = ctx.state.scenario.formCompany || f.company || D.COMPANIES[0].ukCode;
  return xml(ctx, setXmlValues(render(fixture('onEngdeLoad.xml')), { fkSociete: company }));
}

function onService(ctx) {
  if (!jspSession(ctx)) return talentia500(ctx);
  const dep = D.findDepartment(ctx.form?.get('fkCodeServiceValue'));
  const values = {
    adresse1Travaux: '', adresse2Travaux: '', adresse3Travaux: '', codePostalTravaux: '', villeTravaux: '',
    fkCompte: '', fkRubrique: '', fkCompteLibelle: '', fkRubriqueLibelle: '', fkCodeServiceLibelle: dep?.label ?? '',
    ...dep?.delivery,
  };
  for (let i = 0; i < 10; i++) {
    values[`fkAxe${i}`] = dep?.axes[i]?.[0] ?? '';
    values[`fkAxe${i}Libelle`] = dep?.axes[i]?.[1] ?? '';
  }
  return xml(ctx, setXmlValues(fixture('oncomboFkCodeServicechange.xml'), values));
}

function onNature(ctx) {
  if (!jspSession(ctx)) return talentia500(ctx);
  const nature = D.findNature(ctx.form?.get('fkNatureValue'));
  let text = setXmlValues(fixture('oncomboNaturechange.xml'), { natureLibelle: nature?.label ?? '', isReceptionManuelle: nature?.manualReceipt ? '1' : '0' });
  // Manual receipt is forced (and locked) only for AUTRE.
  if (!nature?.manualReceipt) text = text.replace(/(<set-property id="isReceptionManuelle" property="disabled" value=")true(")/, '$1false$2');
  return xml(ctx, text);
}

function onSupplier(ctx) {
  if (!jspSession(ctx)) return talentia500(ctx);
  const s = D.findSupplier(ctx.form?.get('fkFournisseurValue'));
  return xml(ctx, setXmlValues(fixture('oncomboFkFournisseurchange.xml'), {
    fkFournisseur: s?.code ?? '', raisonSocialeTiers: s?.name ?? '', adresse1Tiers: s?.address[0] ?? '', adresse2Tiers: s?.address[1] ?? '',
    adresse3Tiers: s?.address[2] ?? '', codePostalTiers: s?.postalCode ?? '', villeTiers: s?.city ?? '', fkTypeTiers: s?.type ?? '', emailTiers: s?.email ?? '',
    // Scenario supplierAs: what Talentia answers from now on (another code, a new name or address).
    ...(ctx.state.scenario.supplierAs || {}),
  }));
}

// "a=1,b=2,a=1,b=2" → { a: '1', b: '2' }
function contextValues(text) {
  const out = {};
  for (const part of String(text || '').split(',')) {
    const i = part.indexOf('=');
    if (i > 0 && !(part.slice(0, i) in out)) out[part.slice(0, i)] = part.slice(i + 1);
  }
  return out;
}

function dropdowns(ctx) {
  const body = ctx.json;
  if (body && typeof body.criteriaKey === 'string' && /_Utilisateur$/.test(body.criteriaKey)) return userLookup(ctx, body);
  if (body && /^textAttachment(Type|Status)$/.test(body.reference) && body.collectionName) return textDropdown(ctx, fnSession(ctx.session, ctx.query.get('sessionId')), body);
  // The criteria page's company field (1.71): the companies the user may list.
  if (body?.reference === 'fkSociete1' && /getSocietesValidesWithFamilleSecurite/.test(body.finderParams || '')) return companyChoices(ctx);
  if (!onPage(ctx, ctx.query.get('sessionId'), ['create', 'lines', 'view'])) return jboss(ctx);
  // Payloads are copied from the rendered page; a hand-made one without finderParams is not understood.
  if (!body || typeof body.reference !== 'string' || typeof body.finderParams !== 'string') return jboss(ctx);
  let data;
  if (body.reference === 'fkNature') {
    const depCode = contextValues(body.contextParameters).fkCodeServiceValue || '';
    const dep = D.findDepartment(depCode);
    const allowed = !depCode ? D.NATURES.map((n) => n.code) : dep ? dep.natures : [];
    data = D.NATURES.filter((n) => allowed.includes(n.code)).map((n) => n.row);
  } else if (body.reference === '_lswe_isReceptionManuelle') {
    data = JSON.parse(fixture('dropdown-isReceptionManuelle.json')).data;
  } else if (body.reference === 'fkTypeTiers' || /^fkTypeTiers(Debut|Fin)$/.test(body.reference)) {
    data = JSON.parse(fixture('dropdown-typeTiers.json')).data;
  } else if (body.reference === 'fkUniteOeuvre') {
    data = D.UNITS;
  } else if (/^fkSociete\d?$/.test(body.reference)) {
    data = D.COMPANIES;
  } else {
    data = [];
  }
  return json(ctx, { total: data.length, data, additionalData: null, aggregates: null });
}

// The companies the criteria page's company field offers (1.71, scenario companyChoices), on that page only.
function companyChoices(ctx) {
  if (!onPage(ctx, ctx.query.get('sessionId'), ['function', 'list'])) return jboss(ctx);
  const how = ctx.state.scenario.companyChoices;
  if (how === 'refused') return jboss(ctx);
  const codes = Array.isArray(how) ? how : [D.COMPANIES[0].ukCode];
  const data = D.COMPANIES.filter((c) => codes.includes(c.ukCode));
  return json(ctx, { total: data.length, data, additionalData: null, aggregates: null });
}

// The users the criteria page's requester picker lists (1.66, Inferred: never captured): the made-up people of
// lib/demo/people.js and every login the mock's POs name, by login; { ukCode, libelleUtilisateur ("LAST First") }.
function userLookup(ctx, body) {
  const how = ctx.state.scenario.userLookup;
  if (how === 'refused' || !onPage(ctx, ctx.query.get('sessionId'), ['function', 'list'])) return jboss(ctx);
  const logins = new Set(Object.keys(DEMO_PEOPLE));
  for (const o of ctx.state.orders) for (const v of [o.raw.fkDemandeur, o.raw.createdBy, o.raw.receptionBy]) if (v) logins.add(String(v).toLowerCase());
  const users = how === 'empty' ? [] : [...logins].sort().map((ukCode) => ({ ukCode, libelleUtilisateur: talentiaNameOf(ukCode) }));
  const size = Number(body.pageSize) || 0;
  const page = Number(body.page) || 0;
  const rows = size > 0 ? users.slice(page * size, (page + 1) * size) : how === 'paged' ? users.slice(0, 3) : users;
  return json(ctx, { total: users.length, data: rows, additionalData: null, aggregates: null });
}

const natureOfPayload = (body) => (/(?:^|\|)4:([^|]+)/.exec(body?.contextParameters?.listParametersValues || '') || [])[1] || '';
const categoryInNature = (code, nature) => !!D.findCategory(code) && (!nature || D.findCategory(code).natures.includes(nature));

function consultation(ctx) {
  const scenario = ctx.state.scenario;
  if (scenario.consultation500Once) {
    scenario.consultation500Once = false;
    return jboss(ctx);
  }
  if (!onPage(ctx, ctx.query.get('sessionId'), ['create', 'lines', 'view'])) return jboss(ctx);
  const body = ctx.json;
  if (!body || typeof body.property !== 'string' || !body.consultationId) return jboss(ctx);
  // Production answers the JBoss 500 page when a date parameter of the lookup is empty (supplier lookup).
  const dates = [body.dateDebut, body.dateFin, ...(body.allParameters || [])].filter((p) => p && p.type === 'dom' && /^date/i.test(p.name || ''));
  if (dates.some((p) => !p.value)) return jboss(ctx);
  const param = (name) => {
    const p = [...(body.parameters || []), ...(body.allParameters || [])].find((x) => x && x.name === name);
    return p?.value == null ? '' : String(p.value);
  };
  const nature = natureOfPayload(body);
  let items = [];
  let extended = false;
  switch (body.property) {
    case 'fkCodeService':
      if (!body.collection || body.collection === 'services') {
        items = [...D.DEPARTMENTS, ...Array.from({ length: scenario.moreDepartments || 0 }, (_, i) => D.extraDepartment(i + 1))]
          .map((d) => ({ keys: [d.code, d.label], row: D.serviceRow(d) }));
      }
      break;
    case 'fkFournisseur': {
      const type = param('fkTypeTiers');
      extended = true;
      items = D.SUPPLIERS.filter((s) => !type || s.type === type).map((s) => ({ keys: [s.code, s.name, s.short], row: D.supplierRow(s) }));
      break;
    }
    case 'fkCategorie':
      items = D.CATEGORIES.filter((c) => !nature || c.natures.includes(nature)).map((c) => ({ keys: [c.code, c.label], row: c.row }));
      break;
    case 'fkFamille': {
      const cat = param('fkCategorie');
      items = D.SUBCATEGORIES.filter((s) => (cat ? s.category === cat : categoryInNature(s.category, nature)))
        .map((s) => ({ keys: [s.code, s.label], row: s.row }));
      break;
    }
    case 'fkArticle': {
      const cat = param('fkCategorie');
      const fam = param('fkFamille');
      items = D.ARTICLES.filter((a) => (!fam || a.subcategory === fam) && (!cat || a.category === cat) && categoryInNature(a.category, nature))
        .map((a) => ({ keys: [a.code, a.label], row: a.row }));
      break;
    }
    default:
      items = [];
  }
  const search = String(body.search ?? '').trim().toLowerCase();
  const matches = search ? items.filter((i) => i.keys.some((k) => String(k ?? '').toLowerCase().includes(search))) : items;
  const pageSize = Number(body.pageSize) > 0 ? Number(body.pageSize) : 30;
  const pageNo = Number(body.page) || 0;
  return json(ctx, {
    total: matches.length, page: pageNo, rows: matches.slice(pageNo * pageSize, (pageNo + 1) * pageSize).map((i) => i.row),
    criterias: [], keys: [], extendedCriteriaAvailable: extended, status: 'SUCCESSFUL',
  });
}

// ---------------------------------------------------------------- WRITE 1: PO header

function validateHeader(form) {
  const v = (k) => (form.get(k) ?? '').trim();
  const errors = [];
  if (form.get('validate') !== 'Valider') errors.push("Le formulaire n'a pas été validé.");
  if (!D.findCompany(v('fkSociete'))) errors.push(`L'unité comptable ${v('fkSociete') || '(vide)'} n'existe pas.`);
  if (!v('fkDemandeur')) errors.push('Le demandeur est obligatoire.');
  const dep = D.findDepartment(v('fkCodeService'));
  if (!v('fkCodeService')) errors.push('Le service est obligatoire.');
  else if (!dep) errors.push(`Le service ${v('fkCodeService')} n'existe pas.`);
  const nature = D.findNature(v('fkNature'));
  if (!v('fkNature')) errors.push('La nature est obligatoire.');
  else if (!nature) errors.push(`La nature ${v('fkNature')} n'existe pas.`);
  else if (dep && !dep.natures.includes(nature.code)) errors.push(`La nature ${nature.code} n'est pas autorisée pour le service ${dep.code}.`);
  const libelle = form.get('libelle') ?? '';
  if (!libelle.trim()) errors.push('Le libellé est obligatoire.');
  else if (libelle.length > 50) errors.push('Le libellé ne doit pas dépasser 50 caractères.');
  if (!isValidFrDate(v('dateEngagement'))) errors.push('La date doit être au format jj/mm/aaaa.');
  if (!isValidFrDate(v('dateRealisation'))) errors.push('La date de réalisation doit être au format jj/mm/aaaa.');
  if (!v('fkFournisseur')) errors.push('Le fournisseur est obligatoire.');
  else if (!D.findSupplier(v('fkFournisseur'))) errors.push(`Le fournisseur ${v('fkFournisseur')} n'existe pas.`);
  if ((form.get('texteEntete') ?? '').length > 1024) errors.push("Le texte d'entête ne doit pas dépasser 1024 caractères.");
  return errors;
}

function createOrder(state, form, f) {
  const today = dateParts();
  const v = (k) => form.get(k) ?? '';
  const supplier = D.findSupplier(v('fkFournisseur'));
  const id = String(state.counters.nextId++);
  const raw = D.capturedOrderRaw(today);
  Object.assign(raw, {
    id, entityId: id, numeroEngagement: String(state.counters.nextPoNumber++), statusEngagement: '0', valueSatut: D.STATUS_LABELS[0],
    fkSociete: v('fkSociete'), fkEtablissement: v('fkEtablissement'), niveauEngagement: v('niveauEngagement') || '2',
    fkDemandeur: v('fkDemandeur'), fkEmetteur: v('fkDemandeur'), userSecurite: v('fkDemandeur'),
    fkCodeService: v('fkCodeService'), fkNature: v('fkNature'), libelle: v('libelle'),
    dateEngagement: frToIso(v('dateEngagement')), dateRealisation: frToIso(v('dateRealisation')),
    isReceptionManuelle: v('isReceptionManuelle') === '1' ? 'true' : 'false',
    fkCodeDevise: v('fkCodeDevise'), dateConversion: v('dateConversion'), fkCompte: v('fkCompte'), fkRubrique: v('fkRubrique'),
    fkTypeTiers: v('fkTypeTiers') || supplier.type, fkFournisseur: supplier.code, fkFicheTiers: v('fkFicheTiers'),
    raisonSocialeTiers: v('raisonSocialeTiers') || supplier.name, libelleTiersCourt: supplier.short,
    adresse1Tiers: v('adresse1Tiers'), adresse2Tiers: v('adresse2Tiers'), adresse3Tiers: v('adresse3Tiers'),
    codePostalTiers: v('codePostalTiers'), villeTiers: v('villeTiers'), emailTiers: v('emailTiers'), texteEmail: v('texteEmail'),
    dateResiliation: v('dateResiliation'), fkGestionnaire: v('fkGestionnaire'), interlocuteur: v('interlocuteur'),
    numeroTelephone: v('numeroTelephone'), codeAdresse: v('codeAdresse'), adresse1Travaux: v('adresse1Travaux'),
    adresse2Travaux: v('adresse2Travaux'), adresse3Travaux: v('adresse3Travaux'), codePostalTravaux: v('codePostalTravaux'),
    villeTravaux: v('villeTravaux'), texteEntete: v('texteEntete'), textePied: v('textePied'),
    montantEngage: 0, montantHT: '0.000', montantTTC: '0.000',
    createdBy: D.USER.id, lastModifiedBy: D.USER.id, creationDate: `${today.iso} ${today.time}`, lastModifiedDate: `${today.iso} ${today.time}`,
  });
  for (let i = 0; i < 10; i++) raw[`fkAxe${i}`] = v(`fkAxe${i}`);
  const order = { raw, lines: [] };
  state.orders.push(order);
  f.entry = { orderId: id, rows: [newEntryRow(state, raw)] };
  Object.assign(f, { page: 'lines', viewOrderId: null });
  return order;
}

// A blank working-copy line with the header defaults (axes, realization date).
function newEntryRow(state, raw) {
  const idTemp = state.counters.nextIdTemp;
  state.counters.nextIdTemp += 2;
  return D.newLineRow({ idTemp: String(idTemp), idTempAna: String(idTemp + 1), dateRealisation: raw.dateRealisation, axes: [0, 1, 2, 3].map((i) => raw[`fkAxe${i}`]) });
}

function createHeader(ctx) {
  if (!onPage(ctx, ctx.query.get('sessionId') || ctx.form.get('sessionId'), ['create'])) return talentia500(ctx);
  const f = fnSession(ctx.session, ctx.query.get('sessionId') || ctx.form.get('sessionId'));
  // Observed: "Annuler" on the header form answers like a refused CSRF check.
  if (ctx.form.has('org.apache.struts.taglib.html.CANCEL')) return forbidden(ctx);
  const errors = validateHeader(ctx.form);
  if (ctx.state.scenario.headerReject) errors.unshift(String(ctx.state.scenario.headerReject));
  if (errors.length) return html(ctx, 200, injectAlerts(page(ctx, 'create-page.html', f), errors));
  const order = createOrder(ctx.state, ctx.form, f);
  const outcome = ctx.state.scenario.headerOutcome;
  if (outcome === '500') return jboss(ctx);
  if (outcome === 'incomplete') {
    const page = orderPage(ctx, 'lines-page.html', f, order).replace(/name="validEng"/g, 'name="validEngLocked"');
    return html(ctx, 200, injectAlerts(page, ['Budget insuffisant pour cette commande']));
  }
  return html(ctx, 200, orderPage(ctx, 'lines-page.html', f, order));
}

// ---------------------------------------------------------------- PO lines working copy

function gridCell(value, column, scaled) {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number') return scaled && D.GRID_SCALED.has(column) ? value.toFixed(3) : String(value);
  return JSON.stringify(value);
}

// x-tswe-json with array elisions for empty cells, exactly like the captured reads.
function tsweGrid(lines, scaled) {
  const rows = lines.map((l) => {
    const info = [String(l.idTemp), l.gridId, ...D.ROW_INFO_TAIL];
    return `[${JSON.stringify(info)},${D.GRID_COLUMNS.slice(1).map((c) => gridCell(l[c], c, scaled)).join(',')}]`;
  });
  const body = rows.length === 1 ? rows[0] : `[${rows.join(',')}]`;
  return `{"total":${lines.length},"data":{"columns":${JSON.stringify(D.GRID_COLUMNS)},"editableColumns":${JSON.stringify(D.GRID_EDITABLE)},"rows":${body}}}`;
}

function readLines(ctx) {
  if (ctx.json?.collectionName && ctx.json.collectionName !== D.LINES_COLLECTION) return jboss(ctx);
  if (!onPage(ctx, ctx.query.get('sessionId') || ctx.json?.session, ['lines', 'view', 'receipt'])) return jboss(ctx);
  const f = fnSession(ctx.session, ctx.query.get('sessionId') || ctx.json?.session);
  if (f.receipt) return send(ctx, 200, receiptGrid(f.receipt.rows), 'application/x-tswe-json;charset=UTF-8');
  let lines = [];
  let scaled = false;
  if (f.entry) {
    lines = f.entry.rows;
  } else if (f.viewOrderId) {
    lines = findOrder(ctx.state, f.viewOrderId)?.lines || [];
    scaled = true;
  }
  return send(ctx, 200, tsweGrid(lines, scaled), 'application/x-tswe-json;charset=UTF-8');
}

let rowTemplate = null;

function rowObject(order, row, status, message, modified) {
  rowTemplate ||= D.rowObjectTemplate();
  const o = structuredClone(rowTemplate);
  const r = order.raw;
  for (const c of D.GRID_COLUMNS.slice(1)) o[c] = row[c];
  Object.assign(o, {
    numeroEngagement: Number(r.numeroEngagement), statusEngagement: r.statusEngagement, fkSociete: r.fkSociete,
    fkEtablissement: r.fkEtablissement || '', fkNature: r.fkNature, niveauEngagement: r.niveauEngagement || '2',
    montantHTInitial: row.montantHTInitial, isEcritureEnErreur: status === 'error',
  });
  Object.assign(o.engEngagementLigneAnaTravails[0], {
    idTemp: row.idTempAna, fkUniteOeuvre: row.fkUniteOeuvre, fkRubrique: row.fkRubrique, fkAxe0: row.fkAxe0, fkAxe1: row.fkAxe1,
    fkAxe2: row.fkAxe2, fkAxe3: row.fkAxe3, montantHT: row.montantHT, montantHTInitial: row.montantHTInitial,
    prixUnitaire: row.prixUnitaire, quantite: row.quantite, action: row.action === 'update' ? 'update' : 'create',
  });
  o.tsweRowInfo = {
    ...o.tsweRowInfo, status, statusMessage: message, highlightedFields: [], modifiedFields: modified,
    businessId: row.idTemp, gridId: row.gridId, newRow: false,
  };
  return o;
}

// Grid numbers: raw numbers, or French text ("19 440,00" with U+00A0). null = not a number.
function parseNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const s = String(value ?? '').replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  if (s === '') return 0;
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

const numberParam = (raw, text) => (raw !== undefined && raw !== null && raw !== '' ? parseNumber(raw) : parseNumber(text));
const trimmed = (v) => (v == null ? '' : String(v).trim());

function codesProblem(r, nature) {
  if (r.fkCategorie && !categoryInNature(r.fkCategorie, nature)) return `La catégorie ${r.fkCategorie} n'est pas autorisée pour la nature ${nature}.`;
  if (r.fkFamille && D.findSubcategory(r.fkFamille)?.category !== r.fkCategorie) return `La sous-catégorie ${r.fkFamille} n'appartient pas à la catégorie ${r.fkCategorie || '(vide)'}.`;
  if (r.fkArticle && D.findArticle(r.fkArticle)?.subcategory !== r.fkFamille) return `L'article ${r.fkArticle} n'appartient pas à la sous-catégorie ${r.fkFamille || '(vide)'}.`;
  if (r.fkUniteOeuvre && !D.findUnit(r.fkUniteOeuvre)) return `Unité d'œuvre inconnue : ${r.fkUniteOeuvre}.`;
  if ((r.libelle || '').length > 50) return 'Le libellé ne doit pas dépasser 50 caractères.';
  return null;
}

// `change`: one field edited in the grid; the server derives dependent values. Returns an error message or null.
function applyChange(ctx, order, row, p) {
  const field = p.__fieldName;
  const failure = ctx.state.scenario.lineError;
  if (failure && failure.field === field) return failure.message || `Valeur refusée (${field}).`;
  const next = { ...row };
  switch (field) {
    case 'fkCategorie':
      Object.assign(next, { fkCategorie: trimmed(p.fkCategorieValue ?? p.fkCategorie), fkFamille: '', fkArticle: '', referenceExterne: '' });
      break;
    case 'fkFamille':
      next.fkFamille = trimmed(p.fkFamilleValue ?? p.fkFamille);
      if (next.fkArticle && D.findArticle(next.fkArticle)?.subcategory !== next.fkFamille) next.fkArticle = '';
      break;
    case 'fkArticle': {
      next.fkArticle = trimmed(p.fkArticle ?? p.fkArticleId ?? p.fkArticleValue);
      const article = D.findArticle(next.fkArticle);
      if (article) Object.assign(next, { fkCompte: article.account, fkRubrique: article.rubrique, referenceExterne: article.label, ...(article.unit ? { fkUniteOeuvre: article.unit } : {}) });
      break;
    }
    case 'libelle':
      next.libelle = p.libelle == null ? '' : String(p.libelle);
      break;
    case 'fkUniteOeuvre':
      if ('fkUniteOeuvre' in p) next.fkUniteOeuvre = trimmed(p.fkUniteOeuvre);
      break;
    case 'quantite':
    case 'prixUnitaire': {
      const q = numberParam(p.quantiteId, p.quantite);
      const price = numberParam(p.prixUnitaireId, p.prixUnitaire);
      if (q === null || price === null) return `Valeur numérique invalide (${field}).`;
      Object.assign(next, { oldQuantite: row.quantite, oldPrixUnitaire: row.prixUnitaire, oldMontantHT: row.montantHT, quantite: q, prixUnitaire: price, montantHT: lineAmount(q, price) });
      break;
    }
    default:
      if (field && field in p) next[field] = p[field];
  }
  const problem = codesProblem(next, order.raw.fkNature);
  if (problem) return problem;
  Object.assign(row, next);
  return null;
}

const UPDATE_TEXT_FIELDS = ['dateExclusion', 'dateRealisation', 'exclusionCommentaire', 'fkArticle', 'fkAxe0', 'fkAxe1', 'fkAxe2', 'fkAxe3',
  'fkCategorie', 'fkCodeTVA', 'fkCompte', 'fkFamille', 'fkMotifExclusion', 'fkRubrique', 'fkUniteOeuvre', 'libelle', 'libelleCreditDebit',
  'libelleMotifExclusion', 'referenceExterne', 'texteLigne'];

// `update`: the whole row as the grid holds it. Amounts are always recomputed (the UI may send a stale montantHT).
function applyUpdate(ctx, order, row, p) {
  const next = { ...row };
  for (const k of UPDATE_TEXT_FIELDS) if (k in p) next[k] = p[k] == null ? null : String(p[k]);
  if ('fkSens' in p) next.fkSens = Number(p.fkSens) || 1;
  for (const k of ['quantite', 'prixUnitaire', 'oldQuantite', 'oldPrixUnitaire', 'oldMontantHT']) {
    if (!(k in p)) continue;
    const n = parseNumber(p[k]);
    if (n === null) return `Valeur numérique invalide pour ${k} : ${p[k]}.`;
    next[k] = n;
  }
  const problem = codesProblem(next, order.raw.fkNature);
  if (problem) return problem;
  // Values derived from the item are kept when the grid posts them back empty (as captured). Scenario
  // `referenceKept: false`: a Talentia that puts its own external reference back whatever the grid sends.
  const article = next.fkArticle ? D.findArticle(next.fkArticle) : null;
  if (article) {
    next.fkCompte ||= article.account;
    next.fkRubrique ||= article.rubrique;
    next.referenceExterne ||= article.label;
    if (ctx.state.scenario.referenceKept === false) next.referenceExterne = article.label;
  }
  next.montantHT = lineAmount(next.quantite, next.prixUnitaire);
  next.action = 'update';
  Object.assign(row, next);
  return null;
}

function rowStatus(ctx, type, params, row, error, count) {
  if (error) return { status: 'error', message: error };
  const message = count === 1 ? '1 champ modifie' : `${count} champs modifies`;
  if (ctx.state.scenario.rowStatus !== 'production') return { status: 'refresh', message };
  // Captured behavior: plain inputs and the category refresh; other steps validate the (incomplete) row.
  if (type === 'change' && (params.__fieldName === 'fkCategorie' || params.__ajaxUrl === 'onTableInputChanged.jsp')) return { status: 'refresh', message };
  if (!row.fkArticle) return { status: 'error', message: "L'article est obligatoire" };
  if (!(row.montantHT > 0)) return { status: 'error', message: 'Le montant est obligatoire' };
  return { status: null, message };
}

const TRACKED = [...D.GRID_COLUMNS.slice(1)];

function updateLines(ctx) {
  const f = fnSession(ctx.session, ctx.query.get('sessionId'));
  if (f.receipt) return updateReceiptLines(ctx, f);
  const body = ctx.json;
  if (!f.entry || !body || body.collectionName !== D.LINES_COLLECTION || !Array.isArray(body.operations)) return jboss(ctx);
  const order = findOrder(ctx.state, f.entry.orderId);
  // Captured: with a submit in the batch, the update entry comes back with row: null.
  const withSubmit = body.operations.some((op) => op?.type === 'submit');
  const updates = [];
  for (const op of body.operations) {
    if (op?.type === 'submit') {
      updates.push({ type: 'update', rowIndex: -1, row: null, redirectParam: op.params ?? null, redirect: op.path ?? null, externalUpdates: [] });
      continue;
    }
    const params = op?.params || {};
    const rowIndex = Number(params.__rowIndex ?? 0);
    const row = f.entry.rows[rowIndex];
    if (!row) return jboss(ctx);
    if (op?.type === 'action' && params.__action === 'create_with_default') {
      // Inferred: the grid waits for a redirection that reloads the lines page with one more line.
      if (ctx.state.scenario.addLine === 'fail') {
        updates.push({ type: 'update', rowIndex, row: rowObject(order, row, null, null, []), redirectParam: null, redirect: null, externalUpdates: [] });
        continue;
      }
      const sid = ctx.query.get('sessionId');
      updates.push({
        type: 'update', rowIndex, row: null, externalUpdates: [], redirect: `${PATHS.tableAction}?sessionId=${sid}`,
        redirectParam: { sessionId: sid, __formName: 'submitForm', CSRFTOKEN: ctx.session.csrf, __formJveName: 'engEngagementLigneTravailForm', __action: 'create_with_default', __rowIndex: String(rowIndex) },
      });
      continue;
    }
    if (op?.type !== 'change' && op?.type !== 'update') return jboss(ctx);
    const before = { ...row };
    const error = op.type === 'change' ? applyChange(ctx, order, row, params) : applyUpdate(ctx, order, row, params);
    const modified = TRACKED.filter((k) => before[k] !== row[k]).sort();
    const { status, message } = rowStatus(ctx, op.type, params, row, error, modified.length);
    updates.push({
      type: 'update', rowIndex, row: withSubmit && status !== 'error' ? null : rowObject(order, row, status, message, modified),
      redirectParam: null, redirect: null, externalUpdates: [],
    });
  }
  return json(ctx, { updates });
}

// ---------------------------------------------------------------- WRITE 2: "Valider l'engagement"

function saveValidatedLines(state, order, rows) {
  const today = dateParts();
  order.lines = rows.map((row) => {
    const lineId = String(state.counters.nextLineId++);
    const line = Object.fromEntries(D.GRID_COLUMNS.slice(1).map((c) => [c, row[c] === '' ? null : row[c]]));
    return Object.assign(line, {
      id: lineId, idTemp: lineId, action: null, gridId: globalThis.crypto.randomUUID(),
      oldQuantite: row.quantite, oldPrixUnitaire: row.prixUnitaire, oldMontantHT: row.montantHT,
      quantiteSolde: row.quantite, montantSolde: row.montantHT, quantiteReceptionne: 0, montantReceptionne: 0,
    });
  });
  const amount = round2(order.lines.reduce((sum, l) => sum + (Number(l.montantHT) || 0), 0));
  Object.assign(order.raw, {
    statusEngagement: '8', valueSatut: D.STATUS_LABELS[8], montantEngage: amount, montantHT: amount.toFixed(3), montantTTC: amount.toFixed(3),
    lastModifiedDate: `${today.iso} ${today.time}`,
  });
}

function tableAction(ctx) {
  const { state } = ctx;
  const f = fnSession(ctx.session, ctx.query.get('sessionId') || ctx.form.get('sessionId'));
  const order = f.entry ? findOrder(state, f.entry.orderId) : null;
  if (!order) return talentia500(ctx);
  if (ctx.form.get('__action') === 'create_with_default') {
    if (state.scenario.addLine === 'renumber') {
      for (const row of f.entry.rows) {
        const idTemp = state.counters.nextIdTemp;
        state.counters.nextIdTemp += 2;
        Object.assign(row, { idTemp: String(idTemp), idTempAna: String(idTemp + 1) });
      }
    }
    f.entry.rows.push(newEntryRow(state, order.raw));
    return html(ctx, 200, orderPage(ctx, 'lines-page.html', f, order));
  }
  if (!ctx.form.has('validEng')) return html(ctx, 200, orderPage(ctx, 'lines-page.html', f, order));
  const rows = f.entry.rows;
  const problem = rows.map((row) => (!row.fkArticle ? "L'article est obligatoire" : !(row.montantHT > 0) ? 'Le montant est obligatoire' : null)).find(Boolean);
  if (problem) return html(ctx, 200, orderPage(ctx, 'lines-page.html', f, order, { alerts: [problem] }));
  const mode = String(state.scenario.validateResponse);
  if (mode === 'fail') return talentia500(ctx);
  saveValidatedLines(state, order, rows);
  Object.assign(f, { entry: null, page: 'list' });
  if (mode === '200') return html(ctx, 200, listPage(ctx, f));
  return talentia500(ctx);
}

// ---------------------------------------------------------------- read-only view of a PO

function viewOrder(ctx) {
  if (ctx.query.get('FROM_MENU_RECEPTION_PARTIELLE') === 'true') return receiptPage(ctx);
  // "Réception avec blocage" (1.77, observed 2026-12-15): the same receipt page, a final receipt.
  if (ctx.query.get('FROM_MENU_RECEPTION_BLOCAGE') === 'true') return receiptPage(ctx, { final: true });
  if (ctx.query.get('FROM_MENU_RECEPTION_TOTALE') === 'true') return totalReceiptPage(ctx);
  if (ctx.query.has('FROM_MENU_RECEPTION_TOTALE') || ctx.query.has('FROM_MENU_RECEPTION_BLOCAGE')) return talentia500(ctx);
  const f = fnSession(ctx.session, ctx.query.get('sessionId'));
  const order = findOrder(ctx.state, ctx.query.get('id'));
  if (!order) return talentia500(ctx);
  Object.assign(f, { viewOrderId: order.raw.id, entry: null, page: 'view' });
  // Its working copy made again: Talentia moves the PO's texts to it, ids kept (observed 2026-12-04).
  // Its working copy keys them by their header, not the PO's id (observed: "<company>__<level>_<number>").
  if (ctx.query.get('INIT_ENG_TRAVAIL') === 'INIT_ENG_TRAVAIL') for (const x of order.texts || []) Object.assign(x, { entityType: TEXT_COPY, entityId: textKey(x) });
  return html(ctx, 200, orderPage(ctx, 'view-page.html', f, order, { totals: true }));
}

// ---------------------------------------------------------------- receipts (ENRDE, observed 2026-11-27)

// The row actions of ENRDE as captured, in that order;
// "Réception Annulation" only once something was received.
// A PO received in full (status 3, observed 2026-11-30; after a "Réception totale" too, observed 2026-12-15): its view,
// history, attachments, texts and "Réception Annulation" only; after a final receipt ("Réception avec blocage", status 3
// with isBloque, observed 2026-12-15): its view, history, attachments and texts only; a closed one (not captured): no
// receipt action.
function enrdeActions(id, sid, { view, received, status = '2', closed = false, blocked = false, total = true, final = true }) {
  const open = String(status) === '2' && !closed;
  const base = '/engagement/enggestion/engagement/enggestion';
  const q = encodeURIComponent(String(id));
  const action = (text, url) => ({
    text, nonInternationalizedText: text, cssClass: null, spriteCssClass: null, url, absoluteUrl: null, content: null, imageUrl: null,
    behavior: null, onclick: null, tableAction: null,
  });
  return [
    view ? action('Visualiser', `${base}/engEngagementLigne/initSaisie.action?id=${q}&sessionId=${sid}&operation=view&INIT_ENG_TRAVAIL=INIT_ENG_TRAVAIL`) : null,
    action('Révision', `${base}/engEngagementEntete/revision.action?id=${q}&sessionId=${sid}&push=true`),
    action('Pièces jointes', `${base}/visualisationEngagement/piecesJointes.action?entityName=EngEngagementEntete&id=${q}&sessionId=${sid}&TEMP_ATTACHMENT=false&push=true`),
    action('Textes', `${base}/visualisationEngagement/textes.action?entityName=EngEngagementEntete&id=${q}&sessionId=${sid}&TEMP_ATTACHMENT=false&push=true`),
    open && final ? action('Réception avec blocage', `${base}/engEngagementLigne/initSaisie.action?FROM_MENU_RECEPTION_BLOCAGE=true&id=${q}&sessionId=${sid}`) : null,
    open ? action('Réception partielle', `${base}/engEngagementLigne/initSaisie.action?id=${q}&sessionId=${sid}&FROM_MENU_RECEPTION_PARTIELLE=true`) : null,
    open && total ? action('Réception totale', `${base}/engEngagementLigne/initSaisie.action?FROM_MENU_RECEPTION_TOTALE=true&id=${q}&sessionId=${sid}&operation=create&push=true`) : null,
    received && !closed && !blocked ? action('Réception Annulation', `${base}/engEngagementLigne/receptionAnnulation.action?id=${q}&sessionId=${sid}&push=true`) : null,
  ].filter(Boolean);
}

// The row menu of the PO management list's "Tous" (1.72, observed 2026-12-11): "Solder" last, for a PO approved or
// received not closed yet.
function engdeAllActions(id, sid, { solder }) {
  const base = '/engagement/enggestion/engagement/enggestion';
  const q = encodeURIComponent(String(id));
  const action = (text, url) => ({
    text, nonInternationalizedText: text, cssClass: null, spriteCssClass: null, url, absoluteUrl: null, content: null, imageUrl: null,
    behavior: null, onclick: null, tableAction: null,
  });
  return [
    action('Visualiser', `${base}/engEngagementLigne/initSaisie.action?id=${q}&sessionId=${sid}&operation=view&INIT_ENG_TRAVAIL=INIT_ENG_TRAVAIL`),
    action('Copier', `${base}/engEngagementLigne/initSaisie.action?id=${q}&sessionId=${sid}&operation=copy`),
    action('Editer', `${base}/engEngagementEntete/editer.action?id=${q}&sessionId=${sid}&push=true`),
    action('Révision', `${base}/engEngagementEntete/revision.action?id=${q}&sessionId=${sid}&push=true`),
    action('Pièces jointes', `${base}/visualisationEngagement/piecesJointes.action?entityName=EngEngagementEntete&id=${q}&sessionId=${sid}&TEMP_ATTACHMENT=false&push=true`),
    action('Textes', `${base}/visualisationEngagement/textes.action?entityName=EngEngagementEntete&id=${q}&sessionId=${sid}&TEMP_ATTACHMENT=false&push=true`),
    solder ? action('Solder', `${base}/engEngagementEntete/solder.action?id=${q}&sessionId=${sid}&push=true`) : null,
  ].filter(Boolean);
}

// "Solder" (1.72, observed 2026-12-11): closes the PO at once (isSolde, dateSolde today), no form, no token, no message;
// answers the list page, its usual list. Scenario `solder`: null (closes), 'fail' (HTTP 500, nothing), 'lost' (closes,
// then HTTP 500), 'redirect' (a redirect, nothing), 'ignore' (the list page, nothing closed), 'refused' (the list page
// with an alert, nothing).
function solderPo(ctx) {
  ctx.state.solderCalls = (ctx.state.solderCalls || 0) + 1;
  const f = fnSession(ctx.session, ctx.query.get('sessionId'));
  const order = findOrder(ctx.state, ctx.query.get('id'));
  const how = ctx.state.scenario.solder;
  if (!f || (f.fn || 'ENGDE') !== 'ENGDE' || !order || ctx.query.get('push') !== 'true' || how === 'fail') return talentia500(ctx);
  if (how === 'redirect') return redirect(ctx, 302, FORBIDDEN_URL);
  if (how === 'refused') {
    Object.assign(f, { listMode: null, page: 'list' });
    return html(ctx, 200, injectAlerts(listPage(ctx, f), ['Solde impossible.']));
  }
  if (how !== 'ignore' && ['2', '3'].includes(order.raw.statusEngagement) && !isSolde(order)) {
    Object.assign(order.raw, { isSolde: 'true', dateSolde: dateParts().iso });
    ctx.state.solded = [...(ctx.state.solded || []), order.raw.numeroEngagement];
  }
  if (how === 'lost') return talentia500(ctx);
  Object.assign(f, { listMode: null, page: 'list', entry: null, viewOrderId: null });
  return html(ctx, 200, listPage(ctx, f));
}

const RECEIPT_COLUMNS = Object.freeze(['tsweRowInfo', 'id', 'idTemp', 'action', 'oldMontantHT', 'oldQuantite', 'oldPrixUnitaire', 'fkCategorie', 'fkFamille',
  'fkArticle', 'referenceExterne', 'libelle', 'dateRealisation', 'quantite', 'fkUniteOeuvre', 'prixUnitaire', 'montantHT', 'fkSens', 'fkCodeTVA', 'quantiteSolde',
  'montantSolde', 'quantiteRecu', 'quantiteRefus', 'motifRefus', 'montantRecu', 'quantiteReceptionne', 'montantReceptionne', 'fkRubrique', 'fkCompte', 'fkAxe0',
  'fkAxe1', 'fkAxe2', 'fkAxe3', 'fkAxe4', 'fkAxe5', 'fkAxe6', 'fkAxe7', 'fkAxe8', 'fkAxe9', 'fkMotifExclusion', 'libelleMotifExclusion', 'exclusionCommentaire',
  'dateExclusion', 'texteLigne']);
const RECEIPT_EDITABLE = Object.freeze(['tsweRowInfo', 'fkArticle', 'referenceExterne', 'libelle', 'dateRealisation', 'quantite', 'fkUniteOeuvre', 'montantHT',
  'quantiteSolde', 'montantSolde', 'quantiteRecu', 'quantiteRefus', 'motifRefus', 'montantRecu', 'quantiteReceptionne', 'montantReceptionne']);
// Observed on quantity lines: only the received and refused quantities and the refusal's reason can be entered.
const RECEIPT_ACCESSES = Object.freeze(['always', 'never', 'never', 'never', 'never', 'never', 'never', 'never', 'never', 'never',
  'onCreateUpdateCopyOnly', 'onCreateUpdateCopyOnly', 'onCreateUpdateCopyOnly', 'never', 'never', 'never']);
const RECEIPT_OPEN = new Set(['quantiteRecu', 'quantiteRefus', 'motifRefus', 'fkCompte', 'fkRubrique']);
// Observed on lines received by amount (quantity 0: licenses, fixed-price work, 2026-11-28): only the amount received.
const RECEIPT_ACCESSES_AMOUNT = Object.freeze(['always', 'never', 'never', 'never', 'never', 'never', 'never', 'never', 'never', 'never',
  'never', 'never', 'never', 'onCreateUpdateCopyOnly', 'never', 'never']);
const RECEIPT_OPEN_AMOUNT = new Set(['montantRecu', 'fkCompte', 'fkRubrique']);
const byAmountRow = (r) => !(Number(r.quantite) > 0) && Number(r.montantHT) > 0;
const OVER_RECEIPT = 'Le montant à réceptionner ne peut pas être supérieur au montant attendu';
const round3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
const frAmount = (n) => {
  const v = round2(n);
  const [int, frac] = Math.abs(v).toFixed(2).split('.');
  return `${v < 0 ? '-' : ''}${int.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')},${frac}`;
};
const toReceive = (order) => String(order.raw.statusEngagement) === '2' && Number(order.raw.montantReception || 0) < Number(order.raw.montantEngage || 0);

// What a line received before: its own receipts, or (one line, none of its own) the PO's.
function receivedBefore(order, line) {
  const own = Number(line.montantReceptionne) || 0;
  const fromPo = order.lines.length === 1 && !own ? Number(order.raw.montantReception) || 0 : 0;
  const amount = own || fromPo;
  const price = Number(line.prixUnitaire) || 0;
  return { amount, qty: own ? Number(line.quantiteReceptionne) || 0 : price ? round3(fromPo / price) : 0 };
}

// "Réception partielle": the receipt page, and the working copy of the PO's lines for this receipt (what is still
// expected; this receipt starts at 0, observed).
function receiptPage(ctx, { final = false } = {}) {
  const f = fnSession(ctx.session, ctx.query.get('sessionId'));
  const order = findOrder(ctx.state, ctx.query.get('id'));
  if (!order || f.fn !== 'ENRDE' || !toReceive(order)) return talentia500(ctx);
  if (ctx.state.scenario.receiptPage === 'list') {
    return html(ctx, 200, injectAlerts(listPage(ctx, f), ['Cet engagement est en cours de modification par un autre utilisateur.']));
  }
  // Locked by a receipt page left open, whoever opened it: the list page and Talentia's alert (observed).
  if (ctx.state.locks.has(order.raw.id)) {
    const number = String(order.raw.numeroEngagement).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    // As captured: a <label>, after the list's search page.
    const alert = `<div>\n<label class="alert alert-danger" role="alert">\n<strong>Attention, engagement verrouillé, gestion impossible : numéro =  ${number}</strong>\n</label></div>`;
    return html(ctx, 200, listPage(ctx, f).replace(/<\/body>/i, `${alert}\n</body>`));
  }
  ctx.state.locks.set(order.raw.id, f.sid);
  // A line with nothing left to receive is not on the receipt page (observed 2026-11-28: a PO of 3 lines showed 2).
  const rows = order.lines.filter((line) => round2((Number(line.montantHT) || 0) - receivedBefore(order, line).amount) > 0).map((line) => {
    const before = receivedBefore(order, line);
    return {
      ...structuredClone(line), lineId: line.id,
      quantiteSolde: round3((Number(line.quantite) || 0) - before.qty), montantSolde: round2((Number(line.montantHT) || 0) - before.amount),
      quantiteRecu: 0, quantiteRefus: 0, motifRefus: '', montantRecu: 0, quantiteReceptionne: 0, montantReceptionne: 0, status: null, message: '',
    };
  });
  f.receipt = { orderId: order.raw.id, date: dateParts().fr, rows, final };
  const formSid = ctx.state.scenario.receiptPage === 'otherWindow' ? `${Number(String(f.sid).split('.')[0]) + 40}.1` : f.sid;
  Object.assign(f, { page: 'receipt', entry: null, viewOrderId: null });
  const totals = receiptTotals(f.receipt);
  const input = (name, value, extra = '') => `<input id="${name}" name="${name}" value="${value}" type="text" autocomplete="off" ${extra}/>`;
  const page = `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><title>Talentia Finance</title></head><body>
<ol class="breadcrumb"><li>ENRDE - Gestion de réception des engagements</li><li>Recherche</li><li>Saisie des lignes d'engagements</li></ol>
${input('numeroEngagement', order.raw.numeroEngagement, 'readonly="true"')}
${input('fkFournisseur', order.raw.fkFournisseur || '', 'readonly="true"')}
${input('totalMontantHT', frAmount(order.raw.montantEngage), 'readonly="true" data-tswe-type="numeric"')}
${totals.map((t) => input(t.element, t.value, 'readonly="true" data-tswe-type="numeric"')).join('\n')}
${input('bonLivraison', '', 'maxlength="15"')}
<input data-tswe-widget="tsweKendoDate" id="dateReception" name="dateReception" value="${f.receipt.date}" type="text" required="" data-required-msg="Champ obligatoire" />
<input type="text" autocomplete="off" data-tswe-widget="tsweKendoCombo" maxlength="5" value="" data-tswe-entity="CodeBlocage" id="fkCodeBlocage" name="fkCodeBlocage" />
<form name="engEngagementLigneTravailForm" method="POST" action="${PATHS.receiptTable}?sessionId=${formSid}" class="form" id="tsweHtml5FormId">
<input type="hidden" name="sessionId" id="__com.lswe.sessionId__" value="${formSid}"/>
<input type="hidden" name="__formName" value="submitForm"/>
<input id="CSRFTOKEN" type="hidden" name="CSRFTOKEN" value="${ctx.session.csrf}"/>
<input type="hidden" name="__formJveName" id="__formJveName" value="engEngagementLigneTravailForm"/>
<button type="submit" role="button" id="receptEng" name="receptEng" value="Réceptionner" title="Réceptionner">Réceptionner</button>
</form></body></html>`;
  return html(ctx, 200, page);
}

// "Réception totale" (1.77, observed 2026-12-10 and 2026-12-15): one small form for the whole PO, its number, date and
// what is left to receive read-only, today's date, an empty delivery note and blocking code; buttons Valider and Annuler.
// Whether opening it holds the PO is not known: here it does not.
function totalReceiptPage(ctx) {
  const f = fnSession(ctx.session, ctx.query.get('sessionId'));
  const order = findOrder(ctx.state, ctx.query.get('id'));
  if (!order || f.fn !== 'ENRDE' || !toReceive(order) || ctx.query.get('operation') !== 'create' || ctx.query.get('push') !== 'true') return talentia500(ctx);
  const left = round2(Number(order.raw.montantEngage || 0) - Number(order.raw.montantReception || 0)) + (ctx.state.scenario.totalReceipt === 'amount' ? 100 : 0);
  f.total = { orderId: order.raw.id, left: frAmount(left) };
  Object.assign(f, { page: 'totalReceipt', entry: null, viewOrderId: null });
  const input = (name, value, extra = '') => `<input id="${name}" name="${name}" value="${value}" type="text" autocomplete="off" ${extra}/>`;
  const page = `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><title>Talentia Finance</title></head><body>
<ol class="breadcrumb"><li>ENRDE - Gestion de réception des engagements</li><li>Recherche</li><li>Réception totale</li></ol>
<form name="engCriteresReceptionTotaleForm" method="POST" action="${PATHS.totalReceipt}?sessionId=${f.sid}" class="form" id="tsweHtml5FormId">
<input type="hidden" name="sessionId" id="__com.lswe.sessionId__" value="${f.sid}"/>
<input id="CSRFTOKEN" type="hidden" name="CSRFTOKEN" value="${ctx.session.csrf}"/>
<input type="hidden" name="__formJveName" id="__formJveName" value="engCriteresReceptionTotaleForm"/>
${input('numeroEngagement', order.raw.numeroEngagement, 'readonly="true"')}
${input('dateEngagement', isoToFr(order.raw.dateEngagement || ''), 'readonly="true"')}
${input('montantReceptionne', f.total.left, 'readonly="true" data-tswe-type="numeric"')}
<input data-tswe-widget="tsweKendoDate" id="dateReception" name="dateReception" value="${dateParts().fr}" type="text" required="" />
${input('bonLivraison', '', 'maxlength="15"')}
<input type="text" autocomplete="off" data-tswe-widget="tsweExtendedCombo" maxlength="5" value="" data-tswe-entity="CodeBlocage" id="fkCodeBlocage" name="fkCodeBlocage" />
<button type="submit" name="validate" value="Valider">Valider</button><button type="button" name="cancel">Annuler</button>
</form></body></html>`;
  return html(ctx, 200, page);
}

// WRITE: "Valider" on the total receipt's form (1.77): one receipt of everything left, the PO received in full, out of the
// receipts list; the PO list page, no message (observed). Each post is kept (`totalPosts`: its fields in order).
function totalReceiptCreate(ctx) {
  const { state } = ctx;
  const form = ctx.form || new URLSearchParams();
  state.totalPosts = [...(state.totalPosts || []), [...form.keys()]];
  const f = fnSession(ctx.session, ctx.query.get('sessionId'));
  const order = f?.total ? findOrder(state, f.total.orderId) : null;
  const how = state.scenario.totalReceipt;
  const date = form.get('dateReception') || '';
  if (!order || form.get('validate') !== 'Valider' || form.get('sessionId') !== f.sid || form.get('CSRFTOKEN') !== ctx.session.csrf
    || form.get('__formJveName') !== 'engCriteresReceptionTotaleForm' || form.get('numeroEngagement') !== order.raw.numeroEngagement
    || form.get('montantReceptionne') !== f.total.left || !isValidFrDate(date) || how === 'fail') return talentia500(ctx);
  Object.assign(f, { total: null, page: 'list', listMode: null });
  if (how === 'refused') return html(ctx, 200, injectAlerts(listPage(ctx, f), ['Réception impossible.']));
  if (how !== 'ignore' && toReceive(order)) {
    const left = round2(Number(order.raw.montantEngage || 0) - Number(order.raw.montantReception || 0));
    const iso = frToIso(date);
    const lines = [];
    for (const line of order.lines) {
      const before = receivedBefore(order, line);
      const amount = round2((Number(line.montantHT) || 0) - before.amount);
      if (amount <= 0) continue;
      const qty = round3((Number(line.quantite) || 0) - before.qty);
      Object.assign(line, { quantiteReceptionne: round3(before.qty + qty), montantReceptionne: round2(before.amount + amount) });
      lines.push({ lineId: line.id, qty, amount });
    }
    receiptsOf(order).push({ amount: left, date: iso, by: D.USER.login, lines });
    Object.assign(order.raw, { montantReception: round2(Number(order.raw.montantEngage) || 0), dateReception: iso, receptionBy: D.USER.login, statusEngagement: '3', valueSatut: 'Réceptionné' });
    state.receipts = [...(state.receipts || []), { po: order.raw.numeroEngagement, amount: left, date: iso, total: true }];
  }
  if (how === 'lost') return talentia500(ctx);
  return html(ctx, 200, listPage(ctx, f));
}

// The header totals the grid writes into the page (externalUpdates), French-formatted: this receipt, what is left to
// receive after it, what was still expected.
function receiptTotals(receipt) {
  const received = round2(receipt.rows.reduce((sum, r) => sum + (Number(r.montantReceptionne) || 0), 0));
  const expected = round2(receipt.rows.reduce((sum, r) => sum + (Number(r.montantSolde) || 0), 0));
  return [
    { element: 'totalMontantReceptionne', attribute: null, value: frAmount(received) },
    { element: 'totalMontantARecevoir', attribute: null, value: frAmount(expected - received) },
    { element: 'totalSoldeAttendu', attribute: null, value: frAmount(expected) },
  ];
}

function receiptGrid(rows) {
  const cells = rows.map((r) => {
    const amount = byAmountRow(r);
    const info = [String(r.idTemp), r.gridId, 0, 0, null, null, amount ? [null, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0] : [null, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0],
      RECEIPT_EDITABLE.map(() => 0), amount ? RECEIPT_ACCESSES_AMOUNT : RECEIPT_ACCESSES];
    return `[${JSON.stringify(info)},${RECEIPT_COLUMNS.slice(1).map((c) => gridCell(r[c], c, true)).join(',')}]`;
  });
  const body = cells.length === 1 ? cells[0] : `[${cells.join(',')}]`;
  return `{"total":${rows.length},"data":{"columns":${JSON.stringify(RECEIPT_COLUMNS)},"editableColumns":${JSON.stringify(RECEIPT_EDITABLE)},"rows":${body}}}`;
}

// A row as the updates answer gives it (keyed fields, accesses by field).
function receiptRowObject(r) {
  const row = Object.fromEntries(RECEIPT_COLUMNS.slice(1).map((c) => [c, r[c] === undefined ? null : r[c]]));
  return Object.assign(row, {
    tsweRowInfo: {
      status: r.status, statusMessage: r.status === 'error' ? r.message : '3 champs modifies', highlightedFields: r.status === 'error' ? ['montantReceptionne'] : [],
      modifiedFields: ['isEcritureEnErreur'], accesses: Object.fromEntries(RECEIPT_COLUMNS.slice(1).map((c) => [c, (byAmountRow(r) ? RECEIPT_OPEN_AMOUNT : RECEIPT_OPEN).has(c)])),
    },
  });
}

const frQuantity = (v) => (typeof v === 'number' ? v : Number(String(v ?? '').replace(/[\s\u00a0\u202f]/g, '').replace(',', '.')));

// The receipt grid's operations: a quantity received (change, then update), checked at once against what is still
// expected (observed: a line in error, Talentia's message, and the totals); then [update, submit] → the redirect.
function updateReceiptLines(ctx, f) {
  const body = ctx.json;
  if (!body || body.collectionName !== D.LINES_COLLECTION || !Array.isArray(body.operations)) return jboss(ctx);
  const withSubmit = body.operations.some((op) => op?.type === 'submit');
  const updates = [];
  let totalsSent = false;
  for (const op of body.operations) {
    if (op?.type === 'submit') {
      if (op.path !== `${PATHS.receiptTable}?sessionId=${f.sid}` || op.params?.receptEng !== 'Réceptionner') return jboss(ctx);
      updates.push({ type: 'update', rowIndex: -1, row: null, redirectParam: op.params, redirect: op.path, externalUpdates: [] });
      continue;
    }
    const p = op?.params || {};
    if (p.__controlPath !== PATHS.receiptTable || p.__tableAction !== '/engEngagementLigne/tableENRDE' || p.__formAction !== `${PATHS.receiptTable}?sessionId=${f.sid}`) return jboss(ctx);
    const rowIndex = Number(p.__rowIndex ?? 0);
    const row = f.receipt.rows[rowIndex];
    if (!row || String(p.idTemp) !== String(row.idTemp)) return jboss(ctx);
    // A line received by amount takes only its amount (its own callback, observed); a quantity line, only its quantity.
    const amountLine = byAmountRow(row);
    let qty;
    if (op.type === 'change') {
      const ok = amountLine
        ? p.__ajaxUrl === 'engagement/enggestion/engEngagementLigne/onMontantReceptionChanged.jsp' && p.__fieldName === 'montantRecu' && !('quantiteRecuValue' in p)
        : p.__ajaxUrl === 'engagement/enggestion/engEngagementLigne/onQuantiteReceptionChanged.jsp' && p.__fieldName === 'quantiteRecu' && !('montantRecuValue' in p);
      if (!ok) return jboss(ctx);
      qty = Number(amountLine ? p.montantRecuValue : p.quantiteRecuValue);
    } else if (op.type === 'update') {
      qty = frQuantity(amountLine ? p.montantRecu : p.quantiteRecu);
      if (amountLine && frQuantity(p.quantiteRecu) !== 0) return jboss(ctx);
    } else {
      return jboss(ctx);
    }
    if (!Number.isFinite(qty) || qty < 0) return jboss(ctx);
    if (amountLine) Object.assign(row, { montantRecu: round2(qty), quantiteRecu: 0, montantReceptionne: round2(qty) });
    else Object.assign(row, { quantiteRecu: qty, quantiteReceptionne: qty, montantReceptionne: lineAmount(qty, Number(row.prixUnitaire) || 0) });
    const over = row.montantReceptionne > row.montantSolde + 0.001;
    Object.assign(row, { status: over ? 'error' : null, message: over ? OVER_RECEIPT : '' });
    updates.push({
      type: 'update', rowIndex, row: withSubmit ? null : receiptRowObject(row), redirectParam: null, redirect: null,
      externalUpdates: withSubmit || totalsSent ? [] : receiptTotals(f.receipt),
    });
    totalsSent = true;
  }
  return json(ctx, { updates });
}

// *Bon livraison* or *Date de réception* changed: the session keeps the date, and sets it back (observed).
function receiptDateChanged(ctx) {
  const sid = ctx.query.get('sessionId');
  const f = sid && ctx.session.functions.has(sid) ? ctx.session.functions.get(sid) : null;
  const date = ctx.form?.get('dateReception') || '';
  if (!f?.receipt || !ctx.form.has('bonLivraison') || !/^\d{2}\/\d{2}\/\d{4}$/.test(date)) return talentia500(ctx);
  f.receipt.date = date;
  return xml(ctx, `<ajax-response><response type="object" id="ajaxUpdater"><set-property id="dateReception" property="value" value="${date}" /></response></ajax-response>`);
}

// WRITE: "Réceptionner". Books what the working copy says, then answers the ENRDE list page with no message (observed).
function receiptTable(ctx) {
  const { state } = ctx;
  const f = fnSession(ctx.session, ctx.query.get('sessionId') || ctx.form.get('sessionId'));
  const order = f.receipt ? findOrder(state, f.receipt.orderId) : null;
  if (!order || ctx.form.get('receptEng') !== 'Réceptionner') return talentia500(ctx);
  const mode = String(state.scenario.receiptResponse);
  if (mode === 'fail') return talentia500(ctx);
  let total = 0;
  const booked = [];
  receiptsOf(order);
  for (const row of f.receipt.rows) {
    const qty = byAmountRow(row) ? Number(row.montantRecu) || 0 : Number(row.quantiteRecu) || 0;
    if (!qty) continue;
    const line = order.lines.find((l) => l.id === row.lineId);
    const before = receivedBefore(order, line);
    Object.assign(line, { quantiteReceptionne: byAmountRow(row) ? 0 : round3(before.qty + qty), montantReceptionne: round2(before.amount + row.montantReceptionne) });
    booked.push({ lineId: line.id, qty: byAmountRow(row) ? 0 : qty, amount: row.montantReceptionne });
    total += row.montantReceptionne;
  }
  const [day, month, year] = f.receipt.date.split('/');
  // Each receipt kept, latest last: Réception Annulation takes back the latest one (observed 2026-11-30).
  receiptsOf(order).push({ amount: round2(total), date: `${year}-${month}-${day}`, by: D.USER.login, lines: booked });
  Object.assign(order.raw, { montantReception: round2(Number(order.raw.montantReception || 0) + total), dateReception: `${year}-${month}-${day}`, receptionBy: D.USER.login });
  // Received in full: Talentia lists it with its POs received in full (status 3, observed 2026-11-30). A final receipt
  // ("Réception avec blocage", 1.77): the PO leaves the receipts list whatever is left, status 3 and blocked (isBloque),
  // with no receipt nor cancellation offered any more (observed 2026-12-15).
  if (f.receipt.final || Number(order.raw.montantReception) >= Number(order.raw.montantEngage) - 0.005) Object.assign(order.raw, { statusEngagement: '3', valueSatut: 'Réceptionné' });
  if (f.receipt.final) order.raw.isBloque = 'true';
  if (f.receipt.final) state.finalReceipts = [...(state.finalReceipts || []), { po: order.raw.numeroEngagement, amount: round2(total), date: order.raw.dateReception }];
  state.receipts = [...(state.receipts || []), { po: order.raw.numeroEngagement, amount: round2(total), date: order.raw.dateReception }];
  Object.assign(f, { receipt: null, page: 'list' });
  state.locks.delete(order.raw.id);
  if (mode === '500') return talentia500(ctx);
  return html(ctx, 200, listPage(ctx, f));
}

// "Abandonner" on the receipt page: the working copy dropped, the PO's lock released, the list page (observed 2026-11-28).
function receiptAbandon(ctx) {
  const { state } = ctx;
  const f = fnSession(ctx.session, ctx.query.get('sessionId'));
  ctx.state.receiptAbandons = (ctx.state.receiptAbandons || 0) + 1;
  if (f.receipt) {
    if (state.locks.get(f.receipt.orderId) === f.sid) state.locks.delete(f.receipt.orderId);
    Object.assign(f, { receipt: null, page: 'list' });
  }
  return html(ctx, 200, listPage(ctx, f));
}

// A PO's receipts, latest last. A PO a scenario gives as received holds one receipt of what it received.
function receiptsOf(order) {
  if (!order.receiptStack) {
    const received = Number(order.raw.montantReception) || 0;
    order.receiptStack = received > 0 ? [{ amount: received, date: order.raw.dateReception || '', by: order.raw.receptionBy || '', lines: [] }] : [];
  }
  return order.receiptStack;
}

// "Réception Annulation": a GET that writes, without form or token (observed 2026-11-27 and 2026-11-30): it takes back the
// PO's latest receipt only; the row then shows the one before it (its total, day and who), or no receipt. It answers the
// receipts list page, without a message. Scenario `receiptCancel`: 'fail' (HTTP 500, nothing changed), 'ignore' (the list
// page, nothing changed), 'closed' (refused with a message on the list page, nothing changed: finance closed the month;
// its wording assumed, not yet observed).
function receiptCancel(ctx) {
  ctx.state.receiptCancels = (ctx.state.receiptCancels || 0) + 1;
  const f = fnSession(ctx.session, ctx.query.get('sessionId'));
  const order = findOrder(ctx.state, ctx.query.get('id'));
  const mode = ctx.state.scenario.receiptCancel;
  // Never offered after a final receipt (isBloque, observed 2026-12-15): not taken here either (Inferred).
  if (!f || !order || ctx.query.get('push') !== 'true' || !receiptsOf(order).length || mode === 'fail' || String(order.raw.isBloque) === 'true') return talentia500(ctx);
  // Its latest receipt invoiced: refused, said on the list page (observed 2026-11-30); so when more of the PO is invoiced
  // than would stay received, though no invoice is matched to it (observed 2026-12-01).
  const left = (Number(order.raw.montantReception) || 0) - receiptsOf(order).at(-1).amount;
  if ((order.invoices || []).some((i) => i.receipt === receiptsOf(order).length) || (Number(order.raw.montantFacture) || 0) > left + 0.005) {
    Object.assign(f, { receipt: null, page: 'list' });
    return html(ctx, 200, injectAlerts(listPage(ctx, f), ['Annulation impossible, dernière réception facturée']));
  }
  if (mode === 'closed') {
    Object.assign(f, { receipt: null, page: 'list' });
    return html(ctx, 200, injectAlerts(listPage(ctx, f), ['Annulation impossible, période comptable clôturée']));
  }
  if (mode !== 'ignore') {
    const gone = receiptsOf(order).pop();
    for (const b of gone.lines) {
      const line = order.lines.find((l) => l.id === b.lineId);
      if (line) Object.assign(line, { quantiteReceptionne: round3((Number(line.quantiteReceptionne) || 0) - b.qty), montantReceptionne: round2((Number(line.montantReceptionne) || 0) - b.amount) });
    }
    const last = receiptsOf(order).at(-1);
    Object.assign(order.raw, { montantReception: round2(Math.max(0, Number(order.raw.montantReception || 0) - gone.amount)), dateReception: last?.date || '', receptionBy: last?.by || '' });
    // Received in full no longer: listed with the POs to receive again (observed 2026-11-30).
    if (order.raw.statusEngagement === '3') Object.assign(order.raw, { statusEngagement: '2', valueSatut: 'Validé' });
    ctx.state.cancelled = [...(ctx.state.cancelled || []), { po: order.raw.numeroEngagement, amount: gone.amount, date: gone.date }];
  }
  Object.assign(f, { receipt: null, page: 'list' });
  return html(ctx, 200, listPage(ctx, f));
}

// ---------------------------------------------------------------- "Révision" (observed 2026-11-30)

// A PO's history page, from a row of the receipts list: the session then lists the PO (CMD), each receipt Talentia keeps
// (RECEP, numbered from 1; a canceled one is gone) and, under each, the invoices matched to it (FACT).
function revisionPage(ctx) {
  const f = fnSession(ctx.session, ctx.query.get('sessionId'));
  const order = findOrder(ctx.state, ctx.query.get('id'));
  if (!order || (f.fn || 'ENGDE') !== 'ENRDE' || ctx.query.get('push') !== 'true' || ctx.state.scenario.revision === 'fail') return talentia500(ctx);
  ctx.state.revisionReads = (ctx.state.revisionReads || 0) + 1;
  Object.assign(f, { revisionFor: order.raw.id, page: 'revision' });
  return html(ctx, 200, '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Talentia</title></head><body>'
    + '<nav class="breadcrumb">ENRDE - Gestion de réception des engagements › Recherche › Révision</nav>'
    + `<input id="CSRFTOKEN" type="hidden" name="CSRFTOKEN" value="${ctx.session.csrf}"/><div id="itemRevisionValue_parent"></div></body></html>`);
}

const REVISION_FIELDS = Object.freeze(['date', 'nextItemRevisions', 'identifier', 'pieceJointe', 'level', 'nature', 'display', 'active', 'montant2', 'texte',
  'montant1', 'montant3', 'niveau', 'prevItemRevisions', 'idPiece', 'solde', 'id', 'linkedList']);

// The history's rows in Talentia's order (each receipt followed by its invoices), each with the rows under it
// (nextItemRevisions) and itself with them (linkedList), as observed.
function revisionNodes(order) {
  const invoices = order.invoices || [];
  const facts = (n) => invoices.filter((i) => i.receipt === n);
  const node = (fields) => ({ display: 0, solde: false, texte: false, idPiece: null, active: false, level: 0, ...fields });
  const fact = (i) => node({ id: i.id, niveau: 'FACT', identifier: i.number, date: i.date, nature: 'ACHATS', montant1: 0, montant2: 0, montant3: i.amount, pieceJointe: i.attachments.length > 0, idPiece: i.piece, children: [] });
  const receipts = receiptsOf(order).map((r, k) => node({
    id: order.raw.id, niveau: 'RECEP', identifier: String(k + 1), date: String(r.date).slice(0, 10), nature: null, montant1: 0, montant2: round2(r.amount),
    montant3: round2(facts(k + 1).reduce((s, i) => s + i.amount, 0)), pieceJointe: false, children: facts(k + 1).map(fact),
  }));
  const cmd = node({
    id: order.raw.id, niveau: 'CMD', identifier: order.raw.numeroEngagement, date: String(order.raw.dateEngagement || '').slice(0, 10), nature: order.raw.fkNature || '',
    montant1: Number(order.raw.montantEngage) || 0, montant2: Number(order.raw.montantReception) || 0, montant3: Number(order.raw.montantFacture) || 0,
    pieceJointe: (order.attachments || []).length > 0, active: true, children: receipts,
  });
  const flat = [];
  const walk = (n) => { flat.push(n); n.children.forEach(walk); };
  walk(cmd);
  flat.forEach((n, i) => { n.display = i + 1; });
  const summary = ({ children, ...n }) => n;
  const below = (n) => [n, ...n.children.flatMap(below)];
  return flat.map((n) => ({ ...summary(n), nextItemRevisions: n.children.map(summary), prevItemRevisions: '', linkedList: below(n).map(summary), node: n }));
}

// Talentia's list widget reading a list the page put in the session (here: a PO's history only).
function listViews(ctx) {
  const request = ctx.json || {};
  const f = fnSession(ctx.session, ctx.query.get('sessionId') || request.sessionId);
  if (request.collectionName === 'LIST_TEXT_ATTACHMENTS') return listTexts(ctx, f, request);
  const order = f.revisionFor && f.page === 'revision' ? findOrder(ctx.state, f.revisionFor) : null;
  if (request.collectionName !== 'com.lswe.engagement.enggestion.itemRevision' || request.sessionList !== true || !order) return jboss(ctx);
  const rows = revisionNodes(order);
  const skip = Math.max(0, Number(request.skip) || 0);
  const take = Math.max(1, Number(request.take) || 25);
  const cells = rows.slice(skip, skip + take).flatMap((r) => REVISION_FIELDS.map((k) => JSON.stringify(r[k] ?? '')));
  return send(ctx, 200, `{"total":${rows.length},"additionalData":[],"aggregates":{},"data":{"fields":${JSON.stringify(REVISION_FIELDS)},"rows":[${cells.join(',')}]}}`,
    'application/x-tswe-list;charset=UTF-8');
}

// The history's row menu (observed for its PO and an invoice): an invoice's view, attachments and texts.
function revisionAction(ctx) {
  const sid = ctx.query.get('sessionId') ?? '';
  const f = fnSession(ctx.session, sid);
  const order = f.revisionFor ? findOrder(ctx.state, f.revisionFor) : null;
  const row = ctx.json || {};
  if (!order || ctx.query.get('listId') !== 'com.lswe.engagement.enggestion.itemRevision' || ctx.query.get('currentTransaction') !== 'ENRDE') return jboss(ctx);
  const found = revisionNodes(order).find((r) => r.niveau === row.niveau && String(r.id) === String(row.id) && String(r.identifier) === String(row.identifier));
  if (!found || !row.uid || !/^\d{2}-\d{2}-\d{4}$/.test(row.date || '')) return jboss(ctx);
  ctx.state.revisionActions = (ctx.state.revisionActions || 0) + 1;
  const action = (text, url, extra = {}) => ({ text, nonInternationalizedText: text, cssClass: null, spriteCssClass: null, url, absoluteUrl: null, content: null, imageUrl: null, behavior: null, onclick: null, tableAction: null, ...extra });
  const g = '/generale/gene/generale/gene/visualisationPiece';
  if (found.niveau === 'FACT') {
    return json(ctx, { data: [
      action('Visualiser', `${g}/visualiserEcriture.action?fkCategoriePiece=1&numero=${found.identifier}&com.lswe.generale.gene.cgvpi.isAppelExterne=true&com.lswe.generale.gene.cgvpi.ihm3.pieceComptableId=${found.idPiece}&etablissement=&origine=ACHATS&sessionId=${sid}&societe=${order.raw.fkSociete}&push=true`),
      action('Pièces jointes', `${g}/piecesJointes.action?entityName=PieceComptable&id=${found.idPiece}&sessionId=${sid}&TEMP_ATTACHMENT=false&push=true`),
      action('Textes', `${g}/textes.action?entityName=PieceComptable&id=${found.idPiece}&sessionId=${sid}&TEMP_ATTACHMENT=false&push=true`),
    ] });
  }
  return json(ctx, { data: [] });
}

// An invoice's "Pièces jointes": the session then lists that accounting document's attachments; redirects to their page.
function openPieceAttachments(ctx) {
  const f = fnSession(ctx.session, ctx.query.get('sessionId'));
  const piece = ctx.query.get('id');
  const invoice = ctx.state.orders.flatMap((o) => o.invoices || []).find((i) => i.piece === piece);
  if (!invoice || ctx.query.get('entityName') !== 'PieceComptable') return talentia500(ctx);
  Object.assign(f, { attachmentsFor: null, pieceFor: piece, page: 'attachments' });
  return redirect(ctx, 302, `${ctx.origin}${PATHS.manageAttachment}?action=prepareview&sessionId=${encodeURIComponent(f.sid)}`);
}
const invoiceOf = (state, piece) => (piece ? state.orders.flatMap((o) => o.invoices || []).find((i) => i.piece === piece) || null : null);

// ---------------------------------------------------------------- texts ("Textes", observed 2026-12-02)

const TEXT_FIELDS = Object.freeze(['textAttachmentType', 'headers', 'lastModifiedDate', 'entityType', 'lastModifiedBy', 'entityId', 'textAttachmentStatus',
  'creationDate', 'filter', 'textAttachment', 'createdBy', 'dateDebut', 'name', 'dateFin', 'id']);
const allTexts = (state) => state.orders.flatMap((o) => (o.texts || []).map((x) => ({ order: o, text: x })));
const textPath = (sid, page) => `/talentiafinance/dashboard/control.action?path=manageTextAttachment/${page}&amp;push=true&amp;sessionId=${sid}`;
const frDay = (ms) => {
  if (!ms || ms >= NO_TEXT_END) return '';
  const [y, m, d] = zonedDay(ms).split('-');
  return `${d}/${m}/${y}`;
};
const fromFr = (v) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(v || ''));
  return m ? parisMidnight(`${m[3]}-${m[2]}-${m[1]}`) : null;
};
const escHtml = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// The row action (the PO's texts), or its view's "Textes" (its working copy's, from that view): the session then lists
// those texts; redirects to their page.
function openTexts(ctx) {
  const f = fnSession(ctx.session, ctx.query.get('sessionId'));
  const order = findOrder(ctx.state, ctx.query.get('id'));
  const entity = ctx.query.get('entityName');
  const ok = entity === TEXT_OWN || (entity === TEXT_COPY && f.page === 'view' && f.viewOrderId === order?.raw.id);
  if (!order || (f.fn || 'ENGDE') !== 'ENRDE' || !ok) return talentia500(ctx);
  ctx.state.textReads = (ctx.state.textReads || 0) + 1;
  // Which PO's (tests: a background scan reads others meanwhile).
  ctx.state.textReadsOf = { ...(ctx.state.textReadsOf || {}), [order.raw.numeroEngagement]: ((ctx.state.textReadsOf || {})[order.raw.numeroEngagement] || 0) + 1 };
  Object.assign(f, { textsFor: order.raw.id, textsEntity: entity, page: 'texts', textForm: null });
  return redirect(ctx, 302, `${ctx.origin}${PATHS.dashboardControl}?path=manageTextAttachment/entity&push=true&sessionId=${encodeURIComponent(f.sid)}`);
}

function textsListPage(ctx, f) {
  const order = findOrder(ctx.state, f.textsFor);
  Object.assign(f, { page: 'texts', textForm: null });
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Talentia</title></head><body>'
    + '<nav class="breadcrumb">ENRDE - Gestion de réception des engagements › Recherche › Gestion des textes</nav>'
    + `<input type="hidden" name="_currentTransaction" value="ENRDE"/><input type="hidden" name="_currentPath" value="${textPath(f.sid, 'entity')}"/>`
    + `<input id="CSRFTOKEN" type="hidden" name="CSRFTOKEN" value="${ctx.session.csrf}"/>`
    + `<div>Sélection en cours ${escHtml(order?.raw.fkSociete)} 2 ${escHtml(order?.raw.numeroEngagement)}</div></body></html>`;
}

function dashboardControl(ctx) {
  const f = fnSession(ctx.session, ctx.query.get('sessionId'));
  if (ctx.query.get('path') !== 'manageTextAttachment/entity' || !f.textsFor) return talentia500(ctx);
  return html(ctx, 200, textsListPage(ctx, f));
}

function listTexts(ctx, f, request) {
  if (request.sessionList !== true || !f.textsFor || f.page !== 'texts') return jboss(ctx);
  const order = findOrder(ctx.state, f.textsFor);
  const rows = (order?.texts || []).filter((x) => x.entityType === (f.textsEntity || TEXT_OWN)).sort((a, b) => a.id - b.id);
  const skip = Math.max(0, Number(request.skip) || 0);
  const take = Math.max(1, Number(request.take) || 25);
  const page = rows.slice(skip, skip + take);
  // A text of several lines listed as its first line and "..." (observed 2026-12-09): only its form holds it whole.
  const listed = (r, k) => (k === 'textAttachment' && /\r?\n/.test(r[k] ?? '') ? `${String(r[k]).split(/\r?\n/)[0]}...` : r[k] ?? '');
  const cells = page.flatMap((r) => TEXT_FIELDS.map((k) => JSON.stringify(listed(r, k))));
  return send(ctx, 200, `{"total":${rows.length},"additionalData":[],"aggregates":{},"data":{"fields":${page.length ? JSON.stringify(TEXT_FIELDS) : '[]'},"rows":[${cells.join(',')}]}}`,
    'application/x-tswe-list;charset=UTF-8');
}

function textFormPage(ctx, f, text) {
  const add = !text;
  const order = findOrder(ctx.state, f.textsFor);
  const input = (name, value, type = 'text') => `<input type="${type}" id="${name}" name="${name}" value="${escHtml(value)}"/>`;
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Talentia</title></head><body>'
    + `<nav class="breadcrumb">ENRDE › Gestion des textes › ${add ? "Création d'un texte" : 'Modification'}</nav>`
    + `<input type="hidden" name="_currentPath" value="${textPath(f.sid, add ? 'addTextAttachment' : 'update')}"/>`
    + `<form action="/talentiafinance/dashboard/saveTextAttachment.action?sessionId=${f.sid}" method="post">`
    + `<input id="CSRFTOKEN" type="hidden" name="CSRFTOKEN" value="${ctx.session.csrf}"/>`
    + '<input type="hidden" id="__formJveName" name="__formJveName" value="textAttachmentForm"/>'
    + input('name', text?.name || '') + input('dateDebut', text ? frDay(text.dateDebut) : '') + input('dateFin', text ? frDay(text.dateFin) : '')
    + input('textAttachmentType', text?.textAttachmentType || '') + input('textAttachmentStatus', text?.textAttachmentStatus || '')
    + `<textarea id="textAttachment" name="textAttachment" maxlength="1000">${escHtml(text?.textAttachment || '')}</textarea>`
    + (add ? input('entityId', (f.textsEntity === TEXT_COPY ? copyKey(order) : order?.raw.id) || '', 'hidden') + input('entityType', f.textsEntity || TEXT_OWN, 'hidden') + input('filter', MANAGEMENT_UNIT, 'hidden') : '')
    + input('id', text ? String(text.id) : '', 'hidden')
    + '</form></body></html>';
}

function textAdd(ctx) {
  const f = fnSession(ctx.session, ctx.query.get('sessionId'));
  if (!f.textsFor || ctx.query.get('push') !== 'true') return talentia500(ctx);
  const out = textFormPage(ctx, f, null);
  Object.assign(f, { page: 'textForm', textForm: { mode: 'add' } });
  return html(ctx, 200, out);
}

// "Modifier": any text of Talentia, by its id (as observed, the id is global: PO Boost checks it is the PO's).
function textEdit(ctx) {
  const f = fnSession(ctx.session, ctx.query.get('sessionId'));
  const found = allTexts(ctx.state).find((x) => String(x.text.id) === ctx.query.get('ID_TEXT_ATTACHMENT'));
  if (!f.textsFor || !found) return talentia500(ctx);
  // Tests: the form refused (a stale window), as many times as said.
  if (ctx.state.scenario.textForm500 > 0) {
    ctx.state.scenario.textForm500 -= 1;
    return talentia500(ctx);
  }
  const out = textFormPage(ctx, f, found.text);
  Object.assign(f, { page: 'textForm', textForm: { mode: 'update', id: found.text.id } });
  return html(ctx, 200, out);
}

function textDropdown(ctx, f, body) {
  if (f?.page !== 'textForm') return jboss(ctx);
  const field = body.reference;
  return json(ctx, { total: 1, data: [{ [field]: 'NOTE' }], additionalData: null, aggregates: null });
}

async function textSave(ctx) {
  const f = fnSession(ctx.session, ctx.query.get('sessionId') || ctx.form.get('sessionId'));
  const form = ctx.form;
  ctx.state.textWrites = (ctx.state.textWrites || 0) + 1;
  if (ctx.state.scenario.textWriteDelayMs > 0) await sleep(ctx.state.scenario.textWriteDelayMs);
  if (f.page !== 'textForm' || !f.textForm || form.get('__formJveName') !== 'textAttachmentForm' || form.get('validate') !== 'Valider') return talentia500(ctx);
  const mode = ctx.state.scenario.textSave;
  if (mode === 'fail') return talentia500(ctx);
  if (mode === 'cut') return ctx.res.destroy();
  if (mode === 'denied') return html(ctx, 200, injectAlerts(textsListPage(ctx, f), [TEXTS_DENIED]));
  const name = form.get('name') || '';
  const text = form.get('textAttachment') || '';
  const from = fromFr(form.get('dateDebut'));
  const until = form.get('dateFin') ? fromFr(form.get('dateFin')) : NO_TEXT_END;
  const kind = form.get('textAttachmentType');
  const status = form.get('textAttachmentStatus');
  if (!name || name.length > 100 || !text || text.length > 1000 || !from || !until || kind !== 'NOTE' || status !== 'NOTE') return html(ctx, 200, textFormPage(ctx, f, null));
  if (mode !== 'ignore') {
    const now = Date.now();
    if (f.textForm.mode === 'add') {
      const order = findOrder(ctx.state, f.textsFor);
      const own = (f.textsEntity || TEXT_OWN) === TEXT_OWN;
      if (!order || form.get('entityId') !== (own ? order.raw.id : copyKey(order)) || form.get('entityType') !== (f.textsEntity || TEXT_OWN)) return talentia500(ctx);
      order.texts.push({ ...makeText(ctx.state, order, { name, text, entityType: f.textsEntity || TEXT_OWN }), dateDebut: from, dateFin: until, creationDate: now, lastModifiedDate: now });
    } else {
      const found = allTexts(ctx.state).find((x) => x.text.id === f.textForm.id && String(x.text.id) === form.get('id'));
      if (!found) return talentia500(ctx);
      // A browser sends a textarea's line breaks as CRLF; Talentia gives them back as sent.
      Object.assign(found.text, { name, textAttachment: text, dateDebut: from, dateFin: until, textAttachmentType: kind, textAttachmentStatus: status, lastModifiedDate: Math.max(now, found.text.lastModifiedDate + 1) });
    }
  }
  if (mode === 'lost') return talentia500(ctx);
  return html(ctx, 200, textsListPage(ctx, f));
}

// What a user without the right to change texts is told (scenario textSave / textDelete 'denied': wording assumed).
const TEXTS_DENIED = 'Vous n\'avez pas les droits nécessaires pour modifier les textes de cet engagement.';

// "Supprimer": any text of Talentia, by its id, at once (a GET; its confirmation is the page's own).
async function textDelete(ctx) {
  const f = fnSession(ctx.session, ctx.query.get('sessionId'));
  ctx.state.textWrites = (ctx.state.textWrites || 0) + 1;
  if (ctx.state.scenario.textWriteDelayMs > 0) await sleep(ctx.state.scenario.textWriteDelayMs);
  const mode = ctx.state.scenario.textDelete;
  if (!f.textsFor || mode === 'fail') return talentia500(ctx);
  if (mode === 'denied') return html(ctx, 200, injectAlerts(textsListPage(ctx, f), [TEXTS_DENIED]));
  if (mode !== 'ignore') {
    for (const o of ctx.state.orders) o.texts = (o.texts || []).filter((x) => String(x.id) !== ctx.query.get('ID_TEXT_ATTACHMENT'));
  }
  return html(ctx, 200, textsListPage(ctx, f));
}

// ---------------------------------------------------------------- attachments ("Pièces jointes", observed 2026-11-27)

// The view's "Pièces jointes" button: the session then lists that PO's attachments; redirects to their page.
function openAttachments(ctx) {
  const f = fnSession(ctx.session, ctx.query.get('sessionId'));
  const order = findOrder(ctx.state, ctx.query.get('id'));
  if (!order) return talentia500(ctx);
  Object.assign(f, { attachmentsFor: order.raw.id, pieceFor: null, page: 'attachments' });
  return redirect(ctx, 302, `${ctx.origin}${PATHS.manageAttachment}?action=prepareview&sessionId=${encodeURIComponent(f.sid)}`);
}

function attachmentsPage(ctx) {
  const f = fnSession(ctx.session, ctx.query.get('sessionId'));
  const invoice = invoiceOf(ctx.state, f.pieceFor);
  if (invoice) {
    return html(ctx, 200, render(fixture('attachments-page.html'), { CSRF: ctx.session.csrf, SID: f.sid, PO_ID: invoice.piece, PO_NUMBER: invoice.number }, ctx.origin)
      .replace(/entity=EngEngagementEntete&ref=/g, 'entity=PieceComptable&ref='));
  }
  const order = f.attachmentsFor ? findOrder(ctx.state, f.attachmentsFor) : null;
  if (!order) return talentia500(ctx);
  return html(ctx, 200, render(fixture('attachments-page.html'), { CSRF: ctx.session.csrf, SID: f.sid, PO_ID: order.raw.id, PO_NUMBER: order.raw.numeroEngagement }, ctx.origin));
}

function listAttachments(ctx) {
  const failures = ctx.state.scenario.attachmentCheckFailures || 0;
  if (failures > 0 && ctx.session.uploadedSinceList) {
    ctx.state.scenario.attachmentCheckFailures = failures - 1;
    return jboss(ctx);
  }
  ctx.session.uploadedSinceList = false;
  const f = fnSession(ctx.session, ctx.query.get('sessionId') || ctx.json?.sessionId);
  const order = f.attachmentsFor ? findOrder(ctx.state, f.attachmentsFor) : null;
  const all = (invoiceOf(ctx.state, f.pieceFor)?.attachments || order?.attachments || []).filter((a) => !(a.hiddenReads > 0 && a.hiddenReads--));
  const skip = Math.max(0, Number(ctx.json?.skip) || 0);
  const take = Math.max(1, Number(ctx.json?.take) || 25);
  return json(ctx, { total: all.length, data: all.slice(skip, skip + take), aggregates: null });
}

// The bytes of each attachment, by id (kept out of the state, which tests read as JSON). An attachment set by a scenario
// has bytes of its listed size.
const FILES = new Map();
const bytesOf = (a) => FILES.get(String(a.id)) || new Uint8Array(Number(a.size) || 0).fill(0x41);

// The list's box (observed 2026-11-28): Talentia adds each ticked file to the function session's selection, and answers
// it ("selectedListParams" [72219, 72220]) with its buttons enabled.
function selectAttachment(ctx) {
  const sid = ctx.query.get('sessionId');
  const f = sid && ctx.session.functions.has(sid) ? ctx.session.functions.get(sid) : null;
  const order = f?.attachmentsFor ? findOrder(ctx.state, f.attachmentsFor) : null;
  const id = ctx.form?.get('id') || '';
  const index = ctx.form?.get('index');
  const checked = ctx.form?.get('checked');
  const listed = (order?.attachments || []).some((a) => String(a.id) === id);
  if (!listed || !/^\d+$/.test(index || '') || !['true', 'false'].includes(checked)) return talentia500(ctx);
  f.attachmentsTicked ||= new Set();
  if (checked === 'true') f.attachmentsTicked.add(id);
  else f.attachmentsTicked.delete(id);
  const any = f.attachmentsTicked.size > 0;
  return xml(ctx, `<ajax-response> \n \t<response type="object" id="ajaxUpdater">     \n \t\t<set-property id="selectedListParams" property="value" value="[${[...f.attachmentsTicked].join(', ')}]"/>\n`
    + ` \t\t<set-property id="downloadSelectedBtn" property="disabled" value="${!any}"/>\n \t\t<set-property id="deleteSelectedBtn" property="disabled" value="${!any}"/>\n\t</response>\n</ajax-response> `);
}

// "Télécharger" (observed 2026-11-28 with two files ticked): the ticked files in "attachments.zip", each under its name,
// deflated, with its sizes after its data (general purpose flags 0x808). None ticked: an error page (not captured).
function downloadAttachments(ctx) {
  const f = fnSession(ctx.session, ctx.query.get('sessionId'));
  const order = f.attachmentsFor ? findOrder(ctx.state, f.attachmentsFor) : null;
  const mode = ctx.state.scenario.attachmentDownload;
  const ticked = (order?.attachments || []).filter((a) => mode === 'all' || f.attachmentsTicked?.has(String(a.id)));
  if (!ticked.length) return jboss(ctx);
  if (mode === 'raw' && ticked.length === 1) return sendBytes(ctx, bytesOf(ticked[0]), ticked[0].mimeType || 'application/octet-stream', ticked[0].name);
  return sendBytes(ctx, talentiaZip(ticked.map((a) => ({ name: a.name, data: bytesOf(a) }))), 'application/zip', 'attachments.zip', { quoted: true });
}

// A ZIP as Talentia's download makes it: local headers without sizes, each entry's data then its data descriptor.
// Deflated when the host can (Node: configureMock({ deflateRaw })), else stored, which PO Boost reads as well.
let deflateRaw = null;
export function configureMock(options = {}) {
  deflateRaw = typeof options.deflateRaw === 'function' ? options.deflateRaw : null;
}
function talentiaZip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of files) {
    const nameBytes = utf8(name);
    const method = deflateRaw ? 8 : 0;
    const packed = deflateRaw ? new Uint8Array(deflateRaw(data)) : data;
    const crc = crc32(data);
    const local = block(30, [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x808, 2], [8, method, 2], [26, nameBytes.length, 2]]);
    const descriptor = block(16, [[0, 0x08074b50, 4], [4, crc, 4], [8, packed.length, 4], [12, data.length, 4]]);
    central.push(block(46, [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x808, 2], [10, method, 2], [16, crc, 4], [20, packed.length, 4],
      [24, data.length, 4], [28, nameBytes.length, 2], [42, offset, 4]]), nameBytes);
    parts.push(local, nameBytes, packed, descriptor);
    offset += local.length + nameBytes.length + packed.length + descriptor.length;
  }
  const dir = concat(central);
  const end = block(22, [[0, 0x06054b50, 4], [8, files.length, 2], [10, files.length, 2], [12, dir.length, 4], [16, offset, 4]]);
  return concat([...parts, dir, end]);
}

function sendBytes(ctx, buf, type, name, { quoted = false } = {}) {
  if (ctx.entry) ctx.entry.status = 200;
  ctx.res.writeHead(200, {
    ...baseHeaders(ctx), 'Content-Type': type, 'Content-Length': buf.length,
    'Content-Disposition': quoted ? `attachment; filename="${name}"` : `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
  });
  ctx.res.end(buf);
}

// multipart/form-data parts: { name, filename, contentType, data (bytes) }.
function multipartParts(buf, type) {
  const m = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(type || '');
  if (!m) return [];
  const boundary = utf8(`--${m[1] || m[2]}`);
  const parts = [];
  let at = indexOf(buf, boundary);
  while (at !== -1) {
    const start = at + boundary.length;
    if (textOf(buf.subarray(start, start + 2)) === '--') break;
    const headEnd = indexOf(buf, '\r\n\r\n', start);
    if (headEnd === -1) break;
    const next = indexOf(buf, boundary, headEnd + 4);
    if (next === -1) break;
    const head = textOf(buf.subarray(start + 2, headEnd));
    const disposition = /content-disposition:[^\r\n]*/i.exec(head)?.[0] || '';
    parts.push({
      name: /;\s*name="([^"]*)"/i.exec(disposition)?.[1] ?? null,
      filename: /;\s*filename="([^"]*)"/i.exec(disposition)?.[1] ?? null,
      contentType: /content-type:\s*([^\r\n]+)/i.exec(head)?.[1]?.trim() || '',
      data: buf.subarray(headEnd + 4, next - 2),
    });
    at = next;
  }
  return parts;
}

// Answers 200 with nothing, whether it keeps each file or not (observed: a .msg file left out without a word).
function uploadAttachments(ctx) {
  const order = ctx.query.get('entity') === 'EngEngagementEntete' ? findOrder(ctx.state, ctx.query.get('ref')) : null;
  if (!order) return talentia500(ctx);
  const refused = new Set((ctx.state.scenario.attachmentsRefused || []).map((x) => String(x).toLowerCase()));
  ctx.session.uploadedSinceList = true;
  const [fault = null, ...faults] = ctx.state.scenario.attachmentFaults || [];
  ctx.state.scenario.attachmentFaults = faults;
  for (const part of multipartParts(ctx.raw, ctx.req.headers['content-type'])) {
    if (part.name !== 'file' || !part.filename) continue;
    const ext = part.filename.includes('.') ? part.filename.split('.').pop().toLowerCase() : '';
    if (refused.has(ext) || fault === '500-lost' || fault === 'cut-lost' || fault === 'redirect-lost') continue;
    const name = ctx.state.scenario.attachmentRename === 'ascii' ? part.filename.replace(/[^\x20-\x7e]/g, '_') : part.filename;
    const now = new Date().toISOString().replace('Z', '+0000');
    ctx.state.counters.attachment = (ctx.state.counters.attachment || 72218) + 1;
    order.attachments ||= [];
    order.attachments.push({
      creationDate: now, createdBy: D.USER.id, lastModifiedDate: now, lastModifiedBy: D.USER.id, id: ctx.state.counters.attachment,
      attachment: `file://D:\\Talentia\\documents\\attachments\\complete\\${D.USER.id}\\${name}.${Date.now()}`, name,
      entityId: String(order.raw.id), entityType: 'EngEngagementEntete', delSrcFile: false, mimeType: part.contentType || 'application/octet-stream',
      size: part.data.length, locked: false, metadata: '', ...(fault === 'late' ? { hiddenReads: 1 } : {}),
    });
    FILES.set(String(ctx.state.counters.attachment), part.data.slice());
    order.raw.hasPieceJointe = true;
  }
  if (fault === '500-kept' || fault === '500-lost') return jboss(ctx);
  if (fault === 'cut-kept' || fault === 'cut-lost') return ctx.res.destroy();
  if (fault === 'redirect-kept' || fault === 'redirect-lost') return redirect(ctx, 302, FORBIDDEN_URL);
  return send(ctx, 200, '', 'text/plain;charset=UTF-8');
}

// ---------------------------------------------------------------- routing and startup

const ROUTES = new Map([
  [`GET ${APP}/`, allocateWindow],
  [`GET ${APP}/dashboard.jsp`, (ctx) => redirect(ctx, 302, `${APP}/dashboard.shell.jsp?sessionId=${encodeURIComponent(ctx.query.get('sessionId') ?? '')}`)],
  [`GET ${APP}/dashboard.shell.jsp`, shellPage],
  [`GET ${APP}/homepage.action`, shellPage],
  [`GET ${APP}/dashboard-layout/wrapper.jsp`, wrapperPage],
  [`POST ${APP}/services/private/menu/function`, menuFunctions],
  [`GET ${APP}/services/private/portal/context`, portalContext],
  [`GET ${APP}/dashboardFunction.action`, openFunction],
  [`GET ${APP}/dashboard/user.action`, usersPage],
  [`GET ${APP}/exploitation/control.action`, accessDenied],
  [`POST ${APP}/services/private/api/users/listview`, listUsers],
  [`GET ${APP}/engagement/filtreSaisieManager.action`, functionPage],
  [`POST ${PATHS.criteria}`, selectCriteria],
  [`POST ${PATHS.criteriaReception}`, selectCriteria],
  [`POST ${PATHS.listView}`, listOrders],
  [`POST ${PATHS.listAction}`, listAction],
  [`GET ${PATHS.control}`, controlAction],
  [`POST ${PATHS.onLoad}`, onLoad],
  [`POST ${PATHS.onService}`, onService],
  [`POST ${PATHS.onNature}`, onNature],
  [`POST ${PATHS.onSupplier}`, onSupplier],
  [`POST ${PATHS.dropdowns}`, dropdowns],
  [`POST ${PATHS.consultation}`, consultation],
  [`POST ${PATHS.createHeader}`, createHeader],
  [`POST ${PATHS.linesRead}`, readLines],
  [`POST ${PATHS.linesUpdates}`, updateLines],
  [`POST ${PATHS.tableAction}`, tableAction],
  [`GET ${PATHS.viewPo}`, viewOrder],
  [`POST ${PATHS.receiptTable}`, receiptTable],
  [`GET ${PATHS.receiptAbandon}`, receiptAbandon],
  [`POST ${PATHS.receiptDate}`, receiptDateChanged],
  [`GET ${PATHS.receiptCancel}`, receiptCancel],
  [`GET ${PATHS.attachments}`, openAttachments],
  [`GET ${PATHS.manageAttachment}`, attachmentsPage],
  [`POST ${PATHS.attachmentList}`, listAttachments],
  [`GET ${PATHS.revision}`, revisionPage],
  [`GET ${PATHS.criteriaReception}`, listModeToggle],
  [`GET ${PATHS.criteria}`, listModeToggle],
  [`GET ${PATHS.solder}`, solderPo],
  [`POST ${PATHS.totalReceipt}`, totalReceiptCreate],
  [`POST ${PATHS.listViews}`, listViews],
  [`POST ${PATHS.revisionAction}`, revisionAction],
  [`GET ${PATHS.pieceAttachments}`, openPieceAttachments],
  [`POST ${PATHS.attachmentUpload}`, uploadAttachments],
  [`POST ${PATHS.attachmentSelect}`, selectAttachment],
  [`GET ${PATHS.attachmentDownload}`, downloadAttachments],
  [`GET ${PATHS.texts}`, openTexts],
  [`GET ${PATHS.dashboardControl}`, dashboardControl],
  [`GET ${PATHS.textAdd}`, textAdd],
  [`GET ${PATHS.textEdit}`, textEdit],
  [`POST ${PATHS.textSave}`, textSave],
  [`GET ${PATHS.textDelete}`, textDelete],
]);
