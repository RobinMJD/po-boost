// The companies PO Boost lists (1.71), without UI. Talentia's criteria page names up to five companies at once
// (fkSociete1 … fkSociete5): its lists then hold all their POs in one answer, each row saying its company (fkSociete). The
// companies a user may use are those its company field offers (its dropdown, listMethod getSocietesValidesWithFamilleSecurite,
// observed 2026-12-11: [{ ukCode, libelleSociete }]). The user chooses among them in Settings & help (`companies`: the codes
// chosen, null = all of them, the default); Talentia not saying them, the user's own company only.
// A set of companies read together is kept as one "scope": its codes sorted, joined by "," (one company's scope is its
// code: what earlier versions kept by company stays as it was).

import { recall, remember } from './prefs-memory.js';

// Companies one criteria post names at most (Talentia's five fields).
export const COMPANIES_PER_READ = 5;
// Companies kept at most (choices and the setting).
export const MAX_COMPANIES = 50;
const CODE = /^[A-Za-z0-9_.-]{1,20}$/;
const NAME_MAX = 120;

export const isCompanyCode = (v) => typeof v === 'string' && CODE.test(v);

// The companies Talentia's company field offers: [{ code, name }], in its order, each once (MAX_COMPANIES at most).
// `data`: its answer ({ data: [...] }) or its rows.
export function companyChoicesOf(data) {
  const rows = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
  const out = [];
  const seen = new Set();
  for (const r of rows) {
    const code = String(r?.ukCode ?? r?.code ?? '').trim();
    if (!isCompanyCode(code) || seen.has(code)) continue;
    seen.add(code);
    out.push({ code, name: String(r?.libelleSociete ?? r?.libelle ?? r?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) });
    if (out.length >= MAX_COMPANIES) break;
  }
  return out;
}

// "CODE - NAME" (the code alone without a name).
export const companyLabel = (c) => (c?.name ? `${c.code} - ${c.name}` : String(c?.code ?? ''));

// The `companies` setting: the codes chosen (each once, MAX_COMPANIES at most), or null (all, the default).
export function companiesSetting(v) {
  if (!Array.isArray(v)) return null;
  const codes = [...new Set(v.filter(isCompanyCode))].slice(0, MAX_COMPANIES);
  return codes.length ? codes : null;
}

// The companies to list: those chosen among those offered (`available`: codes, in Talentia's order) and the company
// connected to (`main`, first), all of them when none is chosen (or none of those chosen is offered any more); Talentia
// not saying which (`available` empty), the company connected to.
export function chosenCompanies({ chosen = null, available = [], main = '' } = {}) {
  const offered = [...new Set((Array.isArray(available) ? available : []).filter(isCompanyCode))];
  if (!offered.length) return isCompanyCode(main) ? [main] : [];
  const ordered = isCompanyCode(main) ? [main, ...offered.filter((c) => c !== main)] : offered;
  const wanted = companiesSetting(chosen);
  const picked = wanted ? ordered.filter((c) => wanted.includes(c)) : [];
  return picked.length ? picked : ordered;
}

// A set of companies as one key: its codes sorted, joined by "," ('' for none).
export const scopeKey = (companies) => [...new Set((Array.isArray(companies) ? companies : [companies]).map((c) => String(c ?? '').trim()).filter(Boolean))].sort().join(',');
// The companies of a scope key.
export const scopeCompanies = (scope) => String(scope ?? '').split(',').map((c) => c.trim()).filter(Boolean);
// Whether a PO of `company` is in `scope` ('' = every company).
export function inScope(scope, company) {
  const s = String(scope ?? '');
  if (!s) return true;
  const c = String(company ?? '');
  return s === c || (s.includes(',') && scopeCompanies(s).includes(c));
}

// The companies in criteria posts of COMPANIES_PER_READ at most, in their order.
export function companyBatches(companies, size = COMPANIES_PER_READ) {
  const list = [...new Set((Array.isArray(companies) ? companies : [companies]).filter(Boolean).map(String))];
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// ----- Company filters (1.84): any set of the companies listed, not only one or all.
// A filter keeps the codes picked, sorted, each once; [] (nothing kept) = every company listed. Purchase orders keep theirs
// as `orders.company`, the Finance pages share `finance.company` (lib/prefs-memory.js).
export const COMPANY_FILTER_KEYS = Object.freeze(['orders.company', 'finance.company']);

// A filter's codes from what was kept or said: a list, or a text (one code, as earlier versions kept it, or "A,B" as an
// address says it); '', 'all', null and anything else: [] (all). Odd codes are left out.
export function companyPicks(v) {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [];
  const codes = new Set();
  for (const c of list) {
    const code = typeof c === 'string' ? c.trim() : '';
    if (code && code !== 'all' && isCompanyCode(code)) codes.add(code);
  }
  return [...codes].sort().slice(0, MAX_COMPANIES);
}

// What a filter kept by an earlier version becomes (one time): one company a list of one, "all" (or nothing) null
// (forgotten: all). A list stays as it is, tidied.
export function migratedPicks(v) {
  const codes = companyPicks(v);
  return codes.length ? codes : null;
}

// The codes picked that count among the companies listed (`scope`, its key), sorted: [] when none of them is listed, when
// every one listed is picked, or with one company listed (all of them, then).
export function picksIn(picks, scope) {
  const listed = scopeCompanies(scope);
  if (listed.length < 2) return [];
  const wanted = new Set(companyPicks(picks));
  const on = listed.filter((c) => wanted.has(c));
  return on.length && on.length < listed.length ? on.sort() : [];
}

// The scope a filter counts: the companies picked among those listed, as one key; every one listed when none is.
export function pickedScope(picks, scope) {
  const on = picksIn(picks, scope);
  return on.length ? scopeKey(on) : String(scope ?? '');
}

// The picks after a change in the filter: `code` ticked (`on`) or unticked, from `picks` among `listed` (codes). Every one
// ticked: [] (all). The last one cannot be unticked (a filter showing nothing): the picks stay as they were.
export function togglePick(picks, code, on, listed) {
  const all = scopeCompanies(Array.isArray(listed) ? listed.join(',') : listed);
  const now = companyPicks(picks).filter((c) => all.includes(c));
  const ticked = new Set(now.length ? now : all);
  if (on) ticked.add(code);
  else ticked.delete(code);
  const next = all.filter((c) => ticked.has(c));
  if (!next.length) return now;
  return next.length === all.length ? [] : next.sort();
}

// A quick test whether a PO's company is among those picked (null: every company), for long lists (10k+ POs).
export function pickTest(picks) {
  const codes = companyPicks(picks);
  if (!codes.length) return null;
  const set = new Set(codes);
  return (company) => set.has(String(company ?? ''));
}

// One time (1.84, app.js): what earlier versions kept, one company or all, becomes a list (one company: a list of one;
// all: nothing kept). Reading tidies it as well, so a backup of an earlier version reads the same.
export function migrateCompanyFilters() {
  for (const key of COMPANY_FILTER_KEYS) {
    const v = recall(key);
    if (v != null && !Array.isArray(v)) remember(key, migratedPicks(v));
  }
}
