// The test copy of Talentia's pages and answers (./fixtures, synthetic, templated with {{CSRF}}, {{SID}}, {{PO_ID}}, …),
// read through the reader the host sets: the files in Node (dev/mock-talentia), the package's own in the demo
// (lib/demo/engine.js). Every value in them is made up.

// Every fixture, for a host that cannot list a folder (the demo reads them all before it starts).
export const FIXTURE_NAMES = Object.freeze([
  "attachments-list.json",
  "attachments-page.html",
  "consultation-500.html",
  "consultation-articles.json",
  "consultation-categories.json",
  "consultation-services-search.json",
  "consultation-services.json",
  "consultation-subcategories.json",
  "consultation-suppliers-search.json",
  "consultation-suppliers.json",
  "create-page.html",
  "dropdown-isReceptionManuelle.json",
  "dropdown-nature.json",
  "dropdown-typeTiers.json",
  "dropdown-unit.json",
  "error-403.html",
  "function-page.html",
  "lines-page.html",
  "lines-read-new.tswe",
  "lines-read-view.tswe",
  "list-empty.tswe",
  "list-one.tswe",
  "list-page.html",
  "listaction.json",
  "login-page.html",
  "menu-function.json",
  "onEngdeLoad.xml",
  "oncomboFkCodeServicechange.xml",
  "oncomboFkFournisseurchange.xml",
  "oncomboNaturechange.xml",
  "portal-context.json",
  "portal-myapps.html",
  "table-action-500.html",
  "updates-article.json",
  "updates-category.json",
  "updates-family.json",
  "updates-libelle.json",
  "updates-price.json",
  "updates-quantity.json",
  "updates-submit.json",
  "updates-unit.json",
  "vdoc-document.html",
  "vdoc-list-row.html",
  "vdoc-list-table.html",
  "vdoc-list.html",
  "view-page.html"
]);
// The made-up host absolute links of the fixtures point to; render() points them to the mock instead.
export const REAL_ORIGIN = 'https://talentia.example';

let reader = null;
const cache = new Map();

// `read(name)`: a fixture's text, synchronously.
export function setFixtureReader(read) {
  reader = read;
  cache.clear();
}

export function fixture(name) {
  let text = cache.get(name);
  if (text === undefined) {
    text = reader?.(name);
    if (typeof text !== 'string') throw new Error(`Fixture ${name} is not loaded.`);
    cache.set(name, text);
  }
  return text;
}

const pad = (n, w = 2) => String(n).padStart(w, '0');

export function dateParts(d = new Date()) {
  const y = d.getFullYear();
  const m = pad(d.getMonth() + 1);
  const day = pad(d.getDate());
  return {
    iso: `${y}-${m}-${day}`,
    fr: `${day}/${m}/${y}`,
    dash: `${day}-${m}-${y}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`,
  };
}

export const isoToFr = (iso) => (/^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '') || []).slice(1).reverse().join('/');

export function frToIso(fr) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(fr || '');
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
}

export function isValidFrDate(fr) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(fr || '');
  if (!m) return false;
  const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  return d.getFullYear() === Number(m[3]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[1]);
}

// Replaces {{NAME}} placeholders (unknown ones are kept) and points links to the fixtures' host at
// `origin`, so a page opened from the mock never leaves it.
export function render(text, vars = {}, origin = null) {
  const today = dateParts();
  const all = { TODAY_ISO: today.iso, TODAY_FR: today.fr, TODAY_DASH: today.dash, ...vars };
  let out = text.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (all[k] == null ? m : String(all[k])));
  if (origin) out = out.split(REAL_ORIGIN).join(origin);
  return out;
}

// x-tswe-json / x-tswe-list may contain array elisions ("[1,,3]", "[1,]"): each gap is a null.
export function parseTswe(text) {
  try {
    return JSON.parse(text);
  } catch {
    // fall through to the elision-tolerant pass
  }
  let out = '';
  let prev = '';
  const re = /"(?:[^"\\]|\\.)*"|[,[\]{}:]|\s+|[^"[\]{},:\s]+/g;
  let m;
  while ((m = re.exec(text))) {
    const tok = m[0];
    if ((tok === ',' && (prev === ',' || prev === '[')) || (tok === ']' && prev === ',')) out += 'null';
    out += tok;
    if (!/^\s+$/.test(tok)) prev = tok;
  }
  return JSON.parse(out);
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Talentia's XML callbacks escape non-ASCII characters as numeric entities ("d&#233;faut").
export function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
    .replace(/[^\x00-\x7f]/gu, (c) => `&#${c.codePointAt(0)};`);
}

export const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
