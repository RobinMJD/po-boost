// High-level Talentia service used by the PO Boost UI: connection state, live lookups,
// guarded PO submission with a persistent journal, and verification.
import { TalentiaClient } from './client.js';
import { Receipt, finishRecord, pendingReceipt } from './receipt.js';
import { EngdeSession, LINE_AJAX, uuid, sameOrder } from './engde.js';
import { TalentiaError, ErrorKind, readOnceMore, staleRead } from './http.js';
import { isoToFr, frToIso, todayIso, lineTotalCents, toCents, fmtMoney, fmtQty, parseUserNumber } from '../format.js';
import { normalizeText, draftTotal, LIMITS, referenceToSend } from '../model.js';
import { lineListKey, seededLineList } from './line-seed.js';
import { isZip, unzipEntries, zipEntryBytes } from '../zip.js';
import { historyOf } from '../order-history.js';
import { invoicedBeyond } from '../receipt-history.js';
import { chosenCompanies, scopeKey, inScope } from '../companies.js';
import { closeEligible, closeVerdict, closeFacts, CLOSE_TOLERANCE } from '../close-po.js';
import { leftToReceive, totalFacts, totalDateProblem, totalFormProblem, totalReceiptBody, TOTAL_TOLERANCE } from '../total-receipt.js';
import { frAmount } from './parse.js';
import { isoDay } from '../days.js';
import { sharedNoteOf, isNoteOf, checkSharedNote, keptAs, keptCut, sameNote, sameText, cleanText, formHolds, byNewest, mergeNotes, NOTE_KIND, TEXT_ENTITY, COPY_TEXT_ENTITY } from '../shared-notes.js';

export const Phase = Object.freeze({
  PREPARING: 'preparing', // no write sent yet
  HEADER_SENDING: 'header_sending', // header write in flight: outcome unknown if interrupted
  HEADER_CREATED: 'header_created', // PO number known, lines not validated yet
  VALIDATION_SENDING: 'validation_sending', // final write in flight
  VALIDATION_RETURNED: 'validation_returned', // got an answer (any status), verification pending
  DONE: 'done', // verified in Talentia
  REJECTED: 'rejected', // Talentia refused before anything was written
  NEEDS_ATTENTION: 'needs_attention', // something may exist in Talentia: check before retrying
});

// Phases after which re-sending the same draft could create a duplicate.
export const UNSAFE_TO_RESEND = new Set([Phase.HEADER_SENDING, Phase.HEADER_CREATED, Phase.VALIDATION_SENDING, Phase.VALIDATION_RETURNED, Phase.DONE, Phase.NEEDS_ATTENTION]);

// Talentia statuses that prove a PO was submitted (observed): 8 "Workflow externe" (in approval), 2 "Validé" (approved).
export const SUBMITTED_STATUSES = Object.freeze(['8', '2']);

// Same success rule everywhere: a PO of this company and requester, in a status that proves it was submitted, holding
// the amount of the lines. Anything else (another company or requester, a status not known) needs attention.
export function assessOrder(order, expectedCents, { company = '', requester = '' } = {}) {
  if (!order) return { phase: Phase.NEEDS_ATTENTION, reason: 'not_found' };
  if (company && order.company && String(order.company) !== String(company)) return { phase: Phase.NEEDS_ATTENTION, reason: 'other_company' };
  if (requester && !isMine(order, requester)) return { phase: Phase.NEEDS_ATTENTION, reason: 'not_mine' };
  const status = String(order.status ?? '');
  if (status === '0') return { phase: Phase.NEEDS_ATTENTION, reason: 'not_validated' };
  if (!SUBMITTED_STATUSES.includes(status)) return { phase: Phase.NEEDS_ATTENTION, reason: 'unknown_status' };
  if (expectedCents == null || Math.abs(toCents(order.amount) - expectedCents) > 1) return { phase: Phase.NEEDS_ATTENTION, reason: 'amount_mismatch' };
  return { phase: Phase.DONE, reason: null };
}

const receptionOk = (reception) => (reception.skipped ? null : reception.ok);
// The companies of `companies` whose approved POs that read did not give: all when it failed, those Talentia refused.
const missingOf = (reception, companies) => (reception.ok || reception.skipped ? reception.refused || [] : [].concat(companies));

const newestFirst = (a, b) => Number(b.id) - Number(a.id);

// Grid values can be numbers or French-formatted text ("19 440,00").
function gridNumber(v) {
  if (typeof v === 'number') return v;
  if (v == null || v === '') return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : parseUserNumber(String(v), 'fr') || 0;
}

// How long a receipt page whose Abandonner failed is tried again (recoverReceipts), and how long one a closed tab left
// open is left at the next start while Talentia's session is the same.
export const RECEIPT_RETRY_MS = 15 * 60 * 1000;
export const RECEIPT_RECOVER_MS = 12 * 3600 * 1000;
// One page at a time leaves those of closed tabs (1.100).
const RECEIPT_RECOVER_LOCK = 'po-boost-receipt-recovery';
// How many POs' views line lookups try before giving up (ensureLineLookups, 1.64.4).
const LINE_SAMPLE_TRIES = 3;
// How many pages of departments are read for the PO form's list (listDepartments): 30 a page, as Talentia sends them.
const DEPARTMENT_PAGES = 10;
const departmentItem = (r) => ({ code: r.ukCode, label: r.libelle || r.ukCode });

// `receipt`: a row of a receipt page, which says what is still expected (earlier receipts deducted, observed); what a
// view's row says there is not known, and is left out.
export function lineOfRow(r, { receipt = false } = {}) {
  return {
    id: String(r.id ?? ''),
    category: r.fkCategorie || '', subcategory: r.fkFamille || '', item: r.fkArticle || '', reference: r.referenceExterne || '',
    description: r.libelle || '', quantity: gridNumber(r.quantite), unit: r.fkUniteOeuvre || '', unitPrice: gridNumber(r.prixUnitaire),
    amount: gridNumber(r.montantHT), receivedQuantity: gridNumber(r.quantiteReceptionne), receivedAmount: gridNumber(r.montantReceptionne),
    account: r.fkCompte || '', budgetHeading: r.fkRubrique || '', realizationDate: r.dateRealisation || '',
    expectedQuantity: !receipt || r.quantiteSolde == null || r.quantiteSolde === '' ? null : gridNumber(r.quantiteSolde),
    expectedAmount: !receipt || r.montantSolde == null || r.montantSolde === '' ? null : gridNumber(r.montantSolde),
  };
}

export function isMine(order, requester) {
  const me = String(requester || '').toLowerCase();
  return !!me && [order.requester, order.createdBy].some((v) => String(v || '').toLowerCase() === me);
}

// An attachment's own bytes in Talentia's download (`blob`): the file itself, of the size Talentia lists; or, as Talentia
// zips what is ticked (observed), the one entry of the archive, of the attachment's name and size, its checksum right.
// Anything else (two files, another one, a damaged archive) is not this file: null. A size Talentia does not list
// (`item.size` null, lib/talentia/parse.js attachmentOf) is not checked; the name, the one entry and its checksum are.
export async function attachmentBytes(blob, item) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const sized = (n) => !Number.isFinite(item.size) || n === item.size;
  const zipped = isZip(bytes);
  if ((!zipped || /\.zip$/i.test(item.name)) && sized(bytes.length)) return bytes;
  if (!zipped) return null;
  try {
    const entries = unzipEntries(bytes);
    const base = (name) => String(name).split(/[\\/]/).pop().normalize('NFC');
    if (entries.length !== 1 || base(entries[0].name) !== base(item.name) || !sized(entries[0].size)) return null;
    return await zipEntryBytes(bytes, entries[0]);
  } catch {
    return null;
  }
}

// attachmentBytes as a Blob of `type`: the download itself when it is the file, never copied (1.64.1: a file of up to
// 100 MB read once, not three times); the archive's entry otherwise.
export async function attachmentBlob(blob, item, type) {
  const zipped = isZip(new Uint8Array(await blob.slice(0, 4).arrayBuffer()));
  if ((!zipped || /\.zip$/i.test(item.name)) && (!Number.isFinite(item.size) || blob.size === item.size)) return blob.slice(0, blob.size, type);
  if (!zipped) return null;
  const bytes = await attachmentBytes(blob, item);
  return bytes ? new Blob([bytes], { type }) : null;
}

// The receipts function's list a PO was read from (1.52): its POs received in full ('received') or closed ('closed'),
// else null (the usual list). Their reads go through the same list (EngdeSession.showList).
export const listModeOf = (order) => (order?.source === 'received' || order?.source === 'closed' ? order.source : null);
// Which of those lists a row of Talentia's "Tous" list is in (1.65, observed 2026-12-08: "Tous" is the three lists at
// once): 'closed' (isSolde), 'received' (status 3, received in full), else null (the usual list: still to receive).
export function listedAsOf(raw) {
  if (raw?.isSolde === true || raw?.isSolde === 'true') return 'closed';
  return String(raw?.statusEngagement ?? '') === '3' ? 'received' : null;
}
// Which of the two usual lists a row held came from, and the name of a company's list in `heldAt`.
const listOf = (order) => (order?.source === 'reception' ? 'reception' : 'entry');
const listKey = (company, kind) => `${company}|${kind}`;
// The Talentia function a PO's reads go through: the receipts function for an approved PO, the entry one otherwise.
export const functionOf = (order) => (order?.source === 'reception' || listModeOf(order) ? 'ENRDE' : 'ENGDE');

// One list of the POs the user can see: `entry` (ENGDE: being entered or awaiting approval) and `reception`
// (ENRDE: approved, still to receive). Each PO is tagged with its `source` and whether it is `mine`.
export function mergeOrderLists(entry = [], reception = [], requester = '') {
  const byKey = new Map();
  for (const [source, list] of [['entry', entry], ['reception', reception]]) {
    for (const o of list) {
      const key = `${o.company || ''}|${o.id || `#${o.number}`}`;
      if (!byKey.has(key)) byKey.set(key, { ...o, source, mine: isMine(o, requester) });
    }
  }
  return [...byKey.values()];
}

// The PO a journaled attempt created, when Talentia said which: by the number it answered (in the send's company).
// Without that number nothing proves which PO a send created: see createdOrderCandidates().
export function findCreatedOrder(orders, journal) {
  if (!journal?.poNumber) return null;
  return orders.find((o) => o.number === String(journal.poNumber) && (!journal.company || !o.company || o.company === journal.company)) || null;
}

// POs that could be the one a journaled attempt created when Talentia never said its number: the requester's POs, in
// the send's company, that did not exist before the header was sent (journaled max id/number over the journaled lists),
// with the same supplier and description; oldest first. Only the user can tell which one, if any, is theirs.
export function createdOrderCandidates(orders, journal) {
  if (!journal || journal.poNumber) return [];
  if (journal.maxIdBefore == null && journal.maxNumberBefore == null) return [];
  // Lists read only partly before the send: their highest id/number proves nothing (an older PO could match).
  if (journal.listCompleteBefore === false) return [];
  const d = journal.draft || {};
  const desc = normalizeText(d.description);
  const sources = journal.boundarySources || ['entry'];
  return orders.filter((o) => sources.includes(o.source || 'entry')
    && (!journal.requester || isMine(o, journal.requester))
    && (!journal.company || !o.company || o.company === journal.company)
    && (journal.maxIdBefore == null || Number(o.id) > journal.maxIdBefore)
    && (journal.maxNumberBefore == null || Number(o.number) > journal.maxNumberBefore)
    && o.supplierCode === d.supplier?.code && normalizeText(o.description) === desc)
    .sort((a, b) => Number(a.id) - Number(b.id));
}

export function expectedCentsOf(journal) {
  if (journal?.expectedCents != null) return journal.expectedCents;
  return journal?.draft ? Math.round(draftTotal(journal.draft) * 100) : null;
}

const LINE_FIELDS = ['idTemp', 'fkCategorie', 'fkFamille', 'fkArticle', 'referenceExterne', 'libelle', 'dateRealisation', 'quantite',
  'fkUniteOeuvre', 'prixUnitaire', 'montantHT', 'libelleCreditDebit', 'fkSens', 'fkCodeTVA', 'fkRubrique', 'fkCompte',
  'fkAxe0', 'fkAxe1', 'fkAxe2', 'fkAxe3'];

// Copies server-computed values into `row`; returns the last tsweRowInfo seen.
function mergeRow(row, updates, rowIndex = 0) {
  let info = null;
  for (const u of updates || []) {
    if (u && u.rowIndex === rowIndex && u.row && typeof u.row === 'object') {
      for (const f of LINE_FIELDS) if (f in u.row && u.row[f] !== undefined) row[f] = u.row[f];
      if (u.row.tsweRowInfo) info = u.row.tsweRowInfo;
    }
  }
  return info;
}

// A line list kept for later sessions is written again when it changed, or once a day (1.64.1).
const LINE_LIST_FRESH_MS = 24 * 3600 * 1000;
// POs whose page reads are kept for this page (1.66, keepDetail).
const DETAILS_MAX = 40;

const exact = (rows, key, code) => rows.find((r) => String(r[key] ?? '').toUpperCase() === String(code).toUpperCase());

function memoryCache() {
  const map = new Map();
  return { get: async (key) => map.get(key), set: async (key, value) => { map.set(key, value); } };
}


// A shared note no longer the one read (`doing`: 'changing' | 'deleting'): nothing sent, the user reads it again.
const changedNote = (doing) => new TalentiaError(ErrorKind.VALIDATION, `This shared note was changed in Talentia meanwhile: read it again before ${doing} it.`, { code: 'changed', i18n: { key: 'err.noteChanged' } });

// How often Talentia is asked who is signed in, while whose the data is keeps being decided elsewhere.
const OWNER_TRIES = 5;
// Talentia's session is no longer the person's whose data this is (1.100, lib/data-owner.js): as signed out, for them.
const otherPerson = () => new TalentiaError(ErrorKind.SIGNED_OUT, 'Another person is signed in to Talentia.', { otherPerson: true, i18n: { key: 'err.notConnected' } });

// A note is changed or deleted from the page that lists it (Talentia's "Modifier" and "Supprimer" act on the list its
// session shows): the one the session read it on last (textsOf), else it is read again first.
function onItsPage(session, note, order) {
  const where = note.entityType === COPY_TEXT_ENTITY ? 'copy' : 'po';
  if (session.textsWhere !== where || session.textsOf !== String(order.id)) {
    throw new TalentiaError(ErrorKind.VALIDATION, 'This shared note moved in Talentia meanwhile: read it again before changing it.', { code: 'changed', i18n: { key: 'err.noteChanged' } });
  }
}
export class TalentiaService extends EventTarget {
  // lineCache: { get(key), set(key, value) } keeps the last complete line lists seen in Talentia.
  constructor({ baseUrl, fetchImpl, log, lineCache } = {}) {
    super();
    this.baseUrl = baseUrl;
    this.fetchImpl = fetchImpl;
    this.logFn = log || (() => {});
    this.lineCache = lineCache || memoryCache();
    this.state = { status: 'idle', message: '', user: null };
    this.header = null;
    this.lines = null;
    this.listSession = null;
    this.receptionSession = null;
    // The window Talentia's "Tous" list is read in (loadClosedOrders, 1.65).
    this.closedSession = null;
    // That list's read in progress (`closedLoading`, of `closedLoadingFor`'s company), and whether the one after
    // connecting is still to begin, behind the approved POs (`closedPending`, 1.66).
    this.closedLoading = null;
    this.closedLoadingFor = null;
    // The last try that failed, as when the owner could not be confirmed ({ company, at, generation, attempt }), until
    // that one's or a later one's rows are read (`closedAttempts` numbers them): kept apart from `closedOrders`, whose rows stay (1.101.1, ui/full-list.js fullListFailedAt).
    this.closedFailure = null;
    this.closedAttempts = 0;
    // The companies the user chose to list (1.71, Settings & help: null = all those Talentia offers), set by the page.
    this.wantedCompanies = null;
    this.closedPending = false;
    // Whether that read after connecting is wanted now (1.66, set by the app: lib/list-snapshot.js fullListDue); null:
    // always. `(company) => boolean | Promise<boolean>`.
    this.wantsFullList = null;
    // What PO pages read, kept for this page (1.66, keepDetail): by PO, for the lists as last read (`listsVersion`).
    this.details = new Map();
    this.listsVersion = 0;
    this.detailWrites = 0;
    // The POs whose view ("Visualiser") this page opened (1.66): opening it moves their texts to its working copy
    // (README §7.8), so only these are read ahead through it (ui/po-preload.js).
    this.viewed = new Set();
    // When Talentia's usual lists were last read live (setOrders), or 0: the oldest of the listed companies' reads
    // (listedAtOf), each read's start. By company, `listedAt`: { entry, reception } (noteListed).
    this.ordersAt = 0;
    this.listedAt = new Map();
    // When the read whose rows PO Boost holds began, by company and list (listKey): none once its last read failed or was
    // refused. A read that began before it is not applied to that company's list (applyLists, 1.100).
    this.heldAt = new Map();
    // When the last read of them failed (1.98; a sign-out apart), or 0. Told as 'orders-failed'.
    this.ordersFailedAt = 0;
    // When each PO was read alone since (applyRow, 1.83), by detailKey; and the writes to POs running now, by detailKey
    // (writing): told as 'writing'. { at, row }: a list whose read began before `at` does not undo that row (newerRows).
    this.rowsAt = new Map();
    this.writesOn = new Map();
    // Receipt pages open in Talentia (each locks its PO until Réceptionner or Abandonner, observed 2026-11-28): released
    // when their receipt is left, and all at once when PO Boost's page closes (releaseReceipts).
    this.openReceipts = new Set();
    // Their record in the browser until left (lib/receipt-ledger.js, set by the app), and the windows of those this page
    // has open or is opening (`receiptWindows`): one whose Abandonner failed is tried again (recoverReceipts) while
    // Talentia's session is the same, that is until a sign-out or an expiry is seen (`sessionEndedAt`).
    this.receiptLedger = null;
    this.receiptWindows = new Set();
    this.sessionEndedAt = 0;
    // Which Finance session this is (lib/talentia/session-mark.js, set by the app): a digest, or null when unknown.
    this.sessionMark = async () => null;
    // Whose data this browser keeps (1.100, set by the app: lib/data-owner.js checkOwner): told who Talentia names
    // ({ userId, name, allowed }) and what was decided before Talentia was asked (ownerDecision), it resolves to whether it
    // is theirs, or 'again': decided meanwhile, ask Talentia again. Null: not checked (the demo). `ownMark`: the session it
    // was last checked for.
    this.checkOwner = null;
    this.ownerDecision = async () => undefined;
    this.ownMark = null;
    this.ownerAsked = null;
    // Runs `fn` while the data kept here is this page's, else rejects (1.100, set by the app: lib/store.js whileOurs).
    this.whileOurs = async (fn) => fn();
    this.orders = [];
    this.connecting = null;
    // Each connection's number (1.64.1): a read begun before a connect() leaves what that connection set alone.
    this.generation = 0;
    // Reads of the lists not started yet, by company, behind the one in progress (refreshOrders).
    this.refreshQueued = new Map();
    this.refreshTail = Promise.resolve();
    // Line lookups being opened, by connection, company and nature (ensureLineLookups).
    this.linesOpening = new Map();
    this.progressState = {};
    // How long after the last upload Talentia's list is read again before a file is called not kept (see RECHECK_MS).
    this.attachmentRecheckMs = RECHECK_MS;
  }

  // Long Talentia work reports its steps (task 'connect', 'orders' or 'reception'), so that screens can show what is
  // happening while the user waits. status: running | done | failed | skipped. `progressState[task]` keeps the latest
  // picture for a screen that opens midway.
  progress(task, step, status, detail = {}) {
    const cur = this.progressState[task];
    const fresh = !cur || cur.finished || (status === 'running' && cur.steps[step]?.status && cur.steps[step].status !== 'running');
    const state = fresh ? { startedAt: Date.now(), finished: false, steps: {} } : cur;
    state.steps[step] = { status, ...detail };
    if (step === 'end') state.finished = true;
    this.progressState[task] = state;
    this.dispatchEvent(new CustomEvent('progress', { detail: { task, step, status, ...detail } }));
  }

  // `checked`: false for a session whose person is asked apart (_connect, askOwner).
  newClient({ checked = true } = {}) {
    const client = new TalentiaClient({ baseUrl: this.baseUrl, fetchImpl: this.fetchImpl, log: this.logFn });
    if (checked) this.checkAnswers(client);
    // A PO's view names its requester (1.66): told to onRequester({ login, name }), never in the way of a read.
    client.onRequester = (found) => { try { this.onRequester?.(found); } catch { /* names only */ } };
    // A PO's view opened (1.66): reads ahead may open it again (viewedOnce).
    client.onView = (order) => { if (order?.number) this.viewed.add(this.detailKey(order)); };
    return client;
  }

  // Every answer of Talentia is the owner's, or is not used: the browser may have been signed in as somebody else since
  // the last one, in any tab, and an old window number may be one of theirs. Only another session than the last one
  // checked asks who it is; a session that cannot be told (no digest) is asked at each window opened, before the rows of
  // a list are returned (confirmRows) and before each write is sent (`sending`, in the write's own window; 1.101.1). What
  // a write answered is always handled: it is the owner's record of what they sent.
  async sameOwner(client, { write = false, opened = false, sending = false }) {
    if (!this.checkOwner) return;
    try {
      const mark = await this.sessionMark().catch(() => null);
      if (!mark) client.unverified += 1;
      if (mark ? mark === this.ownMark : !opened && !sending) return;
      if (this.ownerAsked?.mark !== mark || !mark) {
        const promise = this.askOwner(mark, opened || (sending && !mark) ? client.windowId : null);
        const asked = { mark, promise };
        this.ownerAsked = asked;
        const over = () => { if (this.ownerAsked === asked) this.ownerAsked = null; };
        promise.then(over, over);
        await promise;
      } else await this.ownerAsked.promise;
    } catch (err) {
      if (!write) throw err;
    }
  }

  checkAnswers(client) {
    client.onAnswer = (c, answer) => this.sameOwner(c, answer);
    client.confirmRows = () => this.confirmRows();
  }

  // Asked anew, never answered by a question already on its way: the rows were read before it.
  async confirmRows() {
    await this.askOwner(await this.sessionMark().catch(() => null), null);
  }

