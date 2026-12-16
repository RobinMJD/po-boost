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
