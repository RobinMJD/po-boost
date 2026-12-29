// Budget lines (1.93), without UI: the user's own budget lines (an ID; a name, a cost center, a budget and a forecast per
// fiscal year when given), the POs linked to them, and what is left of each.
//   - The book (BOOK_KEYS.book): { v: 1, lines: [{ id, name, costCenter, years: { "2026": { budget, forecast } }, rule,
//     pending, at }], converted, notice }. A year is named by the calendar year it starts in. `rule` ({ dim, values }): the
//     line also takes the POs of some suppliers, departments… (lib/budgets.js's lines of earlier versions, converted).
//     `pending`: whether POs awaiting approval count when it is said that more is ordered than the line has.
//   - The links made by hand (BOOK_KEYS.links): { v: 1, pos: { "999001|90001": { parts: [{ id, share, fy }], at } } }. `share`:
//     0 to 1; `fy`: a fiscal year set by hand, or null (each of the PO's lines counts in the year of its own date).
//   - Which line a PO is on, the first that says so: a link made by hand; the ID its lines carry in Talentia's external
//     reference ("-", "_" and letter case count as the same); a line's rule. Else none: "To link".
//   - What is left: the forecast when the line has one for that year, else its budget, less what is RECEIVED. What is ordered
//     is said next to it, and separately when it is more than the line has.
// Kept in this browser and in the user's backups; nothing of it is written to Talentia.
import { fiscalYear } from './insights.js';
import { projection, atAlert, BUDGET_DIMS, budgetLinesOf } from './budgets.js';
import { lineCodes, lineRefOf, storedBudgetFile } from './budget-ledger.js';
import { isPoKey } from './po-key.js';
import { todayIso } from './format.js';

export const BOOK_KEYS = Object.freeze({ book: 'budgetBook', links: 'budgetLinks' });
export const BOOK_LIMITS = Object.freeze({ lines: 5000, years: 12, id: 60, name: 120, costCenter: 60, values: 50, amount: 1e12, links: 20000, parts: 12 });
export const ALERT_DEFAULT = 90;

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const round = (n) => Math.round((Number(n) || 0) * 100) / 100;
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
export const cleanText = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const isYear = (y) => Number.isInteger(Number(y)) && Number(y) >= 2000 && Number(y) <= 2100;

// What two IDs are compared by: letter case and "-" or "_" count as the same.
export const idKey = (id) => cleanText(id, 400).toLowerCase().replace(/_/g, '-');

// ---------------------------------------------------------------- the book

const amountOrNull = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) || Math.abs(Number(v)) > BOOK_LIMITS.amount ? null : round(v));

function yearsOf(v) {
  const out = {};
  for (const [y, a] of Object.entries(isMap(v) ? v : {}).sort((a, b) => b[0].localeCompare(a[0]))) {
    if (!isYear(y) || !isMap(a) || Object.keys(out).length >= BOOK_LIMITS.years) continue;
    const [budget, forecast] = [amountOrNull(a.budget), amountOrNull(a.forecast)];
    if (budget != null || forecast != null) out[y] = { budget, forecast };
  }
  return out;
}

export function ruleOf(v) {
  if (!isMap(v) || !BUDGET_DIMS.includes(v.dim)) return null;
  if (v.dim === 'all') return { dim: 'all', values: [] };
  const values = [...new Set((Array.isArray(v.values) ? v.values : []).map((x) => cleanText(x, 120)).filter(Boolean))].slice(0, BOOK_LIMITS.values);
  return values.length ? { dim: v.dim, values } : null;
}

// One line, read strictly; null without an ID.
export function bookLineOf(v) {
  const id = isMap(v) ? cleanText(v.id, BOOK_LIMITS.id) : '';
  if (!id) return null;
  return {
    id, name: cleanText(v.name, BOOK_LIMITS.name), costCenter: cleanText(v.costCenter, BOOK_LIMITS.costCenter), years: yearsOf(v.years),
    rule: ruleOf(v.rule), pending: v.pending !== false, at: num(v.at),
  };
}

const books = new WeakMap();
// The book as kept, read strictly (one line per ID, the first).
export function bookOf(stored) {
  if (isMap(stored) && books.has(stored)) return books.get(stored);
  const seen = new Set();
  const lines = [];
  for (const v of Array.isArray(stored?.lines) ? stored.lines : []) {
    const line = bookLineOf(v);
    if (!line || seen.has(idKey(line.id))) continue;
    seen.add(idKey(line.id));
    lines.push(line);
    if (lines.length >= BOOK_LIMITS.lines) break;
  }
  const c = isMap(stored?.converted) ? stored.converted : {};
  const book = { v: 1, lines, converted: { lines: num(c.lines), file: num(c.file) }, notice: stored?.notice === true };
  if (isMap(stored)) books.set(stored, book);
  return book;
}

