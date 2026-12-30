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
import { crc32, deflateRawSync, inflateRawSync, inflateSync } from 'node:zlib';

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
// The rules are checked for the example, for another organization (another Talentia tenant, a VDoc elsewhere) and for one
// without VDoc (on its own address, with a port), each with another extension id, the store's included: rules right for
// the example's addresses, or for a test id, alone are not enough.
const NET_RULE_CHECKS = Object.freeze([
  [EXAMPLE_ORG, 'abcdefghijklmnopabcdefghijklmnop'],
  [{ baseUrl: 'https://other-tenant.finance.talentiacloud.com', vdocBaseUrl: 'https://vdoc.example.org',
    vdocOrdersUrl: 'https://vdoc.example.org/vdoc/easysite/workplace/applications/purchases/index?block=Orders%20list' }, 'dpganijiingbehknahhmijpklbanpmaj'],
  [{ baseUrl: 'https://finance.example.net:8443', vdocBaseUrl: '', vdocOrdersUrl: '' }, 'ponmlkjihgfedcbaponmlkjihgfedcba'],
]);
// What a release holds: any other file in extension/ stops it (a capture, notes, macOS metadata…).
const FILES = [
  // managed-schema.json (1.96): what an organization's IT may set through the browser's policies.
  /^(manifest\.json|managed-schema\.json|app\.html|app\.js|boot\.js|org\.js|background\.js|config\.js|popup\.html|popup\.js|THIRD_PARTY_NOTICES\.txt)$/,
  // PO Boost's page script on the services' sites the user allowed (1.75).
  /^service\/page\.js$/,
  /^(lib|lib\/demo|lib\/talentia|lib\/vdoc|ui|views)\/[a-z][a-z0-9-]*\.js$/,
  /^styles\/[a-z][a-z0-9-]*\.css$/,
  // icons/dev/: a local copy's (1.66, dev/scripts/dev-icons.mjs).
  /^icons\/(dev\/)?[a-z][a-z0-9-]*\.(png|svg)$/,
  // The demo's copy of Talentia (1.64): its synthetic pages and answers.
  /^lib\/demo\/fixtures\/[a-z][A-Za-z0-9-]*\.(html|json|xml|tswe)$/,
  // The manifest's texts in each language the store lists PO Boost in (1.64.3).
  /^_locales\/(en_US|fr)\/messages\.json$/,
];
// The languages of the manifest's texts (1.64.3): the store offers a listing in each, and only in those.
const LOCALES = ['en_US', 'fr'];
const MESSAGES = ['description', 'actionTitle'];
const REQUIRED = ['manifest.json', 'managed-schema.json', 'app.html', 'app.js', 'boot.js', 'org.js', 'background.js', 'config.js', 'popup.html', 'popup.js', 'service/page.js', 'THIRD_PARTY_NOTICES.txt',
  ...LOCALES.map((locale) => `_locales/${locale}/messages.json`)];
// unlimitedStorage: what PO Boost keeps can outgrow the 10 MB the browser gives an extension otherwise (the ledger alone
// is about 3 MB at its 5,000 POs), past which saving fails, and sending with it (1.64.1).
// cookies: only to tell whether Finance's session is the one a receipt page was opened in (a digest, never kept as is).
// tabGroups: sign-in tabs in a "PO Boost" group of their own (1.44).
// alarms: the icon's counts kept current, and the month-end reminder at the time chosen (1.66, lib/badge.js).
// scripting (1.75): PO Boost's page script registered for the services' sites the user allowed (an optional host
// permission each), and nowhere else (background.js, service/page.js).
const PERMISSIONS = ['storage', 'unlimitedStorage', 'declarativeNetRequestWithHostAccess', 'cookies', 'tabGroups', 'alarms', 'scripting'];
// notifications: the month-end reminder's, asked only as the user turns it on (1.66): optional, so that an update never
// turns PO Boost off until its users accept a new permission.
// identity, identity.email (1.99): to tell a work account before the configuration link and key are synced (and sync
// where the organization limits it to them); asked only on a click in PO Boost.
const OPTIONAL_PERMISSIONS = ['notifications', 'identity', 'identity.email'];
const UNEXPECTED_KEYS = ['content_scripts', 'web_accessible_resources', 'host_permissions', 'update_url', 'key', 'sandbox',
  'declarative_net_request', 'chrome_url_overrides', 'devtools_page', 'side_panel', 'oauth2', 'commands'];
