// Budget line IDs on Talentia's PO lines (1.80), without UI.
//   - Each PO's budget lines: the IDs its Talentia lines carry in *Référence externe* (`referenceExterne`), as the
//     organization writes them (`budgets.lineRef`: { pattern, searchLabels }, lib/org-config.js); without a pattern, a
//     non-empty reference as it is. The PO's lines as Talentia gave them are kept in this browser (BUDGET_KEYS.poLines),
//     never in backups: lib/budget-book.js links POs to the user's budget lines with them.
//   - Amounts and days as files write them.
//   - The budget file of earlier versions (BUDGET_KEYS.file), read to convert it.
// Pure functions: the reads are lib/po-lines-export.js's.
import { riskyPattern, slowPattern } from './safe-regex.js';

// Where it is kept (lib/store.js areas; not in its KEYS so that this stays apart). VDoc's ledger and its consultation's
// link, kept by versions 1.80 to 1.92, are no longer used: removed at start (OLD_KEYS).
export const BUDGET_KEYS = Object.freeze({ poLines: 'budgetPoLines', file: 'budgetFile' });
export const OLD_KEYS = Object.freeze(['budgetLedger', 'budgetConsultation']);
// `poLines`: the POs whose lines are kept.
export const BUDGET_LEDGER_LIMITS = Object.freeze({ poLines: 20000, fileLines: 2000, id: 60, label: 120 });
// A PO's lines read again after this long (references seldom change): else what was read is used.
export const PO_LINES_FRESH_MS = 30 * 864e5;
// The PO lines read from Talentia at most per update (one at a time, about 4 s each).
export const MAX_LINE_READS = 250;

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const round = (n) => Math.round((Number(n) || 0) * 100) / 100;
const text = (v, max = 200) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

// ---------------------------------------------------------------- amounts and days as files write them

// A number as a file may give it: a number, or text ("2 718 090,00", "2,718,090.00", "-17835.5", "1 234 €"). Null
// when it is none.
export function amountOf(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v ?? '').replace(/[\s\u00a0\u202f']/g, '').replace(/€|EUR/gi, '');
  if (!s || s === '-') return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  if (/^-/.test(s)) { negative = !negative; s = s.slice(1); }
  if (/-$/.test(s)) { negative = !negative; s = s.slice(0, -1); }
  if (!/^[\d.,]+$/.test(s)) return null;
  const comma = s.lastIndexOf(',');
  const dot = s.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) s = comma > dot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (comma >= 0) s = (s.match(/,/g).length > 1 ? s.replace(/,/g, '') : s.replace(',', '.'));
  else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) ? (negative ? -n : n) : null;
}