// The book with `line` added, or in place of the line of ID `was`. Throws { code: 'exists' | 'full' | 'noId' }.
export function withBookLine(stored, line, { was = null, now = Date.now() } = {}) {
  const book = bookOf(stored);
  const clean = bookLineOf({ ...line, at: now });
  const fail = (code) => { throw Object.assign(new Error(code), { code }); };
  if (!clean) fail('noId');
  const wasKey = was == null ? null : idKey(was);
  if (book.lines.some((l) => idKey(l.id) === idKey(clean.id) && idKey(l.id) !== wasKey)) fail('exists');
  const at = book.lines.findIndex((l) => idKey(l.id) === wasKey);
  if (at < 0 && book.lines.length >= BOOK_LIMITS.lines) fail('full');
  const lines = at < 0 ? [...book.lines, clean] : book.lines.map((l, i) => (i === at ? clean : l));
  return { ...book, lines };
}

export function withoutBookLines(stored, ids) {
  const gone = new Set([...ids].map(idKey));
  const book = bookOf(stored);
  return { ...book, lines: book.lines.filter((l) => !gone.has(idKey(l.id))) };
}

// The fiscal years the lines give amounts for, latest first.
export const yearsInBook = (book) => [...new Set(book.lines.flatMap((l) => Object.keys(l.years)))].sort().reverse();

// ---------------------------------------------------------------- links made by hand

// A PO's parts, read strictly: shares above 0; more than 100 % in all: brought back to 100 %.
export function partsOf(v) {
  const parts = (Array.isArray(v) ? v : []).filter(isMap).map((p) => ({
    id: cleanText(p.id, BOOK_LIMITS.id), share: Math.min(1, Math.max(0, num(p.share))), fy: p.fy != null && isYear(p.fy) ? Number(p.fy) : null,
  })).filter((p) => p.id && p.share > 0).slice(0, BOOK_LIMITS.parts);
  const sum = parts.reduce((n, p) => n + p.share, 0);
  return sum > 1.0001 ? parts.map((p) => ({ ...p, share: p.share / sum })) : parts;
}

const linkSets = new WeakMap();
export function linksOf(stored) {
  if (isMap(stored) && linkSets.has(stored)) return linkSets.get(stored);
  const pos = {};
  for (const [key, v] of Object.entries(isMap(stored?.pos) ? stored.pos : {})) {
    if (!isPoKey(key)) continue;
    const parts = partsOf(v?.parts);
    if (parts.length) pos[key] = { parts, at: num(v.at) };
  }
  const links = { v: 1, pos };
  if (isMap(stored)) linkSets.set(stored, links);
  return links;
}

// The links with those of `entries` (Map or pairs: key → parts, or null for none: back to the automatic one).
// Throws { code: 'full' } beyond the limit.
export function withLinks(stored, entries, now = Date.now()) {
  const pos = { ...linksOf(stored).pos };
  for (const [key, value] of entries) {
    const parts = value ? partsOf(value) : [];
    if (parts.length && isPoKey(key)) pos[key] = { parts, at: now };
    else delete pos[key];
  }
  if (Object.keys(pos).length > BOOK_LIMITS.links) throw Object.assign(new Error('full'), { code: 'full' });
  return { v: 1, pos };
}

// The links once line `from` is called `to` (null: removed; what was on it goes back to the automatic link when nothing
// else is left of the PO's).
export function relinked(stored, from, to) {
  const was = idKey(from);
  const pos = {};
  for (const [key, l] of Object.entries(linksOf(stored).pos)) {
    if (!l.parts.some((p) => idKey(p.id) === was)) { pos[key] = l; continue; }
    const parts = to == null ? l.parts.filter((p) => idKey(p.id) !== was) : l.parts.map((p) => (idKey(p.id) === was ? { ...p, id: to } : p));
    if (parts.length) pos[key] = { ...l, parts };
  }
  return { v: 1, pos };
}

// ---------------------------------------------------------------- the IDs a reference holds