  // Lists read together (1.101.1): `read(held)` gives `held` to each, and who is signed in is asked once, after the last
  // was answered, when an answer of one could not be told whose. A list read alone asks by itself (listAllOrders).
  async readTogether(read) {
    const held = { unverified: false };
    const result = await read(held);
    if (held.unverified) await this.confirmRows();
    return result;
  }

  async askOwner(mark, windowId) {
    const { theirs } = await this.whose(async () => {
      const client = this.newClient({ checked: false });
      client.windowId = windowId;
      return { user: await client.context() };
    });
    if (!theirs) throw otherPerson();
    this.ownMark = mark;
  }

  // Whether the data here is that of the person `ask` has Talentia name ({ user, access }), with what it read. Asked again
  // when whose the data is was decided while it waited (another tab, another person): its answer may be the older one.
  async whose(ask) {
    for (let tries = 0; tries < OWNER_TRIES; tries++) {
      const since = this.checkOwner ? await this.ownerDecision() : undefined;
      const read = await ask();
      const { user, access } = read;
      const theirs = !this.checkOwner || await this.checkOwner({ userId: user.userId, name: user.userName, allowed: access ? access.allowed : null }, since);
      if (theirs !== 'again') return { ...read, theirs };
    }
    throw otherPerson();
  }

  // A Talentia window holds one function session (always N.1): opening a function replaces the previous one
  // (observed 2026-11-26). Every session PO Boost keeps open therefore gets its own window.
  openSession(fn = 'ENGDE') {
    return EngdeSession.open(this.newClient(), fn);
  }

  setState(patch) {
    if (patch.status === 'signed_out' || patch.status === 'expired') this.sessionEndedAt = Date.now();
    this.state = { ...this.state, ...patch };
    this.dispatchEvent(new CustomEvent('state', { detail: this.state }));
  }

  // The date a PO sent now gets (Talentia's own): as its form said today, else, read on an earlier day (still connected
  // since), today.
  get poDate() {
    const { poDate, poDateAt } = this.state;
    return poDate && todayIso(new Date(poDateAt || 0)) === todayIso() ? poDate : todayIso();
  }

  get company() {
    return this.state.company || this.state.user?.company || '';
  }

  // The companies listed (1.71): those chosen among those Talentia offers, else the company connected to.
  get companies() {
    const list = Array.isArray(this.state.companies) ? this.state.companies.filter(Boolean) : [];
    return list.length ? list : [this.company].filter(Boolean);
  }

  // The companies listed as one key (lib/companies.js scopeKey: one company's is its code).
  get scope() {
    return scopeKey(this.companies);
  }

  // The companies the user chose (null = all): applied now; connected, the lists are read again for them (resolves once
  // the usual lists are, the full list following).
  setWantedCompanies(chosen) {
    this.wantedCompanies = Array.isArray(chosen) && chosen.length ? [...chosen] : null;
    if (this.state.status !== 'connected') return Promise.resolve(false);
    const before = this.scope;
    const companies = chosenCompanies({ chosen: this.wantedCompanies, available: (this.state.companyChoices || []).map((c) => c.code), main: this.company });
    if (scopeKey(companies) === before) return Promise.resolve(false);
    this.closedOrders = null;
    this.listReads = null;
    this.setState({ companies });
    return this.refreshOrders(companies).then(() => {
      this.loadClosedOrders(companies).catch(() => {});
      return true;
    });
  }

  async connect({ company } = {}) {
    if (this.connecting) return this.connecting;
    this.connecting = this._connect(company).finally(() => { this.connecting = null; });
    return this.connecting;
  }

  async _connect(company) {
    const generation = ++this.generation;
    this.setState({ status: 'connecting', message: '' });
    this.client = this.newClient({ checked: false });
    this.header = null;
    this.lines = null;
    this.listSession = null;
    this.receptionSession = null;
    this.closedSession = null;
    this.receptionLoading = false;
    this.closedPending = false;
    this.closedLoad = null;
    let step = 'session';
    try {
      // Whose data this browser keeps, before anything of theirs is asked for (1.100).
      const { mark, access, user, receptions, theirs } = await this.whose(async () => {
        this.progress('connect', 'session', 'running');
        await this.client.allocateWindow();
        const mark = this.checkOwner ? await this.sessionMark().catch(() => null) : null;
        // The window's read-only services (not function sessions), asked at once (1.64.1): the access to both functions and
        // the user. The receipts function's is not required: only a sign-out there stops connecting.
        this.progress('connect', 'user', 'running');
        const [access, user, receptions] = await Promise.all([
          this.client.checkAccess('ENGDE'),
          this.client.context().catch((err) => {
            step = 'user';
            throw err;
          }),
          this.client.checkAccess('ENRDE').then((a) => a.allowed, (err) => {
            if (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT) throw err;
            return null;
          }),
        ]);
        this.progress('connect', 'session', 'done');
        this.progress('connect', 'user', 'done');
        return { mark, access, user, receptions };
      });
      if (!theirs) {
        this.setState({ status: 'locked', user, message: '', requester: '', requesterLabel: '' });
        return this.state;
      }
      if (this.checkOwner) this.ownMark = mark;
      this.checkAnswers(this.client);
      if (!access.allowed) {
        this.setState({ status: 'no_access', user, message: '' });
        return this.state;
      }
      const chosen = company || user.company;
      step = 'form';
      this.progress('connect', 'form', 'running', { company: chosen });
      const unverified = this.client.unverified;
      const header = await EngdeSession.open(this.client);
      // The companies the user may list (1.71), as Talentia's criteria page offers them; not said: the user's own.
      const choices = await header.companyChoices().catch((err) => {
        if (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT) throw err;
        return null;
      });
      const companies = chosenCompanies({ chosen: this.wantedCompanies, available: (choices || []).map((c) => c.code), main: chosen });
      const listSince = Date.now();
      const entry = await header.listCompanies(companies.length ? companies : [chosen], null, { held: {} });
      const entryOrders = entry.orders;
      // The new-PO form opens for the company connected to.
      if (companies.length !== 1 || companies[0] !== chosen) await header.selectCompany(chosen);
      await header.openCreateForm();
      // The list and the form asked about together, before anything of them is used (1.101.1).
      if (this.client.unverified !== unverified) await this.confirmRows();
      this.progress('connect', 'form', 'done', { company: chosen });
      this.progress('connect', 'end', 'done');
      this.header = header;
      this.receptionSession = null;
      // Approved POs are read next, in the background: until then the pages say they are on their way, never that there
      // are none (1.63.1).
      this.receptionLoading = receptions !== false;
      // Talentia's full list follows them (1.66): the POs to act on first, those received in full or closed after (its
      // "Tous" answered in 10 s where the receipts list took 1.6 s, observed 2026-12-08).
      this.closedPending = receptions !== false;
      const requester = header.defaults?.fkDemandeur || '';
      this.setState({
        status: 'connected', user, company: chosen, companies, companyChoices: choices || [], companiesRefused: entry.refused || [], message: '', receptions,
        requester, requesterLabel: header.defaults?.fkDemandeurLibelle || user.userName,
        poDate: frToIso(header.defaults?.dateEngagement) || todayIso(), poDateAt: Date.now(), connectedAt: Date.now(),
      });
      this.noteListRead('entry', entry);
      const read = companies.length ? companies : [chosen];
      this.noteListed(read, listSince, 'entry');
      this.heldAt.clear();
      this.noteHeld(read, 'entry', listSince, entry.refused);
      this.setOrders(this.newerRows(mergeOrderLists(entryOrders, [], requester), read, listSince, true), entry.complete !== false);
      const scope = scopeKey(companies);
      // Approved POs (receipts list) load in the background so that connecting stays fast.
      this.receptionLoad = receptions === false ? Promise.resolve()
        : this.loadReceptionOrders(companies).catch((err) => this.handleSignedOut(err)).finally(() => {
          if (generation !== this.generation) return;
          // Still connected to that company, not read meanwhile (a page asked for it first), and wanted (1.66: not read
          // again while recent, wantsFullList): read now, in the background too. Only a sign-out is thrown (said by
          // loadClosedOrders); otherwise `closedOrders.ok` says.
          const current = () => generation === this.generation && this.state.status === 'connected' && this.scope === scope;
          const read = this.closedOrders?.company === scope && this.closedOrders.generation === generation;
          let wanted = false;
          try {
            wanted = !current() || read ? false : this.wantsFullList ? this.wantsFullList(scope) : true;
          } catch {
            wanted = true;
          }
          const begin = (want) => {
            if (generation !== this.generation) return null;
            this.closedPending = false;
            if (want && current()) return this.loadClosedOrders(companies).catch(() => {});
            // Not read now: the pages stop saying it is on its way.
            this.dispatchEvent(new CustomEvent('closed-loading', { detail: { company: scope, loading: false, skipped: true } }));
            return null;
          };
          if (typeof wanted?.then === 'function') this.closedLoad = Promise.resolve(wanted).catch(() => true).then(begin);
          else this.closedLoad = begin(wanted);
          this.receptionsSettled();
        });
      return this.state;
    } catch (err) {
      this.progress('connect', step, 'failed');
      this.progress('connect', 'end', 'failed');
      this.handleError(err);
      return this.state;
    }
  }

  handleError(err) {
    if (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT) {
      const wasConnected = this.state.status === 'connected';
      this.setState({ status: wasConnected ? 'expired' : 'signed_out', message: '' });
    } else {
      this.setState({ status: 'error', message: err?.message || String(err), i18n: err?.i18n || null, detail: err?.detail || '' });
    }
  }

  handleSignedOut(err) {
    if (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT) this.handleError(err);
  }

  // Runs a read with the header session. Refused as an old page's read is: the form rendered again in its window
  // (consultationIds can go stale, see docs §5.2), then, refused again, opened in a new window (1.64.1); the read done
  // once more each time. One rendering (one window) for every read refused meanwhile.
  async withHeader(fn) {
    const header = this.header;
    if (!header) throw new TalentiaError(ErrorKind.SIGNED_OUT, 'Not connected', { i18n: { key: 'err.notConnected' } });
    const signedOut = (err) => {
      this.handleSignedOut(err);
      return err;
    };
    try {
      return await fn(header);
    } catch (err) {
      if (!staleRead(err)) throw signedOut(err);
    }
    try {
      return await fn(await this.shared('headerRender', header, () => header.openCreateForm().then(() => header)));
    } catch (err) {
      if (!staleRead(err)) throw signedOut(err);
    }
    try {
      return await fn(await this.shared('headerReopen', header, () => this.reopenHeader(header)));
    } catch (err) {
      throw signedOut(err);
    }
  }

  // `open()` once for `of` while it runs: every caller asking meanwhile shares it (kept as this[slot]).
  shared(slot, of, open) {
    if (this[slot]?.of === of) return this[slot].promise;
    const promise = open();
    this[slot] = { of, promise };
    promise.finally(() => { if (this[slot]?.promise === promise) this[slot] = null; }).catch(() => {});
    return promise;
  }

  // The new-PO form in a new window, for the company connected to, in place of `old` (unless connected again meanwhile).
  async reopenHeader(old) {
    const generation = this.generation;
    const header = await this.openSession();
    await header.selectCompany(this.company);
    await header.openCreateForm();
    if (generation === this.generation && this.header === old) this.header = header;
    return header;
  }

  async searchSuppliers(text) {
    const { rows, total } = await this.withHeader((s) => s.consult(s.headerForm, 'fkFournisseur', text, {
      params: { fkTypeTiers: '' }, dateIso: this.state.poDate || todayIso(),
    }));
    return { total, items: rows.map((r) => ({ code: r.ukNumeroCompte, label: r.libCompte || r.libCourtCompte || r.ukNumeroCompte, hint: r.fkTypeTiers || '' })) };
  }

  async supplierDetails(code) {
    return supplierFacts(await this.withHeader((s) => s.supplierChanged(code, '')), code);
  }

  async searchDepartments(text) {
    const { rows, total } = await this.withHeader((s) => s.consult(s.headerForm, 'fkCodeService', text));
    return { total, items: rows.map(departmentItem) };
  }

  // The company's departments (1.100), read once per company and connection: a page at a time while each brings new
  // ones, DEPARTMENT_PAGES at most. `total` above `items.length`: Talentia has more, found by searching.
  listDepartments() {
    const key = `${this.generation}|${this.company}`;
    if (this.departmentList?.key === key) return this.departmentList.promise;
    const promise = this.withHeader(async (s) => {
      const found = new Map();
      let total = 0;
      for (let page = 0; page < DEPARTMENT_PAGES; page++) {
        let res;
        try {
          res = await s.consult(s.headerForm, 'fkCodeService', '', { page });
        } catch (err) {
          if (!page || staleRead(err) || err?.kind === ErrorKind.SIGNED_OUT) throw err;
          break;
        }
        if (!page) total = res.total;
        const before = found.size;
        for (const r of res.rows) if (!found.has(r.ukCode)) found.set(r.ukCode, departmentItem(r));
        if (found.size >= total || found.size === before) break;
      }
      return { items: [...found.values()], total: Math.max(total, found.size) };
    });
    this.departmentList = { key, promise };
    promise.catch(() => { if (this.departmentList?.promise === promise) this.departmentList = null; });
    return promise;
  }

  async departmentDetails(code) {
    const v = await this.withHeader((s) => s.departmentChanged(this.state.requester, code));
    // `axis`: its place in Talentia (0 = cost center, 1 = project), kept as an empty one is left out.
    const axes = [0, 1, 2, 3].map((i) => ({ code: v[`fkAxe${i}`] || '', label: v[`fkAxe${i}Libelle`] || '', axis: i })).filter((a) => a.code);
    return { axes, label: v.fkCodeServiceLibelle || '' };
  }

  async listNatures(departmentCode) {
    const rows = await this.withHeader((s) => s.dropdown(s.headerForm, 'fkNature', {
      fkDemandeur: this.state.requester, fkCodeService: departmentCode || '', niveauEngagement: s.defaults?.niveauEngagement || '2',
    }));
    return rows.map((r) => ({ code: r.ukCode, label: r.libelle || r.ukCode }));
  }

  async natureDetails(code) {
    const v = await this.withHeader((s) => s.natureChanged(code));
    return { label: v.natureLibelle || code, manualReceipt: v.isReceptionManuelle === '1' };
  }

  // The companies Talentia offers the user, read again for an export (1.82) when connecting could not read them: kept in
  // the state, nothing else changed (the lists and their companies stay as they are). [] when Talentia does not say.
  async readCompanyChoices() {
    if (this.state.companyChoices?.length) return this.state.companyChoices;
    try {
      const choices = await (await this.openSession()).companyChoices();
      if (choices?.length) this.setState({ companyChoices: choices });
      return choices || [];
    } catch (err) {
      this.handleSignedOut(err);
      if (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT) throw err;
      return [];
    }
  }

  // The companies Talentia offers the user, read again (1.71: Settings & help's Refresh), in a window of its own; the
  // companies listed follow (those chosen among them).
  async refreshCompanyChoices() {
    try {
      const s = await this.openSession();
      const choices = await s.companyChoices();
      if (!choices?.length) return choices || [];
      const companies = chosenCompanies({ chosen: this.wantedCompanies, available: choices.map((c) => c.code), main: this.company });
      const changed = scopeKey(companies) !== this.scope;
      this.setState({ companyChoices: choices, ...(changed ? { companies } : {}) });
      if (changed) {
        this.closedOrders = null;
        this.listReads = null;
        this.refreshOrders(companies).then(() => this.loadClosedOrders(companies)).catch(() => {});
      }
      return choices;
    } catch (err) {
      this.handleSignedOut(err);
      throw err;
    }
  }

  // The companies the new-PO form offers (1.71: those listed first; all of them when none of those is offered).
  async listCompanies() {
    const rows = await this.withHeader((s) => s.dropdown(s.headerForm, 'fkSociete', {}));
    const all = rows.map((r) => ({ code: r.ukCode, label: r.libelleSociete || r.ukCode }));
    const listed = new Set(this.companies);
    const mine = all.filter((c) => listed.has(c.code));
    return mine.length ? [...mine, ...all.filter((c) => !listed.has(c.code))] : all;
  }

  // Line lookups come from a read-only view of one of the user's POs with the same nature (another's only when the user
  // has none: its view makes Talentia move that PO's texts to its working copy, observed 2026-12-04). A view refused, the
  // next one, LINE_SAMPLE_TRIES at most (1.64.4). Opened once for every caller asking meanwhile (1.64.1).
  async ensureLineLookups(natureCode, company = this.company) {
    const l = this.lines;
    if (l && l.nature === natureCode && l.company === company && (l.session || l.reason)) return l;
    if (!this.client) throw new TalentiaError(ErrorKind.SIGNED_OUT, 'Not connected', { i18n: { key: 'err.notConnected' } });
    const key = `${this.generation}|${company}|${natureCode}`;
    if (!this.linesOpening.has(key)) {
      this.linesOpening.set(key, this.openLineLookups(natureCode, company).finally(() => this.linesOpening.delete(key)));
    }
    return this.linesOpening.get(key);
  }

  async openLineLookups(natureCode, company) {
    const generation = this.generation;
    const keep = (lines) => {
      if (generation === this.generation) this.lines = lines;
      return lines;
    };
    const session = await this.openSession();
    await session.selectCompany(company);
    const orders = await session.listOrders();
    const ofNature = orders.filter((o) => o.nature === natureCode).sort(newestFirst);
    const mine = ofNature.filter((o) => isMine(o, this.state.requester));
    const candidates = [...mine, ...ofNature.filter((o) => !mine.includes(o))].slice(0, LINE_SAMPLE_TRIES);
    let refused = null;
    let viewing = session;
    for (const sample of candidates) {
      try {
        await viewing.openView(sample, { background: true });
        return keep({ nature: natureCode, company, session: viewing, sample: sample.number });
      } catch (err) {
        if (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT) throw err;
        refused = err;
        // Refused as an old page's read is: the next one from a new window, its list read there.
        if (staleRead(err)) {
          viewing = await this.openSession();
          await viewing.selectCompany(company);
          await viewing.listOrders();
        }
      }
    }
    // Usually the nature's POs are approved already: view the user's latest approved one, if Talentia offers a view.
    const approved = await this.viewOwnApproved(natureCode, company);
    if (!approved && refused) throw refused;
    return keep(approved
      ? { nature: natureCode, company, session: approved.session, sample: approved.order.number }
      : { nature: natureCode, company, session: null, reason: 'no_sample' });
  }

  // Runs a read with the line lookups of `natureCode` (ensureLineLookups; `fn(lines)`, its session null when there is no
  // PO to view). Refused as an old page's read is: the view opened again in a new window and the read done once more
  // (1.64.1).
  async withLines(natureCode, company, fn) {
    const lines = await this.ensureLineLookups(natureCode, company);
    if (!lines.session) return fn(lines);
    try {
      return await fn(lines);
    } catch (err) {
      if (!staleRead(err)) throw err;
    }
    if (this.lines === lines) this.lines = null;
    return fn(await this.ensureLineLookups(natureCode, company));
  }

  // A PO of `natureCode` sent in `company`: line lookups found without a PO to view are looked for again (1.64.1).
  lineSampleSent(natureCode, company) {
    const l = this.lines;
    if (l && !l.session && l.nature === natureCode && l.company === company) this.lines = null;
  }

  async viewOwnApproved(natureCode, company) {
    if (this.state.receptions === false) return null;
    try {
      const session = await this.openSession('ENRDE');
      await session.selectCompany(company);
      const order = (await session.listOrders()).filter((o) => o.nature === natureCode && isMine(o, this.state.requester)).sort(newestFirst)[0];
      const form = order ? await session.openView(order) : null;
      return form && session.findConsultation(form, 'fkCategorie') ? { session, order } : null;
    } catch (err) {
      if (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT) throw err;
      return null;
    }
  }

  // Lines of an existing PO, read-only, through the view Talentia offers for it: ENGDE for POs not approved yet,
  // ENRDE (receipts list) for approved ones. `lines` is null when no view is offered; `offered` names the actions.
  // `receiptPage`: for an approved PO Talentia offers no view of (observed 2026-11-27), its lines as its receipt page
  // shows them (receiptPageLines): for copies the user asked for (a new PO from it, Renew, Like last time, an export).
  // `lane` (1.82, lib/talentia/lane.js): an export reading several POs at once; its window opened and its list read in
  // turn with the others'.
  async orderLines(order, { receiptPage = false, lane = null } = {}) {
    const stamp = this.detailsStamp();
    const kept = (result) => {
      this.keepDetail('lines', order, { fn: result.fn, lines: result.lines, offered: result.offered, totalOffered: !!result.totalOffered, finalOffered: !!result.finalOffered, cancelOffered: result.cancelOffered ?? null, fromReceipt: !!result.fromReceipt }, stamp);
      return result;
    };
    const fn = functionOf(order);
    const viewed = await readOnceMore(async (session) => {
      await this.listedIn(session, order, lane);
      const form = await session.openView(order);
      const offered = session.offeredActions || [];
      // Its row menu offers "Réception totale" (1.77): the PO's page then offers to receive everything left.
      const totalOffered = !!session.totalOffered;
      // And "Réception avec blocage": a final receipt.
      const finalOffered = !!session.finalOffered;
      // And "Réception Annulation" (1.77.1; null: not read from the receipts list).
      const cancelOffered = session.cancelOffered ?? null;
      if (!form) return { fn, lines: null, offered, totalOffered, finalOffered, cancelOffered, session: null };
      const rows = await session.readLines();
      return { fn, lines: rows.map((r) => lineOfRow(r)), offered, totalOffered, finalOffered, cancelOffered, session };
    }, () => this.laneSession(fn, lane));
    if (viewed.lines || !receiptPage || order.source !== 'reception') return kept(viewed);
    try {
      const rows = await this.receiptPageLines(order);
      return kept(rows ? { ...viewed, lines: rows.map((r) => lineOfRow(r, { receipt: true })), fromReceipt: true } : viewed);
    } catch (err) {
      if (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT) throw err;
      return viewed;
    }
  }

