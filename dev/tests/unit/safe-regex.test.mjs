// The patterns organization settings may give (1.81, lib/safe-regex.js): none that could take very long on a short text.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { riskyPattern, slowPattern } from '../../../extension/lib/safe-regex.js';
import { parseOrgSettings, storedOrgSettings } from '../../../extension/lib/org-config.js';
import { lineRefOf } from '../../../extension/lib/budget-ledger.js';

describe('a pattern from organization settings', () => {
  it('refuses a repeated group that itself repeats, or an alternation repeated, and takes the usual ID shapes', () => {
    for (const bad of ['(a+)+', '^(\\d*-?)*$', '(?:[A-Z]+\\d?)*x', '(a|ab)*c', '(?<id>\\w+){2,}', '((a)+)+', '(x+){5}']) assert.equal(riskyPattern(bad), true, bad);
    for (const good of ['^[A-Z]{3}-\\d{4}$', '^(?:AB|CD)-\\d{2,6}$', '(?:[A-Z]{3}-)+\\d+', '^\\(a+\\)+$', '^[(+*]+\\d+$', '^BL-\\d+(?:\\.\\d+)?$']) assert.equal(riskyPattern(good), false, good);
  });

  it('refuses three repeats without end that share characters, not those a certain character keeps apart (1.98)', () => {
    const bad = ['a*a*a*a*b', '^\\w+\\d+[A-Z0-9]*x$', '.*-.*-.*x', 'a+(?:b)?a+(?:b|a)a+c', '(?:ab)*(?:ab)*(?:ab)*c', 'a{1,}a{0,200}a*b', '^(\\d+)\\d+(\\d+)$', 'a*(?=b)a*(?<!b)a*c', 'é+é+é+x'];
    for (const p of bad) assert.equal(slowPattern(p), true, p);
    const good = ['^\\d+\\.\\d+\\.\\d+\\.\\d+$', '^[A-Z]+-\\d+-[A-Z]+-\\d+$', '(?<![A-Z])BL-\\d{5}(?!\\d)', '^[A-Z]*\\d+$', '^\\w+-\\w+-\\w+$', '^[A-Z]{2,6}[A-Z0-9]{0,8}[0-9]{1,8}$', '^\\s*BL\\d+\\s*$', '^(?:AB\\d+|CD\\d+)$', '\\u0041+-\\x42+-C+'];
    for (const p of good) assert.equal(slowPattern(p), false, p);
  });

  it('is refused in budgets.lineRef, and ignored when saved by an earlier version', () => {
    const file = (pattern) => ({ format: 'po-boost-organization', version: 2, talentia: { url: 'https://finance.example.org', signInName: 'acme' }, budgets: { lineRef: { pattern } } });
    assert.deepEqual(parseOrgSettings(file('^(\\w+)+$')).problems.map((p) => p.key), ['org.err.budgetsPattern']);
    assert.deepEqual(parseOrgSettings(file('a*a*a*a*b')).problems.map((p) => p.key), ['org.err.budgetsPattern']);
    assert.equal(parseOrgSettings(file('^[A-Z]{3}-\\d{4}$')).settings.budgets.lineRef.pattern, '^[A-Z]{3}-\\d{4}$');
    assert.equal(lineRefOf({ budgets: { lineRef: { pattern: '^(\\w+)+$' } } }).pattern, null);
    // Settings in use with one an earlier version took stay in use, that pattern aside (1.98).
    const kept = storedOrgSettings(file('a*a*a*a*b'));
    assert.deepEqual([kept.talentia.url, lineRefOf(kept).pattern], ['https://finance.example.org', null]);
  });
});
