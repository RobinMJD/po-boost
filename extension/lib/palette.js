// Quick search (1.33): one box, from any page (Ctrl+K, ⌘K on a Mac), for actions, purchase orders (by number,
// description, supplier, creator), suppliers and departments (1.66), drafts and pages. Pure: what matches a query, best
// first, in groups. An item: { kind, key, label, text?, number?, idle? }: `text` more words it is found by; `number` a
// PO's (a number typed finds it first); `idle` offered before anything is typed.

// 'entity' (1.66): suppliers and departments, each opening its page.
export const PALETTE_GROUPS = Object.freeze(['action', 'po', 'entity', 'draft', 'page']);
export const PALETTE_LIMITS = Object.freeze({ action: 5, po: 8, entity: 6, draft: 4, page: 8 });

const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// How well `item` matches `query`: 0 not at all; a PO by its number first (exact, then the start of it), then a name
// starting with what is typed, a word of it starting so, then anything holding every word typed.
export function paletteScore(item, query) {
  const q = fold(query).trim();
  if (!q) return item.idle ? 1 : 0;
  const words = q.split(/\s+/);
  const hay = fold(`${item.label} ${item.text || ''} ${item.number || ''}`);
  if (!words.every((w) => hay.includes(w))) return 0;
  if (item.number && /^\d+$/.test(q)) return item.number === q ? 100 : item.number.startsWith(q) ? 80 : 10;
  const label = fold(item.label);
  if (label.startsWith(q)) return 40;
  if (label.split(/[^a-z0-9]+/).some((w) => w.startsWith(words[0]))) return 25;
  return 10;
}

// What matches `query`: [{ kind, items }], each group best first (then in the order given), at most `limits` per group;
// the group of the best match first, else in PALETTE_GROUPS order. Before anything is typed, the `idle` items.
export function searchPalette(items, query, { limits = PALETTE_LIMITS } = {}) {
  const scored = (items || []).map((item, i) => ({ item, i, score: paletteScore(item, query) })).filter((x) => x.score > 0);
  return PALETTE_GROUPS
    .map((kind) => ({ kind, found: scored.filter((x) => x.item.kind === kind).sort((a, b) => b.score - a.score || a.i - b.i).slice(0, limits[kind] ?? 8) }))
    .filter((g) => g.found.length)
    .sort((a, b) => b.found[0].score - a.found[0].score || PALETTE_GROUPS.indexOf(a.kind) - PALETTE_GROUPS.indexOf(b.kind))
    .map((g) => ({ kind: g.kind, items: g.found.map((x) => x.item) }));
}
