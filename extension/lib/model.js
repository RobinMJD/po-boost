// PO Boost domain model and validation. Pure functions (unit-tested in Node).
import { basisOf } from './continuation.js';
import { lineTotalCents, isValidIso, daysBetween, todayIso, decimalsOf } from './format.js';

export const LIMITS = Object.freeze({
  description: 50,
  headerNote: 1024,
  lineDescription: 50,
  reference: 50,
  maxQuantity: 999999.999,
  maxUnitPrice: 99999999.99,
  maxFutureDays: 5 * 366,
  maxLines: 20,
});

// The expected delivery date starts empty, however the PO starts (1.97): only the user sets it.
export function newDraft(defaults = {}) {
  const now = Date.now();
  return {
    id: 'd_' + Math.random().toString(36).slice(2, 10) + now.toString(36),
    createdAt: now,
    updatedAt: now,
    copiedFrom: null,
    company: defaults.company || '',
    supplier: null,
    description: '',
    department: null,
    nature: null,
    realizationDate: '',
    dateOwn: true,
    headerNote: '',
    linesSplit: null,
    lines: [newLine()],
  };
}

// Before 1.97 a draft started with its creation day as its expected delivery date, chosen or not. Such a draft loses that
// day once, for the user to choose; `dateOwn` then says any date it holds is theirs, that day included. `sent`: the draft
// was sent, or may have been: its date stays as sent.
export function settleDraftDate(draft, { sent = false } = {}) {
  if (!draft || draft.dateOwn) return draft;
  const created = new Date(draft.createdAt);
  const old = !sent && draft.realizationDate && draft.createdAt && !Number.isNaN(created.getTime()) && draft.realizationDate === todayIso(created);
  return { ...draft, ...(old ? { realizationDate: '' } : {}), dateOwn: true };
}

export function isEmptyDraft(d) {
  if (!d) return true;
  const emptyLine = (l) => !l.category && !l.subcategory && !l.item && !l.unit && !(l.description || '').trim() && l.quantity == null && l.unitPrice == null
    && !ownReference(l);
  return !d.supplier && !(d.description || '').trim() && !d.department && !d.nature && !(d.headerNote || '').trim()
    && (d.lines || []).every(emptyLine);
}

// Whether nobody set anything in a draft (1.100): only what PO Boost gives a new one. Stricter than an empty draft, which
// may hold a date the user chose. Its company tells nothing: PO Boost fills it in, and the draft does not say who did.
const GIVEN = ['id', 'createdAt', 'updatedAt', 'company', 'dateOwn'];
const isSet = (v) => v != null && v !== false && String(v).trim() !== '';
export function isUntouchedDraft(d) {
  if (!d) return true;
  const { lines = [], ...head } = settleDraftDate(d);
  return !Object.entries(head).some(([k, v]) => !GIVEN.includes(k) && isSet(v))
    && lines.length < 2 && !lines.some((l) => Object.values(l || {}).some(isSet));
}

