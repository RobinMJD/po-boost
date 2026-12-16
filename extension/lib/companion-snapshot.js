// The snapshot for a companion service (1.69, docs/companion.md): the POs of the companion's scope, their lines, receipts
// and (when the settings ask for them) invoices, in days only, as one JSON document the user saves and gives to the
// companion. Never an amount in euros, never a person's name: each document holds only the fields its list allows
// (SNAPSHOT_FIELDS), checked again before the file is made (snapshotProblems). Read from Talentia through the reads a PO's
// page uses (lib/talentia/service.js orderLines, orderHistory), a few POs at once (1.82), those unchanged since the last
// export taken again (lib/export-cache.js).
import { isoDay } from './days.js';
import { poKey } from './po-key.js';
import { inCompanionScope } from './org-config.js';
import { effectiveOf } from './org-defaults.js';
import { validationDate, validationDayOf, receiptDueDay, yearEndDayOf, fyLastMonth } from './receipt-months.js';
import { waitQuiet } from './po-lines-export.js';
import { lineBasis, isDayBasis, receivedFromAmount, poDays, receiptLineSplits, round4 } from './companion-days.js';
import { autoReceived } from './auto-receipt.js';
import { createLane } from './talentia/lane.js';
import { TalentiaError, ErrorKind } from './talentia/http.js';
import { exportKey, exportSig, reusableRead } from './export-cache.js';

export const SNAPSHOT_SCHEMA = 'companion.snapshot';
export const SNAPSHOT_VERSION = 1;
// 1.2 (PO Boost 1.70): 1.1 and each PO's linked POs (`links`, `linksSetBy`, `linksSetOn`).
// 1.3 (PO Boost 1.79): 1.2 and each PO's `autoReceipt` (true exactly when Talentia's `isReceptionManuelle` is false: the
// PO is received by Talentia when invoiced). The file export is always 1.3; sent live, 1.3 only to a service whose
// manifest lists "autoReceipt" (lib/service-protocol.js takesAutoReceipt), else 1.2 as before.
// 1.4 (PO Boost 1.82): 1.3, each PO's `readAt` (when PO Boost read it in Talentia, ISO UTC; left out when not known) and
// the scope's `pos` (the POs a scoped send was asked for). Only sent to a service whose manifest lists "scopedSnapshot"
// (lib/service-protocol.js takesScopedSnapshot), for a scoped send. Every document says what made it (`generator`).
export const EXPORT_SCHEMAS = Object.freeze(['1.2', '1.3', '1.4']);
export const SCOPED_SCHEMA = '1.4';
export const GENERATOR_NAME = 'PO Boost';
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
// 1.4 adds `readAt` after it.
export const posFieldsOf = (schema) => (schema === '1.4' ? [...SNAPSHOT_FIELDS.pos, 'autoReceipt', 'readAt']
  : schema === '1.3' ? [...SNAPSHOT_FIELDS.pos, 'autoReceipt'] : SNAPSHOT_FIELDS.pos);
// A PO's linked POs (1.2): each { po, company, relation, verified, pending }, nothing else.
export const LINK_FIELDS = Object.freeze(['po', 'company', 'relation', 'verified', 'pending']);
const ENVELOPE = Object.freeze(['generator', 'schema', 'version', 'exportSchema', 'extractedAt', 'talentiaUser', 'scope', 'pos', 'lines', 'receipts', 'receiptLines', 'invoices']);
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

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
// `links`: its linked POs (lib/po-links.js linksForSnapshot: { links, setBy, setOn }), or null. `readAt` (1.4): when its
// lines and history were read in Talentia (ms), null when not known (left out).
export function snapshotOfPo({ order, lines = null, history = null, owner = null, links = null, today, settings = {}, invoices = false, schema = EXPORT_SCHEMA, readAt = null }) {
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
    readAt: Number.isFinite(readAt) && readAt > 0 ? new Date(readAt).toISOString() : null,
  });
  if (po.readAt === null) delete po.readAt;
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

