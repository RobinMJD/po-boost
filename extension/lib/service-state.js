// Connected services, kept and named (1.75, docs/companion.md), without UI: the storage keys (the manifests confirmed, the
// results waiting to send, a request for PO Boost's page), each service's page script and the address it runs on, and
// the outbox's entries. No browser call here: the background, the popup and the pages share it.
import { servicesOf, serviceUsable, allows } from './services.js';
import { receiptAck, receiptKey, feedbackKey, scopeOf, AUTO_RECEIPT_OUTCOME } from './service-protocol.js';

// chrome.storage.local: the manifest the user confirmed for each service ({ [id]: { manifest, at, etag } }), and the
// results waiting to send (the outbox). chrome.storage.session (extension pages and the background only): the request
// the background hands PO Boost's page (an offer, a popup's action), the offer under way and each tab's channel.
export const MANIFESTS_KEY = 'serviceManifests';
// The services the user disconnected (their ids, local): their page script and popup stop, though the browser may still
// allow their site (a development build's own address cannot be let go).
export const OFF_KEY = 'serviceOff';
export const offOf = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && /^[a-z0-9-]{3,40}$/.test(x)).slice(0, 20) : []);
export const REQUEST_KEY = 'svcRequest';
export const BUSY_KEY = 'svcBusy';
export const TABS_KEY = 'svcTabs';
// The service tabs where PO Boost's page script said it is ready (1.77.1, session): { [tabId]: { service, origin,
// documentId, at } }. PO Boost's own requests go there, the latest first, whatever the page said (its hello).
export const READY_KEY = 'svcReady';
// Told to PO Boost's pages when a service's tab is ready (its page script started, or its page said hello): a dialog
// waiting for the service tries again by itself.
export const READY_EVENT = 'svc-tab-ready';
export const RATES_KEY = 'svcRates';
// An offer under way (1.82): kept while PO Boost's tab says it still works on it (a beat every 10 s, OFFER_BEAT_MS),
// forgotten OFFER_ALIVE_MS after its last beat (PO Boost's tab gone) and OFFER_CAP_MS after the offer at most. Its result
// still goes back to its page after that, as long as no other offer started (endOffer, background.js).
export const OFFER_BEAT_MS = 10e3;
export const OFFER_ALIVE_MS = 2 * 60e3;
export const OFFER_CAP_MS = 2 * 60 * 60e3;
// The page told PO Boost still works on its offer (`progress`, companion channel v1): every 30 s at most, sendSnapshot
// and reviewPlan only (the page then waits 2 more minutes, up to 2 h after the offer).
export const PROGRESS_MS = 30e3;
export const PROGRESS_ACTIONS = Object.freeze(['sendSnapshot', 'reviewPlan']);
export const PROGRESS_STEPS = Object.freeze(['reading', 'review', 'sending']);

// Whether the offer kept (`busy`) is still under way at `now`.
export function offerLive(busy, now = Date.now()) {
  if (!busy || typeof busy !== 'object') return false;
  const at = Number(busy.at) || 0;
  const alive = Number(busy.alive) || at;
  return now - at < OFFER_CAP_MS && now - alive < OFFER_ALIVE_MS;
}

// A beat from PO Boost's tab for offer `requestId` (`step`, `done`, `total`): null when it is not the offer under way;
// otherwise the offer kept again ({ busy }) and, when its page may be told now, what to tell it ({ progress }).
export function offerBeat(busy, { requestId, step, done, total } = {}, now = Date.now()) {
  if (!offerLive(busy, now) || typeof requestId !== 'string' || busy.id !== requestId) return null;
  const next = { ...busy, alive: now };
  if (!PROGRESS_ACTIONS.includes(busy.action) || !PROGRESS_STEPS.includes(step) || !busy.nonce) return { busy: next, progress: null };
  if (now - (Number(busy.toldAt) || Number(busy.at) || 0) < PROGRESS_MS) return { busy: next, progress: null };
  const count = (n) => (Number.isInteger(n) && n >= 0 && n <= 1e6 ? n : null);
  const progress = { action: busy.action, step };
  if (count(done) != null && count(total) != null && done <= total) Object.assign(progress, { done, total });
  return { busy: { ...next, toldAt: now }, progress };
}

