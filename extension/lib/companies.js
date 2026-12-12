// The companies PO Boost lists (1.71), without UI. Talentia's criteria page names up to five companies at once
// (fkSociete1 … fkSociete5): its lists then hold all their POs in one answer, each row saying its company (fkSociete). The
// companies a user may use are those its company field offers (its dropdown, listMethod getSocietesValidesWithFamilleSecurite,
// observed 2026-12-11: [{ ukCode, libelleSociete }]). The user chooses among them in Settings & help (`companies`: the codes
// chosen, null = all of them, the default); Talentia not saying them, the user's own company only.
// A set of companies read together is kept as one "scope": its codes sorted, joined by "," (one company's scope is its
// code: what earlier versions kept by company stays as it was).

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
