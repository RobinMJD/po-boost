// Budgets from VDoc's ledger (1.80), without UI: what each budget line really costs in a fiscal year.
//   - The ledger (lib/vdoc/ledger.js parseLedgerRows) summed per PO (company, PO number, fiscal year): its year amount and
//     what it is made of (paid, invoiced not paid, accrued net, still committed, other). Rows without a PO only as totals
//     by document type: neither names nor descriptions are kept (expense reports name employees). Kept in this browser as
//     VDoc's data, never in backups (BUDGET_KEYS.ledger).
//   - Each PO's budget lines: the line IDs its Talentia lines carry in *Référence externe* (`referenceExterne`), matched by
//     the organization's `budgets.lineRef` ({ pattern, searchLabels }, lib/org-config.js); without a pattern, a non-empty
//     reference as it is. A PO on several budget lines is shared out in proportion to its lines' amounts ("split"); one on
//     none goes to "No budget line". Its lines as Talentia gave them are kept in this browser (BUDGET_KEYS.poLines), never in
//     backups.
//   - The checks: POs without a budget line, possible duplicates, budget lines over budget and budget lines with no PO.
//   - The user's budget file (CSV or Excel): one amount per budget line, kept in this browser and in backups, like the
//     user's own budget lines (lib/budgets.js).
//   - The export for the user's budget workbook: one row per PO and budget line.
// Pure functions: the reads are lib/vdoc/ledger.js's and lib/po-lines-export.js's.
import { poKey } from './po-key.js';
import { amountOf, dayOf } from './vdoc/ledger.js';
import { isXlsx, readXlsxRows } from './xlsx-read.js';
import { riskyPattern } from './safe-regex.js';

// Where it is kept (lib/store.js areas; not in its KEYS so that this stays apart): the ledger as summed, the consultation's
// link, each PO's lines as Talentia gave them, the user's budget file.
export const BUDGET_KEYS = Object.freeze({ ledger: 'budgetLedger', consultation: 'budgetConsultation', poLines: 'budgetPoLines', file: 'budgetFile' });
// `pos`: the POs kept per fiscal year (1.80.1: 20,000; beyond, the smallest are left out, counted and said: `cut`);
// `poLines`: the POs whose lines are kept, as many.
export const BUDGET_LEDGER_LIMITS = Object.freeze({ years: 4, pos: 20000, poLines: 20000, fileLines: 2000, fileRows: 5000, fileCols: 60, fileBytes: 5 * 1024 * 1024, id: 60, label: 120 });
// A PO's lines read again after this long (references seldom change): else what was read is used.
export const PO_LINES_FRESH_MS = 30 * 864e5;
// The PO lines read from Talentia at most per update (one at a time, about 4 s each).
export const MAX_LINE_READS = 250;
// Two POs whose amounts differ by this share at most may be the same purchase twice.
export const DUPLICATE_SHARE = 0.05;

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const round = (n) => Math.round((Number(n) || 0) * 100) / 100;
const text = (v, max = 200) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

// ---------------------------------------------------------------- the ledger, per PO

// What a ledger row adds to: its PO's paid, invoiced, accrued, committed or other.
const PART = Object.freeze({ paid: 'paid', invoice: 'invoiced', accrual: 'accrued', order: 'committed' });

