// How lists find an option as one types (lib/list-search.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findOptions, foldText, markParts } from '../../../extension/lib/list-search.js';

const LIST = [
  { value: 'a', label: 'Équipe Études', code: 'IT-01' },
  { value: 'b', label: 'Team Beta', hint: 'second floor', group: 'Teams' },
  { value: 'c', label: 'Cœur de réseau', words: 'core network' },
];
const found = (q) => findOptions(LIST, q).map((o) => o.value).join('');

test('each word typed, anywhere in the name, the code, the hint, the group or the other words', () => {
  assert.equal(found(''), 'abc');
  assert.equal(found('  '), 'abc');
  assert.equal(found('etudes equipe'), 'a');
  assert.equal(found('ÉTUD it-0'), 'a');
  assert.equal(found('floor beta'), 'b');
  assert.equal(found('teams'), 'b');
  assert.equal(found('coeur'), 'c');
  assert.equal(found('network'), 'c');
  assert.equal(found('beta network'), '');
});

test('what is typed is marked as written, accents and longer letters included', () => {
  assert.deepEqual(markParts('Équipe Études', 'etu'), [['Équipe ', false], ['Étu', true], ['des', false]]);
  assert.deepEqual(markParts('Cœur', 'oe'), [['C', false], ['œ', true], ['ur', false]]);
  assert.deepEqual(markParts('Team Beta', 'beta te'), [['Te', true], ['am ', false], ['Beta', true]]);
  assert.deepEqual(markParts('<b>x</b>', 'zz'), [['<b>x</b>', false]]);
  // Written decomposed (e + accent): both characters.
  assert.equal(markParts('e\u0301te', 'et').filter(([, on]) => on).map(([x]) => x).join(''), 'e\u0301t');
  assert.equal(foldText('L’été\u00a0: ß'), "l'ete : ss");
});
