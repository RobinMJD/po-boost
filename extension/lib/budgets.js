// Budgets (1.22).
//   VDoc's budgets: the figures a PO's VDoc page shows (lib/vdoc/parse.js: "Budget Global" per cost centre or project, and
//   per category), as last seen (store.KEYS.vdocBudgets). VDoc's data: never in backups. A PO's page shows the budgets of
//   its own company and year (observed 2026-11-28: one cost centre's budget differs on POs dated 2024, 2025 and 2026, and
//   between companies), so each is kept per company and year, the year of the PO's date (1.44.1). Figures kept before
//   (`v: 1`) did not say which year they were: left out.
//     { v: 2, rows: { "100001|2026|global|C10001 / P10001": { kind, name, company, companyName, year, budget, committed,
//       usedPct, available, at, po } } }
//   Budget lines: the user's own (store.KEYS.budgets, in backups): a name, a fiscal year, an amount, the POs it covers (all,
//   or those of some suppliers, departments, cost centres, projects or natures), and whether POs awaiting approval count.
//     { v: 1, lines: [{ id, name, fy, amount, dim, values: [code], pending, at }] }
//   A line's use: what approved POs of its fiscal year commit (lib/insights.js `ordered`), plus those awaiting approval
//   when it says so, over everyone's POs PO Boost saw in Talentia's lists (the ledger).
import { fiscalYear } from './insights.js';

export const VB_LIMITS = Object.freeze({ rows: 300, days: 400 });
export const BUDGET_LIMITS = Object.freeze({ lines: 100, name: 60, values: 50, amount: 1e12 });
export const BUDGET_DIMS = Object.freeze(['all', 'supplier', 'department', 'costCenter', 'project', 'nature']);
export const ALERT_DEFAULT = 90;
const DAY = 864e5;

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
// An empty VDoc cell (null or '') is no figure, not 0.
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const round = (n) => Math.round(n * 100) / 100;
const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// ---------------------------------------------------------------- VDoc's budgets

// The year of a VDoc date ("26/11/2026"), or null.
const vdocYear = (date) => {
  const m = /^\d{2}\/\d{2}\/(\d{4})$/.exec(text(date, 20));
  return m ? Number(m[1]) : null;
};
const isV2 = (stored) => stored?.v === 2 && isMap(stored.rows);

// The figures `doc` (a parsed VDoc order page of PO `po`) shows, added to what is kept, under the PO's company and year.
// Returns null when nothing changes, or when the page does not say the PO's date (its year would be a guess).
export function recordVdocBudgets(stored, doc, now = Date.now()) {
  const groups = [['global', doc?.budget?.global], ['category', doc?.budget?.categories]];
  const year = vdocYear(doc?.details?.date);
  if (!year) return null;
  const [companyCode, ...rest] = text(doc?.details?.company, 120).split(' - ');
  const company = text(companyCode, 20);
  const companyName = text(rest.join(' - '), 100);
  const rows = isV2(stored) ? { ...stored.rows } : {};
  let changed = false;
  for (const [kind, list] of groups) {
    for (const r of Array.isArray(list) ? list : []) {
      const name = text(r?.name, 120);
      if (!name || num(r.budget) == null) continue;
      const row = {
        kind, name, company, companyName, year, budget: round(num(r.budget)), committed: round(num(r.committed) ?? 0), usedPct: num(r.usedPct),
        available: num(r.available), po: text(doc?.poNumber, 20),
      };
      const key = `${company}|${year}|${kind}|${name}`;
      const old = rows[key];
      if (old && ['budget', 'committed', 'usedPct', 'available', 'po'].every((k) => old[k] === row[k]) && now - old.at < DAY) continue;
      rows[key] = { ...row, at: now };
      changed = true;
    }
  }
  return changed ? { v: 2, rows } : null;
}

// The budgets kept: the latest year first, then the most used.
export function vdocBudgetsOf(stored) {
  return Object.values(isV2(stored) ? stored.rows : {}).filter((r) => isMap(r) && r.name && Number.isInteger(r.year) && num(r.budget) != null)
    .sort((a, b) => b.year - a.year || (b.usedPct ?? -1) - (a.usedPct ?? -1) || a.name.localeCompare(b.name) || String(a.company).localeCompare(String(b.company)));
}

// Rows not seen for VB_LIMITS.days go, and past VB_LIMITS.rows those seen longest ago (at start); figures of an earlier
// version (no year) go.
export function compactVdocBudgets(stored, now = Date.now()) {
  if (!isMap(stored?.rows)) return stored;
  if (!isV2(stored)) return { v: 2, rows: {} };
  const all = Object.entries(stored.rows);
  const kept = all.filter(([, r]) => isMap(r) && now - (Number(r.at) || 0) <= VB_LIMITS.days * DAY).sort((a, b) => b[1].at - a[1].at).slice(0, VB_LIMITS.rows);
  return kept.length === all.length ? stored : { v: 2, rows: Object.fromEntries(kept) };
}

// ---------------------------------------------------------------- budget lines

