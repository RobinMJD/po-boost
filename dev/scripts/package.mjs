// The release of PO Boost for the Chrome Web Store and Edge Add-ons: dist/po-boost-<version>.zip, made only of the files of
// extension/ a release holds (FILES), once every check of checkRelease() passes: no server of its own (the organization
// settings name Talentia and VDoc, lib/org-config.js; access to them is asked for at setup), the security policy, no
// development hook, no capture, secret or debugging, backups never imported in clear. The same files give the same archive, byte for byte, with the same Node (entries sorted, a fixed date, no extra
// fields). The archive is read back before it is kept, and saved with its SHA-256 (.sha256) and the SHA-256 of each file
// in it (.files.txt). Nothing is deleted.
// Usage (from po-boost/dev): node scripts/package.mjs [--out <dir>]   (default: po-boost/dist)
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

const here = path.dirname(fileURLToPath(import.meta.url));
export const EXTENSION = path.resolve(here, '../../extension');
export const CHANGELOG = path.resolve(here, '../../CHANGELOG.md');

// No server is built in (1.64): access is optional, asked for the organization's addresses only (views/setup.js).
const OPTIONAL_HOSTS = ['https://*/*'];
// Addresses standing for an organization's, to check the network rules a release would install for them.
export const EXAMPLE_ORG = Object.freeze({
  baseUrl: 'https://example.finance.talentiacloud.com', vdocBaseUrl: 'https://vdoc-example.fr.saas-talentia.eu',
  vdocOrdersUrl: 'https://vdoc-example.fr.saas-talentia.eu/vdoc/easysite/workplace/applications/orders/index?block=List',
});
const ORIGINS = [EXAMPLE_ORG.baseUrl, EXAMPLE_ORG.vdocBaseUrl];
// What a release holds: any other file in extension/ stops it (a capture, notes, macOS metadata…).
const FILES = [
  /^(manifest\.json|app\.html|app\.js|boot\.js|org\.js|background\.js|config\.js|THIRD_PARTY_NOTICES\.txt)$/,
  /^(lib|lib\/demo|lib\/talentia|lib\/vdoc|ui|views)\/[a-z][a-z0-9-]*\.js$/,
  /^styles\/[a-z][a-z0-9-]*\.css$/,
  /^icons\/[a-z][a-z0-9-]*\.(png|svg)$/,
  // The demo's copy of Talentia (1.64): its synthetic pages and answers.
  /^lib\/demo\/fixtures\/[a-z][A-Za-z0-9-]*\.(html|json|xml|tswe)$/,
  // The manifest's texts in each language the store lists PO Boost in (1.64.3).
  /^_locales\/(en_US|fr)\/messages\.json$/,
];
// The languages of the manifest's texts (1.64.3): the store offers a listing in each, and only in those.
const LOCALES = ['en_US', 'fr'];
const MESSAGES = ['description', 'actionTitle'];
const REQUIRED = ['manifest.json', 'app.html', 'app.js', 'boot.js', 'org.js', 'background.js', 'config.js', 'THIRD_PARTY_NOTICES.txt',
  ...LOCALES.map((locale) => `_locales/${locale}/messages.json`)];
// unlimitedStorage: what PO Boost keeps can outgrow the 10 MB the browser gives an extension otherwise (the ledger alone
// is about 3 MB at its 5,000 POs), past which saving fails, and sending with it (1.64.1).
// cookies: only to tell whether Finance's session is the one a receipt page was opened in (a digest, never kept as is).
// tabGroups: sign-in tabs in a "PO Boost" group of their own (1.44).
const PERMISSIONS = ['storage', 'unlimitedStorage', 'declarativeNetRequestWithHostAccess', 'cookies', 'tabGroups'];
const UNEXPECTED_KEYS = ['content_scripts', 'web_accessible_resources', 'optional_permissions', 'host_permissions', 'update_url', 'key', 'sandbox',
  'declarative_net_request', 'chrome_url_overrides', 'devtools_page', 'side_panel', 'oauth2', 'commands'];