// The manifest's keys: any other one stops a release (1.47.1).
const MANIFEST_KEYS = ['manifest_version', 'name', 'short_name', 'version', 'description', 'default_locale', 'minimum_chrome_version', 'icons', 'action', 'background',
  'permissions', 'optional_permissions', 'optional_host_permissions', 'content_security_policy', 'externally_connectable', 'incognito', 'storage'];
// The extension pages' security policy, directive by directive.
const POLICY = Object.freeze({
  'default-src': ["'self'"], 'script-src': ["'self'"], 'style-src': ["'self'"], 'img-src': ["'self'"], 'connect-src': ["'self'", 'https:'],
  'object-src': ["'none'"], 'base-uri': ["'none'"], 'form-action': ["'none'"], 'frame-ancestors': ["'none'"],
  'require-trusted-types-for': ["'script'"], 'trusted-types': ["'none'"],
});
const TEXT = /\.(js|json|html|css|svg|txt|xml|tswe)$/;
// Never in a release (nor in a PNG's texts).
const FORBIDDEN = [
  [/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./, 'a token (JWT)'],
  [/\b(JSESSIONID|ASP\.NET_SessionId|ESTSAUTH[A-Z]*|SignInStateCookie)=/i, 'a session cookie'],
  // The demo's made-up people use the reserved example domains (RFC 2606): the whole host, not one that starts with them.
  [/[A-Za-z0-9._%+-]+@(?!(?:[A-Za-z0-9-]+\.)*example\.(?:com|org|net)(?![A-Za-z0-9-]|\.[A-Za-z0-9-]))[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/i, 'an e-mail address'],
  // XML namespace names are not addresses (nothing is fetched from them): SVG's, and those an Excel file needs (lib/xlsx.js).
  [/http:\/\/(?!www\.w3\.org\/2000\/svg\b|www\.w3\.org\/1999\/xhtml\b|www\.w3\.org\/2001\/XMLSchema-instance\b|schemas\.openxmlformats\.org\/|purl\.org\/dc\/(elements\/1\.1|terms)\/)/i, 'an http:// address'],
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY( BLOCK)?-----/, 'a private key'],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/, 'a GitHub token'],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/, 'an AWS access key'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, 'a Slack token'],
  [/\bAIza[0-9A-Za-z_-]{35}/, 'a Google API key'],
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

// `code` as a regular expression that holds in any layout: any spacing and line breaks between its tokens, either quote,
// a trailing comma before a closing bracket.
function loose(code) {
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  const tokens = code.match(/[A-Za-z_$][\w$]*|'[^']*'|\?\.|\|\||&&|\S/g);
  const word = (token) => /^[\w$]/.test(token);
  let out = word(tokens[0]) ? '(?<![\\w$])' : '';
  tokens.forEach((token, i) => {
    if (i) out += word(token) && word(tokens[i - 1]) ? '\\s+' : '\\s*';
    if (/^[\])}]$/.test(token)) out += '(?:,\\s*)?';
    out += token.startsWith("'") ? `(?:${escape(token)}|${escape(`"${token.slice(1, -1)}"`)})` : escape(token);
  });
  return new RegExp(`${out}${word(tokens.at(-1)) ? '(?![\\w$])' : ''}`, 'g');
}

