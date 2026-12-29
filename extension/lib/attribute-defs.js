// Attributes of POs (1.97): what they are and how their values are written, one spelling per value. The organization's
// come from its settings (the optional `attributes` section, attributesOf below), the user's own from this browser, and
// those colleagues added are read from the POs that hold them (lib/po-attributes.js): a value on a PO always carries its
// attribute's name and kind. Pure: no DOM, no storage. Values are kept as one text each, whatever their kind:
//   list    'A' or 'A; B' (in the list's order)      date    '2026-09-30'
//   text    as typed, on one line                    period  '2026 Q4 - 2027 Q1' (periodText)
//   number  '1234.5'                                 person  'First LAST (login)', or a name alone
//   yesno   'yes' or 'no'
import { periodFromText } from './pace.js';
import { isValidIso, dateFormat, localeOf } from './format.js';
import { riskyPattern } from './safe-regex.js';

export const ATTRIBUTE_KINDS = Object.freeze(['list', 'text', 'number', 'date', 'period', 'person', 'yesno']);
export const ATTRIBUTE_LIMITS = Object.freeze({
  attributes: 40, own: 30, values: 300, name: 40, help: 200, key: 32, value: 80, text: 200, written: 300, words: 20, word: 60, pattern: 200,
});
// The Budget ID (ui/budgets-state.js): shown among a PO's attributes, kept on its lines, never written with them.
export const BUDGET_KEY = 'budget';
// The attributes a user adds: their key comes from their name, so that two users naming the same one share it.
export const OWN_PREFIX = 'x-';
const KEY_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
export const isAttributeKey = (v) => typeof v === 'string' && KEY_RE.test(v);
export const foldValue = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\s+/g, ' ').trim();
// One line, without invisible characters: what Talentia keeps as sent.
export const cleanValue = (s) => String(s ?? '').normalize('NFC').replace(INVISIBLE, ' ').replace(/\s+/g, ' ').trim();
// A name never holds what the texts are read by: brackets, and " / " between its two languages.
const cleanName = (s) => cleanValue(s).replace(/[[\]]/g, ' ').replace(/\s+/g, ' ').trim();
export const slugOf = (s) => foldValue(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28).replace(/-+$/, '');

// ---------------------------------------------------------------- names

// { en, fr } from a text or { en, fr } (one missing: the other), or null.
export function nameOf(v, max = ATTRIBUTE_LIMITS.name) {
  if (typeof v !== 'string' && !isMap(v)) return null;
  const read = (s) => (typeof s === 'string' ? cleanName(s).replace(/\s\/\s/g, '/') : '');
  const en = read(typeof v === 'string' ? v : v.en);
  const fr = read(typeof v === 'string' ? v : v.fr);
  if (!(en || fr) || en.length > max || fr.length > max) return null;
  return { en: en || fr, fr: fr || en };
}
export const nameIn = (def, lang = 'en') => def?.name?.[lang === 'fr' ? 'fr' : 'en'] || def?.name?.en || def?.key || '';

// ---------------------------------------------------------------- definitions

// A definition as kept: { key, kind, name { en, fr }, help { en, fr } | null, multiple, values [{ value, en, fr, words,
// pattern }], allowOther, suggest (false, true, or { pattern }), source ('org', 'own', 'seen') }.
const plainDef = (d) => ({
  key: d.key, kind: d.kind, name: d.name, help: d.help || null, multiple: d.kind === 'list' && !!d.multiple, values: d.values || [],
  allowOther: d.kind === 'list' ? !!d.allowOther : false, suggest: d.suggest ?? true, source: d.source,
});

