// The snapshot for a companion service (1.69, docs/companion.md): the POs of the companion's scope, their lines, receipts
// and (when the settings ask for them) invoices, in days only, as one JSON document the user saves and gives to the
// companion. Never an amount in euros, never a person's name: each document holds only the fields its list allows
// (SNAPSHOT_FIELDS), checked again before the file is made (snapshotProblems). Read from Talentia one PO at a time,
// through the reads a PO's page uses (lib/talentia/service.js orderLines, orderHistory).
import { isoDay } from './days.js';
import { poKey } from './po-key.js';
import { inCompanionScope } from './org-config.js';
import { effectiveOf } from './org-defaults.js';
import { validationDate, validationDayOf, receiptDueDay, yearEndDayOf, fyLastMonth } from './receipt-months.js';
import { waitQuiet } from './po-lines-export.js';
import { lineBasis, isDayBasis, receivedFromAmount, poDays, receiptLineSplits, round4 } from './companion-days.js';
import { autoReceived } from './auto-receipt.js';

export const SNAPSHOT_SCHEMA = 'companion.snapshot';
export const SNAPSHOT_VERSION = 1;
// 1.2 (PO Boost 1.70): 1.1 and each PO's linked POs (`links`, `linksSetBy`, `linksSetOn`).
// 1.3 (PO Boost 1.79): 1.2 and each PO's `autoReceipt` (true exactly when Talentia's `isReceptionManuelle` is false: the
// PO is received by Talentia when invoiced). The file export is always 1.3; sent live, 1.3 only to a service whose
// manifest lists "autoReceipt" (lib/service-protocol.js takesAutoReceipt), else 1.2 as before.
export const EXPORT_SCHEMAS = Object.freeze(['1.2', '1.3']);
export const EXPORT_SCHEMA = '1.3';
export const LIVE_FALLBACK_SCHEMA = '1.2';
// What a companion accepts at most (docs/companion.md).
export const SNAPSHOT_LIMITS = Object.freeze({ bytes: 2 * 1024 * 1024, items: 5000 });

// The only fields each document may hold.
export const SNAPSHOT_FIELDS = Object.freeze({
  pos: Object.freeze(['poNumber', 'company', 'id', 'label', 'poDate', 'supplierCode', 'supplierName', 'costCentre', 'nature', 'status', 'blocked', 'closed',
    'closingDate', 'requesterLogin', 'creatorLogin', 'creationDate', 'latestReceiptDate', 'latestReceiptBy', 'lineCount', 'dayBasis', 'daysOrdered',
    'daysReceived', 'ownerLogin', 'ownerSetBy', 'ownerSetOn', 'ownerVerified', 'links', 'linksSetBy', 'linksSetOn']),
  lines: Object.freeze(['poNumber', 'company', 'lineId', 'article', 'label', 'unit', 'basis', 'isDays', 'quantity', 'quantityReceived', 'quantityLeft',
    'receivedFromAmount', 'realisationDate']),
  receipts: Object.freeze(['poNumber', 'company', 'receiptNo', 'date', 'month', 'monthLocked', 'days', 'daysStatus', 'author']),
  receiptLines: Object.freeze(['company', 'poNumber', 'receiptNo', 'date', 'lineId', 'days', 'confidence']),
  invoices: Object.freeze(['poNumber', 'company', 'invoiceNo', 'date', 'month', 'days', 'daysStatus']),
});
// A PO's fields in export schema `schema`: 1.3 adds `autoReceipt` (last).
export const posFieldsOf = (schema) => (schema === '1.3' ? [...SNAPSHOT_FIELDS.pos, 'autoReceipt'] : SNAPSHOT_FIELDS.pos);
// A PO's linked POs (1.2): each { po, company, relation, verified, pending }, nothing else.
export const LINK_FIELDS = Object.freeze(['po', 'company', 'relation', 'verified', 'pending']);
const ENVELOPE = Object.freeze(['schema', 'version', 'exportSchema', 'extractedAt', 'talentiaUser', 'scope', 'pos', 'lines', 'receipts', 'receiptLines', 'invoices']);

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const yes = (v) => v === true || v === 'true';
const textOrNull = (v) => {
  const s = String(v ?? '').trim();
  return s || null;
};
const dayOrNull = (v) => isoDay(v) || null;
const pick = (fields, values) => Object.fromEntries(fields.map((f) => [f, values[f] === undefined ? null : values[f]]));