  // An approved PO's lines (category, subcategory, item, unit, quantity ordered, unit price) as its "Réception partielle"
  // page shows them, in a window of its own, then left with Abandonner at once: no quantity entered, nothing saved, the
  // PO's lock released (opening the page locks the PO, observed). Only when Talentia offers no view of the PO (never
  // observed). Null when Talentia offers no receipt page for it.
  async receiptPageLines(order) {
    const po = String(order.number);
    return readOnceMore(async (session) => {
      await session.selectCompany(order.company || this.company);
      const { orders } = await session.listAllOrders();
      const row = orders.find((o) => sameOrder(o, order));
      const mark = await this.sessionMark().catch(() => null);
      if (!row || !(await this.openReceiptPage(session, row, order.company || this.company, mark))) return null;
      this.recordReceipt(session.sid, po, order.company || this.company, mark);
      try {
        const rows = await session.readLines();
        return rows.length ? rows : null;
      } finally {
        this.forgetReceipt(session.sid, { left: await session.abandonReceipt().then(() => true, () => false) });
      }
    }, () => this.openSession('ENRDE'));
  }

  // Whether `order`, said locked, still is (1.56). Talentia says so nowhere else than as its receipt page opens:
  // that page is opened in a window of its own, as receiptPageLines does, and when it opens
  // (the PO is free) left at once with Abandonner: nothing entered, nothing saved, its lock released. A locked PO opens
  // nothing (Talentia shows its list and says so). Told to onReceiptLock as any receipt page is. Resolves to 'locked',
  // 'free', or null when Talentia's list of POs to receive no longer has it or offers no receipt page for it.
  async checkReceiptLock(order) {
    const po = String(order.number);
    const company = order.company || this.company;
    try {
      return await readOnceMore(async (session) => {
        const orders = await this.listedIn(session, order);
        const row = orders.find((o) => sameOrder(o, order));
        if (!row) return null;
        const mark = await this.sessionMark().catch(() => null);
        let page;
        try {
          page = await this.openReceiptPage(session, row, company, mark);
        } catch (err) {
          if (err?.code === 'locked') return 'locked';
          throw err;
        }
        if (!page) return null;
        this.recordReceipt(session.sid, po, company, mark);
        this.forgetReceipt(session.sid, { left: await session.abandonReceipt().then(() => true, () => false) });
        return 'free';
      }, () => this.openSession('ENRDE'));
    } catch (err) {
      this.handleSignedOut(err);
      throw err;
    }
  }

  // A receipt page of `row` opened in `session` (EngdeSession.openReceipt): whether Talentia said the PO is locked, or
  // opened it (no longer locked), told to `onReceiptLock({ company, po, locked })` (1.48: kept and shown by the app).
  // Another receipt form answered is recorded before it is left (1.100), and stays so when its Abandonner failed: tried
  // again (recoverReceipts) as one whose Abandonner failed is (1.64.1), with `mark`: the session's digest taken before the page
  // was asked for (1.64.4: one taken after could be a later session's, and Abandonner replayed in someone else's window).
  async openReceiptPage(session, row, company, mark = null, { final = false } = {}) {
    let page;
    try {
      page = await session.openReceipt(row, { final, leaving: () => this.recordReceipt(session.sid, String(row.number), company, mark) });
    } catch (err) {
      if (err?.code === 'locked') this.onReceiptLock?.({ company, po: String(row.number), locked: true });
      if (err?.receiptLeft === false) {
        this.recordReceipt(session.sid, String(row.number), company, mark);
        this.forgetReceipt(session.sid, { left: false });
      } else if (err?.receiptLeft) this.forgetReceipt(session.sid);
      throw err;
    }
    if (page) this.onReceiptLock?.({ company, po: String(row.number), locked: false });
    return page;
  }

  // Leaves every receipt page still open (Abandonner): when PO Boost's page closes (`keepalive`: the requests outlive it).
  // Not once nothing leaves any more (`shut`: another person signed in, 1.100): their records stay, for their owner's next
  // page (recoverReceipts).
  releaseReceipts({ keepalive = false, shut = false } = {}) {
    if (shut) return Promise.resolve([]);
    return Promise.all([...this.openReceipts].map((r) => r.close({ keepalive })));
  }

  // A receipt page opened in window `sid` (its PO locked): recorded at once; and forgotten once left (`left`), or only
  // no longer in use when its Abandonner failed (recorded still, to try again). In the same turn as Talentia's answer,
  // nothing waited for: this tab may close at any time. Though the data was locked meanwhile (its owner's next page leaves
  // it) or deleted (1.100: the record says which data it is of, lib/receipt-ledger.js).
  recordReceipt(sid, po, company, mark = null) {
    this.receiptWindows.add(String(sid));
    try { this.receiptLedger?.add({ sid, po, company, mark }); } catch { /* the page's own release still runs */ }
  }

  forgetReceipt(sid, { left = true } = {}) {
    this.receiptWindows.delete(String(sid));
    if (left) {
      try { this.receiptLedger?.remove(sid); } catch { /* see recordReceipt */ }
    }
  }

  trackReceipt(receipt) {
    this.openReceipts.add(receipt);
  }

  untrackReceipt(receipt, { record = true } = {}) {
    this.openReceipts.delete(receipt);
    this.forgetReceipt(receipt.session.sid, { left: record });
  }

  // Receipt pages left open, left in their own window when Talentia's session is shown to be the one that opened them;
  // otherwise only said, as their PO may stay locked. Only the window that opened a receipt can leave it, and a window
  // of another session cannot be told from it by its number (reused across sign-ins, observed 2026-11-28): Abandonner
  // there could drop what someone is entering. So:
  // - this page's whose Abandonner failed: tried again while no sign-out or expiry was seen since, a quarter of an hour
  //   at most, and only when its session digest (recorded before its page was asked for) is the current one (1.64.4);
  //   kept for the next try when it fails again;
  // - those of a dead PO Boost tab (a crash): left when the digest of Finance's session cookies recorded with them is
  //   the current one (12 hours at most); else said. By one page at a time.
  // A record goes once its page was left, or can never be: never before, and not for a request that did not leave (the
  // data locked meanwhile, 1.100): kept then, for its owner's next page.
  // Resolves to { left, stuck } (their PO numbers).
  async recoverReceipts() {
    const ledger = this.receiptLedger;
    const out = { left: [], stuck: [] };
    if (!ledger || this.state.status !== 'connected') return out;
    if (this.recovering) return this.recovering;
    this.recovering = (async () => {
      // Those of data deleted since: never said, never left from here.
      await this.whileOurs(() => ledger.dropDeleted()).catch(() => {});
      // Read again for each: leaving the one before took a while.
      const current = () => this.sessionMark().catch(() => null);
      const leave = (entry) => new EngdeSession(this.newClient(), { sid: entry.sid, csrf: null }, 'ENRDE').abandonReceipt();
      // Said and forgotten without asking Talentia: only while the data is this page's (another person signed in gives
      // another digest too). Whether it was.
      const giveUp = (entry) => this.whileOurs(() => { ledger.drop(entry); out.stuck.push(entry.po); return true; }).catch(() => false);
      const leaveOrphans = async () => {
        for (const entry of await ledger.orphans()) {
          const mark = await current();
          let left = false;
          if (mark && entry.mark === mark && Date.now() - entry.at < RECEIPT_RECOVER_MS) {
            try {
              await leave(entry);
              left = true;
            } catch (err) {
              if (err?.notSent) continue;
            }
            ledger.drop(entry);
            (left ? out.left : out.stuck).push(entry.po);
          } else if (!await giveUp(entry)) continue;
          this.logFn({ level: left ? 'info' : 'warn', label: left ? 'receipt left open by a closed tab, left' : 'receipt left open by a closed tab, may stay locked' });
        }
      };
      const locks = globalThis.navigator?.locks;
      await (locks ? locks.request(RECEIPT_RECOVER_LOCK, leaveOrphans) : leaveOrphans());
      for (const entry of ledger.mine().filter((e) => !this.receiptWindows.has(e.sid))) {
        const mark = await current();
        // Abandonner is replayed only in a window shown to be this session's (1.64.4): the digest recorded before its page
        // was asked for is the current one. Without one recorded, that can never be shown: said, never sent. The current
        // one not readable now: kept, tried again next time (until it is too late, then said).
        const otherSession = !!mark && !!entry.mark && entry.mark !== mark;
        if (otherSession || !entry.mark || entry.at <= this.sessionEndedAt || Date.now() - entry.at > RECEIPT_RETRY_MS) {
          if (await giveUp(entry)) this.logFn({ level: 'warn', label: 'receipt not left, may stay locked' });
          continue;
        }
        if (entry.mark !== mark) continue;
        try {
          await leave(entry);
          ledger.drop(entry);
          out.left.push(entry.po);
          this.logFn({ level: 'info', label: 'receipt left on a second try' });
        } catch { /* tried again next time */ }
      }
      return out;
    })().finally(() => { this.recovering = null; });
    return this.recovering;
  }

  // ---------------------------------------------------------------- a PO's history ("Révision", 1.51)

  // `session` on the list `order` was read from (its company, then the list of POs received in full or closed when it
  // came from one, 1.52), that list read: Talentia's row menus act on the list a window shows.
  async listedIn(session, order, lane = null) {
    const read = async () => {
      await session.selectCompany(order.company || this.company);
      const mode = listModeOf(order);
      if (mode) await session.showList(mode);
      else await session.showUsualList();
      return session.listOrders();
    };
    return lane ? lane.list(read) : read();
  }

  // A window of its own for `fn`, opened in turn with an export's list reads (`lane`, 1.82).
  laneSession(fn, lane = null) {
    return lane ? lane.open(() => this.openSession(fn)) : this.openSession(fn);
  }

  // A session of the receipts list on `order`'s history page (EngdeSession.openRevision) and its list read; reads only.
  // Null when Talentia offers no history page for the PO.
  async revisionOf(session, order, lane = null) {
    await this.listedIn(session, order, lane);
    if (!(await session.openRevision(order))) return null;
    return session.readRevision();
  }