// The organization's attributes from its settings' `attributes` section, checked: null when there is none, or when one of
// them is wrong (`problems` says which: { key, path, params }). `text(v, max)`: the settings' own reading of a text.
const MAX_PROBLEMS = 10;
export function attributesOf(raw, problems) {
  if (raw == null) return null;
  const L = ATTRIBUTE_LIMITS;
  let said = 0;
  const fail = (key, path, params) => {
    if (said < MAX_PROBLEMS) problems.push({ key: `org.err.${key}`, path: `attributes${path ? `.${path}` : ''}`, ...(params ? { params } : {}) });
    said += 1;
  };
  if (!isMap(raw)) { fail('attributes', ''); return null; }
  if (!Array.isArray(raw.list) || !raw.list.length || raw.list.length > L.attributes) { fail('attributesList', 'list', { max: L.attributes }); return null; }
  const seen = new Set();
  const names = new Set();
  const list = [];
  for (const [i, row] of raw.list.entries()) {
    const at = `list[${i}]`;
    if (!isMap(row)) { fail('attributes', at); continue; }
    const key = typeof row.key === 'string' ? row.key.trim() : '';
    if (!isAttributeKey(key) || key === BUDGET_KEY || key.startsWith(OWN_PREFIX)) fail('attributeKey', `${at}.key`, { max: L.key });
    else if (seen.has(key)) fail('attributeTwice', `${at}.key`, { key });
    seen.add(key);
    if (!ATTRIBUTE_KINDS.includes(row.kind)) fail('attributeKind', `${at}.kind`, { kinds: ATTRIBUTE_KINDS.join(', ') });
    const name = nameOf(row.name);
    if (!name) fail('attributeName', `${at}.name`, { max: L.name });
    else for (const n of new Set([foldValue(name.en), foldValue(name.fr)])) {
      if (names.has(n)) fail('attributeTwice', `${at}.name`, { key: n });
      names.add(n);
    }
    const help = row.help == null ? null : nameOf(row.help, L.help);
    if (row.help != null && row.help !== '' && !help) fail('attributeHelp', `${at}.help`, { max: L.help });
    for (const flag of ['multiple', 'allowOther']) if (row[flag] != null && typeof row[flag] !== 'boolean') fail('attributeFlag', `${at}.${flag}`);
    let suggest = true;
    if (row.suggest != null) {
      const pattern = isMap(row.suggest) ? patternOf(row.suggest.pattern) : null;
      if (typeof row.suggest === 'boolean') suggest = row.suggest;
      else if (row.kind === 'text' && pattern) suggest = { pattern };
      else fail('attributeSuggest', `${at}.suggest`, { max: L.pattern });
    } else if (row.kind !== 'list' && row.kind !== 'period') suggest = false;
    let values = [];
    if (row.kind === 'list') {
      const rows = row.values ?? [];
      if (!Array.isArray(rows) || rows.length > L.values || (!rows.length && row.allowOther !== true)) fail('attributeValues', `${at}.values`, { max: L.values });
      else values = valuesFrom(rows, `${at}.values`, fail);
    } else if (row.values != null && !(Array.isArray(row.values) && !row.values.length)) fail('attributeValues', `${at}.values`, { max: L.values });
    list.push(plainDef({ key, kind: row.kind, name, help, multiple: row.multiple, values, allowOther: row.allowOther, suggest, source: 'org' }));
  }
  return said ? null : { list };
}
const patternOf = (v) => {
  if (typeof v !== 'string' || !v.trim() || v.length > ATTRIBUTE_LIMITS.pattern || riskyPattern(v)) return null;
  try {
    return new RegExp(v, 'iu') && v;
  } catch {
    return null;
  }
};
const listValue = (v) => {
  const s = typeof v === 'string' || typeof v === 'number' ? cleanValue(v) : '';
  return s && s.length <= ATTRIBUTE_LIMITS.value && !s.includes(';') ? s : null;
};
function valuesFrom(rows, at, fail) {
  const L = ATTRIBUTE_LIMITS;
  const out = [];
  const seen = new Set();
  for (const [i, row] of rows.entries()) {
    const value = listValue(isMap(row) ? row.value : row);
    const [en, fr] = isMap(row) ? [row.en, row.fr].map((x) => (x == null || x === '' ? value : listValue(x))) : [value, value];
    if (!value || !en || !fr) { fail('attributeValue', `${at}[${i}]`, { max: L.value }); continue; }
    const same = [...new Set([value, en, fr].map(foldValue))];
    if (same.some((x) => seen.has(x))) { fail('attributeTwice', `${at}[${i}]`, { key: value }); continue; }
    for (const x of same) seen.add(x);
    const words = isMap(row) && row.words != null ? row.words : [];
    if (!Array.isArray(words) || words.length > L.words || words.some((w) => typeof w !== 'string' || !foldValue(w) || w.length > L.word)) {
      fail('attributeWords', `${at}[${i}].words`, { max: L.words, length: L.word });
      continue;
    }
    const pattern = isMap(row) && row.pattern != null ? patternOf(row.pattern) : null;
    if (isMap(row) && row.pattern != null && !pattern) { fail('attributeSuggest', `${at}[${i}].pattern`, { max: L.pattern }); continue; }
    out.push({ value, en, fr, words: words.map(cleanValue), pattern });
  }
  return out;
}