const WORD = /[a-z0-9]/;
// The known IDs (`byKey`: idKey → line) in `value`: the whole of it, else those it contains, each between other characters
// than letters and digits ("BL-10001 / BL-10002", "BL-10001_Some text"), at least 4 characters and a digit, the longest first,
// never a part of a longer code ("BL-100" in "BL-100-2").
export function knownIdsIn(value, byKey) {
  const s = idKey(value);
  if (!s) return [];
  const whole = byKey.get(s);
  if (whole) return [whole];
  const starts = [];
  const ends = [];
  for (let i = 0; i < s.length; i += 1) {
    if (!WORD.test(s[i])) continue;
    if (i === 0 || !WORD.test(s[i - 1])) starts.push(i);
    if (i === s.length - 1 || !WORD.test(s[i + 1])) ends.push(i + 1);
  }
  const at = new Map();
  for (const from of starts.slice(0, 40)) {
    for (const to of ends.slice(0, 40).reverse()) {
      if (to <= from || to - from < 4 || to - from > BOOK_LIMITS.id) continue;
      const part = s.slice(from, to);
      if (byKey.has(part) && /\d/.test(part)) { at.set(from, to); break; }
    }
  }
  const out = [];
  let next = 0;
  for (const [from, to] of [...at].sort((a, b) => a[0] - b[0])) {
    if (from < next) continue;
    const more = s[to] === '-' && !at.has(to + 1) ? /^[a-z0-9]+/.exec(s.slice(to + 1, to + 60))?.[0] : null;
    const longer = !!more && (more.length === 1 || /\d/.test(more));
    if (longer) continue;
    next = to;
    const line = byKey.get(s.slice(from, to));
    if (!out.includes(line)) out.push(line);
  }
  return out;
}

// ---------------------------------------------------------------- which PO is on which line

// What allocate() and the others need, made once for a book, its links and what is kept of the POs' lines (`poLines`:
// lib/budget-ledger.js poLinesOf). `ref`: the organization's way of writing IDs (lineRefOf), only for those of no line yet.
export function bookEngine({ book, links, poLines = {}, ref = lineRefOf(null), fyStart = 1 } = {}) {
  const b = bookOf(book);
  const byKey = new Map(b.lines.map((l) => [idKey(l.id), l]));
  return {
    lines: b.lines, byKey, links: linksOf(links).pos, poLines, ref, fyStart: Math.min(12, Math.max(1, Number(fyStart) || 1)),
    rules: b.lines.filter((l) => l.rule), found: new Map(), allocated: new WeakMap(), years: new Map(),
  };
}

export const lineOfId = (engine, id) => engine.byKey.get(idKey(id)) || null;

function yearOfDay(engine, day) {
  if (!/^\d{4}-\d{2}/.test(day || '')) return null;
  const month = day.slice(0, 7);
  if (!engine.years.has(month)) engine.years.set(month, fiscalYear(day, engine.fyStart).first);
  return engine.years.get(month);
}

// `reference` with the ID of `line` in it: in place of the ID it holds, else before what it says; null: without it.
export function referenceWithLine(reference, byKey, line) {
  const text = String(reference || '').trim();
  const [was] = knownIdsIn(text, byKey);
  if (!was) return line ? [line.id, text].filter(Boolean).join(' - ') : text;
  const at = text.toLowerCase().replace(/_/g, '-').indexOf(idKey(was.id));
  if (at < 0) return line ? line.id : '';
  const before = text.slice(0, at);
  const after = text.slice(at + was.id.length);
  if (line) return `${before}${line.id}${after}`;
  const rest = after.replace(/^[\s\-_:/]+/, '');
  return before ? [before.replace(/[\s\-_:/]+$/, ''), rest].filter(Boolean).join(' - ') : rest;
}

// The lines named by one of a PO's lines ({ reference, label }), and the IDs of no line yet it holds.
export function idsOfPoLine(engine, line, poLabel = '') {
  const labels = engine.ref?.searchLabels ? `\u0001${line?.label || ''}\u0001${poLabel}` : '';
  const key = `${line?.reference || ''}${labels}`;
  let got = engine.found.get(key);
  if (!got) {
    let lines = knownIdsIn(line?.reference, engine.byKey);
    if (!lines.length && engine.ref?.searchLabels) {
      lines = knownIdsIn(line?.label, engine.byKey);
      if (!lines.length) lines = knownIdsIn(poLabel, engine.byKey);
    }
    const unknown = lines.length || !engine.ref?.pattern ? [] : lineCodes(line, poLabel, engine.ref).filter((id) => !engine.byKey.has(idKey(id)));
    got = { lines, unknown };
    engine.found.set(key, got);
  }
  return got;
}

const covers = (rule, f) => rule.dim === 'all'
  || rule.values.includes(rule.dim === 'supplier' ? f.supplierCode || f.supplier || '' : String(f[rule.dim] || ''));
// A rule applies in the years its line has amounts for (none: in all).
const rulesFor = (engine, f, fy) => engine.rules.filter((l) => covers(l.rule, f) && (!Object.keys(l.years).length || l.years[fy]));

// The budget year a line's external reference starts with ("2026 - BL-10001"), as New PO writes it for a PO with one line per
// budget year (lib/model.js referencePrefix): its author's own choice, which wins over the line's date.
const referenceYear = (reference) => { const m = /^(20\d{2}) - \S/.exec(String(reference || '')); return m ? Number(m[1]) : null; };