// The ledger's rows summed: { [year]: { pos: [{ key, entity, po, year, amount, paid, invoiced, accrued, committed, other,
// from, to, supplier, costCenter, category, rows }], nonPo: { [type]: amount }, nonPoRows, costCenters: [label] } }. A PO's
// cost centre and category: those of most of its amount. `years` of each PO: every fiscal year the ledger has it in.
export function summarizeLedger(rows) {
  const years = new Map();
  const yearsOfPo = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || !/^\d{4}$/.test(String(r.year))) continue;
    let y = years.get(r.year);
    if (!y) years.set(r.year, (y = { pos: new Map(), nonPo: {}, nonPoRows: 0, costCenters: new Map() }));
    if (r.costCenter) y.costCenters.set(r.costCenter, (y.costCenters.get(r.costCenter) || 0) + Math.abs(r.amount));
    if (!r.po) {
      y.nonPo[r.type] = round((y.nonPo[r.type] || 0) + r.amount);
      y.nonPoRows += 1;
      continue;
    }
    const key = poKey(r.entity, r.po);
    let p = y.pos.get(key);
    if (!p) {
      y.pos.set(key, (p = {
        key, entity: r.entity, po: r.po, year: r.year, amount: 0, paid: 0, invoiced: 0, accrued: 0, committed: 0, other: 0, from: '', to: '', supplier: '', rows: 0,
        weights: { costCenter: new Map(), category: new Map() },
      }));
    }
    p.amount += r.amount;
    p[PART[r.type] || 'other'] += r.amount;
    p.rows += 1;
    if (r.date && (!p.from || r.date < p.from)) p.from = r.date;
    if (r.date && (!p.to || r.date > p.to)) p.to = r.date;
    if (!p.supplier && r.supplier) p.supplier = r.supplier;
    for (const f of ['costCenter', 'category']) if (r[f]) p.weights[f].set(r[f], (p.weights[f].get(r[f]) || 0) + Math.abs(r.amount));
    if (!yearsOfPo.has(key)) yearsOfPo.set(key, new Set());
    yearsOfPo.get(key).add(r.year);
  }
  const heaviest = (m) => [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || '';
  const out = {};
  for (const [year, y] of years) {
    out[year] = {
      pos: [...y.pos.values()].map(({ weights, ...p }) => ({
        ...p, amount: round(p.amount), paid: round(p.paid), invoiced: round(p.invoiced), accrued: round(p.accrued), committed: round(p.committed), other: round(p.other),
        costCenter: heaviest(weights.costCenter), category: heaviest(weights.category), years: [...yearsOfPo.get(p.key)].sort(),
      })).sort((a, b) => b.amount - a.amount || a.key.localeCompare(b.key)),
      nonPo: y.nonPo, nonPoRows: y.nonPoRows, costCenters: [...y.costCenters].sort((a, b) => b[1] - a[1]).map(([label]) => label).slice(0, 20),
    };
  }
  return out;
}

// The read's `partial` ({ read, total }) as kept: null unless fewer rows were read than counted.
const partialOf = (p) => (isMap(p) && num(p.total) > num(p.read) ? { read: num(p.read), total: num(p.total) } : null);
// A year's POs left out (`cut`: { pos, amount }) as kept: null when none.
const cutOf = (c) => (isMap(c) && num(c.pos) > 0 ? { pos: num(c.pos), amount: round(c.amount) } : null);

// What is kept of a read (lib/vdoc/ledger.js readConsultation): the latest fiscal years summed, VDoc's totals by category
// and the cost centre's, its title, when; whether VDoc's ledger was read in part (`partial`), and each year's POs left out
// beyond BUDGET_LEDGER_LIMITS.pos (`cut`, the smallest: how many, how much), never in silence.
export function ledgerForStore(read, now = Date.now()) {
  const years = summarizeLedger(read?.ledger);
  const kept = Object.keys(years).sort().reverse().slice(0, BUDGET_LEDGER_LIMITS.years);
  const yearOf = (y) => {
    const pos = years[y].pos;
    const left = pos.slice(BUDGET_LEDGER_LIMITS.pos);
    return { ...years[y], pos: pos.slice(0, BUDGET_LEDGER_LIMITS.pos), cut: cutOf({ pos: left.length, amount: left.reduce((a, p) => a + p.amount, 0) }) };
  };
  return {
    v: 1, at: now, title: text(read?.page?.title, 160), rows: Number(read?.rows) || 0, partial: partialOf(read?.partial),
    years: Object.fromEntries(kept.map((y) => [y, yearOf(y)])),
    categories: (read?.categories || []).slice(0, 500), chart: (read?.chart || []).slice(0, 100),
  };
}

