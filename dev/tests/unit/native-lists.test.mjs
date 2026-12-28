// Every list of the app is its own (1.97, ui/list-field.js): typing filters it, it looks the same on every system. A
// native select or datalist opens the system's own list instead: none may come back into the extension.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../extension');
const TAGS = '(?:select|datalist|optgroup|option)';
const NATIVE = [
  new RegExp(`\\bh\\(\\s*['"\`]${TAGS}['"\`]`, 'g'),
  new RegExp(`createElement\\(\\s*['"\`]${TAGS}['"\`]`, 'g'),
  new RegExp(`<${TAGS}[\\s>]`, 'g'),
  /\bnew Option\(/g,
  /\blist: ?[`'"][^`'"]*-(?:list|options|suggestions)[`'"]/g,
];
const nativeIn = (text) => NATIVE.flatMap((rule) => [...text.matchAll(rule)].map((m) => text.slice(0, m.index).split('\n').length));

test('no native select or datalist in the extension', () => {
  const found = [];
  for (const entry of readdirSync(ROOT, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(?:js|html)$/.test(entry.name)) continue;
    const file = path.join(entry.parentPath, entry.name);
    for (const line of nativeIn(readFileSync(file, 'utf8'))) found.push(`${path.relative(ROOT, file)}:${line}`);
  }
  assert.deepEqual(found, [], 'use pickList or textList (ui/list-field.js)');
  // The rules see one when there is one.
  for (const text of ["h('select', null)", "h('datalist', { id })", '<select id="x">', "document.createElement('select')", "h('input', { list: 'x-list' })"]) assert.equal(nativeIn(text).length, 1, text);
});