  // `order`'s receipts and their invoices as Talentia's "Révision" page lists them (lib/order-history.js historyOf), in a
  // window of its own: null for a PO that is not in Talentia's receipts list, or when Talentia offers no such page.
  async orderHistory(order, { lane = null } = {}) {
    if (functionOf(order) !== 'ENRDE') return null;
    const stamp = this.detailsStamp();
    try {
      const history = await readOnceMore(async (session) => {
        const rows = await this.revisionOf(session, order, lane);
        if (!rows) return null;
        const read = historyOf(rows, order);
        if (!read) throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia\'s history page did not list this PO as expected.', { label: 'PO history', i18n: { key: 'err.historyList' } });
        return read;
      }, () => this.laneSession('ENRDE', lane));
      this.keepDetail('history', order, history, stamp);
      return history;
    } catch (err) {
      this.handleSignedOut(err);
      throw err;
    }
  }

  // An invoice's files (`invoice`: one of orderHistory()'s), as its "Pièces jointes" lists them, read when asked, in a
  // window of its own: the PO's history read again, the same invoice found in it, then its attachments. Reads only.
  // Each: an attachment (lib/talentia/parse.js attachmentOf: `link` for a link, as to an invoice capture service).
  async invoiceFiles(order, invoice) {
    try {
      return await readOnceMore(async (session) => {
        const rows = await this.revisionOf(session, order);
        if (!rows) throw new TalentiaError(ErrorKind.VALIDATION, 'Talentia no longer offers this PO\'s history.', { i18n: { key: 'err.historyNone' } });
        const index = rows.findIndex((r) => r?.niveau === 'FACT' && String(r.id) === invoice.id && String(r.identifier) === invoice.number && String(r.idPiece) === invoice.piece);
        if (index < 0) throw new TalentiaError(ErrorKind.VALIDATION, `Invoice ${invoice.number} is no longer in this PO's history.`, { i18n: { key: 'err.invoiceGone', params: { number: invoice.number } } });
        if (!(await session.openInvoiceAttachments(rows[index], index + 1))) return [];
        return session.listAttachments();
      }, () => this.openSession('ENRDE'));
    } catch (err) {
      this.handleSignedOut(err);
      throw err;
    }
  }

  // ---------------------------------------------------------------- shared notes (Talentia's texts of a PO, 1.62)

  // `order`'s texts, read in a session of the receipts list: each one the PO's (lib/shared-notes.js isNoteOf), or the list
  // is not used. Talentia keeps them in two lists (observed 2026-12-04): the PO's own (its row menu's "Textes"), and its
  // working copy's (its view's "Textes"), where it moves them all whenever someone opens the PO's view ("Visualiser",
  // as PO Boost does for its lines). The PO's read first, then its view opened and its copy's: a text moved between
  // the two reads is in the second. The session is left on the last page read (the copy's when the PO has a view).
  // Null when Talentia offers no texts page for the PO. `listed`: the session already lists the PO's function.
  async textsOf(session, order, { listed = false } = {}) {
    if (listed) await session.backToSearch();
    else await this.listedIn(session, order);
    if (!(await session.openTexts(order))) return null;
    const own = await this.readNotes(session, order, TEXT_ENTITY);
    await session.backToSearch();
    const copy = (await session.openView(order)) && (await session.openCopyTexts()) ? await this.readNotes(session, order, COPY_TEXT_ENTITY) : [];
    return mergeNotes(own, copy).sort(byNewest);
  }

  // `order`'s texts on the page `session` shows (`entity`: whose), newest first. A text the list cuts (lib/shared-notes.js
  // LIST_CUT: one of several lines) is read whole from its form ("Modifier", a read; the session is then left on it),
  // unless `full` is false; a form that cannot be read leaves it as listed, and the next ones too.
  async readNotes(session, order, entity, { full = true } = {}) {
    const notes = (await session.readTexts()).map(sharedNoteOf);
    if (notes.some((n) => !n)) throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia listed a text of the PO without its id.', { label: 'PO texts', i18n: { key: 'err.textsList' } });
    if (notes.some((n) => !isNoteOf(n, order, entity))) throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia listed the texts of another PO.', { label: 'PO texts', i18n: { key: 'err.textsOtherPo' } });
    for (const note of full ? notes.filter((n) => n.cut) : []) {
      let form;
      try {
        form = await session.openTextForm(note.id);
      } catch (err) {
        if (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT) throw err;
        break;
      }
      const text = cleanText(form.text);
      if (String(form.id) !== note.id || !sameText(note, { text })) break;
      Object.assign(note, { text, cut: false });
    }
    return notes.sort(byNewest);
  }

  // `order`'s shared notes: Talentia's texts of it, in a window of its own. Talentia offers them from its receipts list
  // (approved POs, received in full, closed): { available: false } for a PO not there (in approval), or when Talentia
  // offers no texts for it; else { available: true, notes } (lib/shared-notes.js sharedNoteOf, newest first). Reads only.
  async sharedNotes(order) {
    if (functionOf(order) !== 'ENRDE') return { available: false };
    const stamp = this.detailsStamp();
    try {
      const read = await readOnceMore(async (session) => {
        const notes = await this.textsOf(session, order);
        return notes ? { available: true, notes } : { available: false };
      }, () => this.openSession('ENRDE'));
      this.keepDetail('notes', order, read, stamp);
      return read;
    } catch (err) {
      this.handleSignedOut(err);
      throw err;
    }
  }

  // One write on `order`'s texts at a time across PO Boost tabs, in a window of its own, with its texts read first
  // (`before`, both lists: textsOf) and again afterward: `write(session, before)` resolves to what it sent, and
  // `settle(after, sent)` to the result from the texts read after it (or throws).
  async withTexts(order, write, settle) {
    const name = `po-boost-texts:${order.company || this.company}:${order.id}`;
    try {
      return await this.writing(order, () => withLockIfFree(name, async (lock) => {
        if (!lock) throw new TalentiaError(ErrorKind.VALIDATION, `A shared note of PO ${order.number} is being saved in another PO Boost tab: try again in a moment.`, { busy: true, i18n: { key: 'err.noteBusy', params: { po: order.number } } });
        if (functionOf(order) !== 'ENRDE') throw new TalentiaError(ErrorKind.VALIDATION, 'Talentia offers shared notes once the PO is approved.', { i18n: { key: 'err.notesNone' } });
        const session = await this.openSession('ENRDE');
        const before = await this.textsOf(session, order);
        if (!before) throw new TalentiaError(ErrorKind.VALIDATION, `Talentia offers no texts for PO ${order.number}.`, { i18n: { key: 'err.notesNone' } });
        let sent;
        let failure = null;
        try {
          sent = await write(session, before);
        } catch (err) {
          // Refused before anything was sent (checks, Talentia's form): said as is.
          if (!err?.sending) throw err;
          sent = err.sending;
          failure = err.cause || err;
        }
        // What was kept, from Talentia's lists read again (both: the PO's view, opened for it, moves a new text to its
        // copy's). Not readable: not known (never said not done, nor sent again).
        const unknown = (cause) => new TalentiaError(ErrorKind.PROTOCOL, `PO Boost could not read PO ${order.number}'s notes again: whether the change was made is not known.`, {
          outcome: 'unknown', cause, i18n: { key: 'err.noteUnknown', params: { po: order.number } },
        });
        let after;
        try {
          after = sent.unchanged ? before : await this.textsOf(session, order, { listed: true });
        } catch (err) {
          throw unknown(err);
        }
        if (!after) throw unknown(failure);
        return settle(after, sent, failure);
      }));
    } catch (err) {
      this.handleSignedOut(err);
      throw err;
    }
  }

  // Adds a shared note to `order` (`note` null) or changes `note` (one of sharedNotes(), unchanged in Talentia since it
  // was read): { title, text } as written (lib/shared-notes.js checkSharedNote). Talentia's own form, as its page sends
  // it: its dates (a new note from today, no end), type and status ("NOTE", as it offers) kept. Resolves to { note (as
  // Talentia keeps it), notes (the PO's, read after) }; throws when it was not kept, or when that is not known (outcome
  // 'unknown': the list may show it later).
  async saveSharedNote(order, { note = null, title, text }) {
    const wrote = checkSharedNote({ title, text });
    if (wrote.problem) throw new TalentiaError(ErrorKind.VALIDATION, `The note cannot be saved: ${wrote.problem}.`, { i18n: { key: `err.note.${wrote.problem}` } });
    let known = null;
    return this.withTexts(order, async (session, before) => {
      known = new Set(before.map((n) => n.id));
      let current = null;
      if (note) {
        current = before.find((n) => n.id === note.id);
        if (!current) throw new TalentiaError(ErrorKind.VALIDATION, 'This shared note is no longer in Talentia: someone deleted it meanwhile.', { code: 'gone', i18n: { key: 'err.noteGone' } });
        // Read in part (listed cut, its form not read, 1.67.0): never changed from what was not read whole.
        if (current.cut || note.cut) throw new TalentiaError(ErrorKind.VALIDATION, 'PO Boost could not read this shared note whole from Talentia: try again in a moment.', { code: 'partial', i18n: { key: 'err.notePartial' } });
        // The same note, not only the same id (1.64.4): its dates and when it was created too.
        if (!sameNote(current, note)) throw changedNote('changing');
        if (keptAs(current, wrote)) return { listed: true, unchanged: true };
        onItsPage(session, current, order);
      } else {
        // Added from the PO's own texts page, as observed (Talentia moves it to the copy's at the PO's next view).
        await session.backToSearch();
        if (!(await session.openTexts(order))) throw new TalentiaError(ErrorKind.VALIDATION, `Talentia offers no texts for PO ${order.number}.`, { i18n: { key: 'err.notesNone' } });
      }
      const form = await session.openTextForm(note ? note.id : null);
      if (note ? form.id !== note.id : form.entityId !== String(order.id) || form.entityType !== TEXT_ENTITY) {
        throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia\'s form was not for this PO\'s note.', { label: 'PO text', i18n: { key: 'err.textForm' } });
      }
      // The form holds the note just read, not only its id (1.64.4: Talentia gives a deleted text's id to another one).
      if (note && !formHolds(form, current)) throw changedNote('changing');
      // Its type and status: as the form holds them (a note changed), else "NOTE" when Talentia offers it.
      let { type, status } = form;
      if (!type || !status) {
        const choices = await session.textChoices();
        const pick = (list) => (list.includes(NOTE_KIND) ? NOTE_KIND : list[0] || '');
        type ||= pick(choices.types);
        status ||= pick(choices.statuses);
        if (!type || !status) throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia offered no type for a note.', { label: 'PO text', i18n: { key: 'err.textForm' } });
      }
      const head = [['validate', 'Valider'], ['sessionId', session.sid], ['CSRFTOKEN', session.csrf], ['__formJveName', 'textAttachmentForm'],
        ['name', wrote.title], ['dateDebut', form.dateDebut || isoToFr(todayIso())], ['dateFin', form.dateFin || ''],
        ['textAttachmentType_input', type], ['textAttachmentType', type], ['textAttachmentStatus_input', status], ['textAttachmentStatus', status],
        ['textAttachment', wrote.text.replace(/\n/g, '\r\n')]];
      const entries = note ? [...head, ['id', note.id]] : [...head, ['entityId', form.entityId], ['entityType', form.entityType], ['filter', form.filter || ''], ['id', '']];
      try {
        return await session.saveText(entries);
      } catch (err) {
        if (err?.notSent) throw err;
        throw Object.assign(new Error('sent'), { sending: { listed: false }, cause: err });
      }
    }, (after, sent, failure) => {
      // As sent; or, for a new note, the one note that appeared meanwhile when Talentia answered its list without a word,
      // and only as Talentia cuts it at its limits (1.64.4: never another beginning of the text sent, as a colleague's
      // note from the same template): never a note a colleague added meanwhile (1.64.1).
      const fresh = note ? [] : after.filter((n) => !known.has(n.id));
      const alone = !failure && !sent.alerts?.length && sent.listed === true && fresh.length === 1 && keptCut(fresh[0], wrote);
      const kept = note ? after.find((n) => n.id === note.id && keptAs(n, wrote)) : fresh.find((n) => keptAs(n, wrote)) || (alone ? fresh[0] : null);
      if (kept) return { note: kept, notes: after, unchanged: !!sent.unchanged };
      // Read again only in part (listed cut, its form not read): what Talentia kept is not known.
      if (note && after.find((n) => n.id === note.id)?.cut) {
        throw new TalentiaError(ErrorKind.PROTOCOL, `PO Boost could not read PO ${order.number}'s note whole again: whether the change was made is not known.`, {
          outcome: 'unknown', cause: failure || undefined, notes: after, i18n: { key: 'err.noteUnknown', params: { po: order.number } },
        });
      }
      // Its answer lost (a timeout, the connection cut), or a note appeared that cannot be told to be this one: Talentia
      // may still keep it; said not known, the list as it is.
      if (fresh.length || (failure && (failure.outcome === 'unknown' || failure.kind === ErrorKind.TIMEOUT || failure.kind === ErrorKind.NETWORK))) {
        const message = fresh.length ? `A note PO Boost cannot tell is this one appeared on PO ${order.number}: whether Talentia kept this one is not known.`
          : `Talentia did not answer about the note of PO ${order.number}: whether it was kept is not known.`;
        throw new TalentiaError(ErrorKind.PROTOCOL, message, {
          outcome: 'unknown', cause: failure, notes: after, i18n: { key: fresh.length ? 'err.noteUnclear' : 'err.noteUnknown', params: { po: order.number } },
        });
      }
      // Talentia's list, read after it, does not hold it: not kept.
      const said = sent.alerts?.length ? sent.alerts.join(' • ').slice(0, 300) : '';
      throw new TalentiaError(ErrorKind.VALIDATION, `Talentia did not keep the note of PO ${order.number}${said ? `: ${said}` : failure ? ` (${failure.message})` : ''}.`, {
        outcome: 'refused', cause: failure || undefined, notes: after,
        i18n: { key: said ? 'err.noteRefusedSaid' : 'err.noteRefused', params: { po: order.number, message: said } },
      });
    });
  }

  // Deletes `note` (one of sharedNotes(), unchanged in Talentia since it was read) from `order`, as Talentia's "Supprimer"
  // does, once the user confirmed it. Resolves to { notes (read after), already (it was gone already) }.
  async deleteSharedNote(order, note) {
    let already = false;
    return this.withTexts(order, async (session, before) => {
      const gone = () => {
        already = true;
        return { listed: true };
      };
      const current = before.find((n) => n.id === note.id);
      if (!current) return gone();
      // The same note, not only the same id (1.64.4): its dates and when it was created too.
      if (!sameNote(current, note)) throw changedNote('deleting');
      onItsPage(session, current, order);
      // Its page's list read once more just before, the note still as confirmed (1.64.4): "Supprimer" deletes whatever text
      // has that id when Talentia gets it. Its page opened again first when the session left it (a PO without a view, or
      // a text read whole from its form, 1.67.0); the list read as it is, its form not opened again.
      if (session.page !== 'texts') {
        await session.backToSearch();
        const back = current.entityType === TEXT_ENTITY ? await session.openTexts(order) : (await session.openView(order)) && (await session.openCopyTexts());
        if (!back) throw changedNote('deleting');
      }
      const again = (await this.readNotes(session, order, current.entityType, { full: false })).find((n) => n.id === note.id);
      if (!again) return gone();
      if (!sameNote(again, note)) throw changedNote('deleting');
      try {
        return await session.deleteText(note.id);
      } catch (err) {
        if (err?.notSent) throw err;
        throw Object.assign(new Error('sent'), { sending: { listed: false }, cause: err });
      }
    }, (after, sent, failure) => {
      if (!after.some((n) => n.id === note.id)) return { notes: after, already };
      // Its answer lost (a timeout, the connection cut, a redirect not followed): Talentia may still delete it.
      if (failure && (failure.outcome === 'unknown' || failure.kind === ErrorKind.TIMEOUT || failure.kind === ErrorKind.NETWORK)) {
        throw new TalentiaError(ErrorKind.PROTOCOL, `Talentia did not answer about the note of PO ${order.number}: whether it was deleted is not known.`, {
          outcome: 'unknown', cause: failure, notes: after, i18n: { key: 'err.noteUnknown', params: { po: order.number } },
        });
      }
      throw new TalentiaError(ErrorKind.VALIDATION, `Talentia did not delete the note of PO ${order.number}${failure ? ` (${failure.message})` : ''}.`, {
        outcome: 'refused', cause: failure || undefined, notes: after, i18n: { key: 'err.noteNotDeleted', params: { po: order.number } },
      });
    });
  }

  // ---------------------------------------------------------------- attachments

  // A Talentia PO's attachments ("Pièces jointes"). Talentia opens them from the PO's view, which it offers for POs not
  // approved yet (entry list). `session`: one that has just viewed this PO (orderLines()), else a new one.
  // Returns { available: false } or { available: true, session, target, items }.
  async openAttachments(order, { session = null } = {}) {
    const stamp = this.detailsStamp();
    const fn = functionOf(order);
    // A session that viewed the PO, or null when Talentia offers no view of it.
    const viewing = async () => {
      const s = await this.openSession(fn);
      await this.listedIn(s, order);
      return (await s.openView(order)) ? s : { none: true };
    };
    try {
      return await readOnceMore(async (s) => {
        if (s.none) return { available: false };
        const target = await s.openAttachments();
        if (!target || target.ref !== String(order.id)) return { available: false };
        const items = await s.listAttachments();
        this.keepDetail('attachments', order, { available: true, items }, stamp);
        return { available: true, session: s, target, items };
      }, viewing, session);
    } catch (err) {
      this.handleSignedOut(err);
      throw err;
    }
  }

  // One attachment's file, as Talentia's attachments page downloads it (observed 2026-11-28): in a session of its own
  // (Talentia keeps what is ticked in the session, and adds each tick to it), the file found again in Talentia's list by
  // its id, ticked alone, downloaded, then unticked. Talentia sends what is ticked as a ZIP (observed with two files);
  // only the file itself, or an archive of that one file, is handed over (attachmentBytes). Only reads: ticking a file
  // changes nothing in Talentia. Returns { blob, type, name }.
  async downloadAttachment(order, attachment) {
    try {
      const opened = await this.openAttachments(order);
      if (!opened.available) throw new TalentiaError(ErrorKind.VALIDATION, 'Talentia offers no attachments for this PO.', { i18n: { key: 'err.noAttachments' } });
      const { session } = opened;
      const item = opened.items.find((a) => a.id === String(attachment.id));
      if (!item) throw new TalentiaError(ErrorKind.VALIDATION, `"${attachment.name}" is no longer among this PO's attachments in Talentia.`, { i18n: { key: 'err.attGone', params: { name: attachment.name } } });
      await session.tickAttachment(item, true);
      let file;
      try {
        file = await session.downloadTicked();
      } finally {
        await session.tickAttachment(item, false).catch(() => {});
      }
      const type = item.mimeType || (file.type === 'application/zip' ? '' : file.type);
      const blob = await attachmentBlob(file.blob, item, type || 'application/octet-stream');
      if (!blob) {
        throw new TalentiaError(ErrorKind.PROTOCOL, `Talentia sent ${file.blob.size} bytes (${file.type || 'no type'}) for "${item.name}" (${item.size} bytes): not this file alone.`, {
          label: 'download attachment', i18n: { key: 'err.attOther', params: { name: item.name } },
        });
      }
      return { blob, type, name: item.name };
    } catch (err) {
      this.handleSignedOut(err);
      throw err;
    }
  }

  // Adds `files` to a Talentia PO. Talentia answers an upload in the same way whether it keeps the file or not (observed:
  // an Outlook .msg, silently left out), so each file is sent alone and Talentia's list is read right after it, then once
  // more a moment after the last upload for the files not seen yet. A file is kept only when an attachment that appeared
  // after it was sent has its size (Talentia lists the exact bytes sent) and its name, or a name Talentia could have
  // made of it; earlier files are credited first. In a session of its own, one batch per PO at a time across PO Boost tabs.
  // A file the PO has by then (same size, same name), or chosen twice, is not sent again.
  // Each result: { id, file, state, kept (the attachment), existing (the one it repeats), error (the upload's), noAnswer
  // (Talentia never answered the upload), known (attachment ids seen before it was sent), sentAt, endedAt }, with state
  // 'kept', 'refused' (sent, not listed), 'missing' (Talentia answered the upload with an error, not listed),
  // 'unconfirmed' (sent; whether it was kept is not known yet: settleUploads() later), 'duplicate', 'twice' or 'skipped'
  // (not sent: sending had stopped).
  // `onFile(index, state)`: 'sending', 'checking', then the file's state. `journal`: { pending(), settled(entries),
  // start(result), finish(results) }: the files sent before whose outcome is not known or that Talentia has not listed
  // (read under this batch's lock: while one is not known, nothing is sent), and the record of each file, written before
  // it is sent (no record, no upload) and at the end, to keep what is not known yet beyond this batch. A file like one
  // sent before and not listed is not sent again ('recent') unless `resend`.
  // Returns { before (the list before sending), items (the last list read), results, stopped (the error that stopped
  // sending, or null), earlier (the files sent before, settled) }. Throws only when nothing was sent.
  addAttachments(order, files, options) {
    return this.writing(order, () => this.sendAttachments(order, files, options));
  }

  async sendAttachments(order, files, { onFile = () => {}, journal = null, resend = false } = {}) {
    const name = `po-boost-attachments:${order.company || this.company}:${order.id}`;
    // Whatever the screen or the storage do, it never changes what is said of the files.
    const tell = (i, state) => {
      try {
        onFile(i, state);
      } catch {
        // the screen's own error
      }
    };
    const note = async (step, arg) => {
      try {
        await journal?.[step]?.(arg);
      } catch {
        // kept in memory all the same
      }
    };
    return withLockIfFree(name, async (lock) => {
      if (!lock) throw new TalentiaError(ErrorKind.VALIDATION, `Files are being added to PO ${order.number || order.id} in another PO Boost tab: wait until it is done.`, { busy: true, i18n: { key: 'err.attBusy', params: { po: order.number || order.id } } });
      const opened = await this.openAttachments(order);
      if (!opened.available) throw new TalentiaError(ErrorKind.VALIDATION, 'Talentia offers no attachments for this PO.', { i18n: { key: 'err.noAttachments' } });
      const { session, target } = opened;
      const before = opened.items;
      // Under this lock no other PO Boost tab sends to this PO: what was sent before is checked now, against this list.
      const earlier = journal?.pending ? settleUploads(await journal.pending(), before, { recheckMs: this.attachmentRecheckMs, late: true }) : [];
      if (earlier.length) await note('settled', earlier);
      if (earlier.some((e) => e.state === 'unconfirmed')) {
        throw new TalentiaError(ErrorKind.VALIDATION, 'Files sent before are not confirmed by Talentia yet: check again before adding more.', { pending: true, i18n: { key: 'err.attPending' } });
      }
      let items = before;
      let stopped = null;
      let lastSent = 0;
      const known = new Set(before.map((a) => a.id));
      const claimed = new Set(earlier.filter((e) => e.state === 'kept').map((e) => e.kept.id));
      const results = files.map((file) => ({
        id: uuid(), file, state: 'waiting', kept: null, existing: null, error: null, noAnswer: false, known: null, sentAt: null, endedAt: null,
      }));
      // Files sent and not seen yet ('unseen'), earlier ones first, credited with what has just appeared.
      const read = async () => {
        items = await session.listAttachments();
        for (const [i, r] of results.entries()) {
          if (r.state !== 'unseen') continue;
          const fresh = items.filter((a) => !r.known.has(a.id) && !claimed.has(a.id));
          const kept = matchingAttachment(r.file, fresh);
          if (!kept) continue;
          claimed.add(kept.id);
          Object.assign(r, { state: 'kept', kept, error: null, noAnswer: false, ambiguous: lookalikes(r.file, fresh) > 1 });
          tell(i, r.state);
        }
        for (const a of items) known.add(a.id);
      };
      for (const [i, r] of results.entries()) {
        if (stopped) {
          r.state = 'skipped';
          tell(i, r.state);
          continue;
        }
        r.existing = items.find((a) => a.size === r.file.size && similarFileName(a.name, r.file.name)) || null;
        if (r.existing) {
          r.state = 'duplicate';
          tell(i, r.state);
          continue;
        }
        if (results.slice(0, i).some((x) => x.state === 'unseen' && x.file.size === r.file.size && similarFileName(x.file.name, r.file.name))) {
          r.state = 'twice';
          tell(i, r.state);
          continue;
        }
        // Sent before and not listed by Talentia (yet): it may still be, and sending it again could add it twice.
        const previous = resend ? null : earlier.find((e) => e.state !== 'kept' && e.file.size === r.file.size && sameFileName(e.file.name, r.file.name));
        if (previous) {
          Object.assign(r, { state: 'recent', previous: { sentAt: previous.sentAt } });
          tell(i, r.state);
          continue;
        }
        r.known = new Set(known);
        r.sentAt = Date.now();
        // No record of the file, no upload: what is sent must be known to whatever comes next (another tab, a reload).
        if (journal?.start) {
          try {
            await journal.start(r);
          } catch (err) {
            stopped = new TalentiaError(ErrorKind.VALIDATION, 'PO Boost could not record the file before sending it, so it sent nothing more.', { cause: err, i18n: { key: 'err.attJournal' } });
            Object.assign(r, { state: 'skipped', error: stopped, sentAt: null, known: null });
            tell(i, r.state);
            continue;
          }
        }
        tell(i, 'sending');
        try {
          await session.uploadAttachment(target, r.file);
        } catch (err) {
          if (err?.notSent) {
            stopped = err;
            Object.assign(r, { state: 'skipped', error: err, sentAt: null, known: null });
            tell(i, r.state);
            continue;
          }
          r.error = err;
          r.noAnswer = !answeredBy(err);
          if (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT) stopped = err;
        }
        r.endedAt = Date.now();
        lastSent = r.endedAt;
        r.state = 'unseen';
        tell(i, 'checking');
        try {
          await read();
        } catch (err) {
          stopped ||= err;
        }
      }
      // Talentia may list a file a moment after its upload: one more look before calling any file not kept.
      let readFailed = false;
      if (results.some((r) => r.state === 'unseen')) {
        if (stopped?.kind === ErrorKind.SIGNED_OUT) readFailed = true;
        else {
          await sleep(lastSent + this.attachmentRecheckMs - Date.now());
          try {
            await read();
          } catch (err) {
            readFailed = true;
            stopped ||= err;
          }
        }
      }
      const now = Date.now();
      for (const [i, r] of results.entries()) {
        if (r.state !== 'unseen') continue;
        // The look above came after the delay: only an upload never answered can still be too early to tell.
        r.state = readFailed ? 'unconfirmed' : absentState(r, now, 0);
        tell(i, r.state);
      }
      await note('finish', results);
      if (stopped) this.handleSignedOut(stopped);
      return { before, items, results, stopped, earlier };
    });
  }

  async lineLookup(natureCode, property, text, params) {
    return this.withLines(natureCode, this.company, async (lines) => {
      const key = lineListKey(lines.company, natureCode, property, params);
      if (!lines.session) return this.cachedLineList(key, text);
      const { rows, total } = await lines.session.consult(lines.session.lineForm, property, text, { params });
      const items = rows.map((r) => ({ code: r.ukCode, label: r.libelle || r.ukCode, account: r.fkCompte || '', unit: r.fkUniteOeuvre || '' }));
      if (!String(text ?? '').trim()) this.rememberLineList(key, items, total);
      return { total, items };
    });
  }

  // Without a live lines session: the last complete list seen in Talentia, flagged `unavailable` so that
  // pickers still offer recent values and typed codes (re-checked by Talentia when sending).
  async cachedLineList(key, text = '') {
    let cached = null;
    try { cached = await this.lineCache.get(key); } catch { /* storage unavailable */ }
    cached = cached?.items?.length ? cached : seededLineList(key);
    if (!cached) return { total: 0, items: [], unavailable: true };
    const q = String(text ?? '').trim().toLowerCase();
    const items = cached.items.filter((it) => !q || `${it.code} ${it.label}`.toLowerCase().includes(q));
    return { total: items.length, items, unavailable: true, cachedAt: cached.at };
  }

  // A complete live list kept, never awaited by the picker; not written again while it is the same and less than a day
  // old (1.64.1). Never throws.
  async rememberLineList(key, items, total) {
    if (!items.length || items.length < total) return;
    try {
      const cached = await this.lineCache.get(key);
      const age = Date.now() - Date.parse(cached?.at);
      if (age >= 0 && age < LINE_LIST_FRESH_MS && JSON.stringify(cached.items) === JSON.stringify(items)) return;
      await this.lineCache.set(key, { at: new Date().toISOString(), items });
    } catch { /* storage unavailable */ }
  }

  // Every line code checked against a read-only view of a PO with the same nature, before anything is written.
  // `live: false` when no such view exists: Talentia then checks the codes only while the lines are entered.
  // `labels[i].item` is Talentia's name for line i's item.
  async checkLineCodes(draft) {
    return this.withLines(draft.nature.code, draft.company, async (lines) => {
      if (!lines.session) return { live: false, problems: [], labels: [] };
      const s = lines.session;
      const lf = s.lineForm;
      const problems = [];
      const labels = [];
      // One lookup per code and parameters, however many lines use it (1.64.1).
      const asked = new Map();
      const consult = (property, code, params = {}) => {
        const key = JSON.stringify([property, code, params]);
        if (!asked.has(key)) asked.set(key, s.consult(lf, property, code, { params, cancellable: false }));
        return asked.get(key);
      };
      const units = await s.dropdown(lf, 'fkUniteOeuvre', { dateEngagement: isoToFr(this.state.poDate || todayIso()) });
      for (const [i, line] of draft.lines.entries()) {
        const n = i + 1;
        const miss = (f, message, key, params) => problems.push({ field: `lines.${i}.${f}`, message: `Line ${n}: ${message}`, i18n: { key, params: { n, ...params } } });
        labels.push({});
        const cat = await consult('fkCategorie', line.category.code);
        if (!exact(cat.rows, 'ukCode', line.category.code)) { miss('category', `category ${line.category.code} is not allowed for nature ${draft.nature.code}.`, 'err.lineCategory', { code: line.category.code, nature: draft.nature.code }); continue; }
        const fam = await consult('fkFamille', line.subcategory.code, { fkCategorie: line.category.code });
        if (!exact(fam.rows, 'ukCode', line.subcategory.code)) { miss('subcategory', `subcategory ${line.subcategory.code} does not belong to ${line.category.code}.`, 'err.lineSubcategory', { code: line.subcategory.code, parent: line.category.code }); continue; }
        const art = await consult('fkArticle', line.item.code, { fkCategorie: line.category.code, fkFamille: line.subcategory.code });
        const item = exact(art.rows, 'ukCode', line.item.code);
        if (!item) miss('item', `item ${line.item.code} does not belong to ${line.subcategory.code}.`, 'err.lineItem', { code: line.item.code, parent: line.subcategory.code });
        else labels[i].item = item.libelle || '';
        if (!exact(units, 'ukCode', line.unit.code)) miss('unit', `unit ${line.unit.code} is not available.`, 'err.lineUnit', { code: line.unit.code });
      }
      return { live: true, problems, labels };
    });
  }

  searchCategories(nature, text) { return this.lineLookup(nature, 'fkCategorie', text, {}); }
  searchSubcategories(nature, category, text) { return this.lineLookup(nature, 'fkFamille', text, { fkCategorie: category }); }
  searchItems(nature, category, subcategory, text) { return this.lineLookup(nature, 'fkArticle', text, { fkCategorie: category, fkFamille: subcategory }); }

  async listUnits(nature) {
    return this.withLines(nature, this.company, async (lines) => {
      const key = lineListKey(lines.company, nature, 'fkUniteOeuvre');
      if (!lines.session) return this.cachedLineList(key);
      const rows = await lines.session.dropdown(lines.session.lineForm, 'fkUniteOeuvre', { dateEngagement: isoToFr(this.state.poDate || todayIso()) });
      const items = rows.map((r) => ({ code: r.ukCode, label: r.libelleUniteOeuvre || r.ukCode }));
      this.rememberLineList(key, items, items.length);
      return { items };
    });
  }

  // The approved POs read in the background after connecting: done, read or not (a sign-out, another company chosen
  // meanwhile): the pages stop waiting for them.
  receptionsSettled() {
    if (!this.receptionLoading) return;
    this.receptionLoading = false;
    this.dispatchEvent(new CustomEvent('orders', { detail: this.orders }));
  }

  // receptionOk: true/false once the receipts list was (not) read, null when unknown or not available to the user.
  // The usual lists of `companies` read now, applied: those listed, in place of what was; some of them only (1.71, as a PO
  // just sent's company), their POs in place of theirs, the others' kept; other companies': not applied. `refused`: the
  // companies Talentia refused to list. `at`: when the read began. `kinds`: the lists read, `missing`: the companies each
  // could not be read for. Each company's list is replaced only when no read begun later is held of it (1.100): reads may
  // end in another order than they began.
  applyLists(companies, orders, complete, receptionOk, refused = [], at = Date.now(), { kinds = ['entry', 'reception'], missing = {} } = {}) {
    const read = [...new Set([].concat(companies).map(String))];
    const whole = scopeKey(read) === this.scope;
    // Connecting sets the lists itself.
    if (this.state.status === 'connecting') return;
    if (!whole && !(this.orders && read.every((c) => inScope(this.scope, c)))) return;
    const taken = new Set(read.flatMap((c) => kinds.map((kind) => listKey(c, kind))).filter((key) => at >= (this.heldAt.get(key) || 0)));
    if (!taken.size) return;
    const companyOf = (o) => String(o.company || this.company);
    const isTaken = (o) => taken.has(listKey(companyOf(o), listOf(o)));
    // The rows of the lists not replaced, with when each was read: a PO in both is as the later read says.
    const kept = new Map((this.orders || []).filter((o) => !isTaken(o) && (!whole || read.includes(companyOf(o)))).map((o) => [this.detailKey(o), { row: o, at: this.rowReadAt(o) }]));
    let rows = orders;
    if (kept.size) {
      const came = orders.filter((o) => isTaken(o) && !(kept.get(this.detailKey(o))?.at > this.rowReadAt(o, at)));
      const now = new Set(came.map((o) => this.detailKey(o)));
      rows = [...[...kept].filter(([key]) => !now.has(key)).map(([, k]) => k.row), ...came];
    } else if (taken.size < read.length * kinds.length) {
      rows = orders.filter(isTaken);
    }
    for (const kind of kinds) {
      const those = read.filter((c) => taken.has(listKey(c, kind)));
      this.noteListed(those, at, kind);
      this.noteHeld(those, kind, at, missing[kind]);
    }
    const all = whole && taken.size === read.length * kinds.length;
    const receptionOf = read.filter((c) => taken.has(listKey(c, 'reception')));
    const reception = !receptionOf.length ? this.receptionListOk ?? null
      : (whole && receptionOf.length === read.length) || this.receptionListOk !== false ? receptionOk : false;
    if (whole) {
      this.receptionLoading = false;
      for (const key of this.heldAt.keys()) if (!read.includes(key.split('|')[0])) this.heldAt.delete(key);
      if (kinds.length > 1) {
        const took = (c) => kinds.every((kind) => taken.has(listKey(c, kind)));
        const now = [...new Set([...(this.state.companiesRefused || []).filter((c) => read.includes(c) && !took(c)), ...refused.filter((c) => took(String(c)))])];
        if (now.join() !== (this.state.companiesRefused || []).join()) this.setState({ companiesRefused: now });
      }
    }
    // Some companies or lists only: the scope's lists are not read as a whole.
    this.setOrders(rows, all && kinds.length > 1 ? complete : this.ordersComplete !== false && complete, reception, whole);
  }

  // The rows of `kind` held for `companies` come from a read that began at `at`; for those in `missing`, none is held.
  noteHeld(companies, kind, at, missing = []) {
    for (const c of companies) {
      if ((missing || []).map(String).includes(c)) this.heldAt.delete(listKey(c, kind));
      else this.heldAt.set(listKey(c, kind), at);
    }
  }

  // When the read whose rows are held of `company`'s list `kind` ('entry' or 'reception') began, 0: none held.
  heldAtOf(company, kind) {
    return this.heldAt.get(listKey(company, kind)) || 0;
  }

  // How Talentia's usual lists were last read (1.79, counts only: lib/list-reads.js): `list` 'entry' or 'reception', `got`
  // a listCompanies result (or a reception read that failed: no parts, `ok` false). Told as 'list-reads'.
  noteListRead(list, got) {
    const parts = Array.isArray(got?.parts) ? got.parts.map((x) => ({ ...x, list })) : got?.ok === false && !got?.skipped
      ? [{ list, companies: [...(this.companies || [])], total: null, read: 0, complete: false, reason: 'failed', error: got?.error?.message || '' }] : [];
    this.listReads = { ...(this.listReads || {}), [list]: { at: Date.now(), company: this.scope, parts } };
    this.dispatchEvent(new CustomEvent('list-reads', { detail: this.listReads }));
  }

  // `orders`, a list of `companies` whose read began at `since`, with the POs read alone meanwhile (applyRow: just received
  // or closed) as they were read then: that list may show them as they were before (1.98). `open`: the lists to receive and
  // in entry or approval, or not, the full list (received in full, closed).
  newerRows(orders, companies, since, open) {
    const read = [].concat(companies).map(String);
    const rows = [...this.rowsAt.values()].filter((r) => r.at >= since && read.includes(String(r.row.company || ''))).map((r) => r.row);
    if (!rows.length) return orders;
    const others = orders.filter((o) => !rows.some((r) => sameOrder(o, r) && String(o.company || '') === String(r.company || '')));
    return [...others, ...rows.filter((r) => (r.source === 'reception' || r.source === 'entry') === open)];
  }

  // The usual lists of `companies` named by `kinds` ('entry', 'reception') read, by a read that began at `at`.
  noteListed(companies, at, ...kinds) {
    for (const c of [].concat(companies).map(String)) {
      this.listedAt.set(c, { ...this.listedAt.get(c), ...Object.fromEntries(kinds.map((k) => [k, at])) });
    }
  }

  // When `company`'s usual lists were read, the older of the two; 0: not read.
  listedAtOf(company) {
    const times = Object.values(this.listedAt.get(String(company)) || {});
    return times.length ? Math.min(...times) : 0;
  }

  // When `row`, as the lists hold it, was read (ms, 0: not known): read alone since (applyRow), else with its list
  // (`listed`, by default its company's usual list).
  rowReadAt(row, listed = this.listedAt.get(String(row.company || this.company))?.[listOf(row)]) {
    return Math.max(this.rowsAt.get(this.detailKey(row))?.at || 0, listed || 0);
  }

  // `whole`: every company of the scope read now.
  setOrders(orders, complete, receptionOk = null, whole = true) {
    this.orders = orders;
    this.ordersComplete = complete;
    this.receptionListOk = receptionOk;
    this.ordersAt = Math.min(...this.companies.map((c) => this.listedAtOf(c)));
    if (!Number.isFinite(this.ordersAt)) this.ordersAt = 0;
    if (whole) this.ordersScope = this.scope;
    this.ordersFailedAt = 0;
    // Read again: what PO pages read before is read again too (1.66).
    this.listsVersion += 1;
    this.details.clear();
    this.dispatchEvent(new CustomEvent('orders', { detail: orders }));
  }

  // ---------------------------------------------------------------- a PO read again after a write (1.77)

  // A write's result with the PO's row Talentia's list gave just after it (`row`): applied to the lists PO Boost holds at
  // once, so every page shows the PO as it is now, without waiting for the next read of the lists.
  withRow(result) {
    if (result?.row) {
      try { result.row = this.applyRow(result.row); } catch { /* the next read of the lists tells */ }
    }
    return result;
  }

  // `row` (read now) in place of the PO's in the lists PO Boost holds: the POs to receive, or its full list (received in
  // full, marked received, closed), as its status says. Its `source` and whether it is `mine` kept as the lists tag them.
  // Told as the lists' own reads are ('orders', 'closed'); a PO of a company not listed is told alone ('open-row',
  // 'closed-row': the ledger follows it) and is in no list (1.100). Returns the row as the lists now hold it. `at`: when the read
  // that gave it began. What is held of the PO read since stays (1.100), returned; so do lists read in full since that no
  // longer show it.
  applyRow(row, at = Date.now()) {
    const company = String(row.company || '');
    const same = (o) => sameOrder(o, row) && String(o.company || '') === company;
    const listed = (this.orders || []).find(same);
    const inFull = (this.closedOrders?.orders || []).find(same);
    const alone = this.rowsAt.get(this.detailKey(row));
    const held = [alone, listed && { row: listed, at: this.rowReadAt(listed) }, inFull && { row: inFull, at: this.rowReadAt(inFull, this.closedOrders.at) }]
      .filter(Boolean).reduce((a, b) => (b.at > (a?.at || 0) ? b : a), null);
    if (held?.at > at) return held.row;
    const before = listed || inFull || null;
    const source = listedAsOf(row.raw) || (String(row.status) === '2' ? 'reception' : before?.source || 'entry');
    const now = { ...(before || {}), ...row, source, mine: before?.mine ?? isMine(row, this.state.requester) };
    if (!before && this.listsLeftSince(now, at)) return now;
    this.forgetDetails(now);
    this.rowsAt.set(this.detailKey(now), { at, row: now });
    // The lists to receive and in entry or approval are held together (`orders`).
    const open = source === 'reception' || source === 'entry';
    const listedHere = inScope(this.scope, company || this.company);
    if (this.orders && listedHere) {
      const others = this.orders.filter((o) => !same(o));
      this.orders = open ? [...others, now] : others;
      this.dispatchEvent(new CustomEvent('orders', { detail: this.orders }));
    }
    if (this.closedOrders?.orders && ((!open && inScope(this.closedOrders.company, company || this.company)) || this.closedOrders.orders.some(same))) {
      const others = this.closedOrders.orders.filter((o) => !same(o));
      this.closedOrders = { ...this.closedOrders, orders: open ? others : [...others, now] };
      this.dispatchEvent(new CustomEvent('closed', { detail: this.closedOrders }));
    } else if (!open) {
      // The full list not read, or not for this company: the row told alone, so the ledger follows it.
      this.dispatchEvent(new CustomEvent('closed-row', { detail: now }));
    } else if (!listedHere) {
      this.dispatchEvent(new CustomEvent('open-row', { detail: now }));
    }
    return now;
  }

  // Whether the list `row` belongs to, read in full after `at`, does not show it: known only for the companies that list was
  // read for (none of them refused, or it is not complete).
  listsLeftSince(row, at) {
    const company = String(row.company || this.company);
    if (listModeOf(row)) return !!this.closedOrders?.ok && this.closedOrders.complete === true && inScope(this.closedOrders.company, company) && this.closedOrders.at > at;
    return this.ordersComplete === true && this.receptionListOk !== false && this.heldAtOf(company, listOf(row)) > at;
  }

  // A PO no list PO Boost holds shows (its page opened from what PO Boost kept): looked for as refreshOrder does, then in
  // the receipts function's "Tous" (its POs received in full and closed; without it, those two lists). The row applied,
  // null when no list holds it; a list not read in full is thrown.
  async findOrder(order) {
    const row = await this.refreshOrder(order);
    if (row || this.state.receptions === false) return row;
    const company = String(order.company || this.company);
    const since = Date.now();
    let lists = [await this.readModeList('all', company)];
    if (!lists[0].ok && lists[0].error?.kind === ErrorKind.PROTOCOL) {
      lists = await this.readTogether((held) => Promise.all([this.readModeList('received', company, null, held), this.readModeList('closed', company, null, held)]));
    }
    const now = lists.flatMap((l) => l.orders).find((o) => sameOrder(o, order) && (!o.company || String(o.company) === company));
    if (now) return this.applyRow(now, since);
    const failed = lists.find((l) => !l.ok || !l.complete);
    if (failed) throw failed.error || new TalentiaError(ErrorKind.SERVER, 'Talentia did not show the list of POs asked for.', { i18n: { key: 'err.listMode' } });
    return null;
  }

  // `order` read again from Talentia now (1.77, a PO's page after a write): `row` when a write just read it, else its row
  // in its company's receipts list, else in the PO management list's "Tous"; applied (applyRow). Null when no list holds it.
  // `strict` (1.83, refreshOrder): a list that could not be read is thrown (null: read, and no list holds it).
  async rereadOrder(order, { row = null, strict = false } = {}) {
    const company = String(order.company || this.company);
    const same = (o) => sameOrder(o, order) && (!o.company || String(o.company) === company);
    const since = Date.now();
    let now = row && same(row) ? row : null;
    // Not read (Talentia's lists refused or failed): null, never the old figures as current.
    if (!now) {
      const list = await this.readReceptionList(null, [company]).catch((err) => {
        if (strict) throw err;
        return null;
      });
      if (list?.ok) now = list.orders.find(same) || null;
    }
    if (!now) {
      now = await this.rowAfterTotal(order, company).catch((err) => {
        if (strict) throw err;
        return null;
      });
    }
    return now ? this.applyRow(now, since) : null;
  }

  // A PO's page's Refresh (1.83): what was kept of `order` forgotten (a read under way is not kept either), then the PO
  // read again as after a write (rereadOrder, strict): its row in the lists PO Boost holds, their snapshot and the ledger
  // follow (applyRow). After the lists' read under way, never beside it (refreshTail, as exportLists). Resolves to the row
  // as the lists now hold it, null when no list holds it; a list not read is thrown.
  refreshOrder(order) {
    if (!this.client) return Promise.reject(new TalentiaError(ErrorKind.SIGNED_OUT, 'Not connected', { i18n: { key: 'err.notConnected' } }));
    this.forgetDetails(order);
    this.detailWrites += 1;
    const read = this.refreshTail.then(() => {
      this.forgetDetails(order);
      this.detailWrites += 1;
      return this.rereadOrder(order, { strict: true });
    });
    this.refreshTail = read.catch(() => {});
    return read;
  }

  // When what PO Boost holds of `order`'s row was read (ms, 0: not known): read alone since the lists (applyRow), else with
  // its list.
  orderReadAt(order) {
    if (!order?.number) return 0;
    const closed = this.closedOrders?.orders?.some((o) => sameOrder(o, order) && String(o.company || '') === String(order.company || '')) ? this.closedOrders.at || 0 : 0;
    return this.rowReadAt(order, order.source === 'reception' || !closed ? undefined : closed);
  }

  // Whether a write to `order` is running (writing).
  writingTo(order) {
    return !!order?.number && (this.writesOn.get(this.detailKey(order)) || 0) > 0;
  }

  // ---------------------------------------------------------------- what PO pages read, kept for this page (1.66)
  // A PO's lines, its receipts and invoices ("Révision"), its attachments and its shared notes as last read live, in
  // memory, DETAILS_MAX POs at most (those read last): its page shows them at once while it reads them again, and a row
  // the pointer rests on is read ahead (ui/po-preload.js). Kept for the lists as read then (`listsVersion`): forgotten at
  // each read of the lists, and as soon as anything is written to the PO. Only shown: a write always reads Talentia.
  detailKey(order) {
    return `${order?.company || this.company}|${order?.number || ''}|${order?.id || ''}`;
  }

  // When a read begins: what it reads is kept only if neither the lists were read again nor anything written since.
  detailsStamp() {
    return `${this.listsVersion}.${this.detailWrites}`;
  }

  // `kind`: 'lines' | 'history' | 'attachments' | 'notes'. `stamp`: detailsStamp() when the read began.
  keepDetail(kind, order, value, stamp = this.detailsStamp()) {
    if (stamp !== this.detailsStamp() || !order?.number || value === undefined) return;
    const key = this.detailKey(order);
    const entry = { ...(this.details.get(key) || {}), [kind]: { value, at: Date.now() } };
    this.details.delete(key);
    this.details.set(key, entry);
    while (this.details.size > DETAILS_MAX) this.details.delete(this.details.keys().next().value);
  }

  // What was kept of `order` (`kind`), or undefined.
  cachedDetail(kind, order) {
    return order?.number ? this.details.get(this.detailKey(order))?.[kind]?.value : undefined;
  }

  // The same with when it was read (1.82: { value, at } or undefined), for an export taking what was read just before.
  cachedDetailAt(kind, order) {
    return order?.number ? this.details.get(this.detailKey(order))?.[kind] : undefined;
  }

  // Whether this page opened `order`'s view already (a read ahead may then open it again).
  viewedOnce(order) {
    return !!order?.number && this.viewed.has(this.detailKey(order));
  }

  forgetDetails(order) {
    if (order?.number) this.details.delete(this.detailKey(order));
  }

  // `run()` writes to `order`: what was kept of it goes, before and after (a read begun meanwhile is not kept either).
  async writing(order, run) {
    this.forgetDetails(order);
    this.detailWrites += 1;
    const key = this.detailKey(order);
    const tell = (n) => {
      if (n > 0) this.writesOn.set(key, n);
      else this.writesOn.delete(key);
      this.dispatchEvent(new CustomEvent('writing', { detail: { key, running: n > 0 } }));
    };
    tell((this.writesOn.get(key) || 0) + 1);
    try {
      return await run();
    } finally {
      this.detailWrites += 1;
      this.forgetDetails(order);
      tell((this.writesOn.get(key) || 0) - 1);
    }
  }

  // Approved POs still to receive (ENRDE), when the user has that function. Only a sign-out is thrown:
  // otherwise `ok: false` tells the caller that the list is missing.
  // `client` must not host another live session (null = a new window).
  // `company`: one company, or several (1.71, read five at a time). `held`: read with other lists (readTogether).
  async readReceptionList(client, company, session = null, held = null) {
    if (this.state.receptions === false) return { orders: [], complete: true, ok: false, skipped: true, session: null };
    try {
      // Read once more from a new window when refused as an old page's read is (a kept session, or a first try).
      return await readOnceMore(async (s) => {
        // A window kept or used for another list may still show it (1.65).
        const { orders, complete, refused, parts } = await s.listCompanies([].concat(company), (w) => w.showUsualList(), { held });
        return { orders, complete, ok: true, session: s, refused, parts };
      }, (() => {
        let first = !session && client;
        return () => {
          const c = first || this.newClient();
          first = null;
          return EngdeSession.open(c, 'ENRDE');
        };
      })(), session);
    } catch (err) {
      if (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT) throw err;
      return { orders: [], complete: false, ok: false, session: null, error: err };
    }
  }

  async loadReceptionOrders(companies = this.companies) {
    const generation = this.generation;
    const since = Date.now();
    this.progress('reception', 'reception', 'running');
    let reception;
    try {
      reception = await this.readReceptionList(null, companies, this.receptionSession);
    } catch (err) {
      this.progress('reception', 'reception', 'failed');
      this.progress('reception', 'end', 'failed');
      throw err;
    }
    this.progress('reception', 'reception', reception.skipped ? 'skipped' : reception.ok ? 'done' : 'failed', { count: reception.orders.length });
    this.progress('reception', 'end', 'done');
    // Connected again meanwhile: that connection's window and lists are its own (1.64.1).
    if (generation !== this.generation) return;
    this.receptionSession = reception.session;
    if (scopeKey(companies) !== this.scope) return;
    this.noteListRead('reception', reception);
    this.applyLists(companies, this.newerRows(mergeOrderLists([], reception.orders, this.state.requester), companies, since, true), reception.complete, receptionOk(reception), [], since,
      { kinds: ['reception'], missing: { reception: missingOf(reception, companies) } });
  }

  // Talentia's list of `company`'s POs received in full ('received'), closed ('closed') or all of them ('all', "Tous", 1.65)
  // in the receipts function, read now (Talentia keeps which list a window shows): in `session`, else (or refused as an old
  // page's read is) in a new window. Each PO tagged with its `source` (in "Tous", the list it is in: 'received', 'closed',
  // or 'reception', still to receive) and whether it is `mine`. Only a sign-out is thrown: otherwise `ok: false`.
  async readModeList(mode, company, session = null, held = null) {
    if (this.state.receptions === false) return { orders: [], complete: true, ok: false, session: null };
    const sourceOf = mode === 'all' ? (o) => listedAsOf(o.raw) || 'reception' : () => mode;
    try {
      return await readOnceMore(async (s) => {
        // One company at a time, each until Talentia's total (1.79): a wide access's full list, several companies sorted by
        // company, is never cut at a fixed number of rows; one company failing does not cut the others.
        const onProgress = (p) => this.dispatchEvent(new CustomEvent('list-progress', { detail: { list: mode, company: p.companies.join(', '), read: p.read, total: p.total } }));
        const { orders, complete, refused, parts } = await s.listCompanies([].concat(company), (w) => w.showList(mode), { perCompany: true, onProgress, held });
        return { orders: orders.map((o) => ({ ...o, source: sourceOf(o), mine: isMine(o, this.state.requester) })), complete, ok: true, session: s, refused, parts };
      }, () => this.openSession('ENRDE'), session);
    } catch (err) {
      if (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT) throw err;
      return { orders: [], complete: false, ok: false, error: err, session: null };
    }
  }

  // The receipts function's POs received in full and closed POs (1.52), tagged with their `source` ('received' |
  // 'closed') and whether they are `mine`: its "Tous" list (1.65, observed 2026-12-08: the usual list, the POs received in
  // full and the closed ones at once), in a window kept for it, without the POs still to receive (in `orders`). Talentia
  // not showing it: its lists of POs received in full and of closed POs, each in a window of its own (Talentia keeps which
  // list a window shows), read at once. Kept in `closedOrders` ({ company, orders, complete, ok, error, at, via: 'all' |
  // 'lists', generation: the connection's it began in }), told as 'closed'; its start and end told as 'closed-loading'
  // ({ company, loading }, 1.66). One read of a company's at a time: a call meanwhile gets it. Only a sign-out is thrown.
  // `companies`: those listed (1.71); `company` in what is kept and told is their scope key (lib/companies.js).
  loadClosedOrders(companies = this.companies) {
    const list = [].concat(companies);
    const company = scopeKey(list);
    if (this.closedLoading && this.closedLoadingFor === company) return this.closedLoading;
    const generation = this.generation;
    const since = Date.now();
    const attempt = ++this.closedAttempts;
    // A later try's failure stays, and one of an earlier try is no news once a later one read (1.101.1).
    const noteFailure = (at) => {
      const last = this.closedFailure?.company === company ? this.closedFailure : null;
      if (last && last.attempt > attempt) return;
      const known = this.closedOrders;
      if (!at && last) this.closedFailure = null;
      if (at && !(known?.ok && known.company === company && known.at > since)) this.closedFailure = { company, at, generation, attempt };
    };
    const run = (async () => {
      try {
        let via = 'all';
        const lists = await this.readTogether(async (held) => {
          const all = await this.readModeList('all', list, this.closedSession, held);
          // Connected again meanwhile: that connection's windows are its own (1.64.1).
          if (generation === this.generation) this.closedSession = all.session;
          if (all.ok || !(all.error instanceof TalentiaError) || all.error.kind !== ErrorKind.PROTOCOL) return [all];
          via = 'lists';
          return Promise.all([this.readModeList('received', list, null, held), this.readModeList('closed', list, null, held)]);
        });
        const seen = new Set();
        const orders = lists.flatMap((l) => l.orders).filter((o) => {
          const key = `${o.company}|${o.id || `#${o.number}`}`;
          if (!listModeOf(o) || seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        // The same companies' full list read since (1.100): it stays.
        const held = this.closedOrders;
        if (company === this.scope && !(held?.ok && held.company === company && held.at > since)) {
          this.closedOrders = {
            company, orders: this.newerRows(orders, list, since, false), complete: lists.every((l) => l.complete), ok: lists.every((l) => l.ok), error: lists.find((l) => l.error)?.error || null,
            at: since, via, generation,
            // Each company's read (1.79): Talentia's total, the rows read, whether in full (lib/list-reads.js).
            parts: lists.flatMap((l, i) => (l.parts || []).map((x) => ({ ...x, list: via === 'all' ? 'all' : i === 0 ? 'received' : 'closed' }))),
          };
          this.dispatchEvent(new CustomEvent('closed', { detail: this.closedOrders }));
        }
        noteFailure(lists.every((l) => l.ok) ? 0 : since);
        return this.closedOrders;
      } catch (err) {
        if (generation === this.generation) {
          this.closedSession = null;
          if (!(err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT)) noteFailure(Date.now());
        }
        this.handleSignedOut(err);
        throw err;
      }
    })().finally(() => {
      // Another company's read begun since (connected to it meanwhile) is that one's to end.
      if (this.closedLoading !== run) return;
      this.closedLoading = null;
      this.closedLoadingFor = null;
      this.dispatchEvent(new CustomEvent('closed-loading', { detail: { company, loading: false } }));
    });
    this.closedLoading = run;
    this.closedLoadingFor = company;
    // Told once the call returns: a page beginning it is not drawn again from within its own drawing.
    queueMicrotask(() => this.dispatchEvent(new CustomEvent('closed-loading', { detail: { company, loading: true } })));
    return run;
  }

  // Talentia's lists (entry, then receipts) of `company` read again, applied when it is the company connected to; resolves
  // to them. One read at a time (1.64.1): a call while a read is in progress queues one more read after it (that read may
  // have started before what the caller wants to see, as a receipt just booked), shared by every call made meanwhile.
  refreshOrders(companies = this.companies) {
    if (!this.client) return Promise.reject(new TalentiaError(ErrorKind.SIGNED_OUT, 'Not connected', { i18n: { key: 'err.notConnected' } }));
    const list = [].concat(companies);
    const key = scopeKey(list);
    const queued = this.refreshQueued.get(key);
    if (queued) return queued;
    const read = this.refreshTail.then(() => {
      this.refreshQueued.delete(key);
      return this.readOrders(list);
    });
    this.refreshQueued.set(key, read);
    this.refreshTail = read.catch(() => {});
    return read;
  }

  // One read of the lists (refreshOrders). Connected again meanwhile (another company, or the same one): what that
  // connection set is left alone, nothing read is applied (1.64.1).
  async readOrders(companies) {
    if (!this.client) throw new TalentiaError(ErrorKind.SIGNED_OUT, 'Not connected', { i18n: { key: 'err.notConnected' } });
    const generation = this.generation;
    const current = () => generation === this.generation;
    const since = Date.now();
    let step = 'window';
    let list = this.listSession;
    try {
      this.progress('orders', 'window', 'running');
      if (!list) {
        list = await this.openSession();
        if (current()) this.listSession = list;
      }
      this.progress('orders', 'window', 'done');
      step = 'entry';
      this.progress('orders', 'entry', 'running');
      // A list page kept open for long may be refused (docs §3.5): read once more from a new window.
      const { entry, reception } = await this.readTogether(async (held) => {
        const entry = await readOnceMore(async (s) => {
          list = s;
          if (current()) this.listSession = s;
          return s.listCompanies(companies, null, { held });
        }, () => this.openSession(), list);
        this.progress('orders', 'entry', 'done', { count: entry.orders.length });
        step = 'reception';
        this.progress('orders', 'reception', 'running');
        const reception = await this.readReceptionList(null, companies, current() ? this.receptionSession : null, held);
        this.progress('orders', 'reception', reception.skipped ? 'skipped' : reception.ok ? 'done' : 'failed', { count: reception.orders.length });
        return { entry, reception };
      });
      const orders = this.newerRows(mergeOrderLists(entry.orders, reception.orders, this.state.requester), companies, since, true);
      if (current()) {
        this.receptionSession = reception.session;
        if (scopeKey(companies) === this.scope) {
          this.noteListRead('entry', entry);
          this.noteListRead('reception', reception);
        }
        this.applyLists(companies, orders, entry.complete && reception.complete, receptionOk(reception), [...(entry.refused || []), ...(reception.refused || [])], since,
          { missing: { entry: entry.refused, reception: missingOf(reception, companies) } });
      }
      this.progress('orders', 'end', 'done');
      return orders;
    } catch (err) {
      this.progress('orders', step, 'failed');
      this.progress('orders', 'end', 'failed');
      if (current()) {
        this.listSession = null;
        this.receptionSession = null;
        this.closedSession = null;
        this.handleSignedOut(err);
        if (this.state.status === 'connected') {
          this.ordersFailedAt = Date.now();
          this.dispatchEvent(new Event('orders-failed'));
        }
      }
      throw err;
    }
  }

  // ---------------------------------------------------------------- every PO of some companies, for an export (1.76.2)

  // Every PO Talentia lists for each of `companies`, whoever raised it and whatever PO Boost's pages show or hold: its
  // entry list (being entered, in approval) and its receipts function's "Tous" (to receive, received in full, closed; its
  // lists of each when Talentia does not show "Tous"), as Talentia's lists are read for the pages, one company at a time,
  // in windows of their own, applied nowhere (the pages' lists, view and filters stay as they are). After the lists being
  // read (one read of Talentia's lists at a time: refreshOrders' queue, the approved POs and the full list read after
  // connecting). { orders (tagged with their `source` and whether `mine`), failed: [{ company, error }] }: a company whose
  // lists could not all be read (refused, an error), its POs read kept. Only a sign-out is thrown; `signal` stops it.
  exportLists(companies, { signal = null, onCompany = () => {} } = {}) {
    if (!this.client) return Promise.reject(new TalentiaError(ErrorKind.SIGNED_OUT, 'Not connected', { i18n: { key: 'err.notConnected' } }));
    const read = this.refreshTail.then(async () => {
      for (const busy of ['receptionLoad', 'closedLoad', 'closedLoading']) await Promise.resolve(this[busy]).catch(() => {});
      return this.readExportLists(companies, { signal, onCompany });
    });
    this.refreshTail = read.catch(() => {});
    return read;
  }

  async readExportLists(companies, { signal = null, onCompany = () => {} } = {}) {
    const list = [...new Set([].concat(companies).map((c) => String(c ?? '').trim()).filter(Boolean))];
    const byKey = new Map();
    const failed = new Map();
    const add = (rows) => {
      for (const o of rows) {
        const key = `${o.company || ''}|${o.id || `#${o.number}`}`;
        if (!byKey.has(key)) byKey.set(key, o);
      }
    };
    const fail = (company, error) => { if (!failed.has(company)) failed.set(company, error || null); };
    const signedOut = (err) => err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT;
    let entrySession = null;
    let fullSession = null;
    try {
      await this.readTogether(async (held) => {
        for (const [i, company] of list.entries()) {
          if (signal?.aborted) throw Object.assign(new Error('Stopped'), { name: 'AbortError' });
          onCompany({ company, done: i, total: list.length });
          // The receipts function's lists first (an approved PO is read through it).
          if (this.state.receptions !== false) {
            let lists = [await this.readModeList('all', [company], fullSession, held)];
            fullSession = lists[0].session || null;
            if (!lists[0].ok && lists[0].error instanceof TalentiaError && lists[0].error.kind === ErrorKind.PROTOCOL) {
              lists = [await this.readReceptionList(null, [company], null, held), await this.readModeList('received', [company], null, held), await this.readModeList('closed', [company], null, held)];
              lists[0].orders = lists[0].orders.map((o) => ({ ...o, source: 'reception', mine: isMine(o, this.state.requester) }));
            }
            for (const l of lists) add(l.orders);
            const bad = lists.find((l) => !l.ok || !l.complete || l.refused?.length);
            if (bad) fail(company, bad.error || null);
          }
          try {
            const entry = await readOnceMore(async (s) => {
              entrySession = s;
              return s.listCompanies([company], null, { held });
            }, () => this.openSession(), entrySession);
            add(entry.orders.map((o) => ({ ...o, source: 'entry', mine: isMine(o, this.state.requester) })));
            if (!entry.complete) fail(company, null);
          } catch (err) {
            if (signedOut(err)) throw err;
            entrySession = null;
            fail(company, err);
          }
        }
      });
      onCompany({ company: null, done: list.length, total: list.length });
      return { orders: [...byKey.values()], failed: [...failed].map(([company, error]) => ({ company, error })) };
    } catch (err) {
      this.handleSignedOut(err);
      throw err;
    }
  }

  // Header + line values of an existing Talentia PO, to start a new draft from it.
  async orderDetails(order) {
    const raw = order.raw || {};
    const header = {
      company: order.company || this.company,
      supplier: order.supplierCode ? { code: order.supplierCode, label: order.supplierName || order.supplierCode } : null,
      description: order.description,
      department: order.department ? { code: order.department, label: order.department } : null,
      nature: order.nature ? { code: order.nature, label: order.nature } : null,
      headerNote: raw.texteEntete || '',
    };
    const { lines, session } = await this.orderLines(order, { receiptPage: true });
    // Without a view or a receipt page (see orderLines) only the header can be copied.
    if (!lines) return { ...header, lines: [], lineCount: null, headerOnly: true };
    if (session?.findConsultation(session.lineForm, 'fkCategorie')) {
      this.lines = { nature: order.nature, company: header.company, session, sample: order.number };
    }
    const code = (v) => (v ? { code: v, label: v } : null);
    return {
      ...header,
      lines: lines.slice(0, LIMITS.maxLines).map((l) => ({
        category: code(l.category), subcategory: code(l.subcategory), item: code(l.item), description: l.description,
        quantity: l.quantity || null, unit: code(l.unit), unitPrice: l.unitPrice || null,
      })),
      lineCount: lines.length,
      truncated: lines.length > LIMITS.maxLines,
    };
  }

  // Fresh lists (entry + receipts) from dedicated sessions in the given company.
  async freshOrders(company = this.company) {
    try {
      return await this.readFreshOrders(company);
    } catch (err) {
      this.handleSignedOut(err);
      throw err;
    }
  }

  async readFreshOrders(company) {
    const since = Date.now();
    const generation = this.generation;
    // One new window, used for the two lists one after the other.
    const client = this.newClient();
    const { entry, reception } = await this.readTogether(async (held) => {
      const s = await EngdeSession.open(client);
      return { entry: await s.listCompanies([].concat(company), null, { held }), reception: await this.readReceptionList(client, company, null, held) };
    });
    const result = {
      orders: this.newerRows(mergeOrderLists(entry.orders, reception.orders, this.state.requester), company, since, true),
      complete: entry.complete && reception.complete,
      receptionOk: receptionOk(reception),
    };
    // Connected again meanwhile: that connection's lists are its own (as in readOrders).
    if (generation === this.generation) {
      this.applyLists([].concat(company), result.orders, result.complete, result.receptionOk, [...(entry.refused || []), ...(reception.refused || [])], since,
        { missing: { entry: entry.refused, reception: missingOf(reception, [].concat(company)) } });
    }
    return result;
  }

  async verify(poNumber, company = this.company) {
    const { orders, complete } = await this.freshOrders(company);
    return { order: orders.find((o) => o.number === String(poNumber) && (!o.company || !company || o.company === company)) || null, complete, orders };
  }

  // A confirmed receipt of `order`, entered and booked in one go (lib/talentia/receipt.js receive()).
  async receive(order, options) {
    try {
      return this.withRow(await this.writing(order, () => Receipt.receive(this, order, options)));
    } catch (err) {
      this.handleSignedOut(err);
      throw err;
    }
  }

  // WRITE, irreversible (1.77): a final receipt of `order` ("Réception avec blocage"): entered as receive() enters a receipt,
  // through the same line-entry page opened from that menu entry, after which Talentia lists the PO to receive no more
  // (observed 2026-12-15). Its options are receive()'s. Resolves to { outcome: 'booked' (`listed`: whether Talentia still
  // lists it to receive) | 'notBooked' | 'unknown', … } or receive()'s other outcomes (nothing written).
  receiveFinal(order, options) {
    return this.receive(order, { ...options, final: true });
  }

  // Cancels the latest receipt of `order` (Talentia's "Réception Annulation", 1.49), once the user confirmed it. Talentia's
  // list is read again first, in a window of its own: the receipt the user saw (`shown`: { day, by, total }) must still be
  // the PO's latest, and Talentia must offer the action. Its amount is the one confirmed (`target.amount`), which Talentia's
  // history ("Révision", read in a window of its own) must still give its latest receipt; or, not known then, the one it
  // gives (1.64.4: without one, nothing is sent). Talentia cancels whatever receipt is the latest when it gets the request:
  // so the list is read once more in the window that sends it, just before (1.64.4). Then the one write, recorded before
  // (no record, no write) and after, in `journal` ({ start(entry), finish(entry) }, kind 'cancel', `target`: the receipt as
  // shown: { day, by, amount (as confirmed, else Talentia's history's), entryId }); then the list once more. Resolves to
  // { outcome: 'cancelled' (the total went down by that receipt's amount, ±0.01: `amount` is what was taken back) |
  // 'notCancelled' (Talentia answered, nothing changed) | 'refused' (Talentia said why: `message`, as for a receipt already
  // invoiced) | 'unknown' (anything else: another change, or no answer while nothing changed yet, 1.64.4: kept
  // unconfirmed until fresh reads settle it), before, after, amount, last ({ day, by }: the latest receipt now),
  // failure }. Throws, nothing written, when the receipt is no longer the one shown or cannot be canceled (as when more of
  // the PO is invoiced than would stay received, `target.amount` known: Talentia refuses it, lib/receipt-history.js
  // invoicedBeyond).
  // A PO received in full (1.52, its `source` 'received') is found in Talentia's list of them; once its latest receipt is
  // canceled, Talentia lists it with the POs to receive again (observed 2026-11-30): it is looked for there first.
  cancelReceipt(order, options) {
    return this.writing(order, () => this.cancelLatestReceipt(order, options)).then((r) => this.withRow(r));
  }

  async cancelLatestReceipt(order, { shown, target = {}, journal = null }) {
    const company = order.company || this.company;
    const po = String(order.number);
    const mode = listModeOf(order);
    const dayOf = (o) => String(o?.raw?.dateReception || '').slice(0, 10);
    const changed = () => new TalentiaError(ErrorKind.VALIDATION, `The latest receipt of PO ${po} is no longer the one shown.`, { code: 'changed', i18n: { key: 'err.cancelChanged', params: { po } } });
    const asShown = (row) => Math.abs((Number(row.received) || 0) - (Number(shown.total) || 0)) <= 0.005 && dayOf(row) === shown.day
      && String(row.raw?.receptionBy || '') === String(shown.by || '');
    const confirmed = Number.isFinite(target.amount) ? target.amount : null;
    let found;
    let expected;
    try {
      found = await readOnceMore(async (session) => {
        await session.selectCompany(company);
        if (mode) await session.showList(mode);
        else await session.showUsualList();
        const { orders } = await session.listAllOrders();
        const row = orders.find((o) => sameOrder(o, order));
        if (!row) throw new TalentiaError(ErrorKind.VALIDATION, `PO ${po} is no longer in Talentia's list of POs to receive.`, { i18n: { key: mode ? 'err.receiptNotListedReceived' : 'err.receiptNotListed', params: { po } } });
        if (!asShown(row)) throw changed();
        // Talentia would refuse it (more invoiced than would stay received, 1.61.1): nothing sent.
        if (invoicedBeyond({ received: row.received, invoiced: row.invoiced, amount: target.amount })) {
          throw new TalentiaError(ErrorKind.VALIDATION, `Talentia would refuse to cancel the latest receipt of PO ${po}: more is invoiced than would stay received.`, { code: 'invoiced', i18n: { key: 'err.cancelInvoiced', params: { po } } });
        }
        const path = await session.cancelReceiptPath(row);
        if (!path) throw new TalentiaError(ErrorKind.VALIDATION, `Talentia offers no cancellation for PO ${po}.`, { i18n: { key: 'err.cancelNotOffered', params: { po } } });
        return { session, row, path };
      }, () => this.openSession('ENRDE'));
      // The receipt Talentia's history lists last (a read, in a window of its own), when its receipts add up to the total
      // shown: the one confirmed (its day, its amount), else nothing is sent.
      let history = null;
      try {
        history = await this.orderHistory(order);
      } catch (err) {
        if (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT) throw err;
      }
      const latest = history && Math.abs(history.received - (Number(shown.total) || 0)) <= 0.01 ? history.receipts.at(-1) || null : null;
      if (latest && ((target.day && latest.day !== target.day) || (confirmed != null && Math.abs(latest.amount - confirmed) > 0.01))) throw changed();
      expected = confirmed ?? latest?.amount ?? null;
      if (expected == null) {
        throw new TalentiaError(ErrorKind.VALIDATION, `PO Boost could not read the amount of PO ${po}'s latest receipt in Talentia: nothing was canceled.`, { code: 'amount', i18n: { key: 'err.cancelAmount', params: { po } } });
      }
      // Read once more in the window that sends it, just before: still the receipt confirmed (1.64.4).
      const again = (await found.session.listAllOrders()).orders.find((o) => sameOrder(o, order));
      if (!again || !asShown(again)) throw changed();
    } catch (err) {
      this.handleSignedOut(err);
      throw err;
    }
    const before = Number(found.row.received) || 0;
    const entry = {
      id: `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`, kind: 'cancel', company, poId: String(order.id), po, at: Date.now(),
      outcome: 'sending', before, target: { day: shown.day, by: String(shown.by || ''), amount: expected, entryId: target.entryId || null },
    };
    if (journal) await journal.start(entry);
    let failure = null;
    let refusal = null;
    try {
      const answer = await found.session.cancelReceipt(found.path);
      refusal = answer?.alerts?.length ? answer.alerts.join(' • ').slice(0, 300) : null;
      // Locked for a while (a receipt page open, 1.48): said as a lock, not as a refusal for good (1.61.1).
      if (refusal && /engagement\s+verrouill/i.test(refusal)) this.onReceiptLock?.({ company, po, locked: true });
    } catch (err) {
      if (err?.notSent) {
        await finishRecord(journal, { ...entry, outcome: 'notCancelled', checkedAt: Date.now() });
        this.handleSignedOut(err);
        throw err;
      }
      failure = err;
    }
    let outcome = 'unknown';
    let after = null;
    let last = null;
    let row = null;
    try {
      // Read in the window that asked for it, once Talentia answered it (1.64.1); else in a new one.
      const now = await this.listedForCancel(order, company, failure ? null : found.session);
      row = now || null;
      if (now) {
        after = Number(now.received) || 0;
        last = dayOf(now) ? { day: dayOf(now), by: String(now.raw?.receptionBy || '') } : null;
        // Canceled: that receipt's amount taken back, no other change (1.64.4). Nothing changed: not canceled when
        // Talentia answered; without its answer, it may still do it (not known, until later reads tell).
        outcome = Math.abs(before - after - expected) <= 0.01 ? 'cancelled' : Math.abs(after - before) <= 0.005 && !failure ? 'notCancelled' : 'unknown';
      }
    } catch { /* unknown */ }
    const amount = outcome === 'cancelled' ? Math.round((before - after) * 100) / 100 : null;
    await finishRecord(journal, { ...entry, outcome, after, amount, checkedAt: Date.now(), ...(refusal ? { message: refusal } : {}) });
    if (failure) this.handleSignedOut(failure);
    return { outcome: refusal && outcome === 'notCancelled' ? 'refused' : outcome, message: refusal, before, after, amount, last, failure, row };
  }

  // ---------------------------------------------------------------- closing a PO ("Solder", 1.72)

  // `order`'s row in the PO management list's "Tous" of its company, read now in a window of its own (or `session`), with
  // whether Talentia offers to close it (its row menu, asked when PO Boost may offer it: lib/close-po.js closeEligible).
  // Reads only. Throws when the list does not hold it.
  async readForClose(order, session = null) {
    const company = order.company || this.company;
    const po = String(order.number);
    return readOnceMore(async (s) => {
      await s.selectCompany(company);
      await s.showAllEntry();
      const { orders } = await s.listAllOrders();
      const row = orders.find((o) => sameOrder(o, order) && (!o.company || o.company === company));
      if (!row) throw new TalentiaError(ErrorKind.VALIDATION, `PO ${po} is not in Talentia's list of all POs.`, { code: 'notListed', i18n: { key: 'err.closeNotListed', params: { po } } });
      const eligible = closeEligible(row);
      const path = eligible.ok ? await s.solderOffered(row) : null;
      return { session: s, row, path, eligible };
    }, () => this.openSession('ENGDE'), session);
  }

  // What closing `order` would do, read now (1.72): its row in Talentia's "Tous" (ENGDE) and whether Talentia offers
  // "Solder" for it, its amounts' verdict (lib/close-po.js closeVerdict: 'blocked' while more is received than invoiced),
  // and the figures the confirmation shows (with its history, "Révision", read in a window of its own: its invoices).
  // Reads only. { row, offered, eligible, verdict, facts, history }.
  async closeCheck(order) {
    try {
      const found = await this.readForClose(order);
      let history = null;
      try {
        history = await this.orderHistory(order);
      } catch (err) {
        if (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT) throw err;
      }
      return { row: found.row, offered: !!found.path, eligible: found.eligible, verdict: closeVerdict(found.row), facts: closeFacts(found.row, history), history };
    } catch (err) {
      this.handleSignedOut(err);
      throw err;
    }
  }

  // WRITE, irreversible (1.72): closes `order` in Talentia ("Solder"), once the user confirmed it with the figures shown
  // (`expected`: { ordered, received, invoiced }). Its row read again just before, in the window that sends it: still the
  // PO confirmed, not closed, not more received than invoiced, and Talentia still offering it; otherwise nothing is sent.
  // Then the one GET, recorded before (no record, no write) and after in `journal` ({ start(entry), finish(entry) }),
  // never retried; then the list read again. Resolves to { outcome: 'closed' (the list says it is: isSolde) | 'notClosed'
  // (Talentia answered, the PO is not closed) | 'refused' (Talentia said why: `message`) | 'unknown' (no clean answer and
  // nothing read since says so), closedOn, failure }.
  closeOrder(order, options) {
    return this.writing(order, () => this.closeOrderOnce(order, options)).then((r) => this.withRow(r));
  }

  // `force` (1.77): { notInvoiced }: closed although more is received than invoiced (Talentia allows it, observed
  // 2026-12-15), once the user confirmed that amount; only that amount, the figures shown unchanged. Recorded so.
  async closeOrderOnce(order, { expected = null, journal = null, force = null } = {}) {
    const company = order.company || this.company;
    const po = String(order.number);
    const fail = (code, key, message) => new TalentiaError(ErrorKind.VALIDATION, message, { code, i18n: { key, params: { po } } });
    let found;
    try {
      found = await this.readForClose(order);
      const { row } = found;
      if (!found.eligible.ok) throw fail('closed', found.eligible.reason === 'closed' ? 'err.closeClosed' : 'err.closeNotOffered', `PO ${po} cannot be closed now.`);
      const verdict = closeVerdict(row);
      const forced = !!force && !!expected && Number.isFinite(Number(force.notInvoiced)) && Math.abs(verdict.notInvoiced - Number(force.notInvoiced)) <= CLOSE_TOLERANCE / 2;
      if (verdict.kind === 'blocked' && !forced) throw fail('notInvoiced', 'err.closeNotInvoiced', `More of PO ${po} is received than invoiced: it is not closed.`);
      const differs = (a, b) => b != null && Math.abs((Number(a) || 0) - Number(b)) > CLOSE_TOLERANCE / 2;
      if (expected && (differs(row.amount, expected.ordered) || differs(row.received, expected.received) || differs(row.invoiced, expected.invoiced))) {
        throw fail('changed', 'err.closeChanged', `PO ${po} changed in Talentia since it was shown.`);
      }
      if (!found.path) throw fail('notOffered', 'err.closeNotOffered', `Talentia does not offer to close PO ${po}.`);
    } catch (err) {
      this.handleSignedOut(err);
      throw err;
    }
    const entry = {
      id: `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`, company, poId: String(order.id), po, at: Date.now(), outcome: 'sending',
      facts: { ordered: Number(found.row.amount) || 0, received: Number(found.row.received) || 0, invoiced: Number(found.row.invoiced) || 0 },
    };
    // Closed with an invoice missing (1.77): said so wherever the close is told.
    const missing = closeVerdict(found.row);
    if (missing.kind === 'blocked') Object.assign(entry, { forced: true, notInvoiced: missing.notInvoiced });
    if (journal) await journal.start(entry);
    let failure = null;
    let refusal = null;
    try {
      const answer = await found.session.solder(found.path);
      refusal = answer?.alerts?.length ? answer.alerts.join(' • ').slice(0, 300) : null;
    } catch (err) {
      if (err?.notSent) {
        await finishRecord(journal, { ...entry, outcome: 'notClosed', checkedAt: Date.now() });
        this.handleSignedOut(err);
        throw err;
      }
      failure = err;
    }
    let outcome = 'unknown';
    let closedOn = null;
    let row = null;
    try {
      // Read in the window that asked for it, once Talentia answered it; else in a new one.
      const now = (await this.readForClose(order, failure ? null : found.session)).row;
      row = now;
      const closed = now.raw?.isSolde === true || now.raw?.isSolde === 'true';
      closedOn = closed ? isoDay(now.raw?.dateSolde) || null : null;
      outcome = closed ? 'closed' : failure ? 'unknown' : 'notClosed';
    } catch { /* unknown */ }
    await finishRecord(journal, { ...entry, outcome, closedOn, checkedAt: Date.now(), ...(refusal ? { message: refusal } : {}) });
    if (failure) this.handleSignedOut(failure);
    return { outcome: outcome === 'notClosed' && refusal ? 'refused' : outcome, message: refusal, closedOn, failure, row, ...(entry.forced ? { forced: true, notInvoiced: entry.notInvoiced } : {}) };
  }

  // ---------------------------------------------------------------- receiving everything left ("Réception totale", 1.77)

  // `order`'s row in Talentia's receipts list of its company (its usual list: the POs to receive), read now in a window of
  // its own (or `session`), and, when something is left to receive on it, whether its row menu offers "Réception totale".
  // Reads only. { session, row (null: no longer listed), path (null: not offered) }.
  async readForTotal(order, session = null) {
    const company = order.company || this.company;
    return readOnceMore(async (s) => {
      await s.selectCompany(company);
      await s.showUsualList();
      const { orders } = await s.listAllOrders();
      const row = orders.find((o) => sameOrder(o, order) && (!o.company || o.company === company)) || null;
      const path = row && leftToReceive(row) > TOTAL_TOLERANCE ? await s.totalReceiptOffer(row) : null;
      return { session: s, row, path };
    }, () => this.openSession('ENRDE'), session);
  }

  // What receiving everything left on `order` would do, read now (1.77): its row in Talentia's receipts list, whether
  // Talentia offers it, and the figures the confirmation shows (lib/total-receipt.js totalFacts). Reads only.
  // { row (null: no longer to receive), offered, facts }.
  async totalReceiptCheck(order) {
    try {
      const found = await this.readForTotal(order);
      return { row: found.row, offered: !!found.path, facts: found.row ? totalFacts(found.row) : null };
    } catch (err) {
      this.handleSignedOut(err);
      throw err;
    }
  }

  // WRITE (1.77): receives everything left on `order` in Talentia ("Réception totale"), once the user
  // confirmed it with the figures shown (`expected`: { ordered, received, left }), dated `date` (yyyy-mm-dd), with an
  // optional delivery note. Another receipt of the PO not confirmed yet stops it: { outcome: 'pending', pending } (`seen`:
  // the one the user was shown). Nothing is sent unless, read again just before in the window that sends it, the PO is still to
  // receive with the same figures, its date fits, Talentia's row menu still offers it, and its form names this PO with
  // exactly the amount left shown (to the cent): otherwise { outcome: 'changed', reason: 'number' | 'amount' | 'blocking'
  // | 'form', formLeft } (the form opened, not posted), or a throw (nothing opened). Then the one POST, recorded before (no
  // record, no write) and after in `journal` (lib/receipts.js receiptJournal, kind 'total'), never retried; then Talentia's
  // list of all POs read again (PO management, "Tous"). Resolves to { outcome: 'received' (received in full now:
  // `receivedOn`, Talentia's latest receipt day) | 'notReceived' (Talentia answered cleanly, nothing received) | 'refused'
  // (Talentia said why: `message`) | 'unknown' (no clean answer, and nothing read since says it was received), amount,
  // before, after, receivedOn, failure }.
  receiveAll(order, options) {
    return this.writing(order, () => this.receiveAllOnce(order, options)).then((r) => this.withRow(r));
  }

  async receiveAllOnce(order, { expected = null, date, note = '', journal = null, seen = null } = {}) {
    const company = order.company || this.company;
    const pending = await pendingReceipt(journal, company, order.id, seen);
    if (pending) return { outcome: 'pending', pending };
    const po = String(order.number);
    const fail = (code, key, message) => new TalentiaError(ErrorKind.VALIDATION, message, { code, i18n: { key, params: { po } } });
    let found;
    let form;
    let left;
    try {
      found = await this.readForTotal(order);
      const { row } = found;
      if (!row) throw fail('notListed', 'err.totalNotListed', `PO ${po} is no longer in Talentia's list of POs to receive.`);
      left = leftToReceive(row);
      if (left <= TOTAL_TOLERANCE) throw fail('nothingLeft', 'err.totalNothingLeft', `Nothing is left to receive on PO ${po}.`);
      const differs = (a, b) => b == null || Math.abs((Number(a) || 0) - Number(b)) > TOTAL_TOLERANCE;
      if (!expected || differs(left, expected.left) || differs(row.received, expected.received) || differs(row.amount, expected.ordered)) {
        throw fail('changed', 'err.totalChanged', `PO ${po} changed in Talentia since its figures were shown.`);
      }
      if (!found.path) throw fail('notOffered', 'err.totalNotOffered', `Talentia does not offer to receive everything left on PO ${po}.`);
      const dateProblem = totalDateProblem(date, { today: todayIso(), poDate: totalFacts(row).poDate });
      if (dateProblem) throw fail('date', `err.totalDate.${dateProblem}`, `The receipt date of PO ${po} cannot be used.`);
      form = await found.session.openTotalReceipt(found.path, row);
    } catch (err) {
      this.handleSignedOut(err);
      throw err;
    }
    const problem = totalFormProblem(form, { po, left });
    if (problem) return { outcome: 'changed', reason: problem, formLeft: frAmount(form?.left), amount: left };
    const before = Number(found.row.received) || 0;
    const entry = {
      id: `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`, kind: 'total', company, poId: String(order.id), po, amount: left, date,
      before, at: Date.now(), outcome: 'sending', lines: [],
    };
    if (journal) await journal.start(entry);
    let answer = null;
    let failure = null;
    try {
      answer = await found.session.submitTotalReceipt(totalReceiptBody(form, { sid: found.session.sid, date, note }));
    } catch (err) {
      if (err?.notSent) {
        await finishRecord(journal, { ...entry, outcome: 'notBooked', checkedAt: Date.now() });
        this.handleSignedOut(err);
        throw err;
      }
      failure = err;
    }
    const refusal = answer?.alerts?.length ? answer.alerts.join(' • ').slice(0, 300) : null;
    const clean = !failure && !!answer && !answer.redirected && !answer.error && answer.status < 400;
    let outcome = 'unknown';
    let after = null;
    let receivedOn = null;
    let row = null;
    try {
      const now = await this.rowAfterTotal(order, company);
      row = now || null;
      if (now) {
        after = Number(now.received) || 0;
        if (Math.abs(after - (Number(now.amount) || 0)) <= TOTAL_TOLERANCE && after > before + TOTAL_TOLERANCE) {
          outcome = 'received';
          receivedOn = isoDay(now.raw?.dateReception) || null;
        } else if (clean && Math.abs(after - before) <= TOTAL_TOLERANCE) outcome = 'notReceived';
      }
    } catch { /* unknown */ }
    const recorded = outcome === 'received' ? 'left' : outcome === 'notReceived' ? 'notBooked' : 'unknown';
    await finishRecord(journal, { ...entry, outcome: recorded, after, checkedAt: Date.now(), ...(refusal ? { message: refusal } : {}) });
    if (failure) this.handleSignedOut(failure);
    return { outcome: outcome === 'notReceived' && refusal ? 'refused' : outcome, message: refusal, amount: left, before, after, receivedOn, failure, row };
  }

  // `order`'s row read now after a total receipt, in new windows: in the PO management list's "Tous" (every PO, whatever
  // its status); without it, the receipts function's list of POs received in full, then its usual list. Null when none
  // lists it. Only a sign-out, or a list that cannot be read, is thrown.
  async rowAfterTotal(order, company) {
    const same = (o) => sameOrder(o, order) && (!o.company || o.company === company);
    try {
      return await readOnceMore(async (s) => {
        await s.selectCompany(company);
        await s.showAllEntry();
        const { orders } = await s.listAllOrders();
        return orders.find(same) || null;
      }, () => this.openSession('ENGDE'));
    } catch (err) {
      if (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT) throw err;
      const full = await this.readModeList('received', company);
      const inFull = full.ok ? full.orders.find(same) : null;
      if (inFull) return inFull;
      const usual = await this.readReceptionList(null, company);
      if (!usual.ok) throw usual.error || err;
      return usual.orders.find(same) || null;
    }
  }

  // `order`'s row in Talentia's lists read now (in `session`, else a new window): the POs to receive, then, for a PO read
  // from the list of POs received in full or not to receive any more, that list. Null when neither lists it. A list not
  // read throws (only a sign-out, or its failure).
  async listedForCancel(order, company, session = null) {
    const list = await this.readReceptionList(null, company, session);
    if (!list.ok) throw list.error || new TalentiaError(ErrorKind.SERVER, 'Talentia\'s list of POs to receive could not be read.', { i18n: { key: 'err.receiptList' } });
    const row = list.orders.find((o) => sameOrder(o, order));
    if (row) return row;
    const full = await this.readModeList(listModeOf(order) || 'received', company, list.session);
    if (!full.ok) throw full.error || new TalentiaError(ErrorKind.SERVER, 'Talentia\'s list of POs received in full could not be read.', { i18n: { key: 'err.listMode' } });
    return full.orders.find((o) => sameOrder(o, order)) || null;
  }

  // A receipt of `order`, an approved PO still to receive (lib/talentia/receipt.js), in a window opened for it.
  async openReceipt(order) {
    try {
      return await Receipt.open(this, order);
    } catch (err) {
      this.handleSignedOut(err);
      throw err;
    }
  }

  // The new-PO form's window kept alive. A ping refused as an old page's read is: the form opened again, as for a lookup
  // (withHeader, 1.64.1). Never throws.
  async keepAlive() {
    if (this.state.status !== 'connected' || !this.header) return;
    try {
      await this.withHeader((s) => s.ping());
    } catch { /* a sign-out is said by withHeader */ }
  }
}

// Runs `fn(lock)` holding the Web Lock `name` across PO Boost tabs; `lock` is null when another tab holds it. Where the
// API does not exist, `fn` runs with a stand-in lock.
function withLockIfFree(name, fn) {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(name, { ifAvailable: true }, fn) : fn({ name });
}

// Windows-1252's characters for bytes 0x80 to 0x9F.
const CP1252 = '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178';

// UTF-8 bytes read as Latin-1 or Windows-1252 ("Ã©" for "é"), as some servers store file names.
function fixMojibake(text) {
  if (!/[\u00c2-\u00f4]/.test(text)) return text;
  const bytes = [];
  for (const c of text) {
    const code = c.charCodeAt(0);
    const byte = code < 0x100 ? code : CP1252.includes(c) ? 0x80 + CP1252.indexOf(c) : -1;
    if (byte < 0) return text;
    bytes.push(byte);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes));
  } catch {
    return text;
  }
}

