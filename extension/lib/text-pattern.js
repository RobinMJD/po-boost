// A user's own pattern (a regular expression) tested on a text, in a time that cannot run away (1.97, lib/po-filters.js).
// The browser's engine tries every way a pattern can match, one after the other: "a*a*a*a*a*b" or "(a|a){30}" on a few
// dozen letters can freeze the page for minutes, and nothing can stop it. No reading of the pattern finds them all
// (lib/safe-regex.js is a heuristic, kept for the organization's settings), so patterns typed in a filter are not run by
// the browser: they are followed here through all their ways at once, one pass over the text, whatever the pattern. The
// browser still says whether a pattern is valid, and what one character matches (\p{L}, [^a-z], case aside).
// JavaScript syntax with the `u` flag, found anywhere in the text; but no reference to a group (\1, \k<name>): matching
// one cannot be bounded. Pure functions.

// The pattern as typed; its steps once its repeats are written out ("x{3}" is three); the characters of a text it reads.
export const PATTERN_LIMITS = Object.freeze({ source: 200, steps: 600, text: 1000 });

const chars = (s) => Array.from(s);
class Refused extends Error {
  constructor(why) {
    super(why);
    this.why = why;
  }
}

// ---------------------------------------------------------------- read

// What the browser says of a pattern it does not accept, as one of a few reasons the pages can word.
const WHY = [
  [/character class|class escape|out of order in character/i, 'class'],
  [/group|unmatched|\)/i, 'group'],
  [/repeat|quantifier|out of order/i, 'repeat'],
  [/escape|property|\\/i, 'escape'],
];

const CLOSE = { '(?:': 'group', '(?=': 'ahead', '(?!': 'notAhead' };
// The pattern as a tree. It is valid already: only what is not followed here is refused.
//   { is: 'any', of: [...] } one of; { is: 'all', of } one after the other; { is: 'repeat', of: node, min, max };
//   { is: 'one', source } one character; { is: 'start' | 'end' | 'edge' | 'notEdge' };
//   { is: 'look', behind, not, of: node }
function treeOf(source) {
  const src = chars(source);
  let i = 0;
  const starts = (s) => src.slice(i, i + s.length).join('') === s;
  const upTo = (end) => {
    const from = i;
    while (i < src.length && src[i] !== end) i += 1;
    i += 1;
    return src.slice(from, i).join('');
  };
  function choice() {
    const of = [sequence()];
    while (src[i] === '|') {
      i += 1;
      of.push(sequence());
    }
    return of.length > 1 ? { is: 'any', of } : of[0];
  }
  function sequence() {
    const of = [];
    while (i < src.length && src[i] !== '|' && src[i] !== ')') of.push(repeated(atom()));
    return { is: 'all', of };
  }
  function repeated(node) {
    let min;
    let max;
    if (src[i] === '*') [min, max] = [0, Infinity];
    else if (src[i] === '+') [min, max] = [1, Infinity];
    else if (src[i] === '?') [min, max] = [0, 1];
    if (min != null) i += 1;
    else if (src[i] === '{') {
      const m = /^\{(\d+)(?:(,)(\d*))?\}$/.exec(upTo('}'));
      if (!m) throw new Refused('repeat');
      min = Number(m[1]);
      max = !m[2] ? min : m[3] === '' ? Infinity : Number(m[3]);
    } else return node;
    // As few as possible or as many: the same texts match.
    if (src[i] === '?') i += 1;
    return { is: 'repeat', of: node, min, max };
  }
  function atom() {
    const c = src[i];
    if (c === '(') return group();
    if (c === '[') {
      const from = i;
      i += 1;
      while (i < src.length && src[i] !== ']') i += src[i] === '\\' ? 2 : 1;
      i += 1;
      return { is: 'one', source: src.slice(from, i).join('') };
    }
    if (c === '\\') return escaped();
    i += 1;
    if (c === '^') return { is: 'start' };
    if (c === '$') return { is: 'end' };
    return { is: 'one', source: c };
  }
  function group() {
    let kind = 'group';
    let behind = false;
    const open = Object.keys(CLOSE).find(starts);
    if (open) {
      kind = CLOSE[open];
      i += 3;
    } else if (starts('(?<=') || starts('(?<!')) {
      kind = starts('(?<=') ? 'ahead' : 'notAhead';
      behind = true;
      i += 4;
    } else if (starts('(?<')) upTo('>');
    else if (starts('(?')) throw new Refused('unsupported');
    else i += 1;
    const of = choice();
    i += 1;
    return kind === 'group' ? of : { is: 'look', behind, not: kind === 'notAhead', of };
  }
  function escaped() {
    const from = i;
    const c = src[i + 1];
    i += 2;
    if (c === 'b') return { is: 'edge' };
    if (c === 'B') return { is: 'notEdge' };
    if (c === 'k' || (c >= '1' && c <= '9')) throw new Refused('reference');
    if (c === 'p' || c === 'P') upTo('}');
    else if (c === 'x') i += 2;
    else if (c === 'c') i += 1;
    else if (c === 'u') {
      if (src[i] === '{') upTo('}');
      else {
        i += 4;
        // One character written as its two halves.
        const code = parseInt(src.slice(i - 4, i).join(''), 16);
        if (code >= 0xd800 && code < 0xdc00 && /^\\u[dD][c-fC-F]/.test(src.slice(i, i + 6).join(''))) i += 6;
      }
    }
    return { is: 'one', source: src.slice(from, i).join('') };
  }
  return choice();
}

