// What a copy or a renewal carries over to the new PO (1.100, ui/carry-over.js): each field holding a value can be left
// out, and so can a line, or one detail of every line. Codes that depend on a field left out go with it. Pure.

import { newLine } from './model.js';

export const CARRY_FIELDS = ['company', 'supplier', 'description', 'department', 'nature', 'headerNote', 'linesSplit'];
export const CARRY_DETAILS = ['item', 'reference', 'description', 'quantity', 'unit', 'unitPrice', 'budgetYear'];

// Talentia's item codes and units come from the nature, natures from the department, and all of them from the company.
const NEEDS = { supplier: ['company'], department: ['company'], nature: ['company', 'department'], item: ['company', 'department', 'nature'], unit: ['company', 'department', 'nature'] };

const has = (v) => (v && typeof v === 'object' ? !!v.code : v != null && String(v).trim() !== '');
const detailHas = {
  item: (l) => has(l.category) || has(l.subcategory) || has(l.item),
  reference: (l) => has(l.reference),
  description: (l) => has(l.description),
  quantity: (l) => has(l.quantity),
  unit: (l) => has(l.unit),
  unitPrice: (l) => has(l.unitPrice),
  budgetYear: (l) => has(l.budgetYear),
};

// Why the PO has several lines is only asked of one with several.
export const carriedFields = (draft) => CARRY_FIELDS.filter((f) => has(draft[f]) && (f !== 'linesSplit' || (draft.lines?.length || 0) > 1));
export const carriedLines = (draft) => (draft.lines || []).map((l, i) => i).filter((i) => CARRY_DETAILS.some((d) => detailHas[d](draft.lines[i])));
export const carriedDetails = (draft) => CARRY_DETAILS.filter((d) => (draft.lines || []).some(detailHas[d]));

// What starts ticked: everything but the line descriptions, which say what this purchase is (and, for a renewal, its
// dates) and are easy to miss when carried over. Ticked by the user, a renewal's are moved to the new period.
export const tickedDetails = (draft) => carriedDetails(draft).filter((d) => d !== 'description');

// The field, among those `id` needs, that is left out: '' when none is, or when the draft has no such value.
export function leftOutNeed(draft, id, fields) {
  return (NEEDS[id] || []).find((f) => has(draft[f]) && !fields.has(f)) || '';
}

// "One line per budget year" goes only with the years: New PO would fill in new ones.
export const yearsLeftOut = (draft, details) => draft.linesSplit === 'year' && !details.has('budgetYear') && (draft.lines || []).some(detailHas.budgetYear);

// `draft` with only what was chosen: `fields` (a Set of CARRY_FIELDS), `lines` (a Set of line indexes), `details` (a Set of
// CARRY_DETAILS). Nothing left out keeps its old value. Marked `chosen`: what is left to fill in shows at once.
export function applyCarry(draft, { fields, lines, details }) {
  const kept = (id) => fields.has(id) && !leftOutNeed(draft, id, fields);
  const detail = (id) => details.has(id) && !leftOutNeed(draft, id, fields);
  const out = { ...draft };
  if (!kept('company')) out.company = '';
  if (!kept('supplier')) out.supplier = null;
  if (!kept('description')) out.description = '';
  if (!kept('department')) out.department = null;
  if (!kept('nature')) out.nature = null;
  if (!kept('headerNote')) out.headerNote = '';
  if (!kept('linesSplit') || yearsLeftOut(draft, details)) out.linesSplit = null;
  const listed = new Set(carriedLines(draft));
  out.lines = (draft.lines || []).filter((l, i) => !listed.has(i) || lines.has(i)).map((l) => {
    const line = { ...l };
    if (!detail('item')) Object.assign(line, { category: null, subcategory: null, item: null });
    if (!detail('reference')) line.reference = null;
    if (!detail('description')) line.description = '';
    if (!detail('quantity')) line.quantity = null;
    if (!detail('unit')) line.unit = null;
    if (!detail('unitPrice')) line.unitPrice = null;
    if (!detail('budgetYear')) line.budgetYear = null;
    return line;
  });
  if (!out.lines.length) out.lines = [newLine()];
  if (out.lines.length < 2) out.linesSplit = null;
  if (draft.copiedFrom) out.copiedFrom = { ...draft.copiedFrom, chosen: true };
  return out;
}
