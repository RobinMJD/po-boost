// Purchase orders by stage (1.24): where each PO stands in its life, as the Purchase orders page groups them.
//   drafts    started in PO Boost, not sent yet (this browser)
//   approval  until the supplier has the PO: being entered in Talentia, VDoc's approval levels, refused, approved with
//             the supplier e-mail still to send, and sends PO Boost could not confirm
//   active    approved and with the supplier (or VDoc does not say whether the e-mail went): receipts happen here
//   closed    received in full or closed: Talentia's usual lists no longer show it (the ledger, lib/ledger.js, kept what
//             they said), its lists of POs received in full and closed POs do (1.52), or a send Talentia's lists do not show
//   all       every PO but drafts
// Pure: lib/lifecycle.js's view of a PO in, its stage and quick filters out. Texts are i18n keys.
import { ledgerOf, ledgerKey, ledgerValues } from './ledger.js';
import { inScope } from './companies.js';
import { isAttributeKey } from './attribute-defs.js';

export const STAGES = Object.freeze(['drafts', 'approval', 'active', 'closed', 'all']);
// Each stage's quick filters, in the order shown. 'renew' (To renew) is set by the page (ui/renew.js renewalsOf). Closed
// POs' (1.65): closedFiltersOf.
export const STAGE_FILTERS = Object.freeze({
  approval: Object.freeze(['you', 'waiting', 'email', 'entry', 'attention']),
  active: Object.freeze(['due', 'received', 'notRequired', 'blocked', 'later', 'renew']),
  closed: Object.freeze(['inFull', 'marked', 'final', 'auto', 'closedOut', 'notApproved']),
  all: Object.freeze(['inApproval', 'toReceive', 'inFull', 'marked', 'final', 'auto', 'closedOut']),
});

const APPROVAL_PHASES = new Set(['entry', 'attention', 'refused', 'approval', 'email', 'other']);
const ACTIVE_PHASES = new Set(['approved', 'receipt', 'partial']);

// The stage of a PO from its lifecycle (lib/lifecycle.js poLifecycle, or closedLife below). Sends Talentia's lists do
// not show (unlisted, or not compared yet) are closed: what PO Boost last saw of them says more.
export function stageOf(life) {
  if (!life) return 'approval';
  if (ACTIVE_PHASES.has(life.phase)) return 'active';
  if (APPROVAL_PHASES.has(life.phase)) return 'approval';
  return 'closed';
}

// The quick filters a PO is in.
export function filtersOf(life) {
  const out = new Set();
  if (!life) return out;
  const stage = stageOf(life);
  if (stage === 'approval') out.add('inApproval');
  // Not one received automatically by Talentia (1.78): nothing to receive by hand.
  if (stage === 'active' && !life.auto) out.add('toReceive');
  if (life.tone === 'you') out.add('you');
  if (life.phase === 'approval') out.add('waiting');
  if (life.phase === 'email') out.add('email');
  if (life.phase === 'entry') out.add('entry');
  if (['attention', 'refused', 'other'].includes(life.phase)) out.add('attention');
  if (['due', 'late', 'missing'].includes(life.month)) out.add('due');
  if (life.month === 'received') out.add('received');
  if (life.month === 'notRequired') out.add('notRequired');
  if (life.month === 'blocked') out.add('blocked');
  if (life.month === 'notStarted') out.add('later');
  // Received automatically by Talentia (1.78).
  if (life.auto) out.add('auto');
  return out;
}

// What the page's address asks for (`params`: URLSearchParams): ?stage=active&filter=due, and the addresses of earlier
// versions (?show=due, ?tab=local, #receipts). `fallback`: the stage when the address says none.
const LEGACY_SHOWS = Object.freeze({
  you: ['approval', 'you'], approval: ['approval', 'waiting'], entry: ['approval', 'entry'], attention: ['approval', 'attention'],
  receive: ['active', null], due: ['active', 'due'],
});
export function routeOf(params, fallback = 'active') {
  const get = (k) => (params && typeof params.get === 'function' ? params.get(k) : null);
  const stage = get('stage');
  if (STAGES.includes(stage)) {
    const filter = get('filter');
    return { stage, filter: STAGE_FILTERS[stage]?.includes(filter) ? filter : null };
  }
  const legacy = LEGACY_SHOWS[get('show')];
  if (legacy) return { stage: legacy[0], filter: legacy[1] };
  if (['local', 'drafts'].includes(get('tab'))) return { stage: 'drafts', filter: null };
  return { stage: STAGES.includes(fallback) ? fallback : 'active', filter: null };
}