const nameKey = (name) => fixMojibake(String(name ?? '').split(/[\\/]/).pop()).normalize('NFKD').replace(/\p{M}/gu, '')
  .toLowerCase().replace(/[^\p{L}\p{N}.]+/gu, '');

// The same file name, as Talentia may store it: case, accents, spaces and punctuation aside.
export function sameFileName(a, b) {
  const key = nameKey(a);
  return key !== '' && key === nameKey(b);
}

const baseName = (name) => String(name ?? '').split(/[\\/]/).pop();
const extensionOf = (name) => (/\.([^.]+)$/.exec(name)?.[1] || '').toLowerCase();
const asciiSkeleton = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '');

// `stored` may be what Talentia made of the name of a file sent (`sent`): the same name, or the same one without the
// characters it could not store (not ASCII: dropped, or replaced by "_" or "?"), with the same extension.
export function similarFileName(stored, sent) {
  if (sameFileName(stored, sent)) return true;
  const a = baseName(stored);
  const b = baseName(sent).normalize('NFC');
  if (!a || !b || extensionOf(a) !== extensionOf(b) || !/[^\x00-\x7f]/.test(b)) return false;
  return asciiSkeleton(a) === asciiSkeleton(b.replace(/[^\x00-\x7f]/g, ''));
}