// The section as a file holds it (exportOrgSettings), from the kept definitions: only what was said.
export function attributesForFile(section) {
  if (!section?.list?.length) return null;
  const name = (n) => (n.en === n.fr ? n.en : { en: n.en, fr: n.fr });
  return {
    list: section.list.map((d) => ({
      key: d.key, name: name(d.name), kind: d.kind, ...(d.help ? { help: name(d.help) } : {}), ...(d.multiple ? { multiple: true } : {}),
      ...(d.allowOther ? { allowOther: true } : {}),
      ...(d.kind === 'list' ? {
        values: d.values.map((v) => (v.en === v.value && v.fr === v.value && !v.words.length && !v.pattern ? v.value : {
          value: v.value, ...(v.en !== v.value ? { en: v.en } : {}), ...(v.fr !== v.value ? { fr: v.fr } : {}),
          ...(v.words.length ? { words: v.words } : {}), ...(v.pattern ? { pattern: v.pattern } : {}),
        })),
      } : {}),
      ...(isMap(d.suggest) ? { suggest: { pattern: d.suggest.pattern } } : ['list', 'period'].includes(d.kind) ? (d.suggest ? {} : { suggest: false }) : d.suggest ? { suggest: true } : {}),
    })),
  };
}

// One of the user's own attributes, from what they typed: { def }, or { problem: 'name' | 'kind' | 'values' | 'twice' }.
// `others`: the attributes there are already (a name already used is refused).
export function ownAttribute({ name, kind, multiple = false, values = [] }, others = []) {
  const read = nameOf(name);
  const slug = read ? slugOf(read.en) : '';
  if (!slug) return { problem: 'name' };
  if (!ATTRIBUTE_KINDS.includes(kind)) return { problem: 'kind' };
  const folded = foldValue(read.en);
  const key = `${OWN_PREFIX}${slug}`;
  if (others.some((d) => d.key === key || foldValue(d.name.en) === folded || foldValue(d.name.fr) === folded)) return { problem: 'twice' };
  const bad = [];
  const list = kind === 'list' ? valuesFrom(values.filter((v) => cleanValue(isMap(v) ? v.value : v)), 'values', (k) => bad.push(k)) : [];
  if (bad.length || list.length > ATTRIBUTE_LIMITS.values) return { problem: 'values' };
  return { def: plainDef({ key, kind, name: read, multiple, values: list, allowOther: true, suggest: kind === 'list' || kind === 'period', source: 'own' }) };
}
// The user's own attributes as stored, checked again.
export function ownAttributesOf(stored) {
  const out = [];
  for (const d of Array.isArray(stored) ? stored : []) {
    if (!isMap(d) || out.length >= ATTRIBUTE_LIMITS.own) continue;
    const { def } = ownAttribute({ name: d.name, kind: d.kind, multiple: d.multiple === true, values: Array.isArray(d.values) ? d.values : [] }, out);
    if (!def || !isAttributeKey(d.key) || !d.key.startsWith(OWN_PREFIX)) continue;
    // Its key stays the one its POs hold, whatever its name says now.
    if (!out.some((x) => x.key === d.key)) out.push({ ...def, key: d.key });
  }
  return out;
}
// A backup's own attributes: as `ownAttributesOf`, a file that holds something else refused (`fail`: lib/backup.js).
export function readOwnSection(v, { fail }) {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > ATTRIBUTE_LIMITS.own) fail({ part: 'attributes' });
  v.forEach((x, i) => { if (ownAttributesOf([x]).length !== 1) fail({ part: 'attributes', index: i + 1 }); });
  return ownAttributesOf(v);
}
export const ownForFile = (list) => ownAttributesOf(list).map((d) => ({ key: d.key, name: d.name, kind: d.kind, multiple: d.multiple, values: d.values.map((v) => v.value) }));

