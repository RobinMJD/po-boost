// Receipt months (1.21): each approved PO's receipts month by month, as PO Boost sees them, and the months the user marked
// "not required", kept in this browser (store.KEYS.receiptMonths) and in backups with favorites and tags (lib/marks.js
// fingerprints).
//   { v: 1, pos: { "company|PO number": { desc, nr: { 'yyyy-mm': at }, got: { 'yyyy-mm': { day, by } }, none: ['yyyy-mm'], at } } }
//   nr    months the user marked not required (at: when)
//   got   months Talentia's lists showed a receipt in: its day and who entered it (the latest of that month), and
//         (1.49, this browser only) the total received then (`total`, the PO's montantReception)
//   none  months with no receipt for sure: those between the latest receipt Talentia's lists showed and the month they
//         showed it in (Talentia shows only a PO's latest receipt, dateReception and receptionBy)
//   desc  the PO's description, to fingerprint it in a backup
// Finance books a month's receipts (its accruals, "provisions") on a day of the next month (settings.receiptValidationDay:
// the 1st, confirmed by finance in 2026-11; 5 before 1.52):
// until then a receipt of that month can be cancelled in Talentia, and a missing one still entered; Talentia shows no
// date or flag for it.

export const RM_LIMITS = Object.freeze({ months: 24, pos: 3000 });
export const VALIDATION_DAY = 1;
const YM = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const COMPANY = /^[A-Za-z0-9_.-]{0,20}$/;
const NUMBER = /^\d{1,12}$/;

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const pad = (n) => String(n).padStart(2, '0');
const isoDay = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : '');

export const rmKey = (order) => `${order?.company || ''}|${order?.number || ''}`;
const validKey = (key) => {
  const i = String(key).lastIndexOf('|');
  return i >= 0 && COMPANY.test(key.slice(0, i)) && NUMBER.test(key.slice(i + 1));
};
export const isMonth = (v) => typeof v === 'string' && YM.test(v);
export const ymOf = (iso) => (/^\d{4}-\d{2}/.test(String(iso || '')) ? String(iso).slice(0, 7) : '');