// Talentia lists a file a moment after its upload, or never when it leaves it out (observed: two files listed 8.5 s after
// their upload; a refused one still absent 5.5 s and 29 s after). A file listed later still is credited then: files not
// listed stay recorded (see addAttachments()).
const RECHECK_MS = 12000;
// An upload Talentia never answered (time-out, network) may still be stored for a while: until then, its absence from
// Talentia's list proves nothing.
export const NO_ANSWER_MS = 2 * 60 * 1000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

// Talentia answered the request (with an error page, a sign-in page…), so it is done with it; a time-out or a network
// failure leaves that unknown.
// A redirect PO Boost did not follow leaves it unknown too.
const answeredBy = (err) => err instanceof TalentiaError && ![ErrorKind.TIMEOUT, ErrorKind.NETWORK].includes(err.kind) && !err.redirected;

// A file sent and not listed by Talentia: 'refused' (its upload was answered), 'missing' (answered with an error) or, too
// early to tell, 'unconfirmed'.
function absentState(r, now, recheckMs) {
  const since = now - (r.endedAt ?? r.sentAt ?? 0);
  if (r.noAnswer) return since >= NO_ANSWER_MS ? 'missing' : 'unconfirmed';
  if (since < recheckMs) return 'unconfirmed';
  return r.error ? 'missing' : 'refused';
}