// Every attribute PO Boost can show: the organization's in its order, the user's own, then those read on POs that neither
// names (`seen`: { key: { kind, name } }).
export function allAttributes({ org = null, own = [], seen = {} } = {}) {
  const out = [...(org?.list || [])];
  const has = new Set(out.map((d) => d.key));
  for (const d of ownAttributesOf(own)) if (!has.has(d.key)) { out.push(d); has.add(d.key); }
  const rest = Object.entries(isMap(seen) ? seen : {}).filter(([key, s]) => !has.has(key) && isAttributeKey(key) && ATTRIBUTE_KINDS.includes(s?.kind) && nameOf(s?.name))
    .sort((a, b) => nameOf(a[1].name).en.localeCompare(nameOf(b[1].name).en));
  for (const [key, s] of rest) out.push(plainDef({ key, kind: s.kind, name: nameOf(s.name), multiple: s.kind === 'list', values: [], allowOther: true, suggest: false, source: 'seen' }));
  return out;
}

// ---------------------------------------------------------------- periods

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH = /^(20\d{2})-(0[1-9]|1[0-2])$/;
const monthOf = (v) => {
  const m = MONTH.exec(String(v ?? ''));
  return m ? { y: Number(m[1]), m: Number(m[2]) } : null;
};

// The months `from` to `to` (both 'yyyy-MM', both included) as its first and last period, or only one: whole years, else a
// half, else whole quarters, else months. [{ y, unit ('y', 'h', 'q' or 'm'), n }], or null when they are not a period.
function endsOf(from, to) {
  const a = monthOf(from);
  const b = monthOf(to);
  if (!a || !b || to < from) return null;
  const ends = (unit, n1, n2) => (a.y === b.y && n1 === n2 ? [{ y: a.y, unit, n: n1 }] : [{ y: a.y, unit, n: n1 }, { y: b.y, unit, n: n2 }]);
  if (a.m === 1 && b.m === 12) return ends('y', 0, 0);
  if (a.m % 3 === 1 && b.m % 3 === 0) {
    const [q1, q2] = [(a.m + 2) / 3, b.m / 3];
    return a.y === b.y && q2 === q1 + 1 && q1 !== 2 ? [{ y: a.y, unit: 'h', n: q1 === 1 ? 1 : 2 }] : ends('q', q1, q2);
  }
  return ends('m', a.m, b.m);
}
const PLAIN = { y: () => '', h: (n) => ` H${n}`, q: (n) => ` Q${n}`, m: (n) => ` ${MONTHS[n - 1]}` };
// The one spelling of the months `from` to `to`, whatever the language: '2027', '2027 - 2029', '2026 Q4 - 2027 Q1',
// '2027 H1', '2026 Sep - 2027 Mar'. What Talentia, the files and the backups hold; null when they are not a period.
export function periodText(from, to) {
  return endsOf(from, to)?.map((e) => `${e.y}${PLAIN[e.unit](e.n)}`).join(' - ') || null;
}