// ---------------------------------------------------------------- closed POs

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const num = (v) => Number(v) || 0;

// How a PO Talentia's lists no longer show ended, as far as they said: 'beforeApproval' (it left them before approval:
// refused, withdrawn or deleted), 'closed' (marked closed with something left to receive), 'received' (received in full),
// 'marked' (1.72: Talentia marks it received, Réceptionné, status 3, with less received than ordered), 'final' (1.77.1:
// locked after its last receipt, Talentia's "Réception avec blocage": status 3 with isBloque, observed 2026-12-15; what was
// not received released from its budget, nothing more received nor cancelled), or 'left' (it left the receipts list partly
// received: received in full or closed, which the lists do not say).
// A PO Talentia lists among its POs received in full or closed (1.52, `listedAs`) is what that list says; one Talentia
// marks received (its list of POs received in full, or status 3) is received in full only when its amounts say so.
export function closedStateOf(e) {
  if (e?.listedAs === 'closed') return 'closed';
  if (receivingClosed(e)) return 'final';
  const full = num(e?.received) >= num(e?.amount) - RECEIVED_TOLERANCE;
  if (e?.listedAs === 'received') return full ? 'received' : 'marked';
  const status = String(e?.status ?? '');
  if (status === '0' || status === '8') return 'beforeApproval';
  if (e.closed && !full) return 'closed';
  if (full) return 'received';
  if (status === '3') return 'marked';
  return 'left';
}

// Locked after its last receipt (1.77.1): Talentia marks it received (status 3, or listed among the POs received) and
// blocked (isBloque), not closed. `e`: a ledger entry (`blocked`) or a list row (its raw isBloque).
export function receivingClosed(e) {
  const blocked = e?.blocked === true || e?.raw?.isBloque === true || e?.raw?.isBloque === 'true';
  const closed = e?.closed === true || e?.raw?.isSolde === true || e?.raw?.isSolde === 'true';
  return blocked && !closed && (String(e?.status ?? '') === '3' || e?.listedAs === 'received' || e?.source === 'received');
}
// What locking it released (1.77.1): what was ordered and not received, never below 0.
export const neverReceivedOf = (e) => Math.max(0, Math.round((num(e?.amount) - num(e?.received)) * 100) / 100);

// A closed PO's state in words' values (1.72: 'marked' says its share received; 1.77.1: `missing`, what locking it
// released, as `money(n)` writes it).
export const closedParams = (e, money = (n) => String(n)) => ({
  pct: markedReceived({ status: '3', amount: e?.amount, received: e?.received })?.pct ?? 0, missing: money(neverReceivedOf(e)),
});

// Received in full (1.72): what is received reaches what is ordered, within a cent; Talentia's status 3 alone does not
// say so.
export const RECEIVED_TOLERANCE = 0.01;
export const receivedInFull = (o) => num(o?.received) >= num(o?.amount) - RECEIVED_TOLERANCE;
// Talentia marks it received (status 3) with less received than ordered (1.72): its share received, in % (rounded, never
// 100), and what was not received.
export function markedReceived(o) {
  if (String(o?.status ?? '') !== '3' || o?.closed === true || o?.raw?.isSolde === true || o?.raw?.isSolde === 'true' || receivingClosed(o) || receivedInFull(o)) return null;
  const amount = num(o.amount);
  const received = num(o.received);
  return { pct: amount > 0 ? Math.min(99, Math.round((received / amount) * 100)) : 0, received, amount, missing: Math.round((amount - received) * 100) / 100 };
}

// The quick filters a closed PO is in (1.65; `life`: closedLife's).
export function closedFiltersOf(life) {
  const filter = { received: 'inFull', marked: 'marked', final: 'final', closed: 'closedOut', beforeApproval: 'notApproved' }[life?.state];
  return new Set([filter, life?.auto ? 'auto' : null].filter(Boolean));
}

const dayStart = (iso) => (iso ? new Date(`${iso}T00:00:00`).getTime() || 0 : 0);
// Since when a PO is closed, as far as the ledger says: when it left Talentia's lists, else (listed among the POs received
// in full or closed, 1.65) when Talentia closed it or received it last.
const closedAt = (e) => num(e.goneAt) || (e.listedAs ? dayStart(e.closedOn || e.lastReceipt) : 0);

