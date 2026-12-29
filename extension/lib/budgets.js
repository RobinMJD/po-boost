// Budgets of earlier versions, and forecasts (1.22). Since 1.93 the budget lines are lib/budget-book.js's; this holds
//   - what earlier versions kept, read to convert it (store.KEYS.budgets, and older backups): a name, a fiscal year, an
//     amount, the POs it covers (all, or those of some suppliers, departments, cost centers, projects or natures), and
//     whether POs awaiting approval count:
//     { v: 1, lines: [{ id, name, fy, amount, dim, values: [code], pending, at }] }
//   - the year-end projection, and each department's forecast.
import { fiscalYear } from './insights.js';

export const BUDGET_LIMITS = Object.freeze({ lines: 100, name: 60, values: 50, amount: 1e12 });
export const BUDGET_DIMS = Object.freeze(['all', 'supplier', 'department', 'costCenter', 'project', 'nature']);
export const ALERT_DEFAULT = 90;

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const round = (n) => Math.round(n * 100) / 100;
const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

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

// Whether `used` is `alertPct` % of `amount` or more, in cents: 570 of 1,000 is 57 % (as a share, 56.99999999999999).
export const atAlert = (used, amount, alertPct) => Math.round(used * 100) * 100 >= alertPct * Math.round(amount * 100);

// A line's fiscal year: its days, and how much of it is gone on `today`.
export function lineYear(line, fyStart, today) {
  const year = fiscalYear(`${line.fy}-${String(fyStart).padStart(2, '0')}-01`, fyStart);
  const span = Date.parse(`${year.to}T23:59:59`) - Date.parse(`${year.from}T00:00:00`);
  const gone = Math.min(1, Math.max(0, (Date.parse(`${today}T12:00:00`) - Date.parse(`${year.from}T00:00:00`)) / span));
  return { ...year, timeShare: gone };
}

const levelOf = (used, amount, alertPct) => (used / amount > 1 + 1e-9 ? 'over' : atAlert(used, amount, alertPct) ? 'alert' : 'ok');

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

// What a PO still commits: its order, less what closing it released, plus what awaits approval.
export const committedOf = (f) => (Number(f.ordered) || 0) - (Number(f.released) || 0) + (Number(f.approval) || 0);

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
    g.committed += committedOf(f);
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

// An older backup's lines, read strictly (`fail(where)` throws for anything damaged).
export function readBudgetLines(v, { fail }) {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > BUDGET_LIMITS.lines) fail({ part: 'budgets' });
  return v.map((x, i) => {
    const line = budgetLineOf({ ...(isMap(x) ? x : {}), id: undefined });
    if (!line) fail({ part: 'budgets', index: i + 1 });
    return line;
  });
}