// The ledger as kept, read strictly: null when there is none.
export function storedLedger(value) {
  if (!isMap(value) || value.v !== 1 || !isMap(value.years)) return null;
  const years = {};
  for (const [year, y] of Object.entries(value.years)) {
    if (!/^\d{4}$/.test(year) || !isMap(y) || !Array.isArray(y.pos)) continue;
    years[year] = {
      pos: y.pos.filter((p) => isMap(p) && /^\d{1,20}$/.test(String(p.po))).map((p) => ({
        key: poKey(text(p.entity, 20), p.po), entity: text(p.entity, 20), po: String(p.po), year,
        amount: round(p.amount), paid: round(p.paid), invoiced: round(p.invoiced), accrued: round(p.accrued), committed: round(p.committed), other: round(p.other),
        from: dayOf(p.from), to: dayOf(p.to), supplier: text(p.supplier, 120), costCenter: text(p.costCenter), category: text(p.category, 120),
        years: Array.isArray(p.years) ? p.years.filter((x) => /^\d{4}$/.test(x)) : [year], rows: num(p.rows),
      })),
      nonPo: Object.fromEntries(Object.entries(isMap(y.nonPo) ? y.nonPo : {}).map(([k, v]) => [text(k, 20), round(v)])),
      nonPoRows: num(y.nonPoRows), costCenters: Array.isArray(y.costCenters) ? y.costCenters.map((c) => text(c)).filter(Boolean) : [],
      cut: cutOf(y.cut),
    };
  }
  const row = (r, fields) => Object.fromEntries(fields.map((f) => [f, typeof r?.[f] === 'number' ? round(r[f]) : text(r?.[f], 160)]));
  return {
    at: num(value.at), title: text(value.title, 160), rows: num(value.rows), partial: partialOf(value.partial), years,
    categories: (Array.isArray(value.categories) ? value.categories : []).map((r) => row(r, ['year', 'category', 'budget', 'committed', 'toCommit'])),
    chart: (Array.isArray(value.chart) ? value.chart : []).map((r) => row(r, ['label', 'amount', 'kind'])),
  };
}