const pad = (n) => String(n).padStart(2, '0');
const month = (y, m) => `${y}-${pad(m)}`;
const YEARS = /^(20\d{2})(?:(?: ?[-→] ?| to | a | au )(20\d{2}))?$/;
const MONTH_RANGE = /^(20\d{2}-(?:0[1-9]|1[0-2])) ?(?:-|to|a|au|→|\/) ?(20\d{2}-(?:0[1-9]|1[0-2]))$/;
// A period as written, in PO Boost's spelling or any other it knows, the year first or last, in English or French ("T4
// 2026", "sept. 2026 à mars 2027", "2026-09 - 2027-03"): { from, to } in months, or null. Only when the whole text is the
// period.
export function periodRangeOf(text) {
  const s = foldValue(text);
  if (!s) return null;
  const years = YEARS.exec(s);
  if (years) {
    const [a, b] = [Number(years[1]), Number(years[2] || years[1])];
    return b < a || b - a > 20 ? null : { from: month(a, 1), to: month(b, 12) };
  }
  const range = MONTH_RANGE.exec(s);
  if (range) return range[2] < range[1] ? null : { from: range[1], to: range[2] };
  const found = periodFromText(s, { year: Number(/20\d{2}/.exec(s)?.[0]) || new Date().getFullYear() });
  if (!found || foldValue(found.label) !== s) return null;
  return { from: found.start.slice(0, 7), to: found.end.slice(0, 7) };
}
// A period kept before in another spelling ("Q4 2026-Q1 2027": a text, this browser, a saved filter), in the one spelling;
// anything else as it is.
const spelled = new Map();
export function periodValue(value) {
  if (!value) return '';
  if (!spelled.has(value)) {
    const r = periodRangeOf(value);
    if (spelled.size > 5000) spelled.clear();
    spelled.set(value, (r && periodText(r.from, r.to)) || value);
  }
  return spelled.get(value);
}
// How a period shows in `lang`: its first and last period, or only one, as [{ year, part }] (`part`: '' for a whole year,
// else "Q4", "T4", "H1", "S1", or the month as the app's dates write it); null when `value` is not a period.
export function periodEnds(value, lang = 'en') {
  const r = periodRangeOf(value);
  const ends = r && endsOf(r.from, r.to);
  if (!ends) return null;
  const letter = lang === 'fr' ? { h: 'S', q: 'T' } : { h: 'H', q: 'Q' };
  const monthName = (n) => dateFormat(localeOf(lang), { month: 'short' }).format(new Date(2026, n - 1, 1));
  return ends.map((e) => ({ year: String(e.y), part: e.unit === 'y' ? '' : e.unit === 'm' ? monthName(e.n) : `${letter[e.unit]}${e.n}` }));
}
// On one line, never cut: "2026 Q4 → 2027 Q1".
export const periodLine = (value, lang) => periodEnds(value, lang)?.map((e) => (e.part ? `${e.year}\u00a0${e.part}` : e.year)).join('\u00a0→\u00a0') || String(value ?? '');

// ---------------------------------------------------------------- values

export const splitValues = (value) => String(value ?? '').split(';').map(cleanValue).filter(Boolean);
export const joinValues = (values) => values.join('; ');

const YES = new Set(['yes', 'oui', 'y', 'o', 'true', 'vrai', '1', 'x', 'oui / yes', 'yes / oui']);
const NO = new Set(['no', 'non', 'n', 'false', 'faux', '0', 'non / no', 'no / non']);
const PERSON = /^(.+?)\s*\(([^()\s]{2,40})\)$/;

