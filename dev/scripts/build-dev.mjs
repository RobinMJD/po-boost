// Builds a development copy of the extension pointed at a mock Talentia (VDoc included): development never reads
// production. Usage: node dev/scripts/build-dev.mjs --base http://127.0.0.1:8787 --out /tmp/po-boost-dev [--allow-remote]
// `base` must be this computer (the mock) unless allowRemote. The copy is made in a new folder next to `out`, then put in
// its place: `out` must not exist, or be a copy this script made (it holds MARKER). It is never the extension itself,
// a folder inside it, the project, or a folder holding them.
import { cp, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { mockOrganization } from '../mock-talentia/organization.mjs';
export const MARKER = '.po-boost-dev-build';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '../../extension');

const inside = (child, parent) => child.startsWith(`${parent}${path.sep}`);
const exists = (p) => stat(p).then((s) => s, () => null);

// `org`: the organization settings the build carries (lib/org-config.js): the mock's by default (VDoc is emulated by the
// mock too, on the same origin), or null for a build that starts with the setup (views/setup.js).
export async function buildDevExtension({ base, out, environment = 'development', allowRemote = false, org = undefined }) {
  const url = new URL(base);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`build-dev: ${base} is not an http(s) address`);
  if (!allowRemote && !LOOPBACK.has(url.hostname)) throw new Error(`build-dev: ${url.origin} is not this computer (the mock); allowRemote (--allow-remote) to build for it`);
  const source = await realpath(src);
  const project = path.dirname(source);
  const parent = await realpath(path.dirname(path.resolve(out)));
  const dest = path.join(parent, path.basename(path.resolve(out)));
  for (const kept of [source, project]) {
    if (dest === kept || inside(kept, dest)) throw new Error(`build-dev: ${dest} would replace ${kept}`);
  }
  if (inside(dest, source)) throw new Error(`build-dev: ${dest} is inside the extension`);
  const existing = await exists(dest);
  if (existing && !(existing.isDirectory() && await exists(path.join(dest, MARKER)))) {
    throw new Error(`build-dev: ${dest} exists and is not a development build of PO Boost; choose another output`);
  }

  const fresh = await mkdtemp(path.join(parent, `.${path.basename(dest)}-`));
  try {
    await cp(source, fresh, { recursive: true });
    await writeFile(path.join(fresh, MARKER), 'A development build of PO Boost (dev/scripts/build-dev.mjs), pointed at a mock: never released.\n');
    const settings = org === undefined ? mockOrganization(url.origin) : org;
    // Pointed at this computer's mock: its http address is allowed (never in a release, whose config.js is checked).
    await writeFile(path.join(fresh, 'config.js'), `export const CONFIG = Object.freeze({\n  environment: ${JSON.stringify(environment)},\n  insecure: ${url.protocol === 'http:'},\n  org: ${JSON.stringify(settings, null, 2).replace(/\n/g, '\n  ')},\n});\n`);
    const manifest = JSON.parse(await readFile(path.join(fresh, 'manifest.json'), 'utf8'));
    manifest.name = 'PO Boost (dev)';
    manifest.host_permissions = [`${url.protocol}//${url.hostname}/*`, `${url.origin}/*`];
    // The production policy, with the mock as the only server PO Boost may call.
    const csp = manifest.content_security_policy.extension_pages;
    if (!/(^|; )connect-src [^;]+/.test(csp)) throw new Error('manifest.json: no connect-src in the extension pages policy');
    manifest.content_security_policy.extension_pages = csp.replace(/(^|; )connect-src [^;]+/, `$1connect-src 'self' ${url.origin}`);
    await writeFile(path.join(fresh, 'manifest.json'), JSON.stringify(manifest, null, 2));
    if (existing) await rm(dest, { recursive: true, force: true });
    await rename(fresh, dest);
  } catch (err) {
    await rm(fresh, { recursive: true, force: true });
    throw err;
  }
  return dest;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (name, def) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : def;
  };
  const out = await buildDevExtension({
    base: arg('base', 'http://127.0.0.1:8787'), out: path.resolve(arg('out', '/tmp/po-boost-dev')), allowRemote: process.argv.includes('--allow-remote'),
  });
  console.log(`Dev extension written to ${out}`);
}