// The POs of `company` Talentia's usual lists no longer show (the ledger keeps them), and those its lists of POs received
// in full and closed POs show (1.65), the latest gone first.
// Each one's time read once (1.79: tens of thousands of POs, a day parsed at each comparison took most of a page's draw).
export function closedEntries(stored, { company = '' } = {}) {
  return Object.values(ledgerOf(stored))
    .filter((e) => isMap(e) && (e.goneAt || e.listedAs) && e.number && inScope(company, e.company))
    .map((e) => ({ e, at: closedAt(e), n: String(e.number) }))
    .sort((a, b) => b.at - a.at || (b.n < a.n ? -1 : b.n > a.n ? 1 : 0))
    .map((x) => x.e);
}

export const closedKey = (e) => ledgerKey(e.company, e.number);

// A PO of Talentia's lists of POs received in full or closed (1.52, lib/talentia/service.js loadClosedOrders) as a ledger
// entry: what those lists say of it, which list (`listedAs`), and since when it is closed (`closedOn`, Talentia's
// dateSolde).
export function closedEntryOf(order) {
  return { ...ledgerValues(order), listedAs: order?.source === 'closed' ? 'closed' : 'received', goneAt: null };
}

// A ledger entry as a Talentia list row (lib/talentia/engde.js normalizeOrderRow's shape), for the screens that show
// POs; `ledger` keeps the entry, `goneAt` when it left the lists (listed among the POs received in full or closed, 1.65:
// the day Talentia closed it or received it last).
export function orderFromLedger(e) {
  return {
    id: '', number: String(e.number), description: e.description || '', date: e.date || '', realizationDate: e.realizationDate || '',
    company: e.company || '', supplierCode: e.supplierCode || '', supplierName: e.supplierName || '', department: e.department || '', nature: e.nature || '',
    headerNote: '', amount: num(e.amount), received: num(e.received), invoiced: num(e.invoiced), status: String(e.status ?? ''), statusLabel: '',
    level: '', createdBy: e.createdBy || '', requester: e.requester || '', createdAt: '', hasAttachments: false, mine: e.mine === true,
    raw: {
      fkAxe0: e.costCenter || '', fkAxe1: e.project || '', dateValidation: e.approvedOn || '', dateReception: e.lastReceipt || '',
      receptionBy: e.lastReceiptBy || '', isSolde: e.closed === true, isBloque: e.blocked === true, dateRealisation: e.realizationDate || '',
      ...(e.autoReceipt === true ? { isReceptionManuelle: 'false' } : {}),
    },
    ledger: e, goneAt: closedAt(e) || null,
  };
}

// The life of a closed PO, in lib/lifecycle.js's shape: every step done as far as the ledger says, its state, and since
// when Talentia's lists no longer show it.
export function closedLife(e) {
  const state = closedStateOf(e);
  const before = state === 'beforeApproval';
  const day = (iso) => (iso ? { ts: new Date(`${iso}T00:00:00`).getTime(), time: false } : null);
  const amount = num(e.amount);
  const received = num(e.received);
  const steps = [
    { id: 'created', status: 'done', at: day(e.date), po: String(e.number), poBoost: false },
    { id: 'submitted', status: String(e.status) === '0' ? 'unknown' : 'done' },
    { id: 'approval', status: before ? 'unknown' : 'done', at: day(e.approvedOn), levels: [] },
    { id: 'email', status: before ? 'unknown' : 'done' },
    // Left partly received: received in full or closed, which the lists do not say.
    { id: 'receipt', status: before || state === 'left' ? 'unknown' : state === 'marked' ? 'attention' : 'done', received, amount, closed: state === 'closed', marked: state === 'marked', final: state === 'final' },
  ];
  // Said by Talentia's list of POs received in full or closed (1.52): its last receipt, or when it was closed.
  const listed = e.listedAs === 'received' || e.listedAs === 'closed';
  const marked = state === 'marked' ? markedReceived({ status: '3', amount, received }) : null;
  const never = state === 'final' ? neverReceivedOf(e) : 0;
  const params = { when: num(e.goneAt), received, amount, last: e.lastReceipt || '', by: e.lastReceiptBy || '', closedOn: e.closedOn || '', pct: marked?.pct ?? 0, missing: marked?.missing ?? never };
  // Locked (1.77.1): said with what was released, when anything.
  const title = state === 'final' ? (never > 0.005 ? { key: 'lc.closed.final', params: { missing: never } } : { key: 'lc.closed.finalNone' })
    : { key: `lc.closed.${state}`, params: marked ? { pct: marked.pct } : undefined };
  return {
    phase: 'closed', state, tone: before || state === 'closed' || state === 'final' ? 'muted' : state === 'marked' ? 'warn' : 'ok', who: [], me: false, next: null, docId: null,
    // Received automatically by Talentia (1.78): said beside how it ended.
    auto: e.autoReceipt === true,
    title,
    note: !listed ? { key: 'lc.closed.since', params: { when: num(e.goneAt) } }
      : e.listedAs === 'closed' && e.closedOn ? { key: 'lc.closed.closedOn', params: { date: e.closedOn } }
        : e.lastReceipt ? { key: 'lc.closed.lastOn', params: { date: e.lastReceipt } } : null,
    hint: { key: listed ? `lc.closed.${state}Listed` : `lc.closed.${state}Hint`, params },
    steps, byId: Object.fromEntries(steps.map((s) => [s.id, s])),
  };
}

