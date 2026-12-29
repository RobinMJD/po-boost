// POs' attributes (1.97, lib/talentia/attributes.js) as the pages show them: each attribute's name, what a PO says of it
// (a value, none, or not read yet: never the two confused), and the columns and filters the lists offer for them. Kept
// here for what draws a row without its page's context (columns, filters), as ui/budgets-state.js does.
import { t, getLanguage } from '../lib/i18n.js';
import { valueNode } from './period.js';
import { nameIn, shownValue, sortValue, splitValues, joinValues, personIn } from '../lib/attribute-defs.js';
import { showAttributeColumns } from '../lib/stages.js';
import { isOn } from '../lib/features.js';

let current = null;

// `ctx`: read as it changes. Called once it holds `attributes`, then whenever these, the settings or the language change.
export function syncAttributes(ctx) {
  current = ctx;
  showAttributeColumns(attributesOn(ctx) ? ctx.attributes.defs : []);
}
export const attributesOn = (ctx = current) => !!ctx?.attributes && isOn(ctx.settings, 'attributes');

export const attributeDef = (key) => current?.attributes?.defs.find((d) => d.key === key) || null;
export const attributeLabel = (key) => nameIn(attributeDef(key), getLanguage()) || key;

// What `order` says of the attribute `key`: { state, value, waiting }. state 'value', 'none', 'waiting' (a change not in
// Talentia yet: `value` is the new one, '' when it removes it), 'unread' (not read, or a text of them missing), 'unverified'
// (its texts were changed by hand), 'approval' (Talentia holds no texts for it yet, nothing waits).
export function attributeOf(order, key) {
  if (!order?.number || !current?.attributes) return { state: 'none', value: '' };
  const known = current.attributes.of(order);
  const entry = known.entries.find((e) => e.key === key);
  const change = known.waiting?.changes?.[key];
  if (change) return { state: 'waiting', value: change.value, kind: change.kind };
  // Changed by hand in Talentia: its values are not used.
  if (known.state === 'unverified') return { state: 'unverified', value: '' };
  if (entry) return { state: 'value', value: entry.value, kind: entry.kind };
  if (known.state === 'incomplete' || known.state === 'unread') return { state: 'unread', value: '' };
  return { state: known.state === 'approval' ? 'approval' : 'none', value: '' };
}
const UNKNOWN = new Set(['unread', 'unverified']);
export const unknownAttribute = (x) => UNKNOWN.has(x.state);
// Why it is not known, in words.
export const unknownText = (x) => t(x.state === 'unverified' ? 'at.state.unverified' : 'at.state.unread');

// A value in words, for its attribute as known now.
export const attributeText = (key, value) => shownValue(attributeDef(key), value, getLanguage());
// The same as a node, for a cell or a row: a range of periods on two lines.
export const attributeNode = (key, value) => valueNode(attributeDef(key), value);

// For lib/po-filters.js: { v, words, unread }. `unread` says why it is not known: 'unread' or 'unverified'.
export function attributeRead(order, key) {
  const x = attributeOf(order, key);
  if (unknownAttribute(x)) return { v: '', unread: x.state };
  const kind = attributeDef(key)?.kind;
  if (kind === 'list') {
    const v = splitValues(x.value);
    return { v, words: v.map((y) => attributeText(key, y)) };
  }
  if (kind === 'number') return { v: x.value ? Number(x.value) : null };
  if (kind === 'person') {
    const { name, login } = personIn(x.value);
    return { v: x.value, words: [name, login].filter(Boolean) };
  }
  return { v: x.value };
}

export function attributeSort(order, key) {
  const x = attributeOf(order, key);
  return x.value ? sortValue(attributeDef(key)?.kind, x.value) : null;
}

// An attribute's value for a file: a number or a date as itself, a PO not read yet said as such, never blank.
const EXPORT_AS = { number: 'number', date: 'date', period: 'period' };
export const attributeExportType = (key) => EXPORT_AS[attributeDef(key)?.kind] || 'text';
export function attributeExport(order, key) {
  const x = attributeOf(order, key);
  if (unknownAttribute(x)) return unknownText(x);
  const kind = attributeDef(key)?.kind;
  if (!x.value) return '';
  if (kind === 'number') return Number(x.value);
  if (kind === 'date' || kind === 'period' || kind === 'person') return x.value;
  // Several values as the import reads them: apart with ';'.
  return kind === 'list' ? joinValues(splitValues(x.value).map((v) => attributeText(key, v))) : attributeText(key, x.value);
}

// Among `orders`: those whose attributes Talentia can be asked for and are not known, and those it cannot be asked for (it
// no longer lists them, so their texts cannot be opened).
export function unreadAttributes(orders) {
  const out = { read: [], gone: [] };
  if (!attributesOn()) return out;
  for (const o of orders) {
    if (!o?.number || o.source === 'entry') continue;
    if (!['unread', 'incomplete'].includes(current.attributes.of(o).state)) continue;
    (o.id && current.attributes.canRead(o) ? out.read : out.gone).push(o);
  }
  return out;
}