// A number as typed, with a comma or a point: '1 234,5' and '1234.5' are the same. Null when it is not one, or when a
// group of three figures after one mark could be read both ways ("1,234").
export function numberValue(text) {
  const s = cleanValue(text).replace(/[\s'\u2019\u202f]/g, '');
  if (!/^[+-]?\d[\d.,]*$/.test(s)) return null;
  const marks = s.replace(/[^.,]/g, '');
  let plain = s;
  if (new Set(marks).size > 1) {
    const decimal = marks.at(-1);
    if (marks.indexOf(decimal) !== marks.length - 1) return null;
    plain = s.split(decimal === ',' ? '.' : ',').join('').replace(decimal, '.');
  } else if (marks.length > 1) plain = s.split(marks[0]).join('');
  else if (marks === ',') {
    if (/^[+-]?[1-9]\d{0,2},\d{3}$/.test(s)) return null;
    plain = s.replace(',', '.');
  }
  const n = Number(plain);
  // A number too small to be written in full ('1e-7') is refused: Talentia would keep that text.
  return Number.isFinite(n) && Math.abs(n) < 1e15 && !String(n).includes('e') ? String(n) : null;
}
function dateValue(text) {
  const s = cleanValue(text);
  if (isValidIso(s)) return s;
  const m = /^(\d{1,2})[/.](\d{1,2})[/.](20\d{2})$/.exec(s);
  if (!m) return null;
  const iso = `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  return isValidIso(iso) ? iso : null;
}

// `raw` as `def` keeps it: { value } ('' for none), or { problem, params } ('tooLong', 'notInList', 'one', 'number',
// 'date', 'period').
export function valueFor(def, raw) {
  const L = ATTRIBUTE_LIMITS;
  const s = cleanValue(raw);
  if (!s) return { value: '' };
  if (def.kind === 'list') {
    const known = new Map();
    for (const [i, v] of (def.values || []).entries()) for (const x of [v.value, v.en, v.fr]) if (!known.has(foldValue(x))) known.set(foldValue(x), { i, value: v.value });
    const out = new Map();
    const unknown = [];
    for (const part of splitValues(s)) {
      const hit = known.get(foldValue(part));
      if (hit) out.set(foldValue(hit.value), hit);
      else if (def.allowOther && part.length <= L.value) out.set(foldValue(part), out.get(foldValue(part)) || { i: Infinity, value: part });
      else unknown.push(part);
    }
    if (unknown.length) return { problem: 'notInList', params: { value: unknown[0].slice(0, L.value) } };
    if (!def.multiple && out.size > 1) return { problem: 'one' };
    const value = joinValues([...out.values()].sort((a, b) => (a.i === b.i ? a.value.localeCompare(b.value) : a.i - b.i)).map((x) => x.value));
    return value.length > L.written ? { problem: 'tooLong', params: { max: L.written } } : { value };
  }
  if (def.kind === 'yesno') {
    const f = foldValue(s);
    return YES.has(f) ? { value: 'yes' } : NO.has(f) ? { value: 'no' } : { problem: 'yesno' };
  }
  if (def.kind === 'number') {
    const value = numberValue(s);
    return value == null ? { problem: 'number' } : { value };
  }
  if (def.kind === 'date') {
    const value = dateValue(s);
    return value ? { value } : { problem: 'date' };
  }
  if (def.kind === 'period') {
    const range = periodRangeOf(s);
    return range ? { value: periodText(range.from, range.to) } : { problem: 'period' };
  }
  return s.length > L.text ? { problem: 'tooLong', params: { max: L.text } } : { value: s };
}

// A value as its text says it in Talentia, and back (null when it does not fit its kind).
export const writtenValue = (kind, value) => (kind === 'yesno' ? (value === 'yes' ? 'Oui / Yes' : 'Non / No') : value);
export function readValue(kind, text) {
  const { value, problem } = valueFor({ kind, multiple: true, allowOther: true, values: [] }, text);
  if (problem) return null;
  // As its list ordered it: not sorted again here.
  return kind === 'list' ? joinValues([...new Set(splitValues(text))]) : value;
}

// A value as the pages show it.
export function shownValue(def, value, lang = 'en') {
  if (!value) return '';
  if (def?.kind === 'yesno') return value === 'yes' ? (lang === 'fr' ? 'Oui' : 'Yes') : lang === 'fr' ? 'Non' : 'No';
  if (def?.kind === 'list') {
    return splitValues(value).map((x) => def.values?.find((v) => foldValue(v.value) === foldValue(x))?.[lang === 'fr' ? 'fr' : 'en'] || x).join(', ');
  }
  if (def?.kind === 'number') return new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 6 }).format(Number(value));
  if (def?.kind === 'person') return PERSON.exec(value)?.[1] || value;
  if (def?.kind === 'period') return periodLine(value, lang);
  return value;
}
export const personValue = (p) => (p?.name && p?.login ? `${cleanValue(p.name).replace(/[()]/g, '')} (${p.login})` : cleanValue(p?.name || p?.login || ''));
export function personIn(value) {
  const m = PERSON.exec(String(value ?? ''));
  return m ? { name: m[1], login: m[2] } : { name: String(value ?? ''), login: '' };
}

// What a value sorts by: a number, or a text ordered as itself (a period by its first month, then its last). Null: none.
export function sortValue(kind, value) {
  if (!value) return null;
  if (kind === 'number') return Number(value);
  if (kind === 'period') {
    const r = periodRangeOf(value);
    return r ? `${r.from}|${r.to}` : value;
  }
  return kind === 'yesno' ? (value === 'yes' ? 1 : 0) : value;
}

// ---------------------------------------------------------------- values suggested from a PO's title

const edge = (c) => !c || !/[a-z0-9]/.test(c);
function wordIn(title, word) {
  const w = foldValue(word);
  for (let i = title.indexOf(w); w && i >= 0; i = title.indexOf(w, i + 1)) if (edge(title[i - 1]) && edge(title[i + w.length])) return w;
  return null;
}
const patterns = new Map();
const regexOf = (p) => {
  if (!patterns.has(p)) {
    let re = null;
    try { re = new RegExp(p, 'iu'); } catch { /* checked with the settings */ }
    patterns.set(p, re);
  }
  return patterns.get(p);
};

// The value `title` suggests for `def`: { value, because (the words found) }, or null: nothing found, or several values
// found where the attribute takes one (never a guess between them; a longer name holding the other wins). `year`: the PO's.
export function suggestedValue(def, title, { year } = {}) {
  const text = cleanValue(title).slice(0, 500);
  if (!text || !def?.suggest) return null;
  if (def.kind === 'period') {
    const found = periodFromText(text, year ? { year } : undefined);
    const value = found && periodText(found.start.slice(0, 7), found.end.slice(0, 7));
    return value ? { value, because: found.label } : null;
  }
  if (def.kind === 'text') {
    const m = isMap(def.suggest) ? regexOf(def.suggest.pattern)?.exec(text) : null;
    const { value } = m ? valueFor(def, m[1] ?? m[0]) : {};
    return value ? { value, because: m[0] } : null;
  }
  if (def.kind !== 'list') return null;
  const folded = foldValue(text);
  let hits = [];
  for (const v of def.values) {
    let best = '';
    for (const w of [...new Set([v.value, v.en, v.fr])].filter((x) => foldValue(x).length > 2).concat(v.words)) {
      const hit = wordIn(folded, w);
      if (hit && hit.length > best.length) best = hit;
    }
    const m = !best && v.pattern ? regexOf(v.pattern)?.exec(text) : null;
    if (best || m?.[0]) hits.push({ value: v.value, because: best || m[0] });
  }
  hits = hits.filter((h) => !hits.some((o) => o !== h && o.because.length > h.because.length && foldValue(o.because).includes(foldValue(h.because))));
  if (!hits.length || (!def.multiple && hits.length > 1)) return null;
  return { value: joinValues(hits.map((h) => h.value)), because: hits.map((h) => h.because).join(', ') };
}