// ---------------------------------------------------------------- written out

// A tree as steps: ONE a character (then the next step), WAY either of two steps, ASK a condition on the place (then the
// next), END. `back`: read from right to left, for what comes before a place.
const ONE = 0;
const WAY = 1;
const ASK = 2;
const END = 3;
function program(tree, flags, { back = false, budget } = {}) {
  const steps = [];
  const spend = () => {
    budget.left -= 1;
    if (budget.left < 0) throw new Refused('big');
  };
  const add = (step) => {
    spend();
    return steps.push(step) - 1;
  };
  function write(node) {
    if (node.is === 'all') (back ? [...node.of].reverse() : node.of).forEach(write);
    else if (node.is === 'any') {
      const outs = [];
      node.of.forEach((x, k) => {
        if (k === node.of.length - 1) return write(x);
        const way = add({ do: WAY });
        write(x);
        outs.push(add({ do: WAY }));
        steps[way].to = [way + 1, steps.length];
        return undefined;
      });
      for (const at of outs) steps[at].to = [steps.length, steps.length];
    } else if (node.is === 'repeat') {
      for (let k = 0; k < node.min; k += 1) {
        spend();
        write(node.of);
      }
      if (node.max === Infinity) {
        const way = add({ do: WAY });
        write(node.of);
        add({ do: WAY, to: [way, way] });
        steps[way].to = [way + 1, steps.length];
      } else {
        const ways = [];
        for (let k = node.min; k < node.max; k += 1) {
          ways.push(add({ do: WAY }));
          write(node.of);
        }
        for (const way of ways) steps[way].to = [way + 1, steps.length];
      }
    } else if (node.is === 'one') add({ do: ONE, like: oneLike(node.source, flags) });
    else if (node.is === 'look') add({ do: ASK, look: { not: node.not, run: program(node.of, flags, { back: node.behind, budget }), back: node.behind } });
    else add({ do: ASK, place: node.is });
  }
  write(tree);
  steps.push({ do: END });
  // The steps each one is reached from without reading a character: what is found possible is carried back to them.
  const from = steps.map(() => []);
  steps.forEach((s, k) => {
    if (s.do === WAY) for (const to of new Set(s.to)) from[to].push(k);
    else if (s.do === ASK) from[k + 1].push(k);
  });
  return { steps, from, ones: steps.flatMap((s, k) => (s.do === ONE ? [k] : [])) };
}
// Whether a character is one a part of the pattern accepts: asked once per character.
function oneLike(source, flags) {
  const re = new RegExp(`^(?:${source})$`, flags);
  const known = new Map();
  return (c) => {
    let is = known.get(c);
    if (is === undefined) {
      is = re.test(c);
      if (known.size > 2000) known.clear();
      known.set(c, is);
    }
    return is;
  };
}

