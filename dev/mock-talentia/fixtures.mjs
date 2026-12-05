// The test copy of Talentia's fixtures (extension/lib/demo/fixtures.js), read from their files: imported first by every
// module of this folder, so that they are readable before anything uses them.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setFixtureReader } from '../../extension/lib/demo/fixtures.js';

export * from '../../extension/lib/demo/fixtures.js';
export const FIXTURE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../extension/lib/demo/fixtures');
setFixtureReader((name) => fs.readFileSync(path.join(FIXTURE_DIR, name), 'utf8'));
