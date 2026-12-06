// Days, without UI (1.64.1): the day a Talentia date names, and days and times as Paris lives them (receipts are due by
// the end of a day, Paris time; Talentia's dates are Paris midnights). A day in this browser's own time: format.js todayIso.
import { dateFormat } from './format.js';

export const PARIS = 'Europe/Paris';

// "2026-11-27", "2026-11-27 17:23:00.63" → "2026-11-27"; '' when it does not start with a day.
export const isoDay = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v ?? '')) ? String(v).slice(0, 10) : '');

const pad = (n) => String(n).padStart(2, '0');

// `timeZone`'s calendar day and offset from UTC (ms) at instant `ms`: { y, m, d, offset }.
export function zonedParts(ms, timeZone = PARIS) {
  const format = dateFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  });
  const parts = {};
  for (const p of format.formatToParts(new Date(ms))) if (p.type !== 'literal') parts[p.type] = Number(p.value);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return { y: parts.year, m: parts.month, d: parts.day, offset: asUtc - (ms - (ms % 1000)) };
}

// `timeZone`'s day at instant `ms`, "YYYY-MM-DD".
export function zonedDay(ms, timeZone = PARIS) {
  const { y, m, d } = zonedParts(ms, timeZone);
  return `${y}-${pad(m)}-${pad(d)}`;
}

// The instant `timeZone`'s day y-m-d starts (its local midnight). Always the same for a day: kept (each paint asks it
// for every PO due that day).
const midnights = new Map();
export function zonedMidnight(y, m, d, timeZone = PARIS) {
  const key = `${timeZone}|${y}-${m}-${d}`;
  let at = midnights.get(key);
  if (at === undefined) {
    at = Date.UTC(y, m - 1, d);
    for (let i = 0; i < 3; i += 1) at = Date.UTC(y, m - 1, d) - zonedParts(at, timeZone).offset;
    if (midnights.size >= 100) midnights.clear();
    midnights.set(key, at);
  }
  return at;
}
