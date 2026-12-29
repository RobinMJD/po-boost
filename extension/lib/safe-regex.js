// Whether a regular expression from organization settings could take very long on a short text (1.81): a group repeated
// a variable number of times that itself holds a variable repeat, as (a+)+ or (\d*-?)*, or an alternation, as (a|ab)*.
// A heuristic (it reads the pattern, it does not run it): it may refuse a harmless pattern, which can always be written
// without such a group, and catches the usual catastrophic ones.
export function riskyPattern(source) {
  const src = String(source ?? '');
  const stack = [{ variable: false, alt: false }];
  let closed = null;
  // The quantifier at `i`, if any: { end, variable, unbounded }.
  const quantifierAt = (i) => {
    const c = src[i];
    if (c === '*' || c === '+') return { end: i + 1, variable: true, unbounded: true };
    if (c === '?') return { end: i + 1, variable: true, unbounded: false };
    if (c === '{') {
      const m = /^\{(\d+)(,(\d*))?\}/.exec(src.slice(i));
      if (!m) return null;
      const min = Number(m[1]);
      const max = m[2] ? (m[3] === '' ? Infinity : Number(m[3])) : min;
      return { end: i + m[0].length, variable: max > min, unbounded: max === Infinity || max > 1 };
    }
    return null;
  };
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    let atomEnd = i + 1;
    let group = null;
    if (c === '\\') atomEnd = i + 2;
    else if (c === '[') {
      let j = i + 1;
      if (src[j] === '^') j++;
      if (src[j] === ']') j++;
      while (j < src.length && src[j] !== ']') j += src[j] === '\\' ? 2 : 1;
      atomEnd = j + 1;
    } else if (c === '(') {
      stack.push({ variable: false, alt: false });
      i++;
      if (src[i] === '?') { i++; if (src[i] === '<' && src[i + 1] !== '=' && src[i + 1] !== '!') { while (i < src.length && src[i] !== '>') i++; } i++; }
      continue;
    } else if (c === ')') {
      if (stack.length > 1) group = stack.pop();
    } else if (c === '|') {
      stack[stack.length - 1].alt = true;
      i++;
      continue;
    }
    closed = group;
    const q = quantifierAt(atomEnd);
    const top = stack[stack.length - 1];
    if (q) {
      if (closed && q.unbounded && (closed.variable || (closed.alt && q.variable))) return true;
      if (q.variable) top.variable = true;
      i = q.end;
      if (src[i] === '?') i++;
    } else i = atomEnd;
    if (closed?.variable) top.variable = true;
  }
  return false;
}

// One character of a pattern, a group's opening, or anything else that takes no character (^, $, \b).
const PART_RE = /\\(?:u[0-9A-Fa-f]{4}|x[0-9A-Fa-f]{2}|c[A-Za-z]|k<[^>]*>|[^])|\[(?:\\[^]|[^\]\\])*\]|\((?:\?(?:<?[=!]|:|<[^>]*>))?|[^]/g;
const REPEAT_RE = /^(?:[*+?]|\{(\d+)(,(\d*))?\})\??/;
const ENDLESS = 20; // {0,20} and less is not one

// A pattern such as a*a*a*b (1.98), asked for budget line IDs, looked for in every line of every PO. Apart
// from riskyPattern: a file that gives one is refused, while settings saved with it still open.
// It says whether three repeats without end can take the same characters, with nothing certain between them that they cannot
// take: the browser then tries every way to share a text out, a time that grows with its length to the power 4.
export function slowPattern(source) {
  const src = String(source ?? '');
  const parts = [];
  const open = [];
  for (let i = 0; i < src.length;) {
    PART_RE.lastIndex = i;
    const text = PART_RE.exec(src)[0];
    i += text.length;
    if (text[0] === '(') { open.push({ from: parts.length, look: /^\(\?<?[=!]/.test(text) }); continue; }
    if (text === '|') {
      const from = open.at(-1)?.from ?? 0;
      for (const p of parts.slice(from)) p.sure = false;
      if (open.length) open.at(-1).choice = true;
      continue;
    }
    if (text === '^' || text === '$' || /^\\[bB]$/.test(text)) continue;
    const group = text === ')' ? open.pop() : null;
    if (text === ')' && !group) continue;
    const q = REPEAT_RE.exec(src.slice(i));
    if (q) i += q[0].length;
    const min = !q ? 1 : q[1] ? Number(q[1]) : q[0][0] === '+' ? 1 : 0;
    const max = !q ? 1 : q[1] ? (!q[2] ? min : q[3] ? Number(q[3]) : Infinity) : q[0][0] === '?' ? 1 : Infinity;
    const endless = max - min > ENDLESS;
    if (!group) parts.push({ texts: [text], endless, sure: min > 0 });
    else {
      const within = parts.slice(group.from);
      if (!min || group.look || group.choice) for (const p of within) p.sure = false;
      if (endless) parts.splice(group.from, within.length, { texts: within.flatMap((p) => p.texts), endless, sure: false });
    }
  }
  if (parts.filter((p) => p.endless).length < 3) return false;

  const alphabet = [...new Set([...Array.from({ length: 256 }, (_, c) => String.fromCharCode(c)), ...src])];
  const known = new Map();
  const taken = (text) => {
    if (!known.has(text)) {
      let set = alphabet;
      if (!/^\\[1-9k]/.test(text)) {
        const one = new RegExp(`^(?:${text})$`, 'i');
        set = alphabet.filter((c) => one.test(c));
      }
      known.set(text, new Set(set.length ? set : alphabet));
    }
    return known.get(text);
  };
  const setOf = (p) => new Set(p.texts.flatMap((x) => [...taken(x)]));
  try {
    return parts.some((first, at) => {
      if (!first.endless) return false;
      let shared = setOf(first);
      let count = 1;
      for (const p of parts.slice(at + 1)) {
        const both = new Set([...setOf(p)].filter((c) => shared.has(c)));
        if (!both.size) {
          if (p.sure) return false;
        } else if (p.endless) {
          shared = both;
          count += 1;
          if (count >= 3) return true;
        }
      }
      return false;
    });
  } catch {
    return false; // not a valid pattern: refused for that
  }
}