// background.js as it installs the network rules: lib/net-rules.js's, for the organization's addresses and PO Boost's own
// id, never in the demo; installed by one call, which replaces them.
const BACKGROUND_RULES = [
  "import { headerRules, HEADER_RULE_ID, VDOC_RULE_ID, VDOC_POST_RULE_ID } from './lib/net-rules.js';",
  "const addRules = org && !org.demo ? headerRules({ baseUrl: org.talentia.url, vdocBaseUrl: org.vdoc?.url || '', vdocOrdersUrl: vdocOrdersUrl(org.vdoc) }, chrome.runtime.id) : [];",
  'chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [HEADER_RULE_ID, VDOC_RULE_ID, VDOC_POST_RULE_ID], addRules });',
].map(loose);
// The browser's APIs background.js uses, each by its name (chrome.<namespace>.<name>): none reached by a computed name
// (chrome[…], chrome.x[…]), through another name for chrome or for the global object, or by escapes in a name. Of
// chrome.management, getSelf alone (1.66: whether PO Boost was loaded unpacked; no permission needed); of chrome.permissions,
// whether the reminder may notify, and its changes (1.66); of chrome.scripting (1.75), PO Boost's page script registered
// for the services' sites allowed.
const COMPUTED_ACCESS = [
  /\bchrome\b(?!\s*\.\s*(?:runtime|tabs|windows|action|storage|declarativeNetRequest|alarms|notifications|i18n|scripting\s*\.\s*(?:getRegisteredContentScripts|registerContentScripts|unregisterContentScripts)|management\s*\.\s*getSelf|permissions\s*\.\s*(?:contains|onAdded|onRemoved))\b)/,
  /\bchrome(?:\s*\??\.\s*[\w$]+)*\s*(?:\?\.)?\s*\[/,
  /\b(?:globalThis|self|window|Reflect|eval|Function|importScripts)\b|\bimport\s*\(|\\u/,
];
// What lib/net-rules.js must not read: it is pure, the same rules here and in the browser.
const IMPURE = /\b(?:chrome|globalThis|self|window|navigator|location|process|Date|Math|performance|crypto|import|require|eval|Function)\b/;

// The rules lib/net-rules.js must make for `config` and the extension id `id`, written here on their own (not from its
// code): Origin and Referer set to the application's own pages, on PO Boost's own XHR to Finance's and its portal's paths on
// Talentia's server (rule 1), and on VDoc's (with VDoc) to its pages read (GET, rule 2) and to the one address its forms
// are posted to (POST /vdoc/navigation, rule 3).
function expectedRules({ baseUrl, vdocBaseUrl, vdocOrdersUrl }, id) {
  const own = (origin, referer) => ({
    type: 'modifyHeaders', requestHeaders: [{ header: 'Origin', operation: 'set', value: origin }, { header: 'Referer', operation: 'set', value: referer }],
  });
  const talentia = new URL(baseUrl).origin;
  const pattern = [...talentia].map((ch) => ('\\^$.*+?()[]{}|'.includes(ch) ? `\\${ch}` : ch)).join('');
  const rules = [{
    id: 1, priority: 1, action: own(talentia, `${talentia}/talentiafinance/`),
    condition: { initiatorDomains: [id], resourceTypes: ['xmlhttprequest'], regexFilter: `^${pattern}/(talentiafinance|talentiaAdmin)/` },
  }];
  if (vdocBaseUrl) {
    const vdoc = new URL(vdocBaseUrl).origin;
    const action = own(vdoc, vdocOrdersUrl || `${vdoc}/vdoc/`);
    const condition = (urlFilter, method) => ({ initiatorDomains: [id], resourceTypes: ['xmlhttprequest'], urlFilter, requestMethods: [method] });
    rules.push({ id: 2, priority: 2, action, condition: condition(`|${vdoc}/vdoc/`, 'get') },
      { id: 3, priority: 2, action, condition: condition(`|${vdoc}/vdoc/navigation|`, 'post') });
  }
  return rules;
}

// A value as text, its objects' own keys sorted (no toJSON): two rules compare whatever the order of their keys.
const canonical = (v) => (Array.isArray(v) ? `[${v.map(canonical).join()}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join()}}`
    : v === undefined || typeof v === 'function' ? String(typeof v) : JSON.stringify(v));
const alike = (a, b) => canonical(a) === canonical(b);

// The Talentia functions a release may open (1.66): the PO list and entry, the receipts, and USERS for colleagues' names
// (docs/talentia-api §7.9). Its other administration functions are never called, nor more of USERS than its page and list.
export const OPENABLE_FUNCTIONS = Object.freeze(['ENGDE', 'ENRDE', 'USERS']);
const ADMIN_READS = /\/users\/actions\b|user\.action\?action=view|\/profiles?\/|profile\.action|dashboardFunction\.action\?function=(?!(?:ENGDE|ENRDE|USERS)\b)[A-Z]{3,}/;

// What is wrong with the Talentia functions the release's `files` (name → bytes) may open, as sentences: only
// lib/talentia/client.js opens one, refusing any code but OPENABLE_FUNCTIONS; no other code names an administration read.
// The demo's copy of Talentia (lib/demo/) answers them all, opening none.
export function talentiaFunctionProblems(files) {
  const out = [];
  const client = files.get('lib/talentia/client.js')?.toString('utf8') ?? '';
  const listed = /export const OPENABLE_FUNCTIONS = Object\.freeze\(\[([^\]]*)\]\);/.exec(client);
  const codes = listed ? [...listed[1].matchAll(/'([^']*)'/g)].map((m) => m[1]) : null;
  if (!same(codes, OPENABLE_FUNCTIONS) || !/async openFunction\(functionCode\) \{\n\s*if \(!OPENABLE_FUNCTIONS\.includes\(functionCode\)\) throw /.test(client)) {
    out.push(`lib/talentia/client.js: opens other Talentia functions than ${OPENABLE_FUNCTIONS.join(', ')}`);
  }
  for (const [name, data] of files) {
    if (!name.endsWith('.js') || name.startsWith('lib/demo/')) continue;
    const content = data.toString('utf8');
    if (name !== 'lib/talentia/client.js' && /dashboardFunction/.test(content)) out.push(`${name}: opens a Talentia function itself`);
    if (ADMIN_READS.test(content)) out.push(`${name}: reads Talentia's administration beyond USERS' list`);
  }
  return out;
}

// What is wrong with the network rules a release installs (background.js; lib/net-rules.js, its module and `source`), as
// sentences: each rule must be the one expectedRules() gives, for each organization of NET_RULE_CHECKS.
export function netRuleProblems(background, rulesModule, { source = '', checks = NET_RULE_CHECKS } = {}) {
  const out = [];
  const count = (re) => (background.match(re) || []).length;
  if (BACKGROUND_RULES.some((re) => count(re) !== 1) || /modifyHeaders|\baddRules\s*:/i.test(background) || count(/\baddRules\b/g) !== 2
    || count(/\bheaderRules\b/g) !== 2 || count(/declarativeNetRequest/gi) !== 1 || count(/(?:Dynamic|Session)Rules/gi) !== 1) {
    out.push('background.js: network rules not only from lib/net-rules.js');
  }
  if (COMPUTED_ACCESS.some((re) => re.test(background))) out.push('background.js: the browser\'s APIs reached other than by their names');
  if (IMPURE.test(source)) out.push('lib/net-rules.js: not pure (it reads its environment)');
  if (rulesModule?.HEADER_RULE_ID !== 1 || rulesModule?.VDOC_RULE_ID !== 2 || rulesModule?.VDOC_POST_RULE_ID !== 3) out.push('lib/net-rules.js: HEADER_RULE_ID, VDOC_RULE_ID and VDOC_POST_RULE_ID are not 1, 2 and 3');
  for (const [config, id] of checks) {
    const host = new URL(config.baseUrl).host;
    const expected = expectedRules(config, id);
    let rules = null;
    try {
      rules = rulesModule?.headerRules?.(config, id);
    } catch {
      rules = null;
    }
    if (!Array.isArray(rules) || !rules.length) {
      out.push(`lib/net-rules.js: no network rules (${host})`);
      continue;
    }
    if (rules.length !== expected.length) out.push(`lib/net-rules.js: not one rule for Talentia${expected.length > 1 ? ' and two for VDoc' : ''} (${host})`);
    rules.slice(0, expected.length).forEach((r, i) => {
      const e = expected[i];
      const said = out.length;
      const rule = `lib/net-rules.js: rule ${r?.id}`;
      const c = r?.condition || {};
      const a = r?.action || {};
      const headers = Array.isArray(a.requestHeaders) ? a.requestHeaders : [];
      if (r?.id !== e.id || r?.priority !== e.priority) out.push(`lib/net-rules.js: rule ${i + 1} is not rule ${e.id} of priority ${e.priority} (${host})`);
      if (a.type !== 'modifyHeaders' || a.responseHeaders !== undefined || headers.map((x) => x?.header).sort().join() !== 'Origin,Referer') {
        out.push(`${rule} changes more than Origin and Referer`);
      } else if (headers.some((x) => x.operation !== 'set')) {
        out.push(`${rule} does not only set Origin and Referer`);
      } else if (headers.some((x) => x.value !== e.action.requestHeaders.find((y) => y.header === x.header).value)) {
        out.push(`${rule} does not set the Origin and Referer of the organization's own pages (${host})`);
      }
      if (!alike(c.initiatorDomains, [id]) || !alike(c.resourceTypes, ['xmlhttprequest'])) out.push(`${rule} is not only PO Boost's own XHR`);
      if (c.regexFilter !== e.condition.regexFilter || c.urlFilter !== e.condition.urlFilter) {
        out.push(`${rule} is not limited to the organization's servers, on PO Boost's paths (${host})`);
      }
      if (e.condition.requestMethods && !alike(c.requestMethods, e.condition.requestMethods)) out.push(`${rule} is not limited to ${e.condition.requestMethods[0] === 'post' ? 'VDoc\'s forms (POST)' : 'VDoc\'s pages (GET)'}`);
      for (const key of Object.keys(c)) if (!(key in e.condition)) out.push(`${rule}, ${key} is not expected`);
      if (out.length === said && !alike(r, e)) out.push(`${rule} is not the rule expected (${host})`);
    });
  }
  return [...new Set(out)];
}

// The texts a PNG holds besides its image, each chunk's keyword and text (tEXt, zTXt, iTXt: a tool, an author, a path, a
// comment…), inflated when compressed; `exif`: whether it holds EXIF data (eXIf). Throws when it is not a whole PNG.
export function pngTexts(data) {
  const texts = [];
  let exif = false;
  const damaged = () => new Error('not a whole PNG');
  const unreadable = () => new Error('a PNG text that cannot be read');
  const inflate = (bytes) => {
    try {
      return inflateSync(bytes, { maxOutputLength: 1 << 20 });
    } catch {
      throw unreadable();
    }
  };
  const nul = (bytes, from) => {
    const at = bytes.indexOf(0, from);
    if (at < 0) throw unreadable();
    return at;
  };
  if (data.length < 8 || data.toString('hex', 0, 8) !== '89504e470d0a1a0a') throw damaged();
  let at = 8;
  let ended = false;
  while (at < data.length) {
    if (ended || at + 12 > data.length) throw damaged();
    const length = data.readUInt32BE(at);
    const type = data.toString('latin1', at + 4, at + 8);
    const body = data.subarray(at + 8, at + 8 + length);
    if (body.length !== length || at + 12 + length > data.length) throw damaged();
    if (type === 'IEND') ended = true;
    else if (type === 'eXIf') exif = true;
    else if (type === 'tEXt') {
      const k = nul(body, 0);
      texts.push(`${body.toString('latin1', 0, k)}\n${body.toString('latin1', k + 1)}`);
    } else if (type === 'zTXt') {
      const k = nul(body, 0);
      texts.push(`${body.toString('latin1', 0, k)}\n${inflate(body.subarray(k + 2)).toString('latin1')}`);
    } else if (type === 'iTXt') {
      const k = nul(body, 0);
      const language = nul(body, k + 3);
      const translated = nul(body, language + 1);
      const text = body.subarray(translated + 1);
      texts.push([body.toString('latin1', 0, k), body.toString('latin1', k + 3, language), body.toString('utf8', language + 1, translated),
        (body[k + 1] ? inflate(text) : text).toString('utf8')].join('\n'));
    }
    at += 12 + length;
  }
  if (!ended) throw damaged();
  return { texts, exif };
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
  if (!same(manifest.optional_permissions, OPTIONAL_PERMISSIONS)) say(`manifest.json: optional permissions are not ${OPTIONAL_PERMISSIONS.join(', ')}`);
  if (!same(manifest.optional_host_permissions, OPTIONAL_HOSTS)) say(`manifest.json: optional host permissions are not ${OPTIONAL_HOSTS.join(', ')}`);
  for (const key of UNEXPECTED_KEYS) if (key in manifest) say(`manifest.json: ${key} is not expected`);
  for (const key of Object.keys(manifest)) if (!MANIFEST_KEYS.includes(key) && !UNEXPECTED_KEYS.includes(key)) say(`manifest.json: ${key} is not expected`);
  if (manifest.incognito !== 'not_allowed') say('manifest.json: incognito is not "not_allowed"');
  if (!same(manifest.externally_connectable, { ids: [] })) say('manifest.json: other extensions may connect');
  if (!same(manifest.storage, { managed_schema: 'managed-schema.json' })) say('manifest.json: storage is not managed-schema.json');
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
  // The network rules: made only by lib/net-rules.js, and only for PO Boost's own XHR to the organization's servers' paths,
  // installed by background.js alone.
  for (const problem of netRuleProblems(text('background.js'), await moduleOf(text('lib/net-rules.js')), { source: text('lib/net-rules.js') })) say(problem);

  for (const [name, data] of files) {
    if (name.endsWith('.png')) {
      try {
        const { texts, exif } = pngTexts(data);
        if (exif) say(`${name}: EXIF data`);
        for (const [re, what] of FORBIDDEN) if (re.test(texts.join('\n'))) say(`${name}: ${what}`);
      } catch (err) {
        say(`${name}: ${err.message}`);
      }
    }
    if (!TEXT.test(name)) continue;
    const content = data.toString('utf8');
    if (name.endsWith('.js') && !['background.js', 'lib/net-rules.js'].includes(name) && /declarativeNetRequest|(?:Dynamic|Session)Rules/i.test(content)) {
      say(`${name}: network rules outside background.js`);
    }
    for (const [re, what] of FORBIDDEN) if (re.test(content)) say(`${name}: ${what}`);
    if (name.endsWith('.svg') && ACTIVE_SVG.test(content)) say(`${name}: an image with a script or a link`);
    if (name !== 'app.js' && content.includes('__poBoost')) say(`${name}: the development hook`);
    // No site and no other extension may message PO Boost (1.75: its page script talks to its own background only).
    if (name.endsWith('.js') && /onMessageExternal|onConnectExternal/.test(content)) say(`${name}: listens to other extensions or sites`);
  }
  // PO Boost's page script on a service's site (1.75): never the page's content, storage or cookies, never another kind
  // of request, and every message it takes checked against PO Boost's own id.
  const page = text('service/page.js');
  if (/\bdocument\b|cookie|localStorage|sessionStorage|indexedDB|innerHTML|XMLHttpRequest|WebSocket|EventSource|sendBeacon|\beval\b|Function\(/.test(page)) say('service/page.js: reads the page or makes another kind of request');
  if (/\bstorage\b/.test(page.replace(/^\s*\/\/.*$/gm, '').replace("chrome.storage.local.get(['dataLock', 'dataGeneration'])", ''))) say('service/page.js: reads more of what PO Boost keeps than its lock and generation');
  if (!/sender\.id !== chrome\.runtime\.id/.test(page) || !/event\.source !== window \|\| event\.origin !== ORIGIN/.test(page)) say('service/page.js: a message is not checked');
  // 1.75.1: every request to an absolute address on the origin taken at document_start, never a path the page's <base>
  // could send elsewhere: `fetch(` only ever called on sameOriginUrl(...), itself resolving against ORIGIN and checking it.
  const fetches = page.match(/\bfetch\s*\(/g) || [];
  const guarded = page.match(/\bfetch\(sameOriginUrl\(/g) || [];
  const helper = /function sameOriginUrl\(path\) \{\s*const url = new URL\(path, `\$\{ORIGIN\}\/`\);\s*if \(url\.origin !== ORIGIN\) throw new Error\('refused'\);\s*return url\.href;\s*\}/.test(page);
  const origin = (page.match(/\bORIGIN\s*=(?!=)/g) || []).length === 1 && /const ORIGIN = location\.origin;/.test(page);
  if (!fetches.length || fetches.length !== guarded.length || !helper || !origin) say('service/page.js: a request not bound to the service\'s origin');
  if (!/sender\.id !== chrome\.runtime\.id/.test(text('background.js'))) say('background.js: a message is not checked');
  const app = text('app.js');
  if ((app.match(/__poBoost/g) || []).length !== 1 || !HOOK.test(app)) say('app.js: the development hook is not kept to development builds');
  for (const problem of talentiaFunctionProblems(files)) say(problem);
  const transfer = text('ui/transfer.js');
  if (!transfer.includes('downloadJson(name, await protectBackup(file, password))') || transfer.includes('backupProtect')) {
    say('ui/transfer.js: a backup may be saved without its password');
  }
  // 1.96: the access to the organization's settings, only as sealAccess encrypts it.
  if (!transfer.includes('return found ? await sealAccess(found) : null;') || !text('lib/backup.js').includes('if (access && accessProblem(access)) throw')) {
    say('ui/transfer.js: a backup may hold the settings key behind its password alone');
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
  // Home's What's new (lib/whats-new.js) says every release: its newest entry is this version, each item with an English
  // and a French text (1.73.0: required before publishing).
  try {
    const { WHATS_NEW } = await import(pathToFileURL(path.join(dir, 'lib/whats-new.js')).href);
    const { _dictionaries: STRINGS } = await import(pathToFileURL(path.join(dir, 'lib/i18n.js')).href).catch(() => ({}));
    const top = WHATS_NEW?.[0];
    if (!top || top.version !== version || !top.items?.length) say(`lib/whats-new.js: no What's new entry for ${version} (Home's changelog)`);
    else if (STRINGS) {
      for (const key of top.items) for (const lang of Object.keys(STRINGS)) if (!STRINGS[lang]?.[key]) say(`lib/i18n.js: ${key} has no ${lang} text`);
    }
  } catch (err) {
    say(`lib/whats-new.js: could not be checked (${err.message})`);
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
