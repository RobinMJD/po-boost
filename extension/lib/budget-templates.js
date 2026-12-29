// The templates of the two imports of a table (lib/budget-import.js). One definition of each column gives the headings, the
// help in the dialog, the "How to fill it" sheet and the recognition of a filled template, so they cannot drift apart.
// The headings are those of PO Boost's own export (bb.x.*). No template holds example data where an import reads it.
import { BUDGETS_EN, BUDGETS_FR } from './i18n-budgets.js';
import { buildCsv } from './csv.js';
import { buildXlsx } from './xlsx.js';

const column = (id, example, required = false) => Object.freeze({ id, example, required });
export const IMPORT_COLUMNS = Object.freeze({
  lines: Object.freeze([
    column('id', 'BL-00001', true), column('name', null), column('costCenter', 'CC-TEST'), column('year', '2026'),
    column('budget', '12000'), column('forecast', '12500'),
  ]),
  links: Object.freeze([
    column('id', 'BL-00001', true), column('company', '999001'), column('po', '90001', true), column('share', '50'), column('year', '2026'),
  ]),
});

// Templates filled before 1.99.0 head the column "Cost centre".
const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9%]+/g, ' ').replace(/\bcentre\b/g, 'center').trim();

// [{ id, header, required, about, example }] in the user's language (`t`).
export function templateColumns(kind, t) {
  return IMPORT_COLUMNS[kind].map((c) => ({
    id: c.id, required: c.required, header: t(`bb.x.${c.id}`), about: t(`bb.tpl.${kind}.${c.id}`), example: c.example ?? t(`bb.tpl.ex.${c.id}`),
  }));
}

// The columns of a filled template (or of PO Boost's export), by their headings in either language; null when `table` is
// not one: every required heading is needed, and either all the others too or nothing in the columns that are not known.
export function templateMapping(table, kind) {
  const names = table.headers.map(fold);
  for (const words of [BUDGETS_EN, BUDGETS_FR]) {
    const mapping = {};
    const used = new Set();
    for (const c of IMPORT_COLUMNS[kind]) {
      const i = names.indexOf(fold(words[`bb.x.${c.id}`]));
      mapping[c.id] = i < 0 ? null : i;
      if (i >= 0) used.add(i);
    }
    if (IMPORT_COLUMNS[kind].some((c) => c.required && mapping[c.id] == null)) continue;
    if (used.size === IMPORT_COLUMNS[kind].length || names.every((_, i) => used.has(i) || table.rows.every((r) => !r.cells[i]))) return mapping;
  }
  return null;
}

// Headings only, in the CSV form of the user's Excel (`format`: lib/csv.js csvFormatOf).
export function templateCsv(kind, t, format) {
  return buildCsv({ columns: templateColumns(kind, t).map((c) => ({ header: c.header, type: 'text' })), rows: [] }, format);
}

// The first sheet: headings only. The second says how to fill it, one row per column (never shaped like the data).
export function templateXlsx(kind, t) {
  const columns = templateColumns(kind, t);
  const name = t(`bb.tpl.sheet.${kind}`);
  const help = [['column', 24], ['need', 14], ['about', 90], ['example', 24]].map(([id, width]) => ({ header: t(`bb.tpl.col.${id}`), type: 'text', width }));
  const rows = columns.map((c) => [c.header, t(c.required ? 'bb.tpl.required' : 'bb.tpl.optional'), c.about, c.example]);
  return buildXlsx([
    { name, columns: columns.map((c) => ({ header: c.header, type: 'text', width: Math.max(16, c.header.length + 4) })), rows: [] },
    { name: t('bb.tpl.sheet.how'), columns: help, rows: [...rows, ['', '', t(`bb.tpl.${kind}.note`), '']], filter: false },
  ], { title: name });
}