// The fiscal year shown first: `current` when the ledger has it, else its latest.
export function defaultYear(ledger, current) {
  const years = Object.keys(ledger?.years || {}).sort();
  return years.includes(String(current)) ? String(current) : years[years.length - 1] || String(current);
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
  if (typeof raw?.pattern === 'string' && raw.pattern && !riskyPattern(raw.pattern)) {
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

// How a PO is shared out between its budget lines: its lines' amounts (a line naming two IDs, half each; a line naming
// none, for "No budget line": id ''). Gives { shares: [{ id, share, ordered, received }], split } (split: more than one),
// or null without lines. Amounts all 0: each line counts the same.
export function budgetSharesOf(lines, poLabel, ref) {
  if (!Array.isArray(lines) || !lines.length) return null;
  const by = new Map();
  const weights = lines.map((l) => Math.abs(num(l.amount)));
  const total = weights.reduce((a, b) => a + b, 0);
  lines.forEach((l, i) => {
    const codes = lineCodes(l, poLabel, ref);
    const ids = codes.length ? codes : [''];
    const w = (total > 0 ? weights[i] / total : 1 / lines.length) / ids.length;
    for (const id of ids) {
      const s = by.get(id) || { id, share: 0, ordered: 0, received: 0 };
      s.share += w;
      s.ordered += num(l.amount) / ids.length;
      s.received += num(l.received) / ids.length;
      by.set(id, s);
    }
  });
  const shares = [...by.values()].map((s) => ({ ...s, ordered: round(s.ordered), received: round(s.received) }))
    .sort((a, b) => b.share - a.share || a.id.localeCompare(b.id));
  return { shares, split: shares.length > 1 };
}

// A PO's lines as kept (Talentia's view, lib/talentia/service.js lineOfRow): their reference, label, amount and amount
// received only.
export const keptLinesOf = (lines) => (Array.isArray(lines) ? lines.slice(0, 200).map((l) => ({
  reference: text(l?.reference, 200), label: text(l?.description ?? l?.label, 200), amount: round(l?.amount), received: round(l?.receivedAmount ?? l?.received),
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

// Which POs of the ledger to read lines for: those never read, read long ago, or whose read failed or was stopped; the
// most recent fiscal year's first. Never more than `max`.
export function poLinesToRead(ledger, stored, { now = Date.now(), max = MAX_LINE_READS } = {}) {
  const have = poLinesOf(stored);
  const keys = [];
  const seen = new Set();
  for (const year of Object.keys(ledger?.years || {}).sort().reverse()) {
    for (const p of ledger.years[year].pos) {
      if (seen.has(p.key)) continue;
      seen.add(p.key);
      const k = have[p.key];
      const stale = !k || now - num(k.at) > PO_LINES_FRESH_MS || ['failed', 'signedOut', 'stopped', 'notListed'].includes(k.missing);
      if (stale) keys.push(p.key);
    }
  }
  return { keys: keys.slice(0, max), left: Math.max(0, keys.length - max) };
}

// ---------------------------------------------------------------- the view

// Each budget line of fiscal year `year` with its POs, the POs, the checks and the totals.
//   ledger   storedLedger()
//   poLines  poLinesOf(): key → { lines, missing, label }
//   poInfo   key → what PO Boost's ledger says of the PO ({ description, supplierName, amount, received, date,
//            realizationDate }, lib/ledger.js), or null
//   ref      lineRefOf()
//   budget   storedBudgetFile(): its lines count for its own fiscal year (none said: any)
// An entry (a PO on a budget line): { key, poKey, entity, po, line, share, split, amount, paid, invoiced, accrued, committed,
// other, ordered, received, known, supplier, label, costCenter, category, from, to, years, note }; `known`: what it ordered and
// received is known (its lines, or PO Boost's ledger). `note` why a PO is on no budget
// line: 'noRef' (its lines name none), 'notListed' (not in Talentia's lists: not read), 'failed', 'unread', 'none'.
export function budgetView({ ledger, year, poLines = {}, poInfo = () => null, ref = lineRefOf(null), budget = null }) {
  const y = ledger?.years?.[year] || { pos: [], nonPo: {}, nonPoRows: 0, costCenters: [] };
  const entries = [];
  const pos = [];
  for (const p of y.pos) {
    const info = poInfo(p.key) || null;
    const kept = poLines[p.key];
    const label = text(info?.description || kept?.label || '', 200);
    const got = Array.isArray(kept?.lines) && kept.lines.length ? budgetSharesOf(kept.lines, label, ref) : null;
    const note = got ? null : kept ? (kept.missing === 'notListed' ? 'notListed' : kept.missing === 'none' ? 'none' : ['failed', 'signedOut'].includes(kept.missing) ? 'failed' : 'unread') : 'unread';
    const shares = got ? got.shares : [{ id: '', share: 1, ordered: round(info?.amount), received: round(info?.received) }];
    const po = {
      ...p, poKey: p.key, label, supplier: text(info?.supplierName || p.supplier, 120), ordered: round(info?.amount), received: round(info?.received),
      from: info?.date || p.from, to: info?.realizationDate || p.to, split: !!got?.split, lines: shares.map((s) => s.id), note, known: !!got || !!info,
    };
    pos.push(po);
    for (const s of shares) {
      const part = (v) => round(v * s.share);
      entries.push({
        ...po, key: `${p.key}|${s.id}`, line: s.id, share: s.share, amount: part(p.amount), paid: part(p.paid), invoiced: part(p.invoiced), accrued: part(p.accrued),
        committed: part(p.committed), other: part(p.other), ordered: got ? s.ordered : po.ordered, received: got ? s.received : po.received,
        note: s.id ? null : note || 'noRef',
      });
    }
  }
  const fileApplies = budget && (!budget.year || budget.year === String(year));
  const budgets = new Map((fileApplies ? budget.lines : []).map((l) => [l.id, l]));
  const lines = new Map();
  const lineOf = (id) => {
    if (!lines.has(id)) {
      lines.set(id, { id, label: budgets.get(id)?.label || '', budget: budgets.has(id) ? budgets.get(id).amount : null, entries: [], amount: 0, paid: 0, invoiced: 0, accrued: 0, committed: 0, other: 0 });
    }
    return lines.get(id);
  };
  for (const e of entries) {
    const l = lineOf(e.line);
    l.entries.push(e);
    for (const f of ['amount', 'paid', 'invoiced', 'accrued', 'committed', 'other']) l[f] = round(l[f] + e[f]);
  }
  for (const id of budgets.keys()) lineOf(id);
  const all = [...lines.values()].map((l) => {
    const left = l.budget == null ? null : round(l.budget - l.amount);
    // Without a label from the budget file: the description of its largest PO.
    const fallback = l.entries.slice().sort((a, b) => b.amount - a.amount).find((e) => e.label)?.label || '';
    return { ...l, label: l.label || (l.id ? fallback : ''), left, over: left != null && left < -0.004, share: l.budget ? l.amount / l.budget : null, pos: new Set(l.entries.map((e) => e.poKey)).size };
  }).sort((a, b) => (a.id === '') - (b.id === '') || b.amount - a.amount || a.id.localeCompare(b.id));
  const checks = checksOf(all, entries, pos);
  const budgetTotal = round([...budgets.values()].reduce((n, l) => n + l.amount, 0));
  const amount = round(pos.reduce((n, p) => n + p.amount, 0));
  const nonPo = round(Object.values(y.nonPo).reduce((n, v) => n + v, 0));
  return {
    year: String(year), lines: all, entries, pos, checks, nonPo: y.nonPo, costCenters: y.costCenters,
    totals: {
      budget: fileApplies ? budgetTotal : null, budgetLines: budgets.size, amount, pos: pos.length, left: fileApplies ? round(budgetTotal - amount) : null,
      nonPo, over: checks.over.length, share: fileApplies && budgetTotal ? amount / budgetTotal : null,
    },
  };
}

const overlap = (a, b) => (!a.from || !b.to || a.from <= b.to) && (!b.from || !a.to || b.from <= a.to);
const close = (a, b) => {
  const x = Math.abs(a);
  const y = Math.abs(b);
  return Math.max(x, y) > 0 && Math.abs(x - y) <= DUPLICATE_SHARE * Math.max(x, y);
};

// The checks: POs on no budget line (by PO), possible duplicates ({ a, b, kind: 'similar' | 'companies' }: the same supplier
// and budget line, periods overlapping, amounts (ordered, else the year's) within DUPLICATE_SHARE; or one PO number under
// two companies), budget lines over budget and budget lines with no PO (from the budget file).
export function checksOf(lines, entries, pos) {
  const noLine = [...new Set(entries.filter((e) => !e.line).map((e) => e.poKey))];
  const duplicates = [];
  const pairs = new Set();
  const add = (a, b, kind) => {
    const id = [a, b].sort().join('~');
    if (pairs.has(id)) return;
    pairs.add(id);
    duplicates.push({ a, b, kind });
  };
  const byLine = new Map();
  for (const e of entries) {
    if (!e.line || !e.supplier) continue;
    const k = `${e.line}|${fold(e.supplier)}`;
    if (!byLine.has(k)) byLine.set(k, []);
    byLine.get(k).push(e);
  }
  for (const group of byLine.values()) {
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        const [a, b] = [group[i], group[j]];
        if (a.poKey === b.poKey || !overlap(a, b)) continue;
        if (a.ordered > 0 && b.ordered > 0 ? close(a.ordered, b.ordered) : close(a.amount, b.amount)) add(a.poKey, b.poKey, 'similar');
      }
    }
  }
  const byNumber = new Map();
  for (const p of pos) {
    if (!byNumber.has(p.po)) byNumber.set(p.po, []);
    byNumber.get(p.po).push(p);
  }
  for (const list of byNumber.values()) {
    const companies = [...new Set(list.map((p) => p.entity))];
    if (companies.length > 1) for (let i = 1; i < list.length; i += 1) add(list[0].poKey, list[i].poKey, 'companies');
  }
  return {
    noLine, duplicates,
    over: lines.filter((l) => l.over).map((l) => l.id),
    noPo: lines.filter((l) => l.id && l.budget != null && !l.entries.length).map((l) => l.id),
  };
}

// The POs a check names (for its chip's filter).
export function checkPos(view, check) {
  if (check === 'noLine') return new Set(view.checks.noLine);
  if (check === 'duplicates') return new Set(view.checks.duplicates.flatMap((d) => [d.a, d.b]));
  return null;
}

// ---------------------------------------------------------------- the export

// The columns of the export for the user's budget workbook (`t`: the texts' function), one row per PO and budget line.
export const exportColumns = (t) => [
  ['line', 'text'], ['po', 'text'], ['company', 'text'], ['supplier', 'text'], ['label', 'text'], ['costCenter', 'text'], ['category', 'text'],
  ['amount', 'money'], ['paidInvoiced', 'money'], ['accrued', 'money'], ['committed', 'money'], ['ordered', 'money'], ['received', 'money'],
  ['period', 'text'], ['split', 'text'],
].map(([id, type]) => ({ id, header: t(`bl.x.${id}`), type }));

// One row per entry (budgetView's): the budget line ('' for none), the PO and what VDoc counts for it this year, what it
// ordered and received (its lines' on that budget line when split), its period and its share when split.
export function exportRows(view, { t, pct = (s) => `${Math.round(s * 100)}%` }) {
  return view.entries.slice().sort((a, b) => (a.line === '') - (b.line === '') || a.line.localeCompare(b.line) || Number(a.po) - Number(b.po)).map((e) => [
    e.line || t('bl.noLine'), e.po, e.entity, e.supplier, e.label, e.costCenter, e.category, e.amount, round(e.paid + e.invoiced), e.accrued, e.committed,
    e.known ? e.ordered : null, e.known ? e.received : null, e.from || e.to ? `${e.from || '…'} – ${e.to || '…'}` : '', e.split ? t('bl.x.splitOf', { pct: pct(e.share) }) : '',
  ]);
}

export function exportTable(view, { t, pct, name }) {
  return { name, columns: exportColumns(t).map(({ header, type }) => ({ header, type })), rows: exportRows(view, { t, pct }) };
}

// ---------------------------------------------------------------- the user's budget file

// A CSV's rows: its separator (";", ",", or a tab) the one its first line has most of outside quotes; quoted cells with
// doubled quotes and line breaks; at most `maxRows` rows of `maxCols` cells.
export function parseCsv(input, { maxRows = BUDGET_LEDGER_LIMITS.fileRows, maxCols = BUDGET_LEDGER_LIMITS.fileCols } = {}) {
  const s = String(input ?? '').replace(/^\ufeff/, '');
  const first = s.split(/\r?\n/).find((l) => l.trim()) || '';
  const counts = [';', ',', '\t'].map((sep) => [sep, first.replace(/"[^"]*"/g, '').split(sep).length - 1]);
  const sep = counts.sort((a, b) => b[1] - a[1])[0][1] > 0 ? counts[0][0] : ';';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < s.length && rows.length < maxRows; i += 1) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { if (row.length < maxCols) row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i += 1;
      if (row.length < maxCols) row.push(cell);
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if ((cell || row.length) && rows.length < maxRows) {
    if (row.length < maxCols) row.push(cell);
    if (row.some((x) => x.trim())) rows.push(row);
  }
  return rows.map((r) => r.map((x) => x.trim()));
}

// A table read from a file: its first row as the column names (an empty one named after its column), the others its rows.
export function tableOf(rows) {
  const width = Math.min(BUDGET_LEDGER_LIMITS.fileCols, Math.max(0, ...rows.map((r) => r.length)));
  const head = rows[0] || [];
  const letter = (i) => (i < 26 ? String.fromCharCode(65 + i) : `${String.fromCharCode(64 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`);
  return {
    headers: Array.from({ length: width }, (_, i) => text(head[i], 80) || letter(i)),
    rows: rows.slice(1).map((r) => Array.from({ length: width }, (_, i) => String(r[i] ?? '').trim())),
  };
}

// A budget file's table (tableOf): an Excel workbook's first sheet, else CSV text (UTF-8, else Windows' Western encoding,
// as Excel saves CSV). Throws { code: 'tooLarge' | 'unreadable' }.
export async function readBudgetFile(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length > BUDGET_LEDGER_LIMITS.fileBytes) throw Object.assign(new Error('too large'), { code: 'tooLarge' });
  let rows;
  try {
    if (isXlsx(bytes)) rows = await readXlsxRows(bytes, { maxRows: BUDGET_LEDGER_LIMITS.fileRows, maxCols: BUDGET_LEDGER_LIMITS.fileCols });
    else {
      let s;
      try { s = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { s = new TextDecoder('windows-1252').decode(bytes); }
      if (/\u0000/.test(s.slice(0, 2000))) throw new Error('binary');
      rows = parseCsv(s);
    }
  } catch {
    throw Object.assign(new Error('unreadable'), { code: 'unreadable' });
  }
  if (rows.length < 2) throw Object.assign(new Error('unreadable'), { code: 'unreadable' });
  return tableOf(rows);
}

// Which columns hold the budget line IDs, the amounts and the labels, as far as the names and the cells say: IDs cells
// `ref` (lineRefOf) matches whole, or named so; amounts numbers; labels text. Each null when none fits.
export function guessMapping(table, ref = lineRefOf(null)) {
  const names = table.headers.map(fold);
  const cells = (i) => table.rows.map((r) => r[i]).filter((v) => v !== '').slice(0, 200);
  const score = (i, test) => { const c = cells(i); return c.length ? c.filter(test).length / c.length : 0; };
  const pick = (candidates, nameRe, test, taken) => {
    let best = null;
    for (const i of candidates) {
      if (taken.includes(i)) continue;
      const s = (nameRe.test(names[i]) ? 1 : 0) + score(i, test);
      if (s > 0.5 && (!best || s > best.s)) best = { i, s };
    }
    return best ? best.i : null;
  };
  const all = table.headers.map((_, i) => i);
  const isId = (v) => (ref.pattern ? Boolean(ref.whole?.test(v)) : /^[A-Za-z0-9][A-Za-z0-9._/-]{1,59}$/.test(v) && /\d/.test(v));
  const line = pick(all, /\b(budget ?line|ligne( budgetaire)?|line|code|id|ref(erence)?)\b/, isId, []);
  const amount = pick(all, /\b(amount|montant|budget|total|eur)\b/, (v) => amountOf(v) != null, [line].filter((x) => x != null));
  const label = pick(all, /\b(label|libelle|description|intitule|name|nom|designation)\b/, (v) => amountOf(v) == null && /[A-Za-z]/.test(v), [line, amount].filter((x) => x != null));
  return { line, amount, label };
}

// The budget the file gives with `mapping` ({ line, amount, label }: column indexes): one amount per budget line (an ID
// given twice: its amounts added), rows without an ID or an amount skipped. { lines: [{ id, label, amount }], skipped, merged }.
export function budgetFromTable(table, mapping) {
  const by = new Map();
  let skipped = 0;
  let merged = 0;
  for (const r of table.rows) {
    const id = text(r[mapping.line], BUDGET_LEDGER_LIMITS.id);
    const amount = mapping.amount == null ? null : amountOf(r[mapping.amount]);
    if (!id || amount == null) { skipped += 1; continue; }
    const label = mapping.label == null ? '' : text(r[mapping.label], BUDGET_LEDGER_LIMITS.label);
    const old = by.get(id);
    if (old) { old.amount = round(old.amount + amount); old.label ||= label; merged += 1; } else by.set(id, { id, label, amount: round(amount) });
  }
  return { lines: [...by.values()].slice(0, BUDGET_LEDGER_LIMITS.fileLines), skipped, merged };
}

// The budget file as kept: { v: 1, name, year, at, lines }; null when it holds no line.
export function budgetFileOf({ name, year, lines, at = Date.now() }) {
  const clean = (Array.isArray(lines) ? lines : []).map((l) => ({ id: text(l?.id, BUDGET_LEDGER_LIMITS.id), label: text(l?.label, BUDGET_LEDGER_LIMITS.label), amount: amountOf(l?.amount) }))
    .filter((l) => l.id && l.amount != null && Math.abs(l.amount) <= 1e12).map((l) => ({ ...l, amount: round(l.amount) })).slice(0, BUDGET_LEDGER_LIMITS.fileLines);
  if (!clean.length) return null;
  return { v: 1, name: text(name, 120), year: /^\d{4}$/.test(String(year ?? '')) ? String(year) : '', at: Number(at) || 0, lines: clean };
}
export const storedBudgetFile = (value) => (isMap(value) && value.v === 1 ? budgetFileOf(value) : null);

// In a backup: the file's name, year and lines (no date); read back strictly (`fail(where)` throws for anything damaged).
export const budgetFileForBackup = (stored) => {
  const f = storedBudgetFile(stored);
  return f ? { name: f.name, year: f.year, lines: f.lines.map(({ id, label, amount }) => ({ id, label, amount })) } : null;
};
export function readBudgetFileBackup(v, { fail }) {
  if (v == null) return null;
  if (!isMap(v) || !Array.isArray(v.lines) || v.lines.length > BUDGET_LEDGER_LIMITS.fileLines) fail({ part: 'budgets' });
  const f = budgetFileOf({ ...v, at: 0 });
  if (!f || f.lines.length !== v.lines.length) fail({ part: 'budgets' });
  return f;
}
// A backup's budget file is added when this browser has none: one here is never replaced.
export const planBudgetFile = (fromFile, current) => (fromFile ? { add: storedBudgetFile(current) ? null : fromFile, present: !!storedBudgetFile(current) } : { add: null, present: false });
