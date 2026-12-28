// Patterns typed in a filter (1.97, lib/text-pattern.js): the same answers as the browser's own engine, on every sort of
// pattern; those that would freeze it answered at once; what is refused, and why.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textPattern, PATTERN_LIMITS } from '../../../extension/lib/text-pattern.js';

const TEXTS = ['', 'a', 'ab', 'aab', 'abc cab', 'CC-TEST-1', 'Licence 2027', 'License Q4 2026 - CT-1027', 'Été à Orly', 'étude\nsuite', '12 345,67 €', 'x😀y', 'a_b', 'ſK', 'aaaa bbbb', '-]^$.'];
const agree = (source, matchCase = false, texts = TEXTS) => {
  const p = textPattern(source, { matchCase });
  assert.ok(p.test, `${source}: ${p.why}`);
  const re = new RegExp(source, matchCase ? 'u' : 'iu');
  for (const s of texts) assert.equal(p.test(s), re.test(s), `/${source}/ on ${JSON.stringify(s)}${matchCase ? ', case kept' : ''}`);
};

test('the same answers as the browser: characters, places, groups, repeats, what comes before or after', () => {
  for (const source of ['^CC-TEST', '\\b2027\\b', 'licen[cs]e', '^(?!.*2026)', 'a|b', '^(?:a|ab)(?:c|bcd)*$', '(?<year>20\\d{2})', '^a{2}b', '^a{1,3}$', 'a{0}b', 'a{2,}', '(?<=Q4 )2026', '(?<!Q4 )2026', '(?<=a+)b', '\\p{L}+$', '\\P{L}',
    '[^a-z]', '[\\]\\-^]', '.', '^.$', '^..$', '\\u{1F600}', '\\uD83D\\uDE00', '\\x61', '\\s', '\\S+\\s\\S+', '^$', '$', '(?=a)', '(?:a?)*b', '(?:a*)*b', '(a+)+b', '(?:(?=a)a|b)+$', 'été', '\\n', '€$', '[\\p{Lu}]', '(?:)', '|a', 'k', 's', '\\w{2}', '\\.', '\\$', '^(?=.*Q4)(?=.*2026)', 'a+?b', '(?!a)', '(?:(?!b).)*$']) {
    agree(source);
    agree(source, true);
  }
  // The browser also looks for a place between the two halves of an emoji: there is none here.
  agree('\\B', false, TEXTS.filter((s) => !s.includes('😀')));
});

test('the same answers on patterns made at random', () => {
  let seed = 7;
  const n = (max) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * max); };
  const one = (list) => list[n(list.length)];
  const make = (deep) => {
    const kind = deep ? n(9) : 0;
    if (kind <= 2) return one(['a', 'b', 'c', '.', '[ab]', '[^a]', '\\w', '\\b', '\\B', '^', '$', '\\W', '-']);
    if (kind === 3) return `(?:${make(deep - 1)}|${make(deep - 1)})`;
    if (kind === 4) return `(${make(deep - 1)})${one(['*', '+', '?', '{2}', '{1,2}', '*?', '{0,2}'])}`;
    if (kind === 5) return `${one(['(?=', '(?!', '(?<=', '(?<!'])}${make(deep - 1)})`;
    return make(deep - 1) + make(deep - 1);
  };
  const texts = Array.from({ length: 25 }, () => Array.from({ length: n(9) }, () => one(['a', 'b', 'c', '-', 'A'])).join(''));
  for (let i = 0; i < 1500; i += 1) agree(make(4), i % 2 === 0, texts);
});

test('patterns that would freeze the browser are answered at once, on the longest texts', () => {
  const long = 'a'.repeat(PATTERN_LIMITS.text);
  let most = 0;
  for (const source of ['a*a*a*a*a*a*b', '(a+)+b', '(a|a)*b', '(?:a|a){30}b', '^(?:a?){40}a{40}b', '(.*)*x', '(?:.*a){20}b', '.*.*.*.*.*.*.*=', '^(?!(a+)+b)(a|aa)+c', '(?<=(?:a+)+)b', '(?:(?=.*a.*a.*b)a?)*c', '(\\w+\\s?)*!', '(?:a{0,20}){0,10}b']) {
    const p = textPattern(source);
    assert.ok(p.test, `${source}: ${p.why}`);
    const start = performance.now();
    for (let i = 0; i < 5; i += 1) assert.equal(p.test(long.slice(i + 1)), false, source);
    const took = performance.now() - start;
    most = Math.max(most, took);
    assert.ok(took < 1500, `${source}: ${Math.round(took)} ms for five texts`);
  }
});

test('refused, with the reason: not valid, too long, too many repeats, a reference to a group', () => {
  const why = { '[ab': 'class', 'b-[z-a]': 'class', '(ab': 'group', 'ab)': 'group', '*a': 'repeat', 'a**': 'repeat', 'a{3,1}': 'repeat', '\\q': 'escape', '\\p{Nope}': 'escape', '(a)\\1': 'reference', '(?<x>a)\\k<x>': 'reference', 'a{700}': 'big', '(?:){999999999}': 'big', '(?:a{50}){50}': 'big', '(?:a{0,20}){0,20}b': 'big', '  ': 'empty', [`${'a'.repeat(PATTERN_LIMITS.source)}b`]: 'long' };
  for (const [source, reason] of Object.entries(why)) assert.equal(textPattern(source).why, reason, source);
});