// Which of `candidates` (attachments that appeared after `file` was sent) is that file: its exact size, and its name or
// one Talentia could have made of it.
export function matchingAttachment(file, candidates) {
  const sized = candidates.filter((a) => a.size === file.size);
  return sized.find((a) => sameFileName(a.name, file.name)) || sized.find((a) => similarFileName(a.name, file.name)) || null;
}

// How many of `candidates` could be `file` (more than one: which one it is cannot be told from Talentia's list).
const lookalikes = (file, candidates) => candidates.filter((a) => a.size === file.size && (sameFileName(a.name, file.name) || similarFileName(a.name, file.name))).length;

// Files sent whose outcome was not known (state 'unconfirmed', from addAttachments() or kept since), checked against
// Talentia's list read later (`items`): 'kept' when an attachment that appeared since the file was sent is it, else as
// absentState() says. `claimed`: ids of attachments already accounted for. Updates and returns `entries`.
export function settleUploads(entries, items, { claimed = new Set(), now = Date.now(), recheckMs = RECHECK_MS, late = false } = {}) {
  const taken = new Set(claimed);
  for (const e of entries) {
    const open = e.state === 'unconfirmed' || (late && ['refused', 'missing'].includes(e.state));
    if (!open || !e.known) continue;
    const fresh = items.filter((a) => !e.known.has(a.id) && !taken.has(a.id));
    const kept = matchingAttachment(e.file, fresh);
    if (kept) {
      Object.assign(e, { state: 'kept', kept, error: null, noAnswer: false, ambiguous: lookalikes(e.file, fresh) > 1 });
      taken.add(kept.id);
    } else if (e.state === 'unconfirmed') {
      e.state = absentState(e, now, recheckMs);
    }
  }
  return entries;
}

// A line field Talentia must keep, by the name the form gives it.
const FIELD_LABELS = Object.freeze({ fkCategorie: 'f.category', fkFamille: 'f.subcategory', fkArticle: 'f.item', fkUniteOeuvre: 'f.unit', libelle: 'f.lineDescription' });

// Enters one draft line on the working-copy row at `rowIndex`, in the order of the captured UI, then checks that
// Talentia accepted it and kept every value. Returns { cents (the line amount as computed by Talentia), reference }.
// A department's analytics (codes, axes 0 to 3) as Talentia gives them with the department.
export const axesOf = (v) => [0, 1, 2, 3].map((i) => v?.[`fkAxe${i}`] || '').filter(Boolean);

// The supplier as Talentia's form gives it (supplierChanged()).
export function supplierFacts(v, code = '') {
  return {
    code: v?.fkFournisseur || code, name: v?.raisonSocialeTiers || '', type: v?.fkTypeTiers || '',
    address: [v?.adresse1Tiers, v?.adresse2Tiers, v?.adresse3Tiers].filter(Boolean), postalCode: v?.codePostalTiers || '',
    city: v?.villeTiers || '', email: v?.emailTiers || '',
  };
}