// The PO's lines, each with its share of what is ordered, received and awaiting approval, and its fiscal year. The PO's own
// figures (Talentia's lists) win over its lines': the amounts are shared out by the lines' amounts; received beyond what the
// lines say (read before the last receipts) goes to the oldest lines not received yet.
function slicesOf(engine, f) {
  const kept = engine.poLines[f.key];
  const read = Array.isArray(kept?.lines) && kept.lines.length ? kept.lines : null;
  const own = yearOfDay(engine, f.date) ?? (f.firstSeen ? yearOfDay(engine, todayIso(new Date(f.firstSeen))) : null);
  const lines = read || [{ reference: '', label: '', amount: f.amount || 1, received: f.received, date: '' }];
  const sum = lines.reduce((n, l) => n + num(l.amount), 0);
  const slices = lines.map((l, i) => ({
    line: read ? l : null, weight: sum > 0 ? num(l.amount) / sum : 1 / lines.length, day: l.date || f.date || '', order: i, fy: referenceYear(l.reference) ?? yearOfDay(engine, l.date) ?? own, received: 0,
  }));
  const received = num(f.received);
  if (received) {
    const said = lines.map((l) => Math.max(0, num(l.received)));
    const saidSum = said.reduce((a, c) => a + c, 0);
    if (saidSum > received) slices.forEach((s, i) => { s.received = received * (saidSum > 0 ? said[i] / saidSum : s.weight); });
    else {
      slices.forEach((s, i) => { s.received = said[i]; });
      let more = received - saidSum;
      for (const s of [...slices].sort((a, c) => a.day.localeCompare(c.day) || a.order - c.order)) {
        if (more <= 0.004) break;
        const take = Math.min(more, Math.max(0, num(f.amount) * s.weight - s.received));
        s.received += take;
        more -= take;
      }
      if (more > 0.004) for (const s of slices) s.received += more * s.weight;
    }
  }
  const done = f.state === 'completed';
  for (const s of slices) {
    // A PO closed early commits what was received, no more.
    s.ordered = done ? s.received : num(f.ordered) * s.weight;
    s.approval = num(f.approval) * s.weight;
    s.assumed = received ? num(f.assumedAmount) * (s.received / received) : 0;
  }
  return { slices, read: !!read, missing: kept?.missing || null };
}

// How PO `f` (lib/insights.js factsOf) is shared out: { entries: [{ id, line, fy, how, share, ordered, approval, received,
// assumed, counted }], read, missing, unknown, references, how, split }. An entry's `line` null: on none ("To link"); `how`: 'hand',
// 'ref', 'rule' or 'none'; `counted`: the part of each a total counts (several lines' rules may take the same PO). `unknown`: the
// IDs its references hold that no line has.
export function allocate(engine, f) {
  const known = engine.allocated.get(f);
  if (known) return known;
  const { slices, read, missing } = slicesOf(engine, f);
  const entries = new Map();
  const unknown = new Set();
  const references = new Set();
  const nothing = () => ({ share: 0, ordered: 0, approval: 0, received: 0, assumed: 0 });
  const add = (line, id, fy, how, s, share, once = 1) => {
    const key = `${how === 'none' ? '' : idKey(id)}|${fy}`;
    let e = entries.get(key);
    if (!e) entries.set(key, (e = { id: line?.id || id, line, fy, how, ...nothing(), counted: nothing() }));
    const part = { share: s.weight, ordered: s.ordered, approval: s.approval, received: s.received, assumed: s.assumed };
    for (const k of Object.keys(part)) {
      e[k] += part[k] * share;
      e.counted[k] += part[k] * share * once;
    }
  };
  for (const s of slices) if (s.line?.reference) references.add(s.line.reference);
  const hand = engine.links[f.key]?.parts;
  if (hand) {
    const whole = { weight: 1, ordered: 0, approval: 0, received: 0, assumed: 0 };
    for (const s of slices) for (const k of ['ordered', 'approval', 'received', 'assumed']) whole[k] += s[k];
    const auto = hand.filter((p) => p.fy == null);
    const set = hand.filter((p) => p.fy != null).sort((a, c) => a.fy - c.fy);
    for (const p of auto) for (const s of slices) add(lineOfId(engine, p.id), p.id, s.fy, 'hand', s, p.share);
    // Years set by hand: what is received fills the oldest year first.
    const setShare = set.reduce((n, p) => n + p.share, 0);
    let left = whole.received * setShare;
    for (const fy of [...new Set(set.map((p) => p.fy))]) {
      const of = set.filter((p) => p.fy === fy);
      const share = of.reduce((n, p) => n + p.share, 0);
      const last = fy === set[set.length - 1].fy;
      const take = last ? left : Math.min(left, num(f.amount) * share);
      left -= take;
      for (const p of of) {
        const received = take * (p.share / share);
        const part = {
          weight: p.share, received, ordered: f.state === 'completed' ? received : whole.ordered * p.share, approval: whole.approval * p.share,
          assumed: whole.received ? whole.assumed * (received / whole.received) : 0,
        };
        add(lineOfId(engine, p.id), p.id, fy, 'hand', part, 1);
      }
    }
    const rest = 1 - hand.reduce((n, p) => n + p.share, 0);
    if (rest > 0.0005) for (const s of slices) add(null, '', s.fy, 'none', s, rest);
  } else {
    for (const s of slices) {
      const got = s.line ? idsOfPoLine(engine, s.line, f.description) : { lines: [], unknown: [] };
      for (const id of got.unknown) unknown.add(id);
      if (got.lines.length) {
        for (const line of got.lines) add(line, line.id, s.fy, 'ref', s, 1 / got.lines.length);
        continue;
      }
      const rules = rulesFor(engine, f, s.fy);
      if (rules.length) for (const line of rules) add(line, line.id, s.fy, 'rule', s, 1, 1 / rules.length);
      else add(null, '', s.fy, 'none', s, 1);
    }
  }
  const list = [...entries.values()].map((e) => ({ ...e, ordered: round(e.ordered), approval: round(e.approval), received: round(e.received), assumed: round(e.assumed) }));
  // A link made by hand to an ID no line has any more: said as such, and nothing of the PO is lost.
  for (const e of list) if (!e.line && e.id) unknown.add(e.id);
  const ids = [...new Set(list.filter((e) => e.line).map((e) => e.line.id))];
  const hows = new Set(list.filter((e) => e.line).map((e) => e.how));
  const out = {
    entries: list, read, missing, unknown: [...unknown], references: [...references], ids, split: ids.length > 1,
    how: hand ? 'hand' : hows.has('ref') ? 'ref' : hows.has('rule') ? 'rule' : 'none',
  };
  engine.allocated.set(f, out);
  return out;
}