// A scoped snapshot's POs (1.82, schema 1.4): those `asked` ([{ po, company? }]) that are in the export's scope, and the
// others with why: a company outside it ('company'), another supplier's or not to export ('scope'), not in Talentia's
// lists of its company ('notListed'). `companies`: the export's; `read`: every PO listed; `orders`: those of its scope.
// Never more than asked: nothing asked, nothing taken.
export function scopedPick({ asked = [], companies = [], read = [], orders = [] } = {}) {
  const inCompanies = new Set(companies.map(String));
  const key = (po, company) => `${company}|${po}`;
  const scoped = new Map(orders.map((o) => [key(String(o.number), String(o.company)), o]));
  const listed = new Set(read.map((o) => key(String(o.number), String(o.company))));
  const take = [];
  const outside = [];
  const seen = new Set();
  for (const a of Array.isArray(asked) ? asked : []) {
    const po = String(a?.po ?? '');
    if (!po) continue;
    const where = a.company != null ? [String(a.company)] : [...inCompanies];
    if (a.company != null && !inCompanies.has(String(a.company))) {
      outside.push({ po, company: String(a.company), why: 'company' });
      continue;
    }
    const hit = where.map((c) => scoped.get(key(po, c))).find(Boolean);
    if (hit) {
      const k = key(po, String(hit.company));
      if (!seen.has(k)) take.push(hit);
      seen.add(k);
      continue;
    }
    const isListed = where.some((c) => listed.has(key(po, c)));
    outside.push({ po, company: a.company != null ? String(a.company) : '', why: isListed ? 'scope' : 'notListed' });
  }
  return { take, pos: take.map((o) => ({ po: String(o.number), company: String(o.company) })), outside };
}

// Where an export's companies come from (1.82), said before it reads: the companion's scope, else every company Talentia
// offers the user, else (Talentia did not say which) only the companies of the user's lists: 'scope' | 'offered' | 'listed'.
export function exportCompaniesFrom(companion, { choices = [], listed = [] } = {}) {
  const has = (list) => (Array.isArray(list) ? list : []).some((c) => String((c && typeof c === 'object' ? c.code : c) ?? '').trim());
  if (has(companion?.scope?.companies)) return 'scope';
  return has(choices) || !has(listed) ? 'offered' : 'listed';
}

// What an export covers and why (1.82), said before it reads: by company, the POs Talentia listed and those of its
// scope (the others: other suppliers'); the scope's by where Talentia lists them. `read`: every PO listed (exportLists'),
// `orders`: those exported (exportOrders'). { companies: [{ company, listed, inScope }], sources: { entry, reception,
// received, closed }, outside }.
export function exportBreakdown({ read = [], orders = [], companies = [] } = {}) {
  const by = new Map(companies.map((c) => [String(c), { company: String(c), listed: 0, inScope: 0 }]));
  const row = (c) => {
    const k = String(c ?? '');
    if (!by.has(k)) by.set(k, { company: k, listed: 0, inScope: 0 });
    return by.get(k);
  };
  const listedKeys = new Set();
  for (const o of read) {
    const k = poKey(o?.company, o?.number);
    if (!o?.number || listedKeys.has(k)) continue;
    listedKeys.add(k);
    row(o.company).listed += 1;
  }
  const sources = { entry: 0, reception: 0, received: 0, closed: 0 };
  for (const o of orders) {
    row(o.company).inScope += 1;
    const src = Object.hasOwn(sources, o?.source) ? o.source : 'reception';
    sources[src] += 1;
  }
  const list = [...by.values()];
  return { companies: list, sources, outside: Math.max(0, list.reduce((n, c) => n + c.listed, 0) - orders.length) };
}

// The summary kept of an export (1.82, lib/export-cache.js `last`), compared with the next one's.
export const exportSummary = ({ orders = [], companies = [], at = Date.now() } = {}) => ({
  at, pos: orders.length, companies: companies.map(String),
  byCompany: Object.fromEntries(companies.map((c) => [String(c), orders.filter((o) => String(o?.company ?? '') === String(c)).length])),
});

// What an export will take (1.76.2), said before it starts: its POs, their suppliers, and about how many minutes at
// `pace` (ms per PO read: the last export's, else PACE_MS). 1.82: POs read EXPORT_CONCURRENCY at once, about 3.5 times
// faster than one at a time (4 s each): PACE_MS the time each takes then.
export const PACE_MS = 1500;
export function exportEstimate(orders, pace = PACE_MS) {
  const list = Array.isArray(orders) ? orders : [];
  const ms = Number.isFinite(pace) && pace > 0 ? Math.min(pace, 120e3) : PACE_MS;
  return {
    pos: list.length,
    suppliers: new Set(list.map((o) => String(o?.supplierCode ?? ''))).size,
    minutes: list.length ? Math.max(1, Math.ceil((list.length * ms) / 60e3)) : 0,
  };
}