// Whether month `ym`'s receipts are closed on `today`: after finance's validation day the month after (Settings →
// Receipts), or, for the fiscal year's last month, after its earlier due day.
export function monthLocked(ym, today, settings = {}) {
  if (!/^\d{4}-\d{2}$/.test(String(ym || ''))) return false;
  const fyStart = effectiveOf(settings, 'fyStart');
  const yearEndDay = yearEndDayOf(settings);
  const last = Number(ym.slice(5, 7)) === fyLastMonth(fyStart) && yearEndDay > 0
    ? receiptDueDay(ym, { fyStart, yearEndDay }) : validationDate(ym, validationDayOf(settings));
  return String(today) > last;
}

// A PO's owner as its signed Talentia text says it (lib/owner.js): `owners` the owners' map (ctx.owners), `lastRead(order)`
// what the latest read of its texts found (lib/talentia/owners.js). Verified: PO Boost wrote that text; false: an owner
// text whose signature does not match; null: no owner text known. An owner kept in this browser only is not sent.
export function ownerTag(order, { owners = {}, lastRead = () => null } = {}) {
  const rec = owners?.[poKey(order?.company, order?.number)];
  if (rec?.login && rec.source === 'talentia' && rec.verified !== false) {
    return { ownerLogin: rec.login, ownerSetBy: rec.by?.login || null, ownerSetOn: rec.on || null, ownerVerified: true };
  }
  const texts = lastRead(order)?.texts || [];
  const hand = texts.find((x) => !x.verified && x.owner?.login);
  if (hand && !texts.some((x) => x.verified)) return { ownerLogin: hand.owner.login, ownerSetBy: hand.by?.login || null, ownerSetOn: hand.on || null, ownerVerified: false };
  return { ownerLogin: null, ownerSetBy: null, ownerSetOn: null, ownerVerified: null };
}

// One PO's part of the snapshot. `order`: as Talentia's lists give it; `lines`: its view's (lineOfRow), or null when not
// read; `history`: its receipts and invoices (lib/order-history.js historyOf), or null; `owner`: ownerTag's.
// `links`: its linked POs (lib/po-links.js linksForSnapshot: { links, setBy, setOn }), or null.
export function snapshotOfPo({ order, lines = null, history = null, owner = null, links = null, today, settings = {}, invoices = false, schema = EXPORT_SCHEMA }) {
  const company = String(order.company || '');
  const poNumber = String(order.number);
  const raw = order.raw || {};
  const list = Array.isArray(lines) ? lines : [];
  const days = poDays(list);
  const receiptsRead = history?.receipts || [];
  const lastDay = dayOrNull(raw.dateReception);
  const receipts = receiptsRead.map((r) => {
    const { days: d, status } = days.toDays(r.amount);
    const month = r.day.slice(0, 7);
    const sameDay = receiptsRead.filter((x) => x.day === r.day).length === 1;
    return pick(SNAPSHOT_FIELDS.receipts, {
      poNumber, company, receiptNo: String(r.n), date: r.day, month, monthLocked: monthLocked(month, today, settings), days: d, daysStatus: status,
      author: r.day === lastDay && sameDay ? textOrNull(raw.receptionBy) : null,
    });
  });
  const known = receipts.length && receipts.every((r) => r.days != null);
  const daysReceived = receipts.length ? (known ? round4(receipts.reduce((s, r) => s + r.days, 0)) : null) : (days.dayLines.length && history ? 0 : null);
  const po = pick(posFieldsOf(schema), {
    poNumber, company, id: textOrNull(order.id), label: String(order.description || ''), poDate: dayOrNull(order.date), supplierCode: textOrNull(order.supplierCode),
    supplierName: textOrNull(order.supplierName), costCentre: textOrNull(order.department), nature: textOrNull(order.nature), status: textOrNull(order.status),
    blocked: yes(raw.isBloque), closed: yes(raw.isSolde), closingDate: dayOrNull(raw.dateSolde), requesterLogin: textOrNull(order.requester),
    creatorLogin: textOrNull(order.createdBy), creationDate: dayOrNull(order.createdAt), latestReceiptDate: lastDay, latestReceiptBy: textOrNull(raw.receptionBy),
    lineCount: lines ? list.length : null, dayBasis: lines ? days.basis : null, daysOrdered: lines ? days.ordered : null, daysReceived: lines ? daysReceived : null,
    ...(owner || { ownerLogin: null, ownerSetBy: null, ownerSetOn: null, ownerVerified: null }),
    links: (links?.links || []).map((l) => ({ po: String(l.po), company: String(l.company), relation: l.relation, verified: l.verified ?? null, pending: l.pending === true })),
    linksSetBy: links?.setBy || null, linksSetOn: links?.setOn || null,
    // 1.3: received by Talentia when invoiced (left out of 1.2: pick keeps its fields only).
    autoReceipt: autoReceived(order),
  });
  const lineRows = list.map((l) => {
    const basis = lineBasis(l);
    return pick(SNAPSHOT_FIELDS.lines, {
      poNumber, company, lineId: String(l.id), article: textOrNull(l.item), label: String(l.description || ''), unit: textOrNull(l.unit), basis, isDays: isDayBasis(basis),
      quantity: round4(num(l.quantity)), quantityReceived: round4(num(l.receivedQuantity)), quantityLeft: round4(num(l.quantity) - num(l.receivedQuantity)),
      receivedFromAmount: receivedFromAmount(l), realisationDate: dayOrNull(l.realizationDate),
    });
  });
  const receiptLines = lines && history ? receiptLineSplits(receiptsRead, list, { consistent: history.consistent !== false })
    .map((x) => pick(SNAPSHOT_FIELDS.receiptLines, { company, poNumber, ...x })) : [];
  // An invoice matched to several receipts is listed under each (Talentia's Révision): one, its amounts added.
  const byNumber = new Map();
  for (const inv of invoices ? history?.invoices || [] : []) {
    const key = `${inv.number}|${inv.piece}`;
    const kept = byNumber.get(key);
    if (kept) kept.amount += num(inv.amount);
    else byNumber.set(key, { number: inv.number, day: inv.day, amount: num(inv.amount) });
  }
  const invoiceRows = [...byNumber.values()].map((inv) => {
    const { days: d, status } = days.toDays(inv.amount);
    return pick(SNAPSHOT_FIELDS.invoices, { poNumber, company, invoiceNo: inv.number, date: inv.day, month: inv.day.slice(0, 7), days: d, daysStatus: status });
  });
  return { po, lines: lineRows, receipts, receiptLines, invoices: invoiceRows };
}