// What a link made by hand starts from: the PO's own, else the parts of the automatic one, one per line and year.
export function partsFor(engine, f) {
  const hand = engine.links[f.key]?.parts;
  if (hand) return hand.map((p) => ({ ...p }));
  const a = allocate(engine, f);
  const on = a.entries.filter((e) => e.line);
  const years = new Set(a.entries.map((e) => e.fy));
  return on.map((e) => ({ id: e.id, share: e.counted.share, fy: years.size > 1 ? e.fy : null }));
}

// ---------------------------------------------------------------- what is left

// A fiscal year's days, and how much of it is gone on `today`.
export function yearSpan(fy, fyStart, today) {
  const year = fiscalYear(`${fy}-${String(fyStart).padStart(2, '0')}-01`, fyStart);
  const [from, to] = [Date.parse(`${year.from}T00:00:00`), Date.parse(`${year.to}T23:59:59`)];
  return { ...year, timeShare: Math.min(1, Math.max(0, (Date.parse(`${today}T12:00:00`) - from) / (to - from))) };
}

export const baseOf = (line, fy) => {
  const y = line?.years?.[fy];
  return y?.forecast != null ? { base: y.forecast, kind: 'forecast' } : y?.budget != null ? { base: y.budget, kind: 'budget' } : { base: null, kind: null };
};

// The amounts of the lines with a rule, one per fiscal year, as the departments' forecast compares with (lib/budgets.js).
export const ruleAmounts = (lines) => lines.filter((l) => l.rule).flatMap((l) => Object.keys(l.years)
  .map((y) => ({ fy: Number(y), amount: baseOf(l, y).base, dim: l.rule.dim, values: l.rule.values })).filter((x) => x.amount > 0));

const isOver = (used, base) => base != null && used - base > 0.004;
const levelOf = (used, base, alertPct) => (base == null ? 'none' : isOver(used, base) ? 'over' : base > 0 && atAlert(used, base, alertPct) ? 'alert' : 'ok');