// The services PO Boost works with through their tab: `channel` companion/1, `auth` session (lib/services.js).
export const connectedServices = (org) => (org && !org.demo ? servicesOf(org).filter((s) => serviceUsable(s)) : []);
// The service at `origin`, or null.
export const serviceAt = (org, origin) => connectedServices(org).find((s) => s.origin === origin) || null;
export const serviceById = (org, id) => connectedServices(org).find((s) => s.id === id) || null;
// Whether a service needs its page script: the page channel, or anything it may do through its tab.
export const wantsPage = (s) => ['pageHandoff', 'receivePlan', 'sendReceipts', 'sendSnapshot', 'settingsRefresh', 'hierarchy'].some((f) => allows(s, f));
// The host permission a service's origin needs, and its page script's registration.
export const originPattern = (origin) => `${origin}/*`;
export const scriptId = (s) => `svc-${s.id}`;
export const pageScriptOf = (s) => ({
  id: scriptId(s), matches: [originPattern(s.origin)], js: ['service/page.js'], runAt: 'document_start', allFrames: false, world: 'ISOLATED', persistAcrossSessions: true,
});
// A request for PO Boost's page: what to do, for which service, from which tab; checked as read.
export const REQUEST_ACTIONS = Object.freeze(['reviewPlan', 'refreshSettings', 'sendSnapshot', 'sendResults', 'importPlanFile', 'checkManifest']);
// A person's POs as their service's tab gave them (1.82): [{ po, company? }], 10 at most; null when none were given.
export function posListOf(raw) {
  if (!Array.isArray(raw)) return null;
  return raw.filter((p) => p && typeof p === 'object' && /^\d{1,12}$/.test(String(p.po ?? '')) && (p.company == null || /^[A-Za-z0-9_-]{1,20}$/.test(String(p.company))))
    .slice(0, 10).map((p) => ({ po: String(p.po), ...(p.company != null ? { company: String(p.company) } : {}) }));
}
export function requestOf(v) {
  if (!v || typeof v !== 'object' || typeof v.id !== 'string' || !/^[\w-]{6,64}$/.test(v.id) || !REQUEST_ACTIONS.includes(v.action)) return null;
  if (typeof v.service !== 'string' || !/^[a-z0-9-]{3,40}$/.test(v.service)) return null;
  // Its scope (1.76: a person, a PO, a line; none: the whole list), and the person's name to show (plain text).
  const scope = scopeOf(v.scope);
  if (!scope) return null;
  const label = typeof v.label === 'string' ? v.label.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '').trim().slice(0, 80) : '';
  return {
    id: v.id, action: v.action, service: v.service, month: typeof v.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v.month) ? v.month : null,
    scope, label, ...(posListOf(v.pos) ? { pos: posListOf(v.pos) } : {}),
    tabId: Number.isInteger(v.tabId) ? v.tabId : null, appTabId: Number.isInteger(v.appTabId) ? v.appTabId : null, offer: v.offer === true, at: Number(v.at) || 0,
    // Whose data it was asked for (1.100, lib/store.js), as the background kept it.
    ...(v.mark && typeof v.mark === 'object' ? { mark: { data: v.mark.data ?? null, lock: v.mark.lock ?? null } } : {}),
  };
}

// ---------------------------------------------------------------- the outbox

export const OUTBOX_LIMITS = Object.freeze({ entries: 500, days: 90 });
const DAY = 86400e3;
// The results kept to send (each: { key, service, kind: 'receipt' | 'feedback', body, status: 'waiting' | 'sent' |
// 'problem', problem?, at, sentAt? }): 90 days, 500 at most. Older entries (1.74's lines) are dropped.
export function outboxOf(stored, now = Date.now()) {
  const list = Array.isArray(stored) ? stored : [];
  return list.filter((e) => e && typeof e === 'object' && typeof e.key === 'string' && e.body && typeof e.body === 'object' && typeof e.service === 'string'
    && now - (Number(e.at) || 0) <= OUTBOX_LIMITS.days * DAY).slice(-OUTBOX_LIMITS.entries);
}
// `entries` added (an entry of the same key replaces the one kept).
export function withEntries(stored, entries, now = Date.now()) {
  const keys = new Set(entries.map((e) => e.key));
  return outboxOf([...outboxOf(stored, now).filter((e) => !keys.has(e.key)), ...entries], now);
}
export const waitingOf = (outbox, service = null) => outboxOf(outbox).filter((e) => e.status !== 'sent' && (!service || e.service === service));