// The document: `parts` (snapshotOfPo's), `scope` the companion's; `generator` (1.82) what made it ({ name, version }).
// `pos` (1.4): the POs a scoped send was asked for ([{ po, company }]), in its scope.
export function snapshotDocument({ parts, scope, talentiaUser = '', extractedAt = new Date().toISOString(), invoices = false, schema = EXPORT_SCHEMA, generator = null, pos = null }) {
  const all = (k) => parts.flatMap((p) => p[k]);
  const scopePos = schema === '1.4' && Array.isArray(pos) && pos.length ? { pos: pos.map((x) => ({ po: String(x.po), company: String(x.company) })) } : {};
  return {
    generator: generatorOf(generator), schema: SNAPSHOT_SCHEMA, version: SNAPSHOT_VERSION, exportSchema: schema, extractedAt, talentiaUser: String(talentiaUser || ''),
    scope: { companies: [...(scope?.companies || [])], suppliers: [...(scope?.suppliers || [])], ...scopePos },
    pos: parts.map((p) => p.po), lines: all('lines'), receipts: all('receipts'), receiptLines: all('receiptLines'),
    ...(invoices ? { invoices: all('invoices') } : {}),
  };
}

// What made a document (1.82): PO Boost and its version (empty when not known).
export const generatorOf = (g) => ({ name: GENERATOR_NAME, version: String(g?.version ?? '') });

// How many items a document holds (POs, lines, receipts, receipt lines, invoices).
export const snapshotItems = (doc) => ['pos', 'lines', 'receipts', 'receiptLines', 'invoices'].reduce((n, k) => n + (doc?.[k]?.length || 0), 0);

// What is wrong with `doc` as a snapshot, as sentences (tests, and before a file is made): a field outside its list, a
// value that is not plain (an object in a row), the limits.
export function snapshotProblems(doc) {
  const out = [];
  for (const key of Object.keys(doc || {})) if (!ENVELOPE.includes(key)) out.push(`envelope: ${key}`);
  if (!EXPORT_SCHEMAS.includes(doc?.exportSchema)) out.push(`exportSchema: ${doc?.exportSchema}`);
  const g = doc?.generator;
  if (!g || typeof g !== 'object' || g.name !== GENERATOR_NAME || typeof g.version !== 'string' || Object.keys(g).some((k) => !['name', 'version'].includes(k))) out.push('generator: not PO Boost\'s');
  for (const k of Object.keys(doc?.scope || {})) if (!['companies', 'suppliers', ...(doc?.exportSchema === '1.4' ? ['pos'] : [])].includes(k)) out.push(`scope.${k}: not allowed`);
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
        else if (part === 'pos' && k === 'readAt' && !(typeof v === 'string' && ISO_UTC_RE.test(v))) out.push(`${part}[${i}].readAt: not a UTC time`);
        else if (v !== null && typeof v === 'object') out.push(`${part}[${i}].${k}: not a plain value`);
      }
    }
  }
  if (snapshotItems(doc) > SNAPSHOT_LIMITS.items) out.push(`items: over ${SNAPSHOT_LIMITS.items}`);
  return out;
}

// How many POs an export reads at once (1.82), and how long it waits before reading one again after an error (reads only:
// nothing is written). After an error, one at a time for the rest of the export.
export const EXPORT_CONCURRENCY = 4;
export const READ_RETRY_MS = Object.freeze([2000, 6000]);
// What a PO's page read this long ago at most is taken as it is (1.82, lib/talentia/service.js cachedDetailAt).
export const FRESH_DETAIL_MS = 10 * 60e3;

const stopError = () => Object.assign(new Error('Stopped'), { name: 'AbortError' });
const neverAgain = (err) => err?.name === 'AbortError' || (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT);
const withHistory = (order) => ['reception', 'received', 'closed'].includes(order?.source);

// What is known already of `order` (1.82), not to be read again: what its page read in the last FRESH_DETAIL_MS, else
// what the last export read while its list still says the same (`previous`, lib/export-cache.js). { lines, history, at }
// or null.
export function keptReadOf(order, { service, previous = null, now = Date.now() } = {}) {
  const lines = service?.cachedDetailAt?.('lines', order);
  const history = withHistory(order) ? service?.cachedDetailAt?.('history', order) : { value: null, at: now };
  if (lines?.value?.lines && history && now - Math.min(lines.at, history.at) <= FRESH_DETAIL_MS) {
    return { lines: lines.value.lines, history: history.value ?? null, at: Math.min(lines.at, history.at), from: 'page' };
  }
  const e = reusableRead(previous, order, now);
  return e ? { lines: e.lines ?? null, history: e.history ?? null, at: e.at, from: 'export' } : null;
}