// A line's figures in fiscal year `fy`: `ordered` (approved; POs closed early: what was received), `awaiting`, `received`
// (`assumed`: the part PO Boost takes as received, the PO having left Talentia's lists), `left` (base less received), `level`
// ('over', 'alert' at `alertPct` %, 'ok', 'none' without an amount), `orderedOver`: how much more is ordered than the line has,
// and its year-end projection (lib/budgets.js).
function figures(use, { year, alertPct }) {
  for (const k of ['ordered', 'awaiting', 'received', 'assumed']) use[k] = round(use[k]);
  const engaged = round(use.ordered + (use.line.pending ? use.awaiting : 0));
  const p = projection({ committed: engaged, received: use.received, timeShare: year.timeShare });
  return {
    ...use, engaged, count: use.pos.length, left: use.base == null ? null : round(use.base - use.received), share: use.base > 0 ? use.received / use.base : null,
    level: levelOf(use.received, use.base, alertPct), orderedOver: isOver(engaged, use.base) ? round(engaged - use.base) : 0, orderedShare: use.base > 0 ? engaged / use.base : null,
    ...p, risk: levelOf(p.projection, use.base, alertPct),
  };
}
const emptyUse = (line, fy) => ({ line, fy, ...baseOf(line, fy), budget: line.years[fy]?.budget ?? null, forecast: line.years[fy]?.forecast ?? null, ordered: 0, awaiting: 0, received: 0, assumed: 0, pos: [] });

// Whether a PO counts at all: those being entered, refused or removed do not.
export const countsForBudget = (f) => f.state === 'open' || f.state === 'completed' || f.state === 'approval';

// The lines of fiscal year `fy` with what `facts` (every PO counted, any date) do to them, the POs to link, and the totals
// (each PO once). `others`: the lines with amounts in other years only and no PO this year.
export function bookView(engine, facts, { fy, today, alertPct = ALERT_DEFAULT } = {}) {
  const year = yearSpan(fy, engine.fyStart, today);
  const uses = new Map(engine.lines.map((l) => [l, emptyUse(l, fy)]));
  const totals = { ordered: 0, awaiting: 0, received: 0, assumed: 0, unlinked: 0, unlinkedReceived: 0 };
  const toLink = [];
  let unread = 0;
  for (const f of facts) {
    if (!countsForBudget(f)) continue;
    const a = allocate(engine, f);
    let here = false;
    let none = null;
    for (const e of a.entries) {
      if (e.fy !== fy) continue;
      here = true;
      if (!e.line) {
        none = none ? { ...none, ordered: none.ordered + e.ordered, approval: none.approval + e.approval, received: none.received + e.received, share: none.share + e.share } : e;
        continue;
      }
      const u = uses.get(e.line);
      u.ordered += e.ordered;
      u.awaiting += e.approval;
      u.received += e.received;
      u.assumed += e.assumed;
      u.pos.push({ fact: f, entry: e, allocation: a });
      totals.ordered += e.counted.ordered;
      totals.awaiting += e.counted.approval;
      totals.received += e.counted.received;
      totals.assumed += e.counted.assumed;
    }
    if (here && !a.read) unread += 1;
    if (none) {
      toLink.push({ fact: f, entry: none, allocation: a });
      totals.unlinked += none.ordered + none.approval;
      totals.unlinkedReceived += none.received;
    }
  }
  const all = [...uses.values()].map((u) => figures(u, { year, alertPct }));
  const shown = (u) => u.count > 0 || u.base != null || !Object.keys(u.line.years).length;
  const lines = all.filter(shown);
  for (const k of Object.keys(totals)) totals[k] = round(totals[k]);
  const withBase = lines.filter((u) => u.base != null);
  const sum = (key) => round(withBase.reduce((n, u) => n + u[key], 0));
  const base = sum('base');
  return {
    fy, year, lines, others: all.length - lines.length, toLink, unread,
    totals: {
      ...totals, budget: round(lines.reduce((n, u) => n + (u.budget || 0), 0)), forecast: round(lines.reduce((n, u) => n + (u.forecast || 0), 0)),
      base: withBase.length ? base : null, left: withBase.length ? sum('left') : null, withBase: withBase.length,
      over: lines.filter((u) => u.level === 'over').length, alert: lines.filter((u) => u.level === 'alert').length, orderedOver: lines.filter((u) => u.orderedOver).length,
    },
  };
}

// The lines worth a look: nothing left, nearly nothing left, or more ordered than they have; the most used first.
export const bookAlerts = (view) => view.lines.filter((u) => u.level === 'over' || u.level === 'alert' || u.orderedOver)
  .sort((a, b) => (b.level === 'over') - (a.level === 'over') || Math.max(b.share ?? 0, b.orderedShare ?? 0) - Math.max(a.share ?? 0, a.orderedShare ?? 0));

