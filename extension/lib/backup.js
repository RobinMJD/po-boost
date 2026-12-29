// PO Boost files: clean JSON, documented in the README ("Backups and shared templates").
// * A backup (Settings) holds what PO Boost keeps in this browser and nowhere else: templates, drafts, the purchase
//   orders sent with PO Boost, the favorites, tags and periods of purchase orders (each PO as a fingerprint, without its
//   number or description, pseudonymous: lib/marks.js), recently used values, the language, the start page and the
//   interface (view, features turned off, list preferences); and, unless the user leaves them out, their notes on POs
//   (1.55, lib/po-notes.js: each with its company and PO number, as written) and their follow-ups of POs (1.66,
//   lib/followups.js: who was chased when, the next check). The owners of POs kept in this browser only (1.66,
//   lib/owner.js: each with its company and PO number, the owner's and who set it's codes and names) are always in it;
//   those read from Talentia's texts never (Talentia holds them). Since 1.96 also: the day rates typed in and the renewals
//   not to suggest (each with its company and PO number), every other setting, the connected services turned off, what the pages
//   remember, and, encrypted a second time with a code of its own, the access to the organization's settings
//   (lib/backup-access.js). What is left out, and why: dev/tests/unit/backup-keys.test.mjs.
//   It is only ever saved encrypted with a password (lib/protect.js), and only imported from such a file.
// * A shared templates file (Templates) holds templates without their author's company, to give to colleagues; the
//   prices, the lines' own references and the header note can be left out of it.
// Talentia's and VDoc's own data (line lists, approvals, sign-in) never go into a file.
//
// Import is pure here. The whole file is checked first: one damaged part refuses all of it. It is then compared with
// what this browser holds. Nothing already there is deleted or replaced; values keep their codes only (the form and the
// review show Talentia's names); a draft that was sent is never brought back, as it would look unsent and could be sent
// a second time.
import { companiesSetting } from './companies.js';
import { LIMITS, SPLITS, draftTotal, draftSignature, fingerprint, isEmptyDraft, normalizeText, ownReference, settleDraftDate } from './model.js';
import { todayIso, isValidIso } from './format.js';
import { Phase, UNSAFE_TO_RESEND } from './talentia/service.js';
import { KEYS, START_PAGES, startPageOf, startPageId } from './store.js';
import { FEATURES, OPT_INS, VIEWS, interfaceOf, withInterface } from './features.js';
import { CREATE_MODES } from './wizard.js';
import { coveringOf, MAX_COVERING } from './cover.js';
import { roleSetting } from './roles.js';
import { savedViewsOf, savedViewsSetting, VIEW_LIMITS } from './saved-views.js';
import { columnsSetting, exportColumnsSetting } from './stages.js';
import { readMarksSection, mapTags, mergeMarks, addPending, marksOf, newSalt, FINGERPRINT } from './marks.js';
import { receiptMonthsOf } from './receipt-months.js';
import { readBudgetLines } from './budgets.js';
import { readBudgetFileBackup } from './budget-ledger.js';
import { BOOK_KEYS, bookForFile, linksForFile, readBook, readLinks, linesFromOld, addMissingLines, addMissingLinks, bookOf, linksOf, idKey } from './budget-book.js';
import { financeOf, fiscalYear } from './insights.js';
import { notesMapOf, compactPoNotes, MAX_NOTES, MAX_NOTE } from './po-notes.js';
import { followupsOf, followupsForFile, readFollowups, compactFollowups, MAX_FOLLOWUPS } from './followups.js';
import { ownAttributesOf, ownForFile, readOwnSection, foldValue, nameIn, ATTRIBUTE_LIMITS } from './attribute-defs.js';
import { localOwnersOf, ownersForFile, readOwnersSection, MAX_LOCAL_OWNERS } from './owner.js';
import { poKey, isPoKey, parsePoKey } from './po-key.js';
import { ratesMapOf, validRate, MAX_RATES } from './po-rates.js';
import { renewHiddenMapOf, MAX_RENEW_HIDDEN } from './renew.js';
import { OFF_KEY } from './service-state.js';
import { choicesOut, readChoices, planChoices, withChoices, withServicesOff } from './backup-settings.js';
import { accessProblem } from './backup-access.js';

export const FORMATS = Object.freeze({ backup: 'po-boost-backup', templates: 'po-boost-templates' });
// Files written before the extension took its name (1.41 and earlier) say these: still read, never written. `app`: the
// unprotected exports of 1.0 to 1.5, refused.
export const EARLIER_FORMATS = Object.freeze({ backup: 'easy-po-backup', templates: 'easy-po-templates', app: 'easy-po' });
export const isBackupFormat = (f) => f === FORMATS.backup || f === EARLIER_FORMATS.backup;
const isTemplatesFormat = (f) => f === FORMATS.templates || f === EARLIER_FORMATS.templates;
export const FORMAT_VERSION = 1;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
// Sent purchase orders kept in this browser (views/review.js keeps the latest ones).
export const HISTORY_LIMIT = 300;

// What a file may hold: well above what PO Boost writes, far below what could fill the browser's storage.
const MAX = Object.freeze({ templates: 2000, drafts: 2000, sent: 1000, recentKeys: 5000, recentValues: 50, name: 200, code: 64, label: 500, text: 2000, note: 8000 });
const NAME_LENGTH = 80;
const RECENT_KEPT = 12;
const LANGUAGES = new Set(['en', 'fr']);
const COPIED_KINDS = new Set(['template', 'history', 'draft', 'talentia', 'renewal', 'like']);
// A renewal says the period it is for, and whether its description says it (lib/renew.js renewDraft).
const RENEWAL_TEXTS = new Set(['updated', 'kept', 'none']);
function renewalOut(c) {
  if (c.kind !== 'renewal') return {};
  const next = isObj(c.next) && isValidIso(c.next.start) && isValidIso(c.next.end) && c.next.start <= c.next.end ? { start: c.next.start, end: c.next.end } : null;
  return { ...(next ? { next } : {}), ...(RENEWAL_TEXTS.has(c.text) ? { text: c.text } : {}) };
}
const RECENT_KEY = /^(supplier|department|nature|category|subcategory|item|unit)(:[^\u0000-\u001f\u007f]{1,64})?$/;
const ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/;
const REASON = /^[a-z_]{1,40}$/;
const STATUS = /^[A-Za-z0-9]{1,8}$/;
const COMPANY = /^[A-Za-z0-9_.-]{1,20}$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const BUDGET_YEAR = /^20\d\d$/;
// Characters that change how text shows without being seen: control (except tab and line breaks), bidirectional and
// zero-width ones.
const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

// An export PO Boost refuses to save, as it could not import it again (`code`: 'too_large').
export class ExportError extends Error {
  constructor(code) {
    super(code);
    this.name = 'ExportError';
    this.code = code;
  }
}

export class ImportError extends Error {
  // `code`: 'not_po_boost', 'newer', 'damaged' (`detail`: { part, index }, where the file is damaged), 'locked' (a backup
  // protected by a password, to open with lib/protect.js first), 'unprotected' (a backup that is not: never imported)
  // or 'wrong_password' (lib/protect.js).
  constructor(code, detail = {}) {
    super(code);
    this.name = 'ImportError';
    this.code = code;
    this.detail = detail;
  }
}