// Reads the scope's POs from Talentia and makes the document. `orders`: Talentia's lists as read (all companies'),
// `companion` the settings', `owners`/`lastRead` (ownerTag), `busy()` true while something is being sent (the reads
// wait), `signal` to stop (an AbortError is thrown, nothing made). `schema` (1.79): the export schema made.
// 1.82: `concurrency` POs read at once (their windows opened and lists read in turn, lib/talentia/lane.js); a PO whose
// read failed read again after READ_RETRY_MS (then one at a time); still failing, the export fails and says which
// (`err.order`). `previous`: the last export's reads (lib/export-cache.js items): a PO unchanged since is taken again,
// as is one its page read just before (keptReadOf). `onReads(reads)`: this export's, by PO (key → { sig, at, lines,
// history }), to keep. `onProgress({ done, total, read, reused, toRead, order, etaMs })`: `etaMs` from the pace measured
// (else `pace` ms per PO). `generator` and `pos` (snapshotDocument).
export async function collectSnapshot({ service, orders, companion, settings = {}, today, schema = EXPORT_SCHEMA, owners = {}, lastRead = () => null, linksOf = () => null, busy = () => false, onProgress = () => {}, signal = null, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), previous = null, onReads = () => {}, concurrency = EXPORT_CONCURRENCY, pace = PACE_MS, now = () => Date.now(), generator = null, pos = null }) {
  const scoped = scopedOrders(orders, companion);
  const invoices = companion?.features?.invoicesInSnapshot === true;
  const parts = new Array(scoped.length);
  const reads = {};
  const stopped = () => {
    if (signal?.aborted) throw stopError();
  };
  const part = (order, { lines, history, at }) => snapshotOfPo({
    order, lines, history, owner: ownerTag(order, { owners, lastRead }), links: linksOf(order), today, settings, invoices, schema, readAt: lines || history ? at : null,
  });
  const keep = (order, got) => {
    reads[exportKey(order)] = { sig: exportSig(order), at: got.at, lines: got.lines ?? null, history: got.history ?? null };
  };
  // What is known already first.
  const queue = [];
  let reused = 0;
  for (const [i, order] of scoped.entries()) {
    const kept = keptReadOf(order, { service, previous, now: now() });
    if (kept) {
      parts[i] = part(order, kept);
      keep(order, kept);
      reused += 1;
    } else queue.push(i);
  }
  const toRead = queue.length;
  let read = 0;
  let readingMs = 0;
  let firstAt = null;
  let limit = Math.max(1, Math.floor(concurrency) || 1);
  let failure = null;
  const total = scoped.length;
  const etaMs = () => {
    const left = toRead - read;
    if (!left) return 0;
    const per = read ? readingMs / read : Math.max(1, pace);
    return Math.round(left * per);
  };
  const progress = (order) => onProgress({ done: reused + read, total, read, reused, toRead, order, etaMs: etaMs() });
  const lane = createLane();
  const readPo = async (order) => {
    for (let attempt = 0; ; attempt++) {
      stopped();
      try {
        await waitQuiet(service, { busy, stopped, sleep });
        const at = now();
        const lines = await service.orderLines(order, { lane });
        stopped();
        const history = withHistory(order) ? await service.orderHistory(order, { lane }) : null;
        return { lines: lines?.lines || null, history, at };
      } catch (err) {
        if (neverAgain(err) || signal?.aborted) throw signal?.aborted ? stopError() : err;
        // Talentia answered with an error: slower, then once more.
        limit = 1;
        if (attempt >= READ_RETRY_MS.length) throw Object.assign(err, { order });
        await sleep(READ_RETRY_MS[attempt]);
      }
    }
  };
  progress(null);
  try {
    return await readAll();
  } finally {
    // What was read kept, even when stopped or failed: the next export does not read it again.
    if (Object.keys(reads).length) onReads(reads);
  }

  async function readAll() {
    const worker = async (w) => {
      while (!failure && w < limit && queue.length) {
        stopped();
        const i = queue.shift();
        const order = scoped[i];
        if (firstAt == null) firstAt = now();
        progress(order);
        const got = await readPo(order);
        parts[i] = part(order, got);
        keep(order, got);
        read += 1;
        // The pace: time since the first read began, by PO read (several at once).
        readingMs = now() - firstAt;
        progress(null);
      }
    };
    const results = await Promise.allSettled(Array.from({ length: Math.min(limit, Math.max(1, toRead)) }, (_, w) => worker(w).catch((err) => { failure ||= err; throw err; })));
    if (failure || results.some((r) => r.status === 'rejected')) throw failure || results.find((r) => r.status === 'rejected').reason;
    stopped();
    // Workers left when one failed: whoever is left reads the rest, one at a time.
    while (queue.length) await worker(0);
    onProgress({ done: total, total, read, reused, toRead, order: null, etaMs: 0 });
    return snapshotDocument({ parts, scope: companion?.scope, talentiaUser: service.state.requester || service.state.user?.login || '', invoices, schema, generator, pos });
  }
}