// What a PO about to be sent does to the lines it is on: `parts` ([{ reference, label, amount, date }]: its lines), `po` its
// supplier, department…: nothing of it is received yet, so it is what is ORDERED (and awaiting approval) with it that is set
// against what each line has. Every line it is on, `level` said by that; `unlinked`: what is on none.
export function bookImpact(engine, facts, { po, parts, today, alertPct = ALERT_DEFAULT }) {
  const by = new Map();
  let unlinked = 0;
  for (const p of parts) {
    const fy = referenceYear(p.reference) ?? yearOfDay(engine, p.date) ?? yearOfDay(engine, po.date) ?? yearOfDay(engine, today);
    const ids = idsOfPoLine(engine, p, po.description).lines;
    const on = ids.length ? ids : rulesFor(engine, po, fy);
    if (!on.length) unlinked += num(p.amount);
    for (const line of on) {
      const key = `${idKey(line.id)}|${fy}`;
      const e = by.get(key) || { line, fy, amount: 0 };
      e.amount += num(p.amount) / (ids.length || 1);
      by.set(key, e);
    }
  }
  const views = new Map();
  const list = [...by.values()].map((e) => {
    if (!views.has(e.fy)) views.set(e.fy, new Map(bookView(engine, facts, { fy: e.fy, today, alertPct }).lines.map((u) => [u.line, u])));
    const before = views.get(e.fy).get(e.line) || figures(emptyUse(e.line, e.fy), { year: yearSpan(e.fy, engine.fyStart, today), alertPct });
    const after = round(before.ordered + before.awaiting + e.amount);
    return { ...e, amount: round(e.amount), before, after, base: before.base, over: isOver(after, before.base) ? round(after - before.base) : 0, share: before.base > 0 ? after / before.base : null, level: levelOf(after, before.base, alertPct) };
  });
  return { lines: list, unlinked: round(unlinked) };
}

// ---------------------------------------------------------------- PO lines to read

// Which POs of fiscal year `fy` to read the lines of (Talentia, about 4 s each): those on no line first, then the others
// not linked by hand, then those kept without their dates (before 1.93) or read long ago; the largest first.
export function linesToRead(engine, facts, { fy, now = Date.now(), freshMs, max }) {
  const list = [];
  for (const f of facts) {
    if (!countsForBudget(f)) continue;
    const kept = engine.poLines[f.key];
    const failed = kept && !kept.lines?.length && ['failed', 'signedOut', 'stopped'].includes(kept.missing);
    const undated = !!kept?.lines?.length && !kept.lines.some((l) => 'date' in l);
    const old = !!kept && now - num(kept.at) > freshMs;
    if (kept && !failed && !undated && !old) continue;
    const a = allocate(engine, f);
    if (!a.entries.some((e) => e.fy === fy)) continue;
    const rank = kept && !failed ? 3 : a.how === 'none' ? 0 : a.how === 'hand' ? 2 : 1;
    list.push({ key: f.key, rank, amount: f.amount });
  }
  list.sort((a, b) => a.rank - b.rank || b.amount - a.amount);
  return { keys: list.slice(0, max).map((x) => x.key), left: Math.max(0, list.length - max) };
}

// ---------------------------------------------------------------- what earlier versions kept

// Earlier versions' own budget lines (lib/budgets.js: matched by supplier, department…) and budget file, as lines of the
// book: a line's name becomes its ID; the same name and rule in several years: one line; the same ID
// and year with another amount: a second line, "ID (2)". `fy`: the year of a file that says none.
export function linesFromOld({ lines = [], file = null, fy }) {
  const out = [];
  const byKey = new Map();
  const put = (line) => { out.push(line); byKey.set(idKey(line.id), line); };
  const numbered = (id, n) => (n === 1 ? id : `${id.slice(0, BOOK_LIMITS.id - 6)} (${n})`);
  const sameRule = (a, b) => JSON.stringify([a?.dim, [...(a?.values || [])].sort()]) === JSON.stringify([b?.dim, [...(b?.values || [])].sort()]);
  for (const l of lines) {
    const rule = { dim: l.dim, values: l.values };
    const amounts = { [l.fy]: { budget: l.amount, forecast: null } };
    const short = cleanText(l.name, BOOK_LIMITS.id);
    for (let n = 1; ; n += 1) {
      const id = numbered(short, n);
      const have = byKey.get(idKey(id));
      if (!have) {
        put(bookLineOf({ id, name: l.name.length > short.length ? l.name : '', years: amounts, rule, pending: l.pending, at: l.at }));
        break;
      }
      if (sameRule(have.rule, rule) && have.pending === (l.pending !== false) && !have.years[l.fy]) {
        Object.assign(have.years, amounts);
        break;
      }
    }
  }
  const year = file ? (isYear(file.year) ? Number(file.year) : fy) : null;
  for (const l of file?.lines || []) {
    for (let n = 1; ; n += 1) {
      const id = numbered(l.id, n);
      const have = byKey.get(idKey(id));
      if (!have) {
        put(bookLineOf({ id, name: l.label, years: { [year]: { budget: l.amount, forecast: null } }, at: file.at }));
        break;
      }
      if (!have.years[year] || have.years[year].budget === l.amount) {
        have.name ||= l.label;
        have.years[year] ||= { budget: l.amount, forecast: null };
        break;
      }
    }
  }
  return out;
}