// The acknowledgments of a review's results (lib/receipt-review.js enterReceipts, ui/receipt-review.js): one per receipt
// Talentia confirmed (its lines the user ticked, by quantity), with its number read back (`receiptNos`: PO key → number;
// a receipt whose number could not be read is left out: never guessed); with `blocked`, one feedback per line PO Boost
// could not receive (a check failed, not found). Days only; the login Talentia knows. A final receipt (1.77: `final` on
// its results, booked through Talentia's final receipt and read back) marks its entry `final`: sent so where the service
// takes it (service-protocol.js ackForSend), on every acknowledgment of that receipt.
// `autoReceipt` (1.79: the service's manifest lists "autoReceipt"): each item on a PO Talentia receives by itself when
// invoiced gets an `auto_receipt` feedback, without `blocked` (quantity null, not verified, no receipt number, no reason);
// otherwise such an item is one of the blocked lines, as before.
export async function acksOf({ results, service, date, receiptNos, talentiaUser = '', blocked = false, autoReceipt = false, now = Date.now() }) {
  const out = [];
  const byPo = new Map();
  for (const r of results.filter((x) => x.outcome === 'received')) {
    const it = r.row.item;
    const k = `${it.company}|${it.poNumber}`;
    if (!byPo.has(k)) byPo.set(k, { company: it.company, poNumber: it.poNumber, lines: [], reasons: [] });
    byPo.get(k).lines.push({ lineId: it.lineId, unit: it.unit, quantity: r.row.byAmount ? null : r.value, planRef: it.ref, planRevision: it.revision ?? 0 });
    if (r.final === true) byPo.get(k).final = true;
    if (r.reason) byPo.get(k).reasons.push(r.reason);
  }
  for (const [k, po] of byPo) {
    const receiptNo = receiptNos?.get?.(k);
    if (receiptNo == null) continue;
    const lines = po.lines.filter((l) => l.quantity != null);
    if (!lines.length) continue;
    // Read back in Talentia (its list, then its number from the PO's history): confirmed (1.76: verified).
    const body = receiptAck({ company: po.company, poNumber: po.poNumber, receiptNo, date, lines, reason: po.reasons[0] || null, talentiaUser, verified: true });
    out.push({ key: await receiptKey({ company: po.company, poNumber: po.poNumber, receiptNo, date, lines }), service, kind: 'receipt', body, status: 'waiting', at: now, ...(po.final ? { final: true } : {}) });
  }
  const isAuto = (r) => (r.row.reasons || []).some((x) => x.key === 'rpr.b.auto');
  if (autoReceipt) {
    for (const r of results.filter((x) => x.outcome === 'blocked' && isAuto(x))) {
      const it = r.row.item;
      const outcome = AUTO_RECEIPT_OUTCOME;
      const { reason, ...body } = receiptAck({ company: it.company, poNumber: it.poNumber, lines: [{ lineId: it.lineId, unit: it.unit, quantity: null, planRef: it.ref, planRevision: it.revision ?? 0 }], outcome, talentiaUser });
      out.push({ key: feedbackKey({ planRef: it.ref, planRevision: it.revision ?? 0, outcome }), service, kind: 'feedback', body, status: 'waiting', at: now });
    }
  }
  if (blocked) {
    for (const r of results.filter((x) => x.outcome === 'blocked' && !(autoReceipt && isAuto(x)))) {
      const it = r.row.item;
      const outcome = (r.row.reasons || []).some((x) => x.key === 'rpr.b.lineNotFound') ? 'not_found' : 'check_failed';
      const body = receiptAck({ company: it.company, poNumber: it.poNumber, lines: [{ lineId: it.lineId, unit: it.unit, quantity: null, planRef: it.ref, planRevision: it.revision ?? 0 }], outcome, talentiaUser });
      out.push({ key: feedbackKey({ planRef: it.ref, planRevision: it.revision ?? 0, outcome }), service, kind: 'feedback', body, status: 'waiting', at: now });
    }
  }
  return out;
}

// What a list of entries holds, for a confirmation and a result: receipts, lines, days (never amounts).
export function outboxCounts(entries) {
  const receipts = entries.filter((e) => e.kind === 'receipt');
  const lines = receipts.flatMap((e) => e.body.lines || []);
  const days = lines.filter((l) => l.unit === 'day').reduce((s, l) => s + (Number(l.quantity) || 0), 0);
  return { receipts: receipts.length, lines: lines.length, days: Math.round(days * 100) / 100, feedback: entries.length - receipts.length };
}
