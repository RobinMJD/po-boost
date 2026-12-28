// Attributes of existing POs from a table (1.97): an Excel or CSV file with one row per PO (its number, its company where
// PO numbers repeat) and one column per attribute. The template has the user's attributes as headings; a list exported from
// Purchase orders with attribute columns can be filled in and brought back the same way. Pure functions: nothing is saved
// here, what a file says goes through the review every change of several POs does (ui/attributes.js reviewChanges).
import { ATTRIBUTES_EN, ATTRIBUTES_FR } from './i18n-attributes.js';
import { foldValue, nameIn, valueFor, shownValue, periodText } from './attribute-defs.js';
import { poNumberIn } from './budget-import.js';
import { buildCsv } from './csv.js';
import { buildXlsx } from './xlsx.js';

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const heading = (s) => foldValue(clean(s).replace(/[°º]/g, 'o').replace(/[^\p{L}\p{N}]+/gu, ' '));
const PO_NAMES = new Set(['po', 'po number', 'po no', 'purchase order', 'purchase order number', 'order number', 'no', 'numero', 'commande', 'no commande', 'n de commande', 'no de commande', 'numero de commande', 'bon de commande', 'bc'].map(heading));
const COMPANY_NAMES = new Set(['company', 'company code', 'societe', 'code societe', 'entity', 'entite'].map(heading));
// What PO Boost's own export says of a PO whose attributes are not known: no value.
const UNKNOWN = new Set([ATTRIBUTES_EN, ATTRIBUTES_FR].flatMap((x) => ['at.state.unread', 'at.state.unverified'].map((k) => foldValue(x[k]))));

const EXAMPLES = Object.freeze({ number: '12', date: '2026-10-01', period: '2026 Q4 - 2027 Q1' });
function exampleOf(def, t, lang) {
  if (def.kind === 'list') return def.values.slice(0, def.multiple ? 2 : 1).map((v) => shownValue(def, v.value, lang)).join('; ');
  if (def.kind === 'yesno') return t('rp.yes');
  if (def.kind === 'person') return 'J. Smith';
  return EXAMPLES[def.kind] || t('at.tpl.ex.text');
}

// [{ id ('company', 'po' or an attribute's key), header, required, about, example }] in the user's language.
export function attributeTemplateColumns(defs, t, lang) {
  return [
    { id: 'company', header: t('or.col.company'), required: false, about: t('at.tpl.about.company'), example: '999001' },
    { id: 'po', header: t('or.col.number'), required: true, about: t('at.tpl.about.po'), example: '90001' },
    ...defs.map((d) => ({
      id: d.key, header: nameIn(d, lang), required: false, type: d.kind === 'period' ? 'period' : 'text', example: exampleOf(d, t, lang),
      about: [t(`at.tpl.about.${d.kind}`), d.multiple ? t('at.tpl.about.multiple') : '',
        d.kind === 'list' && d.values.length ? t(d.allowOther ? 'at.tpl.about.valuesOpen' : 'at.tpl.about.values', { list: d.values.slice(0, 40).map((v) => shownValue(d, v.value, lang)).join('; ') + (d.values.length > 40 ? '; …' : '') }) : ''].filter(Boolean).join(' '),
    })),
  ];
}
// Headings only; `orders`: the POs to fill in, one row each (their number and company).
const rowsFor = (columns, orders) => orders.map((o) => columns.map((c) => (c.id === 'company' ? String(o.company || '') : c.id === 'po' ? String(o.number) : '')));
export function attributeTemplateCsv(defs, t, lang, format, orders = []) {
  const columns = attributeTemplateColumns(defs, t, lang);
  return buildCsv({ columns: columns.map((c) => ({ header: c.header, type: 'text' })), rows: rowsFor(columns, orders) }, format);
}
export function attributeTemplateXlsx(defs, t, lang, orders = []) {
  const columns = attributeTemplateColumns(defs, t, lang);
  const help = [['column', 24], ['need', 14], ['about', 90], ['example', 24]].map(([id, width]) => ({ header: t(`bb.tpl.col.${id}`), type: 'text', width }));
  return buildXlsx([
    { name: t('at.tpl.sheet'), columns: columns.map((c) => ({ header: c.header, type: c.type || 'text', width: Math.max(16, c.header.length + 4) })), rows: rowsFor(columns, orders) },
    { name: t('bb.tpl.sheet.how'), columns: help, rows: [...columns.map((c) => [c.header, t(c.required ? 'bb.tpl.required' : 'bb.tpl.optional'), c.about, c.example]), ['', '', t('at.tpl.note'), '']], filter: false },
  ], { title: t('at.tpl.sheet') });
}