export function addMonths(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
export function monthEnd(ym) {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${pad(new Date(y, m, 0).getDate())}`;
}

// A day of the month as said in the user's language: "1er" in French.
export const dayOfMonthText = (n, lang) => (lang === 'fr' && Number(n) === 1 ? '1er' : String(n));
// The day finance validates month `ym`'s receipts on (Settings & help): day `vd` of the next month.
export const validationDayOf = (settings) => {
  const d = Number(settings?.receiptValidationDay);
  return Number.isInteger(d) && d >= 1 && d <= 28 ? d : VALIDATION_DAY;
};
export const validationDate = (ym, vd = VALIDATION_DAY) => `${addMonths(ym, 1)}-${pad(vd)}`;
// The day before `iso`: what is said as a deadline when finance works "around" a day (1.61), so that none reads it as
// that whole day.
export function dayBefore(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

// How pressing this month's receipt is, by the days left in the month (1.57): green ('calm') at first, then yellow
// ('prepare': each external resource should know how to report their time), orange ('soon') and red ('urgent') once
// fewer than so many days are left (settings.receiptAlertDays: { prepare, soon, urgent }, set in Settings & help;
// ALERT_DAYS by default). Days count to the month's end, today included: on its last day 1 is left, so `urgent` is at
// least 2 and its last day always red. Each from 2 to 31, `prepare` > `soon` > `urgent`, or the defaults.
export const ALERT_DAYS = Object.freeze({ prepare: 15, soon: 10, urgent: 5 });
export const ALERT_LEVELS = Object.freeze(['calm', 'prepare', 'soon', 'urgent']);
export const validAlertDays = (v) => !!v && [v.prepare, v.soon, v.urgent].every((n) => Number.isInteger(n) && n >= 2 && n <= 31)
  && v.prepare > v.soon && v.soon > v.urgent;
export const alertDaysOf = (settings) => {
  const v = settings?.receiptAlertDays;
  const days = v && typeof v === 'object' ? { prepare: Number(v.prepare), soon: Number(v.soon), urgent: Number(v.urgent) } : null;
  return validAlertDays(days) ? days : { ...ALERT_DAYS };
};
// Calendar days from `today` to `day` (ISO days), both included: 1 on `day` itself, 0 or less once it is past.
export function daysLeftUntil(today, day) {
  const [a, b] = [today, day].map((iso) => { const [y, m, d] = String(iso).split('-').map(Number); return Date.UTC(y, m - 1, d); });
  return Math.round((b - a) / 86400e3) + 1;
}

// The fiscal year's last month closes earlier (1.58): its receipts are due by day `yearEndDay` of it, included
// (settings.receiptYearEndDay, Settings & help: 1 to 28, or 0 for its last day as any month; YEAR_END_DAY by default).
// `fyStart`: the month the fiscal year starts in (Settings & help → Finance; 1 = January, so December is its last).
export const YEAR_END_DAY = 15;
export const yearEndDayOf = (settings) => {
  const d = settings?.receiptYearEndDay;
  return Number.isInteger(d) && d >= 0 && d <= 28 ? d : YEAR_END_DAY;
};
export const fyLastMonth = (fyStart = 1) => ((Number(fyStart) + 10) % 12) + 1;
// The day month `ym`'s receipts are due by: its last day, or day `yearEndDay` of the fiscal year's last month.
export function receiptDueDay(ym, { fyStart = 1, yearEndDay = YEAR_END_DAY } = {}) {
  return yearEndDay > 0 && Number(String(ym).slice(5, 7)) === fyLastMonth(fyStart) ? `${ym}-${pad(yearEndDay)}` : monthEnd(ym);
}
export function alertLevel(daysLeft, days = ALERT_DAYS) {
  if (daysLeft < days.urgent) return 'urgent';
  if (daysLeft < days.soon) return 'soon';
  if (daysLeft < days.prepare) return 'prepare';
  return 'calm';
}
// From the 1st to the validation day, last month's receipts can still change.
export const inValidationWindow = (today, vd = VALIDATION_DAY) => Number(String(today).slice(8, 10)) <= vd;

// Receipts are due by the end of a day, Paris time (the month's last, finance's accruals running then, 1.52; or the fiscal
// year's earlier one, 1.58): what is left of day `day` (ISO) once less than a day remains (1.54), from `now` (ms):
// { unit: 'hours', n } (whole hours, rounded down), then { unit: 'minutes', n } (rounded up: never 0) under an hour; null
// otherwise.
export const RECEIPT_TIME_ZONE = 'Europe/Paris';
const HOUR = 3600e3;
// `timeZone`'s calendar day and offset from UTC (ms) at instant `ms`.
function zoned(ms, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(new Date(ms)).filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)]));
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return { y: parts.year, m: parts.month, d: parts.day, offset: asUtc - (ms - (ms % 1000)) };
}
// The instant `timeZone`'s day y-m-d starts (its local midnight).
function zonedMidnight(y, m, d, timeZone) {
  let at = Date.UTC(y, m - 1, d);
  for (let i = 0; i < 3; i += 1) at = Date.UTC(y, m - 1, d) - zoned(at, timeZone).offset;
  return at;
}
export function dayTimeLeft(day, now = Date.now(), timeZone = RECEIPT_TIME_ZONE) {
  const [y, m, d] = String(day).split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return timeLeft(zonedMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), timeZone) - now);
}
function timeLeft(left) {
  if (!(left > 0) || left >= 24 * HOUR) return null;
  return left >= HOUR ? { unit: 'hours', n: Math.floor(left / HOUR) } : { unit: 'minutes', n: Math.max(1, Math.ceil(left / 60e3)) };
}

// One PO's record, read strictly: anything unreadable is left out.
function entryOf(e, keepFrom = '') {
  if (!isMap(e)) return null;
  const keep = (ym) => isMonth(ym) && (!keepFrom || ym >= keepFrom);
  const nr = {};
  for (const [ym, at] of Object.entries(isMap(e.nr) ? e.nr : {})) if (keep(ym) && Number(at) > 0) nr[ym] = Number(at);
  const got = {};
  for (const [ym, r] of Object.entries(isMap(e.got) ? e.got : {})) {
    if (keep(ym) && isMap(r) && DAY.test(String(r.day)) && r.day.slice(0, 7) === ym) {
      got[ym] = { day: r.day, by: typeof r.by === 'string' ? r.by.slice(0, 60) : '' };
      if (Number.isFinite(r.total) && r.total >= 0) got[ym].total = r.total;
    }
  }
  const none = [...new Set((Array.isArray(e.none) ? e.none : []).filter((ym) => keep(ym) && !own(got, ym)))].sort();
  if (!Object.keys(nr).length && !Object.keys(got).length && !none.length) return null;
  return { desc: typeof e.desc === 'string' ? e.desc.slice(0, 300) : '', nr, got, none, at: Number(e.at) || 0 };
}

// What this browser holds, whatever it is.
export function receiptMonthsOf(value) {
  const pos = {};
  for (const [key, e] of Object.entries(isMap(value?.pos) ? value.pos : {})) {
    if (!validKey(key)) continue;
    const entry = entryOf(e);
    if (entry) pos[key] = entry;
  }
  return { v: 1, pos };
}

export const monthsOfOrder = (rm, order) => (rm && own(rm.pos, rmKey(order)) ? rm.pos[rmKey(order)] : null);

// What PO Boost knows of month `ym` for a PO: 'received', 'notRequired' (a receipt that month wins), 'none' (no receipt
// for sure), or null (not known).
export function monthStatus(entry, ym) {
  if (!entry) return null;
  if (own(entry.got, ym)) return 'received';
  if (own(entry.nr, ym)) return 'notRequired';
  if (entry.none.includes(ym)) return 'none';
  return null;
}

const blank = (order) => ({ desc: String(order?.description || ''), nr: {}, got: {}, none: [], at: 0 });
const withEntry = (rm, key, entry) => {
  const pos = { ...rm.pos };
  if (entry && (Object.keys(entry.nr).length || Object.keys(entry.got).length || entry.none.length)) pos[key] = entry;
  else delete pos[key];
  return { ...rm, pos };
};

// Month `ym` of a PO marked not required (`on`), or not any more. Returns `rm` itself when nothing changes.
export function setNotRequired(rm, order, ym, on, now = Date.now()) {
  const key = rmKey(order);
  if (!validKey(key) || !isMonth(ym)) return rm;
  const before = own(rm.pos, key) ? rm.pos[key] : blank(order);
  if (!!before.nr[ym] === !!on) return rm;
  if (on && !own(rm.pos, key) && Object.keys(rm.pos).length >= RM_LIMITS.pos) return rm;
  const nr = { ...before.nr };
  if (on) nr[ym] = now;
  else delete nr[ym];
  return withEntry(rm, key, { ...before, desc: String(order.description || before.desc || ''), nr, at: now });
}

// The record once Talentia's lists showed `orders` on `today`: for each approved PO, the month of its latest receipt
// (with its day and who entered it), and the months since with no receipt for sure; from its approval at most, over the
// last RM_LIMITS.months months. Returns null when nothing changes.
export function observe(rm, orders, today, now = Date.now()) {
  const month = ymOf(today);
  const from = addMonths(month, -RM_LIMITS.months + 1);
  let next = rm;
  for (const o of Array.isArray(orders) ? orders : []) {
    if (String(o?.status ?? '') !== '2') continue;
    const key = rmKey(o);
    if (!validKey(key)) continue;
    const before = own(next.pos, key) ? next.pos[key] : null;
    if (!before && Object.keys(next.pos).length >= RM_LIMITS.pos) continue;
    const entry = before ? { ...before, got: { ...before.got }, none: [...before.none] } : blank(o);
    const last = isoDay(o.raw?.dateReception);
    const received = (Number(o.received) || 0) > 0;
    const total = Math.round((Number(o.received) || 0) * 100) / 100;
    // A receipt the list no longer shows was cancelled (Réception Annulation, observed: the row then reads no receipt):
    // the months after the latest receipt it shows (all of them without any) are forgotten (1.49).
    if (o.source === 'reception' || o.raw?.dateReception !== undefined) {
      for (const [ym, g] of Object.entries(entry.got)) if (!received || !last || g.day > last) delete entry.got[ym];
    }
    if (received && last && ymOf(last) >= from && ymOf(last) <= month) {
      const ym = ymOf(last);
      const g = entry.got[ym];
      if (!g || g.day < last || (g.day === last && (g.total !== total || g.by !== String(o.raw?.receptionBy || '').slice(0, 60)))) {
        entry.got[ym] = { day: last, by: String(o.raw?.receptionBy || '').slice(0, 60), total };
      }
    }
    // No receipt after the latest one: the months between it (or the approval, when nothing was received) and this one.
    const start = received && last ? addMonths(ymOf(last), 1) : ymOf(isoDay(o.raw?.dateValidation) || isoDay(o.date));
    if (start) for (let ym = start < from ? from : start; ym < month; ym = addMonths(ym, 1)) if (!entry.got[ym] && !entry.none.includes(ym)) entry.none.push(ym);
    entry.none = entry.none.filter((ym) => !entry.got[ym]).sort();
    entry.desc = String(o.description || entry.desc || '').slice(0, 300);
    const same = before && JSON.stringify({ ...before, at: 0 }) === JSON.stringify({ ...entry, at: 0 });
    if (same) continue;
    entry.at = now;
    next = withEntry(next, key, entry);
  }
  return next === rm ? null : next;
}

// Months older than RM_LIMITS.months go, and past RM_LIMITS.pos POs, those changed longest ago (at start). Returns the
// value itself when nothing goes.
export function compactReceiptMonths(value, today) {
  if (!isMap(value?.pos)) return value;
  const from = addMonths(ymOf(today), -RM_LIMITS.months + 1);
  const pos = {};
  for (const [key, e] of Object.entries(value.pos)) {
    const entry = validKey(key) ? entryOf(e, from) : null;
    if (entry) pos[key] = entry;
  }
  const kept = Object.entries(pos).sort((a, b) => b[1].at - a[1].at).slice(0, RM_LIMITS.pos);
  const out = { v: 1, pos: Object.fromEntries(kept) };
  return JSON.stringify(out) === JSON.stringify(value) ? value : out;
}

// ---------------------------------------------------------------- backups (lib/marks.js carries it per PO)

// A PO's months as a backup holds them: the months marked not required (when), and the record's receipt days and
// months without receipt; who entered a receipt stays in this browser. null when there is nothing.
export function monthsForFile(entry) {
  if (!entry) return null;
  const out = {};
  if (Object.keys(entry.nr).length) out.notRequired = Object.fromEntries(Object.entries(entry.nr).map(([ym, at]) => [ym, new Date(at).toISOString()]));
  if (Object.keys(entry.got).length) out.received = Object.fromEntries(Object.entries(entry.got).map(([ym, r]) => [ym, r.day]));
  if (entry.none.length) out.none = [...entry.none];
  return Object.keys(out).length ? out : null;
}

// The months of a backup's PO, read strictly (`fail()` throws), as { nr, got, none }; null when absent.
export function readMonthsData(v, { fail, readDate }) {
  if (v == null) return null;
  if (!isMap(v)) fail();
  const nr = {};
  for (const [ym, at] of Object.entries(isMap(v.notRequired) ? v.notRequired : v.notRequired == null ? {} : fail())) {
    if (!isMonth(ym)) fail();
    nr[ym] = readDate(at) || Date.now();
  }
  const got = {};
  for (const [ym, day] of Object.entries(isMap(v.received) ? v.received : v.received == null ? {} : fail())) {
    if (!isMonth(ym) || !DAY.test(String(day)) || day.slice(0, 7) !== ym) fail();
    got[ym] = { day, by: '' };
  }
  const none = v.none == null ? [] : Array.isArray(v.none) && v.none.every(isMonth) ? [...new Set(v.none)].filter((ym) => !own(got, ym)) : fail();
  if (Object.keys(nr).length + Object.keys(got).length + none.length > 3 * RM_LIMITS.months) fail();
  return Object.keys(nr).length || Object.keys(got).length || none.length ? { nr, got, none } : null;
}

// A backup's months added to this browser's record of PO `key`: what this browser knows stays (a receipt day seen here,
// a mark set here); the file adds the rest. Returns { rm, changed }.
export function mergeMonths(rm, key, desc, data, now = Date.now()) {
  if (!data || !validKey(key)) return { rm, changed: false };
  const before = own(rm.pos, key) ? rm.pos[key] : null;
  if (!before && Object.keys(rm.pos).length >= RM_LIMITS.pos) return { rm, changed: false };
  const entry = before ? { ...before, nr: { ...before.nr }, got: { ...before.got }, none: [...before.none] } : { desc: desc || '', nr: {}, got: {}, none: [], at: 0 };
  for (const [ym, at] of Object.entries(data.nr || {})) if (!entry.nr[ym]) entry.nr[ym] = at;
  for (const [ym, r] of Object.entries(data.got || {})) if (!entry.got[ym]) entry.got[ym] = { day: r.day, by: r.by || '' };
  for (const ym of data.none || []) if (!entry.got[ym] && !entry.none.includes(ym)) entry.none.push(ym);
  entry.none = entry.none.filter((ym) => !entry.got[ym]).sort();
  if (before && JSON.stringify(before) === JSON.stringify({ ...entry, at: before.at })) return { rm, changed: false };
  return { rm: withEntry(rm, key, { ...entry, desc: entry.desc || desc || '', at: now }), changed: true };
}
