import { h, icon } from './dom.js';
import { t, getLanguage } from '../lib/i18n.js';

// A list sorted by any of its columns, the user's way. Each sortable header is a button: a first click sorts by that
// column its natural way (words A to Z; numbers, amounts and dates largest or newest first, unless the column says
// otherwise), another click the other way. The choice stays for this browser tab, per list (sessionStorage). Rows equal
// on that column keep the list's own order; empty values come last either way.
//   columns: { [id]: { type: 'text' | 'number' | 'date', value: (row) => value, first?: 'asc' | 'desc' } }
//   onChange(): draws the list again.
//   more(id): a column known only as the page runs (a PO's attribute, 1.97), as `columns` gives them; null for none.
export function createSorter(listId, columns, onChange, { more = () => null } = {}) {
  const key = `sort.${listId}`;
  const columnOf = (id) => (Object.hasOwn(columns, id) ? columns[id] : more(id));
  let state = read();

  function read() {
    try {
      const s = JSON.parse(sessionStorage.getItem(key) || 'null');
      return s && columnOf(s.by) && (s.dir === 'asc' || s.dir === 'desc') ? { by: s.by, dir: s.dir } : null;
    } catch {
      return null;
    }
  }
  const natural = (id) => columnOf(id).first || (columnOf(id).type === 'text' ? 'asc' : 'desc');

  function sortBy(id) {
    state = { by: id, dir: state?.by === id ? (state.dir === 'asc' ? 'desc' : 'asc') : natural(id) };
    try {
      sessionStorage.setItem(key, JSON.stringify(state));
    } catch { /* kept for this page only */ }
    onChange?.();
  }

  // A sortable header: its name, an arrow saying whether the list is sorted by it and how, and on hover what a click does.
  function th(id, label, attrs = {}) {
    const on = state?.by === id ? state.dir : null;
    const next = on ? (on === 'asc' ? 'desc' : 'asc') : natural(id);
    return h('th', { ...attrs, 'aria-sort': on ? (on === 'asc' ? 'ascending' : 'descending') : null },
      h('button', {
        type: 'button', class: `th-sort${on ? ' on' : ''}`, 'data-testid': `sort-${id}`, 'data-dir': on, title: t(`sort.${next}`, { column: label }),
        onclick: () => sortBy(id),
      }, h('span', null, label), icon(on === 'asc' ? 'arrowUp' : on === 'desc' ? 'arrowDown' : 'arrowUpDown', { size: 12 })));
  }

  // `rows` in the order chosen (a new array), or as given while none is. `base` (optional): the whole list `rows` were
  // filtered from, in the same order. A long list (LONG_LIST rows or more) is then sorted once per list and order, and each
  // search or filter only picks its rows from it (1.81: no sort per keystroke); rows equal on the column keep the list's
  // order either way, so the result is the same.
  let memo = null;
  function apply(rows, base = null) {
    if (!state) return rows;
    if (!base || base.length < LONG_LIST) return sorted(rows);
    const lang = getLanguage();
    if (!memo || memo.base !== base || memo.by !== state.by || memo.dir !== state.dir || memo.lang !== lang) {
      memo = { base, by: state.by, dir: state.dir, lang, rows: sorted(base) };
    }
    if (rows === base) return memo.rows.slice();
    const keep = new Set(rows);
    return memo.rows.filter((r) => keep.has(r));
  }

  function sorted(rows) {
    const col = columnOf(state.by);
    const cmp = comparator(col.type);
    const sign = state.dir === 'asc' ? 1 : -1;
    return rows.map((row, i) => ({ row, i, v: col.value(row) }))
      .sort((a, b) => {
        const ea = isEmpty(a.v);
        const eb = isEmpty(b.v);
        if (ea || eb) return ea === eb ? a.i - b.i : ea ? 1 : -1;
        return sign * cmp(a.v, b.v) || a.i - b.i;
      })
      .map((x) => x.row);
  }

  // The order a saved view sets (1.66): `next` { by, dir } (null: none chosen), kept as a click keeps it; not drawn here.
  function set(next) {
    state = next && columnOf(next.by) && (next.dir === 'asc' || next.dir === 'desc') ? { by: next.by, dir: next.dir } : null;
    try {
      if (state) sessionStorage.setItem(key, JSON.stringify(state));
      else sessionStorage.removeItem(key);
    } catch { /* kept for this page only */ }
  }

  // What a column says of the same rows changed (attributes read): the order kept is worked out again.
  const forget = () => { memo = null; };

  return { th, apply, set, forget, get state() { return state; } };
}

// From how many rows a list's order is kept between its searches (apply's `base`).
export const LONG_LIST = 2000;

const isEmpty = (v) => v == null || v === '' || (typeof v === 'number' && Number.isNaN(v));

// Words as people sort them in the user's language (accents, case and numbers inside words: "PO 9" before "PO 10"); one
// collator per language (1.64.1).
const collators = new Map();
function comparator(type) {
  if (type === 'number' || type === 'date') return (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const lang = getLanguage() === 'fr' ? 'fr' : 'en';
  if (!collators.has(lang)) collators.set(lang, new Intl.Collator(lang, { numeric: true, sensitivity: 'base' }));
  const words = collators.get(lang);
  return (a, b) => words.compare(String(a), String(b));
}
