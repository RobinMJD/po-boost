// A local copy (1.66, lib/install.js): loaded unpacked, it says so; from the store (or another program), never.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { variantOf, titleFor, localTitle, localIconOf, LOCAL_ICONS, LOCAL_LOGO } from '../../../extension/lib/install.js';

const EXTENSION = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../extension');

describe('local copy', () => {
  it('loaded unpacked (developer mode) is local; from the store, by another program or not said, the store\'s', () => {
    assert.deepEqual(['development', 'normal', 'sideload', 'admin', 'other', undefined, ''].map(variantOf), ['local', 'store', 'store', 'store', 'store', 'store', 'store']);
  });

  it('its toolbar tooltip says "PO Boost (local)" before what it says, the counts as they are', () => {
    assert.equal(titleFor('PO Boost — 3 receipts due by 15 Dec · 1 PO waiting for you', 'local'), 'PO Boost (local) — 3 receipts due by 15 Dec · 1 PO waiting for you');
    assert.equal(titleFor('Open PO Boost', 'local'), 'PO Boost (local) — Open PO Boost');
    assert.equal(titleFor('Ouvrir PO Boost', 'local'), 'PO Boost (local) — Ouvrir PO Boost');
    assert.equal(localTitle(localTitle('Open PO Boost')), 'PO Boost (local) — Open PO Boost', 'said once');
    assert.equal(localTitle(''), 'PO Boost (local)');
    assert.equal(titleFor('PO Boost — 2 POs waiting for you', 'store'), 'PO Boost — 2 POs waiting for you', 'the store\'s: as it is');
  });

  it('its icons: every toolbar size, the tab\'s and the logo, each a PNG of its size', async () => {
    assert.deepEqual([localIconOf('icons/icon16.png'), localIconOf('icons/icon32.png?v=1.66.0'), localIconOf('icons/logo.svg')],
      ['icons/dev/icon16.png', 'icons/dev/icon32.png?v=1.66.0', 'icons/logo.svg']);
    const manifest = JSON.parse(await readFile(path.join(EXTENSION, 'manifest.json'), 'utf8'));
    assert.deepEqual(Object.keys(LOCAL_ICONS), Object.keys(manifest.icons), 'the sizes of the manifest\'s');
    for (const [size, file] of Object.entries(LOCAL_ICONS)) {
      const png = await readFile(path.join(EXTENSION, file));
      assert.equal(png.subarray(1, 4).toString('latin1'), 'PNG', file);
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [Number(size), Number(size)], file);
    }
    assert.match(await readFile(path.join(EXTENSION, LOCAL_LOGO), 'utf8'), /<title>PO Boost \(local\)<\/title>/);
  });
});