// ---------------------------------------------------------------- columns

// The columns each stage can show (in the order offered), those it shows until the user chooses (settings.columns), and
// those always shown: the PO, its description, and where it stands at that stage (its actions hang there).
// 'owner' (1.66): the PO's owner (lib/owner.js ownerOf), its requester when none is set. 'budgetLine' (1.93): the user's
// budget lines the PO is on, offered while they have some (offeredColumns).
const COMMON = ['company', 'currency', 'amountInCurrency', 'owner', 'supplierCode', 'createdBy', 'requester', 'department', 'costCenter', 'project', 'nature', 'budgetLine', 'manualReceipt'];
export const STAGE_COLUMNS = Object.freeze({
  approval: Object.freeze(['number', 'description', 'supplier', 'amount', 'date', 'approval', 'waiting', 'approver', 'realizationDate', ...COMMON]),
  active: Object.freeze(['number', 'description', 'supplier', 'amount', 'received', 'month', 'remaining', 'invoiced', 'lastReceipt', 'lastReceiptBy', 'date',
    'approvedOn', 'realizationDate', ...COMMON]),
  closed: Object.freeze(['number', 'description', 'supplier', 'amount', 'received', 'closed', 'invoiced', 'lastReceipt', 'lastReceiptBy', 'date', 'approvedOn', ...COMMON]),
  all: Object.freeze(['number', 'description', 'supplier', 'amount', 'date', 'status', 'received', 'remaining', 'invoiced', 'lastReceipt', 'lastReceiptBy',
    'approvedOn', 'realizationDate', ...COMMON]),
});
export const DEFAULT_COLUMNS = Object.freeze({
  approval: Object.freeze(['number', 'description', 'supplier', 'amount', 'date', 'approval']),
  active: Object.freeze(['number', 'description', 'supplier', 'amount', 'received', 'month']),
  closed: Object.freeze(['number', 'description', 'supplier', 'amount', 'received', 'closed']),
  all: Object.freeze(['number', 'description', 'supplier', 'amount', 'date', 'status']),
});
export const FIXED_COLUMNS = Object.freeze({
  approval: Object.freeze(['number', 'description', 'approval']), active: Object.freeze(['number', 'description', 'month']),
  closed: Object.freeze(['number', 'description', 'closed']), all: Object.freeze(['number', 'description', 'status']),
});
export const COLUMN_STAGES = Object.freeze(Object.keys(STAGE_COLUMNS));

// POs' attributes (1.97, lib/po-attributes.js): a column each, 'attr:<key>', on every stage. Those known now are offered, in
// their order (set as they change, ui/attributes-state.js); one kept in the settings, a view or a backup whose attribute is
// not known here stays kept, and shows again once it is.
const ATTRIBUTE_COLUMN = 'attr:';
export const attributeColumn = (key) => `${ATTRIBUTE_COLUMN}${key}`;
export const attributeOfColumn = (id) => (typeof id === 'string' && id.startsWith(ATTRIBUTE_COLUMN) && isAttributeKey(id.slice(ATTRIBUTE_COLUMN.length)) ? id.slice(ATTRIBUTE_COLUMN.length) : null);
let attributeColumns = [];
let attributeKinds = new Map();
export const showAttributeColumns = (defs) => {
  attributeColumns = (defs || []).map((d) => attributeColumn(d.key));
  attributeKinds = new Map((defs || []).map((d) => [attributeColumn(d.key), d.kind]));
};
export const attributeKindOf = (id) => attributeKinds.get(id) || null;
export const stageHas = (stage, id) => !!STAGE_COLUMNS[stage]?.includes(id) || (!!STAGE_COLUMNS[stage] && attributeOfColumn(id) != null);