// A day as kept (YYYY-MM-DD), from "2026-11-30", "2026-11-30T00:00:00" or "30/11/2026"; '' when none.
export function dayOf(v) {
  const s = String(v ?? '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
}

// ---------------------------------------------------------------- budget line IDs on PO lines

// The organization's way of recognising a budget line ID (`budgets.lineRef`): `pattern` (a regular expression, as
// lib/org-config.js checked it: anchored, `^BL-\d{5}$`, or a search pattern, `(?<![A-Z])BL-\d{5}(?!\d)`) and `searchLabels`
// (an ID looked for in the line's label, then the PO's, when the reference has none). Either way, a reference is the ID as
// it is only when the pattern matches it whole (`whole`); otherwise the IDs are the parts of it the pattern matches
// (`search`), never the reference around them (1.90.1). `pattern` null: a non-empty reference is the ID as it is, and labels
// are never searched (no code shape is assumed: it is the organization's to say).
export function lineRefOf(settings) {
  const raw = settings?.budgets?.lineRef;
  let pattern = null;
  let whole = null;
  let search = null;
  if (typeof raw?.pattern === 'string' && raw.pattern && !riskyPattern(raw.pattern) && !slowPattern(raw.pattern)) {
    try {
      pattern = new RegExp(raw.pattern);
      whole = new RegExp(`^(?:${raw.pattern})$`);
      const body = raw.pattern.replace(/^\^/, '').replace(/(?<!\\)\$$/, '');
      search = new RegExp(`(?<![A-Za-z0-9])(?:${body})(?![A-Za-z0-9])`, 'g');
    } catch {
      pattern = null;
      whole = null;
      search = null;
    }
  }
  return { pattern, whole, search, searchLabels: raw?.searchLabels === true, source: pattern ? raw.pattern : '' };
}

const found = (re, value) => [...new Set((String(value ?? '').slice(0, 400).match(re) || []).map((s) => s.trim()).filter(Boolean))];

// The budget line IDs of one line (`line`: { reference, label }) of a PO described `poLabel`, by `ref` (lineRefOf).
export function lineCodes(line, poLabel, ref) {
  const reference = text(line?.reference, BUDGET_LEDGER_LIMITS.id * 4);
  if (ref?.pattern) {
    if (reference && reference.length <= BUDGET_LEDGER_LIMITS.id && ref.whole?.test(reference)) return [reference];
    const inside = reference ? found(ref.search, reference) : [];
    if (inside.length) return inside;
    if (!ref.searchLabels) return [];
    const own = found(ref.search, line?.label);
    return own.length ? own : found(ref.search, poLabel);
  }
  return reference ? [reference.slice(0, BUDGET_LEDGER_LIMITS.id)] : [];
}

// A PO's lines as kept (Talentia's view, lib/talentia/service.js lineOfRow): their reference, label, amount, amount
// received and own date (1.93: the fiscal year it counts in) only.
export const keptLinesOf = (lines) => (Array.isArray(lines) ? lines.slice(0, 200).map((l) => ({
  reference: text(l?.reference, 200), label: text(l?.description ?? l?.label, 200), amount: round(l?.amount), received: round(l?.receivedAmount ?? l?.received),
  date: dayOf(l?.realizationDate ?? l?.date),
})) : null);

// The PO lines kept with what a read gave (`got`: Map key → { lines, missing }, lib/po-lines-export.js collectOrderLines;
// `labels`: key → the PO's description). A PO not read now keeps what it had; the most recent first, POLINES at most.
export function withPoLines(stored, got, { labels = new Map(), now = Date.now() } = {}) {
  const pos = { ...(isMap(stored?.pos) ? stored.pos : {}) };
  for (const [key, value] of got || []) {
    const lines = keptLinesOf(value?.lines);
    const old = pos[key];
    // A failed read keeps lines read before.
    if (!lines && Array.isArray(old?.lines) && old.lines.length) {
      pos[key] = { ...old, missing: value?.missing || null };
      continue;
    }
    pos[key] = { at: now, label: text(labels.get(key) || old?.label, 200), lines: lines || [], missing: lines?.length ? null : (value?.missing || 'none') };
  }
  const kept = Object.entries(pos).filter(([, v]) => isMap(v)).sort((a, b) => num(b[1].at) - num(a[1].at)).slice(0, BUDGET_LEDGER_LIMITS.poLines);
  return { v: 1, pos: Object.fromEntries(kept) };
}

export const poLinesOf = (stored) => (isMap(stored?.pos) ? stored.pos : {});

// ---------------------------------------------------------------- the budget file of earlier versions

// The budget file as kept: { v: 1, name, year, at, lines }; null when it holds no line.
export function budgetFileOf({ name, year, lines, at = Date.now() }) {
  const clean = (Array.isArray(lines) ? lines : []).map((l) => ({ id: text(l?.id, BUDGET_LEDGER_LIMITS.id), label: text(l?.label, BUDGET_LEDGER_LIMITS.label), amount: amountOf(l?.amount) }))
    .filter((l) => l.id && l.amount != null && Math.abs(l.amount) <= 1e12).map((l) => ({ ...l, amount: round(l.amount) })).slice(0, BUDGET_LEDGER_LIMITS.fileLines);
  if (!clean.length) return null;
  return { v: 1, name: text(name, 120), year: /^\d{4}$/.test(String(year ?? '')) ? String(year) : '', at: Number(at) || 0, lines: clean };
}
export const storedBudgetFile = (value) => (isMap(value) && value.v === 1 ? budgetFileOf(value) : null);

// An older backup's budget file, read strictly (`fail(where)` throws for anything damaged).
export function readBudgetFileBackup(v, { fail }) {
  if (v == null) return null;
  if (!isMap(v) || !Array.isArray(v.lines) || v.lines.length > BUDGET_LEDGER_LIMITS.fileLines) fail({ part: 'budgets' });
  const f = budgetFileOf({ ...v, at: 0 });
  if (!f || f.lines.length !== v.lines.length) fail({ part: 'budgets' });
  return f;
}