// A supplier's address on one line, as the review shows it.
export const supplierAddressText = (det) => (det
  ? [...(det.address || []), [det.postalCode, det.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  : '');

async function enterLine({ session, draft, line, index, rowIndex, row, uid, poDateFr, reviewedReference }) {
  const key = (f) => `lines.${index}${f ? `.${f}` : ''}`;
  const n = index + 1;
  const lf = session.lineForm;
  const cat = await session.consult(lf, 'fkCategorie', line.category.code, { cancellable: false });
  if (!exact(cat.rows, 'ukCode', line.category.code)) throw new TalentiaError(ErrorKind.VALIDATION, `Line ${n}: category ${line.category.code} is not allowed for nature ${draft.nature.code}.`, { field: key('category'), i18n: { key: 'err.lineCategory', params: { n, code: line.category.code, nature: draft.nature.code } } });
  const fam = await session.consult(lf, 'fkFamille', line.subcategory.code, { params: { fkCategorie: line.category.code }, cancellable: false });
  if (!exact(fam.rows, 'ukCode', line.subcategory.code)) throw new TalentiaError(ErrorKind.VALIDATION, `Line ${n}: subcategory ${line.subcategory.code} does not belong to ${line.category.code}.`, { field: key('subcategory'), i18n: { key: 'err.lineSubcategory', params: { n, code: line.subcategory.code, parent: line.category.code } } });
  const art = await session.consult(lf, 'fkArticle', line.item.code, { params: { fkCategorie: line.category.code, fkFamille: line.subcategory.code }, cancellable: false });
  if (!exact(art.rows, 'ukCode', line.item.code)) throw new TalentiaError(ErrorKind.VALIDATION, `Line ${n}: item ${line.item.code} does not belong to ${line.subcategory.code}.`, { field: key('item'), i18n: { key: 'err.lineItem', params: { n, code: line.item.code, parent: line.subcategory.code } } });
  const units = await session.dropdown(lf, 'fkUniteOeuvre', { dateEngagement: poDateFr });
  if (!exact(units, 'ukCode', line.unit.code)) throw new TalentiaError(ErrorKind.VALIDATION, `Line ${n}: unit ${line.unit.code} is not available.`, { field: key('unit'), i18n: { key: 'err.lineUnit', params: { n, code: line.unit.code } } });

  const q = Number(line.quantity);
  const price = Number(line.unitPrice);
  const merge = async (ops, label) => mergeRow(row, await session.lineUpdates(ops, `line ${n} ${label}`), rowIndex);
  await merge([session.changeOp('fkCategorie', LINE_AJAX.fkCategorie, { fkCategorieValue: line.category.code, fkCompteValue: '', referenceExterne: '' }, '', rowIndex)], 'category');
  row.fkCategorie = line.category.code;
  await merge([
    session.changeOp('fkFamille', LINE_AJAX.fkFamille, { fkCompteValue: '', fkFamilleValue: line.subcategory.code, referenceExterne: '' }, '', rowIndex),
    session.updateOp({ ...row, fkFamille: line.subcategory.code }, { action: '', uid, rowIndex }),
  ], 'subcategory');
  row.fkFamille = line.subcategory.code;
  await merge([
    session.changeOp('fkArticle', LINE_AJAX.fkArticle, {
      fkArticle: line.item.code, fkArticleId: line.item.code, fkCodeTVA: '', fkCompteValue: '', fkUniteOeuvre: row.fkUniteOeuvre || '',
      montantHT: '0,00', prixUnitaire: '0,00', quantite: '0,000', referenceExterne: row.referenceExterne || '',
    }, '', rowIndex),
    session.updateOp({ ...row, fkArticle: line.item.code }, { uid, rowIndex }),
  ], 'item');
  row.fkArticle = line.item.code;
  // External reference: Talentia has just put in its own from the item. The grid has no call for this column; as when
  // the cell is edited there, the row goes back at once with its new value (each answer carries Talentia's row).
  // The one the review showed, when given; else Talentia's own (from the item) with the line's prefix.
  const reference = typeof reviewedReference === 'string' ? reviewedReference : referenceToSend(line, draft, row.referenceExterne);
  if (reference !== String(row.referenceExterne ?? '').trim()) {
    await merge([session.updateOp({ ...row, referenceExterne: reference }, { uid, rowIndex })], 'external reference');
  }
  await merge([session.changeOp('libelle', LINE_AJAX.input, { libelle: line.description.trim() }, '', rowIndex)], 'description');
  row.libelle = line.description.trim();
  const priceOps = (field, format, qty, pr) => session.changeOp(field, LINE_AJAX.prixQuantite, {
    fkCodeTVA: row.fkCodeTVA || '', idTemp: row.idTemp, prixUnitaire: fmtMoney(pr), prixUnitaireId: pr, quantite: fmtQty(qty), quantiteId: qty,
  }, format, rowIndex);
  await merge([priceOps('quantite', '#,##0.000', q, 0), session.updateOp({ ...row, quantite: q, prixUnitaire: 0, montantHT: 0 }, { uid, rowIndex })], 'quantity');
  row.quantite = q;
  await merge([session.changeOp('fkUniteOeuvre', LINE_AJAX.input, { fkUniteOeuvre: line.unit.code }, '', rowIndex)], 'unit');
  row.fkUniteOeuvre = line.unit.code;
  const info = await merge([priceOps('prixUnitaire', '#,##0.00', q, price), session.updateOp({ ...row, prixUnitaire: price }, { uid, rowIndex })], 'price');

  // The complete row must be accepted and hold exactly what was entered.
  if (info?.status === 'error') {
    throw new TalentiaError(ErrorKind.VALIDATION, `Line ${n}: ${info.statusMessage || 'Talentia did not accept the line.'}`, {
      field: key(), i18n: info.statusMessage ? { key: 'err.lineRefused', params: { n, message: info.statusMessage } } : { key: 'err.lineNotAccepted', params: { n } },
    });
  }
  const applied = {
    fkCategorie: line.category.code, fkFamille: line.subcategory.code, fkArticle: line.item.code,
    fkUniteOeuvre: line.unit.code, libelle: line.description.trim(),
  };
  for (const [f, v] of Object.entries(applied)) {
    if (String(row[f] ?? '').toUpperCase() !== String(v).toUpperCase()) {
      throw new TalentiaError(ErrorKind.PROTOCOL, `Line ${n}: Talentia did not keep ${f} (${row[f] ?? 'empty'} instead of ${v}).`, {
        field: key(), i18n: { key: 'err.lineKept', params: { n, field: { key: FIELD_LABELS[f] }, got: row[f] || '—', expected: v } },
      });
    }
  }
  if (String(row.referenceExterne ?? '').trim() !== reference) {
    throw new TalentiaError(ErrorKind.PROTOCOL, `Line ${n}: Talentia did not keep the external reference (${row.referenceExterne || 'empty'} instead of ${reference}).`, {
      field: key('reference'), i18n: { key: 'err.lineReference', params: { n, got: row.referenceExterne || '—', expected: reference } },
    });
  }
  if (Math.round(Number(row.quantite) * 1000) !== Math.round(q * 1000) || toCents(row.prixUnitaire) !== toCents(price)) {
    throw new TalentiaError(ErrorKind.PROTOCOL, `Line ${n}: Talentia did not keep the quantity or price (${row.quantite} × ${row.prixUnitaire}).`, {
      field: key(), i18n: { key: 'err.lineQtyPrice', params: { n, qty: row.quantite, price: row.prixUnitaire } },
    });
  }
  const expectedCents = lineTotalCents(q, price);
  const serverCents = toCents(row.montantHT);
  if (Math.abs(serverCents - expectedCents) > 1) {
    throw new TalentiaError(ErrorKind.VALIDATION, `Line ${n}: Talentia computed ${serverCents / 100} instead of ${expectedCents / 100}.`, {
      field: key('unitPrice'), i18n: { key: 'err.lineAmount', params: { n, got: serverCents / 100, expected: expectedCents / 100 } },
    });
  }
  return { cents: serverCents, reference };
}

// Sends one draft to Talentia. `journal.update(patch)` must persist before resolving.
// Never retries a write; every write is preceded by a journal phase so interruptions are detectable.
// `guard({ orders, complete })` runs on the fresh lists read under the send lock, before anything is written, and may
// throw to stop (duplicate protection). `lineCodesAcknowledged`: the user accepted that line codes could not be checked
// in advance; without it, a send whose line codes cannot be checked live stops before the header.
// `reviewed`: what the review showed and the user confirmed ({ references: [one per line], supplier: { name, address },
// axes: [codes], requester: the requester it showed, poDate: the PO's date }). What is sent is exactly that: the external
// references as shown, and nothing is written when Talentia now has another supplier, other supplier details, other
// analytics, another date (1.98: reviewed one day, sent the next, maybe in another year) or another requester than the
// review showed (`reviewed.requester`, 1.64.4: not the one connected now, which a sign-in in another
// tab may have changed since; without it, the one connected).
export async function submitPurchaseOrder({ service, draft, journal, onStep = () => {}, guard = null, lineCodesAcknowledged = false, reviewed = null }) {
  try {
    return await sendPurchaseOrder({ service, draft, journal, onStep, guard, lineCodesAcknowledged, reviewed });
  } catch (err) {
    service.handleSignedOut(err);
    throw err;
  }
}

async function sendPurchaseOrder({ service, draft, journal, onStep, guard, lineCodesAcknowledged, reviewed }) {
  if (!service.client) throw new TalentiaError(ErrorKind.SIGNED_OUT, 'Not connected', { i18n: { key: 'err.notConnected' } });
  const step = (id, status, detail) => onStep({ id, status, detail });
  // Said once Talentia answered (1.98): this browser failing to keep it changes nothing to what Talentia did. The phase kept
  // before the write stays, never one that allows sending again.
  const keep = (patch) => journal.update(patch).catch(() => {});
  let session;
  let poNumber = null;
  let lineCents = draft.lines.reduce((c, l) => c + lineTotalCents(l.quantity, l.unitPrice), 0);

  // 1. Fresh function session and form (no writes), in a window of its own so that nothing else in PO Boost
  //    (lookups, list refreshes) can replace the session while the PO is written.
  step('prepare', 'running');
  session = await service.openSession();
  await session.selectCompany(draft.company);
  // Approved POs live in the receipts list: read it in a separate window, after the entry list, so that a PO
  // approved meanwhile is in at least one of the two.
  const { before, receptionBefore } = await service.readTogether(async (held) => {
    const before = await session.listAllOrders({ held });
    return { before, receptionBefore: await service.readReceptionList(service.newClient(), draft.company, null, held) };
  });
  const boundaryOrders = [...before.orders, ...receptionBefore.orders];
  const boundarySources = receptionBefore.ok ? ['entry', 'reception'] : ['entry'];
  if (guard) await guard({ orders: mergeOrderLists(before.orders, receptionBefore.orders, service.state.requester), complete: before.complete && receptionBefore.complete });
  const maxOf = (key) => boundaryOrders.reduce((m, o) => Math.max(m, Number(o[key]) || 0), 0);
  const defaults = await session.openCreateForm();
  if (defaults.fkSociete && defaults.fkSociete !== draft.company) {
    throw new TalentiaError(ErrorKind.VALIDATION, `Talentia opened the form for company ${defaults.fkSociete} instead of ${draft.company}.`, {
      field: 'company', outcome: 'rejected', i18n: { key: 'err.formCompany', params: { got: defaults.fkSociete, expected: draft.company } },
    });
  }
  const requester = defaults.fkDemandeur;
  const level = defaults.niveauEngagement || '2';
  const poDateFr = defaults.dateEngagement;
  const poDateIso = frToIso(poDateFr) || todayIso();
  if (!requester || !poDateFr) throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia did not provide the requester or PO date.', { i18n: { key: 'err.noDefaults' } });
  // The PO is created for whoever is signed in to Talentia now: the requester the review showed, or nothing.
  const reviewedRequester = String(reviewed?.requester || service.state.requester || '').trim();
  if (reviewedRequester && String(requester).trim().toLowerCase() !== reviewedRequester.toLowerCase()) {
    throw new TalentiaError(ErrorKind.VALIDATION, `Talentia now opens the form for requester ${requester}, not ${reviewedRequester}.`, {
      field: 'requester', outcome: 'rejected', i18n: { key: 'err.requesterChanged', params: { got: requester, expected: reviewedRequester } },
    });
  }
  if (service.poDate !== poDateIso) service.setState({ poDate: poDateIso, poDateAt: Date.now() }); // What the next review shows.
  if (reviewed?.poDate && reviewed.poDate !== poDateIso) {
    throw new TalentiaError(ErrorKind.VALIDATION, `Talentia would date the PO ${poDateIso}, not ${reviewed.poDate}.`, {
      field: 'poDate', outcome: 'rejected', i18n: { key: 'err.poDateChanged', params: { got: poDateIso, expected: reviewed.poDate } },
    });
  }
  step('prepare', 'done');

  // 2. Re-check every code with Talentia itself (no writes).
  step('check', 'running');
  const dep = await session.consult(session.headerForm, 'fkCodeService', draft.department.code, { cancellable: false });
  if (!exact(dep.rows, 'ukCode', draft.department.code)) throw new TalentiaError(ErrorKind.VALIDATION, `Department ${draft.department.code} is not available in Talentia.`, { field: 'department', outcome: 'rejected', i18n: { key: 'err.department', params: { code: draft.department.code } } });
  const svc = await session.departmentChanged(requester, draft.department.code);
  if (Array.isArray(reviewed?.axes) && axesOf(svc).join('|') !== reviewed.axes.join('|')) {
    throw new TalentiaError(ErrorKind.VALIDATION, `Department ${draft.department.code} now has other analytics in Talentia than the review showed.`, {
      field: 'department', outcome: 'rejected', i18n: { key: 'err.departmentChanged', params: { code: draft.department.code } },
    });
  }
  const natures = await session.dropdown(session.headerForm, 'fkNature', { fkDemandeur: requester, fkCodeService: draft.department.code, niveauEngagement: level });
  if (!exact(natures, 'ukCode', draft.nature.code)) throw new TalentiaError(ErrorKind.VALIDATION, `Nature ${draft.nature.code} is not allowed for this department.`, { field: 'nature', outcome: 'rejected', i18n: { key: 'err.nature', params: { code: draft.nature.code } } });
  const nat = await session.natureChanged(draft.nature.code);
  const sup = await session.consult(session.headerForm, 'fkFournisseur', draft.supplier.code, { params: { fkTypeTiers: '' }, dateIso: poDateIso, cancellable: false });
  if (!exact(sup.rows, 'ukNumeroCompte', draft.supplier.code)) throw new TalentiaError(ErrorKind.VALIDATION, `Supplier ${draft.supplier.code} is not available in Talentia.`, { field: 'supplier', outcome: 'rejected', i18n: { key: 'err.supplier', params: { code: draft.supplier.code } } });
  const supplier = await session.supplierChanged(draft.supplier.code, '');
  const supplierNow = supplierFacts(supplier, draft.supplier.code);
  const same = (a, b) => normalizeText(a).toUpperCase() === normalizeText(b).toUpperCase();
  if ((supplier.fkFournisseur && !same(supplier.fkFournisseur, draft.supplier.code))
    || (reviewed?.supplier && (!same(supplierNow.name, reviewed.supplier.name)
      || (reviewed.supplier.address != null && !same(supplierAddressText(supplierNow), reviewed.supplier.address))))) {
    throw new TalentiaError(ErrorKind.VALIDATION, `Talentia now has other details for supplier ${draft.supplier.code} than the review showed.`, {
      field: 'supplier', outcome: 'rejected', i18n: { key: 'err.supplierChanged', params: { code: draft.supplier.code } },
    });
  }
  // Line codes too, so that a refused code never leaves a PO header behind.
  let codes;
  try {
    codes = await service.checkLineCodes(draft);
  } catch (err) {
    if (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT) throw err;
    codes = { live: false, problems: [] };
  }
  if (codes.problems.length) {
    throw new TalentiaError(ErrorKind.VALIDATION, codes.problems.map((p) => p.message).join(' '), { field: codes.problems[0].field, outcome: 'rejected', i18n: { list: codes.problems.map((p) => p.i18n) } });
  }
  if (!codes.live && !lineCodesAcknowledged) {
    throw new TalentiaError(ErrorKind.VALIDATION, 'The line codes cannot be checked with Talentia right now. Review the purchase order again.', { code: 'lines_unverified', outcome: 'rejected', i18n: { key: 'err.codesUnchecked' } });
  }
  step('check', 'done');

  // 3. WRITE: header.
  const company = draft.company;
  const entries = buildHeaderEntries({ session, defaults, draft, svc, nat, supplier, company, level });
  await journal.update({
    phase: Phase.HEADER_SENDING, headerSentAt: Date.now(), company, poDate: poDateIso,
    maxIdBefore: maxOf('id'), maxNumberBefore: maxOf('number'), listCompleteBefore: before.complete && receptionBefore.complete,
    boundarySources, requester, expectedCents: lineCents,
  });
  step('header', 'running');
  try {
    ({ poNumber } = await session.createHeader(entries));
  } catch (err) {
    const rejected = err instanceof TalentiaError && err.outcome === 'rejected';
    if (err?.notSent) await keep({ phase: Phase.PREPARING, headerSentAt: null });
    else await keep({
      phase: rejected ? Phase.REJECTED : Phase.NEEDS_ATTENTION, error: err.message, poNumber: err.poNumber || null,
      reason: rejected ? 'header_rejected' : err.poNumber ? 'header_incomplete' : 'header_unknown',
    });
    throw err;
  }
  step('header', 'done', { poNumber });

  try {
    await journal.update({ phase: Phase.HEADER_CREATED, poNumber });
    // 4. Lines on the working copy (no business write until validation). Line 1 is the empty row Talentia opened;
    //    each further line is added with the grid action "create_with_default" and found by its new idTemp.
    const count = draft.lines.length;
    step('line', 'running', { index: 1, count });
    let rows = await session.readLines();
    const seen = new Set();
    // The external reference each line was given, by Talentia's idTemp: checked again before validating.
    const references = new Map();
    let totalCents = 0;
    let last = null;
    for (let i = 0; i < count; i++) {
      let rowIndex = 0;
      if (i > 0) {
        step('line', 'running', { index: i + 1, count });
        rows = await session.addLine(last.row, { rowIndex: last.rowIndex, uid: last.uid });
        // Exactly one more row, and exactly one row not seen before: anything else (no new line, renumbered
        // rows) stops here, before any row is touched.
        const fresh = rows.map((r, at) => ({ r, at })).filter(({ r }) => r && r.idTemp != null && !seen.has(String(r.idTemp)));
        if (rows.length !== i + 1 || fresh.length !== 1) {
          throw new TalentiaError(ErrorKind.PROTOCOL, `Talentia did not add line ${i + 1}: PO ${poNumber} has ${i} line(s) and was not validated. Complete or abandon it in Talentia.`, {
            field: `lines.${i}`, i18n: { key: 'err.lineNotAdded', params: { n: i + 1, po: poNumber } },
          });
        }
        rowIndex = fresh[0].at;
      }
      const row = { ...(rows[rowIndex] || {}) };
      if (row.idTemp == null) throw new TalentiaError(ErrorKind.PROTOCOL, `Talentia did not open an empty line ${i + 1}.`, { field: `lines.${i}`, i18n: { key: 'err.noEmptyLine', params: { n: i + 1 } } });
      seen.add(String(row.idTemp));
      const uid = uuid();
      const entered = await enterLine({ session, draft, line: draft.lines[i], index: i, rowIndex, row, uid, poDateFr, reviewedReference: reviewed?.references?.[i] });
      totalCents += entered.cents;
      references.set(String(row.idTemp), entered.reference);
      last = { row, rowIndex, uid };
      // Progress only: `expectedCents` stays the whole PO amount until every line is entered and checked.
      await journal.update({ linesEntered: i + 1, enteredCents: totalCents });
    }
    if (count > 1) {
      // Before validating: exactly the entered lines, with their amounts, and nothing else.
      const check = await session.readLines();
      const sum = check.reduce((c, r) => c + toCents(r.montantHT), 0);
      if (check.length !== count || Math.abs(sum - totalCents) > count) {
        throw new TalentiaError(ErrorKind.PROTOCOL, `Talentia holds ${check.length} line(s) for ${sum / 100} instead of ${count} for ${totalCents / 100}. PO ${poNumber} was not validated.`, {
          field: 'lines', i18n: { key: 'err.linesMismatch', params: { got: check.length, gotTotal: sum / 100, count, total: totalCents / 100, po: poNumber } },
        });
      }
      const lost = check.find((r) => references.has(String(r.idTemp)) && String(r.referenceExterne ?? '').trim() !== references.get(String(r.idTemp)));
      if (lost) {
        throw new TalentiaError(ErrorKind.PROTOCOL, `Talentia did not keep the external reference ${references.get(String(lost.idTemp))} (${lost.referenceExterne || 'empty'}). PO ${poNumber} was not validated.`, {
          field: 'lines', i18n: { key: 'err.referenceLost', params: { expected: references.get(String(lost.idTemp)), got: lost.referenceExterne || '—', po: poNumber } },
        });
      }
    }
    lineCents = totalCents;
    await journal.update({ expectedCents: totalCents });
    step('line', 'done', { amount: totalCents / 100, count });

    // 5. WRITE: "Valider l'engagement".
    step('validate', 'running');
    const final = await session.lineUpdates([session.updateOp(last.row, { final: true, rowIndex: last.rowIndex }), session.submitOp()], 'prepare validation');
    const redirect = final.find((u) => u && u.redirect && u.redirectParam);
    if (!redirect) throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia did not return the validation step.', { i18n: { key: 'err.noValidation' } });
    // Checked before anything is sent: the captured validation request, built from PO Boost's own values.
    const request = session.validationRequest(redirect.redirect, redirect.redirectParam);
    await journal.update({ phase: Phase.VALIDATION_SENDING, validationSentAt: Date.now() });
    const outcome = await session.submitValidation(request);
    await keep({
      phase: Phase.VALIDATION_RETURNED, validationHttp: outcome.status,
      validationError: outcome.redirected ? 'redirect' : outcome.error?.message || outcome.alerts.join(' • ') || '',
    });
    step('validate', 'done', { http: outcome.status });
  } catch (err) {
    await keep({ phase: Phase.NEEDS_ATTENTION, error: err.message, reason: 'after_header' });
    throw Object.assign(err, { poNumber });
  }

  // 6. Verify in a fresh list (the validation answer may be HTTP 500 even on success).
  step('verify', 'running');
  let order = null;
  try {
    ({ order } = await service.verify(poNumber, draft.company));
  } catch (err) {
    await keep({ phase: Phase.NEEDS_ATTENTION, reason: 'verify_failed', error: err.message });
    throw Object.assign(err, { poNumber });
  }
  // Talentia lists a PO of this nature now: line lookups found without one are looked for again.
  if (order) service.lineSampleSent(draft.nature.code, draft.company);
  const verdict = assessOrder(order, lineCents, { company: draft.company, requester });
  await keep({
    phase: verdict.phase, poNumber, reason: verdict.reason, status: order?.status ?? null, statusLabel: order?.statusLabel || '',
    amount: order?.amount ?? null, verifiedAt: Date.now(),
  });
  if (verdict.phase === Phase.DONE) {
    step('verify', 'done', { statusLabel: order.statusLabel });
    return { poNumber, order };
  }
  step('verify', 'warning', { reason: verdict.reason });
  return { poNumber, order, reason: verdict.reason };
}

// Header form exactly as Talentia's page posts it (docs §8.1).
export function buildHeaderEntries({ session, defaults, draft, svc, nat, supplier, company, level }) {
  const axis = (i) => [[`fkAxe${i}`, svc[`fkAxe${i}`] || ''], [`fkAxe${i}Libelle`, svc[`fkAxe${i}Libelle`] || '']];
  return [
    ['validate', 'Valider'], ['sessionId', session.sid], ['CSRFTOKEN', session.csrf], ['__formJveName', 'engEngagementEnteteIdentificationForm'],
    ['statusEngagement', '0'], ['numeroEngagement', ''], ['fkEmetteur', ''], ['fkEtablissementHiddenField', ''],
    ['fkSociete_input', company], ['fkSociete', company], ['fkEtablissement_input', ''], ['fkEtablissement', ''],
    ['fkDemandeur', defaults.fkDemandeur], ['fkDemandeurLibelle', defaults.fkDemandeurLibelle || ''], ['fkCodeService', draft.department.code],
    ['niveauEngagement', level],
    ['fkNature_input', draft.nature.code], ['fkNature', draft.nature.code], ['natureLibelle', nat.natureLibelle || draft.nature.code],
    ['libelle', draft.description.trim()], ['dateEngagement', defaults.dateEngagement], ['dateRealisation', isoToFr(draft.realizationDate)],
    ['fkCodeDevise_input', ''], ['fkCodeDevise', ''], ['fkTauxDevise', '0'], ['dateConversion', ''],
    ['isReceptionManuelle', nat.isReceptionManuelle ?? defaults.isReceptionManuelle ?? '0'],
    ...axis(0), ...axis(1), ...axis(2), ...axis(3),
    ['fkCompte_input', svc.fkCompte || ''], ['fkCompte', svc.fkCompte || ''], ['fkCompteLibelle', svc.fkCompteLibelle || ''],
    ['fkRubrique_input', svc.fkRubrique || ''], ['fkRubrique', svc.fkRubrique || ''], ['fkRubriqueLibelle', svc.fkRubriqueLibelle || ''],
    ['fkTypeTiers_input', supplier.fkTypeTiers || ''], ['fkTypeTiers', supplier.fkTypeTiers || ''], ['fkFournisseur', draft.supplier.code],
    ['fkFicheTiers_input', ''], ['fkFicheTiers', ''],
    ['raisonSocialeTiers', supplier.raisonSocialeTiers || ''], ['adresse1Tiers', supplier.adresse1Tiers || ''], ['adresse2Tiers', supplier.adresse2Tiers || ''],
    ['adresse3Tiers', supplier.adresse3Tiers || ''], ['codePostalTiers', supplier.codePostalTiers || ''], ['villeTiers', supplier.villeTiers || ''],
    ['emailTiers', supplier.emailTiers || ''], ['texteEmail', ''], ['dateResiliation', ''], ['fkGestionnaire_input', ''], ['fkGestionnaire', ''],
    ['interlocuteur', ''], ['numeroTelephone', ''], ['codeAdresse', ''],
    ['adresse1Travaux', svc.adresse1Travaux || ''], ['adresse2Travaux', svc.adresse2Travaux || ''], ['adresse3Travaux', svc.adresse3Travaux || ''],
    ['codePostalTravaux', svc.codePostalTravaux || ''], ['villeTravaux', svc.villeTravaux || ''],
    ['texteEnteteCode_input', ''], ['texteEnteteCode', ''], ['texteEntete', draft.headerNote || ''],
    ['textePiedCode_input', ''], ['textePiedCode', ''], ['textePied', ''],
  ];
}