// The book with lines added: one already there (by ID) keeps what it has, and gets only what it lacks (a name, a cost
// center, a year). { book, added, filled, present, full }.
export function addMissingLines(stored, lines, now = Date.now()) {
  const book = bookOf(stored);
  const next = [...book.lines];
  const at = new Map(next.map((l, i) => [idKey(l.id), i]));
  const count = { added: 0, filled: 0, present: 0, full: 0 };
  for (const l of lines) {
    const i = at.get(idKey(l.id));
    if (i == null) {
      if (next.length >= BOOK_LIMITS.lines) { count.full += 1; continue; }
      at.set(idKey(l.id), next.length);
      next.push({ ...l, at: l.at || now });
      count.added += 1;
      continue;
    }
    const have = next[i];
    const merged = { ...have, name: have.name || l.name, costCenter: have.costCenter || l.costCenter, years: { ...have.years } };
    for (const [y, a] of Object.entries(l.years)) merged.years[y] = { budget: have.years[y]?.budget ?? a.budget, forecast: have.years[y]?.forecast ?? a.forecast };
    if (JSON.stringify([merged.name, merged.costCenter, merged.years]) === JSON.stringify([have.name, have.costCenter, have.years])) count.present += 1;
    else { next[i] = merged; count.filled += 1; }
  }
  return { book: { ...book, lines: next }, ...count };
}

// The book once earlier versions' lines and file were taken in, or null when there is nothing to take in: done once for each
// (`converted`); what they kept is left as it is, for a return to an earlier version. `notice`: the lines were measured on
// what is ordered, and now are on what is received: said once.
export function convertedBook(stored, { oldLines, oldFile, fy, now = Date.now() }) {
  const book = bookOf(stored);
  const lines = book.converted.lines ? [] : budgetLinesOf(oldLines);
  const file = book.converted.file ? null : storedBudgetFile(oldFile);
  if (!lines.length && !file) return null;
  const { book: next } = addMissingLines(book, linesFromOld({ lines, file, fy }), now);
  return { ...next, converted: { lines: book.converted.lines || (lines.length ? now : 0), file: book.converted.file || (file ? now : 0) }, notice: book.notice || lines.length > 0 };
}

// ---------------------------------------------------------------- backups and files

// The lines as a backup holds them, and the links by company and PO number.
export const bookForFile = (stored) => bookOf(stored).lines.map(({ id, name, costCenter, years, rule, pending }) => ({
  id, ...(name ? { name } : {}), ...(costCenter ? { costCenter } : {}), ...(Object.keys(years).length ? { years } : {}), ...(rule ? { rule } : {}), ...(pending ? {} : { pending: false }),
}));
export const linksForFile = (stored) => Object.entries(linksOf(stored).pos).map(([key, l]) => {
  const i = key.lastIndexOf('|');
  return { company: key.slice(0, i), number: key.slice(i + 1), parts: l.parts.map((p) => ({ id: p.id, share: Math.round(p.share * 1e6) / 1e6, ...(p.fy ? { fy: p.fy } : {}) })) };
});

// Both read back strictly (`fail(where)` throws for anything damaged).
export function readBook(v, { fail }) {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > BOOK_LIMITS.lines) fail({ part: 'budgetBook' });
  const seen = new Set();
  return v.map((x, i) => {
    const line = bookLineOf({ ...(isMap(x) ? x : {}), at: 0 });
    if (!line || seen.has(idKey(line.id))) fail({ part: 'budgetBook', index: i + 1 });
    seen.add(idKey(line.id));
    return line;
  });
}
export function readLinks(v, { fail }) {
  if (v == null) return {};
  if (!Array.isArray(v) || v.length > BOOK_LIMITS.links) fail({ part: 'budgetLinks' });
  const pos = {};
  v.forEach((x, i) => {
    const key = `${x?.company ?? ''}|${x?.number ?? ''}`;
    const parts = partsOf(x?.parts);
    if (!isPoKey(key) || !parts.length || parts.length !== x.parts.length || pos[key]) fail({ part: 'budgetLinks', index: i + 1 });
    pos[key] = { parts, at: 0 };
  });
  return pos;
}
// The links with a file's added: a PO linked here keeps its own. { links, added, present, full }.
export function addMissingLinks(stored, pos, now = Date.now()) {
  const next = { ...linksOf(stored).pos };
  const count = { added: 0, present: 0, full: 0 };
  let n = Object.keys(next).length;
  for (const [key, l] of Object.entries(pos)) {
    if (next[key]) count.present += 1;
    else if (n >= BOOK_LIMITS.links) count.full += 1;
    else { next[key] = { ...l, at: l.at || now }; n += 1; count.added += 1; }
  }
  return { links: { v: 1, pos: next }, ...count };
}