// The POs a snapshot covers among `orders` (Talentia's lists as read, each once): those of the companion's scope.
export function scopedOrders(orders, companion) {
  const seen = new Set();
  return (Array.isArray(orders) ? orders : []).filter((o) => {
    const key = poKey(o?.company, o?.number);
    if (!o?.number || seen.has(key) || !inCompanionScope(companion, o.company, o.supplierCode)) return false;
    seen.add(key);
    return true;
  });
}

// An export's companies (1.76.2): those of the companion's scope, else (none listed: all) every company Talentia offers
// the user (`choices`), else those PO Boost lists (`listed`). Never what a page shows.
export function exportCompanies(companion, { choices = [], listed = [] } = {}) {
  const codes = (list) => [...new Set((Array.isArray(list) ? list : []).map((c) => String((c && typeof c === 'object' ? c.code : c) ?? '').trim()).filter(Boolean))];
  const scope = codes(companion?.scope?.companies);
  if (scope.length) return scope;
  const offered = codes(choices);
  return offered.length ? offered : codes(listed);
}

// The POs an export reads (1.76.2): every PO of its scope Talentia's lists hold (`read`, exportLists'), whoever raised
// it, whatever page or view the user has open; for a company whose lists could not all be read (`failed`), also those
// PO Boost holds for it (`held`). Each PO once.
export function exportOrders({ read = [], failed = [], held = [], companion }) {
  const partial = new Set(failed.map((f) => String(f.company)));
  return scopedOrders([...read, ...held.filter((o) => partial.has(String(o?.company ?? '')))], companion);
}

// What an export will take (1.76.2), said before it starts: its POs, their suppliers, and about how many minutes at
// `pace` (ms per PO read: the last export's, else PACE_MS).
export const PACE_MS = 4000;
export function exportEstimate(orders, pace = PACE_MS) {
  const list = Array.isArray(orders) ? orders : [];
  const ms = Number.isFinite(pace) && pace > 0 ? Math.min(pace, 120e3) : PACE_MS;
  return {
    pos: list.length,
    suppliers: new Set(list.map((o) => String(o?.supplierCode ?? ''))).size,
    minutes: list.length ? Math.max(1, Math.ceil((list.length * ms) / 60e3)) : 0,
  };
}

// The document: `parts` (snapshotOfPo's), `scope` the companion's.
export function snapshotDocument({ parts, scope, talentiaUser = '', extractedAt = new Date().toISOString(), invoices = false, schema = EXPORT_SCHEMA }) {
  const all = (k) => parts.flatMap((p) => p[k]);
  return {
    schema: SNAPSHOT_SCHEMA, version: SNAPSHOT_VERSION, exportSchema: schema, extractedAt, talentiaUser: String(talentiaUser || ''),
    scope: { companies: [...(scope?.companies || [])], suppliers: [...(scope?.suppliers || [])] },
    pos: parts.map((p) => p.po), lines: all('lines'), receipts: all('receipts'), receiptLines: all('receiptLines'),
    ...(invoices ? { invoices: all('invoices') } : {}),
  };
}

