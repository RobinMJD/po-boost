// How every list of PO Boost finds an option as one types (1.97, ui/list-field.js and the other pickers): each word typed,
// anywhere in the option's name, code or other words, case and accents aside; and which parts of a text those words are.

// "œ" typed "oe"; a non-breaking space as a space; every apostrophe the same.
const WHOLE = { œ: 'oe', æ: 'ae', ß: 'ss', '\u00a0': ' ', '\u202f': ' ', '’': "'" };
const foldChar = (c) => {
  const x = c.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return WHOLE[x] ?? x;
};
export const foldText = (s) => [...String(s ?? '')].map(foldChar).join('');
export const wordsOf = (query) => [...new Set(foldText(query).split(/\s+/).filter(Boolean))];

// Whether `text` (already folded) has every one of `words`.
export const hasWords = (folded, words) => words.every((w) => folded.includes(w));

// What an option is found by, folded once: a list can hold thousands, and is searched at each letter.
const found = new WeakMap();
function foldedOf(o) {
  if (!found.has(o)) found.set(o, foldText([o.label, o.code, o.hint, o.words, o.group].filter(Boolean).join(' ')));
  return found.get(o);
}

// `options` found by `query`, in their order. An option: { label, code, hint, group, words (more text it is found by) }.
export function findOptions(options, query) {
  const words = wordsOf(query);
  return words.length ? options.filter((o) => hasWords(foldedOf(o), words)) : options;
}

// `text` in parts, [[string, found]], the parts that are one of the words typed marked: as written, whatever the accents.
export function markParts(text, query) {
  const chars = [...String(text ?? '')];
  const words = wordsOf(query);
  if (!words.length || !chars.length) return [[chars.join(''), false]];
  // The folded text, each of its characters knowing the one it comes from (one can fold to two, or to none).
  let folded = '';
  const from = [];
  chars.forEach((c, i) => {
    const x = foldChar(c);
    folded += x;
    for (let j = 0; j < x.length; j += 1) from.push(i);
  });
  const found = new Array(chars.length).fill(false);
  for (const w of words) {
    for (let at = folded.indexOf(w); at >= 0; at = folded.indexOf(w, at + w.length)) for (let i = from[at]; i <= from[at + w.length - 1]; i += 1) found[i] = true;
  }
  const out = [];
  chars.forEach((c, i) => {
    if (out.length && out[out.length - 1][1] === found[i]) out[out.length - 1][0] += c;
    else out.push([c, found[i]]);
  });
  return out;
}