// One line, read strictly; null when it cannot be one.
export function budgetLineOf(v) {
  if (!isMap(v)) return null;
  const name = text(v.name, BUDGET_LIMITS.name);
  const fy = Number(v.fy);
  const amount = num(v.amount);
  if (!name || !Number.isInteger(fy) || fy < 2000 || fy > 2100 || amount == null || amount <= 0 || amount > BUDGET_LIMITS.amount) return null;
  const dim = BUDGET_DIMS.includes(v.dim) ? v.dim : 'all';
  const values = dim === 'all' ? [] : [...new Set((Array.isArray(v.values) ? v.values : []).map((x) => text(x, 120)).filter(Boolean))].slice(0, BUDGET_LIMITS.values);
  if (dim !== 'all' && !values.length) return null;
  return {
    id: typeof v.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v.id) ? v.id : `b_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
    name, fy, amount: round(amount), dim, values, pending: v.pending === true, at: Number(v.at) || 0,
  };
}

export function budgetLinesOf(stored) {
  const seen = new Set();
  const lines = [];
  for (const v of Array.isArray(stored?.lines) ? stored.lines : []) {
    const line = budgetLineOf(v);
    if (!line || seen.has(line.id)) continue;
    seen.add(line.id);
    lines.push(line);
    if (lines.length >= BUDGET_LIMITS.lines) break;
  }
  return lines;
}

// The lines with `line` added or changed (by id), or removed (`line` null, `id` given).
export function withBudgetLine(stored, line, { id = line?.id, now = Date.now() } = {}) {
  const lines = budgetLinesOf(stored).filter((l) => l.id !== id);
  if (line) {
    const clean = budgetLineOf({ ...line, at: now });
    if (clean) lines.push(clean);
  }
  return { v: 1, lines: lines.slice(0, BUDGET_LIMITS.lines) };
}

// Whether PO `f` (lib/insights.js facts) is one `line` covers.
const covers = (line, f) => line.dim === 'all'
  || line.values.includes(line.dim === 'supplier' ? f.supplierCode || f.supplier : String(f[line.dim] || ''));

// Whether `used` is `alertPct` % of `amount` or more, in cents: 570 of 1,000 is 57 % (as a share, 56.99999999999999).
const atAlert = (used, amount, alertPct) => Math.round(used * 100) * 100 >= alertPct * Math.round(amount * 100);

// A line's fiscal year: its days, and how much of it is gone on `today`.
export function lineYear(line, fyStart, today) {
  const year = fiscalYear(`${line.fy}-${String(fyStart).padStart(2, '0')}-01`, fyStart);
  const span = Date.parse(`${year.to}T23:59:59`) - Date.parse(`${year.from}T00:00:00`);
  const gone = Math.min(1, Math.max(0, (Date.parse(`${today}T12:00:00`) - Date.parse(`${year.from}T00:00:00`)) / span));
  return { ...year, timeShare: gone };
}

// What `line` has used of its amount: from `facts` (everyone's POs, lib/insights.js factsOf), its fiscal year starting in
// month `fyStart`. `level`: 'over' (above its amount), 'alert' (at `alertPct` or more), else 'ok'. 1.66: the POs it counts
// (`approved`, `awaiting`: those awaiting approval, counted or not) and what is received on the approved ones.
export function budgetUse(line, facts, { fyStart = 1, today, alertPct = ALERT_DEFAULT } = {}) {
  const year = lineYear(line, fyStart, today);
  let ordered = 0;
  let pending = 0;
  let received = 0;
  let count = 0;
  const approved = [];
  const awaiting = [];
  for (const f of facts) {
    if (!f.date || f.date < year.from || f.date > year.to || !covers(line, f)) continue;
    if (f.state === 'gone' || f.state === 'other') continue;
    ordered += f.ordered;
    pending += f.approval;
    received += f.received;
    if (f.ordered > 0 || (line.pending && f.approval > 0)) count += 1;
    if (f.ordered > 0) approved.push(f);
    if (f.approval > 0) awaiting.push(f);
  }
  const used = round(ordered + (line.pending ? pending : 0));
  const share = used / line.amount;
  return {
    line, year, ordered: round(ordered), pending: round(pending), used, remaining: round(line.amount - used), share, count,
    level: levelOf(used, line.amount, alertPct), received: round(received), approved, awaiting,
  };
}

const levelOf = (used, amount, alertPct) => (used / amount > 1 + 1e-9 ? 'over' : atAlert(used, amount, alertPct) ? 'alert' : 'ok');

// The lines at the alert level or over, most used first.
export function budgetAlerts(lines, facts, options) {
  return lines.map((l) => budgetUse(l, facts, options)).filter((u) => u.level !== 'ok').sort((a, b) => b.share - a.share);
}

// What a PO about to be sent would do to the lines covering it (`po`: { supplier, department, costCenter, project, nature,
// amount, date }): those it brings to the alert level or over, with their use before and after it.
export function budgetImpact(lines, facts, po, options) {
  const fact = { supplierCode: po.supplier || '', supplier: po.supplier || '', department: po.department || '', costCenter: po.costCenter || '', project: po.project || '', nature: po.nature || '' };
  return lines.filter((l) => covers(l, fact)).map((l) => {
    const before = budgetUse(l, facts, options);
    if (!po.date || po.date < before.year.from || po.date > before.year.to) return null;
    // Sent, it awaits approval: it counts for a line that counts those, and for the others once approved.
    const after = round(before.ordered + (l.pending ? before.pending : 0) + Number(po.amount || 0));
    const share = after / l.amount;
    const level = share > 1 + 1e-9 ? 'over' : atAlert(after, l.amount, options?.alertPct ?? ALERT_DEFAULT) ? 'alert' : 'ok';
    return level === 'ok' ? null : { line: l, before, after, share, level };
  }).filter(Boolean);
}

// ---------------------------------------------------------------- forecast (1.66)

// The share of a fiscal year the pace counts at least: its first month in full, so that a few days do not make a year.
export const FORECAST_MIN_SHARE = 1 / 12;

// Where spending ends a fiscal year at the current pace, `timeShare` of it gone (0 to 1): what was received so far ÷ the
// share of the year gone (`pace`), plus the open commitments that will land beyond what that pace already expects
// (`beyond`): never less than what is committed (`committed`: approved, and awaiting approval when counted). Once the
// year is over: what is committed. `paceShare`: the share of the year the pace counted.
export function projection({ committed, received, timeShare }) {
  if (timeShare >= 1) return { projection: round(committed), pace: round(received), beyond: 0, paceShare: 1 };
  const paceShare = Math.max(FORECAST_MIN_SHARE, timeShare);
  const pace = round(received / paceShare);
  const beyond = round(Math.max(0, committed - pace));
  return { projection: round(pace + beyond), pace, beyond, paceShare };
}

// A line's forecast: its use (budgetUse), its year-end projection and where that puts it against its amount: 'over'
// (above it), 'alert' (at the alert level or more): at risk; else 'ok'.
export function budgetForecast(line, facts, options = {}) {
  const use = budgetUse(line, facts, options);
  const p = projection({ committed: use.used, received: use.received, timeShare: use.year.timeShare });
  return { ...use, ...p, projectedShare: p.projection / line.amount, risk: levelOf(p.projection, line.amount, options.alertPct ?? ALERT_DEFAULT) };
}

// The forecast of each department this fiscal year (`facts`: the POs counted, any date): committed so far (approved and
// awaiting approval), received, the projection, and the budget of the lines naming that department alone, of that year
// (none: no risk said). The largest projection first.
export function departmentForecast(facts, { fyStart = 1, today, lines = [], alertPct = ALERT_DEFAULT } = {}) {
  const year = fiscalYear(today, fyStart);
  const { timeShare } = lineYear({ fy: year.first }, fyStart, today);
  const groups = new Map();
  for (const f of facts) {
    if (!f.date || f.date < year.from || f.date > year.to || f.state === 'gone' || f.state === 'other') continue;
    if (!(f.ordered > 0 || f.approval > 0)) continue;
    const key = String(f.department || '');
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, committed: 0, received: 0, facts: [] }));
    g.committed += f.ordered + f.approval;
    g.received += f.received;
    g.facts.push(f);
  }
  const budgetOf = (key) => {
    const own = lines.filter((l) => l.fy === year.first && l.dim === 'department' && l.values.length === 1 && l.values[0] === key);
    return own.length ? round(own.reduce((n, l) => n + l.amount, 0)) : null;
  };
  return [...groups.values()].map((g) => {
    const p = projection({ committed: round(g.committed), received: round(g.received), timeShare });
    const budget = g.key ? budgetOf(g.key) : null;
    return {
      ...g, committed: round(g.committed), received: round(g.received), ...p, year, timeShare, budget,
      risk: budget ? levelOf(p.projection, budget, alertPct) : null,
    };
  }).sort((a, b) => b.projection - a.projection || a.key.localeCompare(b.key));
}

// ---------------------------------------------------------------- backups

// The lines as a backup holds them (no ids: each import makes its own).
export const budgetLinesForFile = (stored) => budgetLinesOf(stored).map(({ name, fy, amount, dim, values, pending }) => ({ name, fy, amount, dim, values, pending }));

// A backup's lines, read strictly (`fail(where)` throws for anything damaged).
export function readBudgetLines(v, { fail }) {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > BUDGET_LIMITS.lines) fail({ part: 'budgets' });
  return v.map((x, i) => {
    const line = budgetLineOf({ ...(isMap(x) ? x : {}), id: undefined });
    if (!line) fail({ part: 'budgets', index: i + 1 });
    return line;
  });
}

// A line is already here when one has the same name and fiscal year: the file's others are added, as long as there is room.
export function planBudgetLines(fileLines, stored) {
  const here = budgetLinesOf(stored);
  const key = (l) => `${l.name.toLocaleLowerCase()}|${l.fy}`;
  const have = new Set(here.map(key));
  const add = [];
  let present = 0;
  for (const l of fileLines) {
    if (have.has(key(l))) present += 1;
    else if (here.length + add.length < BUDGET_LIMITS.lines) {
      have.add(key(l));
      add.push(l);
    }
  }
  return { add, present, full: fileLines.length - present - add.length };
}