// Which column holds what, by its heading: { company, po, [key]: index or null }. An attribute's by its name in either
// language or its key; the PO's also by what it holds, when no heading says it.
export function guessAttributeMapping(table, defs) {
  const names = table.headers.map(heading);
  const used = new Set();
  const take = (test) => {
    const i = names.findIndex((n, at) => !used.has(at) && n && test(n));
    if (i < 0) return null;
    used.add(i);
    return i;
  };
  const out = { po: take((n) => PO_NAMES.has(n)), company: take((n) => COMPANY_NAMES.has(n)) };
  for (const d of defs) {
    const words = new Set([d.name.en, d.name.fr, d.key].filter(Boolean).map(heading));
    out[d.key] = take((n) => words.has(n));
  }
  if (out.po == null) {
    const i = names.findIndex((_, at) => !used.has(at) && table.rows.length > 0 && table.rows.every((r) => !r.cells[at] || /^\d{4,12}$/.test(r.cells[at])) && table.rows.some((r) => r.cells[at]));
    if (i >= 0) out.po = i;
  }
  return out;
}

// A day Excel holds as a number of days (1999-12-31 and later), as an ISO date.
const dayOf = (text) => (/^(3652[5-9]|365[3-9]\d|36[6-9]\d\d|3[7-9]\d{3}|[4-7]\d{4})$/.test(text) ? new Date((Number(text) - 25569) * 864e5).toISOString().slice(0, 10) : null);
// A cell as its attribute reads it. Excel gives a date as a number, and makes one of a month typed in ("2026 Nov": that
// month's first day).
function cellValue(def, text) {
  const day = ['date', 'period'].includes(def.kind) ? dayOf(text) : null;
  if (day && def.kind === 'date') return { value: day };
  if (day?.endsWith('-01')) return { value: periodText(day.slice(0, 7), day.slice(0, 7)) };
  return valueFor(def, text);
}

// What the file says: { rows: [{ order, key, value, n }] for the review, skipped: [{ n, reason, po, ... }], pos (how many
// POs), blank (rows with no value at all) }. `find(po, company)`: the POs of PO Boost's lists with that number.
//   reason noPo | noOrder | manyCompanies | value (`key`, `text`, `problem`) | twice (the same PO said two values)
// An empty cell changes nothing: values are removed in PO Boost, never by a blank in a file.
export function planAttributes(table, mapping, defs, { find }) {
  const out = { rows: [], skipped: [], pos: 0, blank: 0 };
  const cell = (r, k) => (mapping[k] == null ? '' : clean(r.cells[mapping[k]]));
  const mapped = defs.filter((d) => mapping[d.key] != null);
  const seen = new Map();
  for (const r of table.rows) {
    const raw = cell(r, 'po');
    if (!raw && r.cells.every((c) => !clean(c))) continue;
    const po = poNumberIn(raw);
    if (!po) { out.skipped.push({ n: r.n, reason: 'noPo', po: raw.slice(0, 40) }); continue; }
    const filled = mapped.map((d) => ({ def: d, text: cell(r, d.key) })).filter((x) => x.text && !UNKNOWN.has(foldValue(x.text)));
    if (!filled.length) { out.blank += 1; continue; }
    const company = cell(r, 'company').split(/\s+-\s+|\s/)[0] || (/\|/.test(raw) ? raw.split('|')[0].trim() : '');
    const found = find(po, company);
    if (found.length !== 1) { out.skipped.push({ n: r.n, reason: found.length ? 'manyCompanies' : 'noOrder', po, companies: found.map((o) => o.company).join(', ') }); continue; }
    const [order] = found;
    for (const { def, text } of filled) {
      const got = cellValue(def, text);
      if (got.problem || !got.value) { out.skipped.push({ n: r.n, reason: 'value', po, key: def.key, text: text.slice(0, 80), problem: got }); continue; }
      const id = `${order.company}|${po}|${def.key}`;
      const before = seen.get(id);
      if (before) {
        if (before.value !== got.value) out.skipped.push({ n: r.n, reason: 'twice', po, key: def.key, text: text.slice(0, 80) });
        continue;
      }
      const row = { order, key: def.key, value: got.value, n: r.n };
      seen.set(id, row);
      out.rows.push(row);
    }
  }
  out.pos = new Set(out.rows.map((x) => `${x.order.company}|${x.order.number}`)).size;
  return out;
}