// The manifest's keys: any other one stops a release (1.47.1).
const MANIFEST_KEYS = ['manifest_version', 'name', 'short_name', 'version', 'description', 'default_locale', 'minimum_chrome_version', 'icons', 'action', 'background',
  'permissions', 'optional_host_permissions', 'content_security_policy', 'externally_connectable', 'incognito'];
// The extension pages' security policy, directive by directive.
const POLICY = Object.freeze({
  'default-src': ["'self'"], 'script-src': ["'self'"], 'style-src': ["'self'"], 'img-src': ["'self'"], 'connect-src': ["'self'", 'https:'],
  'object-src': ["'none'"], 'base-uri': ["'none'"], 'form-action': ["'none'"], 'frame-ancestors': ["'none'"],
  'require-trusted-types-for': ["'script'"], 'trusted-types': ["'none'"],
});
const TEXT = /\.(js|json|html|css|svg|txt|xml|tswe)$/;
// Never in a release.
const FORBIDDEN = [
  [/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./, 'a token (JWT)'],
  [/\b(JSESSIONID|ASP\.NET_SessionId|ESTSAUTH[A-Z]*|SignInStateCookie)=/i, 'a session cookie'],
  // The demo's made-up people use the reserved example domains (RFC 2606).
  [/[A-Za-z0-9._%+-]+@(?!example\.(com|org|net)\b)[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/, 'an e-mail address'],
  // XML namespace names are not addresses (nothing is fetched from them): SVG's, and those an Excel file needs (lib/xlsx.js).
  [/\bhttp:\/\/(?!www\.w3\.org\/2000\/svg\b|www\.w3\.org\/1999\/xhtml\b|www\.w3\.org\/2001\/XMLSchema-instance\b|schemas\.openxmlformats\.org\/|purl\.org\/dc\/(elements\/1\.1|terms)\/)/, 'an http:// address'],
  [/\b(localhost|127\.0\.0\.1)\b/, 'a local server'],
  [/\bdebugger\b/, 'a debugger statement'],
  [/\bconsole\.[a-z]+\(/, 'console output'],
  [/sourceMappingURL=/, 'a source map'],
];
// An image that runs nothing and loads nothing.
const ACTIVE_SVG = /<script\b|\son[a-z]+\s*=|javascript:|<foreignObject\b|\bhref\s*=\s*["'](?!#)/i;
const HOOK = /^if \(CONFIG\.environment === 'development'\) window\.__poBoost = ctx;$/m;
// config.js as released, to the byte (1.64.1): nothing can ride along in it (development builds write their own).
export const RELEASED_CONFIG = `// Build configuration. Development builds overwrite this file (dev/scripts/build-dev.mjs) with the local mock's
// organization settings; a released PO Boost has none: its first start asks for them (views/setup.js, lib/org-config.js).
export const CONFIG = Object.freeze({
  environment: 'production',
  org: null,
});
`;

async function filesOf(dir, base, out, odd) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const name = path.relative(base, abs).split(path.sep).join('/');
    if (entry.isDirectory()) await filesOf(abs, base, out, odd);
    else if (entry.isFile()) out.set(name, await readFile(abs));
    else odd.push(name);
  }
  return out;
}

function policyOf(text) {
  const out = {};
  for (const part of String(text ?? '').split(';').map((x) => x.trim()).filter(Boolean)) {
    const [directive, ...values] = part.split(/\s+/);
    out[directive] = values;
  }
  return out;
}

async function configOf(code) {
  try {
    return (await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)).CONFIG ?? null;
  } catch {
    return null;
  }
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function moduleOf(code) {
  try {
    return await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  } catch {
    return null;
  }
}

// What is wrong with the network rules a release installs (background.js, lib/net-rules.js), as sentences.
export function netRuleProblems(background, rulesModule, config) {
  const out = [];
  if (!/^import \{ headerRules, HEADER_RULE_ID, VDOC_RULE_ID \} from '\.\/lib\/net-rules\.js';$/m.test(background) || /modifyHeaders|addRules:/.test(background)
    || (background.match(/\baddRules\b/g) || []).length !== 2 || !/const addRules = org && !org\.demo\s*\?\s*headerRules\(/.test(background)) {
    out.push('background.js: network rules not only from lib/net-rules.js');
  }
  let rules = null;
  try {
    rules = config && rulesModule?.headerRules?.(config, 'a'.repeat(32));
  } catch {
    rules = null;
  }
  if (!Array.isArray(rules) || !rules.length) return [...out, 'lib/net-rules.js: no network rules'];
  for (const r of rules) {
    const c = r?.condition || {};
    const headers = (r?.action?.requestHeaders || []).map((x) => x.header).sort().join();
    const target = c.regexFilter || c.urlFilter || '';
    if (r?.action?.type !== 'modifyHeaders' || headers !== 'Origin,Referer' || r.action.responseHeaders) out.push(`lib/net-rules.js: rule ${r?.id} changes more than Origin and Referer`);
    if (!same(c.initiatorDomains, ['a'.repeat(32)]) || !same(c.resourceTypes, ['xmlhttprequest'])) out.push(`lib/net-rules.js: rule ${r?.id} is not only PO Boost's own XHR`);
    if (!ORIGINS.some((o) => target.startsWith(`^${o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/`) || target.startsWith(`|${o}/`))) out.push(`lib/net-rules.js: rule ${r?.id} is not limited to the organization's servers`);
    for (const key of Object.keys(c)) if (!['initiatorDomains', 'resourceTypes', 'regexFilter', 'urlFilter', 'requestMethods'].includes(key)) out.push(`lib/net-rules.js: rule ${r?.id}, ${key} is not expected`);
  }
  return out;
}

// The release `dir` would make: { files (path → bytes, sorted by path), version, problems (sentences, none when it can be
// released) }. `changelog`: CHANGELOG.md's text, which must have a line for the version.
export async function checkRelease(dir = EXTENSION, { changelog = null } = {}) {
  const odd = [];
  const found = await filesOf(dir, dir, new Map(), odd);
  const files = new Map([...found].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  const problems = odd.map((name) => `${name}: not a plain file`);
  const say = (text) => problems.push(text);
  const text = (name) => files.get(name)?.toString('utf8') ?? '';

  for (const name of files.keys()) if (!FILES.some((re) => re.test(name))) say(`${name}: not a file a release holds`);
  for (const name of REQUIRED) if (!files.has(name)) say(`${name}: missing`);

  let manifest = {};
  try {
    manifest = JSON.parse(text('manifest.json'));
  } catch {
    say('manifest.json: not JSON');
  }
  const version = typeof manifest.version === 'string' ? manifest.version : '';
  if (manifest.manifest_version !== 3) say('manifest.json: manifest_version is not 3');
  if (!/^\d+\.\d+\.\d+$/.test(version)) say('manifest.json: version is not x.y.z');
  if (manifest.name !== 'PO Boost') say('manifest.json: name is not "PO Boost"');
  if (manifest.default_locale !== LOCALES[0]) say(`manifest.json: default_locale is not ${LOCALES[0]}`);
  if (manifest.description !== '__MSG_description__' || manifest.action?.default_title !== '__MSG_actionTitle__') {
    say('manifest.json: description and action title are not the _locales messages');
  }
  for (const locale of LOCALES) {
    const name = `_locales/${locale}/messages.json`;
    if (!files.has(name)) continue;
    let messages = {};
    try {
      messages = JSON.parse(text(name));
    } catch {
      say(`${name}: not JSON`);
    }
    for (const key of MESSAGES) if (typeof messages[key]?.message !== 'string' || !messages[key].message.trim()) say(`${name}: no ${key}`);
    // The store and the browser show at most 132 characters of a description.
    if ((messages.description?.message || '').length > 132) say(`${name}: description over 132 characters`);
  }
  if (!same(manifest.permissions, PERMISSIONS)) say(`manifest.json: permissions are not ${PERMISSIONS.join(', ')}`);
  if (!same(manifest.optional_host_permissions, OPTIONAL_HOSTS)) say(`manifest.json: optional host permissions are not ${OPTIONAL_HOSTS.join(', ')}`);
  for (const key of UNEXPECTED_KEYS) if (key in manifest) say(`manifest.json: ${key} is not expected`);
  for (const key of Object.keys(manifest)) if (!MANIFEST_KEYS.includes(key) && !UNEXPECTED_KEYS.includes(key)) say(`manifest.json: ${key} is not expected`);
  if (manifest.incognito !== 'not_allowed') say('manifest.json: incognito is not "not_allowed"');
  if (!same(manifest.externally_connectable, { ids: [] })) say('manifest.json: other extensions may connect');
  if (manifest.background?.service_worker !== 'background.js' || manifest.background?.type !== 'module') say('manifest.json: background is not the background.js module');
  const policy = policyOf(manifest.content_security_policy?.extension_pages);
  for (const [directive, values] of Object.entries(POLICY)) {
    if (!same(policy[directive], values)) say(`manifest.json: security policy, ${directive} is not ${values.join(' ')}`);
  }
  for (const directive of Object.keys(policy)) if (!(directive in POLICY)) say(`manifest.json: security policy, ${directive} is not expected`);
  if (Object.keys(manifest.content_security_policy || {}).some((key) => key !== 'extension_pages')) say('manifest.json: security policy, only extension_pages is expected');
  for (const icon of [...Object.values(manifest.icons || {}), ...Object.values(manifest.action?.default_icon || {})]) {
    if (!files.has(icon)) say(`manifest.json: icon ${icon} missing`);
  }

  const config = await configOf(text('config.js'));
  if (!config || config.environment !== 'production' || config.org !== null || Object.keys(config).length !== 2) {
    say('config.js: not the production configuration (no organization built in)');
  }
  if (text('config.js') !== RELEASED_CONFIG) say('config.js: not the released file, to the byte');
  // The network rules: made only by lib/net-rules.js, and only for PO Boost's own XHR to the organization's servers' paths.
  for (const problem of netRuleProblems(text('background.js'), await moduleOf(text('lib/net-rules.js')), EXAMPLE_ORG)) say(problem);

  for (const [name, data] of files) {
    if (!TEXT.test(name)) continue;
    const content = data.toString('utf8');
    for (const [re, what] of FORBIDDEN) if (re.test(content)) say(`${name}: ${what}`);
    if (name.endsWith('.svg') && ACTIVE_SVG.test(content)) say(`${name}: an image with a script or a link`);
    if (name !== 'app.js' && content.includes('__poBoost')) say(`${name}: the development hook`);
  }
  const app = text('app.js');
  if ((app.match(/__poBoost/g) || []).length !== 1 || !HOOK.test(app)) say('app.js: the development hook is not kept to development builds');
  const transfer = text('ui/transfer.js');
  if (!transfer.includes('downloadJson(name, await protectBackup(file, password))') || transfer.includes('backupProtect')) {
    say('ui/transfer.js: a backup may be saved without its password');
  }
  // Backups never imported in clear: lib/backup.js as it is in `dir`.
  try {
    const { planImport, ImportError } = await import(pathToFileURL(path.join(dir, 'lib/backup.js')).href);
    let code = null;
    try {
      planImport({ format: 'po-boost-backup', formatVersion: 1 }, {}, {});
    } catch (err) {
      code = err instanceof ImportError ? err.code : String(err);
    }
    if (code !== 'unprotected') say('lib/backup.js: a backup in clear is not refused');
  } catch (err) {
    say(`lib/backup.js: could not be checked (${err.message})`);
  }
  if (changelog != null && version && !new RegExp(`^\\| ${version.replace(/\./g, '\\.')} \\|`, 'm').test(changelog)) {
    say(`CHANGELOG.md: no line for ${version}`);
  }
  return { files, version, problems };
}

// 1980-01-01 00:00, the earliest date a zip can hold: no build time in the archive.
const DOS_DATE = (1 << 5) | 1;
const DOS_TIME = 0;
const UTF8_NAMES = 0x0800;
const READABLE = (0o100644 << 16) >>> 0;

// A zip archive of `files` (path → bytes), in their order: deflated, or stored when that is not smaller.
export function zip(files) {
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nameBytes = Buffer.from(name, 'utf8');
    const deflated = deflateRawSync(data, { level: 9 });
    const method = deflated.length < data.length ? 8 : 0;
    const body = method === 8 ? deflated : data;
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(UTF8_NAMES, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(UTF8_NAMES, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(READABLE, 38);
    central.writeUInt32LE(offset, 42);
    parts.push(local, nameBytes, body);
    directory.push(central, nameBytes);
    offset += local.length + nameBytes.length + body.length;
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.size, 8);
  end.writeUInt16LE(files.size, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, central, end]);
}

// The files of an archive zip() made, each checked against its size and CRC: an archive is read back before it is kept.
export function unzip(archive) {
  const end = archive.length - 22;
  if (end < 0 || archive.readUInt32LE(end) !== 0x06054b50) throw new Error('zip: no end of central directory');
  const count = archive.readUInt16LE(end + 10);
  let at = archive.readUInt32LE(end + 16);
  const out = new Map();
  for (let i = 0; i < count; i += 1) {
    if (archive.readUInt32LE(at) !== 0x02014b50) throw new Error('zip: damaged central directory');
    const method = archive.readUInt16LE(at + 10);
    const crc = archive.readUInt32LE(at + 16);
    const size = archive.readUInt32LE(at + 20);
    const length = archive.readUInt32LE(at + 24);
    const nameLength = archive.readUInt16LE(at + 28);
    const local = archive.readUInt32LE(at + 42);
    const name = archive.toString('utf8', at + 46, at + 46 + nameLength);
    if (archive.readUInt32LE(local) !== 0x04034b50) throw new Error(`zip: ${name}: damaged`);
    const start = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
    const body = archive.subarray(start, start + size);
    let data;
    try {
      data = method === 8 ? inflateRawSync(body) : Buffer.from(body);
    } catch {
      throw new Error(`zip: ${name}: damaged`);
    }
    if (data.length !== length || crc32(data) !== crc) throw new Error(`zip: ${name}: damaged`);
    out.set(name, data);
    at += 46 + nameLength + archive.readUInt16LE(at + 30) + archive.readUInt16LE(at + 32);
  }
  return out;
}

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--out');
  const out = path.resolve(i > 0 ? process.argv[i + 1] : path.resolve(here, '../../dist'));
  const { files, version, problems } = await checkRelease(EXTENSION, { changelog: await readFile(CHANGELOG, 'utf8') });
  // The manifest, the development package and the release notes name the same version.
  const devVersion = JSON.parse(await readFile(path.resolve(here, '../package.json'), 'utf8')).version;
  if (version && devVersion !== version) problems.push(`dev/package.json: version ${devVersion} is not the manifest's ${version}`);
  const notes = await readFile(path.resolve(here, `../../docs/releases/v${version}.md`), 'utf8').catch(() => null);
  if (version && !notes) problems.push(`docs/releases/v${version}.md: missing`);
  if (problems.length) {
    process.stderr.write(`PO Boost ${version || ''} cannot be released:\n${problems.map((p) => `  - ${p}`).join('\n')}\n`);
    process.exit(1);
  }
  const archive = zip(files);
  const back = unzip(archive);
  if (back.size !== files.size || [...files].some(([name, data]) => !back.get(name)?.equals(data))) throw new Error('The archive does not give the files back as they are.');
  const name = `po-boost-${version}.zip`;
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, name), archive);
  await writeFile(path.join(out, `${name}.sha256`), `${sha256(archive)}  ${name}\n`);
  await writeFile(path.join(out, `po-boost-${version}.files.txt`), `${[...files].map(([file, data]) => `${sha256(data)}  ${file}`).join('\n')}\n`);
  process.stdout.write(`${path.join(out, name)}\n${files.size} files, ${archive.length} bytes, SHA-256 ${sha256(archive)} (Node ${process.version})\n`);
}