// For each place of the text (before each character, and at its end): whether the program can finish from there. From the
// last place to the first (the other way round for `back`): each place needs only the one after it.
function reach({ steps, from, ones }, text, conditions, back) {
  const n = text.length;
  const out = new Uint8Array(n + 1);
  let next = new Uint8Array(steps.length);
  let here = new Uint8Array(steps.length);
  const asks = steps.map((s) => (s.do === ASK ? conditions(s) : null));
  const todo = [];
  for (let k = 0; k <= n; k += 1) {
    const at = back ? k : n - k;
    here.fill(0);
    here[steps.length - 1] = 1;
    todo.push(steps.length - 1);
    if (k > 0) {
      const c = text[back ? at - 1 : at];
      for (const s of ones) {
        if (next[s + 1] && steps[s].like(c)) {
          here[s] = 1;
          todo.push(s);
        }
      }
    }
    while (todo.length) {
      for (const s of from[todo.pop()]) {
        if (!here[s] && (!asks[s] || asks[s][at])) {
          here[s] = 1;
          todo.push(s);
        }
      }
    }
    out[at] = here[0];
    [next, here] = [here, next];
  }
  return out;
}

function run(main, text, isWord) {
  const n = text.length;
  const places = new Map();
  const place = (name) => {
    if (!places.has(name)) {
      places.set(name, Uint8Array.from({ length: n + 1 }, (_, at) => {
        if (name === 'start') return at === 0;
        if (name === 'end') return at === n;
        const edge = (at > 0 && isWord(text[at - 1])) !== (at < n && isWord(text[at]));
        return name === 'edge' ? edge : !edge;
      }));
    }
    return places.get(name);
  };
  const conditions = (step) => {
    if (step.place) return place(step.place);
    const found = reach(step.look.run, text, conditions, step.look.back);
    return step.look.not ? found.map((x) => (x ? 0 : 1)) : found;
  };
  return reach(main, text, conditions, false).includes(1);
}

// ---------------------------------------------------------------- the pattern

// A pattern ready to be tested, compiled once: { test(text) }, or { why } when it is not applied: 'long', 'big' (its repeats
// written out), 'reference' (\1), 'unsupported', or not valid: 'class', 'group', 'repeat', 'escape', 'other'.
export function textPattern(source, { matchCase = false } = {}) {
  const src = String(source ?? '');
  if (!src.trim()) return { why: 'empty' };
  if (src.length > PATTERN_LIMITS.source) return { why: 'long' };
  const flags = matchCase ? 'u' : 'iu';
  try {
    // Never run: only read.
    RegExp(src, flags);
  } catch (err) {
    const said = String(err?.message || '').replace(/^.*\/[a-z]*:\s*/s, '');
    return { why: WHY.find(([re]) => re.test(said))?.[1] || 'other' };
  }
  try {
    const main = program(treeOf(src), flags, { budget: { left: PATTERN_LIMITS.steps } });
    const isWord = oneLike('\\w', flags);
    // The same text comes back often (a supplier, a department, a list drawn again).
    const known = new Map();
    return {
      test(text) {
        const s = String(text ?? '');
        let is = known.get(s);
        if (is === undefined) {
          is = run(main, chars(s.length > PATTERN_LIMITS.text * 2 ? s.slice(0, PATTERN_LIMITS.text * 2) : s).slice(0, PATTERN_LIMITS.text), isWord);
          if (known.size > 20000) known.clear();
          known.set(s, is);
        }
        return is;
      },
    };
  } catch (err) {
    return { why: err instanceof Refused ? err.why : 'other' };
  }
}