// A stage's columns as chosen: known ones only, once each, the PO and its description first, where it stands always
// there (appended when missing).
function cleanColumns(stage, ids) {
  const out = [...new Set((Array.isArray(ids) ? ids : []).filter((id) => stageHas(stage, id)))].filter((id) => id !== 'number' && id !== 'description');
  for (const id of FIXED_COLUMNS[stage].slice(2)) if (!out.includes(id)) out.push(id);
  return ['number', 'description', ...out];
}

// Whether the lists hold several companies (1.71): their default columns then show each PO's company, after its
// description (set as the companies listed change, app.js).
let severalCompanies = false;
export const showCompanyColumn = (on) => { severalCompanies = !!on; };

// Whether the user has budget lines (1.93, ui/budgets-state.js): the lists then offer the PO's. A column or an export kept
// with it stays as chosen, and shows again with them.
let budgetColumn = false;
export const showBudgetColumn = (on) => { budgetColumn = !!on; };
const offered = (id) => (attributeOfColumn(id) ? attributeColumns.includes(id) : id !== 'budgetLine' || budgetColumn);
export const offeredColumns = (stage) => [...STAGE_COLUMNS[stage].filter(offered), ...attributeColumns];

// The columns stage `stage` shows (settings.columns, else its default ones: with the company while several are listed).
export function columnsOf(settings, stage) {
  const saved = settings?.columns?.[stage];
  if (Array.isArray(saved)) return cleanColumns(stage, saved).filter(offered);
  const ids = [...DEFAULT_COLUMNS[stage]];
  if (severalCompanies) ids.splice(2, 0, 'company');
  return ids;
}

// settings.columns as it can be kept or carried by a backup: only the stages chosen, each cleaned; null for none.
export function columnsSetting(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out = {};
  for (const stage of COLUMN_STAGES) {
    if (Array.isArray(value[stage]) && value[stage].length <= 60) out[stage] = cleanColumns(stage, value[stage].filter((id) => typeof id === 'string'));
  }
  return Object.keys(out).length ? out : null;
}

// Settings with stage `stage` showing `ids` (null: back to its default ones).
export function withColumns(settings, stage, ids) {
  const base = settings && typeof settings === 'object' ? settings : {};
  const columns = { ...(columnsSetting(base.columns) || {}) };
  if (ids) columns[stage] = cleanColumns(stage, ids);
  else delete columns[stage];
  const next = { ...base };
  if (Object.keys(columns).length) next.columns = columns;
  else delete next.columns;
  return next;
}

// ---------------------------------------------------------------- export columns

// What an export of a stage holds (1.46): the columns the list shows ('shown'), or columns of the user's choice
// ('chosen'): any the stage offers, in any order, at least one, the PO and its description included only when ticked.
// Kept per stage with the last choice (settings.exportColumns: { [stage]: { ids, use } }), in backups with the interface.
const cleanExportIds = (stage, ids) => [...new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === 'string' && stageHas(stage, id)))];

// settings.exportColumns as it can be kept or carried by a backup: only the stages with columns chosen, cleaned; null for
// none.
export function exportColumnsSetting(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out = {};
  for (const stage of COLUMN_STAGES) {
    const v = value[stage];
    if (!v || typeof v !== 'object' || Array.isArray(v) || !Array.isArray(v.ids) || v.ids.length > 60) continue;
    const ids = cleanExportIds(stage, v.ids);
    if (ids.length) out[stage] = { ids, use: v.use === 'chosen' ? 'chosen' : 'shown' };
  }
  return Object.keys(out).length ? out : null;
}

// What an export of stage `stage` holds: { ids: the columns chosen (null until chosen), use: 'shown' | 'chosen' }.
export function exportColumnsOf(settings, stage) {
  const saved = exportColumnsSetting(settings?.exportColumns)?.[stage];
  return saved ? { ids: [...saved.ids], use: saved.use } : { ids: null, use: 'shown' };
}

// Settings with stage `stage` exporting `use`, its chosen columns `ids` (none: forgotten, and the columns shown used).
export function withExportColumns(settings, stage, { ids, use }) {
  const base = settings && typeof settings === 'object' ? settings : {};
  const all = { ...(exportColumnsSetting(base.exportColumns) || {}) };
  const kept = cleanExportIds(stage, ids);
  if (kept.length) all[stage] = { ids: kept, use: use === 'chosen' ? 'chosen' : 'shown' };
  else delete all[stage];
  const next = { ...base };
  if (Object.keys(all).length) next.exportColumns = all;
  else delete next.exportColumns;
  return next;
}