// How many items a document holds (POs, lines, receipts, receipt lines, invoices).
export const snapshotItems = (doc) => ['pos', 'lines', 'receipts', 'receiptLines', 'invoices'].reduce((n, k) => n + (doc?.[k]?.length || 0), 0);

// What is wrong with `doc` as a snapshot, as sentences (tests, and before a file is made): a field outside its list, a
// value that is not plain (an object in a row), the limits.
export function snapshotProblems(doc) {
  const out = [];
  for (const key of Object.keys(doc || {})) if (!ENVELOPE.includes(key)) out.push(`envelope: ${key}`);
  if (!EXPORT_SCHEMAS.includes(doc?.exportSchema)) out.push(`exportSchema: ${doc?.exportSchema}`);
  const allowed = { ...SNAPSHOT_FIELDS, pos: posFieldsOf(doc?.exportSchema) };
  for (const [part, fields] of Object.entries(allowed)) {
    for (const [i, row] of (doc?.[part] || []).entries()) {
      for (const [k, v] of Object.entries(row)) {
        if (!fields.includes(k)) out.push(`${part}[${i}].${k}: not allowed`);
        else if (part === 'pos' && k === 'links') {
          if (!Array.isArray(v)) out.push(`${part}[${i}].links: not a list`);
          else {
            v.forEach((l, j) => {
              const where = `${part}[${i}].links[${j}]`;
              if (!l || typeof l !== 'object' || Array.isArray(l)) return out.push(`${where}: not a link`);
              for (const [lk, lv] of Object.entries(l)) {
                if (!LINK_FIELDS.includes(lk)) out.push(`${where}.${lk}: not allowed`);
                else if (lv !== null && typeof lv === 'object') out.push(`${where}.${lk}: not a plain value`);
              }
              if (!['previous', 'next'].includes(l.relation)) out.push(`${where}.relation: not previous or next`);
              return undefined;
            });
          }
        } else if (part === 'pos' && k === 'autoReceipt' && typeof v !== 'boolean') out.push(`${part}[${i}].autoReceipt: not true or false`);
        else if (v !== null && typeof v === 'object') out.push(`${part}[${i}].${k}: not a plain value`);
      }
    }
  }
  if (snapshotItems(doc) > SNAPSHOT_LIMITS.items) out.push(`items: over ${SNAPSHOT_LIMITS.items}`);
  return out;
}

// Reads the scope's POs from Talentia, one at a time, and makes the document. `orders`: Talentia's lists as read (all
// companies'), `companion` the settings', `owners`/`lastRead` (ownerTag), `busy()` true while something is being sent
// (the read waits), `onProgress({ done, total, order })`, `signal` to stop (an AbortError is thrown, nothing made).
// `schema` (1.79): the export schema made (EXPORT_SCHEMA, else LIVE_FALLBACK_SCHEMA for a service without autoReceipt).
export async function collectSnapshot({ service, orders, companion, settings = {}, today, schema = EXPORT_SCHEMA, owners = {}, lastRead = () => null, linksOf = () => null, busy = () => false, onProgress = () => {}, signal = null, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const scoped = scopedOrders(orders, companion);
  const invoices = companion?.features?.invoicesInSnapshot === true;
  const parts = [];
  const stopped = () => {
    if (signal?.aborted) throw Object.assign(new Error('Stopped'), { name: 'AbortError' });
  };
  for (const [i, order] of scoped.entries()) {
    stopped();
    onProgress({ done: i, total: scoped.length, order });
    await waitQuiet(service, { busy, stopped, sleep });
    const read = await service.orderLines(order);
    stopped();
    const withHistory = ['reception', 'received', 'closed'].includes(order.source);
    const history = withHistory ? await service.orderHistory(order) : null;
    stopped();
    parts.push(snapshotOfPo({ order, lines: read?.lines || null, history, owner: ownerTag(order, { owners, lastRead }), links: linksOf(order), today, settings, invoices, schema }));
  }
  onProgress({ done: scoped.length, total: scoped.length, order: null });
  return snapshotDocument({ parts, scope: companion?.scope, talentiaUser: service.state.requester || service.state.user?.login || '', invoices, schema });
}