// The drafts listed and counted (1.99), the same on Home, in Purchase orders > Drafts and in the search box: the one
// being filled in included, latest first. Sent ones are left out: those in the history (an unknown result is to check
// there) or whose send finished. One whose send was cut short, with no record in the history, stays.
export function openDrafts(drafts, history, journals) {
  const sent = new Set((Array.isArray(history) ? history : []).map((e) => e?.draftId));
  return Object.values(drafts && typeof drafts === 'object' ? drafts : {})
    .filter((d) => d && !isEmptyDraft(d) && !sent.has(d.id) && journals?.[d.id]?.phase !== 'done')
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export function newLine() {
  return { category: null, subcategory: null, item: null, budgetYear: null, reference: null, description: '', quantity: null, unit: null, unitPrice: null };
}

// ---------------------------------------------------------------- external reference
// A line's external reference (Talentia "Référence externe", 50 characters) is printed on the PO at the top of the line,
// so the supplier sees it, and accounting reads it. It is the line's name (`line.reference`: the user's own, or null for
// the automatic one, the item's name), after the line's budget year ("2026 - …") when the PO's lines are one per budget
// year. A PO with several lines says why (`draft.linesSplit`):
//   'year'      one line per budget year (a purchase spread over several fiscal years): each line has its `budgetYear`;
//   'resource'  several resources or items, possibly the same year: no year; each line is best named apart.

export const SPLITS = Object.freeze(['year', 'resource']);
const YEAR = /^20\d\d$/;
export const currentYear = (now = new Date()) => String(now.getFullYear());

// At most `max` characters (UTF-16, as Talentia counts), never half of one, without a space left at the end.
function clip(text, max = LIMITS.reference) {
  let out = '';
  for (const ch of text) {
    if (out.length + ch.length > max) break;
    out += ch;
  }
  return out.trim();
}

// The user's own name for the line (trimmed), or null when it takes the item's name.
export const ownReference = (line) => (typeof line?.reference === 'string' && line.reference.trim() ? line.reference.trim() : null);

// Whether the PO's lines are one per budget year (only meaningful with more than one line).
export const splitByYear = (draft) => (draft?.lines?.length || 0) > 1 && draft?.linesSplit === 'year';

// "2026 - " for a line of a PO split by budget year, else ''.
export const referencePrefix = (line, draft) => (splitByYear(draft) && YEAR.test(String(line?.budgetYear ?? '')) ? `${line.budgetYear} - ` : '');

// How long the line's own name may be, once its prefix is counted.
export const nameRoom = (line, draft) => LIMITS.reference - referencePrefix(line, draft).length;

// The line's external reference: its prefix, then its own name or the item's (`label`: the item's name as known).
export function lineReference(line, draft, label = line?.item?.label || line?.item?.code) {
  const name = ownReference(line) ?? String(label ?? '').trim();
  return name ? clip(referencePrefix(line, draft) + name) : '';
}

// What to send: as lineReference(), with the name Talentia itself put in from the item (`automatic`; the item's name
// when it put none).
export function referenceToSend(line, draft, automatic = '') {
  return lineReference(line, draft, String(automatic ?? '').trim() || line?.item?.label || line?.item?.code);
}

// Budget years for lines that have none: the first one this year, each next one the year after the line above.
export function withBudgetYears(lines, year = currentYear()) {
  let prev = null;
  return lines.map((l) => {
    const own = YEAR.test(String(l.budgetYear ?? '')) ? String(l.budgetYear) : null;
    const budgetYear = own || (prev ? String(Math.min(Number(prev) + 1, 2099)) : year);
    prev = budgetYear;
    return own ? l : { ...l, budgetYear };
  });
}

// Budget years copied into a new PO keep their spread but start no earlier than this year (an old template's
// 2026 - 2027 becomes 2027 - 2028 in 2027).
function shiftedYears(lines, year = currentYear()) {
  const first = lines.map((l) => String(l.budgetYear ?? '')).find((y) => YEAR.test(y));
  const shift = first && first < year ? Number(year) - Number(first) : 0;
  return lines.map((l) => (YEAR.test(String(l.budgetYear ?? '')) ? String(Math.min(Number(l.budgetYear) + shift, 2099)) : null));
}

// A fresh draft built from a previous one (template, sent PO or Talentia PO). Made from a PO (`copiedFrom.from`: its
// company and number, 1.70), it keeps what that PO's key attributes were (`basis`, lib/continuation.js): its review asks
// whether the new PO continues it, to link them (lib/po-links.js).
export function cloneAsNewDraft(source, { copiedFrom = null } = {}) {
  const base = newDraft({ company: source.company });
  return {
    ...base,
    copiedFrom: copiedFrom?.from ? { ...copiedFrom, basis: copiedFrom.basis || basisOf(source) } : copiedFrom,
    supplier: source.supplier ? { ...source.supplier } : null,
    description: source.description || '',
    department: source.department ? { ...source.department } : null,
    nature: source.nature ? { ...source.nature } : null,
    headerNote: source.headerNote || '',
    linesSplit: SPLITS.includes(source.linesSplit) ? source.linesSplit : null,
    lines: copiedLines(source),
  };
}

function copiedLines(source) {
  const lines = (source.lines && source.lines.length ? source.lines : [newLine()]).slice(0, LIMITS.maxLines);
  const years = shiftedYears(lines);
  return lines.map((l, i) => ({
    category: l.category ? { ...l.category } : null,
    subcategory: l.subcategory ? { ...l.subcategory } : null,
    item: l.item ? { ...l.item } : null,
    budgetYear: years[i],
    reference: ownReference(l),
    description: l.description || '',
    quantity: l.quantity ?? null,
    unit: l.unit ? { ...l.unit } : null,
    unitPrice: l.unitPrice ?? null,
  }));
}

// A PO Talentia no longer lists, as PO Boost last read it (lib/stages.js orderFromLedger): without its Talentia id its
// lines can't be read, and nothing can be linked to it.
export const unlistedOrder = (order) => !!order?.ledger && !order.id;
export const keptEnough = (order) => !!(order?.company && order.supplierCode && order.description);
export function keptHeader(order) {
  const code = (v, label) => (v ? { code: v, label: label || v } : null);
  return {
    company: order.company || '', supplier: code(order.supplierCode, order.supplierName), description: order.description || '',
    department: code(order.department), nature: code(order.nature), headerNote: '', lines: [], lineCount: null, headerOnly: true, asRead: true,
  };
}
// What to copy a PO from: Talentia's page of it, or what PO Boost kept of one Talentia no longer lists.
export const readSource = async (service, order) => (unlistedOrder(order) ? keptHeader(order) : service.orderDetails(order));

// Where a draft copied from a Talentia PO came from, and what could not be copied (shown on the draft).
export function copiedFromOrder(order, details) {
  return {
    kind: 'talentia', label: `PO ${order.number}`,
    ...(unlistedOrder(order) ? {} : { from: { company: String(order.company || details.company || ''), number: String(order.number) } }),
    ...(details.headerOnly ? { headerOnly: true } : {}),
    ...(details.asRead ? { asRead: true } : {}),
    ...(details.truncated ? { truncated: { total: details.lineCount, kept: details.lines.length } } : {}),
  };
}

export const blockingIssues = (issues) => issues.filter((i) => i.severity !== 'warning');

export function draftTotal(draft) {
  return (draft?.lines || []).reduce((sum, l) => sum + lineTotalCents(l.quantity, l.unitPrice), 0) / 100;
}

const hasCode = (v) => !!(v && typeof v.code === 'string' && v.code.trim());

// Returns [{ field, code, params, severity }] – `code` is an i18n key. Warnings do not block sending.
// `always`: a warning shown at once, before the field is touched (guidance for naming the lines).
export function validateDraft(draft, { today = todayIso() } = {}) {
  const issues = [];
  const add = (field, code, params, severity = 'error', extra = {}) => issues.push({ field, code, params, severity, ...extra });
  if (!draft) return [{ field: 'draft', code: 'v.missingDraft' }];
  if (!draft.company) add('company', 'v.required');
  if (!hasCode(draft.supplier)) add('supplier', 'v.pickFromList');
  const desc = (draft.description || '').trim();
  if (!desc) add('description', 'v.required');
  else if (desc.length > LIMITS.description) add('description', 'v.tooLong', { max: LIMITS.description });
  if (!hasCode(draft.department)) add('department', 'v.pickFromList');
  if (!hasCode(draft.nature)) add('nature', 'v.pickFromList');
  if (!draft.realizationDate) add('realizationDate', 'v.dateChoose');
  else if (!isValidIso(draft.realizationDate)) add('realizationDate', 'v.date');
  else {
    if (daysBetween(today, draft.realizationDate) < 0) add('realizationDate', 'v.inPast', undefined, 'warning');
    if (daysBetween(today, draft.realizationDate) > LIMITS.maxFutureDays) add('realizationDate', 'v.tooFar');
  }
  if ((draft.headerNote || '').length > LIMITS.headerNote) add('headerNote', 'v.tooLong', { max: LIMITS.headerNote });

  const lines = draft.lines || [];
  if (!lines.length) add('lines', 'v.oneLine');
  if (lines.length > LIMITS.maxLines) add('lines', 'v.tooManyLines', { max: LIMITS.maxLines });
  // Several lines: the creator says why, which decides how they are named.
  if (lines.length > 1 && !SPLITS.includes(draft.linesSplit)) add('linesSplit', 'v.chooseSplit');
  lines.forEach((l, i) => {
    const p = (f) => `lines.${i}.${f}`;
    if (!hasCode(l.category)) add(p('category'), 'v.pickFromList');
    if (!hasCode(l.subcategory)) add(p('subcategory'), 'v.pickFromList');
    if (!hasCode(l.item)) add(p('item'), 'v.pickFromList');
    if (splitByYear(draft) && !YEAR.test(String(l.budgetYear ?? ''))) add(p('budgetYear'), 'v.pickFromList');
    const ref = ownReference(l);
    if (ref && ref.length > nameRoom(l, draft)) add(p('reference'), 'v.tooLong', { max: nameRoom(l, draft) });
    else if (ref && splitByYear(draft) && /^\d{4}\s*-/.test(ref)) add(p('reference'), 'v.yearTwice', undefined, 'warning', { always: true });
    const ld = (l.description || '').trim();
    if (!ld) add(p('description'), 'v.required');
    else if (ld.length > LIMITS.lineDescription) add(p('description'), 'v.tooLong', { max: LIMITS.lineDescription });
    const q = l.quantity;
    if (q == null || !Number.isFinite(q)) add(p('quantity'), 'v.number');
    else if (q <= 0) add(p('quantity'), 'v.positive');
    else if (q > LIMITS.maxQuantity) add(p('quantity'), 'v.tooBig');
    else if (decimalsOf(q) > 3) add(p('quantity'), 'v.decimals', { max: 3 });
    if (!hasCode(l.unit)) add(p('unit'), 'v.pickFromList');
    const u = l.unitPrice;
    if (u == null || !Number.isFinite(u)) add(p('unitPrice'), 'v.number');
    else if (u <= 0) add(p('unitPrice'), 'v.positive');
    else if (u > LIMITS.maxUnitPrice) add(p('unitPrice'), 'v.tooBig');
    else if (decimalsOf(u) > 2) add(p('unitPrice'), 'v.decimals', { max: 2 });
    // Talentia refuses a line amount of 0 ("Le montant est obligatoire"), after the header would exist.
    if (!issues.some((x) => x.field === p('quantity') || x.field === p('unitPrice')) && lineTotalCents(q, u) < 1) add(p('unitPrice'), 'v.lineZero');
  });
  // Two lines printed the same on the PO: neither the supplier nor accounting could tell them apart.
  if (lines.length > 1 && SPLITS.includes(draft.linesSplit)) {
    const first = new Map();
    lines.forEach((l, i) => {
      const ref = lineReference(l, draft).toLocaleLowerCase('fr');
      if (!ref) return;
      if (!first.has(ref)) first.set(ref, i);
      else if (!issues.some((x) => x.field === `lines.${i}.reference`)) add(`lines.${i}.reference`, 'v.sameReference', { n: first.get(ref) + 1 }, 'warning', { always: true });
    });
  }
  return issues;
}

export function normalizeText(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

// Everything the user entered; two drafts with the same signature send the same PO. A line's own external reference
// only when it has one (the automatic one follows from the rest; signatures of earlier versions stay the same).
export function draftSignature(d) {
  const byYear = splitByYear(d);
  const lines = (d?.lines || []).map((l) => [l.category?.code, l.subcategory?.code, l.item?.code, (l.description || '').trim(), l.quantity, l.unit?.code, l.unitPrice,
    ...(ownReference(l) ? [ownReference(l)] : []), ...(byYear && l.budgetYear ? [`budget ${l.budgetYear}`] : [])]);
  return JSON.stringify([d?.company, d?.supplier?.code, (d?.description || '').trim(), d?.department?.code, d?.nature?.code,
    d?.realizationDate, (d?.headerNote || ''), ...((d?.lines?.length || 0) > 1 && SPLITS.includes(d?.linesSplit) ? [`split ${d.linesSplit}`] : []), ...lines]);
}

// Identity of "the same purchase" for duplicate detection.
export function fingerprint(draft) {
  return [
    draft.company,
    draft.supplier?.code,
    draft.department?.code,
    normalizeText(draft.description),
    draftTotal(draft).toFixed(2),
  ].join('|');
}

// Possible duplicates among Talentia POs and POs sent from PO Boost.
export function findPossibleDuplicates(draft, { orders = [], history = [], today = todayIso(), windowDays = 120 } = {}) {
  const desc = normalizeText(draft.description);
  const total = draftTotal(draft);
  const supplier = draft.supplier?.code;
  const recent = (iso) => !iso || !isValidIso(iso.slice(0, 10)) || daysBetween(iso.slice(0, 10), today) <= windowDays;
  const out = [];
  const seen = new Set();
  for (const o of orders) {
    const sameDesc = desc && normalizeText(o.description) === desc;
    const sameSupplierAmount = supplier && o.supplierCode === supplier && Math.abs((o.amount || 0) - total) < 0.005;
    if ((sameDesc || sameSupplierAmount) && recent(o.date)) {
      out.push({
        source: 'talentia', number: o.number, description: o.description, supplier: o.supplierName || o.supplierCode, amount: o.amount,
        date: o.date, status: o.statusLabel, reason: sameDesc ? 'description' : 'supplierAmount', by: o.mine === false ? (o.createdBy || o.requester || '') : '',
      });
      if (o.number) seen.add(String(o.number));
    }
  }
  const fp = fingerprint(draft);
  for (const h of history) {
    if (h.poNumber && seen.has(String(h.poNumber))) continue;
    if (h.fingerprint !== fp) continue;
    // The day it was sent here, not in UTC (1.64.1: one sent before 2:00 in Paris was dated the day before).
    const sent = new Date(h.sentAt);
    const date = Number.isNaN(sent.getTime()) ? '' : todayIso(sent);
    if (recent(date)) {
      out.push({ source: 'po-boost', number: h.poNumber || null, description: h.draft?.description, supplier: h.draft?.supplier?.label, amount: h.amount, date, status: h.statusLabel || h.phase, reason: 'sameDraft' });
    }
  }
  return out;
}