const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);
const mapOf = (v) => (isObj(v) ? v : {});
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const strOf = (v) => (typeof v === 'string' ? v : '');
const numOf = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const isoOf = (ts) => (typeof ts === 'number' && Number.isFinite(ts) && ts > 0 ? new Date(ts).toISOString() : null);
const fail = (where) => { throw new ImportError('damaged', where); };
const randomId = (prefix) => `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;

// ---------------------------------------------------------------- file names

const encoder = new TextEncoder();
const trimEdges = (s) => s.replace(/^[\s._-]+|[\s._-]+$/g, '');
// Names Windows keeps for devices, whatever follows their first dot ("CON.txt" is CON).
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i;

// "Data Engineer - A. MARTIN_2026-11-27_18-50-19.json": the name as written, made safe for Windows, macOS and Linux (and
// short enough for all of them), then the date in this computer's time zone, in the international format (ISO 8601), and
// the time to the second (1.61: two exports the same day never share a name; "-" as no system takes ":").
export function exportFileName(name, now = new Date(), ext = 'json') {
  let base = String(name ?? '').normalize('NFC').replace(INVISIBLE, '').replace(/[\t\r\n]+/g, ' ')
    .replace(/"/g, '\'').replace(/\s*:\s+/g, ' - ').replace(/[<>:/\\|?*]/g, '-')
    .replace(/\s+/g, ' ').replace(/-{2,}/g, '-');
  base = trimEdges(base);
  while (encoder.encode(base).length > 120) base = trimEdges([...base].slice(0, -1).join(''));
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map((n) => String(n).padStart(2, '0')).join('-');
  const fileName = `${base || 'PO Boost'}_${todayIso(now)}_${time}.${ext}`;
  return RESERVED.test(fileName.split('.')[0].trimEnd()) ? `_${fileName}` : fileName;
}

export const toJsonText = (file) => `${JSON.stringify(file, null, 2)}\n`;

// ---------------------------------------------------------------- export

// A code, with the name PO Boost knew for it: for people reading the file (PO Boost reads names from Talentia again).
function refOut(v) {
  if (!isObj(v) || typeof v.code !== 'string' || !v.code.trim()) return null;
  const label = typeof v.label === 'string' ? v.label.trim() : '';
  return label && label !== v.code ? { code: v.code, label } : { code: v.code };
}

// `leaveOut` (shared templates): { prices, references, note }, each left out of the file when true.
function poOut(d, { company, date, leaveOut = {} }) {
  return {
    ...(company ? { company: strOf(d.company) } : {}),
    supplier: refOut(d.supplier),
    description: strOf(d.description),
    department: refOut(d.department),
    nature: refOut(d.nature),
    ...(date ? { expectedDeliveryDate: isValidIso(d.realizationDate) ? d.realizationDate : null } : {}),
    ...(leaveOut.note ? {} : { headerNote: strOf(d.headerNote) }),
    // Why the PO has several lines: one per budget year, or several resources or items.
    ...(SPLITS.includes(d.linesSplit) ? { linesSplit: d.linesSplit } : {}),
    lines: arr(d.lines).map((l) => ({
      category: refOut(l?.category), subcategory: refOut(l?.subcategory), item: refOut(l?.item),
      ...(BUDGET_YEAR.test(String(l?.budgetYear ?? '')) ? { budgetYear: String(l.budgetYear) } : {}),
      // The line's own name only: the automatic one is the item's.
      ...(!leaveOut.references && ownReference(l) ? { externalReference: ownReference(l) } : {}),
      description: strOf(l?.description), quantity: numOf(l?.quantity), unit: refOut(l?.unit),
      ...(leaveOut.prices ? {} : { unitPrice: numOf(l?.unitPrice) }),
    })),
  };
}

function copiedFromOut(c) {
  if (!isObj(c) || !COPIED_KINDS.has(c.kind)) return null;
  return {
    kind: c.kind, label: strOf(c.label),
    ...renewalOut(c),
    ...(c.headerOnly === true ? { headerOnly: true } : {}),
    ...(c.asRead === true ? { asRead: true } : {}),
    ...(c.chosen === true ? { chosen: true } : {}),
    ...(isObj(c.truncated) ? { truncated: { total: numOf(c.truncated.total), kept: numOf(c.truncated.kept) } } : {}),
  };
}

// A send's phase as files carry it: confirmed by Talentia ('done'), or to check ('needs_attention').
function phaseOf(phase, poNumber) {
  if (phase === Phase.DONE || phase === Phase.NEEDS_ATTENTION) return phase;
  if (phase == null || phase === '') return poNumber ? Phase.DONE : Phase.NEEDS_ATTENTION;
  return Phase.NEEDS_ATTENTION;
}

function sentOut(e) {
  const poNumber = e.poNumber == null || e.poNumber === '' ? null : String(e.poNumber);
  const phase = phaseOf(e.phase, poNumber);
  const seen = isObj(e.lastSeen) ? e.lastSeen : null;
  return {
    id: e.id, draftId: e.draftId, poNumber, sentAt: isoOf(e.sentAt), phase,
    reason: phase === Phase.DONE ? null : strOf(e.reason) || null,
    amount: numOf(e.amount), status: e.status == null || e.status === '' ? null : String(e.status), statusLabel: strOf(e.statusLabel),
    lastSeen: seen ? {
      at: isoOf(seen.at), status: seen.status == null ? '' : String(seen.status), statusLabel: strOf(seen.statusLabel),
      amount: numOf(seen.amount), received: numOf(seen.received),
    } : null,
    ...(e.importedAt ? { importedAt: isoOf(e.importedAt) } : {}),
    purchaseOrder: isObj(e.draft) && arr(e.draft.lines).length ? poOut(e.draft, { company: true, date: true }) : null,
  };
}

// Sends PO Boost knows only from their send record (a tab closed during the send): kept as sends to check, so that a
// backup never forgets a purchase order that may exist in Talentia.
function journalSends(stored, inHistory) {
  return Object.values(mapOf(stored[KEYS.journals]))
    .filter((j) => isObj(j) && typeof j.draftId === 'string' && UNSAFE_TO_RESEND.has(j.phase) && !inHistory.has(j.draftId) && isObj(j.draft))
    .map((j) => ({
      id: `h_${j.draftId}`.slice(0, 64), draftId: j.draftId, poNumber: j.poNumber || null,
      sentAt: j.headerSentAt || j.attemptAt || j.updatedAt || j.startedAt || 0,
      phase: j.phase === Phase.DONE ? Phase.DONE : Phase.NEEDS_ATTENTION, reason: j.phase === Phase.DONE ? null : j.reason || 'after_header',
      amount: draftTotal(j.draft), status: null, statusLabel: '', draft: j.draft,
    }));
}

function templateOut(tp, { company, local, leaveOut }) {
  return {
    name: strOf(tp.name),
    createdAt: isoOf(tp.createdAt),
    ...(local && tp.importedAt ? { importedAt: isoOf(tp.importedAt) } : {}),
    purchaseOrder: poOut(mapOf(tp.draft), { company, date: false, leaveOut }),
  };
}

// The whole file, read back the way an import will read it: PO Boost never saves a file it could not import again. A
// backup is read as its encrypted file will give it (ui/transfer.js never saves one unencrypted).
function importable(file, now) {
  const text = toJsonText(file);
  if (encoder.encode(text).length > MAX_FILE_BYTES) throw new ExportError('too_large');
  try {
    readExport(JSON.parse(text), { now, unlocked: true });
  } catch {
    throw new ExportError('too_large');
  }
  return file;
}

// Keeps what would import again as it is: a file never holds what it could not restore. `check.skipped` counts the
// rest (nothing in practice: PO Boost's own data always passes).
function readable(items, reader, part, check) {
  return items.filter((x, i) => {
    try {
      reader(x, { part, index: i + 1 });
      return true;
    } catch {
      check.skipped += 1;
      return false;
    }
  });
}

// The user's notes on POs as a file holds them, the latest written first: [{ company, number, text, at }].
function notesForFile(value) {
  return Object.entries(notesMapOf(value)).sort((a, b) => b[1].at - a[1].at).map(([key, e]) => {
    const [company, number] = parsePoKey(key);
    return { company, number, text: e.text, at: isoOf(e.at) };
  });
}

// The day rates typed in and the renewals not to suggest (1.96), as rows: the company and PO number, never a key of the store.
const rowsForFile = (map, row) => Object.entries(map).sort((a, b) => b[1].at - a[1].at).map(([key, e]) => {
  const [company, number] = parsePoKey(key);
  return { company, number, ...row(e), at: isoOf(e.at) };
});
const ratesForFile = (value) => rowsForFile(ratesMapOf(value), (e) => ({ rate: e.r })).slice(0, MAX_RATES);
const renewalsForFile = (value, now) => rowsForFile(renewHiddenMapOf(value, todayIso(new Date(now))), (e) => ({ periodEnd: e.end, until: e.until })).slice(0, MAX_RENEW_HIDDEN);

// The backup of everything PO Boost keeps in this browser (`stored`: store.getAll()), as { file, skipped }. `marks`: the
// favorites, tags, periods and receipt months as lib/marks.js exportMarks() fingerprints them (it hashes, which takes a
// promise); a browser holding some must give it: a backup never leaves them out silently. `notes`: with the user's
// notes on POs (1.55; the user can leave them out). `followups`: with their follow-ups of POs (1.66; the same). `page`: what
// the pages remember (lib/backup-settings.js pageOf). `access`: the access to the organization's settings, already encrypted
// (lib/backup-access.js sealAccess); it is never taken from `stored`, which holds it in clear.
export function buildBackup(stored, { appVersion = '', language = 'en', now = Date.now(), marks = null, notes = true, followups = true, page = null, access = null } = {}) {
  const holdsMarks = Object.keys(mapOf(stored[KEYS.periods])).length > 0 || Object.keys(receiptMonthsOf(stored[KEYS.receiptMonths]).pos).length > 0 || (() => {
    const m = marksOf(stored[KEYS.marks]);
    return m.tags.length > 0 || Object.keys(m.pos).length > 0 || m.pending.length > 0;
  })();
  if (holdsMarks && !marks) throw new Error('buildBackup: the marks section is missing');
  if (access && accessProblem(access)) throw new Error('buildBackup: the access to the settings is not encrypted');
  const history = arr(stored[KEYS.history]).filter((e) => isObj(e));
  const sent = sentDraftIds(stored);
  // As opened: a draft begun before 1.97 and not changed since keeps no date nobody chose.
  const drafts = Object.values(mapOf(stored[KEYS.drafts]))
    .filter((d) => isObj(d) && !sent.has(d.id) && !isEmptyDraft(d)).map((d) => settleDraftDate(d))
    .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
    .map((d) => {
      const copiedFrom = copiedFromOut(d.copiedFrom);
      return { id: d.id, createdAt: isoOf(d.createdAt), updatedAt: isoOf(d.updatedAt), ...(copiedFrom ? { copiedFrom } : {}), purchaseOrder: poOut(d, { company: true, date: true }) };
    });
  const sends = [...history, ...journalSends(stored, new Set(history.map((e) => e.draftId)))].map(sentOut);
  const recentValues = {};
  for (const [key, values] of Object.entries(mapOf(stored[KEYS.recent]))) {
    if (!RECENT_KEY.test(key)) continue;
    const refs = arr(values).map(refOut).filter((r) => r && r.code.trim().length <= MAX.code && !CONTROL.test(r.code)).slice(0, RECENT_KEPT);
    if (refs.length) recentValues[key] = refs;
  }
  const saved = stored[KEYS.settings]?.lang;
  const check = { skipped: 0 };
  const file = {
    format: FORMATS.backup,
    formatVersion: FORMAT_VERSION,
    exportedAt: isoOf(now),
    exportedWith: `PO Boost ${appVersion}`.trim(),
    templates: readable(arr(stored[KEYS.templates]).filter((x) => isObj(x)).map((tp) => templateOut(tp, { company: true, local: true })),
      (x, w) => readTemplate(x, w, now, { company: true }), 'templates', check),
    drafts: readable(drafts, (x, w) => readDraft(x, w, now), 'drafts', check),
    sentPurchaseOrders: readable(sends, (x, w) => readSent(x, w, now), 'sent', check),
    poMarks: marks || { hash: FINGERPRINT, salt: newSalt(), tags: [], items: [] },
    // The user's budget lines (1.93, Budgets): IDs, names, cost centers, amounts by fiscal year; and the POs linked to them by
    // hand. Backups before 1.93 have `budgetLines` and `budgetFile` instead: still read.
    ...(bookOf(stored[BOOK_KEYS.book]).lines.length ? { budgetBook: bookForFile(stored[BOOK_KEYS.book]) } : {}),
    ...(Object.keys(linksOf(stored[BOOK_KEYS.links]).pos).length ? { budgetLinks: linksForFile(stored[BOOK_KEYS.links]) } : {}),
    ...(notes && Object.keys(notesMapOf(stored[KEYS.poNotes])).length ? { poNotes: notesForFile(stored[KEYS.poNotes]) } : {}),
    ...(followups && Object.keys(followupsOf(stored[KEYS.followups])).length ? { poFollowups: followupsForFile(stored[KEYS.followups]) } : {}),
    ...(Object.keys(localOwnersOf(stored[KEYS.owners])).length ? { poOwners: ownersForFile(stored[KEYS.owners]) } : {}),
    ...(Object.keys(ratesMapOf(stored[KEYS.poRates])).length ? { dayRates: ratesForFile(stored[KEYS.poRates]) } : {}),
    ...(Object.keys(renewHiddenMapOf(stored[KEYS.renewHidden], todayIso(new Date(now)))).length ? { hiddenRenewals: renewalsForFile(stored[KEYS.renewHidden], now) } : {}),
    // The attributes the user added (1.97): their names, kinds and values. What POs hold is in Talentia.
    ...(ownAttributesOf(stored[KEYS.attributeDefs]).length ? { poAttributes: ownForFile(stored[KEYS.attributeDefs]) } : {}),
    recentValues,
    preferences: {
      language: LANGUAGES.has(saved) ? saved : LANGUAGES.has(language) ? language : 'en',
      ...(START_PAGES.includes(startPageId(stored[KEYS.settings]?.startPage)) ? { startPage: startPageId(stored[KEYS.settings].startPage) } : {}),
      ...interfaceOut(stored[KEYS.settings]),
    },
    ...choicesOut(stored, page),
    ...(access ? { settingsAccess: access } : {}),
  };
  return { file: importable(file, now), skipped: check.skipped };
}

// The interface, each part once chosen (PO Boost 1.16 and later): the view, the features turned off for the advanced view
// (with the view, or once one is off), the list preferences.
function interfaceOut(settings) {
  const s = mapOf(settings);
  const now = interfaceOf(s);
  return {
    ...(now.view ? { view: now.view } : {}),
    ...(now.view || now.featuresOff.length ? { featuresOff: now.featuresOff } : {}),
    ...(now.featuresOn.length ? { featuresOn: now.featuresOn } : {}),
    ...(typeof s.colleagues === 'boolean' ? { includeColleagues: s.colleagues } : {}),
    ...(typeof s.dense === 'boolean' ? { compactLists: s.dense } : {}),
    ...(now.columns ? { listColumns: now.columns } : {}),
    ...(now.createMode ? { createMode: now.createMode } : {}),
    ...(now.covering ? { covering: now.covering } : {}),
    ...(now.exportColumns ? { exportColumns: now.exportColumns } : {}),
    ...(now.role ? { role: now.role } : {}),
    ...(now.savedViews ? { savedViews: now.savedViews } : {}),
    ...(typeof s.technicalNotes === 'boolean' ? { technicalNotes: s.technicalNotes } : {}),
    ...(now.companies ? { companies: now.companies } : {}),
  };
}

// Templates to share, as { file, skipped }: without a company (a template uses the company of whoever uses it) and
// without what only this browser knows. `leaveOut`: { prices, references, note } (see poOut).
export function buildTemplatesFile(templates, { appVersion = '', now = Date.now(), leaveOut = {} } = {}) {
  const check = { skipped: 0 };
  const list = arr(templates).filter((x) => isObj(x)).map((tp) => templateOut(tp, { company: false, local: false, leaveOut }));
  const file = {
    format: FORMATS.templates,
    formatVersion: FORMAT_VERSION,
    exportedAt: isoOf(now),
    exportedWith: `PO Boost ${appVersion}`.trim(),
    templates: readable(list, (x, w) => readTemplate(x, w, now, { company: false }), 'templates', check),
  };
  return { file: importable(file, now), skipped: check.skipped };
}

// ---------------------------------------------------------------- reading a file

function readCode(v, where) {
  if (typeof v !== 'string') fail(where);
  const code = v.trim();
  if (!code || code.length > MAX.code || CONTROL.test(code)) fail(where);
  return code;
}

// A code from a file keeps no name: the form and the review show Talentia's.
function readRef(v, where) {
  if (v == null) return null;
  if (!isObj(v)) fail(where);
  const code = readCode(v.code, where);
  return { code, label: code };
}

function readText(v, max, where, { multiline = false } = {}) {
  if (v == null) return '';
  if (typeof v !== 'string' || v.length > max) fail(where);
  const text = v.replace(INVISIBLE, '');
  return multiline ? text : text.replace(/[\t\r\n]+/g, ' ');
}

function readName(v, where) {
  const name = readText(v, MAX.name, where).replace(/\s+/g, ' ').trim();
  if (!name) fail(where);
  return [...name].slice(0, NAME_LENGTH).join('').trim();
}

function readNumber(v, where) {
  if (v == null) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 1e12) fail(where);
  return v;
}

// A time as PO Boost writes it (ISO 8601) or as older exports did (milliseconds); never later than `now`.
function readDate(v, where, now) {
  if (v == null) return null;
  const ts = typeof v === 'number' ? v : typeof v === 'string' && ISO_TIME.test(v) ? Date.parse(v) : NaN;
  if (!Number.isFinite(ts) || ts < 0) fail(where);
  return Math.min(ts, now);
}

// Ids become keys of stored objects: plain names only, never one an object already has ("constructor"...).
function readId(v, where) {
  if (typeof v !== 'string' || !ID.test(v) || v in Object.prototype) fail(where);
  return v;
}

function readPoNumber(v, where) {
  if (v == null || v === '') return null;
  const s = Number.isInteger(v) ? String(v) : v;
  if (typeof s !== 'string' || !/^\d{1,12}$/.test(s)) fail(where);
  return s;
}

function readStatus(v, where) {
  if (v == null || v === '') return null;
  if (!(typeof v === 'string' || Number.isInteger(v)) || !STATUS.test(String(v))) fail(where);
  return String(v);
}

// The purchase order of a template, draft or send, with codes only. `date`: with its expected delivery date.
function readPo(po, where, { company = true, date = false } = {}) {
  if (!isObj(po) || !Array.isArray(po.lines) || po.lines.length < 1 || po.lines.length > LIMITS.maxLines) fail(where);
  const companyCode = company ? readText(po.company, 20, where).trim() : '';
  if (companyCode && !COMPANY.test(companyCode)) fail(where);
  const due = date ? po.expectedDeliveryDate : null;
  if (due != null && due !== '' && !(typeof due === 'string' && isValidIso(due))) fail(where);
  if (po.linesSplit != null && !SPLITS.includes(po.linesSplit)) fail(where);
  const budgetYear = (v) => {
    if (v == null || v === '') return null;
    if (!BUDGET_YEAR.test(String(v)) || !(typeof v === 'string' || Number.isInteger(v))) fail(where);
    return String(v);
  };
  return {
    company: companyCode,
    supplier: readRef(po.supplier, where),
    description: readText(po.description, MAX.text, where),
    department: readRef(po.department, where),
    nature: readRef(po.nature, where),
    realizationDate: due || '',
    headerNote: readText(po.headerNote, MAX.note, where, { multiline: true }),
    linesSplit: po.linesSplit ?? null,
    lines: po.lines.map((l) => {
      if (!isObj(l)) fail(where);
      return {
        category: readRef(l.category, where), subcategory: readRef(l.subcategory, where), item: readRef(l.item, where),
        budgetYear: budgetYear(l.budgetYear), reference: readText(l.externalReference, MAX.text, where).trim() || null,
        description: readText(l.description, MAX.text, where), quantity: readNumber(l.quantity, where),
        unit: readRef(l.unit, where), unitPrice: readNumber(l.unitPrice, where),
      };
    }),
  };
}

function draftOf(po, { id, createdAt, updatedAt = createdAt, copiedFrom = null }) {
  return {
    id, createdAt, updatedAt, copiedFrom,
    company: po.company, supplier: po.supplier, description: po.description, department: po.department, nature: po.nature,
    realizationDate: po.realizationDate || '', headerNote: po.headerNote, linesSplit: po.linesSplit, lines: po.lines,
  };
}

// Where a draft was copied from (its banner): left out when unreadable, as it only informs.
function readCopiedFrom(v) {
  if (!isObj(v) || !COPIED_KINDS.has(v.kind)) return null;
  const label = typeof v.label === 'string' ? v.label.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim().slice(0, 120) : '';
  const tr = v.truncated;
  const truncated = isObj(tr) && Number.isInteger(tr.total) && Number.isInteger(tr.kept) && tr.total > 0 && tr.total <= 10000
    && tr.kept >= 0 && tr.kept <= LIMITS.maxLines ? { total: tr.total, kept: tr.kept } : null;
  return { kind: v.kind, label, ...renewalOut(v), ...(v.headerOnly === true ? { headerOnly: true } : {}), ...(v.asRead === true ? { asRead: true } : {}), ...(v.chosen === true ? { chosen: true } : {}), ...(truncated ? { truncated } : {}) };
}

function readTemplate(x, where, now, { company }) {
  if (!isObj(x)) fail(where);
  const name = readName(x.name, where);
  const createdAt = readDate(x.createdAt, where, now) ?? now;
  const importedAt = readDate(x.importedAt, where, now);
  const po = readPo(x.purchaseOrder, where, { company });
  return { name, createdAt, importedAt, draft: draftOf(po, { id: 'd_template', createdAt }) };
}

// `before`: from a backup of PO Boost before 1.97, whose drafts started with their creation day as their date.
function readDraft(x, where, now, { before = false } = {}) {
  if (!isObj(x)) fail(where);
  const id = readId(x.id, where);
  const createdAt = readDate(x.createdAt, where, now) ?? now;
  const updatedAt = readDate(x.updatedAt, where, now) ?? createdAt;
  const draft = draftOf(readPo(x.purchaseOrder, where, { date: true }), { id, createdAt, updatedAt, copiedFrom: readCopiedFrom(x.copiedFrom) });
  return settleDraftDate(draft, { sent: !before });
}

// A purchase order sent with PO Boost.
function readSent(x, where, now) {
  if (!isObj(x)) fail(where);
  const id = readId(x.id, where);
  const draftId = readId(x.draftId, where);
  const poNumber = readPoNumber(x.poNumber, where);
  if (x.phase !== Phase.DONE && x.phase !== Phase.NEEDS_ATTENTION) fail(where);
  const phase = phaseOf(x.phase, poNumber);
  const reason = x.reason == null || x.reason === '' ? null : typeof x.reason === 'string' && REASON.test(x.reason) ? x.reason : fail(where);
  const sentAt = readDate(x.sentAt, where, now) ?? 0;
  const po = x.purchaseOrder;
  const draft = po == null ? null : draftOf(readPo(po, where, { date: true }), { id: draftId, createdAt: sentAt || now });
  let lastSeen = null;
  if (x.lastSeen != null) {
    const s = x.lastSeen;
    if (!isObj(s)) fail(where);
    lastSeen = {
      status: readStatus(s.status, where) ?? '', statusLabel: readText(s.statusLabel, MAX.label, where),
      amount: readNumber(s.amount, where) ?? 0, received: readNumber(s.received, where) ?? 0, at: readDate(s.at, where, now) ?? 0,
    };
  }
  const importedAt = readDate(x.importedAt, where, now);
  return {
    id, draftId, poNumber, sentAt, draft, fingerprint: draft ? fingerprint(draft) : '',
    amount: readNumber(x.amount, where), status: readStatus(x.status, where), statusLabel: readText(x.statusLabel, MAX.label, where),
    phase, reason: phase === Phase.DONE ? null : reason,
    ...(lastSeen ? { lastSeen } : {}), ...(importedAt ? { importedAt } : {}),
  };
}

function readRecent(v, where) {
  if (v == null) return {};
  if (!isObj(v)) fail(where);
  const entries = Object.entries(v);
  if (entries.length > MAX.recentKeys) fail(where);
  const out = {};
  for (const [key, values] of entries) {
    if (!RECENT_KEY.test(key) || !Array.isArray(values) || values.length > MAX.recentValues) fail(where);
    const refs = [];
    for (const r of values) {
      if (r == null) fail(where);
      const ref = readRef(r, where);
      if (!refs.some((x) => x.code === ref.code)) refs.push(ref);
    }
    if (refs.length) out[key] = refs.slice(0, RECENT_KEPT);
  }
  return out;
}

function readLanguage(prefs, where) {
  if (prefs == null) return null;
  if (!isObj(prefs)) fail(where);
  return LANGUAGES.has(prefs.language) ? prefs.language : null;
}

// The page PO Boost opens on, when the file says one it knows (backups of PO Boost 1.10 and later).
const readStartPage = (prefs) => (isObj(prefs) && START_PAGES.includes(startPageId(prefs.startPage)) ? startPageId(prefs.startPage) : null);

// The interface (backups of PO Boost 1.16 and later): { view, featuresOff, includeColleagues, compactLists, columns
// (1.25), createMode (1.26), covering (1.34), exportColumns (1.46), role (1.66), savedViews (1.66) }, each null
// when the file does not say it, or says what this PO Boost does not know (a newer one's view or feature); null for none.
function readInterface(prefs) {
  if (!isObj(prefs)) return null;
  const off = Array.isArray(prefs.featuresOff) && prefs.featuresOff.length <= 100 ? prefs.featuresOff : null;
  const on = Array.isArray(prefs.featuresOn) && prefs.featuresOn.length <= 100 ? OPT_INS.map((f) => f.id).filter((id) => prefs.featuresOn.includes(id)) : null;
  const out = {
    view: VIEWS.includes(prefs.view) ? prefs.view : null,
    featuresOff: off ? FEATURES.map((f) => f.id).filter((id) => off.includes(id)) : null,
    featuresOn: on?.length ? on : null,
    includeColleagues: typeof prefs.includeColleagues === 'boolean' ? prefs.includeColleagues : null,
    compactLists: typeof prefs.compactLists === 'boolean' ? prefs.compactLists : null,
    columns: columnsSetting(prefs.listColumns),
    createMode: CREATE_MODES.includes(prefs.createMode) ? prefs.createMode : null,
    covering: Array.isArray(prefs.covering) && prefs.covering.length <= 50 && coveringOf({ covering: prefs.covering }).length ? coveringOf({ covering: prefs.covering }) : null,
    exportColumns: exportColumnsSetting(prefs.exportColumns),
    role: roleSetting(prefs.role),
    savedViews: Array.isArray(prefs.savedViews) && prefs.savedViews.length <= 100 ? savedViewsSetting(prefs.savedViews) : null,
    technicalNotes: typeof prefs.technicalNotes === 'boolean' ? prefs.technicalNotes : null,
    companies: Array.isArray(prefs.companies) && prefs.companies.length <= 50 ? companiesSetting(prefs.companies) : null,
  };
  return Object.values(out).some((v) => v != null) ? out : null;
}

// The notes on POs a backup holds (1.55): [{ company, number, text, at }], one per PO.
function readNotes(v, now) {
  const out = [];
  const seen = new Set();
  list(v, 'notes', MAX_NOTES).forEach((x, i) => {
    const where = { part: 'notes', index: i + 1 };
    if (!isObj(x) || typeof x.company !== 'string') fail(where);
    const number = readPoNumber(x.number, where);
    const key = poKey(x.company, number);
    if (!number || !isPoKey(key) || typeof x.text !== 'string' || x.text.length > MAX_NOTE) fail(where);
    const text = notesMapOf({ [key]: { text: x.text } })[key]?.text || '';
    if (!text || seen.has(key)) return;
    seen.add(key);
    out.push({ company: x.company, number, text, at: readDate(x.at, where, now) ?? now });
  });
  return out;
}

// Those rows read back, one per PO: { key: entry } as the store keeps them.
function readRows(v, part, max, now, entryOf) {
  const out = {};
  list(v, part, max).forEach((x, i) => {
    const where = { part, index: i + 1 };
    if (!isObj(x) || typeof x.company !== 'string') fail(where);
    const number = readPoNumber(x.number, where);
    const key = poKey(x.company, number);
    if (!number || !isPoKey(key)) fail(where);
    const entry = entryOf(x);
    if (!entry) fail(where);
    if (!own(out, key)) out[key] = { ...entry, at: readDate(x.at, where, now) ?? now };
  });
  return out;
}
const readRates = (v, now) => readRows(v, 'rates', MAX_RATES, now, (x) => (validRate(x.rate) === x.rate ? { r: x.rate } : null));
// A postponement passed since is left out.
const readRenewals = (v, now) => renewHiddenMapOf(readRows(v, 'renewals', MAX_RENEW_HIDDEN, now, (x) => (
  isValidIso(x.periodEnd) && (x.until == null || isValidIso(x.until)) ? { end: x.periodEnd, until: x.until ?? null } : null)), todayIso(new Date(now)));

function list(v, part, max) {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > max) fail({ part });
  return v;
}

const about = (v) => (typeof v === 'string' ? v.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim().slice(0, 60) : '');

// Whether a file's drafts started with a date nobody chose: saved by PO Boost before 1.97, or by an unknown version.
function datedAtCreation(exportedWith) {
  const [, major, minor] = /(\d+)\.(\d+)/.exec(exportedWith) || [];
  return !major || Number(major) < 1 || (Number(major) === 1 && Number(minor) < 97);
}

function readCurrent(file, now) {
  const backup = isBackupFormat(file.format);
  const head = {
    kind: backup ? 'backup' : 'templates',
    exportedAt: readDate(file.exportedAt, { part: 'file' }, now),
    exportedWith: about(file.exportedWith),
    templates: list(file.templates, 'templates', MAX.templates).map((x, i) => readTemplate(x, { part: 'templates', index: i + 1 }, now, { company: backup })),
  };
  if (!backup) return { ...head, drafts: [], sent: [], marks: null, budgets: [], budgetFile: null, budgetBook: [], budgetLinks: {}, notes: [], followups: [], owners: [], attributes: [], recent: {}, language: null, startPage: null, interface: null, rates: {}, renewals: {}, choices: null, access: null };
  return {
    ...head,
    drafts: list(file.drafts, 'drafts', MAX.drafts).map((x, i) => readDraft(x, { part: 'drafts', index: i + 1 }, now, { before: datedAtCreation(head.exportedWith) })),
    sent: list(file.sentPurchaseOrders, 'sent', MAX.sent).map((x, i) => readSent(x, { part: 'sent', index: i + 1 }, now)),
    marks: readMarksSection(file.poMarks, { fail, readDate: (v, where) => readDate(v, where, now) }),
    budgets: readBudgetLines(file.budgetLines, { fail }),
    budgetFile: readBudgetFileBackup(file.budgetFile, { fail }),
    budgetBook: readBook(file.budgetBook, { fail }),
    budgetLinks: readLinks(file.budgetLinks, { fail }),
    notes: readNotes(file.poNotes, now),
    followups: readFollowups(file.poFollowups, { fail, readDate: (v, where) => readDate(v, where, now) }),
    owners: readOwnersSection(file.poOwners, { fail, readDate: (v, where) => readDate(v, where, now) }),
    attributes: readOwnSection(file.poAttributes, { fail }),
    recent: readRecent(file.recentValues, { part: 'recent' }),
    language: readLanguage(file.preferences, { part: 'preferences' }),
    startPage: readStartPage(file.preferences),
    interface: readInterface(file.preferences),
    rates: readRates(file.dayRates, now),
    renewals: readRenewals(file.hiddenRenewals, now),
    choices: readChoices(file),
    // Still encrypted, with its own code: checked and opened by lib/backup-access.js. One that cannot be opened never makes
    // the rest of the backup unreadable.
    access: file.settingsAccess ?? null,
  };
}

// Reads a PO Boost file as a whole, or throws an ImportError: { kind: 'backup' | 'templates', exportedAt, exportedWith,
// templates, drafts, sent, marks, recent, rates, renewals, choices, access, language, startPage, interface } (`marks`: { tags, items } with fingerprints,
// or null).
// A backup is read only once taken out of its protected file (`unlocked`: lib/protect.js unprotectBackup opened it):
// one saved without a password, or by PO Boost 1.0 to 1.10 (EARLIER_FORMATS.app for 1.0 to 1.5), is never imported.
export function readExport(file, { now = Date.now(), unlocked = false } = {}) {
  if (!isObj(file)) throw new ImportError('not_po_boost');
  if (isBackupFormat(file.format) && file.protected != null) throw new ImportError('locked');
  if ((isBackupFormat(file.format) && !unlocked) || (file.app === EARLIER_FORMATS.app && isObj(file.data))) throw new ImportError('unprotected');
  if (isBackupFormat(file.format) || isTemplatesFormat(file.format)) {
    if (!Number.isInteger(file.formatVersion) || file.formatVersion < 1) throw new ImportError('not_po_boost');
    if (file.formatVersion > FORMAT_VERSION) throw new ImportError('newer', { version: file.formatVersion });
    return readCurrent(file, now);
  }
  throw new ImportError('not_po_boost');
}

// ---------------------------------------------------------------- import plan

const nameKey = (name) => normalizeText(name);

// Two templates send the same purchase order whatever their names, companies or dates.
export const templateSignature = (draft) => draftSignature({ ...draft, company: '', realizationDate: '' });

function uniqueName(name, taken) {
  if (!taken.has(nameKey(name))) return name;
  for (let n = 2; n < 1000; n += 1) {
    const suffix = ` (${n})`;
    const candidate = `${[...name].slice(0, NAME_LENGTH - suffix.length).join('').trimEnd()}${suffix}`;
    if (!taken.has(nameKey(candidate))) return candidate;
  }
  return name;
}

// Drafts that must never come back: sent, or with a send that may have reached Talentia.
function sentDraftIds(stored, extra = []) {
  const ids = new Set(extra);
  for (const e of arr(stored[KEYS.history])) if (isObj(e) && e.draftId) ids.add(e.draftId);
  for (const [id, j] of Object.entries(mapOf(stored[KEYS.journals]))) if (isObj(j) && UNSAFE_TO_RESEND.has(j.phase)) ids.add(id);
  return ids;
}

// Each template of the file: 'new' (added under `finalName`, numbered when a template has its name), 'present' (one
// with the same content is here, as `presentAs`) or 'repeat' (twice in the file).
function planTemplates(fileTemplates, current) {
  const present = new Map();
  for (const x of current) if (isObj(x.draft)) present.set(templateSignature(x.draft), strOf(x.name));
  const taken = new Set(current.map((x) => nameKey(x.name)));
  const inFile = new Set();
  return fileTemplates.map((tpl, i) => {
    const sig = templateSignature(tpl.draft);
    const item = {
      key: String(i), name: tpl.name, template: tpl, supplier: tpl.draft.supplier?.code || '',
      lines: tpl.draft.lines.length, total: draftTotal(tpl.draft),
    };
    if (present.has(sig)) return { ...item, status: 'present', presentAs: present.get(sig) };
    if (inFile.has(sig)) return { ...item, status: 'repeat' };
    inFile.add(sig);
    const finalName = uniqueName(tpl.name, taken);
    taken.add(nameKey(finalName));
    return { ...item, status: 'new', finalName };
  });
}

// The budget lines and links a file adds (`data` null: none): { lines, links } as read, and how many are new, completed,
// already here, or beyond what is kept.
function planBudgets(data, current, now) {
  const { fyStart } = financeOf(current[KEYS.settings]);
  const fy = fiscalYear(todayIso(new Date(now)), fyStart).first;
  const own = data?.budgetBook || [];
  const have = new Set(own.map((l) => idKey(l.id)));
  const older = data ? linesFromOld({ lines: data.budgets, file: data.budgetFile, fy }).filter((l) => !have.has(idKey(l.id))) : [];
  const lines = [...own, ...older];
  const links = data?.budgetLinks || {};
  const a = addMissingLines(current[BOOK_KEYS.book], lines, now);
  const b = addMissingLinks(current[BOOK_KEYS.links], links, now);
  return { lines, links, added: a.added, filled: a.filled, present: a.present, full: a.full, linksAdded: b.added, linksPresent: b.present, any: a.added + a.filled + b.added > 0 };
}

const sameName = (a, b) => foldValue(nameIn(a, 'en')) === foldValue(nameIn(b, 'en'));

// What importing `file` would add to this browser (`current`: store.getAll()), for the import dialog to show.
// `scope`: 'all' (Settings) or 'templates' (the Templates page takes the templates of any PO Boost file).
// `language`: the one PO Boost shows now. `unlocked`: `file` is the backup a protected file held (see readExport). `page`: what
// the pages remember here (lib/backup-settings.js pageOf). `fresh`: PO Boost is being set up in this browser.
export function planImport(file, current = {}, { scope = 'all', language = null, now = Date.now(), unlocked = false, page = null, fresh = false } = {}) {
  const data = readExport(file, { now, unlocked });
  const plan = {
    kind: data.kind, scope, exportedAt: data.exportedAt, exportedWith: data.exportedWith,
    inFile: {
      templates: data.templates.length, drafts: data.drafts.length, sent: data.sent.length,
      marks: data.marks ? data.marks.items.length + data.marks.tags.length : 0,
      budgets: data.budgetBook.length + data.budgets.length + (data.budgetFile ? data.budgetFile.lines.length : 0) + Object.keys(data.budgetLinks).length,
      notes: data.notes.length,
      followups: data.followups.length,
      owners: data.owners.length,
      rates: Object.keys(data.rates).length,
      renewals: Object.keys(data.renewals).length,
      attributes: data.attributes.length,
      recent: Object.values(data.recent).reduce((n, v) => n + v.length, 0),
    },
    templates: planTemplates(data.templates, arr(current[KEYS.templates]).filter((x) => isObj(x))),
    drafts: { add: [], present: 0, sent: 0 },
    sent: { add: [], present: 0, kept: 0 },
    // Favorites, tags and periods by fingerprint (not for the Templates page). `matches` (aligned with `items`): the PO of
    // Talentia's lists each one is, set by the caller (lib/marks.js matchFingerprints, which hashes); the others are
    // matched once Talentia shows them.
    marks: scope !== 'templates' && data.marks && (data.marks.items.length || data.marks.tags.length)
      ? { tags: data.marks.tags, items: data.marks.items, matches: [] } : null,
    // Budget lines (1.93): those of an ID this browser does not have, and what its own lack (a name, a year's amount); then the
    // POs linked by hand that are not here. An older backup's lines and file are read as lines.
    budgets: scope !== 'templates' ? planBudgets(data, current, now) : planBudgets(null, current, now),
    // Notes on POs (1.55): those of a PO with no note here are added; a note here is never replaced (`differ`: the file's
    // says something else, kept as it is here).
    notes: { add: [], present: 0, differ: 0 },
    // Follow-ups of POs (1.66): the same, those of a PO with none here added.
    followups: { add: [], present: 0 },
    // Owners kept in this browser (1.66): those of a PO without one here are added; one here is never replaced.
    owners: { add: [], present: 0, differ: 0 },
    // Day rates and renewals not to suggest (1.96): the same as the notes on POs.
    rates: { add: {}, count: 0, present: 0, differ: 0 },
    renewals: { add: {}, count: 0, present: 0, differ: 0 },
    // The other settings and what the pages remember (1.96, lib/backup-settings.js planChoices).
    choices: null,
    // The access to the organization's settings, still encrypted (1.96); null for none.
    access: null,
    // Attributes the user added (1.97): those not here, by key and name, are added; one here is never replaced.
    attributes: { add: [], present: 0 },
    recent: { add: {}, count: 0 },
    // The language the backup was made in, already the one shown here but not chosen yet: written with the rest.
    languageHere: null,
    language: null,
    startPage: null,
    interface: null,
    sentDraftIds: data.sent.map((e) => e.draftId),
  };
  if (scope === 'templates') return plan;

  const sent = sentDraftIds(current, plan.sentDraftIds);
  const drafts = mapOf(current[KEYS.drafts]);
  const seen = new Set();
  for (const d of data.drafts) {
    if (seen.has(d.id) || isEmptyDraft(d)) continue;
    seen.add(d.id);
    if (own(drafts, d.id)) plan.drafts.present += 1;
    else if (sent.has(d.id)) plan.drafts.sent += 1;
    else plan.drafts.add.push(d);
  }

  const history = arr(current[KEYS.history]).filter((e) => isObj(e));
  const ids = new Set(history.map((e) => e.id));
  const draftIds = new Set(history.map((e) => e.draftId));
  for (const e of data.sent) {
    if (ids.has(e.id) || draftIds.has(e.draftId)) {
      plan.sent.present += 1;
      continue;
    }
    ids.add(e.id);
    draftIds.add(e.draftId);
    plan.sent.add.push(e);
  }
  // Nothing in this browser makes room for the file's: what does not fit is left out (and said).
  plan.sent.kept = Math.min(plan.sent.add.length, Math.max(0, HISTORY_LIMIT - history.length));

  const notesHere = notesMapOf(current[KEYS.poNotes]);
  for (const n of data.notes) {
    const here = notesHere[poKey(n.company, n.number)];
    if (!here) plan.notes.add.push(n);
    else if (here.text === n.text) plan.notes.present += 1;
    else plan.notes.differ += 1;
  }

  const followupsHere = followupsOf(current[KEYS.followups]);
  for (const f of data.followups) {
    if (followupsHere[poKey(f.company, f.number)]) plan.followups.present += 1;
    else plan.followups.add.push(f);
  }

  const ownersHere = localOwnersOf(current[KEYS.owners]);
  for (const o of data.owners) {
    const here = ownersHere[poKey(o.company, o.number)];
    if (!here) plan.owners.add.push(o);
    else if (here.login.toLowerCase() === o.owner.login.toLowerCase()) plan.owners.present += 1;
    else plan.owners.differ += 1;
  }

  for (const [part, here, entry] of [['rates', ratesMapOf(current[KEYS.poRates]), (e) => e.r], ['renewals', renewHiddenMapOf(current[KEYS.renewHidden], todayIso(new Date(now))), (e) => `${e.end} ${e.until}`]]) {
    for (const [key, e] of Object.entries(data[part])) {
      if (!own(here, key)) {
        plan[part].add[key] = e;
        plan[part].count += 1;
      } else plan[part][entry(here[key]) === entry(e) ? 'present' : 'differ'] += 1;
    }
  }
  const choices = planChoices(data.choices, current, page);
  // Ticked unless it replaces something chosen here.
  if (choices) plan.choices = { ...choices, suggested: !choices.replaces };
  plan.access = data.access;
  const attributesHere = ownAttributesOf(current[KEYS.attributeDefs]);
  for (const d of data.attributes) {
    if (attributesHere.some((x) => x.key === d.key || sameName(x, d))) plan.attributes.present += 1;
    else plan.attributes.add.push(d);
  }

  const recent = mapOf(current[KEYS.recent]);
  for (const [key, values] of Object.entries(data.recent)) {
    const have = arr(own(recent, key) ? recent[key] : []);
    const codes = new Set(have.map((v) => v?.code));
    const fresh = values.filter((v) => !codes.has(v.code)).slice(0, Math.max(0, RECENT_KEPT - have.length));
    if (fresh.length) {
      plan.recent.add[key] = fresh;
      plan.recent.count += fresh.length;
    }
  }

  // The language of the setup's first screen is all a new browser may hold: the backup's is ticked over it.
  const settingsHere = mapOf(current[KEYS.settings]);
  if (data.language && data.language !== language) plan.language = { value: data.language, suggested: current[KEYS.settings] === undefined || (fresh && Object.keys(settingsHere).every((k) => k === 'lang')) };
  else if (data.language && settingsHere.lang == null) plan.languageHere = data.language;
  // Offered when it differs; ticked only when this browser never chose one.
  if (data.startPage && data.startPage !== startPageOf(current[KEYS.settings])) {
    plan.startPage = { value: data.startPage, suggested: !START_PAGES.includes(current[KEYS.settings]?.startPage) };
  }
  // The interface, what the file says over what is here: offered when that differs; ticked only when this browser never
  // chose a view.
  if (data.interface) {
    const here = interfaceOf(mapOf(current[KEYS.settings]));
    const file = { savedViews: data.interface.savedViews, covering: data.interface.covering };
    const taken = Object.fromEntries(Object.entries(here).map(([k, v]) => [k, data.interface[k] ?? v]));
    const { value, adds } = interfaceOver(here, taken, file);
    if (JSON.stringify(value) !== JSON.stringify(here) || adds.viewsLeft || adds.coveringLeft) {
      plan.interface = { value, suggested: here.view == null };
      plan.interfaceFile = file;
      plan.interfaceAdds = adds;
    }
  }
  return plan;
}

// A file's interface (`taken`) over this browser's (`here`): its saved views with another id and name are added to those
// here, up to the limit, and the colleagues covered for are both; the other choices are the file's.
function interfaceOver(here, taken, file) {
  const views = savedViewsOf(here.savedViews);
  const ids = new Set(views.map((v) => v.id));
  const names = new Set(views.map((v) => v.name.toLowerCase()));
  const fresh = savedViewsOf(file?.savedViews).filter((v) => !ids.has(v.id) && !names.has(v.name.toLowerCase()));
  const added = fresh.slice(0, Math.max(0, VIEW_LIMITS.views - views.length));
  const mine = coveringOf({ covering: here.covering });
  const theirs = coveringOf({ covering: file?.covering }).filter((c) => !mine.includes(c));
  const covering = [...mine, ...theirs].slice(0, MAX_COVERING);
  return {
    value: { ...taken, savedViews: views.length + added.length ? [...views, ...added] : null, covering: covering.length ? covering : null },
    adds: { views: added.length, viewsLeft: fresh.length - added.length, coveringLeft: mine.length + theirs.length - covering.length },
  };
}

// The values to write, from what this browser holds *now* (`current`, read under the store's locks, so that a change
// made meanwhile in another tab is kept), and what they add. `choice`: { templates: Set of plan keys, drafts, sent,
// marks, recent, rates, renewals, choices, language, startPage, interface } as the user ticked them.
export function applyImport(plan, choice, current, { now = Date.now(), newId = randomId } = {}) {
  const updates = {};
  // Favorites and tags: `marks` POs gained something, `marksLater` wait for Talentia to show their PO, `marksNoRoom` wait
  // for room (MARK_LIMITS.pos followed), `marksLeftOut` found no room at all, `tagsLeftOut` neither (MARK_LIMITS.tags).
  const added = {
    templates: [], drafts: 0, sent: 0, marks: 0, marksLater: 0, marksNoRoom: 0, marksLeftOut: 0, tags: 0, tagsLeftOut: 0,
    budgets: 0, budgetLinks: 0, notes: 0, followups: 0, owners: 0, attributes: 0, rates: 0, renewals: 0, choices: null, recent: 0, language: null, startPage: null, interface: null,
  };

  const chosen = plan.templates.filter((x) => x.status === 'new' && choice.templates?.has(x.key));
  if (chosen.length) {
    const cur = arr(current[KEYS.templates]);
    const sigs = new Set(cur.filter((x) => isObj(x?.draft)).map((x) => templateSignature(x.draft)));
    const taken = new Set(cur.map((x) => nameKey(x?.name)));
    const fresh = [];
    for (const x of chosen) {
      const sig = templateSignature(x.template.draft);
      if (sigs.has(sig)) continue;
      sigs.add(sig);
      const name = uniqueName(x.finalName, taken);
      taken.add(nameKey(name));
      const tpl = { id: newId('t'), name, createdAt: x.template.createdAt, importedAt: x.template.importedAt ?? now, draft: { ...structuredClone(x.template.draft), id: newId('d') } };
      fresh.push(tpl);
      added.templates.push(tpl.id);
    }
    if (fresh.length) updates[KEYS.templates] = [...fresh, ...cur];
  }
  // The Templates page takes the templates, whatever else the file holds and whatever `choice` says.
  if (plan.scope === 'templates') return { updates, added };

  if (choice.drafts && plan.drafts.add.length) {
    const cur = mapOf(current[KEYS.drafts]);
    const sent = sentDraftIds(current, plan.sentDraftIds);
    const fresh = plan.drafts.add.filter((d) => !own(cur, d.id) && !sent.has(d.id));
    if (fresh.length) {
      updates[KEYS.drafts] = { ...cur, ...Object.fromEntries(fresh.map((d) => [d.id, structuredClone(d)])) };
      added.drafts = fresh.length;
    }
  }

  if (choice.sent && plan.sent.add.length) {
    const cur = arr(current[KEYS.history]);
    const ids = new Set(cur.map((e) => e?.id));
    const draftIds = new Set(cur.map((e) => e?.draftId));
    const fresh = plan.sent.add.filter((e) => !ids.has(e.id) && !draftIds.has(e.draftId))
      .sort((a, b) => b.sentAt - a.sentAt)
      .slice(0, Math.max(0, HISTORY_LIMIT - cur.length))
      .map((e) => ({ ...structuredClone(e), importedAt: e.importedAt ?? now }));
    if (fresh.length) {
      updates[KEYS.history] = [...cur, ...fresh].sort((a, b) => (Number(b?.sentAt) || 0) - (Number(a?.sentAt) || 0));
      added.sent = fresh.length;
    }
  }

  if (choice.marks && plan.marks) {
    const cur = marksOf(current[KEYS.marks]);
    const { map, add, full: tagsFull } = mapTags(plan.marks.tags, cur.tags, { newId: () => newId('g') });
    const local = (ids) => ids.map((id) => map.get(id)).filter(Boolean);
    const found = [];
    const later = [];
    plan.marks.items.forEach((it, i) => {
      const entry = { salt: it.salt, ref: it.ref, fav: it.fav, tags: local(it.tags), ...(it.managed === true ? { managed: true } : {}), period: it.period, months: it.months || null, at: it.at || now };
      // Nothing left of it once its tags found no room.
      if (!(entry.fav || entry.tags.length || entry.managed || entry.period || entry.months)) {
        added.marksLeftOut += 1;
        return;
      }
      const hit = plan.marks.matches?.[i];
      if (hit) found.push({ ...entry, key: hit.key, desc: hit.desc });
      else later.push(entry);
    });
    const basePeriods = mapOf(current[KEYS.periods]);
    const baseMonths = current[KEYS.receiptMonths] ?? null;
    const merged = mergeMarks({ ...cur, tags: [...cur.tags, ...add] }, basePeriods, found, baseMonths);
    // Nothing is dropped quietly: a PO found but with no room to follow one more waits for room with the others, which
    // wait for Talentia to show their PO (one already waiting takes what the file adds); what fits nowhere is counted.
    const noRoom = addPending(merged.marks.pending, merged.full);
    const waiting = addPending(noRoom.pending, later);
    added.marksNoRoom = noRoom.added + noRoom.grown;
    added.marksLater = waiting.added + waiting.grown;
    added.marksLeftOut += noRoom.full.length + waiting.full.length;
    added.tagsLeftOut = tagsFull.length;
    if (merged.changed || added.marksNoRoom || added.marksLater || add.length) {
      updates[KEYS.marks] = { ...merged.marks, pending: waiting.pending };
      if (Object.keys(merged.periods).length !== Object.keys(basePeriods).length) updates[KEYS.periods] = merged.periods;
      if (JSON.stringify(merged.months) !== JSON.stringify(receiptMonthsOf(baseMonths))) updates[KEYS.receiptMonths] = merged.months;
      added.marks = merged.changed;
      added.tags = add.length;
    }
  }

  if (choice.budgets && plan.budgets?.any) {
    const lines = addMissingLines(current[BOOK_KEYS.book], plan.budgets.lines, now);
    const links = addMissingLinks(current[BOOK_KEYS.links], plan.budgets.links, now);
    if (lines.added || lines.filled) updates[BOOK_KEYS.book] = lines.book;
    if (links.added) updates[BOOK_KEYS.links] = links.links;
    added.budgets = lines.added + lines.filled;
    added.budgetLinks = links.added;
  }

  if (choice.notes && plan.notes?.add.length) {
    const cur = notesMapOf(current[KEYS.poNotes]);
    const next = { ...cur };
    for (const n of plan.notes.add) {
      const key = poKey(n.company, n.number);
      // Never one of this browser's pushed out for room (1.67.0): added while there is some.
      if (next[key] || Object.keys(next).length >= MAX_NOTES) continue;
      next[key] = { text: n.text, at: n.at };
      added.notes += 1;
    }
    if (added.notes) updates[KEYS.poNotes] = compactPoNotes(next);
  }

  if (choice.followups && plan.followups?.add.length) {
    const next = followupsOf(current[KEYS.followups]);
    for (const f of plan.followups.add) {
      const key = poKey(f.company, f.number);
      if (next[key] || Object.keys(next).length >= MAX_FOLLOWUPS) continue;
      next[key] = structuredClone(f.entry);
      added.followups += 1;
    }
    if (added.followups) updates[KEYS.followups] = compactFollowups(next);
  }

  if (choice.owners && plan.owners?.add.length) {
    const next = localOwnersOf(current[KEYS.owners]);
    for (const o of plan.owners.add) {
      const key = poKey(o.company, o.number);
      if (next[key] || Object.keys(next).length >= MAX_LOCAL_OWNERS) continue;
      next[key] = structuredClone(o.owner);
      added.owners += 1;
    }
    if (added.owners) updates[KEYS.owners] = next;
  }

  for (const [part, key, read, max] of [
    ['rates', KEYS.poRates, ratesMapOf, MAX_RATES],
    ['renewals', KEYS.renewHidden, (v) => renewHiddenMapOf(v, todayIso(new Date(now))), MAX_RENEW_HIDDEN],
  ]) {
    if (!choice[part] || !plan[part].count) continue;
    const next = read(current[key]);
    for (const [po, e] of Object.entries(plan[part].add)) {
      if (own(next, po) || Object.keys(next).length >= max) continue;
      next[po] = { ...e };
      added[part] += 1;
    }
    if (added[part]) updates[key] = next;
  }
  if (choice.attributes && plan.attributes?.add.length) {
    const next = ownAttributesOf(current[KEYS.attributeDefs]);
    for (const d of plan.attributes.add) {
      if (next.length >= ATTRIBUTE_LIMITS.own || next.some((x) => x.key === d.key || sameName(x, d))) continue;
      next.push(d);
      added.attributes += 1;
    }
    if (added.attributes) updates[KEYS.attributeDefs] = ownForFile(next);
  }

  if (choice.recent && plan.recent.count) {
    const cur = mapOf(current[KEYS.recent]);
    const next = { ...cur };
    for (const [key, values] of Object.entries(plan.recent.add)) {
      const have = arr(own(cur, key) ? cur[key] : []);
      const codes = new Set(have.map((v) => v?.code));
      const extra = values.filter((v) => !codes.has(v.code)).slice(0, Math.max(0, RECENT_KEPT - have.length));
      if (!extra.length) continue;
      next[key] = [...have, ...extra.map((v) => ({ ...v }))];
      added.recent += extra.length;
    }
    if (added.recent) updates[KEYS.recent] = next;
  }

  // Language and start page: one write of the settings, the others kept.
  const settingsNow = () => mapOf(updates[KEYS.settings] ?? current[KEYS.settings]);
  if (choice.language && plan.language) {
    const settings = settingsNow();
    if (settings.lang !== plan.language.value) {
      updates[KEYS.settings] = { ...settings, lang: plan.language.value };
      added.language = plan.language.value;
    }
  }
  if (choice.startPage && plan.startPage) {
    const settings = settingsNow();
    if (settings.startPage !== plan.startPage.value) {
      updates[KEYS.settings] = { ...settings, startPage: plan.startPage.value };
      added.startPage = plan.startPage.value;
    }
  }
  if (choice.interface && plan.interface) {
    const settings = settingsNow();
    // Against the settings as they are now: a view saved or deleted meanwhile stays so.
    const { value, adds } = interfaceOver(interfaceOf(settings), plan.interface.value, plan.interfaceFile);
    const next = withInterface(settings, value);
    if (JSON.stringify(interfaceOf(next)) !== JSON.stringify(interfaceOf(settings))) {
      updates[KEYS.settings] = next;
      added.interface = interfaceOf(next);
    }
    for (const [key, n] of Object.entries(adds)) if (n) added[key] = n;
  }
  if (choice.choices && plan.choices) {
    const settings = settingsNow();
    const next = withChoices(settings, plan.choices);
    if (JSON.stringify(next) !== JSON.stringify(settings)) updates[KEYS.settings] = next;
    const off = withServicesOff(current[OFF_KEY], plan.choices);
    if (off.length !== arr(current[OFF_KEY]).length) updates[OFF_KEY] = off;
    // `page`: for the page to keep (what it remembers is not in the store).
    added.choices = { page: plan.choices.page };
  }
  if (plan.languageHere && Object.keys(updates).length && settingsNow().lang == null) updates[KEYS.settings] = { ...settingsNow(), lang: plan.languageHere };

  return { updates, added };
}
